# @wasao/kuroko-adapter-stdout（参照実装・非公開）

確定した Spec を標準出力に書き出す `SpecExporter` の参照実装です。`@wasao/kuroko` の公開 API（`SpecExporter` / `formatSpecMarkdown` / `formatSpecJson`）だけで作れ、コアに手を入れずにアダプタを足せることを確かめるために置いています。npm には公開しません（`private: true`）。

Slack / GitHub Issue などのアダプタを作るときの雛形として使ってください。手順は [packages/adapters/README.md](../README.md) にあります。

## 使い方

```ts
import { createReqPmAgent } from '@wasao/kuroko'
import { createStdoutExporter } from '@wasao/kuroko-adapter-stdout'

const exporter = createStdoutExporter({ format: 'markdown' })
const run = await agent.start({ feedback })
if (run.status === 'completed') {
  const snapshot = await agent.getRun(run.runId)
  await exporter.export(run.spec, {
    runId: run.runId,
    source: snapshot.input.source,
    inputHash: snapshot.inputHash,
  })
}
```

現在のコアは `ReqPmConfig.exporter` を受け付けますが、自分からは呼びません。確定した Spec を出すときは、上のように利用側が `completed` の後で `export()` を呼びます。

| オプション | 既定 | 意味 |
|---|---|---|
| `format` | `'markdown'` | `'markdown'`（`formatSpecMarkdown`）か `'json'`（`formatSpecJson`） |
| `language` | `'ja'` | Markdown の見出しの言語（`'ja'` / `'en'`） |
| `write` | `process.stdout.write` | 書き出し先。テストでは配列に溜める関数を渡す |

戻り値の `refs` は `stdout:<runId>:<specId>@<version>` です。

## 境界

- import してよいのは `@wasao/kuroko` の `exports` に載ったパスだけです（`npm run boundaries` が検査します）
- 原文と `meta` は `SpecExportContext` に入っていないので、外部に送りようがありません。Spec と `runId` / `source` / `inputHash` だけを扱います
- 失敗したら例外を呼び出し側へ返し、自分では再試行しません

## テスト

`test/stdout-exporter.test.ts` は、`@wasao/kuroko/testing` のフェイクモデルと `@wasao/kuroko/adapters/memory` で run を `completed` まで進め、その Spec を書き出します。外部サービスも認証情報も要りません。
