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
	// Read-only retrieval passes: context-mode search/resume, web search/fetch.
	for (const tool of ["ctx_search", "ctx_resume", "web_search", "code_search", "fetch_content", "get_search_content", "source_check"]) {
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

test("dispatched unit session bypasses ask guard entirely", () => {
	// No plan enforcement here: the todo fork's plan guard owns that.
	const h = harness(["todo"]);
	h.turn("按 docs/units/expedition-bench-split.md 工作");
	assert.equal(h.call("read")?.block, undefined);
	assert.equal(h.call("edit")?.block, undefined);
	assert.equal(h.call("subagent")?.block, undefined);
	assert.equal(h.call("todo", { action: "create", tasks: [{ subject: "拆分" }] })?.block, undefined);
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
	// Help/version/list inspection of known CLIs passes.
	for (const command of [
		"pi --help", "pi -h", "pi --version", "pi list", "pi mcp list",
		"pi install --help", "orca --help", "orca agent list --json",
		"orca worktree list --json", "orca terminal list",
		"orca status --json", "orca worktree ps --json",
		"godot --help", "godot --version", "godot4 --version",
	]) {
		assert.equal(h.call("bash", { command })?.block, undefined, command);
	}
	// Mutating subcommands and generic --help execution stay blocked.
	for (const command of [
		"pi install npm:x", "pi update", "pi config", "pi remove npm:x",
		"orca agent launch --agent pi", "orca worktree create --name x",
		"orca terminal send --text hi", "godot --headless -s run.gd",
		"./script.sh --help", "pi --help; rm -rf x", "pi list --output=/tmp/x",
	]) {
		assert.equal(h.call("bash", { command })?.block, true, command);
	}
});
