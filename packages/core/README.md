# @wasao/kuroko

顧客のフィードバックを、エンジニアと実装エージェントがそのまま着手できる**実行可能な Spec** に変える TypeScript ライブラリ。

- 受付（Intake / Triage）: 事実・課題・再現条件・期待結果・不明点を、原文の引用付きで構造化する
- PM: 長文 PRD ではなく、完了条件（Acceptance Criteria）・触ってはいけない範囲・迷ったときの優先順位を持つ型付き Spec を出力する
- Human Gate: 方針が分かれる点で止まり、人間の判断を待つ（中断・再開できる）
- Eval: 社内のルーブリックと Golden Dataset で、プロンプトと設計を自動採点する

モデル・保存先・承認フローはすべて注入（DI）できるため、特定の AI フレームワークや Web フレームワークに縛られません。

## インストール

```bash
npm install @wasao/kuroko zod
# Vercel AI SDK のアダプタを使う場合
npm install ai @ai-sdk/openai
```

- 対応 Node.js: 26 以上
- peer: `zod` 4 系（必須）、`ai` 7 系（`@wasao/kuroko/adapters/ai-sdk` を使う場合のみ。プロバイダも ai@7 に対応する版を入れる。例: `@ai-sdk/anthropic` 4 系）
- ESM / CommonJS の両方に対応しています（`require('@wasao/kuroko')` も可）。TypeScript では `moduleResolution` を `bundler` / `node16` / `nodenext` のいずれかにしてください

## 使い方

```ts
import {
  createReqPmAgent,
  deferHumanGates,
  type FeedbackInputInit,
  formatSpecMarkdown,
} from '@wasao/kuroko'
import { createAiSdkModel } from '@wasao/kuroko/adapters/ai-sdk'
import { inMemoryStore } from '@wasao/kuroko/adapters/memory'
import { openai } from '@ai-sdk/openai'

const agent = createReqPmAgent({
  model: createAiSdkModel({ model: openai('gpt-4.1'), temperature: 0 }),
  store: inMemoryStore(),
  onHumanGate: deferHumanGates(), // ゲートで止まって戻る。人の決定は後から resume() で渡す
})

const feedback: FeedbackInputInit = {
  source: { kind: 'support_ticket', id: 'TCK-1042' },
  text: rawText,
}
const run = await agent.start({ feedback })

if (run.status === 'completed') {
  console.log(formatSpecMarkdown(run.spec)) // 型付き Spec を人間向けに整形
}

if (run.status === 'awaiting_human') {
  const decision = await askPerson(run.gate) // 例: { type: 'choose', optionId, comment?, decidedBy: 'pm-1' }
  const resumed = await agent.resume({ runId: run.runId, gateId: run.gate.id, decision, feedback })
  console.log(resumed.status)
}
```

`askPerson` は Slack・Web・CLI など利用側の画面で、決まったら `resume()` で続けます（別プロセスから再開するなら永続化する `RunStore` を使います）。ゲートの見せ方と原文の持ち方は「外部の画面から決める」を参照してください。その場で決めるなら、`deferHumanGates()` の代わりに決定を返すハンドラを書きます。

モデルへ送る前に、既定の `Redactor`（`createDefaultRedactor()`）でメールアドレス・電話番号・カード番号・住所らしき文字列を伏せます。保存・ログには伏せた後の文面から作ったものだけが残ります（人間の決定の本文などの例外は [docs/architecture.md §10.1](https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md#101-何がどこへ送られるか)）。氏名は伏せないため、必要なら独自の `Redactor` を渡します（[§10.2](https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md#102-氏名のマスキング既定の-redactor-では行わない)）。マスクしない場合は `redactor: false` を渡します。

## 公開 API

すべて `@wasao/kuroko` のルートからインポートできます。Zod スキーマは同名の型（`z.infer`）としても使えます（例: `Spec` はスキーマであり型でもある）。

### 関数・クラス

| シンボル | 説明 |
|---|---|
| `createReqPmAgent(config)` | エージェントを作る。`model` と `store` は必須で、欠けていれば `KurokoError('invalid_config')` を投げる |
| `defineRubric(input)` | ルーブリックを検証して返す。重みの合計が 1.0 ± 0.001 でなければ `KurokoError('invalid_rubric')` |
| `validateSpec(input, options?)` | スキーマ検証と SpecLint（finalize 相当）をまとめて行い、`{ ok: true, spec }` か `{ ok: false, issues }` を返す |
| `specLint(spec, options?)` | Spec の決定的な検証（モデル不使用）。`SpecIssue[]` を返す。`options.codeFindings` に `values` を持つコードの事実を渡すと、判定表（`decisionTable`）が `relevant` の事実の値の組み合わせをすべて覆っているかも検査する（判定表のない Spec は、`relevant` の事実があっても warning の `DECISION_TABLE_MISSING` だけ） |
| `formatSpecMarkdown(spec, options?)` | Spec を人間向けの Markdown に整形する。`options`（`FormatSpecMarkdownOptions`）の `language`（`'ja'`（既定）/ `'en'`）は見出しと項目名の言語で、本文は翻訳しない。任意項目が空のセクションは出さない（禁止事項（`prohibitions`）は制約の後に「禁止事項 / Must not」の節として出し、`undefined` か空なら出さない）。場面ごとの見え方（`scenarios`）があれば題の直後に「場面ごとの見え方 / What each person sees」の表として出し、判定表（`decisionTable`）は最後に「付録: 判定表 / Appendix: decision table」の表として出す（どちらもなければ今までと同じ出力）。表のセルの `\` と `|` はエスケープする。モデルが書いた本文と ID の `<` は `&lt;` にするので、HTML として描画してもタグとして解釈されない |
| `formatRequesterConfirmation(spec, options?)` | 起票者（ビジネス側）に送る確認の文面を Markdown で作る。場面ごとの見え方の表（行の番号・誰が・どの場面で・今・変更後。変えない行は「変えない」）と、推す案（仮）で埋めた前提（`proposal` を持ち `needsConfirmation` が `true` の `Assumption`）ごとの問い・推す案・ほかの案と作る重さを出し、「推す案でよければ OK とだけ返してください。違う場面があれば行の番号で教えてください。」で結ぶ。ID・ファイルの場所・コードの識別子は出さない。`options`（`FormatRequesterConfirmationOptions`）の `language` は `formatSpecMarkdown` と同じ。表のセルは `formatSpecMarkdown` と同じくエスケープする |
| `deferHumanGates()` | すべてのゲートを保留する `HumanGateHandler`。`onHumanGate: deferHumanGates()` にすると、`start()` / `resume()` はゲートで `awaiting_human` を返し、決定は後から `resume()` で渡せる（`onHumanGate` を指定しないと `failed`（`no_human_gate_handler`）になる）。使い方は下の「外部の画面から決める」 |
| `gateEvidence(gate, run)` | ゲートの根拠（`evidence` の ID）を、`run`（`getRun()` の `RunSnapshot`。`triage` / `codeFindings` / `tickets` だけを読む）から引き直して、`evidence` の順に `GateEvidence[]` で返す。顧客の事実は原文の引用（`kind: 'fact'`・`quotes`）、コードの事実は条件と場所（`kind: 'code_finding'`・`condition` / `location`）、関連チケットはタイトル（`kind: 'ticket'`・`title`）、run にない ID は `kind: 'not_found'` |
| `isRequesterGate(gate)` | 起票者への確認のゲート（選択肢に `REVISE_ROWS_OPTION_ID` がある）かどうか。CLI などがゲートと一緒に `formatRequesterConfirmation` の文面を出すのに使う |
| `formatSpecJson(spec)` | Spec を JSON 文字列（2スペースのインデント）にする。`Spec` のスキーマで解析し直してから出すので、キーはスキーマ定義の順に並び、入力のキー順に左右されない。`prohibitions` / `decisionTable` / `scenarios` のない Spec ではキー自体を出さない |
| `createDefaultRedactor()` | `Redactor` の既定実装。メールアドレス・電話番号（国内/国際）・Luhn を通るカード番号・住所らしき文字列を `[EMAIL]` / `[PHONE]` / `[CARD]` / `[ADDRESS]` に置き換える。正規表現による近似。氏名は誤検知が多いため対象外で、必要なら独自の `Redactor` で補う。`createReqPmAgent` と `scoreSpec` / `runDataset` は `redactor` を指定しなければこれを既定で使う（適用範囲は「使い方」の末尾） |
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
| `REVISE_ROWS_OPTION_ID` | 起票者への確認のゲートで「行の番号で直す」を表す選択肢の ID（`'revise_rows'`） |

### Zod スキーマ（契約）

| 分類 | シンボル |
|---|---|
| 入力 | `FeedbackInput`, `FeedbackSource`, `FeedbackSourceKind`, `FeedbackAttachment`, `StoredFeedbackInput` |
| Intake / Triage | `TriageResult`, `Fact`, `Evidence`, `Problem`, `Unknown`, `ExpectedOutcome`, `RequestedSolution` |
| Spec | `Spec`, `SpecDraft`, `AcceptanceCriterion`, `AcceptanceMetric`, `OutOfScope`, `Constraint`, `Prohibition`, `PriorityRule`, `Assumption`, `Goal`, `OpenQuestion`, `Risk`, `TestPlanItem`, `Traceability`, `SpecProvenance`, `DecisionRow`, `DecisionCondition`, `Scenario`, `AssumptionProposal`, `ProposalAlternative`, `RelatedTicket`, `Handoff` |
| Spec Critic | `CritiqueReport`, `CritiqueFinding` |
| 人間ゲート | `HumanGate`, `HumanGateKind`, `HumanGateOption`, `HumanDecision`, `DecisionRecord` |
| 評価 | `Rubric`, `RubricDimension`, `RubricAnchor`, `RubricAnchorScore`, `EvalScore`, `DimensionScore`, `DeterministicChecks` |
| コードの事実 | `CodeFinding`, `CodeFindings`, `CodeFindingValue`, `CodeFindingIntent`, `CodeFindingHistory`, `CodeFindingUsage`, `CodeFindingRelevance` |
| 関連チケット | `Ticket`, `Tickets` |
| 実行 | `RunResult`, `RunSnapshot`, `RunStatus`, `RunEvent`, `RunEventType`, `RunFailureReason`, `RunFailure`, `RunAttempts`, `Resolution` |

refine 前の Base スキーマ（`TriageResultBase` / `SpecBase` / `AcceptanceCriterionBase` / `AssumptionBase` / `DecisionRowBase` / `CodeFindingBase` / `HumanGateBase` / `RubricBase` / `RubricDimensionBase` / `RunSnapshotBase`）も公開しています。Zod 4 は refine 済みのスキーマに `.omit()` を掛けられないため、`omit` / `pick` / `partial` で派生させるときは Base から作ってください。

`schemaVersion` を省略できる入力用の型として `FeedbackInputInit` / `HumanDecisionInit` / `RubricInit`（`z.input<...>`）も公開しています。既定値のある項目（`relevance` / `alsoUsedAt`）を省略できるコードの事実の入力型は `CodeFindingInit` です。

### 型（DI ポートほか）

| シンボル | 説明 |
|---|---|
| `ReqPmConfig` / `ReqPmAgent` | `createReqPmAgent` の設定とエージェント |
| `StartInput` | `start()` の入力（`feedback` / `codeFindings?` / `signal?`） |
| `ResumeInput` | `resume()` の入力（`runId` / `gateId` / `decision` / `feedback?` / `signal?`） |
| `GateEvidence` | `gateEvidence()` が返す根拠の1件（`kind` で `fact` / `code_finding` / `ticket` / `not_found` を見分ける） |
| `GateTimeoutConfig` | `ReqPmConfig.gateTimeout` の型（`afterMs` / `defaultOnTimeout?: 'recommended'`） |
| `ModelPort`, `GenerateObjectArgs`, `GenerateObjectResult` | モデル（構造化出力のみ） |
| `RunStore`, `RunListFilter` | run の保存（楽観的ロック） |
| `HumanGateHandler`, `HumanGateContext` | 人間ゲートのハンドラ。決定（`HumanDecisionInit`）を返すとその場で記録して適用し（`resume()` と同じ）、`undefined` を返すと保留する。`ctx` は `runId`・`draft`（ゲートを開いた時点の草案の複製。Intake 段階のゲートにはない）・`signal` |
| `TicketSearchPort`, `TicketSearchQuery` | 関連チケット（重複・関連）の検索。任意。`search({ triage, source, signal? })` は Intake の後・PM の前に1回だけ呼ばれ、原文は渡らない（Intake の要約と出典だけ）。返したチケットは検証して `Redactor` を通し、依頼そのもの（`source.id` と同じ ID）を除いて run の `tickets` に保存し、PM と Critic に渡す。投げた・不正な値を返したときは run を失敗させず、警告のログと `stage_completed`（`outcome: 'failed'`）を残して探さなかったものとして進む |
| `CodeResearchPort`, `CodeResearchQuery` | 既存コードの調査（ツールを持つエージェントなど）。任意。`research({ runId, triage, signal? })` は Intake の後・関連チケットの検索と PM の前に1回だけ呼ばれ、原文・`source`・`meta` は渡らない。返した事実は検証して run の `codeFindings` に保存する。呼ばれる条件と失敗の扱いは下の「ReqPmAgent」 |
| `SpecExporter`, `SpecExportContext` | 確定した Spec の出力先（Issue 起票など）。`ctx` は `runId` / `source` / `inputHash?` で、原文と `meta` は入らない。**現在のコアは `ReqPmConfig.exporter` を受け付けてメソッドの有無を検査するだけで、自分からは呼ばない**。`completed` の後に利用側が `export()` を呼ぶ |
| `Logger`, `LogFields`, `Clock`, `IdGenerator`, `Redactor` | 観測・時刻（`Clock.sleep(ms, signal?)` はリトライ待機。任意）・ID・PII 除去 |
| `SpecIssue`, `SpecIssueCode`, `SpecIssueSeverity`, `SpecLintRuleId`, `SpecLintOptions`, `ValidateSpecOptions`, `SpecValidationResult` | SpecLint の入出力 |
| `KurokoErrorCode` | `KurokoError` の `code` |

### エラーの判定

このパッケージは ESM と CommonJS の両方を配布しています。両方が読み込まれる環境では `KurokoError` クラスが2つ存在し、`instanceof KurokoError` が成り立たないことがあります。エラーの判定には `isKurokoError(error)` か `error.code` を使ってください。

```ts
import { isKurokoError } from '@wasao/kuroko'

try {
  await agent.start({ feedback })
} catch (error) {
  if (isKurokoError(error) && error.code === 'model_unavailable') {
    // error.retryAfterMs を見て再試行する
  }
}
```

`onHumanGate` を指定しない場合、人間の判断が必要になった時点で run は `failed`（`reason: 'no_human_gate_handler'`）になります。暗黙に自動承認することはありません。決定を後から `resume()` で渡すなら `onHumanGate: deferHumanGates()` を指定します。

### ReqPmAgent

| メソッド | 説明 |
|---|---|
| `start({ feedback, codeFindings?, signal? })` | Intake → PM（Spec 草案）→ SpecLint → Spec Critic（最大2周）→ 停止条件の判定 → 確定、の順に実行し、`completed` / `awaiting_human` / `failed` / `cancelled` のいずれかを返す。内部で人間を待ち続けることはない。`feedback` か `codeFindings` が不正なら `KurokoError('invalid_input')`。`codeFindings`（既存コードを調べた事実。ID は `K1`, `K2`, ...）を渡すと、`Redactor` を通して run に保存し、PM と Critic に渡す。Spec の受け入れ基準・禁止事項・前提・未確定事項・リスクは `codeFindingIds` でそれを根拠にでき、存在しない ID は `CODE_FINDING_UNKNOWN`（error）になる。渡さなければ従来と同じ動き（[docs/adr/0005-code-findings.md](https://github.com/iwasawahideto/kuroko/blob/main/docs/adr/0005-code-findings.md)）。`codeFindings` を渡さず `codeResearch` を設定していれば、Intake の後にそれで調べる（下記）。`signal` で中断すると中断理由を投げ、run は最後のチェックポイントのまま残る |
| `cancel({ runId, reason? })` | 終了していない run を `cancelled` にする。終了済みならその結果を返す |
| `getRun(runId)` | 保存されている `RunSnapshot`（イベント列を含む）を返す |
| `validate(spec)` | `validateSpec(spec)` と同じ |
| `resume({ runId, gateId, decision, feedback?, signal? })` | ゲートで止まった run に人間の決定を渡して続きを実行する（下記） |
| `expire({ runId, signal? })` | 回答期限（`deadlineAt`）を過ぎたゲートを処理する。期限前・期限なしなら何もせず現在の結果を返す |
| `score(spec, input?, options?)` | 決定論チェックの後に LLM でルーブリック採点し、`EvalScore` を返す。採点モデルは `judgeModel`（なければ `model`）、ルーブリックは `rubric`（なければ `default-v1`）。`input`（原文）を渡すと引用・数値の照合と採点に使う（`redactor` を適用してから送る）。`options.codeFindings`（Spec が `codeFindingIds` で参照するコードの事実。run の `codeFindings` など）を渡すと、`CODE_FINDING_UNKNOWN` の照合と採点に使う（不正なら `KurokoError('invalid_input')`）。決定論の error が1件でもあれば、LLM の点に関係なく `passed: false`。詳しくは `@wasao/kuroko/eval` の `scoreSpec` |

`getRun` / `cancel` / `resume` / `expire` は run がなければ `KurokoError('run_not_found')` を投げます。`getRun` は読むだけで、期限切れの判定もしません。

停止条件（方針が分かれている、blocking な未確定事項がある、課金・認証・個人情報・不可逆操作に関わる、要件が矛盾する、原文にない重要な前提がある、既存の挙動や互換性に触れる、Critic の重大な指摘が2周で解消しない、Intake の確からしさが低い、など）に当たると、ゲートを作って `onHumanGate` を呼びます。ゲートは選択肢が2〜4件（`missing_info` は0件の自由回答もある）、全選択肢に `consequences`（選ぶと何が変わるか）、推奨は最大1件です。数値目標がないだけのときは non-blocking のゲート（推奨は「目標値なしで確定」）を1回だけ開き、`onHumanGate` がなければ開かずに確定します。

`start()` にコードの事実（`codeFindings`）を渡した run で、PM が仕様の分かれ目を推す案（仮）で埋め（`proposal` を持ち `source: 'inferred'`・`needsConfirmation: true` の `Assumption`。1〜3 件）、ほかに確認の要る推測の前提・解消していない Critic の指摘・低い確からしさがなければ、「起票者への確認」のゲートを開きます（課金・認証などの語があれば `risk`、なければ `decision`）。選択肢は「推す案のまま OK」（`approve`。推奨）と「行の番号で直す」（`REVISE_ROWS_OPTION_ID`。`input: 'required'` で、選ぶときは直し方の `comment` が要る）で、起票者に送る文面は `formatRequesterConfirmation(draft)` で作ります（`isRequesterGate(gate)` で見分ける）。このゲートは `autoApprove` や回答期限の自動決定では選びません。コードの事実のない run では開かず、今までと同じゲートになります。Critic が出した、見え方は変わるがもっと小さく作れる案（`CritiqueFinding.alternative`）は、このゲートの文面に「ほかの案」として出ます（[docs/adr/0008-lighter-spec.md](https://github.com/iwasawahideto/kuroko/blob/main/docs/adr/0008-lighter-spec.md)）。推す案があるのに条件を満たさず普通のゲートになったときは、`approve` を推奨にしません（選ぶと推す案も起票者に聞かずに確定するため）。

`ticketSearch`（`TicketSearchPort`）を渡すと、Intake の後に関連チケットを探し、PM は重複（`duplicate`。依頼と同じことを求める元のチケット）と関連（`related`）を `Spec.relatedTickets` に理由つきで載せます。検索で見つからなかったチケットの ID は `TICKET_UNKNOWN`（error）です。渡さなければ従来と同じ動きです（[docs/adr/0009-intake-triage.md](https://github.com/iwasawahideto/kuroko/blob/main/docs/adr/0009-intake-triage.md)）。

`codeResearch`（`CodeResearchPort`）を渡すと、Intake の後・関連チケットの検索と PM の前に1回だけ `research({ runId, triage, signal? })` を呼び、返ったコードの事実を `start()` の `codeFindings` と同じく run に保存します（`start()` に `codeFindings` を渡した run では呼びません）。調べられなくても仕様を作りたいときは、ポートの中で例外を捕まえて `[]` を返します（事実のない run と同じプロンプトで進みます）。

```ts
const agent = createReqPmAgent({
  model,
  store,
  codeResearch: {
    async research(query) {
      try {
        return await researchWithAgent(query)
      } catch {
        if (query.signal?.aborted) throw query.signal.reason
        return []
      }
    },
  },
})
```

呼ばれる条件・失敗の扱い・`resume()` での呼ばれ方は [docs/adr/0011-code-research-port.md](https://github.com/iwasawahideto/kuroko/blob/main/docs/adr/0011-code-research-port.md) を参照してください。

関連チケットかコードの事実がある run で、PM が最初の草案と一緒に「仕様を作らなくても片付く」と見立てたとき（`Resolution`。重複 `duplicate`・進行中のチケットで片付く `in_progress`・今のプロダクトのまま設定やヘルプで片付く `no_change_needed`）は、Critic の前に「仕様を作らずに片付くかの確認」のゲート（`decision`）を開きます。選択肢は「仕様を作らずに片付ける」（`resolve`）と「仕様を作って進める」（`proceed`）で、どちらも推奨にしないため、`autoApprove`・回答期限の自動決定・CLI の `--yes-recommended` では選びません。`resolve` を選ぶと run は `cancelled` になり、`RunResult` と `RunSnapshot` の `resolution` に理由が残ります（`reason` は `resolution.statement` で、人ではなく PM の書いた文です）。`proceed` を選ぶと同じ草案を Critic にかけ、いつもどおり進めます。見立てが根拠のチケットかコードの事実を1件も挙げていない（重複と進行中はチケットが要る）・存在しない ID を指す・理由が空白だけか200文字を超える・重複なのに草案の `relatedTickets` で重複としたチケットと一致しないときは、見立てだけを捨てて進めます。`onHumanGate` がないか、見立てのゲートを開くと後のゲートの余地がなくなるとき（`maxHumanGates` が 1 のときなど）は、聞かずに仕様を作って進めます。関連チケットが1件もない run では、PM は `relatedTickets` を書きません。

#### resume()

```ts
const result = await agent.resume({ runId, gateId: gate.id, decision })
```

| 決定 | 扱い |
|---|---|
| `{ type: 'choose', optionId: 'approve' }` | 推測の前提を「関係者が確認した」ものとして Spec を確定し、`completed` |
| `{ type: 'choose', optionId }`（`revise`・方針の選択肢など） | 決定（選択肢の `label` と `comment`）を PM に渡して草案を作り直し、Critic にかけ直す。また止まれば `awaiting_human` |
| `{ type: 'answer', text }` | `missing_info` のゲートへの回答。草案がある段階なら PM に追加情報として渡して作り直す。Intake の段階（草案がまだない）なら原文に回答を足して Intake からやり直すため、**`feedback` に元のフィードバックを渡す**（原文は保存していないため。ハッシュが一致しなければ `invalid_input`） |
| `{ type: 'edit', patch }` | 人間が草案を直接直す。`patch` は**草案全体の JSON**（`getRun()` の `specDraft` を書き換えて `JSON.stringify` したもの）。版を +1 して Critic にかける（Critic / PM に送る前に `redactor` を通す）。Spec として不正なら `invalid_human_decision`。起票者への確認のゲートでは、ゲートで聞いた推す案（仮）を起票者の決定にしたうえで（`edit` で足した推測の前提は確認待ちのまま）、直した項目と、それを指す完了条件・見え方だけを Critic に確かめさせる（ID のない項目を直していれば草案全体。何も直していなければ Critic を呼ばずに停止条件へ進む。リスク語があれば `risk` のゲートが開く。SpecLint は草案全体を検査する）。確定した前提は、その後の Critic の指摘を受けた改稿で PM に書き換えさせない（[docs/adr/0010-revise-rows-confirm.md](https://github.com/iwasawahideto/kuroko/blob/main/docs/adr/0010-revise-rows-confirm.md)） |
| `{ type: 'reject', reason }` | `cancelled` |
| `{ type: 'choose', optionId: 'resolve' }`（見立てのゲート） | 仕様を作らずに `cancelled`（`resolution` つき）。[docs/architecture.md §4.6](https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md#46-中断と再開resume--expire5) |
| `{ type: 'choose', optionId: 'proceed' }`（見立てのゲート） | 同じ草案を Critic にかけて進める（PM は呼ばない）。[docs/architecture.md §4.6](https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md#46-中断と再開resume--expire5) |

- `getRun()` の `status` が `needs_input` のとき（Intake の段階のゲートに `answer` を返すとき）は `feedback` が必須です。使うのは `text` だけで、`source` / `attachments` は run に保存されたものを使います
- **冪等**: 同じ `gateId` に同じ決定（`decidedBy` は比べない）を何度送っても1回だけ適用し、2回目以降は現在の結果を返します。適用済みのゲートに異なる決定を送る・`cancelled` / `failed` の run に送る・別の呼び出しが同じゲートの決定を適用している途中に送ると `KurokoError('version_conflict')` です（`getRun()` で読み直してください。適用していたプロセスが落ちて途中の状態に残った run は `cancel()` で片づけます）
- 新しいゲートが開けば `onHumanGate` をもう一度呼びます。`onHumanGate` を指定していない場合は `failed`（`no_human_gate_handler`）になるので、決定を後から `resume()` で渡す使い方では `onHumanGate: deferHumanGates()`（常に保留）を指定してください
- 決定は `RunSnapshot.decisions` と `gate_decided` イベントに「誰が（`decidedBy`）・いつ（`decidedAt`）・どれを（`optionId`）・なぜ（`comment` / `text`）」として残り、ゲートの内容（根拠の事実 ID を含む）は `gate_opened` イベントに残ります
- プロセスを跨いで再開するには、永続化する `RunStore`（`createFileRunStore()` など）を渡してください（`inMemoryStore()` はプロセス内だけです）

#### 外部の画面から決める

Slack のボタンや Web のフォームなど、ゲートを外部の画面で見せて後から決める場合の組み方です。受け付けたときに原文を保存し、ゲートを画面に出し、人が決めたら原文を添えて `resume()` を呼びます（[docs/adr/0013-external-gate-ui.md](https://github.com/iwasawahideto/kuroko/blob/main/docs/adr/0013-external-gate-ui.md)）。

```ts
import { createReqPmAgent, deferHumanGates, gateEvidence } from '@wasao/kuroko'

const agent = createReqPmAgent({ model, store, onHumanGate: deferHumanGates() })

const run = await agent.start({ feedback })
await feedbacks.save(run.runId, feedback) // 原文は kuroko が保存しないので、アプリが持つ

if (run.status === 'awaiting_human') {
  const snapshot = await agent.getRun(run.runId)
  render({
    gate: run.gate, // title / contextSummary / question / options（label・consequences・recommended・input）
    evidence: gateEvidence(run.gate, snapshot), // 根拠の引用・コードの事実・関連チケット
  })
}

const result = await agent.resume({
  runId,
  gateId,
  decision: { type: 'choose', optionId, comment, decidedBy: userId },
  feedback: await feedbacks.load(runId),
})
```

- `deferHumanGates()` はすべてのゲートを保留し、`start()` / `resume()` はゲートで `awaiting_human` を返します。`onHumanGate` を指定しない場合と違い、数値目標がないだけの non-blocking のゲートと、仕様を作らずに片付くかの確認のゲートも開いて人の決定を待ちます（指定しなければ、それぞれ開かずに確定・聞かずに進みます）
- 入力欄は選択肢の ID ではなく `input` で出し分けます。ゲートが増えても利用側の分岐は要りません

  | `input` | 画面 | `choose` |
  |---|---|---|
  | `'required'`（「行の番号で直す」） | `comment` の入力欄を出し、空では送らせない | `comment` が空（空白だけを含む）なら `KurokoError('invalid_human_decision')`。何も記録しない |
  | `'optional'`（「差し戻して作り直す」） | `comment` の入力欄を出す（空でもよい） | `comment` は PM に渡す |
  | なし | 入力欄は要らない | — |

  アップグレード前に開いたゲートには `input` がなく、コアも `comment` を確かめません
- 選択肢のほかに、どのゲートにも自由記述の `answer` と `reject` を送れます。選択肢が 0 件のゲート（`missing_info`）には `answer` で答えます
- 根拠は `gateEvidence(gate, run)` で引きます。ゲートの `evidence` は ID だけなので、`getRun()` の run から、顧客の事実は原文の引用、コードの事実は条件と場所、関連チケットはタイトルに引き直します
- 起票者への確認のゲート（`isRequesterGate(gate)`）では、`formatRequesterConfirmation(snapshot.specDraft)` の文面も見せます
- **原文はアプリが持ちます**。kuroko は原文を保存しません（保存するのはハッシュ `inputHash` だけ。[docs/architecture.md §10.1](https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md#101-何がどこへ送られるか)）。`start()` に渡した `feedback` を run ID と結びつけて保存し、`resume()` のたびに渡してください（どのゲートでも渡してよく、ハッシュが一致しなければ `invalid_input`）。保存した原文をいつまで持つか・いつ消すかはアプリの方針で決めます。渡さないと、次のようになります
  - Intake の段階のゲート（`getRun()` の `status` が `needs_input`）への `answer`: `KurokoError('invalid_input')` で、何も記録しません。ゲートは開いたままなので、原文を添えて送り直せます
  - それ以外のゲート: 進みますが、PM の事後検証と確定時の数値の出どころの照合が、原文ではなく Triage の事実の引用に対して行われます。原文にあっても引用に入っていない数値は出どころなし（`NUMBER_UNSOURCED` / `METRIC_UNSOURCED`）になり、PM の作り直しや warning が増えることがあります
- 古い画面から、ほかの人がすでに決めたゲートに送ると `KurokoError('version_conflict')` です。`getRun()` で読み直して、今のゲート（`snapshot.gate`）を出し直してください

#### 回答期限（fail-closed）

```ts
createReqPmAgent({ ..., gateTimeout: { afterMs: 24 * 60 * 60 * 1000 } })
```

- `gateTimeout` を指定すると、ゲートに `deadlineAt` が付きます。期限を過ぎたゲートは、`resume()` / `expire()` を呼んだとき（または `onHumanGate` が期限後に決定を返したとき）に `failed`（`gate_timeout`）になり、遅れて届いた決定は適用しません
- `defaultOnTimeout: 'recommended'` を指定したときだけ、期限切れで推奨の選択肢を自動で選びます（`DecisionRecord.auto: true`）。**`risk` ゲートは自動では選びません**。推測の前提（`inferred`）の確認が要る `approve` も自動では選びません。自動の `approve` は前提を「関係者が確認した」ことにはしません
- 数値目標がないだけの non-blocking のゲートは、`defaultOnTimeout` を指定しなくても、期限切れで推奨の「目標値なしで確定」を自動で選んで確定します（fail-closed は blocking なゲートだけ）
- ゲートの数が `maxHumanGates`（既定3）に達した後にもう一度止まる必要があれば、ゲートを開かずに `failed`（`gate_budget_exceeded`）です

Spec Critic と `score()` は `judgeModel` を指定するとそのモデルで、指定しなければ `model` で実行します。

`start()` / `resume()` は採点しません（`RunResult` の `completed` の `score` は任意項目で、現在のパイプラインは埋めません）。採点するときは確定した Spec を `score()` に渡してください。

### ModelPort を自作する場合

`ModelPort.generateObject` は構造化出力だけを返します。失敗は次の `KurokoError` で伝えてください（コアがリトライを判断します）。

- 一時的な失敗（レート制限・タイムアウト・5xx）: `KurokoError('model_unavailable')` — 指数バックオフ（1秒・2秒・4秒）で最大3回リトライ。`Retry-After` などで待ち時間が分かれば `new KurokoError('model_unavailable', message, { retryAfterMs })` とすると、バックオフとの長い方だけ待つ。待つ時間が 60 秒を超えるなら、待たずに run を `failed`（`model_unavailable`）にする
- やり直しても通らない失敗（要求の誤り・認証のエラーなど）: `new KurokoError('model_unavailable', message, { retryable: false })` — やり直さずに run を `failed`（`model_unavailable`、`detail` は `message`）にする
- 構造化出力がスキーマを満たさない: `KurokoError('invalid_model_output')`（`message` に問題点を書く）— 内容を添えて1回だけ再生成

それ以外の例外はリトライせずにそのまま伝わり、run は途中の状態のまま残ります。戻り値の `object` はコア側でも Zod で検証します。

## サブパス

### `@wasao/kuroko/adapters/ai-sdk`

```ts
import { createAiSdkModel } from '@wasao/kuroko/adapters/ai-sdk'
import { anthropic } from '@ai-sdk/anthropic'

const model = createAiSdkModel({ model: anthropic('claude-opus-5-5') })
```

| シンボル | 説明 |
|---|---|
| `createAiSdkModel({ model, temperature?, maxOutputTokens?, providerOptions? })` | Vercel AI SDK（`ai` 7 系）の `generateText`（`output: Output.object({ schema })`）を `ModelPort` に適合させる。リトライはコアが行うため `maxRetries: 0` で呼び、AI SDK のエラーを上記の `KurokoError` に変換する（[ADR-0012](https://github.com/iwasawahideto/kuroko/blob/main/docs/adr/0012-model-request-errors.md)）。`temperature` / `maxOutputTokens` を指定すると、コアがエージェントごとに渡す値より優先される。`providerOptions` はそのまま `generateText` に渡す（例: `{ anthropic: { thinking: { type: 'disabled' } } }`） |
| `AiSdkModelOptions`, `AiSdkLanguageModel` | オプションの型。`model` は AI SDK 7 が受け付けるモデル（`specificationVersion` が `'v2'` / `'v3'` / `'v4'`）か、ゲートウェイのモデル ID 文字列 |

`ai` は任意の peer 依存です。このサブパスを使う場合だけ `npm install ai` してください。

### `@wasao/kuroko/adapters/file`

```ts
import { createFileRunStore } from '@wasao/kuroko/adapters/file'

const store = createFileRunStore({ dir: './runs' })
```

| シンボル | 説明 |
|---|---|
| `createFileRunStore({ dir })` | 1 run を1つの JSON ファイル（`<dir>/<run-id>.json`。中身は `RunSnapshot`）に置く `RunStore`。プロセスを再起動しても run が残り、別のプロセスから `resume()` できます。`RunStore` の契約どおりに動きます（`inMemoryStore()` と同じ契約テストを通しています）。ディレクトリは無ければ `0700` で作り（既にあるディレクトリの権限は変えません）、ファイルは `0600` で作ります |
| `FileRunStoreOptions` | オプションの型（`{ dir }`） |

- **Node.js 専用**です（`node:fs/promises` を使います）。ブラウザや Edge のランタイムでは使えません
- `dir` は run の保存専用にしてください（ほかの `.json` ファイルがあると `list` が壊れます）
- ファイル名は run ID を `encodeURIComponent` で変換したものです。`/` や `\` は `%2F` などになるため、run ID がどんな文字列でも `dir` の外には書きません。変換した後の長さは約 200 バイトまでです（英数字は 1 文字 1 バイト、日本語は 1 文字 9 バイト）。超えると Node のエラー（`ENAMETOOLONG`）になります
- 大文字と小文字を区別しないファイルシステム（macOS・Windows の既定）では、大文字と小文字だけが違う run ID は同じファイルになります。ファイルの中の `id` が違えば別の run として扱い、`load` は `null`、`save` は `version_conflict`、`appendEvent` は `run_not_found` になります
- 書き込みは一時ファイルに書いてから `rename` で置き換えるので、途中で落ちても読みかけの JSON は残りません
- `create` / `save` / `appendEvent` は、run ごとのロックファイル（`<run-id>.json.lock`）で「読んで比べて書く」を不可分にします。同じディレクトリを使う複数のプロセスが同じ run に同時に書いても、成功するのは1つだけで、ほかは `KurokoError('version_conflict')` になります。ロックが 5 秒のうちに取れなければ `version_conflict`、30 秒より古いロックは異常終了の残りとみなして取り直します
- **制限**: ロックはロックファイルの作成（`O_EXCL`）と更新時刻に頼るため、1 台のマシンのローカルディスクで使う前提です。NFS などで複数のホストから同じディレクトリを共有する使い方では、同時書き込みの検出を保証しません。複数のホストで run を共有するなら、DB などの `RunStore` を実装してください。また、ロックを持ったまま 30 秒より長く止まったプロセスがあると、ほかのプロセスがロックを取り直すため、同時書き込みを防げません
- 保存先に書き込めないとき（権限がない・容量が足りないなど）は、Node のエラー（`code` が `EACCES` / `ENOSPC` などの `Error`。`KurokoError` ではありません）をそのまま投げます。そのとき保存済みの run のファイルは書き換えません
- `load` / `list` はロックを取らずに読みます。`dir` がまだなければ `null` / 空の配列を返します

### `@wasao/kuroko/adapters/memory`

```ts
import { inMemoryStore } from '@wasao/kuroko/adapters/memory'

const store = inMemoryStore()
```

| シンボル | 説明 |
|---|---|
| `inMemoryStore()` | プロセス内の `Map` に保存する `RunStore`。**永続化しないため、テストとローカル実行専用**です（プロセスを跨いだ再開には使えません）。楽観的ロック（`save` の `expectedVersion` が一致しなければ `KurokoError('version_conflict')`）、`appendEvent` は `seq` が次の連番でなければ `version_conflict` にし版を変えない、`save` は `snapshot.events` を無視してイベント列を上書きしない、という `RunStore` の契約どおりに動きます |

### `@wasao/kuroko/eval`

ルーブリック採点と Golden Dataset の実行です（docs/architecture.md §9）。ファイルは読まないので、JSONL の読み込みは呼び出し側で行います。

```ts
import { checkSpec, defaultRubric, parseGoldenDataset, runDataset, scoreSpec } from '@wasao/kuroko/eval'

const report = checkSpec(spec, { feedback: { text: rawText } })   // モデルを使わない決定論チェック
const score = await scoreSpec(spec, feedback, { model: judgeModel }) // 決定論チェック + LLM 採点

const { records, errors } = parseGoldenDataset([{ name: 'dev.jsonl', text: jsonl, split: 'dev' }])
const result = await runDataset({ records, model: judgeModel, generate: async (record) => ({ kind: 'spec', spec: await makeSpec(record), phase: 'finalize' }) })
```

| シンボル | 説明 |
|---|---|
| `defaultRubric` | 既定ルーブリック `default-v1`（`version: '3'`。7軸・各軸 0〜4 のアンカー文・`passThreshold: 0.8`・`minDimensionScore: 2`）。差し替えるときはルートの `defineRubric()`（`@wasao/kuroko` から import）で作る |
| `checkSpec(spec, options?)` | 決定論チェック（スキーマ・SpecLint・AC の数・traceability・引用の一致・未定義語・`expectations`）。`{ specId, checks: DeterministicChecks, issues, passed }` を返し、例外は投げない。`options.phase: 'draft'` で `SpecDraft` として検査する |
| `scoreSpec(spec, input, options)` | `checkSpec` の後に `options.model` で採点し、`EvalScore`（`judge.modelId` / `judge.promptVersion`（`judge-v1`）/ `rubricVersion` を含む）を返す。temperature 0、構造化出力が不正なら1回だけ修復する。`input` は `agent.score` と同じ `FeedbackInputInit \| undefined` |
| `parseGoldenDataset(input)` | JSONL の文字列（または `{ name, text, split? }[]`）を解析し、`{ records, errors }` を返す純粋関数。行番号つきでエラーを返す。行の `split` は省略するとソースの `split` になり、食い違えばエラー |
| `runDataset(options)` | レコードごとに Spec を用意し（`generate`、未指定なら `idealSpec`）、`model` があれば LLM 採点、なければ決定論チェックだけを行って集計する。`repeats: k`（既定 1）で LLM 採点のときだけ各レコードを k 回実行し、`pass@k` / `pass^k` を集計する（**コストと所要時間は約 k 倍**。意味は [docs/architecture.md §9.3](https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md#93-golden-dataset)） |
| `evaluateGate(result, { baseline?, caseRegression?, flaky? })` / `checkRegression(result, baseline)` | CI の合否。決定論 error のあるレコードが1件でもある、holdout の平均が合格基準未満、baseline から 5 ポイント以上の低下、ケース単位の回帰、採点エラーのいずれかで fail。repeats が 2 以上なら holdout の `pass^k` と不安定なケース（`flaky`）も見る（[§9.4](https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md#94-ci-統合)）。ルーブリック・採点プロンプトの版・repeats・holdout の件数が baseline と違えば、平均の回帰は比べずに `skipped` |
| `checkCaseRegression(result, baseline, mode?)` | holdout の各ケースを baseline の `cases` と ID で突き合わせ、pass → fail の転落・改善・低下・削除・追加を返す。`mode` は `fail`（既定。転落で fail）/ `strict`（さらに削除と 1 ケース 0.10 以上の低下でも fail）/ `off` |
| `formatEvalReport(result, gate, options?)` | Markdown レポート（全体・軸別・失敗した Spec と理由・前回との差分（ケース単位の表と、転落したケースの理由を含む）・各バージョン）。repeats が 2 以上なら `pass@k` / `pass^k`・`passRate`・不安定なケースも出す |
| `createEvalBaseline(result)` / `EvalBaseline` | 回帰ゲートの基準の作成とスキーマ。holdout のケースごとの結果（`cases`: `{ id, split: 'holdout', status: 'scored' \| 'no_spec' \| 'error', passed, weightedScore?, passRate? }`。ID は一意。`no_spec` / `error` は `passed: false`）と、repeats が 2 以上なら `repeats` を持つ。どれも任意で、ない baseline も読める（`schemaVersion` は `'1'` のまま） |
| `GoldenRecord` | Golden Dataset の1行のスキーマ（Zod） |
| `ScoreSpecOptions` | `scoreSpec` の第3引数（`model` 必須。`rubric` / `idealSpec` / `triage` / `codeFindings` / `glossary` / `expectations` / `redactor` / `logger` / `clock` / `abortSignal`）。`codeFindings`（`CodeFindingInit[]`。不正なら `invalid_input`）を渡すと `CODE_FINDING_UNKNOWN` と `METRIC_UNSOURCED` の照合と採点に使う |
| `CheckSpecOptions`, `DeterministicReport`, `EvalIssue`, `EvalIssueCode` | `checkSpec` の入出力。`EvalIssue` は `SpecIssue` と同じ形で、`code` に `TRACEABILITY_INCOMPLETE` / `QUOTE_MISMATCH` / `CLAIM_FORBIDDEN` / `EXPECTED_*_MISSING` を足したもの |
| `GoldenRecordInit`, `GoldenExpectationsInit` | Golden Dataset の1行と `expectations` の入力型（`z.input`。省略できる配列は省略可） |
| `GoldenSource`, `GoldenParseResult`, `GoldenParseError` | `parseGoldenDataset` の入力（`{ name, text, split? }`）と出力（`{ records, errors }`。エラーはファイル名と1始まりの行番号つき） |
| `RunDatasetOptions`, `GeneratedSpec`, `DatasetResult`, `RecordResult`, `RecordStatus`, `DatasetSummary`, `SplitSummary`, `DimensionSummary`, `EvalMode` | `runDataset` の入出力。`RecordStatus` は `scored` / `checked` / `no_spec` / `skipped` / `error`、`EvalMode` は `llm` / `deterministic`。集計は分割（dev / holdout / 全体）ごとの件数・合格数・平均と、軸ごとの平均・最低点未満の件数 |
| `RecordRun`, `ScoreStats` | repeats が 2 以上のときの各回の結果（`RecordResult.runs`）と k 回のスコアの最小・最大・標準偏差（`RecordResult.scoreStats`）。意味は [docs/architecture.md §9.3](https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md#93-golden-dataset) |
| `EvalGateResult`, `RegressionResult`, `EvalReportOptions` | `evaluateGate`（`{ passed, failures, regression, caseRegression }`）・`checkRegression`（`pass` / `fail` と差分、または理由つきの `skipped`）・`formatEvalReport` のオプション（`baseline` / `datasets` / `notes`） |
| `FlakyMode`, `FlakyResult` | `evaluateGate` の `flaky` オプション（`fail` / `report`）と結果の `EvalGateResult.flaky`。意味は [§9.4](https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md#94-ci-統合) |
| `CaseRegressionMode`, `CaseRegressionResult`, `CaseComparison` | `checkCaseRegression` のモード（`fail` / `strict` / `off`）と結果（`pass` / `fail` とケースごとの比較、または理由つきの `skipped`）。`CaseComparison.change` は `regressed`（pass → fail）/ `improved`（fail → pass）/ `declined`（0.10 以上の低下）/ `unchanged` / `removed`（baseline だけにある）/ `added`（今回だけにある） |

リポジトリでは `npm run eval` で `packages/core/test/golden/` の合成データを採点します（`ANTHROPIC_API_KEY` がなければ決定論チェックのみ）。`npm run eval -- --repeats 3` で `pass@3` / `pass^3` を出せます（コストと所要時間は約 3 倍）。

### `@wasao/kuroko/testing`

モデルを呼ばずにパイプラインを決定的にテストするためのフェイクと、自作の `RunStore` を検査する契約テストです。

```ts
import { KurokoError } from '@wasao/kuroko'
import { createFakeModel } from '@wasao/kuroko/testing'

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
| `autoApprove(options?)` | ゲートで推奨の選択肢を選ぶテスト用の `HumanGateHandler`（`decidedBy` の既定は `'autoApprove'`）。`risk` ゲート・推奨のないゲート（選択肢のない `missing_info`・方針の分岐など）・推奨が `approve` で草案に確認待ちの推測の前提（`inferred` かつ `needsConfirmation: true`）があるゲートは選ばずに `undefined` を返すため、run は `awaiting_human` で止まる（期限切れの自動決定と同じ除外）。`resume()` の後に開いたゲートでも同じ |
| `describeRunStoreContract(createStore, options)` | 自作の `RunStore` が契約（`create` の重複と `version !== 1`・`save` の楽観的ロックと `snapshot.events` の無視・`appendEvent` の連番・`load` の `null`・呼び出し側とオブジェクトを共有しない・`list` の絞り込み）を満たすかを検査するテスト群を、`options.describe` / `options.it` で登録する。`createStore` はテストごとに呼ばれ、空の store を返すこと（`Promise` も可） |
| `RunStoreContractOptions` | `describeRunStoreContract` の第2引数（`describe` / `it` 必須、`name` は suite 名 `RunStore contract: <name>` に使う） |
| `createRunSnapshot(patch?)` | 契約テストが使う有効な `RunSnapshot`（`id: 'run-1'`・`version: 1`・`status: 'awaiting_human'`・`triage` と `gate` つき・`seq` 0 のイベント1件）に `patch` を浅く重ねて返す。ロックや同時書き込みなど、store 固有のテストを足すときに使う |

#### RunStore の契約テスト

コアの `inMemoryStore()` と `createFileRunStore()`（`@wasao/kuroko-cli` が使うファイル Store）も、これと同じ契約テストを通しています。テストランナーは `describe(name, fn)` / `it(name, fn)` の形なら vitest・Jest・`node:test` などどれでもよく、判定はコア側で行います（ランナーの `expect` は使わず、失敗はメッセージつきの `Error` を投げます）。

```ts
import { createRunSnapshot, describeRunStoreContract } from '@wasao/kuroko/testing'
import { describe, expect, it } from 'vitest'
import { redisRunStore } from '../src'

const createStore = () => redisRunStore({ prefix: `test-${crypto.randomUUID()}` })

describeRunStoreContract(createStore, { describe, it, name: 'redisRunStore' })

describe('redisRunStore', () => {
  it('shares runs between instances on the same prefix', async () => {
    const prefix = `test-${crypto.randomUUID()}`
    await redisRunStore({ prefix }).create(createRunSnapshot())
    await expect(redisRunStore({ prefix }).load('run-1')).resolves.toEqual(createRunSnapshot())
  })
})
```

## サンプル

パッケージを入れるだけで動くサンプルがあります（API キーがなければモックのモデルで動きます）。

- Vercel AI SDK + 推奨を自動で選ぶ: https://github.com/iwasawahideto/kuroko/tree/main/examples/ai-sdk-auto
- Vercel AI SDK + 人間がゲートを選ぶ（`onHumanGate`）: https://github.com/iwasawahideto/kuroko/tree/main/examples/ai-sdk-human
- `@wasao/kuroko-cli`: https://github.com/iwasawahideto/kuroko/tree/main/examples/cli

## API リファレンス

この README の「公開 API」「サブパス」が、各エントリポイント（`@wasao/kuroko` と4つのサブパス）が export するシンボルの全件です（リポジトリのテストで、export と README の記載が一致することを検査しています）。引数と戻り値の詳しい型は、同梱の型定義（`dist/**/*.d.ts` / `.d.cts`）をエディタで参照してください。

## このパッケージがやらないこと

Issue 起票そのもの、コード生成、Web UI、DB、ホスティング。これらは利用側か、`@wasao/kuroko-adapter-*` のアダプタで担います。

## ドキュメント

- アーキテクチャ: https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md
- パッケージ構成・配布: https://github.com/iwasawahideto/kuroko/blob/main/docs/package.md
- ロードマップ: https://github.com/iwasawahideto/kuroko/blob/main/docs/roadmap.md
- 設計判断（ADR）: https://github.com/iwasawahideto/kuroko/tree/main/docs/adr
- 変更履歴: 同梱の `CHANGELOG.md`（https://github.com/iwasawahideto/kuroko/blob/main/packages/core/CHANGELOG.md）

## 状態

`0.x`（`1.0.0` 前）。公開契約（Zod スキーマ）・DI ポート・Intake / PM / Spec Critic・人間ゲートの中断と再開・回答期限・ルーブリック採点と Golden Dataset（`@wasao/kuroko/eval`）・サブパス（`adapters/ai-sdk` / `adapters/file` / `adapters/memory` / `eval` / `testing`）まで実装済みです。`1.0.0` までは minor で破壊的な変更がありえます（`CHANGELOG.md` に書きます）。契約の破壊的な変更では `schemaVersion` も上げます。

## セキュリティ

脆弱性の報告は [SECURITY.md](https://github.com/iwasawahideto/kuroko/blob/main/SECURITY.md) の手順で、公開の Issue ではなく非公開で行ってください。

## ライセンス

[MIT](https://github.com/iwasawahideto/kuroko/blob/main/LICENSE)
