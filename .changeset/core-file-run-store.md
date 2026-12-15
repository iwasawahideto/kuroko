---
'@wasao/kuroko': minor
---

ファイルに保存する `RunStore` を `@wasao/kuroko/adapters/file` の `createFileRunStore({ dir, lockTimeoutMs?, staleMs? })` として公開した（Node.js 専用）。1 run を `<dir>/<run-id>.json`（中身は `RunSnapshot`）に置き、プロセスを再起動しても run が残るので、別のプロセスから `resume()` できる。書き込みは一時ファイルからの `rename` で、`create` / `save` / `appendEvent` は run ごとのロックファイルで不可分にする（同じ run への同時書き込みは片方が `version_conflict`）。ファイル名は run ID を `encodeURIComponent` で変換したもので、run ID が `../` などを含んでも `dir` の外には書かない。ロックは 1 台のマシンのローカルディスクが前提で、NFS などで複数のホストから共有する使い方は保証しない。保存先に書き込めないときは Node のエラー（`EACCES` など）をそのまま投げる。
