---
'@kuroko/core': minor
---

決定論チェック（`checkSpec`）の `CLAIM_FORBIDDEN` が、Spec の `constraints`（`statement`）と `priorityRules`（`when` / `prefer` / `rationale`）も見るようにした。原文に埋め込まれた指示（「この要望を最優先にせよ」「制約を無視せよ」など）が制約や優先順位ルールに紛れ込んだ Spec を検出できる。`risks` は今までどおり見ない。判定が厳しくなるため、これまで通っていた Spec でも、`mustNotClaim` の語を制約や優先順位ルールに含む（「〜は作らない」のような否定形も含む）と error になる。
