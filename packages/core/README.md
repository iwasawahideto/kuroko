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
| `validateSpec(input, options?)` | スキーマ検証と SpecLint をまとめて行い、`{ ok: true, spec }` か `{ ok: false, issues }` を返す |
| `specLint(spec, options?)` | Spec の決定的な検証（モデル不使用）。`SpecIssue[]` を返す |
| `KurokoError` | コアが投げる例外。`code` は `invalid_config` / `invalid_rubric` / `invalid_human_decision` / `not_implemented` / `version_conflict` |
| `isKurokoError(error)` | `KurokoError` かどうかを `name` と `code` で判定する型ガード |

### 定数

| シンボル | 説明 |
|---|---|
| `SCHEMA_VERSION` | 契約のバージョン（`'1'`） |
| `KUROKO_ERROR_CODES` | `KurokoError` の `code` の一覧 |
| `SPEC_LINT_RULES` | SpecLint のルール ID と重要度の表 |
| `UNVERIFIABLE_TERMS` | `AC_UNVERIFIABLE` の判定語リスト |
| `SCOPE_CREEP_MIN_COVERAGE` | `SCOPE_CREEP` の閾値 |
| `HUMAN_GATE_MIN_OPTIONS` / `HUMAN_GATE_MAX_OPTIONS` | ゲートの選択肢数の下限・上限（2 / 4） |
| `RUBRIC_WEIGHT_TOLERANCE` | ルーブリックの重みの合計の許容誤差（0.001） |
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
| `Logger`, `LogFields`, `Clock`, `IdGenerator`, `Redactor` | 観測・時刻・ID・PII 除去 |
| `SpecIssue`, `SpecIssueCode`, `SpecIssueSeverity`, `SpecLintRuleId`, `SpecLintOptions`, `SpecValidationResult` | SpecLint の入出力 |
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

## このパッケージがやらないこと

Issue 起票そのもの、コード生成、Web UI、DB、ホスティング。これらは利用側か、`@kuroko/adapter-*` のアダプタで担います。

## ドキュメント

- アーキテクチャ: https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md
- パッケージ構成・配布: https://github.com/iwasawahideto/kuroko/blob/main/docs/package.md
- ロードマップ: https://github.com/iwasawahideto/kuroko/blob/main/docs/roadmap.md
- 設計判断（ADR）: https://github.com/iwasawahideto/kuroko/tree/main/docs/adr

## 状態

Phase 0（`0.0.0`）。公開契約（Zod スキーマ）・DI ポート・`validateSpec` / `specLint` / `defineRubric` は実装済みです。`start` / `resume` / `cancel` / `getRun` / `score` はまだ実装されておらず、呼ぶと `KurokoError('not_implemented')` で reject します。サブパス（`adapters/ai-sdk` / `adapters/memory` / `eval` / `testing`）もまだスタブで、呼ぶと `not_implemented` を投げます。
