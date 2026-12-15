---
'@wasao/kuroko': minor
'@wasao/kuroko-cli': minor
---

外部の画面（Slack・Web など）から人のゲートを扱いやすくした（ADR-0013）。

- ゲートの選択肢に任意の `input`（`'required'` / `'optional'`）を足した。選ぶときに `comment` が要るかを表し、「差し戻して作り直す」（`revise`）は `optional`、起票者への確認の「行の番号で直す」（`revise_rows`）は `required`。利用側は選択肢の ID ではなく `input` で入力欄を出し分けられる
- **振る舞いの変更**: `input: 'required'` の選択肢を `comment` なし（空白だけを含む）で選ぶと `invalid_human_decision` にし、何も記録しない（`onHumanGate` の戻り値でも `resume()` でも）。今までは `revise_rows` を `comment` なしでも受け付けていた。アップグレード前に開いたゲートには `input` がないので、今までどおり受け付ける
- ゲートの根拠（`evidence` の ID）を、run の顧客の事実の引用・コードの事実の条件と場所・関連チケットのタイトルに引き直す `gateEvidence(gate, run)` と型 `GateEvidence` を公開した
- すべてのゲートを保留する `deferHumanGates()` を公開した。決定を後から `resume()` で渡す使い方で、`onHumanGate: async () => undefined` の代わりに使う
- 原文は今までどおり保存しない。利用側が run ID と結びつけて持ち、`resume()` のたびに `feedback` で渡す持ち方と、渡さないときに起きることを README に書いた
- CLI: 自由入力を選択肢の `input` で聞くようにした。「差し戻して作り直す」を選ぶと直し方を聞く（空のまま Enter で省ける）。根拠は `gateEvidence()` で出し、コードの事実と関連チケットは ID だけでなく条件と場所・タイトルも出す。止まったときの選択肢の一覧で、`comment` が必要なものに「（comment が必要）」を付ける

足したのは任意のフィールドだけなので `schemaVersion` は `'1'` のまま。プロンプトの版（`pm-v7`・`critic-v6`）も変わらない。
