# ai-sdk-auto

`@kuroko/core` と Vercel AI SDK のアダプタ（`@kuroko/core/adapters/ai-sdk`）で、顧客の声（`feedback.txt`）から Spec を作る最小構成です。人間ゲートでは推奨の選択肢を自動で選びます。

- どのゲートを自動で選ぶかは `@kuroko/core/testing` の `autoApprove()` の条件に従います（このサンプルはログを出すために包むだけ）。選ばないゲートに当たると止まり（`awaiting_human`）、exit 3 で終わります。人間に聞く形は [ai-sdk-human](../ai-sdk-human/) を見てください
- 確定した Spec は Markdown（`formatSpecMarkdown`）で標準出力に、進捗は標準エラー出力に出します

## 入れる

```bash
npm install                                   # npm 公開後
npm install /path/to/kuroko-core-<version>.tgz  # tarball から（公開前）
```

`@kuroko/core` のほかに `ai`（5 系）・`zod`（4 系）・`@ai-sdk/anthropic` を使います（`package.json` に記載済み）。

## 実モデルで動かす

```bash
export ANTHROPIC_API_KEY=sk-...
npm start                          # feedback.txt を使う
npm start -- path/to/feedback.txt  # 別のフィードバック
KUROKO_EXAMPLE_MODEL=claude-opus-5-5 npm start
```

モデルの既定は `claude-haiku-5-5` です（`KUROKO_EXAMPLE_MODEL` で変更）。別のプロバイダを使うなら、`index.ts` の `anthropic(modelId)` を `openai('gpt-4.1')` などに替えて、そのプロバイダのパッケージを入れてください。コアはプロバイダに依存しません。

## モデルを呼ばずに動かす

```bash
npm run start:mock
```

`--mock`（または `ANTHROPIC_API_KEY` がないとき）は、AI SDK のモックモデル（`ai/test` の `MockLanguageModelV2`）が `mock-model.ts` の応答を順に返します。AI SDK のアダプタを含む一連（Intake → PM → Spec Critic → 数値目標がないことを確かめる non-blocking のゲート → 推奨の「目標値なしで確定」を自動で選ぶ → 確定）を、API キーなしで確かめられます。モックの応答は同梱の `feedback.txt` に合わせてあるので、別のフィードバックには使えません。

## 型チェック

```bash
npm run typecheck
```
