# packages/adapters — 拡張アダプターの置き場

コア（`@kuroko/core`）の**ポートを実装するだけ**で追加できる外部連携を、1サービス1パッケージで置く。コア本体はここを import しない。

```
packages/adapters/
├── slack/              → @kuroko/adapter-slack      （人間ゲートを Slack で）
├── github-issues/      → @kuroko/adapter-github     （Spec を Issue に起票）
├── store-redis/        → @kuroko/adapter-store-redis（RunStore の永続化）
└── ...
```

## コアに入れるか、ここに置くか

| 条件 | 置き場所 |
|---|---|
| テスト・ローカル実行に必要で、外部 SDK も認証も要らない（memory, ai-sdk） | コア同梱（`@kuroko/core/adapters/*`） |
| 外部サービスの SDK・認証・ネットワークが要る（Slack, GitHub, Redis, Postgres） | `packages/adapters/*` |
| 特定ベンダーのモデル API に強く依存する | `packages/adapters/*` |

判断に迷ったら「コアの実行時依存を増やすか」で決める。増やすなら外に出す。

## 追加手順

1. `packages/adapters/<name>/` を作り、`package.json` を用意する
   - 名前: `@kuroko/adapter-<name>`
   - `peerDependencies` に `@kuroko/core` と、使う外部 SDK
   - `dependencies` は最小限。コアへの依存は `"@kuroko/core": "^<コアの現在のバージョン>"`（範囲を満たすのでワークスペースにリンクされる。`"*"` は公開時に任意のコアを受け入れてしまうため使わない）
   - `exports` は ESM/CJS + `types`（コアと同じ形式。[package.md](../../docs/package.md)）
2. コアの**公開ポート**（`ModelPort` / `RunStore` / `HumanGateHandler` / `SpecExporter` / `Logger` など）を実装する
   - コアの内部パス（`src/**`, `dist/**`）を import しない。`@kuroko/core` の `exports` のみ
   - コアに不足がある場合は、アダプタ側で回避せず Issue を立てて相談する（コアの変更は ADR が必要）
3. テストを書く
   - 外部サービスはモックし、アダプタの変換ロジックだけを検証する
   - 認証情報がなくても走る単体テストを必須にする（統合テストは別スクリプト）
4. README を書く（設定例・必要な環境変数・権限・失敗時の挙動）
5. ルートの `workspaces` に自動で拾われることを確認（`npm ls -ws`）
6. changesets でパッチを追加し、コアのバージョンは fixed グループの対象外にする（アダプタは独立バージョンでよい）

## 守ること

- **認証情報をログに出さない**。`Redactor` を通す
- **失敗時にコアの run を壊さない**。アダプタのエラーは呼び出し側へ返し、勝手に再試行しない（リトライはコアの責務）
- **人間の判断を代行しない**。承認アダプタは「人間が押した結果」だけを返す。自動承認は明示的な設定がある場合のみ
- **外部への送信内容を最小化する**。Spec を Issue に起票する場合も、原文や個人情報を含めない（`provenance` と Spec のみ）

## 予定しているアダプタ

| パッケージ | ポート | 用途 |
|---|---|---|
| `@kuroko/adapter-slack` | `HumanGateHandler` | ゲートを Slack のボタンで承認。期限・リマインド付き |
| `@kuroko/adapter-github` | `SpecExporter` | 承認済み Spec を GitHub Issue に起票（ラベル・マイルストーン対応） |
| `@kuroko/adapter-store-redis` | `RunStore` | 複数プロセスで `resume` するための永続化 |
| `@kuroko/adapter-store-postgres` | `RunStore` | 監査ログを含めた長期保存 |

いずれも Phase 3 以降。まずはコアと CLI を完成させる。
