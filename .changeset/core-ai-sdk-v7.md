---
'@kuroko/core': minor
'@kuroko/cli': minor
---

**破壊的変更**: 任意の peer 依存 `ai` の対応範囲を `^5.0.0` から `^7.0.0` に変えた（`@kuroko/core` と `@kuroko/cli` の両方）。ai@5 は最新版（5.0.299）でも `@ai-sdk/provider-utils` → `undici@5` → `@fastify/busboy` の経路で high の脆弱性（GHSA-x8mw-p69m-v3mx / GHSA-gxm5-99cw-xjw9）を持ち、5 系の範囲では解消できないため。

`@kuroko/core/adapters/ai-sdk` の `createAiSdkModel` は ai@7 の `generateText`（`output: Output.object({ schema })`）を呼ぶ（ai@7 で非推奨になった `generateObject` は使わない）。`AiSdkLanguageModel` は `specificationVersion` が `'v2'` / `'v3'` / `'v4'` のモデル（ai@7 の `LanguageModel` と同じ範囲）を受け付けるようにした。`ModelPort` の契約とエラーの変換（`invalid_model_output` / `model_unavailable` / `retryAfterMs`）は変わらない。空の応答が `length` / `content-filter` などで止まったときの `NoOutputGeneratedError` も `invalid_model_output` に変換する。

- ai@7 は ESM のみで配布されている。`@kuroko/core/adapters/ai-sdk` を CommonJS（`require`）で読む場合は Node.js 22.12 以上が必要

移行方法: `ai` を 7 系に、プロバイダのパッケージを ai@7 に対応する版（例: `@ai-sdk/anthropic` 4 系、`@ai-sdk/openai` 4 系）に上げる。`createAiSdkModel` の呼び出しは変えなくてよい。

```bash
npm install ai@^7 @ai-sdk/anthropic@^4
```
