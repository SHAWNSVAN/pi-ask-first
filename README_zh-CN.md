# rpiv-ask-user-question-lean

Pi 的结构化提问工具，短 prompt，强触发。个人 fork，与上游无隶属关系。

上游链：[juicesharp/rpiv-ask-user-question](https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-ask-user-question)（运行时，钉 2.16.0）→ [kunkun9527/rpiv-ask-user-question-lean](https://github.com/kunkun9527/rpiv-ask-user-question-lean)（lean 外壳）→ 本 fork。完整文档看上游；本 README 只讲本 fork 改了什么。

## 安装

```bash
pi install git:github.com/SHAWNSVAN/rpiv-ask-user-question-lean
# 或本地 checkout（先装依赖，pi install . 不会代劳）：
npm ci && pi install .
```

需要 Pi `>=0.84.1`、Node.js `>=22.19.0`。不要和原版或其他包装同时装，工具会注册两次。

## 相对 kunkun9527/rpiv-ask-user-question-lean 的个人修改

- 恢复强触发：需求不具体（目标、范围、做法、验收标准没定）时先问再执行，不要猜着开干；多轮提问明确欢迎。
- guidelines 补回 label（≤60 字符）和 header（≤16 字符）长度限制，因为 schema 描述已被剥掉。
- 其余都是 lean 外壳的：精简工具 prompt（常驻约 220，原版约 1,258）、参数容错、RPC 卡片流。运行时行为是上游的。

## License

MIT。运行时 © juicesharp；lean 外壳 © kunkun9527。
