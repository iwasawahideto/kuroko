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
import { createReqPmAgent } from '@kuroko/core'
import { createAiSdkModel } from '@kuroko/core/adapters/ai-sdk'
import { inMemoryStore } from '@kuroko/core/adapters/memory'
import { openai } from '@ai-sdk/openai'

const agent = createReqPmAgent({
  model: createAiSdkModel({ model: openai('gpt-4.1'), temperature: 0 }),
  store: inMemoryStore(),
  onHumanGate: async (gate) => {
    // Slack / CLI / Web のどれでも。ここでは推奨を選ぶ例
    return { type: 'choose', optionId: gate.options.find((o) => o.recommended)!.id }
  },
})

const run = await agent.start({
  feedback: { source: { kind: 'support_ticket', id: 'TCK-1042' }, text: rawText },
})

if (run.status === 'awaiting_human') {
  const resumed = await agent.resume({
    runId: run.runId,
    gateId: run.gate.id,
    decision: { type: 'choose', optionId: 'A' },
  })
  console.log(resumed.status)
}

if (run.status === 'completed') {
  console.log(run.spec)   // 型付き Spec
  console.log(run.score)  // ルーブリック採点（任意）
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
| `createDefaultRedactor()` | `Redactor` の既定実装。メールアドレス・電話番号（国内/国際）・Luhn を通るカード番号・住所らしき文字列を `[EMAIL]` / `[PHONE]` / `[CARD]` / `[ADDRESS]` に置き換える。正規表現による近似。氏名は誤検知が多いため対象外で、必要なら独自の `Redactor` で補う。`createReqPmAgent({ redactor: createDefaultRedactor(), ... })` のように渡したときだけ、モデルへ送る前に適用される |
| `KurokoError` | コアが投げる例外。`code` は `invalid_config` / `invalid_rubric` / `invalid_human_decision` / `invalid_model_output` / `model_unavailable` / `not_implemented` / `version_conflict` |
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
| `HumanGateHandler`, `HumanGateContext` | 人間ゲートのハンドラ |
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
| `createFakeModel(responses, options?)` | `responses` を先頭から1件ずつ返す `ModelPort`。`{ object }` はスキーマで検証せずにそのまま返し（不正な出力の再現に使える）、`{ error }` はその値を投げる。応答を使い切った後の呼び出しは `Error` を投げる。`options.modelId` で既定のモデル ID を変えられる |
| `FakeModel` | `ModelPort` に `calls`（呼び出し履歴。`abortSignal` は含まない）と `remaining` を加えた型 |
| `FakeModelResponse`, `FakeModelCall` | 応答と呼び出し履歴の要素の型 |
| `FAKE_MODEL_ID` | 既定のモデル ID（`'fake-model'`） |

## このパッケージがやらないこと

Issue 起票そのもの、コード生成、Web UI、DB、ホスティング。これらは利用側か、`@kuroko/adapter-*` のアダプタで担います。

## ドキュメント

- アーキテクチャ: https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md
- パッケージ構成・配布: https://github.com/iwasawahideto/kuroko/blob/main/docs/package.md
- ロードマップ: https://github.com/iwasawahideto/kuroko/blob/main/docs/roadmap.md
- 設計判断（ADR）: https://github.com/iwasawahideto/kuroko/tree/main/docs/adr

## 状態

Phase 0（`0.0.0`）。公開契約（Zod スキーマ）・DI ポート・`validateSpec` / `specLint` / `defineRubric` は実装済みです。`start` / `resume` / `cancel` / `getRun` / `score` はまだ実装されておらず、呼ぶと `KurokoError('not_implemented')` で reject します。サブパスのうち `adapters/memory` と `eval` はまだスタブで、呼ぶと `not_implemented` を投げます（`adapters/ai-sdk` と `testing` は実装済み）。Intake / Triage エージェントは内部に実装済みで、`start()` からの呼び出しは次の段階で繋ぎます。
