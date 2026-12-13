# パッケージ構成・配布設計（モノレポ / ハイブリッド型）

このリポジトリはアプリではなく、**npm でインストールして使う TypeScript ライブラリ**（と、その動作確認用の薄い CLI）を配布する。ここではモノレポの構成、ビルド、公開範囲、バージョニングを定める。

---

## 1. 構成の全体

```
kuroko/                  private（ワークスペースルート）
├── package.json               workspaces: ["packages/*", "packages/adapters/*"]
├── tsconfig.base.json
├── biome.json
├── docs/
├── examples/                  Phase 3
└── packages/
    ├── core/                  → @kuroko/core（配布の本体）
    ├── cli/                   → @kuroko/cli（開発・検証用）
    └── adapters/              将来枠（配下に個別パッケージ）
```

| パッケージ | npm 名 | 役割 | 配布 |
|---|---|---|---|
| core | `@kuroko/core` | コアライブラリ（パイプライン・契約・採点） | する（本体） |
| cli | `@kuroko/cli` | 対話・ファイル入出力の薄いアダプター | する（任意。まずは `npx` 用） |
| adapters/* | `@kuroko/adapter-*` | Slack 承認・GitHub Issue 起票・永続 Store など | 将来（必要になったものから） |

### 1.1 パッケージ名とスコープ

- プロジェクト名は **kuroko**。npm のパッケージは `@kuroko/core` / `@kuroko/cli`（スコープ付き）
- `@kuroko` スコープで公開するには npm の組織（scope）が必要。未取得の場合は Phase 3 の公開判断時に「組織を作る」か「非スコープ名（`kuroko-core` 等）へ変える」かを決める
- GitHub Packages はスコープが GitHub アカウント／組織に縛られる（`@iwasawahideto/...`）ため import 名が変わる。**公開が決まるまでの既定は tarball 配布**とし、GitHub Packages は社内配布が必要になった時点で判断する

名前は Phase 0 で固定する。後からの改名は import 文と `exports` に影響するため、実装開始後に変えない。

---

## 2. ワークスペース

- **npm workspaces**（Node 同梱。pnpm は追加ツールが要るため、2〜4パッケージ規模では過剰）
- ルートは `private: true`。公開するのは `packages/*` のみ
- 依存の参照は `"@kuroko/core": "^0.0.0"` のように現在のコアのバージョンを含む範囲で書く（範囲を満たすので npm が同一ワークスペースへリンクする）。`changeset version` が fixed グループのバージョンに合わせてこの範囲を更新する（例: `^0.0.0` → `^0.1.0`）。`"*"` は changesets が書き換えず、そのまま公開されると任意のコアを受け入れてしまうため使わない
- ルートのスクリプトは全ワークスペースへ委譲する

```json
{
  "name": "kuroko-monorepo",
  "private": true,
  "workspaces": ["packages/core", "packages/cli", "packages/adapters/*"],
  "engines": { "node": ">=22" },
  "scripts": {
    "build": "npm run build --workspaces --if-present",
    "test": "npm run test --workspaces --if-present",
    "typecheck": "npm run typecheck --workspaces --if-present",
    "lint": "biome check .",
    "eval": "npm run eval -w @kuroko/core --",
    "changeset": "changeset",
    "version": "changeset version",
    "release": "npm run build && changeset publish"
  }
}
```

`packages/adapters/*` は空のうちは workspace glob に一致しないが、追加時にそのまま拾える。

`core` と `cli` を glob（`packages/*`）ではなく明示で並べるのは、`npm run <script> --workspaces` が `workspaces` の展開順に実行され、glob だとアルファベット順（`cli` → `core`）になるため。

---

## 3. core（`@kuroko/core`）

配布の本体。**実行時依存は `zod` のみ**（`ai` は任意 peer）。

```json
{
  "name": "@kuroko/core",
  "version": "0.0.0",
  "type": "module",
  "exports": {
    ".": {
      "import": {
        "types": "./dist/index.d.ts",
        "default": "./dist/index.js"
      },
      "require": {
        "types": "./dist/index.d.cts",
        "default": "./dist/index.cjs"
      }
    },
    "./adapters/ai-sdk": {
      "import": {
        "types": "./dist/adapters/ai-sdk/index.d.ts",
        "default": "./dist/adapters/ai-sdk/index.js"
      },
      "require": {
        "types": "./dist/adapters/ai-sdk/index.d.cts",
        "default": "./dist/adapters/ai-sdk/index.cjs"
      }
    },
    "./adapters/memory": {
      "import": {
        "types": "./dist/adapters/memory/index.d.ts",
        "default": "./dist/adapters/memory/index.js"
      },
      "require": {
        "types": "./dist/adapters/memory/index.d.cts",
        "default": "./dist/adapters/memory/index.cjs"
      }
    },
    "./eval": {
      "import": {
        "types": "./dist/eval/index.d.ts",
        "default": "./dist/eval/index.js"
      },
      "require": {
        "types": "./dist/eval/index.d.cts",
        "default": "./dist/eval/index.cjs"
      }
    },
    "./testing": {
      "import": {
        "types": "./dist/testing/index.d.ts",
        "default": "./dist/testing/index.js"
      },
      "require": {
        "types": "./dist/testing/index.d.cts",
        "default": "./dist/testing/index.cjs"
      }
    },
    "./package.json": "./package.json"
  },
  "main": "./dist/index.cjs",
  "module": "./dist/index.js",
  "types": "./dist/index.d.cts",
  "files": ["dist", "README.md"],
  "sideEffects": false,
  "engines": { "node": ">=22" },
  "peerDependencies": { "zod": "^4.0.0", "ai": "^5.0.0" },
  "peerDependenciesMeta": { "ai": { "optional": true } }
}
```

ルール:

- `exports` は `import` / `require` で条件を分け、それぞれに `types` → `default` の順で置く。`type: module` のパッケージで `types` を `.d.ts` 1本にすると、CJS 側（`node16` の `require`）が ESM の型を読んでしまう（[Masquerading as ESM](https://github.com/arethetypeswrong/arethetypeswrong.github.io/blob/main/docs/problems/FalseESM.md)）。tsup が出す `.d.cts` を `require` 側に当てる
- `exports` を読まない `moduleResolution: node10` はサポート外（§8）。ルートの `main` / `module` / `types` は `exports` 非対応ツール向けの併記で、`types` は `main`（CJS）に揃えて `.d.cts` を指す
- 配布物の型は `@arethetypeswrong/cli`（`npm run attw`、`--profile node16`）で、全エントリが `node16`（CJS・ESM）/ `bundler` で問題なしであることを確認する
- `exports` にないパスは解決させない（ディープインポート禁止）
- `./package.json` を公開する（ツールがバージョンを読むため）
- `bin` は**置かない**（CLI は別パッケージ）

スキーマが公開契約なので `zod` は peer。二重インストールによる `instanceof` 破綻を避ける。`ai` は `adapters/ai-sdk` を使う場合のみ必要で、optional peer にする。

---

## 4. cli（`@kuroko/cli`）

コアの公開 API だけを呼ぶ薄いアダプター。対話・入出力・整形のみを持ち、判断ロジックを持たない。

```json
{
  "name": "@kuroko/cli",
  "version": "0.0.0",
  "type": "module",
  "bin": { "kuroko": "./dist/index.js" },
  "files": ["dist", "README.md"],
  "engines": { "node": ">=22" },
  "dependencies": { "@kuroko/core": "^0.0.0" },
  "peerDependencies": { "ai": "^5.0.0" },
  "peerDependenciesMeta": { "ai": { "optional": true } }
}
```

- 依存は `@kuroko/core` のみ（+ optional の `ai`）。`zod` は core 経由で入る
- `packages/core/src/**` を直接 import しない。`@kuroko/core` の `exports` だけを使う
- CLI の仕様（コマンド・フラグ・終了コード・対話の流れ）は [architecture.md §6.4](architecture.md#64-cli-アダプタ仕様packagescli)

### 4.1 コアと CLI のバージョン関係

- 原則は**同じバージョン番号でリリース**（changesets の fixed グループに入れる）。CLI はコアの公開 API に依存するため、片方だけ進むと壊れやすい
- CLI だけの修正（文言・表示）はパッチで出してよいが、その場合もコアのバージョンは据え置き、`dependencies` は `^x.y.z` に固定する

---

## 5. ビルド

| 項目 | 設計 |
|---|---|
| ツール | `tsup`（esbuild + `--dts`）。パッケージごとに `tsup.config.ts` |
| 出力 | `dist/` に ESM（`.js`）/ CJS（`.cjs`）/ `.d.ts`（ESM 用）/ `.d.cts`（CJS 用）/ sourcemap |
| 共通設定 | ルートの `tsup.base.ts` を各パッケージが拡張（`target: node22`, `sourcemap: true`, `treeshake: true`） |
| 型チェック | `tsc --noEmit`（`tsconfig.base.json` を継承。`strict`, `noUncheckedIndexedAccess`） |
| 検証 | `npm pack --dry-run` で同梱物を確認（`dist` と README のみ） |
| サイズ予算 | core（zod 除く）< 30 kB gzip。超えたら依存追加を見直す |

- `postinstall` などの install 時スクリプトは**持たない**
- ルートからのビルドは core → cli の順（`npm run build --workspaces` は定義順に実行されるため、`packages` の並びを core, cli にする）
- cli は `@kuroko/core` を利用者と同じく `exports` 経由で core の `dist` から解決する（tsconfig の `paths` や Vitest の alias で core の `src` を直接見ない）。そのため `build` を `typecheck` / `test` より先に実行する
- テストは Vitest。`packages/core/test` に単体・統合、`packages/cli/test` に CLI の入出力テスト（標準出力・標準エラーを注入してプロセス内で実行し、終了コードを検証する）。配布物の CLI を子プロセスで動かす確認は `package-smoke` が担う

---

## 6. バージョニングとリリース

- SemVer。`0.x` の間は破壊的変更を許容するが、`schemaVersion` は別管理
- 公開 API の型（`Spec` / `TriageResult` / `HumanGate`）の破壊的変更は **major** と `schemaVersion` の更新を同時に行う
- changesets の **fixed グループ**に `@kuroko/core` と `@kuroko/cli` を入れ、常に同じバージョンで出す
- リリースは GitHub Actions のタグ push（`v*`）で行う。`npm publish` は CI のみ（手元から禁止）。publish 順は core → cli
- `1.0.0` は Phase 3 の完了時。それまでは `0.1.0`〜`0.4.0` を各 Phase の終わりに切る

changesets 設定の要点:

```json
{
  "$schema": "https://unpkg.com/@changesets/config@3.0.0/schema.json",
  "access": "public",
  "baseBranch": "main",
  "fixed": [["@kuroko/core", "@kuroko/cli"]],
  "updateInternalDependencies": "patch"
}
```

`access: "public"` は npm 公共レジストリでの公開（§7 の D、#9 で決定済み）に合わせたもの。スコープ付きパッケージは既定が restricted のため、明示しないと公開できない。

---

## 7. 公開範囲（重要）

Private の段階では「誰に見せるか」を選べたが、このリポジトリは **Public で公開する**と決めた。コード・設計・ルーブリックの考え方が誰でも読める状態になる前提で、次の2点を守る。

1. **秘密情報を置かない** — API キー・顧客の実データ・社内固有の評価データはコミットしない（`inputHash` のみ、Golden Dataset は匿名化）
2. **公開前提の品質** — README・型・エラーメッセージは外部の人が読む前提で書く

| 方式 | コマンド例 | 公開範囲 | 既定 |
|---|---|---|---|
| **A. tarball 配布** | `npm pack --workspace=packages/core` → 受け取った側で `npm i ./kuroko-core-0.1.0.tgz` | 受け取った人のみ | **既定（これで始める）** |
| **B. GitHub リポジトリから** | `npm i github:iwasawahideto/kuroko`（モノレポのため `#workspace=` 指定が必要。環境差あり） | リポジトリ権限を持つ人のみ | A が不便な場合 |
| **C. GitHub Packages** | `.npmrc` に `@iwasawahideto:registry=https://npm.pkg.github.com` → `npm i @iwasawahideto/kuroko`（**import 名が変わる**） | リポジトリ権限を持つ人のみ | 社内配布が必要になったら |
| **D. npm 公共レジストリ** | `npm publish --workspace=packages/core` | 世界に公開 | **決定済み（#9 で実施）** |

補足:

- A を既定にする理由: import 名（`@kuroko/core`）を変えずに配れる。モノレポのサブディレクトリ指定（B）は npm のバージョンによって挙動が違うため、Phase 3 で実機確認する
- C はスコープが GitHub アカウントに縛られるため、利用側の import 文が `@iwasawahideto/kuroko` に変わる。社内専用なら許容できるが、配布先が増えるなら A/D を優先する
- D に向けた追加作業（#9）: `@kuroko` スコープ（npm 組織）の取得可否の確認、`LICENSE`（MIT）の同梱、README の公開向け校正、`access: "public"`（changesets 設定は #1 で反映済み）、Trusted Publishing + provenance、初回 publish は取り消せない前提での最終確認
- どの方式でも、`packages/core` の README は単体で読める内容にする（モノレポのルート README を相対リンクで参照しない）

`.npmrc`（B の場合、リポジトリには置かず利用者側で設定）:

```
@iwasawahideto:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

---

## 8. 利用者側の前提

- `tsconfig.json` の `moduleResolution` は `bundler` または `node16`/`nodenext`（`exports` を解決するため）
- ESM: `import { createReqPmAgent } from '@kuroko/core'`
- CJS: `const { createReqPmAgent } = require('@kuroko/core')`
- アダプタ: `import { createAiSdkModel } from '@kuroko/core/adapters/ai-sdk'`
- CLI: `npx @kuroko/cli spec --in feedback.md`（bin 名は `kuroko`）

最小の利用例（設計サンプル。実装後に動作する形へ更新する）:

```ts
import { createReqPmAgent } from '@kuroko/core'
import { createAiSdkModel } from '@kuroko/core/adapters/ai-sdk'
import { inMemoryStore } from '@kuroko/core/adapters/memory'
import { openai } from '@ai-sdk/openai'

const agent = createReqPmAgent({
  model: createAiSdkModel({ model: openai('gpt-4.1'), temperature: 0 }),
  store: inMemoryStore(),
  onHumanGate: async (gate) => {
    // 推奨がない（選択肢のない missing_info・方針の分岐）か risk なら保留して人間に回す
    const recommended = gate.options.find((o) => o.recommended)
    if (!recommended || gate.kind === 'risk') return undefined
    return { type: 'choose', optionId: recommended.id }
  },
})

const feedback = { source: { kind: 'chat' }, text: 'CSVの文字化けが直らない' } as const
const run = await agent.start({ feedback })
if (run.status === 'completed') console.log(run.spec)
if (run.status === 'awaiting_human') {
  // 後で（別プロセスでもよい）人間の決定を渡して続ける。feedback は Intake の段階のゲートへの answer で必須
  const resumed = await agent.resume({
    runId: run.runId,
    gateId: run.gate.id,
    decision: { type: 'answer', text: 'Excel 2016 です', decidedBy: 'pm@example.com' },
    feedback,
  })
}
```

CLI:

```bash
kuroko spec --in feedback.md --out spec.json --format both
cat feedback.txt | kuroko spec --in - --interactive
kuroko validate --spec spec.json
```

---

## 9. CI（GitHub Actions）

| ジョブ | 内容 | トリガ |
|---|---|---|
| `ci` | `npm ci` → `lint` → `build` → `typecheck` → `test` → `attw` → `npm pack --dry-run`（core / cli。結果を artifact `pack-dry-run` に保存）→ tarball を artifact `tarballs` に保存。Node 24 | PR / main |
| `boundaries` | `npm run boundaries`: dependency-cruiser による依存方向の検査と、`tests/boundaries.test.ts`（違反フィクスチャで dependency-cruiser と Biome のコア純度ルールが fail すること・誤検知しないこと、core に `bin` がないこと）。Node 24 | PR / main |
| `package-smoke` | `ci` の tarball を新規プロジェクトに入れ、ESM / CJS / サブパスの実行、`node16` / `bundler` の型解決、同梱物、CLI の `--help` と bin を検査（`scripts/package-smoke.mjs`）。Node 22 / 24 のマトリクス | PR / main |
| `eval` | Golden Dataset で採点し、main との差分を PR コメント。閾値割れで fail | PR（Phase 2 以降） |
| `release` | changesets のリリース PR を main にマージしたら publish（A/B の範囲、core → cli） | main |

開発ツール（dependency-cruiser など）は Node 22 以上を要求するため、`ci` / `boundaries` は Node 24（`mise.toml` と同じ）で回し、利用者側の動作範囲（`engines.node >= 22`）は `package-smoke` のマトリクスで確認する。ローカルでは `npm run build && npm run smoke` で同じ検査を実行できる。

`package-smoke` は「ビルドは通ったが配布物が壊れている」を防ぐため必須（`exports` の typo、d.ts の欠落、CJS での `require` 失敗、CLI の bin 欠落を検出）。

---

## 10. ドキュメント

- ルート README: 全体像・モノレポ構成・ドキュメント索引
- `packages/core/README.md`: 単体で完結する使い方（npm から入れる人向け）
- `packages/cli/README.md`: コマンドと例
- `docs/`: 設計（architecture / package / roadmap / adr）
- CHANGELOG: changesets が core と cli それぞれに生成

---

## 11. 未決事項

| # | 論点 | 既定 | 決めるタイミング |
|---|---|---|---|
| 1 | ライセンス | **MIT**（#9 で `LICENSE` と各 package.json を整備） | 決定済み |
| 2 | `@kuroko` スコープの取得可否 | npm の `kuroko` / `kuroko-cli` は既に使用済み。`@kuroko` が使えなければ `@iwasawahideto/*` へ切り替え | Phase 3 の公開前 |
| 3 | `ai` の対応バージョン範囲 | `^5.0.0`。#3 でアダプタ（`createAiSdkModel`）を ai@5 系で実装・テスト済み（`ai/test` のモックモデルで検証）。6 / 7 系は `generateObject` の API 互換が未確認のため含めない | 6 系以降は API 互換を確認してから広げる |
| 4 | CLI の公開範囲 | core と同じく公開（`@kuroko/cli`）。まずは tarball で検証 | Phase 3 |
| 5 | adapters の分割単位 | 1サービス1パッケージ | 最初のアダプタ追加時 |
