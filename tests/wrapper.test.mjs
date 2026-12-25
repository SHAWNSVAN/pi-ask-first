import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { moduleCache: false });
const extension = (await jiti.import("../index.ts")).default;
const { applyLocale, getActiveLocale } = await jiti.import("@juicesharp/rpiv-i18n");

function createPi() {
  const tools = [];
  const handlers = new Map();
  const sentMessages = [];
  const noOp = () => undefined;
  return new Proxy(
    {
      tools,
      handlers,
      sentMessages,
      registerTool(tool) {
        tools.push(tool);
      },
      on(event, handler) {
        const listeners = handlers.get(event) ?? [];
        listeners.push(handler);
        handlers.set(event, listeners);
      },
      sendMessage(message, options) {
        sentMessages.push({ message, options });
      },
      getActiveTools: () => [],
      setActiveTools: noOp,
      events: { on: noOp, emit: noOp },
    },
    {
      get(target, property) {
        return property in target ? target[property] : noOp;
      },
    },
  );
}

function findDescriptions(value, path = "$", isPropertiesMap = false) {
  if (value === null || typeof value !== "object") return [];
  const found = !isPropertiesMap && Object.hasOwn(value, "description") ? [`${path}.description`] : [];
  for (const [key, child] of Object.entries(value)) {
    found.push(...findDescriptions(child, `${path}.${key}`, key === "properties"));
  }
  return found;
}

test("registers a compact ask_user_question tool while preserving the safety guidance", () => {
  const pi = createPi();
  extension(pi);

  assert.deepEqual(pi.tools.map((tool) => tool.name), ["ask_user_question"]);
  const tool = pi.tools[0];
  assert.match(tool.description, /whenever the request is underspecified/);
  assert.match(tool.description, /ask first instead of guessing/);
  assert.equal(tool.promptSnippet, "");
  assert.equal(tool.promptGuidelines.length, 1);
  assert.deepEqual(findDescriptions(tool.parameters), []);
  assert.deepEqual(tool.parameters.required, ["questions"]);
  const question = tool.parameters.properties.questions.items;
  assert.deepEqual(question.required, ["question", "header", "options"]);
  assert.equal(question.properties.multiSelect.type, "boolean");
  assert.equal(question.properties.multiSelect.default, false);
  assert.equal(question.properties.options.minItems, 2);
  assert.equal(question.properties.options.maxItems, 4);
  assert.equal(question.properties.options.items.properties.preview.type, "string");
  assert.equal(pi.handlers.has("before_agent_start"), true);
});

test("keeps the provider-facing metadata within a compact budget", () => {
  const pi = createPi();
  extension(pi);
  const tool = pi.tools[0];
  const metadata = JSON.stringify({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    promptSnippet: tool.promptSnippet,
    promptGuidelines: tool.promptGuidelines,
  });

  assert.ok(metadata.length <= 1200, `metadata is ${metadata.length} chars`);
});

test("resident prompt strings keep every ask constraint while staying short", () => {
  const pi = createPi();
  extension(pi);
  const tool = pi.tools[0];
  const handler = pi.handlers.get("before_agent_start").at(-1);
  const event = { systemPromptOptions: { toolGuidelines: { ask_user_question: [...tool.promptGuidelines] } } };
  handler(event, { mode: "rpc" });
  const defaultText = [tool.description, ...tool.promptGuidelines].join(" ");
  const rpcGuideline = event.systemPromptOptions.toolGuidelines.ask_user_question.join(" ");
  const rpcText = [tool.description, rpcGuideline].join(" ");

  const shared = [
    /ask first instead of guessing/i,
    /2-4 options/,
    /label <=60 chars/,
    /header <=16 chars/,
    /recommendations first with \(Recommended\)/,
    /never add Other or Type something/,
    /multiSelect only for nonexclusive choices/,
  ];
  for (const pattern of shared) {
    assert.match(defaultText, pattern);
    assert.match(rpcText, pattern);
  }
  assert.match(defaultText, /preview only for useful single-select visual comparisons/);
  assert.match(rpcText, /Never use preview/);
  assert.doesNotMatch(rpcText, /preview only/);
  assert.ok(Buffer.byteLength(tool.description) <= 180);
  assert.ok(Buffer.byteLength(tool.promptGuidelines[0]) <= 340);
  assert.ok(Buffer.byteLength(rpcGuideline) <= 330);
});

function rpcRun(questions, steps, signal) {
  const pi = createPi();
  extension(pi);
  const calls = [];
  const next = (kind, title, payload) => {
    calls.push({ kind, title, payload });
    const step = steps.shift();
    assert.ok(step, `unexpected ${kind}: ${title}`);
    assert.equal(kind, step.kind, `step ${calls.length}: ${title}`);
    return step.answer(payload);
  };
  const ui = {
    async select(title, options) { return next("select", title, options); },
    async input(title, placeholder) { return next("input", title, placeholder); },
    notify() {},
  };
  const ctx = { hasUI: true, mode: "rpc", ui, cwd: process.cwd() };
  return pi.tools[0].execute("id", { questions }, signal, undefined, ctx).then((result) => ({ result, calls, steps }));
}
const pick = (prefix) => ({
  kind: "select",
  answer: (opts) => {
    const row = opts.find((o) => o.startsWith(prefix));
    assert.ok(row, `no row starting with ${prefix}: ${JSON.stringify(opts)}`);
    return row;
  },
});
const typeText = (text) => ({ kind: "input", answer: () => text });
const single = {
  question: "One",
  header: "Single",
  options: [
    { label: "X", description: "x", preview: "line 1\n  indented" },
    { label: "Y", description: "y" },
  ],
};
const multi = {
  question: "Pick some",
  header: "Multi",
  multiSelect: true,
  options: [
    { label: "A", description: "a" },
    { label: "B", description: "b" },
    { label: "C", description: "c" },
  ],
};
const NOTE_ROW = "✎ Supplemental info (optional)";
const NOTE_PICK = "✎ Supplemental info";
const NOTE_TITLE = "Supplemental info (optional) — leave blank to clear";

test("RPC multi-select uses native toggle rows and keeps custom text until submit", async () => {
  const { result, calls, steps } = await rpcRun([multi], [
    pick("☐ 1."), pick("☐ 3."), pick("☑ 1."), pick("☐ 2."),
    pick("✎"), typeText(undefined), pick("✎"), typeText("  mine; too "), pick("✔"),
  ]);

  assert.equal(steps.length, 0);
  assert.equal(calls[0].title, "[Multi] Pick some");
  assert.deepEqual(calls[0].payload, ["☐ 1. A — a", "☐ 2. B — b", "☐ 3. C — c", "✎ Type something.", "✔ Submit answers (0)"]);
  assert.equal(calls[1].payload[0], "☑ 1. A — a");
  assert.equal(calls[8].payload[3], "✎ Type something. — mine; too");
  assert.deepEqual(result.details.answers[0].selected, ["B", "C"]);
  assert.equal(result.details.answers[0].answer, "mine; too");
  assert.equal(result.details.cancelled, false);
  assert.match(result.content[0].text, /^User has answered your questions: /);
  assert.match(result.content[0].text, /You can now continue with the user's answers in mind\.$/);
});

test("RPC cards allow going back, reviewing and editing earlier answers", async () => {
  const { result, calls, steps } = await rpcRun([single, multi], [
    pick("○ 2."),            // Q1 → Y
    pick("☐ 1."),            // Q2 toggle A
    pick("←"),               // back to Q1
    pick("○ 1."),            // Q1 → X, Q2 already has no answer so it opens next
    pick("☑ 1."), pick("☐ 3."), pick("✔ Next"),
    pick("1."),              // review: jump to Q1
    pick("✎"), typeText("own"), // Q1 → custom text, back to review
    pick("✔ Submit"),
  ]);

  assert.equal(steps.length, 0);
  assert.equal(calls[0].title, "(1/2) [Single] One");
  assert.equal(calls[1].payload.at(-1), "← Previous question");
  assert.ok(calls[3].payload.includes("◉ 2. Y — y"), "previous answer stays marked after going back");
  assert.equal(calls[4].payload[0], "☑ 1. A — a", "multi-select state survives navigation");
  assert.equal(calls[7].title, "Review your answers");
  assert.deepEqual(calls[7].payload, [
    "✔ Submit answers",
    "1. [Single] One → X",
    "2. [Multi] Pick some → C",
    NOTE_ROW,
  ]);
  assert.equal(calls[10].payload[1], "1. [Single] One → own");
  assert.equal(result.details.answers[0].kind, "custom");
  assert.equal(result.details.answers[0].answer, "own");
  assert.deepEqual(result.details.answers[1].selected, ["C"]);
});

test("RPC review submits a trimmed global note into details and the envelope", async () => {
  const { result, calls, steps } = await rpcRun([single, multi], [
    pick("○ 1."),                    // Q1 → X (with preview)
    pick("☐ 3."), pick("✔ Next"),   // Q2 → C
    pick(NOTE_PICK),
    typeText("  需要优先处理边界  "),
    pick("✔ Submit"),
  ]);

  assert.equal(steps.length, 0);
  const noteInputs = calls.filter((call) => call.kind === "input");
  assert.equal(noteInputs.length, 1);
  assert.equal(noteInputs[0].title, NOTE_TITLE);
  assert.equal(noteInputs[0].payload, "");
  const review = calls.filter((call) => call.title === "Review your answers").at(-1);
  assert.equal(review.payload.at(-1), `${NOTE_ROW} — 需要优先处理边界`);

  assert.equal(result.details.globalNote, "需要优先处理边界");
  assert.equal(result.details.answers[0].preview, "line 1\n  indented");
  assert.deepEqual(result.details.answers[1].selected, ["C"]);
  const text = result.content[0].text;
  assert.match(text, /^User has answered your questions: /);
  assert.ok(text.endsWith("You can now continue with the user's answers in mind."));
  const previewAt = text.indexOf("selected preview: line 1\n  indented.");
  const noteAt = text.indexOf("global note: 需要优先处理边界.");
  const suffixAt = text.indexOf("You can now continue with the user's answers in mind.");
  assert.ok(previewAt >= 0 && noteAt > previewAt && suffixAt > noteAt, text);
});

test("RPC review edits and clears the global note", async () => {
  const edited = await rpcRun([single, multi], [
    pick("○ 2."), pick("☐ 1."), pick("✔ Next"),
    pick(NOTE_PICK), typeText("first note"),
    pick(NOTE_PICK), typeText("second note"),
    pick("✔ Submit"),
  ]);
  assert.equal(edited.steps.length, 0);
  const noteInputs = edited.calls.filter((call) => call.kind === "input");
  assert.deepEqual(noteInputs.map((call) => call.payload), ["", "first note"]);
  assert.equal(edited.result.details.globalNote, "second note");
  assert.ok(edited.result.content[0].text.includes("global note: second note. You can now continue"));

  const baseline = await rpcRun([single, multi], [
    pick("○ 2."), pick("☐ 1."), pick("✔ Next"), pick("✔ Submit"),
  ]);
  const cleared = await rpcRun([single, multi], [
    pick("○ 2."), pick("☐ 1."), pick("✔ Next"),
    pick(NOTE_PICK), typeText("first note"),
    pick(NOTE_PICK), typeText("   "),
    pick("✔ Submit"),
  ]);
  const finalReview = cleared.calls.filter((call) => call.title === "Review your answers").at(-1);
  assert.equal(finalReview.payload.at(-1), NOTE_ROW);
  assert.equal("globalNote" in cleared.result.details, false);
  assert.equal("globalNote" in baseline.result.details, false);
  assert.deepEqual(cleared.result, baseline.result);
  assert.doesNotMatch(cleared.result.content[0].text, /global note/);
});

test("RPC review discards a global note when the questionnaire is dismissed", async () => {
  const { result, steps } = await rpcRun([single, multi], [
    pick("○ 1."), pick("☐ 1."), pick("✔ Next"),
    pick(NOTE_PICK), typeText("abandoned"),
    { kind: "select", answer: () => undefined },
  ]);
  assert.equal(steps.length, 0);
  assert.equal(result.details.cancelled, true);
  assert.equal("globalNote" in result.details, false);
  assert.doesNotMatch(result.content[0].text, /abandoned|global note/);
});

test("RPC review keeps the global note and multi-select state across navigation", async () => {
  const { result, calls, steps } = await rpcRun([single, multi], [
    pick("○ 2."),              // Q1 → Y
    pick("☐ 1."), pick("✔ Next"), // Q2 → A
    pick(NOTE_PICK), typeText("keep me"),
    pick("2."),                // review → back to multi question
    pick("☐ 3."), pick("✔ Next"), // Q2 keeps A and adds C
    pick("✔ Submit"),
  ]);
  assert.equal(steps.length, 0);
  assert.ok(calls.some((call) => call.kind === "select" && call.payload?.includes("☑ 1. A — a")));
  const review = calls.filter((call) => call.title === "Review your answers").at(-1);
  assert.equal(review.payload.at(-1), `${NOTE_ROW} — keep me`);
  assert.deepEqual(result.details.answers[1].selected, ["A", "C"]);
  assert.equal(result.details.globalNote, "keep me");
  assert.ok(result.content[0].text.includes("global note: keep me. You can now continue"));
});

test("RPC review clips a long global note inline while submitting it in full", async () => {
  const long = "补充".repeat(40);
  const { result, calls, steps } = await rpcRun([single, multi], [
    pick("○ 2."), pick("☐ 1."), pick("✔ Next"),
    pick(NOTE_PICK), typeText(long),
    pick("✔ Submit"),
  ]);
  assert.equal(steps.length, 0);
  const review = calls.filter((call) => call.title === "Review your answers").at(-1);
  assert.equal(review.payload.at(-1), `${NOTE_ROW} — ${long.slice(0, 59)}…`);
  assert.equal(result.details.globalNote, long);
  assert.ok(result.content[0].text.includes(`global note: ${long}.`));
});

test("RPC review localizes the supplemental info row in Chinese", async () => {
  const previous = getActiveLocale();
  applyLocale("zh");
  try {
    const { calls, steps } = await rpcRun([single, multi], [
      pick("○ 2."), pick("☐ 1."), pick("✔"),
      pick("✎ 补充信息"), typeText("细节"),
      pick("✔"),
    ]);
    assert.equal(steps.length, 0);
    const noteInput = calls.find((call) => call.kind === "input");
    assert.equal(noteInput.title, "补充信息（可选）— 留空清除");
    const reviews = calls.filter(
      (call) => call.kind === "select" && call.payload?.at(-1)?.startsWith("✎ 补充信息"),
    );
    assert.equal(reviews.length, 2);
    assert.equal(reviews[0].payload.at(-1), "✎ 补充信息（可选）");
    assert.equal(reviews[1].payload.at(-1), "✎ 补充信息（可选） — 细节");
  } finally {
    applyLocale(previous);
  }
});

test("RPC sessions get a prompt guideline without preview", () => {
  const pi = createPi();
  extension(pi);
  const handler = pi.handlers.get("before_agent_start").at(-1);
  const run = (mode) => {
    const event = { systemPromptOptions: { toolGuidelines: { ask_user_question: [...pi.tools[0].promptGuidelines] } } };
    handler(event, { mode });
    return event.systemPromptOptions.toolGuidelines.ask_user_question.join(" ");
  };

  assert.match(run("tui"), /preview only for useful single-select/);
  assert.match(run("rpc"), /Never use preview/);
  assert.doesNotMatch(run("rpc"), /preview only/);
});

test("RPC cards stop after dismissal or abort", async () => {
  const assertCancelledEnvelope = (result) => {
    assert.equal(result.details.cancelled, true);
    assert.deepEqual(result.content[0].type, "text");
    const text = result.content[0].text;
    assert.match(text, /cancelled/i);
    assert.match(text, /\bstop\b/i);
    assert.match(text, /do not guess/i);
    assert.match(text, /do not modify files/i);
    assert.match(text, /\bwait\b/i);
    assert.match(text, /ask again/i);
  };

  const dismissed = await rpcRun([single, multi], [pick("○ 1."), { kind: "select", answer: () => undefined }]);
  assertCancelledEnvelope(dismissed.result);

  const controller = new AbortController();
  const aborted = await rpcRun([multi], [
    { kind: "select", answer: (opts) => { controller.abort(); return opts[0]; } },
  ], controller.signal);
  assert.equal(aborted.steps.length, 0);
  assertCancelledEnvelope(aborted.result);
});

test("long questions post the full text and keep the dialog title short", async () => {
  const longQuestion = "请说明这个边界条件应该如何处理，".repeat(12) + "?";
  assert.ok(longQuestion.length > 160);
  const pi = createPi();
  extension(pi);

  const calls = [];
  const steps = [pick("○ 2.")];
  const next = (kind, title, payload) => {
    calls.push({ kind, title, payload });
    const step = steps.shift();
    assert.ok(step, `unexpected ${kind}: ${title}`);
    return step.answer(payload);
  };
  const ui = {
    async select(title, options) { return next("select", title, options); },
    async input(title, placeholder) { return next("input", title, placeholder); },
    notify() {},
  };
  const ctx = { hasUI: true, mode: "rpc", ui, cwd: process.cwd() };
  const result = await pi.tools[0].execute(
    "id",
    { questions: [{ question: longQuestion, header: "Long", options }] },
    undefined,
    undefined,
    ctx,
  );

  assert.equal(steps.length, 0);
  assert.equal(pi.sentMessages.length, 1);
  assert.equal(pi.sentMessages[0].message.customType, "ask-question-full");
  assert.equal(pi.sentMessages[0].message.content, longQuestion);
  assert.equal(pi.sentMessages[0].message.display, true);
  assert.deepEqual(pi.sentMessages[0].options, { triggerTurn: false });

  const title = calls[0].title;
  assert.ok(!title.includes(longQuestion), "dialog title must not contain the full question");
  assert.match(title, /全文见上方消息/);
  assert.ok(title.length < 160, `dialog title is ${title.length} chars`);

  assert.ok(result.content[0].text.includes(`"${longQuestion}"="B"`));
  assert.equal(result.details.answers[0].question, longQuestion);
});

test("long questions with CRLF and bare CR restore the normalized question", async () => {
  const cases = [
    {
      raw: "第一行内容需要确认。\r\n第二行内容需要确认。".repeat(8) + "？",
      normalized: "第一行内容需要确认。\n第二行内容需要确认。".repeat(8) + "？",
    },
    {
      raw: "请说明边界条件\r应该如何处理 ".repeat(12) + "?",
      normalized: "请说明边界条件应该如何处理 ".repeat(12) + "?",
    },
  ];

  for (const { raw, normalized } of cases) {
    assert.ok(normalized.length > 160);
    const pi = createPi();
    extension(pi);

    const calls = [];
    const steps = [pick("○ 2.")];
    const next = (kind, title, payload) => {
      calls.push({ kind, title, payload });
      const step = steps.shift();
      assert.ok(step, `unexpected ${kind}: ${title}`);
      return step.answer(payload);
    };
    const ui = {
      async select(title, options) { return next("select", title, options); },
      async input(title, placeholder) { return next("input", title, placeholder); },
      notify() {},
    };
    const ctx = { hasUI: true, mode: "rpc", ui, cwd: process.cwd() };
    const result = await pi.tools[0].execute(
      "id",
      { questions: [{ question: raw, header: "Long", options }] },
      undefined,
      undefined,
      ctx,
    );

    assert.equal(steps.length, 0);
    assert.equal(pi.sentMessages.length, 1, "full question enters the transcript once");
    assert.equal(pi.sentMessages[0].message.content, normalized);
    assert.equal(pi.sentMessages[0].message.display, true);

    const title = calls[0].title;
    assert.ok(!title.includes(normalized), "dialog title must not contain the full question");
    assert.match(title, /全文见上方消息/);

    assert.ok(result.content[0].text.includes(`"${normalized}"="B"`));
    assert.equal(result.details.answers[0].question, normalized);
  }
});

const { Value } = await import("typebox/value");
const options = [
  { label: "A", description: "a" },
  { label: "B", description: "b" },
];

function prepared() {
  const pi = createPi();
  extension(pi);
  const tool = pi.tools[0];
  const prepare = (args) => tool.prepareArguments(args);
  const valid = (args) => Value.Check(tool.parameters, args);
  return { tool, prepare, valid };
}

test("prepareArguments wraps a flattened single question", () => {
  const { prepare, valid } = prepared();
  const flat = { question: "Which?", header: "Pick", options, multiSelect: true };
  const fixed = prepare(flat);

  assert.equal(valid(flat), false);
  assert.deepEqual(fixed, { questions: [flat] });
  assert.equal(valid(fixed), true);
  assert.deepEqual(prepare(fixed), fixed);
  assert.deepEqual(prepare({ ...flat, options: JSON.stringify(options) }), { questions: [flat] });
  assert.equal(flat.options, options);
});

test("prepareArguments moves top-level header/options into the only question without overwriting", () => {
  const { prepare, valid } = prepared();
  const logged = { questions: [{ question: "050-01" }], header: "050-01取舍", options };
  const fixed = prepare(logged);

  assert.deepEqual(fixed, { questions: [{ question: "050-01", header: "050-01取舍", options }] });
  assert.equal(valid(fixed), true);
  assert.deepEqual(logged.questions, [{ question: "050-01" }]);

  const conflict = { questions: [{ question: "Q", header: "Own", options }], header: "Other" };
  assert.equal(prepare(conflict).questions[0].header, "Own");
  assert.equal(prepare(conflict).header, "Other");
});

test("prepareArguments does not guess for several questions", () => {
  const { prepare, valid } = prepared();
  const args = { questions: [{ question: "One", header: "H1" }, { question: "Two", header: "H2" }], options };
  const fixed = prepare(args);

  assert.deepEqual(fixed, args);
  assert.equal(valid(fixed), false);
});

test("prepareArguments derives a missing header from the question within the schema limit", () => {
  const { tool, prepare, valid } = prepared();
  const max = tool.parameters.properties.questions.items.properties.header.maxLength;
  assert.equal(max, 16);

  const long = prepare({ questions: [{ question: "  Which\n deployment strategy should we use?  ", options }] });
  assert.equal(long.questions[0].header, "Which deployment");
  assert.equal(valid(long), true);

  const emoji = prepare({ questions: [{ question: "😀".repeat(20), options }] });
  assert.equal(emoji.questions[0].header, "😀".repeat(8));
  assert.equal(valid(emoji), true);

  assert.equal(prepare({ questions: [{ question: "Short?", options }] }).questions[0].header, "Short?");
  assert.equal(prepare({ questions: [{ question: "   ", options }] }).questions[0].header, undefined);
  assert.equal(prepare({ questions: [{ question: "Q", header: "", options }] }).questions[0].header, "");
});

test("prepareArguments keeps valid input and still decodes upstream JSON strings", () => {
  const { prepare, valid } = prepared();
  const good = { questions: [{ question: "Q?", header: "H", options, multiSelect: false }] };
  assert.deepEqual(prepare(good), good);
  assert.equal(valid(prepare(good)), true);

  const encoded = prepare({ questions: JSON.stringify([{ question: "Q?", header: "H", options: JSON.stringify(options) }]) });
  assert.deepEqual(encoded, { questions: [{ question: "Q?", header: "H", options }] });

  for (const odd of [null, "text", 7, [], {}, { questions: "nope" }, { question: 1, options }]) {
    assert.deepEqual(prepare(odd), odd);
  }
  assert.equal(valid(prepare({})), false);
});
