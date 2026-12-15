# ADR-0002: ハイブリッド構成（core ライブラリ + CLI / アダプター分離のモノレポ）

- 状態: 採用
- 日付: 2026-12-13
- 関連: [architecture.md §2](../architecture.md#2-モジュール構成ハイブリッド-core--cli--adapters), [package.md](../package.md)

## 文脈

このリポジトリの成果物は「npm で入れて使うライブラリ」だが、次の2つの要求が同時にある。

1. **コアは純粋に保ちたい** — Web フレームワーク・DB・Slack・GitHub に依存させない。利用者の環境を選ばない
2. **手元ですぐ試したい** — モデルを差し替えながら、対話で人間ゲートを回し、Spec が出るところまで確認したい。実アプリを作る前に品質を測りたい

単一パッケージに CLI を同居させると、`bin`・対話 UI・ファイル I/O がコアの配布物に入り、コアが CLI の都合（TTY 判定、表示文言）に引っ張られる。逆に、CLI を別リポジトリにすると、コアの変更のたびに追従が必要になる。

## 決定

**npm workspaces のモノレポで、コアと CLI を別パッケージに分ける（ハイブリッド型）。**

```
packages/
├── core/       → @wasao/kuroko     （配布の本体。純粋ライブラリ）
├── cli/        → @wasao/kuroko-cli （開発・検証用の薄いアダプター）
└── adapters/   → 将来枠（slack / github-issues / store-redis …）
```

- `core` は他パッケージを import しない。実行時依存は `zod` のみ
- `cli` は `@wasao/kuroko` の `exports` に載った公開 API だけを使う。内部パス（`src` / `dist`）の import は CI で禁止
- コアに `bin` を置かない
- 依存方向は `core ← cli`、`core ← adapters/*`。逆流は禁止
- CLI の仕様（コマンド・終了コード・対話）は [architecture.md §6.4](../architecture.md#64-cli-アダプタ仕様packagescli)

## 結果

良い面:

- コアの配布物が軽く、依存が少ない（npm 利用者は CLI の都合を知らなくてよい）
- CLI はコアの「最初の利用者」として、公開 API の使いにくさを早期に発見できる（ドッグフーディング）
- アダプタ（Slack / GitHub）を、コアを触らずに足せる。境界が物理的に見える
- CLI だけの修正（表示・文言）を、コアのバージョンを上げずに出せる

悪い面:

- ワークスペースのビルド順・バージョン整合の管理が必要（changesets の fixed グループで対応）
- 2パッケージ分の設定ファイル（package.json / tsup / tsconfig）が増える
- CLI からコアの内部に手を伸ばしたくなる誘惑が生まれる → 境界検査を CI で必須にする

## 検討した代替案

| 案 | 採用しなかった理由 |
|---|---|
| 単一パッケージ + subpath exports（`./cli` を公開） | `bin` と対話 UI がコアに混ざり、依存（readline 以外）が増えやすい。CLI の都合がコアの設計に漏れる |
| 完全分離リポジトリ（core / cli を別リポジトリ） | コアの変更ごとに CLI の追従 PR が必要。初期の開発速度が落ちる。eval と CLI の統合テストが書きにくい |
| pnpm workspaces | 厳密で高速だが、追加ツール（corepack）が要る。2〜4パッケージ規模では npm workspaces で十分。将来 pnpm へは移行可能 |
| モノレポ + Turborepo | 現時点のパッケージ数ではキャッシュの効果が小さい。ビルドが遅くなったら再検討 |

## 補足: パッケージ名

プロジェクト名は **kuroko**、パッケージは `@kuroko/core` / `@kuroko/cli` / `@kuroko/adapter-*`（スコープ付き）。

- npm 公共公開には `@kuroko` スコープ（npm 組織）の取得が必要。未取得なら Phase 3 で「組織を作る／非スコープ名（`kuroko-core` 等）に変える」を判断する
- GitHub Packages はスコープが GitHub アカウント／組織に縛られ（`@iwasawahideto/...`）、利用側の import 名が変わる。公開が決まるまでは tarball 配布を既定にする
- 名前は Phase 0 で固定し、実装開始後に変えない（import 文と `exports` に影響するため）
- 追記（2026-12-15）: 初回の publish 前に、npm ユーザー wasao の個人スコープ `@wasao` で公開すると決め、`@wasao/kuroko` / `@wasao/kuroko-cli` / `@wasao/kuroko-adapter-*` に改名した（Organization は取らない。[package.md §1.1](../package.md#11-パッケージ名とスコープ)）
