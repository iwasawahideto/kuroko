# cli

`@kuroko/cli` を入れて、`kuroko spec` でフィードバック（`feedback.md`）から Spec を作るサンプルです。

## 入れる

```bash
npm install   # npm 公開後

# tarball から（公開前）。cli は core に依存するので、2つとも入れる
npm install /path/to/kuroko-core-<version>.tgz /path/to/kuroko-cli-<version>.tgz
```

`ai`（5 系）と `@ai-sdk/anthropic` も入ります（実モデルを使うときに必要。`fake:` だけなら不要）。

## モデルを呼ばずに試す

```bash
npm run spec:mock   # kuroko spec --in feedback.md --out out/ --model fake:mock-responses.json --non-interactive
npm run validate    # kuroko validate --spec out/spec.json
```

`fake:<file>` は、応答を並べた JSON（`mock-responses.json`。Intake・PM・Spec Critic・採点の順）を順に返すモデルです。`out/spec.json`（Spec の JSON。`provenance` 付き）と `out/spec.md`（Markdown）を書き出し、最後の行に要約（AC の件数・スコアなど）を出します。

## 実モデルで動かす

```bash
export ANTHROPIC_API_KEY=sk-...
npx kuroko spec --in feedback.md --out out/ --model anthropic:claude-haiku-5-5
# --model を毎回書かないなら
export KUROKO_MODEL=anthropic:claude-haiku-5-5
npm run spec
```

標準入力が端末なら、人間ゲートを対話で確認します（番号で選ぶ / `o` で自由記述 / `s` で保留）。

```bash
# 非対話: 人間の判断が要るゲートで止まり、exit 3 と再開のコマンド（kuroko resume ...）を出す
npx kuroko spec --in feedback.md --out out/ --non-interactive

# 推奨で進める（risk ゲート・推奨のないゲート・確認が要る推測の前提の承認は人間に聞く）
npx kuroko spec --in feedback.md --out out/ --yes-recommended
```

| 終了コード | 意味 |
|---|---|
| 0 | 完了（Spec を書き出した） |
| 2 | 引数・入力の誤り（モデル未指定、`ai` / `@ai-sdk/<provider>` が入っていない など） |
| 3 | 人間の判断待ち（`kuroko resume` で再開） |
| 4 | 検証エラー（`validate`） |
| 5 | 実行失敗（モデル不能・出力不正・ゲート予算超過 など） |

コマンドとフラグの一覧は `npx kuroko --help` か、`@kuroko/cli` の README を見てください。
