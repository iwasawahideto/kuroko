# @kuroko/cli

`@kuroko/core` を手元で試すための薄い CLI アダプター。顧客要望をファイルか標準入力から渡し、人間ゲートを対話で回して、Spec を JSON / Markdown で出力します。

> **状態（0.0.0）**: 現在動くのは `kuroko --help` / `kuroko --version` と引数の検証だけです。各コマンドは引数が正しければ「未実装」として終了コード 5 で終了します。以下は予定しているコマンドです（実装後にこの README を更新します）。

## インストール

```bash
npm install -g @kuroko/cli
# または
npx @kuroko/cli --help
```

対応 Node.js: 20 以上

## コマンド（予定）

```bash
# ファイルから（対話でゲートを確認）
kuroko spec --in feedback.md --out spec.json --format both

# 標準入力から
cat feedback.txt | kuroko spec --in - --interactive

# 非対話（blocking なゲートがあれば exit 3 で終了）
kuroko spec --in feedback.md --non-interactive

# 推奨選択肢で進める（risk ゲートは必ず確認）
kuroko spec --in feedback.md --yes-recommended

# 既存 Spec の検証・採点
kuroko validate --spec spec.json
kuroko score --spec spec.json
```

| 終了コード | 意味 |
|---|---|
| 0 | 完了（Spec 出力） |
| 2 | 引数・入力の誤り |
| 3 | 人間の判断待ち（非対話モード） |
| 4 | 検証エラー |
| 5 | 実行失敗 |

CLI はコアの公開 API だけを呼びます。判断ロジック・プロンプトはコアにあり、CLI にはありません。

設計の詳細: [docs/architecture.md §6.4](https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md)
