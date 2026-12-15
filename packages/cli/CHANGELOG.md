# @wasao/kuroko-cli

## 0.1.0

### Minor Changes

- 79f756c: CLI アダプターを実装した。`kuroko spec` / `resume` / `score` / `validate` で、フィードバックの読み込み（ファイル・標準入力）、人間ゲートの対話（`node:readline/promises`）、`--non-interactive` / `--yes-recommended`（risk ゲートは対象外）、Spec の JSON / Markdown 出力（コアの `formatSpecJson` / `formatSpecMarkdown`）、ファイルの `RunStore` による別プロセスからの再開を行う。終了コードは 0 / 2 / 3 / 4 / 5。

### Patch Changes

- 配布を整えた。README にサンプルとドキュメントへのリンクを載せ、`CHANGELOG.md` を同梱した。`publishConfig` で公開先を npm 公共レジストリに固定し、provenance を必須にした。
- Updated dependencies: @kuroko/core@0.1.0
