---
'@wasao/kuroko': minor
'@wasao/kuroko-cli': minor
---

既存コードを調べた事実（コードの事実。`CodeFinding`）を受け取り、Spec の根拠にできるようにした（ADR-0005）。コードの事実は1件が1つの分岐で、条件・値ごとの今の結果・場所（`path:line` など）・値の出どころ・同じ条件を使うほかの箇所（`alsoUsedAt`）・経緯（`history.intent` は引用元つき、見つからなければ `null` = 意図不明）を持つ。ID は `K1`, `K2`, ...。依頼と関係しないと判断した分岐は `relevance: 'context'` と理由（`contextReason`。必須）を付けて渡す。

- `agent.start({ feedback, codeFindings? })`（入力の型 `StartInput` を公開）で渡す。検証して `Redactor` を通してから `RunSnapshot.codeFindings` に保存する。不正なら run を作らずに `invalid_input`。コアが調べる側を呼ぶポートは後続の Issue で足す
- 受け入れ基準・禁止事項・前提・未確定事項・リスクに任意の `codeFindingIds` を、`traceability` に任意の `codeFindingIds`（和集合。なければキーを出さない）を足した。`factIds` とは混ぜない。存在しない ID は SpecLint の新しいルール `CODE_FINDING_UNKNOWN`（error。`specLint` / `validateSpec` の `codeFindings` オプションか、なければ `traceability.codeFindingIds` と照合）で、PM の再生成・`edit` の検査（`invalid_human_decision`）・確定時の検査の対象になる
- PM はコードの事実がある run でだけ、今の動きを事実からだけ書き、変えない動きを AC にし、依頼の前提と食い違う点を未確定事項か確認待ちの推測の前提にする。Critic も同じ run でだけ、事実にない今の動きの記述と `contextReason` の当てはまらない分岐を指摘する。`formatSpecMarkdown` は参照があれば「コードの事実 / Code findings」を出す
- 採点: `agent.score(spec, input?, { codeFindings? })` と `scoreSpec` / `checkSpec` の `codeFindings` で、照合（`CODE_FINDING_UNKNOWN`、`METRIC_UNSOURCED` の数値の出どころ）と採点に使う（採点モデルには `Redactor` を通して渡す）。Golden Dataset の行に任意の `codeFindings` を足し、dev に2件（`gd-012` / `gd-013`）、holdout に1件（`gd-107`。`context` の付け間違い）を追加した
- CLI: `kuroko spec` / `kuroko score` に `--code-findings <file|->`。`spec` / `resume` の確定後の採点には run に保存した事実を渡す

渡さなければ今までと同じ動きで、PM / Critic / 採点のプロンプトはバイト単位で変わらない（`pm-v2` / `critic-v2` / `judge-v1` のまま）。構造化出力のスキーマには、事実がない run でも任意の `codeFindingIds` が載る。足したのはすべて任意のフィールドなので `schemaVersion` は `'1'` のままで、アップグレード前の run も `resume()` できる。調べ方の手順は `docs/code-research.md`。
