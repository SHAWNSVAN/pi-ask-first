import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { registerAskGuard } = await jiti.import("../index.ts");

function harness(tools = []) {
	const handlers = {};
	registerAskGuard({
		on: (name, fn) => { handlers[name] = fn; },
		getAllTools: () => tools.map((name) => ({ name })),
	});
	return {
		turn: (prompt) => handlers.before_agent_start({ messageType: "user", prompt }),
		call: (toolName, input = {}) => handlers.tool_call({ toolName, input }),
	};
}

test("blocks mutating tools before ask, allows read-only", () => {
	const h = harness();
	h.turn("帮我把战斗系统改一下");
	assert.equal(h.call("edit")?.block, true);
	assert.equal(h.call("subagent")?.block, true);
	assert.equal(h.call("bash", { command: "rm -rf x" })?.block, true);
	assert.equal(h.call("bash", { command: "cat a | tee b" })?.block, true);
	assert.equal(h.call("read")?.block, undefined);
	assert.equal(h.call("bash", { command: "git status" })?.block, undefined);
	h.call("ask_user_question");
	assert.equal(h.call("edit")?.block, undefined);
});

test("bypass markers and dispatched sessions", () => {
	const h = harness();
	h.turn("不用问，直接做");
	assert.equal(h.call("edit")?.block, undefined);
	h.turn("按 docs/units/expedition-bench-split.md 工作");
	assert.equal(h.call("edit")?.block, undefined);
	h.turn("再改一个地方");
	assert.equal(h.call("write")?.block, undefined);
});

test("only the first turn is guarded", () => {
	const h = harness();
	h.turn("帮我把战斗系统改一下");
	assert.equal(h.call("edit")?.block, true);
	h.call("ask_user_question");
	assert.equal(h.call("edit")?.block, undefined);
	h.turn("再改一个地方");
	assert.equal(h.call("edit")?.block, undefined);
});

test("orchestrator unit session must publish a todo plan first", () => {
	const h = harness(["todo"]);
	h.turn("按 docs/units/expedition-bench-split.md 工作");
	assert.equal(h.call("read")?.block, undefined);
	assert.equal(h.call("bash", { command: "git status" })?.block, undefined);
	assert.equal(h.call("edit")?.block, true);
	assert.equal(h.call("subagent")?.block, true);
	assert.equal(h.call("bash", { command: "orca worktree create x" })?.block, true);
	h.call("todo", { action: "create", tasks: [{ subject: "拆分" }] });
	assert.equal(h.call("edit")?.block, undefined);
	assert.equal(h.call("subagent")?.block, undefined);
});

test("plan guard skipped without todo tool or for task sessions", () => {
	const noTodo = harness();
	noTodo.turn("按 docs/units/expedition-bench-split.md 工作");
	assert.equal(noTodo.call("edit")?.block, undefined);
	const executor = harness(["todo"]);
	executor.turn("按 docs/tasks/split-bench.md 工作");
	assert.equal(executor.call("edit")?.block, undefined);
});

test("read-only bash whitelist has no write/exec escape", () => {
	const h = harness();
	h.turn("帮我把战斗系统改一下");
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
});
