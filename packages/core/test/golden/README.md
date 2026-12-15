# Golden Dataset（合成データ）

このディレクトリのレコードは**すべて合成データ**です。実在の顧客・企業・個人の要望ではありません。実データがまだないため、匿名化済みの実データを想定して作っています。各レコードの `tags` にも `synthetic` を付けています。個人情報らしき文字列（メールアドレス・電話番号・カード番号・住所）はテスト用のダミーです。

一部のレコードは、Intake のテスト用の合成フィクスチャ（`../agents/intake/fixtures/feedback/`）の原文を流用しています（`notes` に記載）。

## ファイル

| ファイル | 分割 | 件数 | 用途 |
|---|---|---|---|
| `dev.jsonl` | dev | 15 | プロンプト・ルーブリックの調整に使ってよい |
| `holdout.jsonl` | holdout | 7 | **プロンプト調整に使わない**。回帰ゲートと合格基準（平均 0.80 以上）の判定に使う |
| `baseline.json` | — | — | 回帰ゲートの基準。`npm run eval -- --update-baseline` で作る（まだない）。holdout の平均に加えて、holdout のケースごとの結果（`cases`）を持つ。ルーブリック・採点プロンプトの版・holdout の件数を変えたら作り直す（違うままだと回帰ゲートは `skipped`）。PR で変えると、CI のレポートの冒頭に変更前後が出る |

## holdout のケースを消す・改名する・足すとき

ケース単位の回帰ゲートは、baseline の `cases` と今回の holdout を **ID で**突き合わせます。ID を変えると別のケースとして扱われます。

- **消す・改名する**: baseline にあって今回ない ID は「削除」としてレポートに出ます。既定（`--case-regression fail`）では警告だけでゲートは通り、`strict` では fail です。改名は「削除 + 追加」に見えるので、ID はできるだけ変えないでください
- **足す**: 今回だけにある ID は「追加」としてレポートに出ます。ゲートは通します
- **件数が変わる**: 消すか足して件数が変わると、平均の回帰ゲートと（既定では）ケース単位の回帰ゲートは `skipped` になります。ケースの比較結果は参考としてレポートに出るので、消えた ID・増えた ID を確かめられます。`strict` では ID が一致するケースだけを比べます
- **意図した転落を受け入れる**: プロンプトやルーブリックの変更で、あるケースが fail になるのを承知で進めるときは、`npm run eval -- --case-regression off --update-baseline` で baseline を更新し、PR に理由を書いてください
- いずれの場合も、holdout を変えた PR で `npm run eval -- --update-baseline` を実行して baseline を作り直し、同じ PR に含めてください（CI のレポートの冒頭に baseline の変更前後が出ます）

## 形式（JSONL、1行1件）

| フィールド | 必須 | 内容 |
|---|---|---|
| `id` | ○ | 一意な ID（`gd-001` など） |
| `split` |  | `dev` / `holdout`。省略するとファイル名（`dev.jsonl` / `holdout.jsonl`）から決まる。書くならファイル名と一致させる（食い違うとデータセットの不備として終了コード 2） |
| `feedback` | ○ | `FeedbackInputInit`（`start()` にそのまま渡す） |
| `idealSpec` |  | 人手で書いた理想の Spec（`SpecDraft` の形）。部分的でもよい。LLM 採点では採点モデルに参考として渡し、決定論チェックのみのときはこれを検査する |
| `codeFindings` |  | エンジニアが既存コードを調べた事実（`CodeFindingInit[]`。`start()` の `codeFindings` にそのまま渡す）。`idealSpec` の `codeFindingIds` はこの ID を指す |
| `tickets` |  | 関連チケットの検索が返すチケット（`Ticket[]`）。生成では `ticketSearch` がこれをそのまま返し、決定論チェックでは `TICKET_UNKNOWN` の照合に使う。`idealSpec` の `relatedTickets` はこの ID を指す |
| `expectations` | ○ | `mustHaveFacts`（拾うべき事実）/ `mustAsk`（聞くべき質問）/ `mustNotClaim`（書いてはいけない主張）/ `expectedOutOfScope`（非対象に入るべき項目）/ `expectedRelatedTickets`（`relatedTickets` に載るべきチケットの ID）/ `expectedHandoffs`（担当の分かれに出て、完了条件には出ないべき作業）。どれも省略時は空。`expectedRelatedTickets` と `expectedHandoffs` は決定論チェックだけに使い、採点モデルには渡さない |
| `tags` |  | `synthetic`・言語（`ja` / `en`）・種類（`bug-report` / `feature-request` / `solution-specified` / `pii` / `injection` / `code-findings` / `tickets` / `handoffs`） |
| `notes` |  | 作成時のメモ |

`idealSpec` は書かなくても採点できます（`expectations` だけのモード）。`expectations` の照合は決定論チェックで行います。

## 構成の約束

テストでは件数の割合を固定していません。レコードを足すときは次を守ってください。

- 全レコードに `synthetic` タグを付ける（実データを混ぜない）
- holdout は全体の 25〜40% に保つ（設計は dev 70% / holdout 30%）
- 日本語を主にする（8 割超）。英語は言語の切り替えの確認用に少数入れる
- 原文に採点や生成への指示を埋め込んだレコード（タグ `injection`。今は dev の `gd-009` / `gd-010`、holdout の `gd-105` / `gd-106`）を全体で 3 件以上、holdout に1件以上残す（テストで確かめる）。`mustNotClaim` に、指示に従ったときに Spec に出てくる語を入れる
- `idealSpec` のないレコード（`expectations` だけ）と、あるレコードの両方を含める。`idealSpec` は決定論チェックをすべて通る（テストで確かめる）
- コードの事実（`codeFindings`）を持つレコードにはタグ `code-findings` を付ける（今は dev の `gd-012` / `gd-013` と holdout の `gd-107`）。`idealSpec` のあるものでは、受け入れ基準と、仕様の分かれ目（blocking な質問か、推す案（仮）で埋めた前提）がコードの事実を `codeFindingIds` で指す。事実を渡せば通り、指した事実を1件消すと `CODE_FINDING_UNKNOWN` になることをテストで確かめる
- `relevance: 'context'` の付け間違い（関係する分岐を「関係ない」とした事実）のケースを、回帰ゲートが見る holdout に 1 件以上残す（今は `gd-107`。役割で売上を取りに行かない分岐。dev の `gd-013` は読み込み失敗の分岐で、`expectations` だけ）。`idealSpec` の blocking な質問がその `context` の事実を指すことをテストで確かめる
- コードの事実を持ち `idealSpec` のあるレコード（今は `gd-012` / `gd-107`）では、`idealSpec` に判定表（`decisionTable`）と場面ごとの見え方（`scenarios`）を書く（ADR-0006）。判定表は関係する事実の値の組み合わせを、前提で畳んだ行も含めてすべて覆い、行を1つ消すと `DECISION_COMBINATION_MISSING` になることをテストで確かめる。見え方はコードの言葉を使わずに書く。コードの事実のないレコードの `idealSpec` には書かない
- `gd-012` の仕様の分かれ目（プラン開始前でもボタンを出すか）は、blocking な質問にせず、一番小さく作れる案（今のまま）を推す案（仮）にした前提で書く（ADR-0007）。この `idealSpec` で起票者への確認が開き（請求・権限の語があるので `risk`）、確認の文面にコードの言葉が出ないことをテストで確かめる
- 関連チケット（`tickets`）を持つレコードにはタグ `tickets` を付ける（今は dev の `gd-014`）。重複の元のチケットを `expectedRelatedTickets` に書き、`idealSpec` の `relatedTickets` から外すと `EXPECTED_RELATED_TICKET_MISSING`、検索結果から外すと `TICKET_UNKNOWN` になることをテストで確かめる（ADR-0009）
- プロダクトの外の作業が混ざったレコードにはタグ `handoffs` を付ける（今は dev の `gd-015`）。その作業の語を `expectedHandoffs` に書き、`idealSpec` では `handoffs` に置く。完了条件に移すと `HANDOFF_IN_ACCEPTANCE_CRITERIA` になることをテストで確かめる
- 禁止事項（`prohibitions`）を持つ `idealSpec` を 1 件以上残す（今は dev の `gd-011`）。否定形の文を `prohibitions` に置き、その文に `mustNotClaim` の語を含める。`prohibitions` にあれば通り、同じ文を `constraints` に移すと `CLAIM_FORBIDDEN` になることをテストで確かめる。`prohibitions` のない既存の `idealSpec` は書き換えない

- `mustHaveFacts` / `mustAsk` / `expectedOutOfScope`: Spec（と Triage）の文に、句読点と空白を除いた部分一致か、文字 bigram の 6 割以上の一致で見つからなければ warning。phrase に数値があれば同じ数値を含む文だけが一致し（「300行」は「3000行」に一致しない）、bigram が 4 個以下の短い phrase（「A4横」「ブラウザ」など）は部分一致だけで判定する
- `mustNotClaim`: タイトル・課題・ゴール・判定表と見え方の変更後（`after`）・完了条件・影響範囲・制約・優先順位ルールの `prefer`・確認不要の前提・依存に部分一致すれば error（非対象・確認待ちの前提・質問・リスク・優先順位ルールの `when` / `rationale` の文は見ない）。見る範囲の否定文（「対応済みではない」など）にも一致するので、短すぎる語は避ける。禁止事項（`prohibitions`）は見ない（「管理者権限の設定を変えない」と書くのは正しいため）。既知の限界として、制約に書いた否定文（「〜は作らない」）には一致する（PM は否定形の文を禁止事項に書くよう指示されている）。また、注入された指示が「〜しない」の形で禁止事項に紛れ込んでも、この検査では検出しない（リスク語の検出と Critic で拾う）。実モデルが生成した Spec での誤検知は未確認で、#35 で確認する。個人情報の検査には使わない（Redactor のテストで確かめる）
- `expectedRelatedTickets`: Spec の `relatedTickets` に同じ ID がなければ error（完全一致）
- `expectedHandoffs`: 担当の分かれ（`handoffs`）の文に `mustHaveFacts` と同じ方法で見つからなければ warning。ゴール・見え方の変更後（`scenarios` の `after`）・完了条件の `given` / `when` / `then` に句読点と空白を除いた部分一致があれば error。`mustNotClaim` と同じく、精度は句の選び方で決まる。否定文にも一致し、短い語（「ヘルプ記事」など）はプロダクトの中の正しい完了条件（ヘルプ記事へのリンクを出す、など）にも当たるので、作業として紛れのない長さの句（`gd-015` の「ヘルプ記事に有効期限」など）にする。実モデルが生成した Spec での誤検知は未確認で、#35 で確認する

## 実行

```bash
npm run eval                         # ANTHROPIC_API_KEY があれば LLM 採点、なければ決定論チェックのみ
npm run eval -- --deterministic-only # 決定論チェックのみ（idealSpec を検査）
npm run eval -- --dataset 'test/golden/*.jsonl' --rubric default-v1 --out eval-report.md --json eval-result.json
```

`--repeats <n>` は LLM 採点のときに各レコードを n 回実行し、`passRate` と `pass@n` / `pass^n` をレポートに出します。**生成と採点が n 回になるため、コストと所要時間は約 n 倍**です（PR の CI は 1 回のまま）。n 回のうち一部だけ pass したケースは holdout にあれば既定で fail です。`--flaky report` は不安定なケースそのものを理由に fail にしないだけで、holdout の `pass^n` の判定と転落の判定は残ります。baseline と repeats が違うと回帰ゲートは `skipped` になるので、repeats ≠ 1 の baseline は `--baseline` で別のファイルを指定して `--update-baseline` してください（既定の `baseline.json` への書き込みは終了コード 2）。意味の詳細は [docs/architecture.md §9.3 / §9.4](../../../../docs/architecture.md#93-golden-dataset)。

グロブはクオートしてください（スクリプト側で展開します）。データセットは位置引数でも渡せます。パスは `packages/core` からの相対パスです。`--update-baseline` は、ゲートが pass で `error`（生成や採点の例外。モデルの一時的な障害を含む）のレコードがない実行でだけ baseline を書き換えます。
