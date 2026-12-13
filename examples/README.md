# examples

`@kuroko/core` と `@kuroko/cli` を、**パッケージを入れるだけで**動かすサンプルです。どのサンプルもこのリポジトリのソースを参照しません（`file:..` などのローカル依存はなく、`package.json` は npm の範囲指定だけ）。リポジトリの外にコピーして、そのまま使えます。

| サンプル | 内容 | モデル |
|---|---|---|
| [ai-sdk-auto](ai-sdk-auto/) | Vercel AI SDK のアダプタで Spec を作る最小構成。ゲートでは推奨の選択肢を自動で選ぶ（`risk` ゲートなど人間の判断が要るものは選ばずに止まる） | Anthropic（キーがなければモック） |
| [ai-sdk-human](ai-sdk-human/) | 人間の判断を `onHumanGate` で受ける。ゲートを端末に出し、番号で選ぶ（CLI の対話に近い形） | Anthropic（キーがなければモック） |
| [cli](cli/) | `@kuroko/cli` を入れて `kuroko spec` を実行する | Anthropic（`fake:` でモデルを呼ばずに試せる） |

## 動かし方

対応 Node.js: `ai-sdk-*` は 22.18 以上（`.ts` を Node.js の型の除去でそのまま実行するため）、`cli` は 22 以上。

### npm から入れる場合

npm に公開された後は、サンプルのディレクトリをコピーして `npm install` するだけです。

```bash
cd ai-sdk-auto
npm install
npm run start:mock                  # モデルを呼ばずに一連を確認
ANTHROPIC_API_KEY=sk-... npm start  # 実モデル
```

### tarball から入れる場合（npm 公開前・公開しない配布）

core / cli の tarball（`kuroko-core-<version>.tgz` / `kuroko-cli-<version>.tgz`）は、GitHub Release の添付ファイルから取るか、リポジトリで `npm pack` して作ります。

```bash
# tarball を作る（リポジトリで。GitHub Release から取るなら不要）
npm ci && npm run build
npm pack --workspace=packages/core --workspace=packages/cli --pack-destination ~/kuroko-tarballs

# サンプルをリポジトリの外へコピーして、tarball を入れる
cp -R examples/ai-sdk-auto ~/kuroko-ai-sdk-auto
cd ~/kuroko-ai-sdk-auto
npm install ~/kuroko-tarballs/kuroko-core-*.tgz
npm run start:mock
```

`cli` は `@kuroko/cli` が `@kuroko/core` に依存するため、2つとも入れます（`npm install ~/kuroko-tarballs/kuroko-core-*.tgz ~/kuroko-tarballs/kuroko-cli-*.tgz`）。`npm install <tarball>` は `package.json` の依存を tarball のパスに書き換えます。

## CI での確認（examples-smoke）

`scripts/examples-smoke.mjs` が、core / cli の tarball を一時ディレクトリにコピーした各サンプルへ入れ、モックのモデルで実行します（API キーは使いません）。

- `package.json` にローカル依存（`file:` / `link:` / `workspace:` / 相対パス / git）がないこと
- `ai-sdk-auto`: 型チェック（`tsc --noEmit`）と、Spec の Markdown が出て `completed` になること
- `ai-sdk-human`: 型チェック、`risk` ゲートが人間に提示され、`1`（確定）で `completed`、`s`（保留）と入力の終わりで exit 3 になること
- `cli`: `npm run spec:mock` で `out/spec.json` / `out/spec.md` が書かれ、`kuroko validate` が通ること

```bash
npm run build && npm run examples:smoke
```

CI では `ci` ジョブの tarball を使い、Node.js 22 / 24 で回します（`.github/workflows/ci.yml` の `examples-smoke`）。
