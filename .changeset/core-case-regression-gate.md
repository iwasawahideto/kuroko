---
'@wasao/kuroko': minor
---

ケース単位の回帰ゲートを追加した。`EvalBaseline` に holdout のケースごとの結果 `cases`（任意。`schemaVersion` は `'1'` のまま）を足し、`createEvalBaseline` が埋める。新しい `checkCaseRegression(result, baseline, mode?)` は baseline の `cases` と今回の holdout を ID で突き合わせ、`fail`（既定。pass → fail の転落で fail）/ `strict`（さらに削除と 1 ケース 0.10 以上の低下でも fail）/ `off` で判定する。`evaluateGate` は `caseRegression` オプションを受け取り、結果の `caseRegression` と、転落したケースの ID を含む失敗理由を返す。`EvalGateResult` に必須の `caseRegression` を足した（`EvalGateResult` を自分で組み立てている場合は型の変更が必要）。`formatEvalReport` の「前回との差分」にケース単位の表と転落したケースの理由を出す。`cases` のない既存の baseline は読めたまま、ケース単位の比較だけを理由つきの `skipped` にする。リポジトリの `npm run eval` に `--case-regression <fail|strict|off>` を足した。
