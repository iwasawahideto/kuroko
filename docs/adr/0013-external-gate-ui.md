# ADR-0013: 外部の画面からゲートを扱えるよう、選択肢に自由入力の要否を持たせ、根拠の引き直しと保留のハンドラを公開し、原文は利用側が持つ

- 状態: 採用（#67 で実装）
- 日付: 2026-12-15
- 関連: [architecture.md §4.6](../architecture.md#46-中断と再開resume--expire5), [architecture.md §5.4](../architecture.md#54-人間ゲート), [architecture.md §6.1](../architecture.md#61-ファサード), [architecture.md §6.2](../architecture.md#62-ポート定義), [architecture.md §10.1](../architecture.md#101-何がどこへ送られるか), [ADR-0003](0003-schema-version-compatibility.md), [ADR-0007](0007-requester-gate.md), [ADR-0010](0010-revise-rows-confirm.md), Issue [#67](https://github.com/iwasawahideto/kuroko/issues/67)

## 文脈

人のゲートを外部の画面（Slack のボタンとモーダルなど）から扱う bot を作ったところ、次の4点が使いにくかった。

1. どの選択肢で自由入力（`choose` の `comment`）が要るかが、ゲートから分からない。公開されている ID は `REVISE_ROWS_OPTION_ID` だけで、`'revise'` は利用側が直書きして分岐していた
2. ゲートの `evidence` は ID だけを持つ。引用を出すには `getRun()` の `triage.facts` を引き直す処理を、CLI・examples・bot でそれぞれ書いていた。見立てのゲート（ADR-0009）の `evidence` はチケットとコードの事実の ID で、どこも ID のまま出していた
3. `needs_input` への `answer` には原文（`resume()` の `feedback`）が要るが、kuroko は原文を保存しない（§10.1）。推奨する持ち方がどこにも書かれていない
4. 決定を後から `resume()` で渡す使い方では `onHumanGate: async () => undefined` を書く必要があり、指定しないと `failed`（`no_human_gate_handler`）になる。意図が読み取れない

## 決定

### 1. 選択肢に自由入力の要否 `input` を持たせる

```ts
const HumanGateOption = z.object({
  id: z.string(),
  label: z.string(),
  consequences: z.string(),
  recommended: z.boolean(),
  input: z.enum(['required', 'optional']).optional(),
})
```

| 選択肢 | `input` |
|---|---|
| `revise`（差し戻して作り直す） | `'optional'` |
| `revise_rows`（起票者への確認の「行の番号で直す」） | `'required'` |
| `approve`・`resolve`・`proceed`・方針の分岐の選択肢 | なし（入力欄は要らない） |

- `input: 'required'` の選択肢を、`comment` なし（空白だけを含む）で `choose` すると `invalid_human_decision` にし、何も記録しない。`onHumanGate` の戻り値でも `resume()` でも同じ。`revise_rows` を `comment` なしで選ぶと PM に直し方が届かず、同じゲートがもう一度開くだけなので、受け付けずに送り直してもらう
- `input: 'required'` の選択肢は推奨にしない（`checkGateQuality()` で検査する）。推奨を自動で選ぶ経路（`autoApprove()`・期限切れの自動決定）が `comment` なしで選んで断られないようにするため
- 利用側は選択肢の ID ではなく `input` で入力欄を出し分ける。CLI もこれで分け、差し戻しでも内容を聞く（空のまま Enter や入力の終わりで省ける）
- 選択肢の ID の定数（`APPROVE_OPTION_ID` など）は公開しない。既に公開している `REVISE_ROWS_OPTION_ID` と `isRequesterGate()` はそのまま残す

### 2. 根拠を表示用に引き直す `gateEvidence(gate, run)` を公開する

```ts
type GateEvidence =
  | { kind: 'fact'; id: string; quotes: string[] }
  | { kind: 'code_finding'; id: string; condition: string; location: string }
  | { kind: 'ticket'; id: string; title: string }
  | { kind: 'not_found'; id: string }

function gateEvidence(
  gate: Pick<HumanGate, 'evidence'>,
  run: Pick<RunSnapshot, 'triage' | 'codeFindings' | 'tickets'>,
): GateEvidence[]
```

- `evidence` の順に、顧客の事実は原文の引用、コードの事実は条件と場所、関連チケットはタイトルに引き直す。run にない ID は `not_found`
- 形は、CLI・examples・bot が実際に出しているもの（ID と引用）に合わせた。文字列に整形せず種類ごとの値を返すので、画面ごとに出し方（引用符・リンクなど）を決められる
- `formatRequesterConfirmation()` は含めない。起票者への確認の文面は `isRequesterGate(gate)` と `run.specDraft` の1回の呼び出しで作れ、言語の指定も持つため
- 型は TypeScript の型だけで、Zod の契約にはしない（保存も検証もしない、表示用の値のため）

### 3. 原文は保存せず、利用側が持って `resume()` のたびに `feedback` で渡す

- §10.1 の方針（原文は保存しない。`inputHash` だけを残す）は変えない
- 推奨する持ち方: `start()` に渡した原文を、利用側が run ID と結びつけて保存し、`resume()` のたびに `feedback` で渡す。`needs_input` のゲートかどうかで分けなくてよい（`feedback` は `inputHash` と照合され、一致すればどのゲートでも受け付ける）
- 渡さなかったとき:
  - `needs_input` のゲートへの `answer`: `invalid_input` で、何も記録しない。ゲートは開いたままなので、原文を添えて送り直せる
  - それ以外のゲート: 進むが、PM の事後検証と確定時の数値の出どころの照合（§4.6）が、原文ではなく Triage の事実の引用に対して行われる。原文にあっても引用に入っていない数値は出どころなし（`NUMBER_UNSOURCED` / `METRIC_UNSOURCED`）になり、PM の作り直しや warning が増えうる
- 原文をいつまで持つか・いつ消すかは利用側の方針で決める（kuroko の保存先に原文が残らないので、削除の求めに kuroko 側で応える必要がない）

### 4. すべてのゲートを保留する `deferHumanGates()` を公開する

```ts
createReqPmAgent({ model, store, onHumanGate: deferHumanGates() })
```

- 動きは `onHumanGate: async () => undefined` と同じ。`start()` / `resume()` はゲートで `awaiting_human` を返す
- `onHumanGate` を指定しない場合との違い: 指定しないと、blocking なゲートは `failed`（`no_human_gate_handler`）、数値の目標値がないだけの non-blocking なゲートは開かずに確定、見立てのゲート（ADR-0009）は聞かずに仕様を作って進む。ハンドラを渡していれば（`deferHumanGates()` に限らず）どれも開く
- テスト用の `autoApprove()`（`@wasao/kuroko/testing`）と同じく、ハンドラを返す関数にした。テスト用ではないのでルートから公開する

## 後方互換

- [ADR-0003](0003-schema-version-compatibility.md) に従い、`schemaVersion` は `'1'` のまま。足したのは任意のフィールド `HumanGateOption.input` だけで、列挙値は変えていない
- アップグレード前に開いたゲート（保存された run の `gate` と `gate_opened`）には `input` がない。入力欄は出ず、コアも `comment` の有無を確かめない（今までどおり受け付ける）。古いライブラリは新しいゲートの `input` を捨てて読む
- 振る舞いの変更は1つ: `revise_rows` を `comment` なしで選ぶと、今までは受け付けて PM が作り直していたが、`invalid_human_decision` になる
- プロンプトは変わらない（`pm-v7`・`critic-v6`・`judge-v1` のまま）。`input` はモデルに送らない（PM に渡すのは選んだ選択肢の `label` と `comment` だけ）

## 結果

良い面:

- 外部の画面は、選択肢の ID の直書きも、triage の引き直しも要らない。ゲートが増えても、`input` を見て入力欄を出せば壊れない
- `required` の印とコアの検査が一致するので、CLI の `kuroko resume --decision` や HTTP の API から送った決定も、同じ基準で断られる
- 原文の扱いの方針（保存しない）が変わらず、推奨の持ち方と、渡さなかったときに起きることが文書になった

悪い面・既知の限界:

- 原文を持つ仕組み（保存・削除）は利用側が作る
- `input` は要否だけで、何を書くか（直し方・目標値など）は選択肢の `label` と `consequences` から読み取る。入力欄の見出しは利用側が決める
- `gateEvidence()` は run を読むので、表示のたびに `getRun()` が要る

## 検討した代替案

| 案 | 採用しなかった理由 |
|---|---|
| 選択肢の ID の定数（`REVISE_OPTION_ID` など）を公開する | 利用側が ID ごとに分岐することになり、入力の要る選択肢が増えるたびに利用側の直しが要る。定数は「どの ID で入力が要るか」を表さない |
| `input` を印だけにして、コアでは `comment` の有無を確かめない | 画面ごとに確かめ方が分かれ、`resume()` を直接呼ぶ経路（CLI の `--decision`・HTTP）では空の直し方が通る。印と実際の受け付けが食い違う |
| 根拠の引用をゲート（`HumanGate`）に埋める | 契約にフィールドが増え、`gate_opened` のイベントに引用が二重に残る。見立てのゲートの根拠（チケット・コードの事実）は事実の引用の形に収まらない |
| 根拠を文字列（Markdown など）に整形して返す | 引用符・リンク・字下げは画面ごとに違う。CLI・examples・bot で同じ文字列を使えない |
| 原文を保存するかを利用者が選べるようにする（`ReqPmConfig` の設定など） | 「原文は保存しない」（§10.1）を設定しだいにする大きな変更で、保存先（`RunStore`・CLI のファイル）に Redactor を通す前の原文が残りうる。削除の求め・保持期間の責務が kuroko に来る。利用側が持てば足りるので、今回は採らない |
| 原文の代わりに Triage の引用で再 Intake する | 引用は原文の一部で、Intake が拾わなかった事実を回答と合わせて読み直せない（§4.6 で `needs_input` だけ再 Intake にした理由が崩れる） |
| `onHumanGate: 'defer'` のような設定の値にする | `onHumanGate` の型が関数と文字列の合併になり、設定の検証とコアの中に分岐が増える。ハンドラを返す関数なら、`onHumanGate` は関数の1種類のままで、`autoApprove()` と同じ並びで使える |
| `onHumanGate` を指定しないときの既定を保留に変える | 「指定しなければ `failed`」（§6.2）は、人の判断を誰も受けない設定の誤りを早く見つけるための既定。変えると黙って止まる run ができる |
