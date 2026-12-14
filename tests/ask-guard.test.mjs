import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { registerAskGuard } = await jiti.import("../index.ts");

function harness() {
	const handlers = {};
	registerAskGuard({ on: (name, fn) => { handlers[name] = fn; } });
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
