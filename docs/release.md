# リリース手順書

`@wasao/kuroko` と `@wasao/kuroko-cli` を npm 公共レジストリに公開する手順。publish は GitHub Actions（`.github/workflows/release.yml`）からだけ行い、手元からは行わない。長期の npm トークンは使わず、Trusted Publishing（OIDC）と provenance で公開する。

- 公開範囲: **公開する**（npm 公共レジストリ・Public リポジトリ・MIT）。判断の記録は §7
- `1.0.0` は切らない。理由と切る条件は §8

---

## 1. 前提（所有者の作業。済むまで publish できない）

| # | 作業 | どこで | 状態 |
|---|---|---|---|
| 1 | npm ユーザー wasao で `@wasao/kuroko` と `@wasao/kuroko-cli` を npm 上に作る（Trusted Publisher はパッケージがあるときだけ登録できるため）。`@wasao` は wasao の個人スコープなので、npm の Organization は要らない（[package.md §1.1](package.md#11-パッケージ名とスコープ)）。方法は下の「初回の作成」 | 手元（所有者） | 未了（2026-12-15 時点。`@wasao/kuroko` / `@wasao/kuroko-cli` は npm 上に存在しない） |
| 2 | `package.json` に `repository`（`https://github.com/iwasawahideto/kuroko`、`directory` 付き）を入れる。provenance の検証は `repository.url` がリポジトリと一致することを求める。`release.yml` の build ジョブは、タグ push のときこれがないと失敗する（ドライランでは warning） | [#9](https://github.com/iwasawahideto/kuroko/issues/9) | 済み（`git+https://github.com/iwasawahideto/kuroko.git`、`directory` は `packages/core` / `packages/cli`。`bugs` / `homepage` も追加） |
| 3 | GitHub の Environment `npm` を作り、承認者（Required reviewers）を付け、Deployment branches and tags を `v*` のタグだけにする。`release.yml` の publish ジョブはこの Environment で動く | リポジトリの Settings → Environments | 未了（無ければ初回の実行で自動作成されるが、承認者も制限も付かない） |
| 4 | タグ `v*` を保護する（作成・削除をメンテナに限る Ruleset） | Settings → Rules | 未了 |
| 5 | 3・4 が済んでから、npmjs.com に wasao でログインし、`@wasao/kuroko` と `@wasao/kuroko-cli` のそれぞれに Trusted Publisher を登録する: GitHub Actions / Organization or user `iwasawahideto` / Repository `kuroko` / Workflow filename `release.yml` / Environment `npm`。publish の許可（`npm publish`）を有効にする。登録から 2 日以内に最初の publish を成功させないと登録が失効する（[npm Docs: Trusted publishing](https://docs.npmjs.com/trusted-publishers)）ので、登録したらすぐ §3 に進む | npmjs.com のパッケージ設定（wasao でログイン） | 未了 |

### 初回の作成（#1）

Trusted Publishing は、まだ存在しないパッケージには使えない。npm ユーザー wasao で、`@wasao/kuroko` → `@wasao/kuroko-cli` の順に一度だけパッケージを作る（「手元から publish しない」の唯一の例外。所有者が判断して行う）。

```bash
npm login --registry=https://registry.npmjs.org/
npm whoami --registry=https://registry.npmjs.org/   # wasao であること
npm ci && npm run build
```

- **A（推奨）**: `npm stage publish` で作る。最初の版はステージング（待機列）に入り、メンテナが昇格させるまでインストールできない。昇格させずに Trusted Publisher を登録し、正式な版は CI から出す。staged の状態で Trusted Publisher を登録できなければ B にする
- **B**: プレースホルダの版（例: `0.0.0-placeholder.0`）の `@wasao/kuroko` と `@wasao/kuroko-cli` を手元から publish し、`npm deprecate @wasao/kuroko@0.0.0-placeholder.0 "<理由>"`（cli も）で使わないよう示す

どちらも `publishConfig.provenance: true` があるため、手元では `--provenance=false` を付ける。スコープ付きのパッケージは既定で非公開になるが、`publishConfig.access: public` があるので公開で作られる。

---

## 2. バージョンの決め方

- [changesets](https://github.com/changesets/changesets) で管理する。`@wasao/kuroko` と `@wasao/kuroko-cli` は fixed グループで、常に同じバージョンになる（`.changeset/config.json`）
- 利用者に見える変更を入れる PR では `npm run changeset` で changeset を足す（パッケージ・種類・変更の説明）。README だけの修正も、配布物に入るので changeset を足してよい
- `0.x` の間の種類の選び方:

| 変更 | 種類 |
|---|---|
| 公開 API・契約（Zod スキーマ）・CLI のフラグや終了コードの破壊的な変更 | minor（契約なら `schemaVersion` も上げる） |
| 後方互換のある機能追加 | minor |
| 不具合の修正・文言・ドキュメント | patch |

- リリースは Phase の区切りで切る（`0.1.0` = Phase 0〜2、次は Phase 3 の完了時）。途中で利用者に届けたい修正があれば patch を出してよい
- 非公開のパッケージ（`packages/adapters/*` の `private: true`）は版を上げない（`.changeset/config.json` の `privatePackages`）

---

## 3. 手順

### 3.1 リリース PR を作る

```bash
git switch -c release/v0.1.0 origin/main
npm run version                     # changeset version: package.json の版・cli の依存範囲・CHANGELOG.md を更新し、changeset を消す
npm install --package-lock-only --registry=https://registry.npmjs.org/   # lockfile のワークスペースの版を合わせる
grep '"resolved": "http' package-lock.json | grep -vc '"https://registry.npmjs.org/'   # 0 であること（resolved は registry.npmjs.org だけ）
```

- `packages/core/CHANGELOG.md` と `packages/cli/CHANGELOG.md` を読み、変更が利用者に分かる文になっているかを確かめる
- `packages/cli/package.json` の `dependencies["@wasao/kuroko"]` が `^<新しい版>` になっていること
- `examples/*/package.json` の `@wasao/kuroko` / `@wasao/kuroko-cli` の範囲を手で `^<新しい版>` に上げる（examples はワークスペースではないので changesets は更新しない。上げ忘れると `examples-smoke` が tarball の版と一致しないとして失敗する）
- PR を作り、CI（`ci` / `boundaries` / `package-smoke` / `examples-smoke`）が通ったらマージする

### 3.2 ドライラン（publish しない）

マージ前にリリース PR のブランチで、手元で行う。

```bash
rm -rf node_modules packages/*/dist
npm ci && npm run lint && npm run build && npm run typecheck && npm run test \
  && npm run attw && npm run boundaries && npm run smoke && npm run examples:smoke

# 同梱物の確認（core / cli とも dist/**・README.md・LICENSE・CHANGELOG.md・package.json だけ）
npm pack --dry-run --workspace=packages/core --workspace=packages/cli

# publish のドライラン（レジストリには何も送らない。順序は core → cli）
npm publish --dry-run --workspace=packages/core
npm publish --dry-run --workspace=packages/cli
```

確かめること:

- `npm pack --dry-run` に `src/`・`test/`・`scripts/`・`docs/`・`.env`・`tsconfig*.json` が入っていない
- `npm publish --dry-run` が `Publishing to https://registry.npmjs.org/ with tag latest and public access (dry-run)` と `+ @wasao/kuroko@<版>` / `+ @wasao/kuroko-cli@<版>` を出す（`publishConfig.registry` があるので、手元の npm がミラーを向いていても公開先は npm 公共レジストリ）
- cli のドライランで出る `"bin[kuroko]" script name dist/index.js was invalid and removed` は、npm が `./dist/index.js` を `dist/index.js` に書き換えたという通知で、`bin` は残る（CI は `npm pack` した tarball をそのまま publish するので、この書き換えは起きない）
- 手元の npm 設定で `allow-file` / `allow-directory` を絞っていると、tarball のインストールや publish が `EALLOWFILE` になる。そのときは `npm_config_allow_file=all` を付けて実行する

CI でも同じドライランができる: Actions の `Release` を `workflow_dispatch` で実行すると、build ジョブと smoke ジョブの後、`publish-dry-run` ジョブが `npm publish --dry-run` を core → cli の順に行う（Environment `npm` と `id-token: write` は付けず、GitHub Release も作らない）。

**CI のドライランが確かめるのは build・pack・smoke と publish の引数まで。** OIDC のトークン交換・provenance の生成・`repository.url` の照合は、ドライランでは行われない（npm はドライランでレジストリに何も送らず、provenance も作らない）。これらは最初の本番 publish が最初の検証になる。失敗したときの対応は §4。

### 3.3 タグを打つ

リリース PR のマージコミット（main）にタグを打って push する。

```bash
git switch main && git pull --ff-only
git tag -a v0.1.0 -m "v0.1.0"
git push origin v0.1.0
```

タグの名前は `v<package.json の版>`。違うとき、またはタグのコミットが main に含まれないときは build ジョブが失敗し、何も publish しない。

### 3.4 CI がすること（`.github/workflows/release.yml`）

| ジョブ | 権限 | いつ | 内容 |
|---|---|---|---|
| `build` | `contents: read` | 常に | タグが main 上のコミットかを確認（タグ push のとき）→ タグと core / cli の版・cli の依存範囲の一致を確認 → core / cli の `repository.url` がこのリポジトリかを確認（タグ push では失敗、ドライランでは warning）→ `npm ci` → lint / build / typecheck / test / attw / boundaries → `npm pack --dry-run` → `npm pack` → tarball の sha256 を output に出し、tarball を artifact `release-tarballs` に保存 |
| `smoke` | `contents: read` | 常に | artifact の tarball で `package-smoke` と `examples-smoke` を実行する（Node 26）。examples は版を固定していない外部パッケージを入れるので、publish する tarball を作るジョブとは分けている |
| `publish-dry-run` | `contents: read` | `workflow_dispatch` | tarball の sha256 を build の output と照合 → npm 11.5.1 以上を確認 → **core → cli の順に** `npm publish <tarball> --dry-run` |
| `publish` | `contents: read`, `id-token: write`（Environment `npm`） | タグ push | tarball の sha256 を照合 → npm 11.5.1 以上を確認 → **core → cli の順に** `npm publish <tarball>`（OIDC。トークンなし）。公開先・`access`・provenance は各パッケージの `publishConfig` が正本で、ワークフローでは指定しない。すでにその版が公開されていればスキップする（再実行のため） |
| `github-release` | `contents: write` | タグ push | tarball の sha256 を照合 → タグの GitHub Release を作り、2つの tarball を添付する（あれば添付し直す） |

既定の権限は `contents: read` で、`id-token: write` は publish ジョブだけ、`contents: write` は github-release ジョブだけが持つ。

### 3.5 公開後の確認

```bash
npm view @wasao/kuroko@0.1.0 dist.attestations   # provenance がある
npm view @wasao/kuroko-cli@0.1.0 dependencies          # @wasao/kuroko: ^0.1.0
mkdir /tmp/kuroko-check && cd /tmp/kuroko-check && npm init -y
npm install @wasao/kuroko@0.1.0 @wasao/kuroko-cli@0.1.0 zod && npm audit signatures
npx kuroko --version
```

npm のパッケージページに provenance（ビルドしたワークフローとコミット）が表示されることも確かめる。

---

## 4. 失敗したとき

| 状況 | 対応 |
|---|---|
| build / smoke ジョブが失敗した | 何も公開されていない。原因を直して main にマージし、タグを打ち直す（`git push --delete origin v0.1.0` → 直したコミットに同じタグ）。公開前なので同じ版を使ってよい |
| core は公開され、cli で失敗した | 原因が一時的（レジストリの障害など）なら、ワークフローを「Re-run failed jobs」で再実行する。公開済みの core はスキップされ、cli だけが公開される。原因が cli の中身なら、cli の修正を patch で出す（fixed グループなので core も同じ版で出し直す） |
| publish ジョブが OIDC・provenance で失敗した（404 / 403、provenance の検証エラー） | CI のドライランでは確かめられない部分（§3.2）。Trusted Publisher の値（§1 #5）の誤りなら、npmjs.com で直して「Re-run failed jobs」で再実行する（tarball は build の artifact のまま）。`repository.url`（§1 #2）の誤りは tarball の `package.json` に入っているので、直して main にマージし、build ジョブが失敗したときと同じくタグを打ち直す |
| GitHub Release の作成だけ失敗した | ジョブを再実行する（既にあれば tarball を添付し直す） |
| 公開した版に問題があった | **unpublish はしない**（他人の lockfile を壊す。公開から 72 時間を過ぎると原則できない）。`npm deprecate @wasao/kuroko@0.1.0 "<理由。代わりの版>"`（cli も）で使わないよう示し、修正版を patch で出す。`latest` を前の版に戻す必要があれば、所有者が `npm dist-tag add @wasao/kuroko@<前の版> latest` を実行する |
| 秘密情報が入った版を公開した | 秘密情報を直ちに失効させる。そのうえで npm のサポートに削除を依頼する（72 時間以内なら `npm unpublish @wasao/kuroko@<版>` も可） |

Trusted Publisher の設定ミス（Organization・リポジトリ・ワークフロー名・Environment の不一致）は、登録時には検証されず、publish の時点で 404 / 403 になる。§1 #5 の値を見直す。

---

## 5. 手元で publish しない

- publish は CI だけ（`publishConfig.provenance: true` のため、手元の `npm publish` は provenance を作れずに失敗する）。§1 の初回の作成だけが例外
- npm のトークンをリポジトリの Secrets に置かない。Trusted Publishing が使えなくなったら、まず §1 #5 の設定を直す

---

## 6. tarball での入れ方（npm を使わない場合）

tarball での入れ方の正本はこの節（ほかの README はここへリンクする）。npm に公開するまでの間と、npm を使わない相手には、publish するものと同じ tarball を渡す。

1. tarball を用意する。GitHub Release の添付ファイル（`wasao-kuroko-<版>.tgz` / `wasao-kuroko-cli-<版>.tgz`）を取るか、リポジトリで作る

   ```bash
   npm ci && npm run build
   npm pack --workspace=packages/core --workspace=packages/cli --pack-destination ~/kuroko-tarballs
   ```

2. 使う側のプロジェクトで入れる。`@wasao/kuroko-cli` は `@wasao/kuroko` に依存するので、cli を使うときは 2 つとも渡す

   ```bash
   npm install ~/kuroko-tarballs/wasao-kuroko-<版>.tgz zod                    # ライブラリとして
   npm install ~/kuroko-tarballs/wasao-kuroko-<版>.tgz ~/kuroko-tarballs/wasao-kuroko-cli-<版>.tgz ai @ai-sdk/anthropic   # CLI も
   ```

- `npm install <tarball>` は `package.json` の依存を tarball のパス（`file:`）に書き換える。npm に公開されたら `^<版>` に戻す
- npm の設定で `allow-file` を絞っていると `EALLOWFILE` になる。そのときは `npm_config_allow_file=all` を付けて実行する
- サンプル（`examples/`）は、ディレクトリをリポジトリの外へコピーしてから、そこで 2 の手順で入れる（[examples/README.md](../examples/README.md)）

---

## 7. 公開範囲の判断（記録）

**判断: 公開する**（2026-12-13、所有者が決定。[#9](https://github.com/iwasawahideto/kuroko/issues/9)）。npm 公共レジストリに `@wasao/kuroko` / `@wasao/kuroko-cli` を公開し、リポジトリは Public・ライセンスは MIT。

判断の材料:

| 論点 | 内容 |
|---|---|
| 公開すると何が見えるか | ソース（プロンプト・停止条件・ルーブリック `default-v1`・SpecLint の判定語）、設計文書（`docs/`）、Golden Dataset（合成データ）、CI の設定。配布物（tarball）には `dist`・README・LICENSE・CHANGELOG だけが入る。API キー・顧客の実データ・社内の評価データは置かない（[package.md §7](package.md#7-公開範囲重要)） |
| スコープ | `@wasao`（npm ユーザー wasao の個人スコープ。Organization は不要。[package.md §1.1](package.md#11-パッケージ名とスコープ)）。`kuroko` / `kuroko-cli` は他者が使用済みのため、非スコープ名にはしない |
| ライセンス | MIT（`LICENSE` を core / cli に同梱。依存の `zod` は MIT、任意の peer `ai` は Apache-2.0 で、再配布の条件に抵触しない。#9） |
| サプライチェーン | Trusted Publishing（OIDC）と provenance、install スクリプトなし、依存は zod のみ。`repository` / `bugs` / `homepage` を入れ、同梱物と install スクリプトは `package-smoke` で CI 検査する（#9） |

---

## 8. `1.0.0` の判断メモ

**判断: Phase 3 の完了時点では `1.0.0` を切らない。`0.x` のまま公開する。**

package.md §6 の当初の計画は「`1.0.0` は Phase 3 の完了時」だったが、次の理由で見送る。

1. **実データでの評価が済んでいない** — Phase 1 の完了条件（実際の顧客要望 10 件で traceability 100%・捏造 0 件）と Phase 2 の「holdout で平均 0.80 以上」は、匿名化した実データでも実モデルでもまだ確かめていない。Golden Dataset（`packages/core/test/golden/`）は 16 件すべてが合成データ
2. **`baseline.json` がない** — 実モデルで一度も採点していないため、回帰ゲート（holdout が前回から 5 ポイント以上下がったら fail）は常に `skipped` で、品質の後退を検出できない。`1.0.0` で約束する品質の基準線がまだない
3. **公開 API にまだ動く箇所がある** — `ReqPmConfig.exporter` は受け付けるがコアから呼ばない、`RunResult` の `completed.score` はパイプラインが埋めない、`ReqPmConfig.redaction`（送信するフィールドの設定）は形が決まっていない。どれも使われ方を見てから決めたく、決めると型が変わりうる
4. **利用者がまだいない** — npm 未公開で、外部の利用からのフィードバックがない。`ai` は 7 系だけに対応している

`1.0.0` を切る条件（すべて満たしたら、ADR を書いて切る）:

- 匿名化した実データ 10 件以上で `start()` が例外なく `completed` / `awaiting_human` を返し、traceability 100%・捏造 0 件を人手で確認した
- 実モデルで `npm run eval -- --update-baseline` を実行して `baseline.json` をコミットし、holdout の平均が 0.80 以上、回帰ゲートが `skipped` でなく動いている
- 上の 3 の 3 点（`exporter` の呼び出し・`completed.score`・`redaction`）の扱いを決め、契約に反映した
- npm に `0.x` を公開し、少なくとも 1 つの外部の利用（別リポジトリのアプリ・アダプタ）で、破壊的な変更なしに 1 リリース以上使われた
- #9 のサプライチェーンの項目（`repository` などのメタデータ・同梱物と install スクリプトの CI 検査・`SECURITY.md`）が済んでいる

`1.0.0` 以降は、公開 API と契約の破壊的な変更を major にし、契約の破壊的な変更では `schemaVersion` も上げる（package.md §6）。
