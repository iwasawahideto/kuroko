# ADR-0003: schemaVersion は破壊的変更のときだけ上げる（任意フィールドの追加では上げない）

- 状態: 採用
- 日付: 2026-12-14
- 関連: [architecture.md §5](../architecture.md#5-型契約zod-擬似定義), [architecture.md §9.4](../architecture.md#94-ci-統合), [architecture.md §13 #5](../architecture.md#13-未決事項実装前に決める), Issue #18

## 文脈

公開契約（`Spec` / `RunSnapshot` / `EvalScore` など）と eval の baseline（`EvalBaseline`）は `schemaVersion: '1'` を持つ。§5 は「`schemaVersion` は破壊的変更のたびに上げる」としていたが、フィールドを足すときに上げるかどうかは未決だった（§13 #5「破壊的変更のみ major／フィールド追加も minor」）。

Issue #18（ケース単位の回帰ゲート）で、`EvalBaseline` に holdout のケースごとの結果 `cases` を足す必要が出た。`baseline.json` はリポジトリにコミットして PR でレビューするファイルで、CI は base ブランチの baseline と PR の baseline の両方を読む（`--base-baseline`）。版の扱いを決めないと、次のどちらかが起きる。

- `'2'` に上げると、`cases` のない既存の baseline（`'1'`）を読むための分岐か移行が要る。読めなければ、base ブランチの baseline を読む CI がライブラリの更新と同時に壊れる
- 版を上げずに足すと、`cases` を持つ baseline と持たない baseline を版の数字では区別できない（フィールドの有無で区別することになる）

Zod の `z.object` は未知のキーを捨てる（strict にしていない）ので、古いライブラリが新しいフィールドを含む JSON を読んでも検証には落ちない。一方、`z.enum` / `z.literal` は未知の値を拒むので、列挙値を足したデータは古いライブラリでは読めない。

## 決定

**`schemaVersion` は破壊的変更のときだけ上げる。任意（optional）のフィールドの追加では上げない。**

- 上げる: フィールドの削除・改名、型や値の範囲の変更、列挙値の追加・削除（`z.enum` は未知の値を拒むため、追加でも古いライブラリが新しいデータを読めなくなる）、任意のフィールドを必須にする、同じフィールドの意味を変える
- 上げない: 任意のフィールドの追加。読み手は、そのフィールドがないデータ（古いデータ）を正しく扱う責任を持つ（ない理由を利用者に示す）

最初の適用例として、`EvalBaseline.cases`（`{ id, split: 'holdout', status, passed, weightedScore? }[]`）を任意フィールドとして足し、`schemaVersion` は `'1'` のままにする。`cases` がない baseline では、ケース単位の比較を理由つきの `skipped`（「baseline に cases がない（古い baseline。createEvalBaseline で作り直す）」。リポジトリの `npm run eval` は `--update-baseline` で作り直すよう注記する）にし、平均の比較は今までどおり続ける。

## 結果

良い面:

- 既存の `baseline.json` と、base ブランチの baseline を読む CI が、ライブラリの更新と同時に壊れない
- 任意フィールドの追加なら、古いライブラリも新しいデータを読める（未知のキーを捨てるため）。列挙値の追加はこれが成り立たないので版を上げる
- 版の数字が「読めなくなる変更」だけを表すので、利用者が移行の要否を判断しやすい

悪い面:

- 版の数字からは、どのフィールドがあるか分からない。読み手は任意フィールドの有無で分岐する必要がある（`cases` の有無で `skipped` にするなど）
- 任意フィールドが増えると分岐が増える。必須にしたくなったら版を上げる
- 任意フィールドが既存フィールドの意味を変えることがある。`repeats`（Issue #19）が 2 以上の baseline では `holdout.average` / `cases[].passed` / `cases[].weightedScore` が k 回の平均・全回 pass の意味になるが、古い `@wasao/kuroko` は `repeats` を捨てて k = 1 の結果と比べてしまう（ライブラリの版を混ぜたときに限る）

## 検討した代替案

| 案 | 採用しなかった理由 |
|---|---|
| フィールドの追加でも上げる（`EvalBaseline` を `'2'` に） | 既存の baseline を読むための版ごとの分岐か移行が要る。足したのが任意フィールドなら、版を上げても読み手の分岐（ないときの扱い）は同じく必要で、得るものが少ない |
| 版を2段にする（`'1.1'` のように minor を持つ） | 全契約の `z.literal('1')` を範囲の判定に変える必要がある。任意フィールドの有無で十分に区別できるので、今の規模では過剰 |
| `cases` を別ファイル（`baseline-cases.json`）に置く | baseline の変更が2ファイルに分かれ、PR のレビューと `--base-baseline` の比較が複雑になる |
