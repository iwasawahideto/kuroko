---
'@wasao/kuroko': minor
---

`@wasao/kuroko/testing` から `RunStore` の契約テスト `describeRunStoreContract(createStore, { describe, it, name? })` と、その fixture `createRunSnapshot(patch?)` を公開した。自作の `RunStore`（Redis / Postgres などのアダプタ）を、コアの `inMemoryStore()` や CLI のファイル Store と同じ検査で確かめられる。テストランナーの `describe` / `it` を受け取って登録し、判定はコア内で行うため、vitest などへの依存は増えない。
