// GENERATED from agent-project-template/conventions/lean-conventions.json
// manifest sha256: f5207a9314234a04
// Do not hand-edit. Edit the manifest and run sync-conventions.py.
export const CONVENTIONS = {
  "version": 1,
  "paths": {
    "unitsDir": "docs/units",
    "tasksDir": "docs/tasks"
  },
  "tools": {
    "readonly": [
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
      "load_tools"
    ],
    "deferred": [
      "mcp",
      "web_access",
      "grep",
      "find",
      "ls",
      "ctx_batch",
      "ctx_batch_execute",
      "ctx_execute_file",
      "ctx_fetch_and_index",
      "ctx_index",
      "ctx_resume",
      "ctx_stats",
      "ctx_doctor",
      "ctx_upgrade",
      "ctx_purge",
      "ctx_insight"
    ],
    "keepers": [
      "read",
      "bash",
      "edit",
      "write",
      "ctx_execute",
      "ctx_search",
      "ask_user_question",
      "todo",
      "subagent",
      "compress",
      "acp_context",
      "codegraph_explore",
      "load_tools"
    ],
    "dispatch": [
      "ctx_execute",
      "ctx_batch",
      "ctx_batch_execute",
      "ctx_execute_file"
    ],
    "executorDisallowed": [
      "ask_user_question"
    ]
  },
  "thresholds": {
    "docsSlimCapBytes": 3800,
    "codegraphCapBytes": 4000,
    "contextModeCutBytes": 4096,
    "rtkReadMaxLines": 80
  },
  "patterns": {
    "rtkRead": "^\\s*rtk\\s+read\\s+\\S+(?:\\s+--head-lines\\s+(\\d+))?\\s*$",
    "orcaDispatch": "\\borca(?:-ide)?\\s+(agent\\s+launch|worktree\\s+create|terminal\\s+(create|send))\\b"
  },
  "names": {
    "acpSection": "acp_context",
    "codegraphHintSentinel": "# CodeGraph — indexed",
    "codegraphDb": ".codegraph/codegraph.db"
  }
} as const;
export const DISPATCHED_PATH = new RegExp(
  `${CONVENTIONS.paths.unitsDir}/|${CONVENTIONS.paths.tasksDir}/`,
);
