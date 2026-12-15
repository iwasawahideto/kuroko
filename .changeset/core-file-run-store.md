---
'@wasao/kuroko': minor
---

ファイルに保存する `RunStore` を `@wasao/kuroko/adapters/file` の `createFileRunStore({ dir })` として公開した（Node.js 専用）。1 run を `<dir>/<run-id>.json` に置き、ロックファイルで同時書き込みを防ぐので、プロセスを再起動しても別のプロセスから `resume()` できる。
