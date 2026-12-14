# rpiv-ask-user-question-lean

Structured questions for Pi behind a short tool prompt, with a strong ask-first trigger. Personal fork; not affiliated with upstream.

Upstream chain: [juicesharp/rpiv-ask-user-question](https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-ask-user-question) (runtime, pinned 2.16.0) → [kunkun9527/rpiv-ask-user-question-lean](https://github.com/kunkun9527/rpiv-ask-user-question-lean) (lean facade) → this fork. Full docs live upstream; this README only covers what this fork changes.

## Install

```bash
pi install git:github.com/SHAWNSVAN/rpiv-ask-user-question-lean
# or, from a local checkout (install dependencies first — pi install . does not):
npm ci && pi install .
```

Requires Pi `>=0.84.1` and Node.js `>=22.19.0`. Don't install it alongside upstream or another wrapper, or the tool registers twice.

## Personal changes vs kunkun9527/rpiv-ask-user-question-lean

- Strong ask-first trigger restored: the description tells the model to ask whenever the request is underspecified — goals, scope, approach, or acceptance criteria not concrete — instead of guessing and starting work. Asking in several rounds is explicitly fine.
- Label (≤60 chars) and header (≤16 chars) limits put back into the guidelines, since the schema descriptions are stripped.
- Everything else is the lean facade's: condensed tool prompt (~220 resident tokens vs ~1,258 upstream), forgiving arguments, RPC card flow. Runtime behavior is upstream's.

## License

MIT. Runtime © juicesharp; lean facade © kunkun9527.
