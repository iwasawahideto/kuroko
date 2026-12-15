---
'@wasao/kuroko': minor
'@wasao/kuroko-cli': minor
---

判定表（今 → 変更後）と場面ごとの見え方を Spec に足し、判定表がコードの事実の組み合わせを網羅しているかを SpecLint で検査するようにした（ADR-0006）。

- Spec に任意の `decisionTable`（判定表。行の ID は `DT-1`, ...。条件はコードの事実の ID と値の組、今の結果、`changed` と変更後の結果。前提で効かなくなる組み合わせと起きない組み合わせは `covers`・`precondition`（前提条件の事実の ID）・`foldedReason` で1行に畳める）と `scenarios`（場面ごとの見え方。ID は `SC-1`, ...。誰が・どの場面で・今・変更後を起票者の言葉で書き、元の行を `decisionRowIds` で指す）を、受け入れ基準に任意の `decisionRowIds` を足した。AC と見え方が判定表にない行を指していればスキーマで落とす。スキーマ `DecisionRow` / `DecisionRowBase` / `DecisionCondition` / `Scenario` を公開する
- SpecLint に判定表のルールを足した（error: `DECISION_COMBINATION_MISSING` / `DECISION_CONDITION_UNKNOWN` / `FOLDED_WITHOUT_PRECONDITION` / `DECISION_ROWS_OVERLAP` / `DECISION_AFTER_EMPTY` / `DECISION_AC_UNCOVERED` / `SCENARIO_UNCOVERED` / `SCENARIO_MISMATCH`、warning: `DECISION_TABLE_MISSING`）。網羅は `specLint` / `validateSpec` の `codeFindings` に `values` を持つ事実を渡したときに検査する（`codeFindings` の型は `{ id; values?; relevance? }[]` に広げた）。組み合わせは直積を作らずに探し、抜けの報告数と手数に上限がある。判定表の参照するコードの事実も `CODE_FINDING_UNKNOWN` と `traceability.codeFindingIds` の対象になる
- PM はコードの事実がある run でだけ判定表と見え方を書き（判定表がなければ1回作り直す）、Critic は判定表と見え方の食い違い・畳み込みの根拠・見え方のコードの言葉を見る。プロンプトの版を `pm-v3` / `critic-v3` に上げた（事実のない run のプロンプトはバイト単位で同じ）
- `formatSpecMarkdown` は見え方の表を題の直後に、判定表を付録として最後に出す。`formatSpecJson` は `goals` の直後に出す
- eval: `mustNotClaim` の対象に判定表と見え方の変更後を足した。Golden Dataset の `gd-012` / `gd-107` の `idealSpec` に判定表と見え方を足した
- CLI: `kuroko spec` / `resume` の Markdown 出力が、見え方の表から始まるようになる（表のない Spec は今までと同じ）

足したのはすべて任意のフィールドなので `schemaVersion` は `'1'` のまま。判定表のない Spec・`idealSpec`・保存済みの run はそのまま読め、コードの事実のない Spec には新しいルールが出ない。コードの事実がある run でも、判定表のない草案は warning（`DECISION_TABLE_MISSING`）だけで確定できる。
