# ADR-0012: やり直しても通らないモデルの API のエラーは、やり直さずに run を `failed`（`model_unavailable`）にする

- 状態: 採用（#70 で実装）
- 日付: 2026-12-15
- 関連: [architecture.md §6.1](../architecture.md#61-ファサード), [architecture.md §6.2](../architecture.md#62-ポート定義), [architecture.md §6.3](../architecture.md#63-アダプタ), [architecture.md §11](../architecture.md#11-失敗モードとリトライ), [ADR-0003](0003-schema-version-compatibility.md), [ADR-0011](0011-code-research-port.md), Issue [#70](https://github.com/iwasawahideto/kuroko/issues/70)

## 文脈

`ModelPort` の失敗は、一時的な失敗（`model_unavailable`。コアがバックオフでやり直す）と出力の不正（`invalid_model_output`。コアが1回だけ修復する）の2つだけを `KurokoError` で伝え、それ以外の例外はそのまま投げる契約だった。ai-sdk アダプタは `isRetryable === true` のエラーだけを `model_unavailable` にしていた。

Gemini（`@ai-sdk/google`）で動かすと、次の2つが起きた。

- 大きい・入れ子の深いスキーマを `400 INVALID_ARGUMENT` で断られる。このエラーは変換されずに `start()` から投げられ、run は `drafting` などの途中の状態で残る。利用側が `cancel()` で片付ける必要がある。認証のエラー（401・403）も同じく途中で残る
- 429 の待ち時間を、ヘッダではなく応答の本文（`google.rpc.RetryInfo` の `retryDelay`。例: `"30s"`）で返す。アダプタはヘッダしか読まないので、1・2・4 秒でやり直して終わる

あわせて、コアはプロバイダが指定した待ち時間をそのまま待っていた。1 日の上限に達したときのように長い待ち時間が返ると、`start()` がその間戻らない。

## 決定

### 1. ai-sdk アダプタは、API のエラーを ai の `isRetryable` と状態コードの有無で分ける

| エラー | 変換 |
|---|---|
| `isRetryable === true`（ai@7 の既定は 408・409・429・5xx と接続の失敗。プロバイダが上書きする）か `TimeoutError` | `model_unavailable`。待ち時間が分かれば `retryAfterMs` |
| それ以外で、400 以上の数値の `statusCode` を持つ `Error`（`APICallError`・ゲートウェイの `GatewayError`。400・401・403・404・413・422 など） | `model_unavailable` に `retryable: false` を添える。`message`（run の `detail`）は `HTTP <状態コード>: <message>` と、応答の本文の先頭 500 文字（JSON なら空白を詰める） |
| それ以外で、400 未満の `statusCode` を持つ `Error`（200 の応答の JSON が途中で切れた・本文を読む途中で接続が切れた、302 など） | `model_unavailable`（やり直せる）。本文はモデルの出力やリダイレクト先の文面なので `message` に入れない |
| 状態コードのない例外（設定の誤りや実装のバグなど） | そのまま投げる |

状態コードの一覧で分けず `isRetryable` を使うのは、どれをやり直せるかをプロバイダが一番よく知っているから（例: 使用量の上限を超えた 429 を、やり直せないとするプロバイダがある）。`isRetryable` を偽にした API のエラーは、状態コードによらずやり直さない。

### 2. 要求の誤りでは、やり直さずに `failed`（`model_unavailable`）にする

`RunFailureReason` は足さない（列挙値の追加は ADR-0003 で版を上げる変更）。既存の値のうち、`invalid_model_output` は「モデルの出力が不正」で、要求を断られた（出力がない）場合と意味が合わず、修復リトライの対象にもなる。`model_unavailable` は「モデルを使えなかった」で、要求を断られた場合もそのまま当てはまる。何が起きたかは `detail` の状態コードと本文で分かる。

`model_unavailable` の意味は「一時的に使えない」から「使えなかった（やり直しても通らない場合を含む）」に広がり、ADR-0003 の「同じフィールドの意味を変える」に近い。それでも版は上げない。値も型も変わらず古いライブラリが新しい run をそのまま読めるうえ、どちらの意味でも利用者がすること（`detail` を見て、直すか後でやり直す）は同じだから。

### 3. 認証のエラー（401・403）も `failed` にする（投げ直さない）

| 案 | 良い面 | 悪い面 |
|---|---|---|
| そのまま投げ直す（今まで） | 設定の誤りが例外としてすぐ分かる | run が途中の状態で残り、利用側が `cancel()` で片付ける必要がある |
| `failed` にする（採用） | run が途中で残らない（#44・#56 と同じ「外から来たもので run を途中に残さない」方針）。`CodeResearchPort` の失敗とも扱いがそろう | 例外ではなく戻り値で分かるので、`status` を見ない利用者は気づきにくい |

`start()` は `failed` を戻り値で返し、`detail` に `HTTP 401: ...` が入るので、設定の誤りにはすぐ気づける。要求の誤りと同じ扱いになるので、アダプタの中で認証のエラーを別に分ける分岐は作らない。`start()` から `APICallError` を捕まえていた利用者には挙動の変更になる（changeset は minor）。

### 4. `ModelPort` の契約: `KurokoError` の `retryable`

`KurokoError` に任意の `retryable` を足す。`model_unavailable` で `retryable: false` なら、コアはやり直さずに `failed`（`model_unavailable`）にする。`ModelPort` を自作する場合も、やり直しても通らない失敗はこれで伝える。`CodeResearchPort` はもともとやり直さないので、`retryable` を見ない。

### 5. 待ち時間は、ヘッダと本文の両方から読み、上限を超えたら待たずに失敗にする

- アダプタは `retry-after-ms`、`retry-after`（秒数か HTTP 日付）、応答の本文の `error.details[].retryDelay` の順に読み、最初に読めたものを `retryAfterMs` にする。本文は特定の会社に寄せず、AIP-193 の `RetryInfo` の形（`error.details` の配列の要素に、`"<秒>s"` の形の `retryDelay`）で判定する。JSON として読めない・形が違うときは無視して、コアの既定の間隔にする
- コアは、待つ時間（バックオフと `retryAfterMs` の長い方）が上限 `MAX_RETRY_DELAY_MS`（60 秒）を超えるなら、待たずに `failed`（`model_unavailable`）にする。`detail` に指定された待ち時間を書く

上限まで待ってからやり直す案は採らない。プロバイダが「この時間までは受け付けない」と言っているので、早くやり直しても同じ 429 になり、上限の枠も使う。60 秒は、1 分あたりの上限の待ち時間（Gemini の `retryDelay` など）が収まる長さで、これを超えるのは 1 日の上限のように、`start()` の中で待つべきでないものと考える。

## 結果

良い面:

- やり直しても通らない API のエラーでも、run が `failed` で閉じる。利用側が途中の run を片付けなくてよい
- Gemini の 429 で、指定された時間だけ待ってからやり直す
- `start()` が長い待ち時間で止まらない（1 回の待ちは 60 秒まで）

悪い面:

- 認証のエラーが例外として出なくなる。`start()` の例外で設定の誤りを見つけていた利用者は、`status: 'failed'` と `detail` を見るよう変える必要がある
- 上限は固定で、利用者は変えられない。必要になったら設定にする
- 本文の先頭 500 文字を `detail` に入れて保存する。プロバイダのエラーの本文は普通は要求の内容を含まないが、含むプロバイダでは、その一部が run に残る

## 検討した代替案

| 案 | 採用しなかった理由 |
|---|---|
| `RunFailureReason` に `model_request_rejected` などを足す | 列挙値の追加で、古いライブラリが新しい run を読めなくなる（ADR-0003 で版を上げる変更）。`model_unavailable` と `detail` で意味が足りる |
| `KurokoErrorCode` に要求の誤り用の値を足す | 外へは `model_unavailable` として返すので、コードを分けても run からは見分けられない。`retryable` を足すほうが、`ModelPort` の契約に足すものが小さい |
| `RunResult` の `failed` に `retryable?: boolean` を足す | 検討して足さなかった。今は `detail` で見分けられる。必要になったら任意フィールドとして足せる（ADR-0003 で版を上げない変更） |
| 状態コードの一覧（400・404・413・422 など）でやり直すかを決める | プロバイダが `isRetryable` で上書きした判断（使用量の上限の 429 など）を失う。一覧にない状態コードの扱いも決める必要がある |
| 状態コードのない例外も `failed` にする | 実装のバグや設定の誤り（ai の `UnsupportedFunctionalityError` など）まで run の失敗に隠れる。外から来たもの（API の応答）だけを `failed` にする |
| 上限を超えたら上限まで待ってやり直す | 指定より早くやり直しても同じ 429 になり、上限の枠を使う |
| 本文の `retryDelay` を `@type` が `google.rpc.RetryInfo` のときだけ読む | 特定の会社に寄せることになる。同じ形を使う API（AIP-193 に従うもの）にも効くよう、形だけで判定する |
