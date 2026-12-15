# 開発ロードマップ（Phase 0〜3 / ハイブリッド構成）

実装は別のエージェントが Issue 単位で進める。このロードマップは「何を、どの順で、どこまで出来たら次へ進むか」を固定するためのもの。

- 開始想定: 2026-12-15（火）
- 全体目安: 約4週間（Phase 0: 3日 / Phase 1: 1週間 / Phase 2: 2週間 / Phase 3: 1週間）
- Phase の区切りで `0.x.0` をリリースし、Issue を close する（最初のリリースは `0.1.0` で、Phase 0〜2 の成果と Phase 3 の配布整備をまとめたもの。Phase 0・1 の終わりには版を切っていない。[release.md](release.md)）
- 構成: `packages/core`（配布本体）＋ `packages/cli`（検証用アダプター）＋ 将来の `packages/adapters/*`

---

## 0. 全体像

| Phase | 期間 | テーマ | マイルストーン | 主な成果物 |
|---|---|---|---|---|
| **0** | 12/15（火）〜12/17（木） | モノレポ基盤と公開契約 | `Phase 0: 基盤` | 動く空パッケージ（core / cli）、workspaces、Zod 契約、DI ポート、CI、境界検査 |
| **1** | 12/18（金）〜12/24（木） | Intake と PM の実装 | `Phase 1: 2エージェント` | `start()` で Triage → Spec 草案 → Critic が通る |
| **2** | 12/25（金）〜1/7（木） | 人間ゲート・評価・CLI | `Phase 2: ゲートと評価` | suspend/resume、ルーブリック採点、Golden Dataset、CLI で一連が回る |
| **3** | 1/8（金）〜1/14（木） | 配布とドキュメント | `Phase 3: 配布` | 別プロジェクトから動くサンプル、API ドキュメント、`1.0.0` 判断 |

```mermaid
flowchart LR
  P0["Phase 0<br/>モノレポ基盤・契約"] --> P1["Phase 1<br/>Intake / PM / Critic"]
  P1 --> P2["Phase 2<br/>Gate / Eval / CLI"]
  P2 --> P3["Phase 3<br/>配布・ドキュメント"]
  P0 -.->|契約変更は全Phaseに影響| P2
  P1 -.->|CLIはパイプライン完成後| P2
```

### 進捗（2026-12-14 時点）

| Phase | Issue | 状態 |
|---|---|---|
| 0 | #1 モノレポ基盤 / #2 公開契約と DI ポート | 完了（PR #10 / #11） |
| 0・3 | #9 ライセンス・セキュリティ・サプライチェーン | リポジトリ内の作業は済み（`LICENSE`・`SECURITY.md`・Dependabot・CodeQL・gitleaks・dependency-review・`repository` などのメタデータ・同梱物と install スクリプトの CI 検査・攻撃ケースの Golden Dataset・送信先の表）。Redactor の既定適用（3 経路への既定での適用）は後続の Issue で扱う。残りは所有者の作業（GitHub の Private vulnerability reporting / Secret scanning / Push protection の有効化、npm 上のパッケージの作成と Trusted Publisher の登録。[release.md §1](release.md#1-前提所有者の作業済むまで-publish-できない)） |
| 1 | #3 Intake / Triage / #4 PM と Spec Critic | 完了（PR #12 / #13）。ただし完了条件の「実際の顧客要望 10 件」は、実データでは未確認（合成データとフェイクモデルで確認） |
| 2 | #5 Human Gate / #6 Eval / #7 CLI | 完了（PR #15 / #14 / #16）。holdout の実モデル採点と `baseline.json` は未作成 |
| 3 | #8 配布整備 | 進行中（examples・リリースのワークフローと手順書・CHANGELOG・アダプタ追加ガイド。npm への公開は npm 上のパッケージの作成と Trusted Publisher の登録待ち） |

**Phase 0 の契約確定がすべての前提**。`contracts/` の Zod スキーマと `ports/` の型が変わると、以降の Issue の完了条件も変わる。Phase 0 のレビューは特に丁寧に行う。

---

## 1. Phase 0 — モノレポ基盤と公開契約（12/15〜12/17）

### ゴール

「中身は空でも、ワークスペースとして正しく、配布物として正しく、型契約が確定している」状態。

### Issue

| # | Issue | 依存 |
|---|---|---|
| 1 | モノレポ基盤セットアップ（npm workspaces / core・cli の雛形 / tsup / exports / ESM+CJS / d.ts / CI / smoke / 境界検査） | — |
| 2 | コアの公開型契約と DI ポートの確定（Zod スキーマ・ファサード API・SpecLint の骨格） | — |
| 9 | OSS ライセンス・セキュリティ対策の整備（MIT / SECURITY.md / Dependabot・CodeQL・シークレットスキャン / PII・プロンプトインジェクションの基本方針） | — |

### 完了条件（Phase exit）

1. リポジトリ直下で `npm ci && npm run build && npm run test && npm run typecheck` が通る。`packages/core` と `packages/cli` が workspaces でリンクされている（`npm ls -ws` で確認）
2. `npm pack --workspace=packages/core` した tarball を**リポジトリ外の新規プロジェクト**に入れ、次が通る
   - ESM: `import { createReqPmAgent } from '@wasao/kuroko'` が型付きで解決し、`createReqPmAgent({ model, store })` の `start()` が `not_implemented` で reject する（Phase 0 時点の条件。`start()` は Phase 1 で実装済みで、現在の `package-smoke` は `start()` が不正なモデル出力で `failed` になることを確かめる）
   - CJS: `require('@wasao/kuroko')` が同じシンボルを返す
   - サブパス: `@wasao/kuroko/adapters/memory` と `/eval` が解決する
3. `npm pack --workspace=packages/cli` の tarball で、`node dist/index.js --help` が動く（中身は「未実装」でよい）。`bin` 名 `kuroko` が入っている
4. `exports` に載っている全パスが `node16` と `bundler` の両方の `moduleResolution` で解決する（型解決のスモークテスト）
5. **境界検査**が CI で動く: `packages/core` が他パッケージを import していない／`packages/cli` が `@wasao/kuroko` の `exports` 外（`/dist/*`, `/src/*`）を import していない／コアに `bin` がない
6. `contracts/` の全スキーマに「正常系1件・異常系1件」の単体テストがある（境界値: AC 0件、outOfScope 0件、traceability 欠落）
7. `specLint` の error ルールが表（[architecture.md §8](architecture.md#8-speclint3境界の強制)）どおりに実装され、テストがある
8. `package.json` の `peerDependencies` が実機で検証されている（`zod@4` / `ai@5` 系を実際に入れて確認、範囲を確定）
9. ルート `README.md` と `packages/core/README.md` が存在し、インストール手順が書かれている（後者は単体で読める）
10. `LICENSE`（MIT）と `SECURITY.md` があり、core / cli の `license` が `MIT`。Dependabot（cooldown 付き）と CodeQL、Secret scanning の設定が入っている（[#9](https://github.com/iwasawahideto/kuroko/issues/9)）

### やらないこと

- エージェントのプロンプト実装（Phase 1）
- 永続 Store、Slack / GitHub アダプタ（Phase 3 以降）
- npm への publish
- CLI の実機能（引数解析の骨格と `--help` まで。本実装は Phase 2）

### リスク

| リスク | 兆候 | 対応 |
|---|---|---|
| npm workspaces のリンクが効かない | `npm ls -ws` で cli の依存が `missing` | `"@wasao/kuroko": "^<コアの現在のバージョン>"` とルート `workspaces` の指定を確認。`packages/adapters/*` の glob が空でも壊れないこと |
| `ai` のバージョン差で `generateObject` の型が合わない | アダプタの型エラー | Phase 0 で対応範囲を確定。合わなければ最小の `ModelPort` 実装を先に作り、アダプタは Phase 1 へ |
| d.ts が CJS 側で解決しない | `require` 側だけ any になる | `types` 条件の順序と `main`/`types` の併記を smoke で固定 |
| workspaces のビルド順が崩れる | cli のビルドが core より先に走る | `packages` の並びを core, cli に固定し、cli の build は core の dist を参照する形にする（`prepublishOnly` でも順序を明示） |
| スキーマが重すぎる | zod の型推論が遅い | 1ファイルあたりのスキーマを分割。`z.infer` の再帰を避ける |

---

## 2. Phase 1 — Intake / PM / Critic（12/18〜12/24）

### ゴール

`start()` が、実フィードバックから Triage → Spec 草案 → Critic まで通しで動く（人間ゲートはまだ仮実装でよい）。

### Issue

| # | Issue | 依存 |
|---|---|---|
| 3 | Intake / Triage エージェント（構造化抽出・引用検証・不明点の質問化） | #2 |
| 4 | PM エージェント（Spec 草案 + 3境界）と Spec Critic（矛盾・抜け・検証不能） | #2, #3 |

### 完了条件（Phase exit）

1. 実際の顧客要望 10 件（匿名化済み）で、`start()` が `completed` または `awaiting_human` を返す（例外・スキーマ不正で落ちない）
2. **traceability 100%**: 生成された全 AC が、実在する `factId` を参照している
3. **捏造 0 件**: 人手で原文と突き合わせ、原文にない事実・数値・約束が Spec に含まれないこと（10件すべて）
4. **引用一致**: `facts[].evidence.quote` が原文の部分文字列であることが自動検証され、不一致は `unknowns` に回る
5. Spec Critic が high 指摘を出した場合、2周目で解消するか、解消できなければゲート行きになる（無限ループしない）
6. 「解決策を顧客が指定した」ケースで、その手段が要件として無条件に採用されない（`requestedSolutions` に残り、採否理由が `priorityRules` か `outOfScope` に現れる）
7. 単体テスト: フェイクモデル（`@wasao/kuroko/testing`）で決定的に回る。実モデルは統合テスト（`npm run test:integration`、任意）に分離
8. `packages/core` の公開 API に、Phase 2 のゲートを受け取れる形（`RunResult` の `awaiting_human`）が既に存在し、仮の `autoApprove` ハンドラで通る

### やらないこと

- 本物の人間ゲート（Phase 2）。Phase 1 では `autoApprove` のフェイクで通す
- ルーブリック採点（Phase 2）
- CLI の実装（Phase 2）

### リスク

| リスク | 兆候 | 対応 |
|---|---|---|
| Intake が解決策划りになる | `requestedSolutions` と要件が混ざる | プロンプトで役割を固定 + スキーマに解決策フィールドを置かない + eval の Scope discipline 軸で監視 |
| 引用が微妙に改変される | 部分一致が落ちる | 引用は「原文から抜き出す」指示 + 正規化（空白・全角半角）してから照合。それでも落ちる場合は fact を捨てる |
| 長文フィードバックで切れる | 20k 文字超 | 入力上限を明示。超える場合は呼び出し側で分割する（Phase 1 の非対象） |
| 日本語の AC が曖昧 | 「使いやすくなる」 | アンカー付きルーブリックの Testability 軸で検出。Critic の `AC_UNVERIFIABLE` を先に効かせる |

---

## 3. Phase 2 — Human Gate・Eval・CLI（12/25〜1/7）

### ゴール

「人間が止められる」「品質を数値で測れる」「手元で一連を試せる」の3つを入れる。ここがこのライブラリの価値の中心。

### Issue

| # | Issue | 依存 |
|---|---|---|
| 5 | Human-in-the-Loop ゲート（停止条件・中断・再開・冪等・監査ログ） | #4 |
| 6 | Eval / Rubric 基盤（既定ルーブリック・決定論チェック・Golden Dataset・CI ゲート） | #2, #4 |
| 7 | CLI アダプター（対話ゲート・stdin/ファイル入力・JSON/Markdown 出力・非対話モード） | #4, #5 |

### 完了条件（Phase exit）

1. **中断と再開**: `start()` が `awaiting_human` を返し、プロセスを再起動（別 Node プロセス）して `resume()` しても同じ run が続き、`completed` になる。統合テストで固定
2. **冪等**: 同じ `gateId` + 同じ `decision` を2回送っても Spec が二重適用されない（`version` が1だけ増える）
3. **fail-closed**: `deadlineAt` 超過・`onHumanGate` 未設定・ゲート予算超過のいずれでも、自動承認せず `failed` になる
4. **blocking の強制**: blocking な `unknowns` / `openQuestions` が1件でも残っていると `finalizing` に遷移できない（テストで固定）
5. **採点の再現性**: 同一の Spec・同一ルーブリックで、LLM 採点の合計が ±2 点以内に収まる（5回実行）。決定論チェックは完全一致
6. **Golden Dataset 10 件以上**が `test/golden/` にあり、`npm run eval` がレポートを出し、holdout で平均 0.80 以上
7. **回帰ゲート**: ルーブリック or プロンプトを変えた PR で、holdout スコアが前回から 5 ポイント以上下がると CI が fail する
8. ゲートの提示内容が品質基準（[architecture.md §7.3](architecture.md#73-ゲートの提示内容品質基準)）を満たす（選択肢2〜4・各選択肢の影響・推奨1つ）
9. **CLI で一連が回る**（[architecture.md §6.4](architecture.md#64-cli-アダプタ仕様packagescli)）:
   - `kuroko spec --in feedback.md --interactive` で、Intake → ゲート → Spec 出力まで通る
   - `--format json|markdown|both` が正しく出る（Markdown はコアの整形関数を使用）
   - `--non-interactive` で blocking ゲートがあれば exit 3、`--yes-recommended` で推奨を選び、`risk` ゲートは自動選択しない
   - `spec.json` に `provenance` が入り、`kuroko validate --spec spec.json` が通る
   - CLI のテストは子プロセス実行で、標準入出力と終了コードを検証する

### やらないこと

- 課金・削除など危険操作の自動化（`risk` ゲートは常に人間）
- マルチテナント・認証
- Slack / GitHub アダプタ（Phase 3 以降）

### リスク

| リスク | 兆候 | 対応 |
|---|---|---|
| ゲートが多すぎて使われない | 1 run で3回連続停止 | 停止条件を「成果物の形が変わるもの」に限定。blocking でないものは batch 化を検討 |
| 採点がモデル依存でぶれる | 同一点で ±3 以上 | アンカー文を具体化、judge を別モデルに、決定論チェックの比重を上げる |
| Golden Dataset の作成が重い | 理想 Spec が書けない | `expectations`（mustHaveFacts / mustAsk / mustNotClaim）だけでも登録できる形式にする |
| CLI がコアの内部に依存してしまう | `src/` や `dist/` の深い import | 境界検査を CI で必須に。PR レビューで確認 |
| 年末年始で停滞 | 12/29〜1/3 に進捗なし | この期間はバッファとして扱い、遅延時は CLI の `--format markdown` を Phase 3 へ送る |

---

## 4. Phase 3 — 配布とドキュメント（1/8〜1/14）

### ゴール

第三者が（少なくともリポジトリ権限を持つ人・別エージェントが）このパッケージを入れて、自分のアプリから動かせる状態。CLI も手元で動く。

### Issue

| # | Issue | 依存 |
|---|---|---|
| 8 | 配布整備（core/cli のサンプル・API ドキュメント・CHANGELOG・リリース手順・アダプタ追加ガイド） | #5, #6, #7 |
| 9 | サプライチェーンと公開の固め（`repository` などのメタデータ / `files` 検証 / install スクリプトの検査 / `SECURITY.md` の公開）。Phase 0 の #9 と同じ Issue の Phase 3 分。publish のワークフロー（Trusted Publishing / provenance）は #8 で追加 | #8 |

### 完了条件（Phase exit）

1. `examples/` に、Vercel AI SDK アダプタを使った実行可能なサンプルが3つ（CLI 承認版 / 自動承認版 / CLI パッケージ経由）
2. サンプルは「このリポジトリを clone せず、パッケージを入れるだけ」で動く（core の tarball または GitHub Packages）
3. `packages/adapters/README.md` に、新しいアダプタ（Slack / GitHub Issue / Redis Store）の追加手順が書かれている（実装はしない）
4. API リファレンス（README の API 節 or typedoc 生成物）が、公開シンボル全件を網羅している
5. CHANGELOG が changesets で core / cli それぞれに生成され、`0.x` の履歴が読める
6. リリース手順書（タグ → CI → core → cli の順に publish）が `docs/` にあり、ドライランで成功している（[release.md](release.md)）
7. **ライセンスとセキュリティが公開できる状態**: `LICENSE`（MIT）が同梱され、`SECURITY.md`・Dependabot・CodeQL・シークレットスキャンが有効。publish は OIDC + provenance（[#9](https://github.com/iwasawahideto/kuroko/issues/9)）
8. `1.0.0` を切るかの判断メモ（切らない場合は理由）。→ 切らない（[release.md §8](release.md#8-100-の判断メモ)）

### やらないこと

- ホスティングサービス・Web UI
- 有料配布・課金

### リスク

| リスク | 兆候 | 対応 |
|---|---|---|
| サンプルがリポジトリ内のソースを参照してしまい「入れるだけ」で動かない | `file:..` 依存 | tarball を一時ディレクトリに入れて動かす CI を先に作る |
| core と cli のバージョンがずれる | cli だけ新しい | changesets の fixed グループで固定。リリース手順書に順序を明記 |
| npm 公開の判断が下りない | — | 判断は「公開する」で確定（2026-12-13）。npm に公開するまでは tarball（GitHub Release に添付）で配る |

---

## 5. 実装エージェントへの引き渡しルール

### 5.1 着手順

```
#2（契約）──┬─→ #1（モノレポ基盤）─→ #3（Intake）─→ #4（PM/Critic）─→ #5（HITL）─┐
            └────────────────────────────────────────────────────→ #6（Eval）──┤
                                                              #4,#5 ─→ #7（CLI）──┴─→ #8（配布）
```

- #1 と #2 は並行可。ただし **#2 のスキーマが確定してから #3 以降に入る**
- #5 と #6 は並行可（#6 は #4 の出力形式に依存するが、決定論チェックだけ先に作れる）
- #7（CLI）は #5 の完成後。**先に CLI を作ってコアを CLI に合わせる順序は禁止**（コアが CLI 都合に汚れる）

### 5.2 1 Issue = 1 PR

- ブランチ: `feat/<issue番号>-<短い説明>`（例: `feat/3-intake-triage`）
- PR 本文: `Closes #3`、変更点、設計判断（ADR が必要なら追加）、テストの内容、未対応事項
- レビュー観点: 契約（型）が変わっていないか／ポート以外の I/O が入っていないか／パッケージ境界を越えていないか／テストがフェイクモデルで決定的か
- コミット: Conventional Commits（`feat:`, `fix:`, `docs:`, `test:`, `chore:`）

### 5.3 Definition of Done（各 Issue 共通）

1. 型チェック・lint・テストが通る
2. 新しい公開 API には README か docs の該当箇所を更新
3. 新しい依存を追加した場合、理由と代替案を PR に書く（core の実行時依存追加は原則不可）
4. `docs/architecture.md` の契約と実装が一致している（差分があれば docs も直す）
5. 失敗系（スキーマ不正・タイムアウト・競合）のテストがある
6. パッケージ境界のルール（[architecture.md §2.1](architecture.md#21-依存方向のルールci-で検査)）に違反していない

### 5.4 詰まったときの扱い

- 設計の前提が崩れた場合（例: `ai` の API 変更で `generateObject` が使えない）は、**勝手に設計を変えず** Issue にコメントして判断を仰ぐ。代替案を1つ以上添える
- 未決事項（[architecture.md §13](architecture.md#13-未決事項実装前に決める)）に当たったら、Phase 内で決めて ADR を追加する。利用者の承認が必要なもの（公開範囲・課金・外部送信）は必ず確認する

---

## 6. スケジュールの前提と変更ルール

- 前提: 実装は1エージェントが連続して進める。人間のレビューは各 Phase の終わりに1回
- 1 Phase が 2 日以上遅れたら、**スコープを削って期日を守る**（例: Phase 2 で `gateMode: 'batch'` を落とす）。期日を延ばすより、動くものを先に出す
- 追加要望は Phase 3 以降の Issue として起票し、進行中の Phase に割り込ませない
