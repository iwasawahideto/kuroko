---
'@wasao/kuroko': minor
---

既存コードを調べる任意のポート `CodeResearchPort`（`ReqPmConfig.codeResearch`。型 `CodeResearchQuery` も公開）を足した（ADR-0011）。Intake の後・関連チケットの検索と PM の前に1回だけ `research({ runId, triage, signal? })` を呼び（原文は渡さない）、返ったコードの事実を `start()` の `codeFindings` と同じく `RunSnapshot.codeFindings` に保存する。`start()` に `codeFindings` を渡した run では呼ばない。`KurokoError('model_unavailable' | 'invalid_model_output')` を投げるか不正な事実を返すと run は `failed` になり、調べずに進めたいときは `[]` を返す。渡さない利用は今までと同じ動き。

あわせて、関連チケットの検索が返したチケットと `start()` の `codeFindings` も、`Redactor` を通した後の形で1回だけ検証するようにした。伏せ字で形が崩れたとき、関連チケットは探さなかったものとして進み（`invalid_result`）、`start()` の `codeFindings` は run を作らずに `invalid_input` になる（`ZodError` を投げて run を途中の状態に残さない）。ポートに渡す `triage`（と関連チケットの検索の `source`）は複製にした。
