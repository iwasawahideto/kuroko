# ai-sdk-human

人間の判断を `onHumanGate` で受けるサンプルです。ゲート（質問・根拠の引用・選択肢と帰結・推奨）を端末に出し、番号で選びます。`@kuroko/cli` の対話に近い形を、コアの公開 API だけで組んでいます。

- `risk` ゲート（課金・認証・個人情報・不可逆操作）も含め、**すべて人間が選びます**。自動で決める処理はありません
- 番号: その選択肢を選ぶ（`choose`）/ `o`: 自由記述で答える（`answer`）/ `s` か入力の終わり: 保留（`undefined` を返し、run は `awaiting_human` のまま。exit 3）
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
npm install                                   # npm 公開後
npm install /path/to/kuroko-core-<version>.tgz  # tarball から（公開前）
```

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

`--mock`（または `ANTHROPIC_API_KEY` がないとき）は AI SDK のモックモデル（`ai/test` の `MockLanguageModelV2`）が `mock-model.ts` の応答を返します。`2`（差し戻し）を選ぶと、作り直した草案でもう一度 `risk` ゲートが開きます。

## 保留した run を続けるには

このサンプルは `inMemoryStore()` を使うので、プロセスが終わると run は消えます。保留した run を後から（別のプロセスで）続けるには、永続化する `RunStore` を渡し、決まった時点で `agent.resume({ runId, gateId, decision })` を呼びます。ファイルに保存して再開する実装は `@kuroko/cli` の `kuroko resume` にあります。
