# @kuroko/core

顧客のフィードバックを、エンジニアと実装エージェントがそのまま着手できる**実行可能な Spec** に変える TypeScript ライブラリ。

- 受付（Intake / Triage）: 事実・課題・再現条件・期待結果・不明点を、原文の引用付きで構造化する
- PM: 長文 PRD ではなく、完了条件（Acceptance Criteria）・触ってはいけない範囲・迷ったときの優先順位を持つ型付き Spec を出力する
- Human Gate: 方針が分かれる点で止まり、人間の判断を待つ（中断・再開できる）
- Eval: 社内のルーブリックと Golden Dataset で、プロンプトと設計を自動採点する

モデル・保存先・承認フローはすべて注入（DI）できるため、特定の AI フレームワークや Web フレームワークに縛られません。

## インストール

```bash
npm install @kuroko/core zod
# Vercel AI SDK のアダプタを使う場合
npm install ai @ai-sdk/openai
```

- 対応 Node.js: 22 以上
- peer: `zod` 4 系（必須）、`ai` 5 系（`@kuroko/core/adapters/ai-sdk` を使う場合のみ）
- ESM / CommonJS の両方に対応しています（`require('@kuroko/core')` も可）。TypeScript では `moduleResolution` を `bundler` / `node16` / `nodenext` のいずれかにしてください

## 使い方

```ts
import { createReqPmAgent, formatSpecMarkdown } from '@kuroko/core'
import { createAiSdkModel } from '@kuroko/core/adapters/ai-sdk'
import { inMemoryStore } from '@kuroko/core/adapters/memory'
import { openai } from '@ai-sdk/openai'

const agent = createReqPmAgent({
  model: createAiSdkModel({ model: openai('gpt-4.1'), temperature: 0 }),
  store: inMemoryStore(),
  onHumanGate: async (gate) => {
    // Slack / CLI / Web のどれでも。ここでは推奨があれば選び、なければ保留する例
    const recommended = gate.options.find((o) => o.recommended)
    return recommended && gate.kind !== 'risk'
      ? { type: 'choose', optionId: recommended.id }
      : undefined // 保留すると start() は awaiting_human を返す
  },
})

const run = await agent.start({
  feedback: { source: { kind: 'support_ticket', id: 'TCK-1042' }, text: rawText },
})

if (run.status === 'completed') {
  console.log(formatSpecMarkdown(run.spec)) // 型付き Spec を人間向けに整形
}

if (run.status === 'awaiting_human') {
  console.log(run.gate.question) // 人間の判断待ち。resume() は次の段階（Phase 2）で実装
}
```

## 公開 API

すべて `@kuroko/core` のルートからインポートできます。Zod スキーマは同名の型（`z.infer`）としても使えます（例: `Spec` はスキーマであり型でもある）。

### 関数・クラス

| シンボル | 説明 |
|---|---|
| `createReqPmAgent(config)` | エージェントを作る。`model` と `store` は必須で、欠けていれば `KurokoError('invalid_config')` を投げる |
| `defineRubric(input)` | ルーブリックを検証して返す。重みの合計が 1.0 ± 0.001 でなければ `KurokoError('invalid_rubric')` |
| `validateSpec(input, options?)` | スキーマ検証と SpecLint（finalize 相当）をまとめて行い、`{ ok: true, spec }` か `{ ok: false, issues }` を返す |
| `specLint(spec, options?)` | Spec の決定的な検証（モデル不使用）。`SpecIssue[]` を返す |
| `formatSpecMarkdown(spec, options?)` | Spec を人間向けの Markdown に整形する。`options.language`（`'ja'`（既定）/ `'en'`）は見出しと項目名の言語で、本文は翻訳しない。任意項目が空のセクションは出さない。モデルが書いた本文と ID の `<` は `&lt;` にするので、HTML として描画してもタグとして解釈されない |
| `formatSpecJson(spec)` | Spec を JSON 文字列（2スペースのインデント）にする。`Spec` のスキーマで解析し直してから出すので、キーはスキーマ定義の順に並び、入力のキー順に左右されない |
| `createDefaultRedactor()` | `Redactor` の既定実装。メールアドレス・電話番号（国内/国際）・Luhn を通るカード番号・住所らしき文字列を `[EMAIL]` / `[PHONE]` / `[CARD]` / `[ADDRESS]` に置き換える。正規表現による近似。氏名は誤検知が多いため対象外で、必要なら独自の `Redactor` で補う。`createReqPmAgent({ redactor: createDefaultRedactor(), ... })` のように渡したときだけ、モデルへ送る前に適用される |
| `KurokoError` | コアが投げる例外。`code` は `invalid_config` / `invalid_rubric` / `invalid_human_decision` / `invalid_input` / `invalid_model_output` / `model_unavailable` / `not_implemented` / `run_not_found` / `version_conflict` |
| `isKurokoError(error)` | `KurokoError` かどうかを `name` と `code` で判定する型ガード |

### 定数

| シンボル | 説明 |
|---|---|
| `SCHEMA_VERSION` | 契約のバージョン（`'1'`） |
| `KUROKO_ERROR_CODES` | `KurokoError` の `code` の一覧 |
| `SPEC_LINT_RULES` | SpecLint のルール ID と重要度の表 |
| `UNVERIFIABLE_TERMS` | `AC_UNVERIFIABLE` の判定語リスト |
| `DEFAULT_MAX_HUMAN_GATES` | 1 run あたりの人間ゲートの既定上限（3） |

### Zod スキーマ（契約）

| 分類 | シンボル |
|---|---|
| 入力 | `FeedbackInput`, `FeedbackSource`, `FeedbackSourceKind`, `FeedbackAttachment`, `StoredFeedbackInput` |
| Intake / Triage | `TriageResult`, `Fact`, `Evidence`, `Problem`, `Unknown`, `ExpectedOutcome`, `RequestedSolution` |
| Spec | `Spec`, `SpecDraft`, `AcceptanceCriterion`, `AcceptanceMetric`, `OutOfScope`, `Constraint`, `PriorityRule`, `Assumption`, `Goal`, `OpenQuestion`, `Risk`, `TestPlanItem`, `Traceability`, `SpecProvenance` |
| Spec Critic | `CritiqueReport`, `CritiqueFinding` |
| 人間ゲート | `HumanGate`, `HumanGateKind`, `HumanGateOption`, `HumanDecision`, `DecisionRecord` |
| 評価 | `Rubric`, `RubricDimension`, `RubricAnchor`, `RubricAnchorScore`, `EvalScore`, `DimensionScore`, `DeterministicChecks` |
| 実行 | `RunResult`, `RunSnapshot`, `RunStatus`, `RunEvent`, `RunEventType`, `RunFailureReason`, `RunFailure`, `RunAttempts` |

refine 前の Base スキーマ（`TriageResultBase` / `SpecBase` / `AcceptanceCriterionBase` / `AssumptionBase` / `HumanGateBase` / `RubricBase` / `RubricDimensionBase` / `RunSnapshotBase`）も公開しています。Zod 4 は refine 済みのスキーマに `.omit()` を掛けられないため、`omit` / `pick` / `partial` で派生させるときは Base から作ってください。

`schemaVersion` を省略できる入力用の型として `FeedbackInputInit` / `HumanDecisionInit` / `RubricInit`（`z.input<...>`）も公開しています。

### 型（DI ポートほか）

| シンボル | 説明 |
|---|---|
| `ReqPmConfig` / `ReqPmAgent` | `createReqPmAgent` の設定とエージェント |
| `ModelPort`, `GenerateObjectArgs`, `GenerateObjectResult` | モデル（構造化出力のみ） |
| `RunStore`, `RunListFilter` | run の保存（楽観的ロック） |
| `HumanGateHandler`, `HumanGateContext` | 人間ゲートのハンドラ。決定（`HumanDecisionInit`）を返すか、`undefined` を返して保留する。approve / reject はその場で反映し、それ以外の決定は記録だけして `awaiting_human` を返す |
| `SpecExporter`, `SpecExportContext` | 確定した Spec の出力先 |
| `Logger`, `LogFields`, `Clock`, `IdGenerator`, `Redactor` | 観測・時刻（`Clock.sleep(ms, signal?)` はリトライ待機。任意）・ID・PII 除去 |
| `SpecIssue`, `SpecIssueCode`, `SpecIssueSeverity`, `SpecLintRuleId`, `SpecLintOptions`, `ValidateSpecOptions`, `SpecValidationResult` | SpecLint の入出力 |
| `KurokoErrorCode` | `KurokoError` の `code` |

### エラーの判定

このパッケージは ESM と CommonJS の両方を配布しています。両方が読み込まれる環境では `KurokoError` クラスが2つ存在し、`instanceof KurokoError` が成り立たないことがあります。エラーの判定には `isKurokoError(error)` か `error.code` を使ってください。

```ts
import { isKurokoError } from '@kuroko/core'

try {
  await agent.start({ feedback })
} catch (error) {
  if (isKurokoError(error) && error.code === 'not_implemented') {
    // ...
  }
}
```

`onHumanGate` を指定しない場合、人間の判断が必要になった時点で run は `failed`（`reason: 'no_human_gate_handler'`）になります。暗黙に自動承認することはありません。

### ReqPmAgent

| メソッド | 説明 |
|---|---|
| `start({ feedback, signal? })` | Intake → PM（Spec 草案）→ SpecLint → Spec Critic（最大2周）→ 停止条件の判定 → 確定、の順に実行し、`completed` / `awaiting_human` / `failed` / `cancelled` のいずれかを返す。内部で人間を待ち続けることはない。`feedback` が不正なら `KurokoError('invalid_input')`。`signal` で中断すると中断理由を投げ、run は最後のチェックポイントのまま残る |
| `cancel({ runId, reason? })` | 終了していない run を `cancelled` にする。終了済みならその結果を返す |
| `getRun(runId)` | 保存されている `RunSnapshot`（イベント列を含む）を返す |
| `validate(spec)` | `validateSpec(spec)` と同じ |
| `score(spec, input?)` | 決定論チェックの後に LLM でルーブリック採点し、`EvalScore` を返す。採点モデルは `judgeModel`（なければ `model`）、ルーブリックは `rubric`（なければ `default-v1`）。`input`（原文）を渡すと引用・数値の照合と採点に使う（`redactor` があれば適用してから送る）。決定論の error が1件でもあれば、LLM の点に関係なく `passed: false`。詳しくは `@kuroko/core/eval` の `scoreSpec` |
| `resume(...)` | まだ実装されておらず、`KurokoError('not_implemented')` で reject する |

`getRun` / `cancel` は run がなければ `KurokoError('run_not_found')` を投げます。

停止条件（Critic の重大な指摘が2周で解消しない、指摘を受けた作り直しに失敗した、blocking な未確定事項がある、推測の前提が未確認、Intake の確からしさが低い、課金・認証・個人情報・不可逆操作に関わる、など）に当たると、ゲートを作って `onHumanGate` を呼びます。現在の版での決定の扱いは次のとおりです。

- `undefined`（保留）: `awaiting_human` を返す
- `reject`: run は `cancelled`
- `approve` を選ぶ: 推測の前提を「関係者が確認した」ものとして Spec を確定し、`completed`
- それ以外（`revise` を選ぶ・`answer`・`edit`）: 決定を `RunSnapshot.decisions` に記録して `awaiting_human` を返す（反映は `resume()` の実装後）

Spec Critic と `score()` は `judgeModel` を指定するとそのモデルで、指定しなければ `model` で実行します。

### ModelPort を自作する場合

`ModelPort.generateObject` は構造化出力だけを返します。失敗は次の `KurokoError` で伝えてください（コアがリトライを判断します）。

- 一時的な失敗（レート制限・タイムアウト・5xx）: `KurokoError('model_unavailable')` — 指数バックオフ（1秒・2秒・4秒）で最大3回リトライ。`Retry-After` などで待ち時間が分かれば `new KurokoError('model_unavailable', message, { retryAfterMs })` とすると、バックオフとの長い方だけ待つ
- 構造化出力がスキーマを満たさない: `KurokoError('invalid_model_output')`（`message` に問題点を書く）— 内容を添えて1回だけ再生成

それ以外の例外はリトライせずにそのまま伝わります。戻り値の `object` はコア側でも Zod で検証します。

## サブパス

### `@kuroko/core/adapters/ai-sdk`

```ts
import { createAiSdkModel } from '@kuroko/core/adapters/ai-sdk'
import { anthropic } from '@ai-sdk/anthropic'

const model = createAiSdkModel({ model: anthropic('claude-opus-5-5') })
```

| シンボル | 説明 |
|---|---|
| `createAiSdkModel({ model, temperature?, maxOutputTokens?, providerOptions? })` | Vercel AI SDK（`ai` 5 系）の `generateObject` を `ModelPort` に適合させる。リトライはコアが行うため `maxRetries: 0` で呼び、AI SDK のエラーを上記の `KurokoError` に変換する。`temperature` / `maxOutputTokens` を指定すると、コアがエージェントごとに渡す値より優先される。`providerOptions` はそのまま `generateObject` に渡す（例: `{ anthropic: { thinking: { type: 'disabled' } } }`） |
| `AiSdkModelOptions`, `AiSdkLanguageModel` | オプションの型。`model` は AI SDK 5 のモデル（`specificationVersion: 'v2'`）か、ゲートウェイのモデル ID 文字列 |

`ai` は任意の peer 依存です。このサブパスを使う場合だけ `npm install ai` してください。

### `@kuroko/core/adapters/memory`

```ts
import { inMemoryStore } from '@kuroko/core/adapters/memory'

const store = inMemoryStore()
```

| シンボル | 説明 |
|---|---|
| `inMemoryStore()` | プロセス内の `Map` に保存する `RunStore`。**永続化しないため、テストとローカル実行専用**です（プロセスを跨いだ再開には使えません）。楽観的ロック（`save` の `expectedVersion` が一致しなければ `KurokoError('version_conflict')`）、`appendEvent` は `seq` が次の連番でなければ `version_conflict` にし版を変えない、`save` は `snapshot.events` を無視してイベント列を上書きしない、という `RunStore` の契約どおりに動きます |

### `@kuroko/core/eval`

ルーブリック採点と Golden Dataset の実行です（docs/architecture.md §9）。ファイルは読まないので、JSONL の読み込みは呼び出し側で行います。

```ts
import { checkSpec, defaultRubric, parseGoldenDataset, runDataset, scoreSpec } from '@kuroko/core/eval'

const report = checkSpec(spec, { feedback: { text: rawText } })   // モデルを使わない決定論チェック
const score = await scoreSpec(spec, feedback, { model: judgeModel }) // 決定論チェック + LLM 採点

const { records, errors } = parseGoldenDataset([{ name: 'dev.jsonl', text: jsonl, split: 'dev' }])
const result = await runDataset({ records, model: judgeModel, generate: async (record) => ({ kind: 'spec', spec: await makeSpec(record), phase: 'finalize' }) })
```

| シンボル | 説明 |
|---|---|
| `defaultRubric` | 既定ルーブリック `default-v1`（7軸・各軸 0〜4 のアンカー文・`passThreshold: 0.8`・`minDimensionScore: 2`）。差し替えるときはルートの `defineRubric()`（`@kuroko/core` から import）で作る |
| `checkSpec(spec, options?)` | 決定論チェック（スキーマ・SpecLint・AC の数・traceability・引用の一致・未定義語・`expectations`）。`{ specId, checks: DeterministicChecks, issues, passed }` を返し、例外は投げない。`options.phase: 'draft'` で `SpecDraft` として検査する |
| `scoreSpec(spec, input, options)` | `checkSpec` の後に `options.model` で採点し、`EvalScore`（`judge.modelId` / `judge.promptVersion`（`judge-v1`）/ `rubricVersion` を含む）を返す。temperature 0、構造化出力が不正なら1回だけ修復する。`input` は `agent.score` と同じ `FeedbackInputInit \| undefined` |
| `parseGoldenDataset(input)` | JSONL の文字列（または `{ name, text, split? }[]`）を解析し、`{ records, errors }` を返す純粋関数。行番号つきでエラーを返す。行の `split` は省略するとソースの `split` になり、食い違えばエラー |
| `runDataset(options)` | レコードごとに Spec を用意し（`generate`、未指定なら `idealSpec`）、`model` があれば LLM 採点、なければ決定論チェックだけを行って集計する |
| `evaluateGate(result, { baseline? })` / `checkRegression(result, baseline)` | CI の合否。決定論 error のあるレコードが1件でもある、holdout の平均が合格基準未満、baseline から 5 ポイント以上の低下、採点エラーのいずれかで fail。ルーブリック・採点プロンプトの版・holdout の件数が baseline と違えば、回帰は比べずに `skipped` |
| `formatEvalReport(result, gate, options?)` | Markdown レポート（全体・軸別・失敗した Spec と理由・前回との差分・各バージョン） |
| `createEvalBaseline(result)` / `EvalBaseline` | 回帰ゲートの基準の作成とスキーマ |
| `GoldenRecord` | Golden Dataset の1行のスキーマ（Zod） |
| `ScoreSpecOptions`, `CheckSpecOptions`, `DeterministicReport`, `EvalIssue`, `EvalIssueCode`, `RunDatasetOptions`, `GeneratedSpec`, `DatasetResult`, `RecordResult`, `DatasetSummary`, ほか | 上の関数の入出力の型 |

リポジトリでは `npm run eval` で `packages/core/test/golden/` の合成データを採点します（`ANTHROPIC_API_KEY` がなければ決定論チェックのみ）。

### `@kuroko/core/testing`

モデルを呼ばずにパイプラインを決定的にテストするためのフェイクです。

```ts
import { KurokoError } from '@kuroko/core'
import { createFakeModel } from '@kuroko/core/testing'

const model = createFakeModel([
  { object: { summary: '...', facts: [], problems: [], expectedOutcomes: [], confidence: 0.1 } },
  { error: new KurokoError('model_unavailable', 'rate limited') },
])

// ...model を使ったテスト...
model.calls      // 呼び出し履歴（system / prompt / schema / temperature / maxOutputTokens）
model.remaining  // 残りの応答数
```

| シンボル | 説明 |
|---|---|
| `createFakeModel(responses, options?)` | `responses` を先頭から1件ずつ返す `ModelPort`。`{ object }` はスキーマで検証せずにそのまま返し（不正な出力の再現に使える）、`{ error }` はその値を投げる。応答を使い切った後の呼び出しは `Error` を投げる。`options.modelId` で既定のモデル ID（`'fake-model'`）を変えられる |
| `FakeModel` | `ModelPort` に `calls`（呼び出し履歴。`abortSignal` は含まない）と `remaining` を加えた型 |
| `FakeModelResponse`, `FakeModelCall` | 応答と呼び出し履歴の要素の型 |
| `autoApprove(options?)` | ゲートで推奨の選択肢を選ぶ仮の `HumanGateHandler`（`decidedBy` の既定は `'autoApprove'`）。`risk` ゲートと推奨のないゲート（選択肢のない `missing_info` など）は選ばずに `undefined` を返すため、run は `awaiting_human` で止まる |

## このパッケージがやらないこと

Issue 起票そのもの、コード生成、Web UI、DB、ホスティング。これらは利用側か、`@kuroko/adapter-*` のアダプタで担います。

## ドキュメント

- アーキテクチャ: https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md
- パッケージ構成・配布: https://github.com/iwasawahideto/kuroko/blob/main/docs/package.md
- ロードマップ: https://github.com/iwasawahideto/kuroko/blob/main/docs/roadmap.md
- 設計判断（ADR）: https://github.com/iwasawahideto/kuroko/tree/main/docs/adr

## 状態

Phase 1（`0.0.0`）。公開契約（Zod スキーマ）・DI ポート・`validateSpec` / `specLint` / `defineRubric` / `formatSpecMarkdown` / `formatSpecJson` と、`start` / `cancel` / `getRun`（Intake・PM・Spec Critic）・`score`（ルーブリック採点）は実装済みです。`resume`（人間ゲートの中断と再開）はまだ実装されておらず、呼ぶと `KurokoError('not_implemented')` で reject します。サブパス（`adapters/ai-sdk` / `adapters/memory` / `eval` / `testing`）はすべて実装済みです。
