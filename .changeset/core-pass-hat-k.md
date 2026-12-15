---
'@wasao/kuroko': minor
---

pass^k（同じケースを k 回実行した連続安定性）を計測できるようにした。`runDataset` の新しいオプション `repeats`（既定 1）を 2 以上にすると、LLM 採点のときだけ各レコードを生成から k 回ずつ独立に実行する（生成と採点が k 回になるため、コストと所要時間は約 k 倍）。決定論チェックのみでは 1 回だけ実行し、`DatasetResult.notes` に注記する。`RecordResult` に `runs`（各回の結果と判定理由）/ `passRate` / `passAll` / `scoreStats`、`SplitSummary` に `passAtK` / `passHatK`、`DatasetSummary` に `repeats` を足した（k ≥ 2 のときだけ出し、k = 1 の結果とレポートは今と同一）。k ≥ 2 では `weightedScore` は k 回の平均、`passed` は k 回すべて pass。`evaluateGate` は k ≥ 2 のとき holdout の `pass^k` に `passThreshold` を当て、holdout の不安定なケース（k 回のうち一部だけ pass）を既定で fail にする（新しいオプション `flaky: 'fail' | 'report'`、結果の `flaky`）。`EvalBaseline` に `repeats`、`cases` に `passRate` を任意フィールドとして足し（`schemaVersion` は `'1'` のまま）、baseline と repeats が違えば平均・ケース単位の比較を理由つきの `skipped` にする。`formatEvalReport` に repeats・`pass@k` / `pass^k`・`passRate`・最小〜最大・不安定なケースの節・何回目の失敗かを出す。リポジトリの `npm run eval` に `--repeats <n>` と `--flaky <fail|report>` を足した。
