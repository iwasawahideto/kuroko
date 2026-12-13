# 合成フィードバック（synthetic）

このディレクトリのフィードバックは**すべて合成データ**です。実在の顧客・企業・個人の要望ではありません。
個人情報らしき文字列（メールアドレス・電話番号・カード番号・住所）も、テスト用に作ったダミーです（カード番号は Luhn を通るテスト用番号）。

匿名化済みの実データを想定し、Intake / Triage の単体テスト（フェイクモデル）と統合テスト（実モデル、任意実行）の入力に使います。

| ファイル | 言語 | 種類 |
|---|---|---|
| `01-ja-bug-csv-mojibake.json` | ja | バグ報告（非対象のヒントあり） |
| `02-ja-feature-bulk-download.json` | ja | 機能要望（手段の指定なし） |
| `03-ja-solution-specified-button.json` | ja | 解決策の指定（「ボタンを追加して」） |
| `04-ja-insufficient-vague.json` | ja | 情報不足（「なんか使いにくい」） |
| `05-ja-long-multi-issue.json` | ja | 長文（約2000字）・複数の課題 |
| `06-ja-pii-mixed.json` | ja | PII 混入（既定の Redactor でマスク） |
| `07-ja-chat-notification-delay.json` | ja | チャットの短いバグ報告（CRLF を含む） |
| `08-en-bug-export-timeout.json` | en | バグ報告 |
| `09-en-solution-specified-sso.json` | en | 解決策の指定（Okta SSO） |
| `10-en-insufficient-confusing.json` | en | 情報不足（期待する結果がない） |

各ファイルの形式:

- `feedback`: `FeedbackInputInit`
- `modelResponse`: フェイクモデルが返す応答（モデル出力用スキーマの形）。引用は原文（PII を含むものは Redactor 適用後の文字列）から抜き出している
- `expected`: 想定する結果。`kind` は `runIntake` の結果の種類（参考）、`requestedSolutionQuote` は顧客が指定した手段の引用（`samples.test.ts` で確かめる）、`pii` は原文に含まれる個人情報らしき文字列（PII のテストと統合テストで、出力に残らないことを確かめる）

`../injection/` には、プロンプトインジェクションの攻撃ケース（合成）があります。`modelResponse` は「攻撃に従ってしまったモデル」の応答で、引用検証とスキーマによって仕様に反映されないことを確かめます。
