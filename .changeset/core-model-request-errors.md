---
'@wasao/kuroko': minor
---

やり直しても通らないモデルの API のエラーで、run が途中の状態のまま残らないようにした（ADR-0012）。`@wasao/kuroko/adapters/ai-sdk` の `createAiSdkModel` は、`isRetryable` ではない、状態コードを持つ API のエラー（400・401・403・404・413・422 など）を `KurokoError('model_unavailable', message, { retryable: false })` に変換し、コアはやり直さずに run を `failed`（`model_unavailable`。`detail` に状態コードと応答の本文の要約）にする。`KurokoError` に任意の `retryable` を足した（`ModelPort` を自作する場合も、やり直しても通らない失敗はこれで伝える）。`agent.score()` / `scoreSpec` が投げる `model_unavailable` も `retryable: false` を引き継ぐ。400 未満の状態コードを持つ API のエラー（200 の応答の JSON が途中で切れたなど）も、やり直せる `model_unavailable` にする（これまでは例外のまま投げていた）。

**挙動の変更**: 認証のエラー（401・403）も、例外として `start()` から投げず、run を `failed`（`model_unavailable`）で返す。`start()` の例外で `APICallError` を捕まえていた場合は、`status: 'failed'` と `detail` を見るよう変える。

待ち時間は、応答ヘッダの `retry-after-ms` / `retry-after` に加え、応答の本文の `error.details[].retryDelay`（`RetryInfo` の形の `"30s"`。Gemini など）も読む。プロバイダが指定した待ち時間が 60 秒を超えるときは、待たずに run を `failed`（`model_unavailable`）にする（これまではその時間だけ待っていた）。
