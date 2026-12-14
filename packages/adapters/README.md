# packages/adapters — 拡張アダプターの置き場

コア（`@kuroko/core`）の**公開ポートを実装するだけ**で足せる外部連携を、1サービス1パッケージで置きます。コア本体はここを import しません。アダプタを足すときにコアを変更する必要はありません（参照実装 [`stdout/`](stdout/) で確認済み）。

```
packages/adapters/
├── stdout/             → @kuroko/adapter-stdout       （参照実装。SpecExporter を標準出力に。非公開）
├── slack/              → @kuroko/adapter-slack        （予定: 人間ゲートを Slack で）
├── github/             → @kuroko/adapter-github       （予定: Spec を Issue に起票）
└── store-redis/        → @kuroko/adapter-store-redis  （予定: RunStore の永続化）
```

## コアに入れるか、ここに置くか

| 条件 | 置き場所 |
|---|---|
| テスト・ローカル実行に必要で、外部 SDK も認証も要らない（memory, ai-sdk） | コア同梱（`@kuroko/core/adapters/*`） |
| 外部サービスの SDK・認証・ネットワークが要る（Slack, GitHub, Redis, Postgres） | `packages/adapters/*` |
| 特定ベンダーのモデル API に強く依存する | `packages/adapters/*` |

判断に迷ったら「コアの実行時依存を増やすか」で決めます。増やすなら外に出します。

## 実装できるポート

すべて `@kuroko/core` のルートから型として import できます。

| ポート | 形 | 渡し方 | コアが呼ぶタイミング |
|---|---|---|---|
| `ModelPort` | `generateObject({ schema, system, prompt, temperature?, maxOutputTokens?, abortSignal? })` → `{ object, modelId, usage? }` | `createReqPmAgent({ model, judgeModel? })` | Intake・PM・Spec Critic・採点のたび |
| `RunStore` | `create` / `load` / `save(snapshot, { expectedVersion })` / `appendEvent` / `list` | `createReqPmAgent({ store })` | 状態が変わるたび |
| `HumanGateHandler` | `(gate, { runId, draft?, signal? }) => Promise<HumanDecisionInit \| undefined>` | `createReqPmAgent({ onHumanGate })` | ゲートを開いたとき |
| `SpecExporter` | `export(spec, { runId, source, inputHash? })` → `{ refs }` | 利用側が呼ぶ（下記） | **呼ばない**（`ReqPmConfig.exporter` は受け付けてメソッドの有無を検査するだけ） |
| `Logger` / `Clock` / `IdGenerator` / `Redactor` | 観測・時刻・ID・PII 除去 | `createReqPmAgent({ logger, clock, idGenerator, redactor })` | ログ出力・時刻と ID の採番・モデルへ送る前 |

`SpecExporter` は、現在のコアが自分から呼ばないポートです。確定した Spec を外へ出すときは、利用側が `completed` を受け取った後に呼びます。

```ts
const run = await agent.start({ feedback })
if (run.status === 'completed') {
  const snapshot = await agent.getRun(run.runId)
  const { refs } = await exporter.export(run.spec, {
    runId: run.runId,
    source: snapshot.input.source,
    inputHash: snapshot.inputHash,
  })
}
```

各ポートの契約（失敗の伝え方・楽観的ロック・冪等など）は `@kuroko/core` の README と [docs/architecture.md §6.2](../../docs/architecture.md#62-ポート定義) にあります。`RunStore` を実装するなら、`@kuroko/core/testing` の `describeRunStoreContract()` で契約テストを通してください（コアの `inMemoryStore()` と CLI のファイル Store も同じものを通しています）。使い方は下の「テストの方針」にあります。

## 追加手順

[`stdout/`](stdout/) をコピーして始めるのが早道です。

1. `packages/adapters/<name>/` を作り、`package.json` を用意する
   - 名前: `@kuroko/adapter-<name>`
   - `peerDependencies` に `@kuroko/core` と、使う外部 SDK を入れる。コアの範囲は `"^<コアの現在のバージョン>"`（ワークスペースにリンクされる。`"*"` は公開時に任意のコアを受け入れてしまうため使わない）
   - `dependencies` は最小限
   - `exports` は ESM / CJS それぞれに `types` → `default`（コアと同じ形式。[package.md §3](../../docs/package.md#3-corekurokocore)）。ビルドは `tsup`（`format: ['esm', 'cjs']`, `dts: true`）
   - まだ公開しないものは `"private": true` にする
2. コアの**公開ポート**（上の表）を実装する
   - import してよいのは `@kuroko/core` の `exports` に載ったパス（`@kuroko/core`・`/adapters/ai-sdk`・`/adapters/memory`・`/eval`・`/testing`）だけ。`packages/core/src/**` や `@kuroko/core/dist/**` は `npm run boundaries`（dependency-cruiser）が拒否する
   - コアに足りないものがあれば、アダプタ側で回避せず Issue を立てて相談する（コアの変更は ADR が要る）
3. テストを書く（下の「テストの方針」）
4. README を書く（設定例・必要な環境変数・権限・失敗時の挙動）
5. ルートの `workspaces`（`packages/adapters/*`）に拾われることを確かめる。`npm install` の後に `npm ls -ws` で表示され、`npm run build` / `test` / `typecheck` が core → cli → adapters の順で回る
6. 公開するなら changesets で変更を記録する。アダプタは core / cli の fixed グループに入れず、独立したバージョンで出す

## テストの方針

- 外部サービスはモックし、アダプタの変換ロジック（Spec → Issue 本文、ゲート → Slack のメッセージ、ボタンの値 → `HumanDecisionInit` など）を検証する
- 認証情報がなくても走る単体テストを必須にする。実サービスを叩く統合テストは別のスクリプトに分け、CI の既定では回さない
- パイプラインと繋いだ確認は、`@kuroko/core/testing` の `createFakeModel()` と `@kuroko/core/adapters/memory` の `inMemoryStore()` で run を進めて行う（`stdout/test/stdout-exporter.test.ts` が例）
- コアの内部（`src`）は import しない。テストも利用者と同じ公開 API だけを使う
- `RunStore` を実装したら、`@kuroko/core/testing` の契約テストを通す。テストランナーの `describe` / `it` を渡すと、`create` / `save` / `appendEvent` / `load` / `list` の契約（楽観的ロック・`snapshot.events` の無視・`seq` の連番・`null` の返し方・オブジェクトを共有しない・絞り込み）を検査するテスト群が登録される。`createStore` はテストごとに呼ばれるので、毎回空の store（Redis ならキーの接頭辞、Postgres ならスキーマを分けるなど）を返す。store 固有のテスト（同時書き込み・ロックなど）には `createRunSnapshot()` を使う

  ```ts
  import { createRunSnapshot, describeRunStoreContract } from '@kuroko/core/testing'
  import { describe, expect, it } from 'vitest'
  import { redisRunStore } from '../src'

  const createStore = () => redisRunStore({ prefix: `test-${crypto.randomUUID()}` })

  describeRunStoreContract(createStore, { describe, it, name: 'redisRunStore' })

  describe('redisRunStore', () => {
    it('accepts only one of two concurrent saves from the same version', async () => {
      const store = createStore()
      await store.create(createRunSnapshot())
      const results = await Promise.allSettled([
        store.save(createRunSnapshot({ version: 2, status: 'drafting' }), { expectedVersion: 1 }),
        store.save(createRunSnapshot({ version: 2, status: 'critiquing' }), { expectedVersion: 1 }),
      ])
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    })
  })
  ```

## 守ること

- **認証情報をログに出さない**。ログに渡す文字列は `Redactor` を通す
- **失敗時にコアの run を壊さない**。アダプタのエラーは呼び出し側へ返し、勝手に再試行しない（モデル呼び出しのリトライはコアの責務。`ModelPort` は一時的な失敗を `KurokoError('model_unavailable')`、出力の不正を `KurokoError('invalid_model_output')` で伝える）
- **人間の判断を代行しない**。承認アダプタは「人間が押した結果」だけを返す。`risk` ゲートを自動で選ばない。自動で決めるのは明示的な設定がある場合だけ
- **外部への送信内容を最小化する**。`SpecExportContext` には原文と `meta` が入っていない。Issue に起票する場合も Spec と `runId` / `source` / `inputHash` だけを使い、原文や個人情報を足さない

## 予定しているアダプタの雛形

いずれも実装はまだです。作るときは上の追加手順に沿って、次のポートを実装します。

### `@kuroko/adapter-slack`（人間ゲートを Slack で）

- 実装するポート: `HumanGateHandler`
- 流れ: ハンドラはゲートを Slack に投稿して `undefined`（保留）を返し、run は `awaiting_human` で止まる。人間がボタンを押したら、Slack のイベントを受けたサーバが `agent.resume({ runId, gateId, decision })` を呼ぶ（ハンドラの中で人間を待ち続けない）
- 投稿に載せるもの: `title` / `contextSummary` / `question` / 選択肢の `label` と `consequences` / 推奨 / `evidence`（事実 ID。引用は `getRun()` の `triage.facts` から引く）/ `deadlineAt`
- 決定: ボタンは `{ type: 'choose', optionId, decidedBy: <Slack のユーザー ID> }`、自由記述は `{ type: 'answer', text }`、却下は `{ type: 'reject', reason }`。`needs_input` のゲート（Intake の段階）に `answer` を返すときは元のフィードバックも `resume()` に渡す
- 期限: `gateTimeout` を使うなら、定期的に `agent.expire({ runId })` を呼ぶ（リマインドは Slack 側の都合で）
- 再開に永続化する `RunStore` が要る（`store-redis` などと組み合わせる）
- 必要な権限: `chat:write`、Interactivity の Request URL。署名（signing secret）を検証してから `resume()` を呼ぶ

### `@kuroko/adapter-github`（Spec を Issue に起票）

- 実装するポート: `SpecExporter`
- 本文は `formatSpecMarkdown(spec)` を使い、`provenance`（runId・モデル・プロンプト版）を添える。原文は載せない
- `refs` には作った Issue の URL を返す。同じ `specId` と `version` で二度起票しないよう、既存の Issue を検索するかラベルで判定する
- 呼ぶのは利用側（`completed` の後、人間が確定を承認してから）
- 必要な権限: 対象リポジトリの Issues への書き込み（fine-grained token か GitHub App）

### `@kuroko/adapter-store-redis` / `@kuroko/adapter-store-postgres`（RunStore の永続化）

- 実装するポート: `RunStore`
- `save` の版の比較と置き換え、`appendEvent` の `seq` の検査を不可分にする（Redis なら Lua / `WATCH`、Postgres なら行ロックか `UPDATE ... WHERE version = $expected`）
- `save` は `snapshot.events` を無視し、イベント列は `appendEvent` の結果を正とする
- 契約テスト（`@kuroko/core/testing` の `describeRunStoreContract()`。上の「テストの方針」）を通す
