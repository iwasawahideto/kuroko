# @wasao/kuroko

## 0.1.0

### Minor Changes

- 最初のリリース（Phase 0〜2）。顧客のフィードバックを実行可能な Spec に変えるパイプラインを実装した。

  - 公開契約: `FeedbackInput` / `TriageResult` / `Spec` / `SpecDraft` / `CritiqueReport` / `HumanGate` / `HumanDecision` / `Rubric` / `EvalScore` / `RunSnapshot` / `RunResult` などの Zod スキーマ（`schemaVersion: '1'`）と、DI ポート（`ModelPort` / `RunStore` / `HumanGateHandler` / `SpecExporter` / `Logger` / `Clock` / `IdGenerator` / `Redactor`）
  - `createReqPmAgent()`: Intake / Triage（原文の引用の検証・データ境界によるプロンプトインジェクション対策）→ PM（完了条件・非対象・優先ルールを持つ Spec 草案と事後検証）→ Spec Critic（最大 2 周）→ 停止条件の判定 → 確定。`start` / `resume` / `expire` / `cancel` / `getRun` / `score` / `validate`
  - 人間ゲート: 8 つの停止条件、`onHumanGate` での決定と保留、別プロセスからの `resume()`（同じ決定は 1 回だけ適用）、回答期限（fail-closed。`risk` ゲートは自動で選ばない）、ゲート予算、決定の監査ログ
  - `validateSpec` / `specLint`（3 境界の強制）、`formatSpecMarkdown` / `formatSpecJson`、`createDefaultRedactor()`（メール・電話・カード番号・住所のマスク）、`KurokoError` / `isKurokoError`
  - `@kuroko/core/eval`: 既定ルーブリック `default-v1`、決定論チェック（`checkSpec`）と LLM 採点（`scoreSpec`）、Golden Dataset の解析と実行、回帰ゲート、Markdown レポート
  - `@kuroko/core/adapters/ai-sdk`（Vercel AI SDK 5 系）、`@kuroko/core/adapters/memory`（`inMemoryStore()`）、`@kuroko/core/testing`（`createFakeModel()` / `autoApprove()`）
  - `autoApprove()` は推奨の選択肢を選ぶが、`risk` ゲート・推奨のないゲート・草案に確認待ちの推測の前提（`inferred` かつ `needsConfirmation: true`）があるのに `approve` を推すゲートは選ばない（期限切れの自動決定と同じ除外）。この判定のため、`HumanGateHandler` の `ctx` にゲートを開いた時点の草案 `draft`（任意）を渡す

### Patch Changes

- 配布を整えた。README に公開シンボルの全件・サンプル・変更履歴へのリンクを載せ、`CHANGELOG.md` を同梱した。`publishConfig` で公開先を npm 公共レジストリに固定し、provenance を必須にした。
