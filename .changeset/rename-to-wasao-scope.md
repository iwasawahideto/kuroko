---
'@wasao/kuroko': minor
'@wasao/kuroko-cli': minor
---

**破壊的変更**: npm のパッケージ名を変えた。`@kuroko/core` は `@wasao/kuroko`、`@kuroko/cli` は `@wasao/kuroko-cli` になる（npm ユーザー wasao の個人スコープ `@wasao` で公開する）。CLI のコマンド名 `kuroko` は変わらない。

移行方法: 依存と import 名を置き換える。API は変わらない。

- `import { createReqPmAgent } from '@kuroko/core'` → `import { createReqPmAgent } from '@wasao/kuroko'`
- サブパスも同じく置き換える: `@kuroko/core/adapters/ai-sdk` → `@wasao/kuroko/adapters/ai-sdk`（`/adapters/memory`・`/eval`・`/testing` も同様）
- 依存: `npm install @wasao/kuroko`（CLI も使うなら `@wasao/kuroko-cli`）。tarball で入れていた場合は、新しい名前の tarball（`wasao-kuroko-<版>.tgz` / `wasao-kuroko-cli-<版>.tgz`）で入れ直す
