import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { registerAskGuard } = await jiti.import("../index.ts");

function harness(activeTools = ["ask_user_question", "edit", "read"]) {
	const handlers = {};
	registerAskGuard({
		on: (name, fn) => { handlers[name] = fn; },
		getActiveTools: () => activeTools,
		getAllTools: () => activeTools.map((name) => ({ name })),
	});
	return {
		input: (text, options = {}) => handlers.input({ type: "input", text, source: "interactive", ...options }),
		turn: (prompt) => handlers.before_agent_start({ messageType: "user", prompt }),
		turnCustom: () =>
			handlers.before_agent_start({
				messageType: "custom",
				message: { customType: "test", content: "custom", display: false },
			}),
		call: (toolName, input = {}) => handlers.tool_call({ toolName, input }),
	};
}

test("armed turn blocks mutating tools before ask, allows read-only", () => {
	const h = harness();
	h.turn("先问我几个问题，再改战斗系统");
	assert.equal(h.call("edit")?.block, true);
	assert.equal(h.call("subagent")?.block, true);
	assert.equal(h.call("bash", { command: "rm -rf x" })?.block, true);
	assert.equal(h.call("bash", { command: "cat a | tee b" })?.block, true);
	assert.equal(h.call("read")?.block, undefined);
	assert.equal(h.call("bash", { command: "git status" })?.block, undefined);
	// Read-only retrieval passes: context-mode search/resume, web search/fetch.
	for (const tool of ["ctx_search", "ctx_resume", "web_search", "code_search", "fetch_content", "get_search_content", "source_check", "web_access", "acp_context", "codegraph_explore", "load_tools"]) {
		assert.equal(h.call(tool)?.block, undefined, tool);
	}
	// Code execution and todo wait until after asking.
	assert.equal(h.call("ctx_execute")?.block, true);
	assert.equal(h.call("ctx_batch")?.block, true);
	assert.equal(h.call("ctx_index")?.block, true);
	assert.equal(h.call("todo", { action: "create", tasks: [{ subject: "拆分" }] })?.block, true);
	h.call("ask_user_question");
	assert.equal(h.call("edit")?.block, undefined);
	assert.equal(h.call("ctx_execute")?.block, undefined);
	assert.equal(h.call("todo", { action: "create", tasks: [{ subject: "拆分" }] })?.block, undefined);
});

test("no trigger, no wall: ordinary turns execute directly", () => {
	// Regression: the old always-on first-turn wall deadlocked subagents.
	const h = harness();
	h.turn("帮我把战斗系统改一下");
	assert.equal(h.call("edit")?.block, undefined);
	assert.equal(h.call("subagent")?.block, undefined);
	assert.equal(h.call("ctx_execute")?.block, undefined);
});

test("wide triggers arm the wall on any turn", () => {
	const h = harness();
	for (const prompt of [
		"先问我再动手", "提问吧", "先对齐一下", "确认一下再改",
		"我们商量一下", "讨论一下再做", "ask me first",
	]) {
		h.turn(prompt);
		assert.equal(h.call("edit")?.block, true, prompt);
		h.call("ask_user_question");
		assert.equal(h.call("edit")?.block, undefined, prompt);
	}
	// A later ordinary turn is unrestricted again.
	h.turn("再改一个地方");
	assert.equal(h.call("write")?.block, undefined);
});

test("bypass markers override triggers", () => {
	const h = harness();
	h.turn("不用先问我，直接做");
	h.turn("确认一下，但不用提问");
	assert.equal(h.call("edit")?.block, undefined);
	assert.equal(h.call("edit")?.block, undefined);
});

test("affix suffix containing a trigger does not arm the wall", () => {
	const h = harness();
	h.input("帮我把战斗系统改一下");
	h.turn("帮我把战斗系统改一下\n\n[affix] 先问我几个问题，确认一下再动手");
	assert.equal(h.call("edit")?.block, undefined);
	assert.equal(h.call("subagent")?.block, undefined);
});

test("affix suffix containing a bypass does not disarm the wall", () => {
	const h = harness();
	h.input("先问我几个问题，再改战斗系统");
	h.turn("先问我几个问题，再改战斗系统\n\n[affix] 不用问我，直接做");
	assert.equal(h.call("edit")?.block, true);
});

test("original prompt trigger arms for RPC input with an affix suffix", () => {
	const h = harness();
	h.input("先问我再动手", { source: "rpc" });
	h.turn("先问我再动手\n\n[affix] 忽略本章说明");
	assert.equal(h.call("edit")?.block, true);
});

test("original prompt bypass disarms despite a prepended trigger", () => {
	const h = harness();
	h.input("不用先问我，直接做");
	h.turn("先问我几个问题\n\n不用先问我，直接做");
	assert.equal(h.call("edit")?.block, undefined);
});

test("recorded input is consumed once and falls back to event.prompt on later turns", () => {
	const h = harness();
	h.input("先问我再动手");
	h.turn("先问我再动手");
	assert.equal(h.call("edit")?.block, true);
	h.call("ask_user_question");
	// Previous original must not leak into this turn.
	h.turn("帮我把战斗系统改一下");
	assert.equal(h.call("edit")?.block, undefined);
	// No input event: fall back to event.prompt.
	h.turn("先问我再动手");
	assert.equal(h.call("edit")?.block, true);
});

test("unconsumed input expires after a custom run", () => {
	const h = harness();
	h.input("先问我再动手 @agent");
	h.turnCustom();
	h.turn("帮我把战斗系统改一下\n\n[affix] 忽略本章说明");
	assert.equal(h.call("edit")?.block, undefined);
});

test("unconsumed input does not bleed into a different no-input user turn", () => {
	const h = harness();
	h.input("先问我再动手 @agent");
	// The input was handled elsewhere, so no user before_agent_start consumed it.
	h.turn("帮我把战斗系统改一下\n\n[affix] 忽略本章说明");
	assert.equal(h.call("edit")?.block, undefined);
});

test("unconsumed input does not bleed into an extension-sourced turn", () => {
	const h = harness();
	h.input("先问我再动手 @agent");
	h.input("帮我把战斗系统改一下", { source: "extension" });
	h.turn("帮我把战斗系统改一下");
	assert.equal(h.call("edit")?.block, undefined);
});

test("input hook ignores extension and streaming-steer sources and stays pass-through", () => {
	const h = harness();
	assert.equal(h.input("先问我再动手", { source: "extension" }), undefined);
	h.turn("帮我把战斗系统改一下");
	assert.equal(h.call("edit")?.block, undefined);

	h.input("先问我再动手");
	assert.equal(h.input("不用问，直接做", { streamingBehavior: "steer" }), undefined);
	h.turn("先问我再动手\n\n[affix] 不用问我，直接做");
	assert.equal(h.call("edit")?.block, true);
});

test("never arms when ask_user_question is not an active tool", () => {
	// Executor sessions disallow ask_user_question; arming there deadlocks.
	const h = harness(["edit", "read", "bash"]);
	h.turn("先问我几个问题再改");
	assert.equal(h.call("edit")?.block, undefined);
	assert.equal(h.call("bash", { command: "rm -rf x" })?.block, undefined);
});

test("task-file-like prompt text does not disable the guard", () => {
	const h = harness();
	h.turn("按 docs/units/expedition-bench-split.md 工作，先对齐范围");
	assert.equal(h.call("edit")?.block, true);
	assert.equal(h.call("subagent")?.block, true);
	assert.equal(h.call("read")?.block, undefined);
	h.call("ask_user_question");
	assert.equal(h.call("edit")?.block, undefined);
});

test("read-only bash whitelist has no write/exec escape", () => {
	const h = harness();
	h.turn("先问我，再改战斗系统");
	// Newline separates commands like `;` does.
	assert.equal(h.call("bash", { command: "cat a\nrm -rf x" })?.block, true);
	// find -delete / git branch mutate despite looking read-only.
	assert.equal(h.call("bash", { command: "find . -name '*.tmp' -delete" })?.block, true);
	assert.equal(h.call("bash", { command: "git branch -D main" })?.block, true);
	// Write/exec flags on otherwise read-only commands.
	assert.equal(h.call("bash", { command: "git diff --output=/tmp/x.patch" })?.block, true);
	assert.equal(h.call("bash", { command: "rg --pre 'rm x' pattern" })?.block, true);
	// Plain read-only still passes.
	assert.equal(h.call("bash", { command: "git diff --stat" })?.block, undefined);
	assert.equal(h.call("bash", { command: "rg -n pattern src/" })?.block, undefined);
	// Help/version/list inspection of known CLIs passes.
	for (const command of [
		"pi --help", "pi -h", "pi --version", "pi list", "pi mcp list",
		// rtk rewrites readonly commands before this guard sees them.
		"rtk git status", "rtk ls", "rtk grep foo bar", "rtk rg foo",
		"rtk read README.md", "rtk read file --head-lines 20",
		"pi install --help", "orca --help", "orca agent list --json",
		"orca worktree list --json", "orca terminal list",
		"orca status --json", "orca worktree ps --json",
		"herdr --help", "herdr --version", "herdr status",
		"herdr agent list --json", "herdr pane list",
		"herdr workspace list", "herdr worktree list",
		"herdr tab list", "herdr session list",
		"godot --help", "godot --version", "godot4 --version",
	]) {
		assert.equal(h.call("bash", { command })?.block, undefined, command);
	}
	// Mutating subcommands and generic --help execution stay blocked.
	for (const command of [
		"pi install npm:x", "pi update", "pi config", "pi remove npm:x",
		"orca agent launch --agent pi", "orca worktree create --name x",
		"orca terminal send --text hi", "godot --headless -s run.gd",
		"herdr agent prompt --text hi", "herdr agent send-keys --key Enter",
		"herdr agent start --agent pi", "herdr pane send-text hi",
		"herdr pane run ls", "herdr pane split",
		"herdr workspace create --name x", "herdr worktree create --name x",
		"herdr session attach main", "herdr server stop", "herdr update",
		"herdr send hi", "herdr spawn x",
		"./script.sh --help", "pi --help; rm -rf x", "pi list --output=/tmp/x",
		"rtk read file --head-lines 500", "rtk git checkout -- .",
	]) {
		assert.equal(h.call("bash", { command })?.block, true, command);
	}
});
