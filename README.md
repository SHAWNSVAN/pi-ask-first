# pi-ask-first

[简体中文](README.zh-CN.md)

A Pi extension for structured questions behind a compact tool prompt, with a per-turn ask-first guard when the user explicitly requests clarification before work starts. Personal fork; not affiliated with upstream.

## Features

- Registers `ask_user_question` for 1–4 questions, each with 2–4 options. Options support descriptions; single-select comparisons can include previews, and multi-select is available for non-exclusive choices.
- Restores model guidance for option labels (`<=60` characters), question headers (`<=16` characters), putting recommendations first with `(Recommended)`, using multi-select only for non-exclusive choices, and using previews only for useful single-select comparisons.
- Keeps model-facing metadata compact by removing schema descriptions and using one prompt guideline.
- Repairs flattened single-question arguments, misplaced fields beside a one-item `questions` array, and missing headers derived from question text before validation. It does not overwrite supplied values.
- Provides a per-turn ask-first guard: when the user asks to be questioned first, mutating tools and subagent dispatch stay blocked until `ask_user_question` is called, while read-only exploration and whitelisted read-only shell commands remain available.
- In RPC hosts, presents questions as cards with back navigation and multi-select toggles; multi-question flows add a review step for editing earlier answers and adding an optional supplemental note, submitted as the questionnaire's global note. The RPC prompt tells the model not to send previews.
- Posts questions longer than 160 normalized characters in full to the transcript, shows a shortened card title, and restores the full text in the tool result.

## Install

```bash
pi install npm:@shawn-svan/pi-ask-first
# or
pi install git:github.com/SHAWNSVAN/pi-ask-first
# or from a local checkout (install dependencies first):
npm ci && pi install .
```

## Requirements

- Pi `>=0.84.1`
- Node.js `>=22.19.0`
- Do not install it alongside upstream or another wrapper, or `ask_user_question` is registered twice.

## Usage

When a request is underspecified, the model is told to ask before executing instead of guessing, and multiple rounds of questions are allowed. Each `ask_user_question` call can collect answers to 1–4 questions.

To activate the guard for a turn, explicitly ask to clarify first, for example "ask me first" or "先问我再动手". The guard applies only to that user turn, and a later ordinary turn is unrestricted. A built-in bypass phrase such as `不用问` prevents it from arming. A session without `ask_user_question` in its active tool set never arms the guard.

## Upstream and fork changes

This plugin is a personal fork of [kunkun9527/rpiv-ask-user-question-lean](https://github.com/kunkun9527/rpiv-ask-user-question-lean), a lean facade over [juicesharp/rpiv-ask-user-question](https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-ask-user-question) whose runtime is pinned at `2.16.0`.

The lean facade contributes compact model-facing metadata, forgiving argument handling, and the RPC card flow. This fork restores the strong ask-first guidance and label/header limits, adds the per-turn ask-first guard, and displays long questions in full in the transcript. Questionnaire runtime behavior continues to come from upstream.

## Development

```bash
npm ci
npm run check
```

`npm run check` runs the TypeScript typecheck and Node test suite. The tests use local harnesses and do not open the interactive questionnaire.

## License

MIT. Runtime © juicesharp; lean facade © kunkun9527.
