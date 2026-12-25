# pi-ask-first

[English](README.md)

一个 Pi 结构化提问扩展：模型可见工具文本保持精简，并在用户明确要求先澄清再执行的回合启用 ask-first 保护。个人 fork，与上游无隶属关系。

## 功能

- 注册 `ask_user_question`，每次可提出 1–4 个问题，每题 2–4 个选项。选项可带说明；单选对比可提供 preview，非互斥选择可使用多选。
- 恢复模型提示规则：选项 label 最长 60 字符，问题 header 最长 16 字符，推荐项放在首位并标记 `(Recommended)`，多选只用于非互斥选择，preview 只用于有价值的单选对比。
- 移除 schema 描述并仅保留一条提示规则，使模型可见的 `ask_user_question` 元数据保持精简。
- 在校验前修复平铺的单问题参数、留在单项 `questions` 外层的字段，以及可根据问题文本推导的缺失 `header`；不覆盖已有值。
- 按回合提供 ask-first 保护：当用户要求先提问时，在调用 `ask_user_question` 前阻止修改类工具和子代理派发，但仍允许只读探索及白名单内的只读 shell 命令。
- 在 RPC 宿主中，以卡片流程呈现问题，支持返回上一题和多选切换；多个问题时增加复查步骤，可返回修改答案并添加可选的补充信息，提交后作为问卷的 global note。RPC prompt 会要求模型不要发送 preview。
- 超过 160 个规范化字符的问题会完整写入对话记录，卡片标题使用缩短文本，工具结果再恢复完整问题。

## 安装

```bash
pi install npm:@shawn-svan/pi-ask-first
# 或
pi install git:github.com/SHAWNSVAN/pi-ask-first
# 或从本地 checkout 安装（需先安装依赖）：
npm ci && pi install .
```

## 要求

- Pi `>=0.84.1`
- Node.js `>=22.19.0`
- 不要与上游或另一个包装同时安装，否则 `ask_user_question` 会重复注册。

## 用法

需求不明确时，模型会被要求先调用 `ask_user_question` 确认目标、范围、做法和验收标准，而不是猜测后直接开始；允许分多轮提问。每次 `ask_user_question` 调用可收集 1–4 个问题的答案。

要让当前回合启用保护，在用户消息中明确要求先澄清，例如 “ask me first” 或 “先问我再动手”。保护只对当前用户回合生效，后续普通回合恢复不受限；`不用问` 等内置跳过短语会阻止触发。当前会话未启用 `ask_user_question` 工具时，保护不会启用。

## 上游与 fork 变更

本插件是 [kunkun9527/rpiv-ask-user-question-lean](https://github.com/kunkun9527/rpiv-ask-user-question-lean) 的个人 fork；该仓库是基于 [juicesharp/rpiv-ask-user-question](https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-ask-user-question) 的 lean 外壳，运行时固定为 `2.16.0`。

lean 外壳提供精简的模型可见元数据、参数容错和 RPC 卡片流。本 fork 恢复强 ask-first 指导及 label/header 长度限制，加入按回合的 ask-first 保护，并在对话记录中完整显示长问题。问卷的运行时行为仍来自上游。

## 开发

```bash
npm ci
npm run check
```

`npm run check` 会执行 TypeScript 类型检查和 Node 测试；测试使用本地 harness，不会打开交互式问卷。

## 许可证

MIT。运行时 © juicesharp；lean 外壳 © kunkun9527。
