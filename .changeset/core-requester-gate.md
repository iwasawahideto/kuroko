---
'@wasao/kuroko': minor
'@wasao/kuroko-cli': minor
---

仕様の分かれ目を推す案（仮）で埋め、起票者（ビジネス側）に推す案つきで1往復で確かめるゲートを足した（ADR-0007）。

- 前提（`Assumption`）に任意の `proposal`（起票者への問い・推す案の作る重さ・ほかの案 1〜3件）を足した。推す案は前提の `statement` で、`inferred`・`needsConfirmation: true` の間が「仮」。スキーマ `AssumptionProposal` / `ProposalAlternative` を公開する。問い・作る重さ・ほかの案も PM の事後検証（`TEXT_TOO_LONG` / `NUMBER_UNSOURCED`）と SpecLint（`TERM_UNDEFINED` / `CODE_FINDING_UNKNOWN`）の対象になる
- コードの事実がある run で、推す案の前提が1〜3件あり、ほかに確認の要る推測の前提・未解決の指摘・低い確からしさがなければ、草案と Critic の後に「起票者への確認」のゲートを開く（リスク語があれば `risk`、なければ `decision`）。選択肢は「推す案のまま OK」（`approve`。推奨）と「行の番号で直す」（`revise_rows`）で、質問に行の番号の意味（見え方の並び順）を添える。このゲートは `autoApprove`・回答期限の自動決定では選ばない。推す案があるのに条件を満たさず普通のゲートになったときは `approve` を推奨にしない。`isRequesterGate(gate)` と `REVISE_ROWS_OPTION_ID` を公開する
- 起票者に送る文面を作る `formatRequesterConfirmation(spec, options?)` を足した。場面ごとの見え方の表（行の番号つき）、決めてほしいこと（推す案とほかの案、作る重さ）、「推す案でよければ OK とだけ返してください。違う場面があれば行の番号で教えてください。」の結びで、ID やコードの言葉は出さない
- OK（`approve`）は1回の `resume()` で確定する。このゲートへの `edit` は、ゲートで聞いた推す案を起票者の決定にしたうえで、直した項目とそれを指す完了条件・見え方だけを Critic に確かめさせる（ID のない項目を直していれば草案全体。直していなければ Critic を呼ばない。SpecLint は草案全体を検査する）。`spec_revised` に `confirmedAssumptionIds`、Critic の `stage_started` に `focusIds`、`critique_recorded` に `outsideFocus`、Critic を飛ばしたときは `stage_completed`（`outcome: 'skipped'`）を残す
- PM と Critic のプロンプトの版を `pm-v4` / `critic-v4` に上げた（事実のない run のプロンプトはバイト単位で同じ）
- eval: Golden Dataset の `gd-012` の `idealSpec` で、blocking だった質問を推す案（仮）の前提に置き換えた
- CLI: 起票者への確認のゲートでは、起票者に送る文面を区切り線で囲んでそのまま貼れる形で表示し（下に行の番号と見え方の ID の対応）、`--yes-recommended` でも自動では選ばない。「行の番号で直す」を選ぶと直し方を聞いて `comment` に入れる。止まったときは文面と `edit` での送り方も表示する

足したのは任意のフィールドだけなので `schemaVersion` は `'1'` のまま。コードの事実のない run と、アップグレード前に止まった run の再開は今までどおり動く。
