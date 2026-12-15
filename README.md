# kuroko

顧客の声を、エンジニアと実装エージェントがそのまま着手できる「実行可能なSpec」に変える TypeScript ライブラリ。

- 状態: **Phase 2 まで実装済み・npm 未公開**（`0.x`）。core のパイプライン（Intake / PM / Spec Critic）・人間ゲートの中断と再開・Eval（ルーブリック採点・Golden Dataset）と CLI が動く。Phase 3（配布整備）を進行中（[§11](#11-現状と公開範囲)）
- すぐ試す: [examples/](examples/)（パッケージを入れるだけで動くサンプル。API キーがなければモックのモデルで動く）
- 構成: **ハイブリッド型** — 純粋なコアライブラリ（`packages/core`）＋ 薄い CLI アダプター（`packages/cli`）＋ 将来のアダプター枠（`packages/adapters/*`）

---

## 1. なぜ作るか

顧客の要望やプロダクト改善は、たいてい「文章の塊」で届く。誰が、何に困っていて、どうなれば解決なのかが混ざったまま、PM が長い PRD に翻訳し、エンジニアがまた解釈し直す。ここが一番詰まりやすい。

このライブラリが担うのは、その翻訳のうち **「事実の整理 → 仕様の骨格 → 人間が決めるべき分岐の提示」** まで。

解決したい課題は3つ。

1. **取りこぼし** — 原文に書いてある事実・再現条件・期待結果が、仕様に届く前に落ちる
2. **捏造** — 書かれていない前提を、それらしく補完して仕様が固まる
3. **手戻り** — 仕様を作り切ってから「方針が違う」と分かる

逆に、このライブラリがやらないこと（非目標）も明確にしている。Issue 起票そのもの、コード生成、Web UI、DB、ホスティングは対象外。すべて利用側が差し替えられるポートとして外に出す。

---

## 2. 設計の4本柱

| # | コンポーネント | 役割 | やらないこと |
|---|---|---|---|
| 1 | **Intake / Triage** | 顧客の生の声から「事実・課題・再現条件・期待結果・不明点」を構造化抽出する | 解決策や実装仕様を決めない。原文にない事実を作らない |
| 2 | **PM エージェント** | 長文 PRD ではなく型付きの Spec を出力する。必須の3境界（①完了条件 ②触ってはいけない範囲 ③迷ったときの優先順位）を含める | 境界を空欄のまま出さない。推測で補完しない |
| 3 | **Human Gate** | Spec を出し切る前に、方針が分岐する点・未確定の前提で一度止め、人間（エンジニア／PM）に確認する | 勝手に決めない。タイムアウトで自動承認しない |
| 4 | **Eval / Rubric** | 「良い要件定義」の基準をルーブリック化し、Golden Dataset でプロンプト・設計を自動採点する | モデルを変えるだけで品質が上がると期待しない |

この4つの分離は、海外・国内の実践知見（[§11](#11-参考にした実践知見)）から来ている。特に効くのは次の2点。

- **仕様は文章ではなく、エージェントがそのまま動ける構造化データにする**（完了条件・制約・非対象をスキーマで強制する）
- **人間がまだ意見を反映できる段階で止める**（完成後レビューは手戻りが重い）

---

## 3. アーキテクチャ

```mermaid
flowchart TB
  subgraph Host["利用側（Web API / Slack bot / バッチ / CLI）"]
    H["@wasao/kuroko の createReqPmAgent()"]
    CLI["@wasao/kuroko-cli<br/>対話ゲート・ファイル入出力"]
  end

  subgraph Core["packages/core（純粋ライブラリ）"]
    IN["Intake / Triage<br/>事実・課題・不明点の抽出"]
    CH{"情報不足？<br/>（課題・期待結果が空）"}
    PM["PM エージェント<br/>Spec 草案 + 3境界"]
    CR["Spec Critic<br/>矛盾・抜け・検証不能AC"]
    HG["Human Gate<br/>分岐で停止・再開"]
    FN["Finalize<br/>Spec 確定"]
    EV["Eval / Rubric<br/>採点・回帰検証"]
    IN --> CH
    CH -->|なし| PM
    CH -->|あり| HG
    HG -->|回答| IN
    PM --> CR --> HG
    HG -->|修正指示| PM
    HG -->|承認| FN
    CR -->|ゲート条件なし| FN
    FN -.->|"agent.score()"| EV
  end

  subgraph Ports["DI ポート（利用側が注入）"]
    M[ModelPort]
    S[RunStore]
    R[Rubric]
    G[HumanGateHandler]
    X[Exporter]
    T[TicketSearch（任意）]
    C[CodeResearch（任意）]
    P[Redactor / Logger / Clock]
  end

  CLI --> H
  H --> IN
  M -.-> IN & PM & CR & EV
  S -.-> HG & FN
  R -.-> EV
  G -.-> HG
  T -.-> PM
  C -.-> PM
  P -.-> IN
```

`packages/cli` はコアの**一利用者**にすぎない。CLI 専用のロジックをコアに足さない。逆に、CLI はコアの内部に手を突っ込まない（公開 API だけで組む）。

### 実行の流れ（中断と再開）

```mermaid
sequenceDiagram
  participant App as 利用側アプリ / CLI
  participant A as kuroko (core)
  participant Store as RunStore（DI）
  participant Human as 人間（Slack / CLI / UI）

  App->>A: start(feedback)
  A->>A: Intake → Spec 草案 → Critic
  A->>Store: checkpoint(run, gate)
  A-->>App: { status: "awaiting_human", gate }
  App->>Human: gate を提示（onHumanGate）
  Human-->>App: decision
  App->>A: resume({ runId, gateId, decision })
  A->>Store: load checkpoint
  A->>A: 差分反映 → Finalize
  A-->>App: { status: "completed", spec }
  App->>A: score(spec)（任意。ルーブリック採点）
```

コアは**状態機械 + チェックポイント**で動く。プロセスが落ちても、別プロセス・別ホストから `resume()` できる。ゲートの判断は「誰が・いつ・何を根拠に決めたか」を含めてイベントログに残す。

---

## 4. パッケージ構成（モノレポ / ハイブリッド型）

```
kuroko/
├── package.json                  # ワークスペースルート（private）
├── packages/
│   ├── core/                     # @wasao/kuroko ← npm 配布の本体
│   │   ├── package.json          # exports / peerDeps / files
│   │   ├── src/                  # contracts / ports / pipeline / agents / eval
│   │   └── test/
│   ├── cli/                      # @wasao/kuroko-cli ← 開発・手元検証用の薄い CLI
│   │   ├── package.json          # bin: kuroko
│   │   └── src/
│   └── adapters/                 # 拡張アダプター（README に追加ガイド。stdout は参照実装）
├── docs/
└── examples/                     # パッケージを入れるだけで動くサンプル（ai-sdk-auto / ai-sdk-human / cli）
```

| パッケージ | 役割 | 依存してよいもの | 依存してはいけないもの |
|---|---|---|---|
| `@wasao/kuroko`（core） | Intake / PM / Human Gate / Eval のコアロジック、Zod スキーマ、DI ポート。**npm 配布の本体** | `zod` のみ（実行時）。`ai` は任意 peer（アダプタ用） | CLI・Web フレームワーク・DB・Slack・GitHub・特定モデルSDK |
| `@wasao/kuroko-cli`（cli） | 標準入力 / ファイルから要望を渡し、人間ゲートを対話で回し、Spec を JSON / Markdown で出力する | `@wasao/kuroko` の公開 API のみ | コアの内部モジュール（`src/pipeline/...` の直接 import） |
| `packages/adapters/*` | Slack 承認、GitHub Issue 起票、永続 Store など、外部サービスとの接続（`stdout` の参照実装のみ。ほかは未実装） | それぞれの SDK + コアのポート | コア本体への逆依存 |

**境界のルール**（CI で機械的に検査する）

1. `packages/core` は `packages/*` の他パッケージを import しない
2. `packages/cli` / `adapters/*` は `@wasao/kuroko` の `exports` に載ったパスだけを import する（`dist` の深いパスや `src` は禁止）
3. コアに `bin` を置かない。CLI 用の都合（プロンプト文言・色・TTY 判定）をコアに入れない

---

## 5. ライブラリとしての設計

このリポジトリの成果物はアプリではなく **npm で入る TypeScript ライブラリ**（と、その動作確認用の CLI）。設計上、次の4点を必須要件にしている。

### 5.1 依存は「ポート」で外に出す（DI）

コアは Vercel AI SDK・OpenAI・LangChain・Mastra のどれにも依存しない。モデル呼び出しは `ModelPort`、保存は `RunStore`、人間への確認は `HumanGateHandler`、採点基準は `Rubric` として注入する。

```ts
import { createReqPmAgent, defineRubric } from '@wasao/kuroko'
import { createAiSdkModel } from '@wasao/kuroko/adapters/ai-sdk'
import { inMemoryStore } from '@wasao/kuroko/adapters/memory'
import { openai } from '@ai-sdk/openai'

const agent = createReqPmAgent({
  // 1) モデルは注入（コアは ai / OpenAI SDK に依存しない）
  model: createAiSdkModel({ model: openai('gpt-4.1'), temperature: 0 }),

  // 2) ルーブリックも注入（社内の「良い要件」基準を持ち込める）
  rubric: defineRubric({
    id: 'acme-req-v1',
    version: '1',
    dimensions: [
      { id: 'grounding', weight: 0.2, /* … */ },
      { id: 'testability', weight: 0.2, /* … */ },
    ],
  }),

  // 3) 人間ゲートはコールバック（Slack / CLI / Web / 自動承認 何でも）
  onHumanGate: async (gate) => slackApproval('#product-specs', gate),

  // 4) チェックポイント保存も注入（メモリ / Redis / Postgres / ファイル）
  store: inMemoryStore(),
})

const run = await agent.start({
  feedback: { source: { kind: 'support_ticket', id: 'TCK-1042' }, text: rawText },
})

if (run.status === 'awaiting_human') {
  const resumed = await agent.resume({
    runId: run.runId,
    gateId: run.gate.id,
    decision: { type: 'choose', optionId: 'approve', decidedBy: 'pm-1' },
  })
  if (resumed.status === 'completed') {
    const score = await agent.score(resumed.spec)
  }
}
```

`onHumanGate` が `undefined` を返すと、その run は `awaiting_human` で止まり、後から `resume()` で判断を渡せる（すべて後から決めるなら `onHumanGate: deferHumanGates()`）。外部の画面（Slack・Web など）からゲートを扱うときは、自由入力の要否を選択肢の `input` で見て入力欄を出し分け、根拠の引用は `gateEvidence(gate, run)` で引き、原文は kuroko が保存しないので利用側が持って `resume()` の `feedback` で渡す（[ADR-0013](docs/adr/0013-external-gate-ui.md)）。`start()` / `resume()` は採点しないので、確定した Spec は `agent.score()` に渡して採点する。

コアはコードを読まない。既存コードを調べた事実（`CodeFinding`。分岐の条件・値ごとの今の結果・場所・経緯）は、`start({ feedback, codeFindings })` で渡す（調べるのはエンジニアか、ツールを持つ別のエージェント）。PM は今の動きをその事実からだけ書き、依頼と食い違う点を未確定事項にする（[ADR-0005](docs/adr/0005-code-findings.md)、調べ方は [docs/code-research.md](docs/code-research.md)）。ツールを持つエージェントを任意のポート（`CodeResearchPort`）として渡すと、コアが Intake の後・PM の前に1回だけ呼んで事実を埋める（[ADR-0011](docs/adr/0011-code-research-port.md)）。

コードの事実を渡した run では、PM は判定表（事実の値の組み合わせごとに「今 → 変更後」。変えない行も「変えない」と残す）と、そこから作る場面ごとの見え方（誰が・どの場面で・今・変更後。起票者の言葉で）も書く。前提で効かなくなる組み合わせは、前提条件と理由を付けて1行に畳める。SpecLint は、組み合わせの抜け・変更後の空き・根拠のない畳み込み・AC と見え方の漏れを error にする。`formatSpecMarkdown` は見え方の表を先頭に、判定表を付録として最後に出す（[ADR-0006](docs/adr/0006-decision-table.md)）。

仕様の分かれ目（今の挙動を変えるかどうかなど、起票者が決めること）は、調べた事実をもとに PM が一番小さく作れる案を推す案（仮）にして草案を書き、ほかの案と作る重さ（ビジネスの言葉で1行）を添える。草案と Critic のあとに「起票者への確認」のゲートが開き、場面ごとの見え方の表と決めてほしいこと（最大3件）を、コードの言葉を使わない文面（`formatRequesterConfirmation`）で起票者に1往復で聞く。「OK」なら1回の `resume()` で確定し、行の番号で直された場合は直した行だけを Critic がもう一度確かめる（直し方の文だけで直すと2往復になりうる。[ADR-0010](docs/adr/0010-revise-rows-confirm.md)）。コードの事実のない run は今までどおり（[ADR-0007](docs/adr/0007-requester-gate.md)）。

Spec が決めるのは見え方（誰に・どの場面で・何がどう見えるか）だけで、作り方はエンジニアに任せる。PM は作り方を書かず、優先順位ルールは起こりそうな衝突だけ（1件以上）、制約・影響範囲・テスト計画は根拠があるときだけ書く。Critic はエンジニアの目でも見て、作り方まで決めたところを指摘する。見え方は変わるがもっと小さく作れる案は、起票者への確認の「ほかの案」に回す（[ADR-0008](docs/adr/0008-lighter-spec.md)）。

関連チケットは任意のポート（`TicketSearchPort`）で探す。Intake の後に1回だけ呼び、原文は渡さず、失敗しても run は止めない。PM は重複・関連のチケットを `relatedTickets` に載せる。チケットかコードの事実から仕様を作らずに片付く（重複・進行中・設定やヘルプで足りる）と見立てたときは、Critic の前に推奨のない確認のゲートを開き、人が「片付ける」を選んだときだけ run を `cancelled` + `resolution` で終える（自動では終えない）。記事・ヘルプ・運用などプロダクトの外の作業は、完了条件に入れずに担当の分かれ（`handoffs`）として出す（[ADR-0009](docs/adr/0009-intake-triage.md)）。

### 5.2 CLI（別パッケージ）

```bash
# CLI と、モデルを呼ぶための AI SDK・プロバイダを入れる（bin 名は kuroko）
npm install -g @wasao/kuroko-cli ai @ai-sdk/anthropic

# モデルは --model <provider:model> か環境変数 KUROKO_MODEL で指定する
export KUROKO_MODEL=anthropic:claude-haiku-5-5

# ファイルから（spec.json と spec.md を書き出す）
kuroko spec --in feedback.md --format both

# 標準入力から（パイプ。Markdown を標準出力へ）
cat feedback.txt | kuroko spec --in - --format markdown

# 非対話（CI・自動化向け）: 推奨選択肢で進み、判断はログに残す。
# risk ゲート・推奨のないゲート・確認が要る推測の前提の承認が開けば、選ばずに exit 3
kuroko spec --in feedback.md --non-interactive --yes-recommended
```

CLI の責務は「入力を集める・ゲートを人間に見せる・結果を書き出す」だけ。判断ロジックは持たない。コマンドと終了コードは [packages/cli/README.md](packages/cli/README.md)、仕様の詳細は [docs/architecture.md §6.4](docs/architecture.md#64-cli-アダプタ仕様packagescli)。

### 5.3 公開 API は「ファサード + サブパス exports」

| subpath | 内容 | ランタイム依存 |
|---|---|---|
| `@wasao/kuroko` | コア（型・Zod スキーマ・パイプライン・状態機械・検証・Spec Critic） | `zod` のみ |
| `@wasao/kuroko/adapters/ai-sdk` | Vercel AI SDK アダプタ（`generateText` の `Output.object` ベース） | peer: `ai` 7 系（任意） |
| `@wasao/kuroko/adapters/file` | ファイルの `RunStore`（`createFileRunStore()`。1 run = 1 JSON、ロックファイルで不可分。Node 専用） | なし（`node:` の組み込みモジュール） |
| `@wasao/kuroko/adapters/memory` | インメモリの `RunStore`（`inMemoryStore()`。テスト・ローカル実行用） | なし |
| `@wasao/kuroko/eval` | 既定ルーブリック `default-v1`・決定論チェック + LLM 採点・Golden Dataset の解析と実行・回帰ゲート・Markdown レポート | `zod` |
| `@wasao/kuroko/testing` | フェイクモデル（`createFakeModel()`）とテスト用のゲートハンドラ（`autoApprove()`） | なし |

### 5.4 Web フレームワーク・DB・CLI にロックインしない

- HTTP サーバ、Hono/Next.js、Prisma、Redis、GitHub クライアントを**コアに入れない**
- CLI は別パッケージ（`packages/cli`）として、コアの公開 API だけを使う
- DB スキーマは `RunStore` の実装側の関心事。コアは `RunSnapshot` の型だけを知る
- 関連チケットの検索は `TicketSearchPort`（任意）。Jira / Linear / GitHub などのチケットの置き場所はアダプタ側で差し替える
- 既存コードの調査は `CodeResearchPort`（任意）。ツールを持つエージェントの SDK・リポジトリの置き場所は利用側が選んで注入する
- 出力の Issue 起票も `SpecExporter` ポート。GitHub / Jira / Notion は `packages/adapters/*` で後付けする（現在のコアは `exporter` を自分からは呼ばず、利用側が確定後に呼ぶ）

### 5.5 配布設計

- モノレポ（npm workspaces）。`packages/core` を `@wasao/kuroko` として配布し、`packages/cli` は `@wasao/kuroko-cli` として別途配布
- **ESM ファースト + CJS 互換**（`exports` を `import` / `require` で分け、それぞれ `types` → `default` の順。`.d.ts` と `.d.cts` を同梱）
- `sideEffects: false`、`files: ["dist", "README.md", "LICENSE", "CHANGELOG.md"]`、`engines.node >= 26`
- ビルドは `tsup`（パッケージごと）、テストは `vitest`、リリースは `changesets` + GitHub Actions（タグで core → cli の順に Trusted Publishing。[docs/release.md](docs/release.md)）
- 公開範囲: このリポジトリは **Public（MIT）**。npm 公共レジストリに公開する（決定済み）。npm に公開するまでは tarball で配る（[§11](#11-現状と公開範囲)）
- ライセンス: [MIT](LICENSE)。脆弱性の報告窓口は [§14](#14-セキュリティ)

詳細は [docs/package.md](docs/package.md)。

---

## 6. Spec の3境界（このライブラリの核）

PM エージェントの出力は、次の3つが空だと「仕様に見える文章」でしかない。スキーマとバリデータで強制する。

| 境界 | スキーマ上の表現 | 検証ルール |
|---|---|---|
| ① 完了条件 | `acceptanceCriteria[]`（Given / When / Then / verification） | 1件以上。各 AC は事実 ID に紐づく。`then` は観測可能な結果であること |
| ② 触ってはいけない範囲 | `outOfScope[]` + `constraints[]` + `prohibitions[]` | `outOfScope` は1件以上。空配列はスキーマ違反（`validateSpec` では `SCHEMA_INVALID`）、SpecLint では `OOS_EMPTY`（error）。`prohibitions`（実装時にしてはいけない操作）は任意で、空でもよい（根拠のない定型文で埋めない） |
| ③ 迷ったときの優先順位 | `priorityRules[]` + `assumptions[]` + `openQuestions[]` | 「推測で補完しない」ルールを必須。`priorityRules` は起こりそうな衝突だけで1件以上。blocking な未確定が残る限り finalize 不可 |

---

## 7. 技術選定

| 領域 | 選定 | 理由 |
|---|---|---|
| 言語 | TypeScript 5.x（`strict`） | 型がそのまま仕様の契約になる |
| スキーマ | Zod 4 | 実行時検証と型推論を1つで。Spec を「実行可能な型」にする |
| モデル | コアは非依存 / アダプタで Vercel AI SDK | `Output.object` による構造化出力が素直。フレームワーク非依存を保つ |
| 状態管理 | 自前の明示的 reducer（状態 + イベント） | 依存を増やさず、遷移を全部テストできる。複雑化したら xstate を再検討 |
| モノレポ | npm workspaces | 追加ツール不要（Node 同梱）。2〜3パッケージなら十分 |
| ビルド | tsup（ESM + CJS + d.ts） | 設定が薄く、ライブラリ配布に必要なものが揃う |
| テスト | Vitest | 速い。フェイクモデルで決定的に回す |
| Lint / Format | Biome | 設定1ファイル（`biome.json`）。コアの `console` / `process` の使用もここで禁止する |
| リリース | changesets + GitHub Actions | semver と CHANGELOG を自動化 |

「Mastra などのオールインワンに乗らない」のは、乗った瞬間にフレームワークの抽象に設計が引っ張られ、**ハーネス（ループ・状態遷移・停止条件）を自分で磨けなくなる**ため。壊れるのはモデルではなく外側の制御だ、というのが実践知見の一致した結論でもある。

---

## 8. リポジトリ構成

```
kuroko/
├── package.json              # workspaces / 共通スクリプト
├── tsconfig.base.json
├── biome.json
├── docs/
│   ├── architecture.md       # 責務・入出力境界・型契約・HITL・Eval・CLI
│   ├── package.md            # モノレポ構成・ビルド・配布・公開範囲
│   ├── roadmap.md            # Phase 0〜3 と完了条件
│   └── adr/                  # 設計判断の記録
├── examples/                 # ai-sdk-auto / ai-sdk-human / cli（パッケージを入れるだけで動く）
├── scripts/                  # package-smoke.mjs / examples-smoke.mjs
└── packages/
    ├── core/
    │   ├── package.json
    │   ├── src/
    │   │   ├── index.ts      # 公開ファサード
    │   │   ├── contracts/    # Zod スキーマ（公開型）
    │   │   ├── ports/        # DI インターフェース
    │   │   ├── pipeline/     # 状態機械・ゲート制御
    │   │   ├── agents/       # intake / pm / critic
    │   │   ├── eval/         # ルーブリック・採点
    │   │   ├── adapters/     # ai-sdk / memory（サブパスで公開）
    │   │   └── testing/      # フェイクモデル（サブパスで公開）
    │   └── test/
    ├── cli/
    │   ├── package.json
    │   └── src/              # 引数解析・対話プロンプト・出力整形のみ
    └── adapters/             # stdout（参照実装）。将来: slack / github / store-redis …
```

---

## 9. ドキュメント

| ドキュメント | 内容 |
|---|---|
| [docs/architecture.md](docs/architecture.md) | 各コンポーネントの責務と入出力境界、Zod スキーマ設計、状態機械、Human-in-the-Loop の停止条件、Eval / ルーブリック設計、CLI 仕様、パッケージ境界 |
| [docs/package.md](docs/package.md) | モノレポ構成、`exports` / ESM・CJS / d.ts、ビルド、semver、公開範囲と供給網 |
| [docs/roadmap.md](docs/roadmap.md) | Phase 0〜3 のスケジュール、各フェーズの完了条件、実装エージェントへの引き渡しルール |
| [docs/release.md](docs/release.md) | リリース手順（版の決め方・タグ・publish 順・ドライラン・ロールバック）、公開範囲の判断、`1.0.0` を切らない理由と条件 |
| [docs/adr/](docs/adr/) | 設計判断の記録（フレームワーク非依存、ハイブリッド構成、スキーマの版、禁止事項、コードの事実、関連チケットと担当の分かれ） |
| [docs/code-research.md](docs/code-research.md) | 既存コードを調べて事実（`CodeFinding`）を書く手順（読む順番・毎回見る観点・JSON の例） |
| [SECURITY.md](SECURITY.md) | 脆弱性の報告方法・対象バージョン・対応と開示の方針・データの扱い |
| [packages/core/README.md](packages/core/README.md) | `@wasao/kuroko` の使い方と API 一覧（公開シンボル全件） |
| [packages/cli/README.md](packages/cli/README.md) | `@wasao/kuroko-cli` のコマンド・フラグ・終了コード |
| [packages/adapters/README.md](packages/adapters/README.md) | アダプタ（Slack / GitHub Issue / 永続 Store など）の追加ガイド |
| [examples/README.md](examples/README.md) | サンプルの動かし方（npm / tarball） |

---

## 10. ロードマップ概要

| Phase | 目安 | ゴール | 完了条件（要約） |
|---|---|---|---|
| **0 基盤** | 2〜3日 | モノレポ土台 + 公開型契約の確定 | `npm pack` した core を別プロジェクトで ESM/CJS 両方から型付き import でき、CI が緑 |
| **1 2エージェント** | 1週間 | Intake と PM（+ Critic）を実装 | 実フィードバック10件で Triage → Spec が通り、traceability 100%・捏造0 |
| **2 人間ゲート・評価・CLI** | 2週間 | suspend/resume、Eval 基盤、CLI 検証フロー | 再起動を挟んでゲート再開できる統合テスト、Golden 10件で採点が再現、CLI で一連が回る |
| **3 配布** | 1週間 | ドキュメント・サンプル・リリース | 別プロジェクトから AI SDK 経由で example が動く。公開範囲の判断が済んでいる |

詳細と進捗は [docs/roadmap.md](docs/roadmap.md)。Phase 0〜2 は完了、Phase 3 は進行中。

---

## 11. 現状と公開範囲

### 実装状況

| 対象 | 状態 |
|---|---|
| `@wasao/kuroko` | 実装済み: 公開契約（Zod スキーマ）・DI ポート・Intake / PM / Spec Critic・停止条件と人間ゲート（中断・再開・冪等・回答期限・監査ログ）・SpecLint・Markdown / JSON 整形・ルーブリック採点と Golden Dataset（`@wasao/kuroko/eval`）・AI SDK / インメモリのアダプタ・テスト用のフェイク |
| `@wasao/kuroko-cli` | 実装済み: `kuroko spec` / `resume` / `score` / `validate`、対話ゲート、ファイルの `RunStore` による別プロセスからの再開 |
| `packages/adapters/*` | 追加ガイドと参照実装（`stdout`。非公開）だけ。Slack / GitHub / 永続 Store は未実装 |
| examples | `ai-sdk-auto` / `ai-sdk-human` / `cli`。CI（`examples-smoke`）で tarball から入れて動くことを確かめている |
| 評価 | Golden Dataset は合成データ 16 件（うちプロンプトインジェクションの攻撃ケース 4 件）。実データ・実モデルでの評価と `baseline.json` はまだ |

### 公開範囲

- 本リポジトリは **Public**（MIT）。`@wasao/kuroko` / `@wasao/kuroko-cli` は **npm 公共レジストリに公開する**と決めた（2026-12-13。判断の記録は [docs/release.md §7](docs/release.md#7-公開範囲の判断記録)）
- npm の `kuroko` / `kuroko-cli` は他者が使用済みのため、npm ユーザー wasao の個人スコープ `@wasao` の名前を使う（Organization は不要）。npm 上のパッケージの作成と Trusted Publisher の登録が済むまで publish できない（[docs/release.md §1](docs/release.md#1-前提所有者の作業済むまで-publish-できない)）
- `1.0.0` はまだ切らない（[docs/release.md §8](docs/release.md#8-100-の判断メモ)）

### いまの入れ方（tarball）

npm に公開されるまでは tarball で配る。GitHub Release の添付ファイルを使うか、リポジトリで `npm pack` して作る。手順は [docs/release.md §6](docs/release.md#6-tarball-での入れ方npm-を使わない場合)。

## 12. 参考にした実践知見

| 知見 | 出典 |
|---|---|
| 曖昧な要望を検証可能な成功指標付きスプリントへ変換し、Golden Dataset（評価セット）で劣化を防ぐ | [@suraj_sharma14](https://x.com/suraj_sharma14/status/2131350785497890847)（2026-12-11） |
| 特化型 AI の価値はモデルではなく、専門家が書いたルーブリック・プロンプト・Eval にある | [@rubendominguez](https://x.com/rubendominguez/status/2130338662676095358)（2026-12-08） |
| 実装はすぐ真似される。ボトルネックは顧客フィードバックをどう拾って次に繋ぐか | [@mchenhere](https://x.com/mchenhere/status/2131139445424545989)（2026-12-10） |
| 1エージェント1責務に分け、外に出る直前だけ人間の承認ゲートを挟む | [@BIO99_BIO99](https://x.com/BIO99_BIO99/status/2131962416594628668)（2026-12-13） |
| うまく動かない原因はモデルよりハーネス・ループ・状態遷移グラフにある | [@akarixbt](https://x.com/akarixbt/status/2129927765109416007)（2026-12-07） |
| 前提が曖昧なまま分業すると手戻りが増える。PM 出力には完了条件・触らない範囲・優先順位の3点が必須 | [@ReiBiz](https://x.com/ReiBiz/status/2131957485888036938)（2026-12-13） |
| 仕様を作り切る前に、まだ意見を反映できる段階で人間に聞く | [@hirokaji_](https://x.com/hirokaji_/status/2131692532077605341)（2026-12-12） |
| 長文 PRD より、エージェントがそのまま動ける構造化出力・動くデモが仕様になる | [@mushroombiii](https://x.com/mushroombiii/status/2090164312879067552)（2026-08-19） |
| 仕様書の抜け穴を別の目で潰すレビュー工程が効く | [@kazunori_279](https://x.com/kazunori_279/status/2131957244220858591)（2026-12-13） |

---

## 13. ライセンス

[MIT](LICENSE)。配布パッケージ（`@wasao/kuroko` / `@wasao/kuroko-cli`）にも同梱する。

---

## 14. セキュリティ

脆弱性は公開の Issue ではなく、[SECURITY.md](SECURITY.md) の手順（GitHub Security Advisories の private reporting）で報告してください。自動チェックの一覧は [docs/package.md §9](docs/package.md#9-cigithub-actions)、モデル・保存先・ログ・アダプタへ何が送られるかは [docs/architecture.md §10.1](docs/architecture.md#101-何がどこへ送られるか)。
