# ai-sdk-human

人間の判断を、外部の画面（Slack・Web など）から渡すときの形のサンプルです。`onHumanGate: deferHumanGates()` でゲートを保留して `start()` から戻し、ゲート（質問・根拠の引用・選択肢と帰結・推奨）を端末に出して、選んだ決定を `agent.resume()` で渡します。画面を端末に置き換えただけで、Slack のボタンや Web のフォームでも同じ流れになります。

- `risk` ゲート（課金・認証・個人情報・不可逆操作）も含め、**すべて人間が選びます**。自動で決める処理はありません
- 番号: その選択肢を選ぶ（`choose`）。選択肢の `input` が `'required'` / `'optional'` なら続けて直し方を聞き、`comment` に入れる（選択肢の ID で分けない）/ `o`: 自由記述で答える（`answer`）/ `s` か入力の終わり: 保留（`resume()` を呼ばず、run は `awaiting_human` のまま。exit 3）
- 根拠は `gateEvidence(gate, run)` で、`getRun()` の run から引用に引き直して出します
- 原文（`feedback`）はアプリが持ち、`resume()` のたびに渡します（kuroko は原文を保存しないため。理由と渡さないときに起きることは `@wasao/kuroko` の README の「外部の画面から決める」）
- 決定には `decidedBy`（環境変数 `USER`）を付けるので、`getRun()` の `decisions` と `gate_decided` イベントに「誰が・いつ・どれを」が残ります

同梱の `feedback.txt` はパスワードの再設定の話なので、`risk` ゲートが開きます。

```
? 課金・認証・個人情報・不可逆操作に関わる変更の確認 [risk]
  課金・認証・個人情報・不可逆操作に関わる語（ログイン、パスワード）を含む。確定するか差し戻すかを決めてください

  この草案で Spec を確定しますか？
    - F1: ログイン画面でパスワードを再設定するとエラーになります。
  1) この草案で確定する — 現在の草案のまま Spec を確定する (recommended)
  2) 差し戻して作り直す — 指示をもとに PM が草案を作り直し、もう一度レビューする
  o) answer in your own words
  s) decide later (the run stays awaiting_human)
> 1
✔ decided: この草案で確定する
```

## 入れる

```bash
npm install   # npm 公開後
```

npm 公開前は tarball で入れます（[入れ方](../../docs/release.md#6-tarball-での入れ方npm-を使わない場合)）。

## 実モデルで動かす

```bash
export ANTHROPIC_API_KEY=sk-...
npm start
npm start -- path/to/feedback.txt
```

モデルの既定は `claude-haiku-5-5` です（`KUROKO_EXAMPLE_MODEL` で変更）。

## モデルを呼ばずに動かす

```bash
npm run start:mock          # 対話する
echo 1 | npm run start:mock # 1（確定）を標準入力から渡す
```

`--mock`（または `ANTHROPIC_API_KEY` がないとき）は AI SDK のモックモデル（`ai/test` の `MockLanguageModelV4`）が `mock-model.ts` の応答を返します。`2`（差し戻し）を選ぶと直し方を聞かれ（空のまま Enter で省ける）、作り直した草案でもう一度 `risk` ゲートが開きます。

## 保留した run を続けるには

このサンプルは `inMemoryStore()` を使い、原文もプロセスの中に持つので、プロセスが終わると run は消えます。保留した run を後から（別のプロセスで）続けるには、永続化する `RunStore`（`@wasao/kuroko/adapters/file` の `createFileRunStore()` など）を渡し、原文を run ID と結びつけて自分で保存しておき、決まった時点で `agent.resume({ runId, gateId, decision, feedback })` を呼びます。ファイルに保存して再開する実装は `@wasao/kuroko-cli` の `kuroko resume` にあります。
