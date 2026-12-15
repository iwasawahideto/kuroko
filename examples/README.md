# examples

`@wasao/kuroko` と `@wasao/kuroko-cli` を、**パッケージを入れるだけで**動かすサンプルです。どのサンプルもこのリポジトリのソースを参照しません（`file:..` などのローカル依存はなく、`package.json` は npm の範囲指定だけ）。リポジトリの外にコピーして、そのまま使えます。

| サンプル | 内容 | モデル |
|---|---|---|
| [ai-sdk-auto](ai-sdk-auto/) | Vercel AI SDK のアダプタで Spec を作る最小構成。ゲートでは推奨の選択肢を自動で選ぶ（`risk` ゲートなど人間の判断が要るものは選ばずに止まる） | Anthropic（キーがなければモック） |
| [ai-sdk-human](ai-sdk-human/) | 人間の判断を外部の画面から渡す形。`deferHumanGates()` でゲートを保留し、ゲートを端末に出して番号で選び、`resume()` で渡す | Anthropic（キーがなければモック） |
| [cli](cli/) | `@wasao/kuroko-cli` を入れて `kuroko spec` を実行する | Anthropic（`fake:` でモデルを呼ばずに試せる） |

## 動かし方

対応 Node.js: 26 以上（`ai-sdk-*` は `.ts` を Node.js の型の除去でそのまま実行します）。

### npm から入れる場合

npm に公開された後は、サンプルのディレクトリをコピーして `npm install` するだけです。

```bash
cd ai-sdk-auto
npm install
npm run start:mock                  # モデルを呼ばずに一連を確認
ANTHROPIC_API_KEY=sk-... npm start  # 実モデル
```

### tarball から入れる場合（npm 公開前・公開しない配布）

1. サンプルのディレクトリをリポジトリの外へコピーする（例: `cp -R examples/ai-sdk-auto ~/kuroko-ai-sdk-auto`）
2. コピー先で core の tarball を入れる（`cli` は core と cli の両方）。tarball の用意と入れ方は [docs/release.md §6](../docs/release.md#6-tarball-での入れ方npm-を使わない場合)
3. `npm run start:mock` などで動かす

## CI での確認（examples-smoke）

`scripts/examples-smoke.mjs` が、core / cli の tarball を一時ディレクトリにコピーした各サンプルへ入れ、モックのモデルで実行します（API キーは使いません）。

- `package.json` にローカル依存（`file:` / `link:` / `workspace:` / 相対パス / git）がないこと
- `ai-sdk-auto`: 型チェック（`tsc --noEmit`）と、Spec の Markdown が出て `completed` になること
- `ai-sdk-human`: 型チェック、`risk` ゲートが人間に提示され、`1`（確定）で `completed`、`s`（保留）と入力の終わりで exit 3 になること
- `cli`: `npm run spec:mock` で `out/spec.json` / `out/spec.md` が書かれ、`kuroko validate` が通ること

```bash
npm run build && npm run examples:smoke
```

CI では `ci` ジョブの tarball を使い、Node.js 26 で回します（`.github/workflows/ci.yml` の `examples-smoke`）。
