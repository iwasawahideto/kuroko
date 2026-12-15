---
'@kuroko/core': minor
'@kuroko/cli': minor
---

既存コードを調べた事実（コードの事実。`CodeFinding`）を受け取り、Spec の根拠にできるようにした（ADR-0005）。コードの事実は1件が1つの分岐で、条件・値ごとの今の結果・場所（`path:line`）・値の出どころ・同じ条件を使うほかの箇所（`alsoUsedAt`）・経緯（`history.intent` は引用元つき、見つからなければ `null` = 意図不明）を持つ。ID は `K1`, `K2`, ...。依頼と関係しないと判断した分岐は `relevance: 'context'` と理由（`contextReason`。必須）を付けて渡す。

- `agent.start({ feedback, codeFindings? })`（入力の型 `StartInput` を公開）で渡すか、`createReqPmAgent({ codeResearch })` に `CodeResearchPort` を渡す。ポートは `codeFindings` を渡さなかった run でだけ、Intake が依頼を要約した後・PM の前に1回呼ばれ、`runId` と `triage` を受け取る（原文は渡さない）。どちらの事実も検証して `Redactor` を通してから `RunSnapshot.codeFindings` に保存する。不正な `codeFindings` は run を作らずに `invalid_input`
- 受け入れ基準・禁止事項・前提・未確定事項・リスクに任意の `codeFindingIds` を、`traceability` に任意の `codeFindingIds`（和集合。なければキーを出さない）を足した。`factIds` とは混ぜない。存在しない ID は SpecLint の新しいルール `CODE_FINDING_UNKNOWN`（error。`specLint` / `validateSpec` の `codeFindings` オプションか、なければ `traceability.codeFindingIds` と照合）で、PM の再生成・`edit` の検査（`invalid_human_decision`）・確定時の検査の対象になる
- PM はコードの事実がある run でだけ、今の動きを事実からだけ書き、変えない動きを AC にし、依頼の前提と食い違う点を未確定事項か確認待ちの推測の前提にする。Critic も同じ run でだけ、存在しない参照と `contextReason` の当てはまらない分岐を指摘する。`formatSpecMarkdown` は参照があれば「コードの事実 / Code findings」を出す
- `@kuroko/core/eval`: `checkSpec` / `scoreSpec` に `codeFindings` オプション（採点モデルにも `Redactor` を通して渡す）、Golden Dataset の行に任意の `codeFindings` を足した。dev に2件（`gd-012` / `gd-013`）を追加（holdout は変えていない）
- `kuroko spec --code-findings <file|->` でコードの事実の JSON を渡せる（不正なら exit 2。`resume` は保存した事実を使う）

渡さなければ今までと同じ動きで、PM / Critic / 採点のプロンプトはバイト単位で変わらない（`pm-v2` / `critic-v2` / `judge-v1` のまま）。足したのはすべて任意のフィールドなので `schemaVersion` は `'1'` のままで、アップグレード前の run も `resume()` できる（ポートは呼ばれない）。調べ方の手順は `docs/code-research.md`。
