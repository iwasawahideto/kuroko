# パッケージ構成・配布設計（モノレポ / ハイブリッド型）

このリポジトリはアプリではなく、**npm でインストールして使う TypeScript ライブラリ**（と、その動作確認用の薄い CLI）を配布する。ここではモノレポの構成、ビルド、公開範囲、バージョニングを定める。

---

## 1. 構成の全体

```
kuroko/                  private（ワークスペースルート）
├── package.json               workspaces: ["packages/core", "packages/cli", "packages/adapters/*"]
├── tsconfig.base.json
├── biome.json
├── docs/
├── examples/                  tarball / npm から入れて動かすサンプル（ワークスペースではない）
├── scripts/                   package-smoke.mjs / examples-smoke.mjs
└── packages/
    ├── core/                  → @wasao/kuroko（配布の本体）
    ├── cli/                   → @wasao/kuroko-cli（開発・検証用）
    └── adapters/              拡張アダプター（配下に個別パッケージ。stdout は参照実装）
```

| パッケージ | npm 名 | 役割 | 配布 |
|---|---|---|---|
| core | `@wasao/kuroko` | コアライブラリ（パイプライン・契約・採点） | する（本体） |
| cli | `@wasao/kuroko-cli` | 対話・ファイル入出力の薄いアダプター | する（任意。まずは `npx` 用） |
| adapters/* | `@wasao/kuroko-adapter-*` | Slack 承認・GitHub Issue 起票・永続 Store など | 将来（必要になったものから）。`adapters/stdout` は参照実装で公開しない（`private: true`） |

### 1.1 パッケージ名とスコープ

- プロジェクト名は **kuroko**。npm のパッケージは `@wasao/kuroko` / `@wasao/kuroko-cli`（スコープ付き。CLI のコマンド名は `kuroko`）
- スコープは **`@wasao`（npm ユーザー wasao の個人スコープ）に決定**（2026-12-15）。所有者の別プロジェクト kagemusha（`@wasao/kagemusha`）と揃える。個人スコープなので npm の Organization は不要
- core は import 名を短くするため `@wasao/kuroko` とし、`-core` を付けない。cli は `@wasao/kuroko-cli`、アダプタは `@wasao/kuroko-adapter-<name>`
- npm の `kuroko` / `kuroko-cli` は他者が使用済みのため、非スコープ名にはしない
- GitHub Packages はスコープが GitHub アカウント／組織に縛られる（`@iwasawahideto/...`）ため import 名が変わる。npm 公共レジストリへの公開が決まった（§7）ので使わない。npm に公開するまでの間と、npm を使わない相手には tarball で配る

名前は初回の publish 前に決めた。公開後の改名は import 文と `exports` に影響するため、変えない。

---

## 2. ワークスペース

- **npm workspaces**（Node 同梱。pnpm は追加ツールが要るため、2〜4パッケージ規模では過剰）
- ルートは `private: true`。公開するのは `packages/*` のみ
- 依存の参照は `"@wasao/kuroko": "^0.0.0"` のように現在のコアのバージョンを含む範囲で書く（範囲を満たすので npm が同一ワークスペースへリンクする）。`changeset version` が fixed グループのバージョンに合わせてこの範囲を更新する（例: `^0.0.0` → `^0.1.0`）。`"*"` は changesets が書き換えず、そのまま公開されると任意のコアを受け入れてしまうため使わない
- 対応する Node（`engines.node`）は、公開する時点の Active LTS 以上にする（いまは `>=26`）。次の見直しは Node 28 が Active LTS になる頃を目安にし、Node は 27 から年 1 回のリリースになる予定なので、時期はその時点のリリース計画で確かめる
- ルートのスクリプトは全ワークスペースへ委譲する。publish のスクリプトは置かない（publish は CI だけ。[release.md](release.md)）

```json
{
  "name": "kuroko-monorepo",
  "private": true,
  "workspaces": ["packages/core", "packages/cli", "packages/adapters/*"],
  "engines": { "node": ">=26" },
  "scripts": {
    "build": "npm run build --workspaces --if-present",
    "test": "npm run test --workspaces --if-present",
    "test:integration": "npm run test:integration -w @wasao/kuroko",
    "typecheck": "npm run typecheck --workspaces --if-present && tsc --noEmit -p tsconfig.json",
    "lint": "biome check .",
    "lint:fix": "biome check --write .",
    "boundaries": "depcruise packages --config .dependency-cruiser.cjs && vitest run --config vitest.repo.config.mts",
    "attw": "attw --pack packages/core --profile node16",
    "smoke": "node scripts/package-smoke.mjs",
    "examples:smoke": "node scripts/examples-smoke.mjs",
    "eval": "npm run eval -w @wasao/kuroko --",
    "changeset": "changeset",
    "version": "changeset version"
  }
}
```

`packages/adapters/*` は空のうちは workspace glob に一致しないが、追加時にそのまま拾える。

`core` と `cli` を glob（`packages/*`）ではなく明示で並べるのは、`npm run <script> --workspaces` が `workspaces` の展開順に実行され、glob だとアルファベット順（`cli` → `core`）になるため。

---

## 3. core（`@wasao/kuroko`）

配布の本体。**実行時依存は `zod` のみ**（`ai` は任意 peer）。

```json
{
  "name": "@wasao/kuroko",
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
    "./adapters/file": {
      "import": {
        "types": "./dist/adapters/file/index.d.ts",
        "default": "./dist/adapters/file/index.js"
      },
      "require": {
        "types": "./dist/adapters/file/index.d.cts",
        "default": "./dist/adapters/file/index.cjs"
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
  "files": ["dist", "README.md", "LICENSE", "CHANGELOG.md"],
  "sideEffects": false,
  "engines": { "node": ">=26" },
  "publishConfig": { "access": "public", "provenance": true, "registry": "https://registry.npmjs.org/" },
  "peerDependencies": { "zod": "^4.0.0", "ai": "^7.0.0" },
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
- `publishConfig` で公開先を npm 公共レジストリに固定し（手元の npm がミラーを向いていても誤って送らない）、provenance を必須にする（手元から publish すると失敗する。publish は CI だけ）
- `CHANGELOG.md`（changesets が生成）は `files` に入れて同梱する（npm は自動では入れない）

スキーマが公開契約なので `zod` は peer。二重インストールによる `instanceof` 破綻を避ける。`ai` は `adapters/ai-sdk` を使う場合のみ必要で、optional peer にする。

---

## 4. cli（`@wasao/kuroko-cli`）

コアの公開 API だけを呼ぶ薄いアダプター。対話・入出力・整形のみを持ち、判断ロジックを持たない。

```json
{
  "name": "@wasao/kuroko-cli",
  "version": "0.0.0",
  "type": "module",
  "bin": { "kuroko": "./dist/index.js" },
  "files": ["dist", "README.md", "LICENSE", "CHANGELOG.md"],
  "engines": { "node": ">=26" },
  "publishConfig": { "access": "public", "provenance": true, "registry": "https://registry.npmjs.org/" },
  "dependencies": { "@wasao/kuroko": "^0.0.0" },
  "peerDependencies": { "ai": "^7.0.0" },
  "peerDependenciesMeta": { "ai": { "optional": true } }
}
```

- 依存は `@wasao/kuroko` のみ（+ optional の `ai`）。`zod` は core 経由で入る
- `packages/core/src/**` を直接 import しない。`@wasao/kuroko` の `exports` だけを使う
- CLI の仕様（コマンド・フラグ・終了コード・対話の流れ）は [architecture.md §6.4](architecture.md#64-cli-アダプタ仕様packagescli)

### 4.1 コアと CLI のバージョン関係

- 原則は**同じバージョン番号でリリース**（changesets の fixed グループに入れる）。CLI はコアの公開 API に依存するため、片方だけ進むと壊れやすい
- CLI だけの修正（文言・表示）はパッチで出してよいが、その場合もコアのバージョンは据え置き、`dependencies` は `^x.y.z` に固定する

---

## 5. ビルド

| 項目 | 設計 |
|---|---|
| ツール | `tsup`（esbuild + `--dts`）。パッケージごとに `tsup.config.ts` |
| 出力 | core: `dist/` に ESM（`.js`）/ CJS（`.cjs`）/ `.d.ts`（ESM 用）/ `.d.cts`（CJS 用）/ sourcemap。cli: ESM だけ（型定義なし。bin として実行するだけのため） |
| 共通設定 | ルートの `tsup.base.ts` を各パッケージが拡張（`target: node26`, `sourcemap: true`, `treeshake: true`） |
| 型チェック | `tsc --noEmit`（`tsconfig.base.json` を継承。`strict`, `noUncheckedIndexedAccess`） |
| 検証 | `npm pack --dry-run` で同梱物を確認（`dist`・README・LICENSE・CHANGELOG・package.json のみ） |
| サイズ予算 | core（zod 除く）< 30 kB gzip。超えたら依存追加を見直す |

- `postinstall` などの install 時スクリプトは**持たない**
- ルートからのビルドは core → cli の順（`npm run build --workspaces` は定義順に実行されるため、`packages` の並びを core, cli にする）
- cli は `@wasao/kuroko` を利用者と同じく `exports` 経由で core の `dist` から解決する（tsconfig の `paths` や Vitest の alias で core の `src` を直接見ない）。そのため `build` を `typecheck` / `test` より先に実行する
- テストは Vitest。`packages/core/test` に単体・統合、`packages/cli/test` に CLI の入出力テスト（ビルド済みの `dist/index.js` を子プロセス（`spawnSync`）で実行し、標準入出力と終了コードを検証する。ファイル Store だけは `src` を直接テストする）。tarball に入った CLI の bin を動かす確認は `package-smoke` が担う

---

## 6. バージョニングとリリース

- SemVer。`0.x` の間は破壊的変更を許容するが、`schemaVersion` は別管理
- 公開 API の型（`Spec` / `TriageResult` / `HumanGate`）の破壊的変更は **major** と `schemaVersion` の更新を同時に行う
- changesets の **fixed グループ**に `@wasao/kuroko` と `@wasao/kuroko-cli` を入れ、常に同じバージョンで出す
- リリースは GitHub Actions のタグ push（`v*`）で行う（`.github/workflows/release.yml`）。`npm publish` は CI のみ（手元から禁止）。publish 順は core → cli。tarball を GitHub Release に添付する。手順は [release.md](release.md)
- 最初のリリースは `0.1.0`（Phase 0〜2 の成果と Phase 3 の配布整備をまとめたもの。Phase 0・1 の終わりには版を切っていない）。以降は Phase の区切りで minor を切る
- `1.0.0` は当初 Phase 3 の完了時としていたが、切らない。理由と切る条件は [release.md §8](release.md#8-100-の判断メモ)

changesets 設定の要点:

```json
{
  "$schema": "https://unpkg.com/@changesets/config@3.1.4/schema.json",
  "access": "public",
  "baseBranch": "main",
  "fixed": [["@wasao/kuroko", "@wasao/kuroko-cli"]],
  "updateInternalDependencies": "patch",
  "privatePackages": { "version": false, "tag": false }
}
```

`access: "public"` は npm 公共レジストリでの公開（§7 の D、#9 で決定済み）に合わせたもの。スコープ付きパッケージは既定が restricted のため、明示しないと公開できない。`privatePackages` は非公開のアダプタ（`packages/adapters/stdout` など）の版を上げないための設定。

---

## 7. 公開範囲（重要）

Private の段階では「誰に見せるか」を選べたが、このリポジトリは **Public で公開する**と決めた。コード・設計・ルーブリックの考え方が誰でも読める状態になる前提で、次の2点を守る。

1. **秘密情報を置かない** — API キー・顧客の実データ・社内固有の評価データはコミットしない（`inputHash` のみ、Golden Dataset は匿名化）
2. **公開前提の品質** — README・型・エラーメッセージは外部の人が読む前提で書く

| 方式 | コマンド例 | 公開範囲 | 既定 |
|---|---|---|---|
| **A. tarball 配布** | `npm pack --workspace=packages/core` → 受け取った側で `npm i ./wasao-kuroko-0.1.0.tgz` | 受け取った人のみ | npm 公開までの間と、npm を使わない相手向け（GitHub Release に添付） |
| **B. GitHub リポジトリから** | `npm i github:iwasawahideto/kuroko`（モノレポのため `#workspace=` 指定が必要。環境差あり） | リポジトリ権限を持つ人のみ | A が不便な場合 |
| **C. GitHub Packages** | `.npmrc` に `@iwasawahideto:registry=https://npm.pkg.github.com` → `npm i @iwasawahideto/kuroko`（**import 名が変わる**） | リポジトリ権限を持つ人のみ | 社内配布が必要になったら |
| **D. npm 公共レジストリ** | CI（`release.yml`）が tarball を `npm publish`（provenance は `publishConfig`） | 世界に公開 | **採用（2026-12-13 決定。#9）**。npm 上のパッケージの作成と Trusted Publisher の登録待ち |

補足:

- A は import 名（`@wasao/kuroko`）を変えずに配れるため、npm 公開までの配布に使う。B（モノレポのサブディレクトリ指定）は npm のバージョンによって挙動が違い、配布方法としては案内しない
- C はスコープが GitHub アカウントに縛られるため、利用側の import 文が `@iwasawahideto/kuroko` に変わる。社内専用なら許容できるが、配布先が増えるなら A/D を優先する
- D の判断の記録と、公開すると何が見えるかは [release.md §7](release.md#7-公開範囲の判断記録)。残りの作業: npm ユーザー wasao での `@wasao/kuroko` / `@wasao/kuroko-cli` の作成と Trusted Publisher の登録（所有者。[release.md §1](release.md#1-前提所有者の作業済むまで-publish-できない)）。`repository` などのメタデータと同梱物・install スクリプトの CI 検査は #9 で追加済み（`package-smoke`）。publish のワークフロー（Trusted Publishing + provenance）は #8 で追加済み
- どの方式でも、`packages/core` の README は単体で読める内容にする（モノレポのルート README を相対リンクで参照しない）
- 各配布パッケージには `LICENSE` を同梱する。`packages/*/LICENSE` はルートの `LICENSE` のコピーで、ルートを変えたら各パッケージへもコピーする。`package-smoke` が tarball 内の `LICENSE` とルートの `LICENSE` のバイト単位の一致を検査する

`.npmrc`（B の場合、リポジトリには置かず利用者側で設定）:

```
@iwasawahideto:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

---

## 8. 利用者側の前提

- `tsconfig.json` の `moduleResolution` は `bundler` または `node16`/`nodenext`（`exports` を解決するため）
- ESM: `import { createReqPmAgent } from '@wasao/kuroko'`
- CJS: `const { createReqPmAgent } = require('@wasao/kuroko')`
- アダプタ: `import { createAiSdkModel } from '@wasao/kuroko/adapters/ai-sdk'`
- CLI: `npx @wasao/kuroko-cli spec --in feedback.md`（bin 名は `kuroko`）

最小の利用例:

```ts
import { createReqPmAgent } from '@wasao/kuroko'
import { createAiSdkModel } from '@wasao/kuroko/adapters/ai-sdk'
import { inMemoryStore } from '@wasao/kuroko/adapters/memory'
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
| `ci` | `npm ci` → `lint` → `build` → `typecheck` → `test` → `attw` → `npm pack --dry-run`（core / cli。結果を artifact `pack-dry-run` に保存）→ tarball を artifact `tarballs` に保存。Node 26 | PR / main |
| `boundaries` | `npm run boundaries`: dependency-cruiser による依存方向の検査と、`tests/boundaries.test.ts`（違反フィクスチャで dependency-cruiser と Biome のコア純度ルールが fail すること・誤検知しないこと、core に `bin` がないこと）。Node 26 | PR / main |
| `package-smoke` | `ci` の tarball を新規プロジェクトに入れ、ESM / CJS / サブパスの実行、`node16` / `bundler` の型解決、同梱物（`dist`・README・LICENSE・CHANGELOG・package.json だけで、`src` / `test` / `docs` / `.env` を含まない。`LICENSE` はルートとバイト単位で一致）、tarball の package.json（install スクリプト（`preinstall` / `install` / `postinstall` / `prepare` など）がない・`license` が MIT・`repository` / `bugs` / `homepage` がある）、CLI の `--help` と bin を検査（`scripts/package-smoke.mjs`）。Node 26 | PR / main |
| `examples-smoke` | `ci` の tarball を、一時ディレクトリにコピーした `examples/*` に入れ、モックのモデルで実行する（`scripts/examples-smoke.mjs`。ローカル依存がないこと・型チェック・Spec の出力・CLI の `spec` と `validate`）。Node 26 | PR / main |
| `eval` | Golden Dataset で採点し、base ブランチの `baseline.json` との差分を PR コメント（baseline はまだないため回帰は `skipped`）。ゲートが fail なら fail（`.github/workflows/eval.yml`） | PR |
| `release` | タグ `v*` で build（全検査・pack。tarball の sha256 を記録）→ smoke（tarball で package-smoke / examples-smoke）→ publish（sha256 を照合し、OIDC + provenance で core → cli）→ GitHub Release に tarball を添付。`workflow_dispatch` は別ジョブで publish のドライラン（OIDC なし）（`.github/workflows/release.yml`。[release.md](release.md)） | タグ / 手動 |

`ci` / `boundaries` と、利用者側の動作範囲（`engines.node >= 26`）を確かめる `package-smoke` / `examples-smoke` は、どれも Node 26（`mise.toml` と同じ）で回す。ローカルでは `npm run build && npm run smoke` で同じ検査を実行できる。

`package-smoke` は「ビルドは通ったが配布物が壊れている」を防ぐため必須（`exports` の typo、d.ts の欠落、CJS での `require` 失敗、CLI の bin 欠落を検出）。

セキュリティ・ライセンス系のチェックは `ci` と別のワークフローに置く（[#9](https://github.com/iwasawahideto/kuroko/issues/9)）。

| ワークフロー | 内容 | トリガ |
|---|---|---|
| `codeql.yml` | CodeQL（`javascript-typescript` / `actions`）。結果は Security タブ | PR / main / 週次 |
| `security.yml` | gitleaks で履歴全体をスキャン + ダミー鍵で検出できることのセルフテスト。CI の gitleaks の版と `.pre-commit-config.yaml` の rev が一致するかも確かめる。`npm audit --omit=dev --audit-level=high`（high 以上で fail。moderate 以下はレポートのみ） | PR / main / 週次 |
| `dependency-review.yml` | PR で追加・更新される依存の脆弱性とライセンス（許可リスト方式）を検査 | PR |
| `dependabot-auto-merge.yml` | Dependabot の PR のうち update-type が minor / patch のものに auto-merge（squash）を設定する。major・不明な値は何もしない（手動でマージ）。グループ更新は最も大きい update-type で判定するので、major を含むグループは自動マージされない | PR（Dependabot が作成・更新したものだけ） |

依存の更新は Dependabot（`.github/dependabot.yml`）。npm / GitHub Actions / pre-commit を週次で、cooldown（既定 7 日、npm の major は 30 日）を付けて取り込む。

cooldown を経た版の PR のうち、minor / patch は CI の必須チェックが通ると `dependabot-auto-merge.yml` が設定した auto-merge でマージされる。major は自動マージせず、手動で確認してマージする。前提として、リポジトリ設定の「Allow auto-merge」を有効にし、main の Ruleset で必須ステータスチェックを設定しておく（設定がないと auto-merge を設定できない、またはチェックを待たずにマージされる）。マージは `GITHUB_TOKEN` で行うため、マージ後の main への push では CI が走らない（CodeQL / `security.yml` は週次の schedule で走る）。

コミット前にも gitleaks を走らせる場合は、[pre-commit](https://pre-commit.com/) を入れて `pre-commit install` を実行する（設定は `.pre-commit-config.yaml`）。

---

## 10. ドキュメント

- ルート README: 全体像・モノレポ構成・実装状況・サンプルとドキュメントの索引
- `packages/core/README.md`: 単体で完結する使い方（npm から入れる人向け）
- `packages/cli/README.md`: コマンドと例
- `docs/`: 設計（architecture / package / roadmap / adr）とリリース手順（release）
- `examples/`: パッケージを入れるだけで動くサンプル（README に tarball での入れ方）
- `packages/adapters/README.md`: アダプタの追加ガイド
- API リファレンス: `packages/core/README.md` の「公開 API」「サブパス」と同梱の型定義。typedoc は入れない（README と型定義で足りるため。export と README の一致はテストで検査）
- CHANGELOG: changesets が core と cli それぞれに生成

---

## 11. 未決事項

| # | 論点 | 既定 | 決めるタイミング |
|---|---|---|---|
| 1 | ライセンス | **MIT**（#9 で `LICENSE` と各 package.json を整備） | 決定済み |
| 2 | npm のスコープ | **`@wasao`（npm ユーザー wasao の個人スコープ）**。kagemusha（`@wasao/kagemusha`）と同じ。Organization は不要。npm の `kuroko` / `kuroko-cli` は既に使用済みのため非スコープ名にはしない。core は import 名を短くするため `@wasao/kuroko`（§1.1） | 決定済み（2026-12-15） |
| 3 | `ai` の対応バージョン範囲 | `^7.0.0`。#25 で ai@5 系から移行（ai@5 の最新版も `@ai-sdk/provider-utils` → `undici@5` → `@fastify/busboy` の high の脆弱性を持ち、5 系の範囲では解消できないため）。アダプタ（`createAiSdkModel`）は ai@7 系で実装・テスト済み（`ai/test` の `MockLanguageModelV4` で検証）。5 / 6 系は含めない | 決定済み（#25）。`ai` の次の major は API 互換を確認してから広げる |
| 4 | CLI の公開範囲 | core と同じく公開（`@wasao/kuroko-cli`） | 決定済み（core と同じ版で公開。tarball でも配る） |
| 5 | adapters の分割単位 | 1サービス1パッケージ | 最初のアダプタ追加時 |
