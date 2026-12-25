import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import askUserQuestion from "@juicesharp/rpiv-ask-user-question";
import { registerStrings, scope } from "@juicesharp/rpiv-i18n";
const COLLAPSED_DISPLAY_SERVICE = Symbol.for(
	"@local/pi-collapsed-tools.display-service.v1",
);

type CollapsedDisplayTool = { name: string };
type CollapsedDisplayService = {
	readonly version: 1;
	decorate<T extends CollapsedDisplayTool>(tool: T): T;
};

function decorateWithCollapsedDisplay<T extends CollapsedDisplayTool>(tool: T): T {
	const services = globalThis as unknown as Record<PropertyKey, unknown>;
	const candidate = services[COLLAPSED_DISPLAY_SERVICE];
	if (!candidate || typeof candidate !== "object") return tool;
	const service = candidate as Partial<CollapsedDisplayService>;
	return service.version === 1 && typeof service.decorate === "function"
		? service.decorate(tool)
		: tool;
}

const TOOL_DESCRIPTION =
	"Ask 1-4 structured questions whenever the request is underspecified. If goals, scope, approach, or acceptance criteria are unclear, ask first instead of guessing before executing.";

const PROMPT_SNIPPET = "";

const CANCELLED_RESULT =
	"The user cancelled the questionnaire without answering. Stop now: do not guess answers and do not modify files. Wait for the user's next instruction, or ask again when needed.";

const PROMPT_GUIDELINES = [
	"ask_user_question: Ask before executing ambiguous tasks (multiple rounds fine). Each question: 2-4 options, label <=60 chars, header <=16 chars. Put recommendations first with (Recommended); never add Other or Type something. Use multiSelect only for nonexclusive choices; preview only for useful single-select visual comparisons.",
];

// RPC hosts such as Codex cannot display previews, so the model is told not to send them there.
const RPC_PROMPT_GUIDELINES = [
	"ask_user_question: Ask before executing ambiguous tasks (multiple rounds fine). Each question: 2-4 options, label <=60 chars, header <=16 chars. Put recommendations first with (Recommended); never add Other or Type something. Use multiSelect only for nonexclusive choices. Never use preview; this host cannot display it.",
];

// Mirrors upstream tool/types.ts MAX_HEADER_LENGTH (not exported); a test pins it to the real schema.
const MAX_HEADER_LENGTH = 16;
const QUESTION_KEYS = ["question", "header", "options", "multiSelect"] as const;

type Args = Record<string, unknown>;
type Prepare = (args: unknown) => unknown;

const isRecord = (value: unknown): value is Args =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** A display-only chip derived from the question text, cut on whole characters. */
function deriveHeader(question: string): string {
	let header = "";
	for (const char of question.replace(/\s+/g, " ").trim()) {
		if (header.length + char.length > MAX_HEADER_LENGTH) break;
		header += char;
	}
	return header.trimEnd();
}

// Model mistakes repaired before validation: a lone question flattened to the top
// level, header/options left beside a one-item `questions`, and a missing header.
// Nothing is guessed for several questions and no existing value is overwritten.
function prepareAskArguments(args: unknown, upstream: Prepare): unknown {
	const decoded = upstream(args);
	if (!isRecord(decoded)) return decoded;
	let top: Args = decoded;
	let questions = top.questions;
	const pick = (item: Args): Args => {
		const moved: Args = {};
		for (const key of QUESTION_KEYS) {
			if (item[key] === undefined && top[key] !== undefined) moved[key] = top[key];
		}
		if (Object.keys(moved).length === 0) return item;
		top = Object.fromEntries(Object.entries(top).filter(([key]) => !(key in moved)));
		return { ...item, ...moved };
	};
	if (questions === undefined && typeof top.question === "string") {
		questions = [pick({})];
	} else if (Array.isArray(questions) && questions.length === 1 && isRecord(questions[0])) {
		questions = [pick(questions[0])];
	}
	if (Array.isArray(questions)) {
		questions = questions.map((item) =>
			isRecord(item) && item.header === undefined && typeof item.question === "string" && deriveHeader(item.question)
				? { ...item, header: deriveHeader(item.question) }
				: item,
		);
	}
	return upstream(questions === decoded.questions ? top : { ...top, questions });
}

function removeSchemaDescriptions(value: unknown, seen = new Set<object>()): void {
	if (value === null || typeof value !== "object" || seen.has(value)) return;
	seen.add(value);

	const record = value as Record<string, unknown>;
	delete record.description;
	for (const [key, child] of Object.entries(record)) {
		if (key === "properties" && child !== null && typeof child === "object") {
			for (const propertySchema of Object.values(child as Record<string, unknown>)) {
				removeSchemaDescriptions(propertySchema, seen);
			}
			continue;
		}
		removeSchemaDescriptions(child, seen);
	}
}

// RPC hosts (codexhost/Codex Desktop, ACP clients) only offer one flat card at a
// time: a single-line title plus single-choice string rows. Upstream's RPC
// fallback walks questions strictly forward, folds previews into the title and
// lists multi-select options inside a text-input title — all invisible in
// Codex. In RPC mode the wrapper runs its own card flow (back navigation,
// review, multi-select toggles) on upstream's first dialog call,
// i.e. after upstream validation, then replays the collected answers into
// upstream's walker so upstream still builds the tool result.
const t = scope("@juicesharp/rpiv-ask-user-question");
const LEAN_NAMESPACE = "@ssk_dev/rpiv-ask-user-question-lean";
registerStrings(LEAN_NAMESPACE, {
	en: {
		back: "Previous question",
		"global_note.row": "✎ Supplemental info (optional)",
		"global_note.title": "Supplemental info (optional) — leave blank to clear",
	},
	zh: {
		back: "上一题",
		"global_note.row": "✎ 补充信息（可选）",
		"global_note.title": "补充信息（可选）— 留空清除",
	},
});
const lt = scope(LEAN_NAMESPACE);

type DialogOptions = { signal?: AbortSignal };
type DialogUI = {
	select(title: string, options: string[], opts?: DialogOptions): Promise<string | undefined>;
	input(title: string, placeholder?: string, opts?: DialogOptions): Promise<string | undefined>;
};
type Option = { label: string; description?: string };
type Question = { question: string; header?: string; multiSelect?: boolean; options: Option[] };
type Answer = { picked: number[]; custom: string };
type Reply = (rows?: string[]) => string;

const oneLine = (text: string) => text.replace(/\s*\r?\n\s*/g, " ").replace(/\r/g, "");
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const headed = (q: Question) => `${q.header ? `[${q.header}] ` : ""}${oneLine(q.question)}`;

async function askQuestion(
	ui: DialogUI,
	q: Question,
	index: number,
	total: number,
	draft: Answer,
	opts?: DialogOptions,
): Promise<{ back: boolean } | undefined> {
	const title = `${total > 1 ? `(${index + 1}/${total}) ` : ""}${headed(q)}`;
	const picked = new Set(draft.picked);
	let custom = draft.custom;
	// The draft is updated in place so navigation keeps unsubmitted toggles, like the TUI tabs.
	const save = (back: boolean) => {
		draft.picked = [...picked].sort((a, b) => a - b);
		draft.custom = custom;
		return { back };
	};
	for (;;) {
		if (opts?.signal?.aborted) return undefined;
		const rows = q.options.map((o, i) => {
			const mark = q.multiSelect ? (picked.has(i) ? "☑" : "☐") : picked.has(i) ? "◉" : "○";
			return `${mark} ${i + 1}. ${oneLine(o.label)}${o.description ? ` — ${oneLine(o.description)}` : ""}`;
		});
		const done = q.multiSelect
			? `✔ ${total > 1 ? t("sentinel.next", "Next") : t("submit.label", "Submit answers")} (${picked.size})`
			: undefined;
		const other = `✎ ${t("sentinel.other", "Type something.")}${custom ? ` — ${oneLine(custom)}` : ""}`;
		const back = index > 0 ? `← ${lt("back", "Previous question")}` : "";
		const list = [...rows, other, done ?? "", back].filter((row) => row.length > 0);
		const chosen = await ui.select(title, list, opts);
		if (chosen == null) return undefined;
		if (back && chosen === back) return save(true);
		if (chosen === done) return save(false);

		const choice = rows.indexOf(chosen);
		if (choice < 0) {
			// The custom row, or a host that accepts typed replies in place of a pick.
			const typed =
				chosen === other
					? await ui.input(`${title} — ${t("rpc.custom_answer_title", "Type your answer:")}`, custom, opts)
					: chosen;
			if (typed == null) continue;
			custom = typed.trim();
			if (!q.multiSelect && custom) {
				picked.clear();
				return save(false);
			}
			continue;
		}
		if (!q.multiSelect) {
			picked.clear();
			picked.add(choice);
			custom = "";
			return save(false);
		}
		if (!picked.delete(choice)) picked.add(choice);
	}
}

function summarize(q: Question, a: Answer): string {
	const parts = a.picked.map((i) => oneLine(q.options[i].label));
	if (a.custom) parts.push(oneLine(a.custom));
	return parts.length > 0 ? parts.join(", ") : "—";
}

type CardResult = { answers: Answer[]; globalNote: string };

/** The whole questionnaire, or `undefined` when the user dismissed a card. */
async function runCards(ui: DialogUI, questions: Question[], opts?: DialogOptions): Promise<CardResult | undefined> {
	const answers: Answer[] = questions.map(() => ({ picked: [], custom: "" }));
	const answered = questions.map(() => false);
	let globalNote = "";
	let position = 0;
	for (;;) {
		if (opts?.signal?.aborted) return undefined;
		if (position < questions.length) {
			const result = await askQuestion(ui, questions[position], position, questions.length, answers[position], opts);
			if (result === undefined) return undefined;
			if (result.back) {
				position--;
				continue;
			}
			answered[position] = true;
			const next = answered.indexOf(false);
			position = next >= 0 ? next : questions.length;
			continue;
		}
		if (questions.length === 1) return { answers, globalNote };
		const submit = `✔ ${t("submit.label", "Submit answers")}`;
		const rows = questions.map(
			(q, i) => `${i + 1}. ${clip(headed(q), 60)} → ${summarize(q, answers[i])}`,
		);
		const note = `${lt("global_note.row", "✎ Supplemental info (optional)")}${
			globalNote ? ` — ${clip(oneLine(globalNote), 60)}` : ""
		}`;
		const chosen = await ui.select(t("review.heading", "Review your answers"), [submit, ...rows, note], opts);
		if (chosen == null) return undefined;
		if (chosen === submit) return { answers, globalNote };
		if (chosen === note) {
			// ui.input cannot prefill: the current note rides the placeholder and review row.
			const typed = await ui.input(
				lt("global_note.title", "Supplemental info (optional) — leave blank to clear"),
				globalNote,
				opts,
			);
			if (typed == null) continue;
			globalNote = typed.trim();
			continue;
		}
		const row = rows.indexOf(chosen);
		if (row >= 0) position = row;
	}
}

/** The replies upstream's sequential walker expects, one per select/input call. */
function repliesFor(questions: Question[], answers: Answer[]): Reply[] {
	return questions.flatMap((q, i): Reply[] => {
		const { picked, custom } = answers[i];
		if (q.multiSelect) {
			const numbers = picked.map((n) => n + 1).join(",");
			return [() => (custom ? `${numbers}; ${custom}` : numbers)];
		}
		if (picked.length > 0) return [(rows) => rows?.[picked[0]] ?? ""];
		// Upstream's "Type something." row is last; its follow-up input takes the text.
		return [(rows) => rows?.[rows.length - 1] ?? "", () => custom];
	});
}

function withRpcCards<C extends { mode?: string; ui: DialogUI }>(
	ctx: C,
	params: unknown,
	signal?: AbortSignal,
): { ctx: C; globalNote: () => string } {
	if (ctx.mode !== "rpc") return { ctx, globalNote: () => "" };
	const questions = (params as { questions?: Question[] }).questions ?? [];
	let replies: Promise<Reply[] | undefined> | undefined;
	let globalNote = "";
	const reply = async (rows?: string[]) => {
		replies ??= runCards(ctx.ui, questions, signal ? { signal } : undefined).then((cards) => {
			if (!cards) return undefined;
			globalNote = cards.globalNote;
			return repliesFor(questions, cards.answers);
		});
		return (await replies)?.shift()?.(rows);
	};
	const ui = new Proxy(ctx.ui, {
		get(target, property) {
			if (property === "select") return (_title: string, rows: string[]) => reply(rows);
			if (property === "input") return () => reply();
			const member = Reflect.get(target, property, target);
			return typeof member === "function" ? member.bind(target) : member;
		},
	});
	const wrapped = new Proxy(ctx, {
		get(target, property) {
			if (property === "ui") return ui;
			const member = Reflect.get(target, property, target);
			return typeof member === "function" ? member.bind(target) : member;
		},
	});
	return { ctx: wrapped, globalNote: () => globalNote };
}

const ENVELOPE_PREFIX = "User has answered your questions:";
const ENVELOPE_SUFFIX = "You can now continue with the user's answers in mind.";

function applyGlobalNote(result: any, globalNote: string): void {
	if (!globalNote || !result?.details || result.details.cancelled) return;
	const part = result.content?.find(
		(entry: any) =>
			entry?.type === "text" &&
			typeof entry.text === "string" &&
			entry.text.startsWith(ENVELOPE_PREFIX) &&
			entry.text.lastIndexOf(ENVELOPE_SUFFIX) >= 0,
	);
	if (!part) return;
	result.details.globalNote = globalNote;
	const suffixIndex = part.text.lastIndexOf(ENVELOPE_SUFFIX);
	const head = part.text.slice(0, suffixIndex);
	const sep = head.length > 0 && !head.endsWith(" ") ? " " : "";
	part.text = `${head}${sep}global note: ${globalNote}. ${part.text.slice(suffixIndex)}`;
}

// Ask guard: opt-in per user turn. The wall arms only when this turn asks to
// be questioned first (without an explicit no-ask override) and
// ask_user_question is in the active tool set; that turn, mutating tools and
// subagent dispatch are blocked until ask_user_question has been called,
// read-only exploration stays allowed, and other turns are unrestricted. A
// session without ask_user_question (e.g. a worker role where it is
// disallowed) never arms, so it cannot deadlock. Read-only retrieval passes
// before asking: local exploration, context-mode search/resume, and web
// search/fetch. Code-running tools (ctx_execute, ctx_batch, bash beyond the
// whitelist below) and todo stay blocked until the user has been asked.
const GUARD_READONLY_TOOLS = new Set<string>([
	"read",
	"grep",
	"find",
	"ls",
	"ask_user_question",
	"ctx_search",
	"ctx_resume",
	"web_search",
	"code_search",
	"fetch_content",
	"get_search_content",
	"source_check",
	"codegraph_explore",
	"web_access",
	"acp_context",
	"load_tools",
]);
const GUARD_TRIGGER =
	/先问|问我|提问|对齐|确认一下|先确认|商量|讨论一下|先讨论|ask me|ask questions|clarify/i;
const GUARD_BYPASS = /不用问|别问|不要问|不用提问|别提问|不要提问|直接做|直接干|直接执行|照做|闷头/;
// No `find` (its -delete/-exec mutate) and no `git branch` (bare args
// create/delete branches); the find tool covers read-only searching.
const GUARD_READONLY_BASH =
	/^\s*(?:rtk\s+)?(git\s+(status|log|diff|show)|ls|cat|head|tail|wc|pwd|which|grep|rg|echo)\b/;
// rtk rewrites cat/head into `rtk read <file> [--head-lines N]` before this
// guard runs (rtk is a user extension, loaded before packages).
const GUARD_RTK_READ = /^\s*rtk\s+read\s+\S+(?:\s+--head-lines\s+(\d+))?\s*$/;
// Flags that turn a nominally read-only command into a write or an exec:
// git --output writes a file, --ext-diff/--textconv run configured drivers,
// rg --pre/--hostname-bin run a command.
const GUARD_BASH_WRITE_FLAGS = /--(output|ext-diff|textconv|pre|hostname-bin)\b/;
// Help/version/list inspection of the known CLIs in this setup. Named
// binaries only: a generic "--help passes" rule would execute any script
// that ignores the flag. Mutating subcommands (pi install/update/remove/config,
// orca agent launch/worktree create/terminal send, herdr agent/pane/workspace
// write commands, godot runs) stay blocked.
const GUARD_READONLY_CLI = new RegExp(
	"^\\s*(?:" +
		"(?:pi|orca|orca-ide|herdr)(?:\\s+[\\w-]+){0,2}\\s+(?:--help|-h)" +
		"|(?:pi|orca|orca-ide|herdr|godot|godot4)\\s+(?:--version|-v)" +
		"|godot4?\\s+(?:--help|-h)" +
		"|pi\\s+(?:mcp\\s+)?list(?:\\s+\\S+)*" +
		"|orca(?:-ide)?\\s+status(?:\\s+\\S+)*" +
		"|orca(?:-ide)?\\s+(?:agent|worktree|terminal|repo|automations|host|tab|emulator)\\s+list(?:\\s+\\S+)*" +
		"|orca(?:-ide)?\\s+agent\\s+installed(?:\\s+\\S+)*" +
		"|orca(?:-ide)?\\s+worktree\\s+(?:ps|current)(?:\\s+\\S+)*" +
		"|herdr\\s+status(?:\\s+\\S+)*" +
		"|herdr\\s+(?:agent|pane|workspace|worktree|tab|session)\\s+list(?:\\s+\\S+)*" +
		")\\s*$",
);

function isReadonlyBash(command: unknown): boolean {
	if (typeof command !== "string") return false;
	// Newlines separate commands just like `;` does.
	if (/[>|;&`\n\r]|\$\(/.test(command)) return false;
	if (GUARD_BASH_WRITE_FLAGS.test(command)) return false;
	const rtkRead = command.match(GUARD_RTK_READ);
	if (rtkRead) return rtkRead[1] === undefined || Number(rtkRead[1]) <= 80;
	return GUARD_READONLY_BASH.test(command) || GUARD_READONLY_CLI.test(command);
}

export function registerAskGuard(pi: ExtensionAPI): void {
	let asked = false;
	let armed = false;
	let originalPrompt: string | undefined;

	// Structural anti-deadlock: a session without ask_user_question in its
	// active set (e.g. executor, where it is disallowed) can never satisfy
	// the wall, so it never arms there.
	const askAvailable = (): boolean => {
		try {
			const active = pi.getActiveTools?.();
			if (Array.isArray(active) && active.length > 0)
				return active.includes("ask_user_question");
			const all = pi.getAllTools?.();
			if (Array.isArray(all) && all.length > 0)
				return all.some((tool) => tool.name === "ask_user_question");
		} catch {
			// Fall through: assume available rather than silently disarming.
		}
		return true;
	};

	pi.on("input", (event) => {
		if (event.source === "extension" || event.streamingBehavior) return;
		originalPrompt = event.text;
	});

	pi.on("before_agent_start", (event) => {
		if (event.messageType !== "user") {
			originalPrompt = undefined;
			return;
		}
		const recorded = originalPrompt;
		originalPrompt = undefined;
		const prompt = recorded !== undefined && event.prompt.includes(recorded) ? recorded : event.prompt;
		asked = false;
		armed =
			GUARD_TRIGGER.test(prompt) &&
			!GUARD_BYPASS.test(prompt) &&
			askAvailable();
	});

	pi.on("tool_call", (event) => {
		if (event.toolName === "ask_user_question") {
			asked = true;
			return;
		}
		if (!armed || asked) return;
		if (GUARD_READONLY_TOOLS.has(event.toolName)) return;
		if (event.toolName === "bash" && isReadonlyBash(event.input?.command)) return;
		return {
			block: true,
			reason:
				"用户要求先提问对齐。先用 ask_user_question 确认目标、范围、做法和验收标准（可多轮问），再开始执行。只读探索不受此限。",
		};
	});
}

function normalizeLineTerminators(text: string): string {
	return text.replace(/\r\n/g, "\n").replace(/\r/g, "");
}

export default function (pi: ExtensionAPI): void {
	const leanPi = new Proxy(pi, {
		get(target, property) {
			if (property === "registerTool") {
				return (tool: Parameters<ExtensionAPI["registerTool"]>[0]) => {
					if (tool.name === "ask_user_question") {
						removeSchemaDescriptions(tool.parameters);
						return target.registerTool(decorateWithCollapsedDisplay({
							...tool,
							description: TOOL_DESCRIPTION,
							promptSnippet: PROMPT_SNIPPET,
							promptGuidelines: PROMPT_GUIDELINES,
							prepareArguments: (args: unknown) =>
								prepareAskArguments(args, (value) => tool.prepareArguments?.(value as never) ?? value) as never,
							execute: async (id, params, signal, onUpdate, ctx) => {
								// Upstream pins the question heading and scrolls only options,
								// so a long question hides answers. Post full text to the
								// transcript, show a short pointer in dialog, then restore the
								// full question in the result so the model sees no truncation.
								const questions = (params as any)?.questions;
								const swaps: Array<[string, string]> = [];
								let effective = params;
								const isLong = (q: any) =>
									typeof q?.question === "string" && normalizeLineTerminators(q.question).length > 160;
								if (Array.isArray(questions) && questions.some(isLong)) {
									effective = structuredClone(params);
									for (const q of (effective as any).questions) {
										if (isLong(q)) {
											const full = normalizeLineTerminators(q.question);
											try {
												pi.sendMessage(
													{ customType: "ask-question-full", content: full, display: true },
													{ triggerTurn: false },
												);
											} catch { /* transcript post is best-effort */ }
											const short = `${full.slice(0, 120)}…（全文见上方消息）`;
											swaps.push([short, full]);
											q.question = short;
										}
									}
								}
								const rpc = withRpcCards(ctx, effective, signal);
								const result: any = await tool.execute(id, effective, signal, onUpdate, rpc.ctx);
								if (result?.details?.cancelled) {
									result.content = [{ type: "text", text: CANCELLED_RESULT }];
								}
								for (const [short, full] of swaps) {
									for (const part of result?.content ?? []) {
										if (typeof part?.text === "string") part.text = part.text.split(short).join(full);
									}
									for (const a of result?.details?.answers ?? []) {
										if (a?.question === short) a.question = full;
									}
								}
								applyGlobalNote(result, rpc.globalNote());
								return result;
							},
						}));
					}
					return target.registerTool(decorateWithCollapsedDisplay(tool));
				};
			}

			const member = Reflect.get(target, property, target);
			return typeof member === "function" ? member.bind(target) : member;
		},
	});

	askUserQuestion(leanPi);
	registerAskGuard(pi);
	pi.on("before_agent_start", (event, ctx) => {
		// Pi >= 1.x exposes per-tool guidelines here; older peers keep the default text.
		const options = event.systemPromptOptions as { toolGuidelines?: Record<string, string[]> };
		const guidelines = options.toolGuidelines;
		if ((ctx as { mode?: string }).mode === "rpc" && guidelines?.ask_user_question) {
			guidelines.ask_user_question = RPC_PROMPT_GUIDELINES;
		}
	});
}
