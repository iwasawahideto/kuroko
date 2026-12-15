---
'@kuroko/core': minor
---

既存コードを調べるポート `CodeResearchPort`（`ReqPmConfig.codeResearch`。型 `CodeResearchQuery` も公開）を足した（ADR-0011）。Intake が事実を抜き出した後、関連チケットの検索と PM の前に1回だけ `research({ runId, triage, signal? })` を呼び（原文・`source`・`meta` は渡さない）、返ったコードの事実（`CodeFindingInit[]`）を `start()` の `codeFindings` と同じく検証して `Redactor` を通し、`RunSnapshot.codeFindings` に保存する（`stage_started` / `stage_completed` の `{ stage: 'code_research', codeFindings }`）。

- `start()` に `codeFindings`（`[]` を含む）を渡した run では呼ばない。`needs_input` のゲートに回答して Intake をやり直した run では、その後に呼ぶ。Intake の後まで進んだ run を `resume()` しても呼ばない
- `KurokoError('model_unavailable' | 'invalid_model_output')` を投げるか不正な事実を返すと、コアはやり直さずに run を `failed`（同じ理由）にする。それ以外の例外はそのまま投げる。調べられなくても進めたいときは `[]` を返す（事実のない run と同じプロンプトで進む）
- `codeResearch` を渡さない利用と、`start()` に `codeFindings` を渡す利用は今までと同じ動き。契約・`schemaVersion`・プロンプトの版は変えていない
