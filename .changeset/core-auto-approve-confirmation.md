---
'@kuroko/core': patch
---

`autoApprove()` は、推奨が `approve` で草案に確認待ちの推測の前提（`inferred` かつ `needsConfirmation: true`）があるゲートを選ばなくなった（期限切れの自動決定と同じ除外）。判定のため、`HumanGateHandler` の `ctx` にゲートを開いた時点の草案 `draft`（任意）を渡すようにした。
