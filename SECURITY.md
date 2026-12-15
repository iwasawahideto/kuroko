# セキュリティポリシー

kuroko は、顧客の生の声（個人情報を含みうるテキスト）を受け取り、モデルに渡して Spec を作るライブラリです。脆弱性の報告を歓迎します。

> **English summary**: Please report vulnerabilities privately via [GitHub Security Advisories](https://github.com/iwasawahideto/kuroko/security/advisories/new). Do not open a public issue. Only the latest `0.x` release is supported. We aim to respond within 3 business days. Never attach real customer data or PII to your report; use synthetic data instead.

## 対象バージョン

| バージョン | サポート |
|---|---|
| `0.x` の最新リリース | 対象 |
| `0.x` のそれ以前のリリース | 対象外（最新へ更新してください） |

`1.0.0` 以降の方針は、`1.0.0` のリリース時にこの表を更新して定めます。

対象パッケージは `@wasao/kuroko` と `@wasao/kuroko-cli` です。

## 報告の方法

**公開の Issue・Pull Request・Discussion には書かないでください。**

1. [GitHub Security Advisories の private reporting](https://github.com/iwasawahideto/kuroko/security/advisories/new) から報告してください（リポジトリの **Security** タブ → **Report a vulnerability**）
2. 次の情報があると調査が早く進みます
   - 影響を受けるパッケージとバージョン
   - 脆弱性の種類と影響（例: プロンプトインジェクションで Spec に任意の指示が混入する、PII がログ・保存先・外部送信に残る）
   - 再現手順（最小の入力と設定）
   - 想定される回避策があればその内容

private reporting の画面が表示されない場合は、詳細を書かずに「セキュリティに関する連絡をしたい」という旨だけを Issue に書いてください。非公開の連絡手段を案内します。

### 実データを添付しないでください

このライブラリは顧客データ・個人情報を含む入力を扱います。報告には**実際の顧客の文章・個人情報（氏名・メールアドレス・電話番号・住所・カード番号など）・API キーを含めないでください**。再現には架空のデータ（例: `taro@example.com`、`090-0000-0000`）を使ってください。

誤って実データを送ってしまった場合は、その旨をお知らせください。こちらで該当の内容を削除します。

## 対応の流れ

| 段階 | 目安 |
|---|---|
| 受領の連絡（初回応答） | 3営業日以内 |
| 影響の評価と対応方針の連絡 | 初回応答から 10 営業日以内 |
| 修正版のリリース | 深刻度に応じて。重大なものを優先します |

個人が運営しているプロジェクトのため、目安どおりに進まない場合があります。その場合も進捗はお知らせします。

## 修正と開示の方針

- 修正は非公開のまま進め、修正版を npm に公開してから GitHub Security Advisory を公開します（協調的開示）
- 必要に応じて CVE を採番します
- 報告者のクレジットは、希望に応じて Advisory に記載します（匿名も可）
- 報告から 90 日を開示の上限の目安とします。修正が間に合わない場合は、報告者と相談して時期を決めます
- 修正は最新の `0.x` にのみ行います。古いバージョンへのバックポートはしません

## データの扱い

kuroko がモデル・保存先（`RunStore`）・ログ・アダプタへ何を送り、何を送らないかは [docs/architecture.md §10.1](docs/architecture.md#101-何がどこへ送られるか) にまとめています。既定の `Redactor`（`createDefaultRedactor()`）は `redactor` を指定しなければモデルへ送る前に適用され（`redactor: false` で無効）、保存・ログには伏せた後の文面から作ったものだけが残ります（人間の決定の本文などの例外は §10.1）。氏名は伏せません（理由と補い方は [§10.2](docs/architecture.md#102-氏名のマスキング既定の-redactor-では行わない)）。この表と実際の挙動が食い違う場合は、脆弱性として報告してください。

## 対象外

次のものは脆弱性としては扱わず、通常の Issue で受け付けます。

- 利用側のアプリケーションの設定ミス（例: `redactor: false` にした構成や、マスクの足りない独自の `Redactor` を渡した構成で PII が送信される）
- モデル（LLM）提供元のサービス自体の脆弱性
- 依存パッケージの脆弱性で、kuroko の使い方では到達しないもの（Dependabot で追跡しています）
