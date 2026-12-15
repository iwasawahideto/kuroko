---
'@wasao/kuroko': minor
---

決定論チェック（`checkSpec`）の `CLAIM_FORBIDDEN` が、Spec の `constraints`（`statement`）と `priorityRules` の `prefer` も見るようにした。原文に埋め込まれた指示（「この要望を最優先にせよ」「制約を無視せよ」など）が制約や優先順位ルールの採る側に紛れ込んだ Spec を検出できる。`risks` と `priorityRules` の `when` / `rationale` は見ない。判定が厳しくなるため、これまで通っていた Spec でも、`mustNotClaim` の語を制約や `prefer` に含む（「〜は作らない」のような否定形も含む）と error になる。
