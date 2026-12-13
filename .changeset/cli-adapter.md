---
'@kuroko/cli': minor
---

CLI アダプターを実装した。`kuroko spec` / `resume` / `score` / `validate` で、フィードバックの読み込み（ファイル・標準入力）、人間ゲートの対話（`node:readline/promises`）、`--non-interactive` / `--yes-recommended`（risk ゲートは対象外）、Spec の JSON / Markdown 出力（コアの `formatSpecJson` / `formatSpecMarkdown`）、ファイルの `RunStore` による別プロセスからの再開を行う。終了コードは 0 / 2 / 3 / 4 / 5。
