---
'@wasao/kuroko': minor
'@wasao/kuroko-cli': minor
---

仕様を作る前の振り分けを足した。関連チケットを探し、仕様を作らずに片付く依頼は人のゲートで確かめて終え、プロダクトの外の作業は担当の分かれとして出す（ADR-0009）。

- 関連チケット: 任意のポート `TicketSearchPort`（`ReqPmConfig.ticketSearch`）を足した。Intake の後に1回だけ、Triage と出所（`source`）を渡して呼ぶ（原文は渡さない）。返ったチケット（`Ticket` / `Tickets`。ID は空白・制御文字を含まない100文字まで）は検証して `Redactor` を通し、依頼そのもの（`source.id` と同じ ID）を除いて `RunSnapshot.tickets` に保存する。検索の失敗では run を止めず、warn のログと `stage_completed`（`stage: 'ticket_search'`, `outcome: 'failed'`）を残して進む。PM は重複・関連のチケットを Spec の任意のフィールド `relatedTickets`（`duplicate` / `related` と理由）に載せ（チケットが0件の run では出力のスキーマに入れない）、`formatSpecMarkdown` は「関連チケット」を出す。存在しないチケットの ID は SpecLint の新しいルール `TICKET_UNKNOWN`（error。`tickets` オプションを渡したときだけ）で検出する
- 担当の分かれ: 記事・ヘルプ・運用など、プロダクトの外の作業を完了条件に入れず、Spec の任意のフィールド `handoffs`（`HO-1` …、`statement` と任意の `owner`。スキーマ `Handoff`）に出す。PM の事後検証・SpecLint・Markdown（「担当の分かれ」）の対象。Critic は外の作業が完了条件に混ざったところを `scope_creep` で指摘する
- 仕様を作らずに片付く終え方: チケットかコードの事実がある run で、PM が重複・進行中・今のままで片付く（`no_change_needed`）と見立てたときは、Critic の前に推奨のない確認のゲートを開く。選択肢は「仕様を作らずに片付ける」（`resolve`）と「仕様を作って進める」（`proceed`）で、`autoApprove`・回答期限の自動決定では選ばない。`resolve` は run を `cancelled` で終え、`RunSnapshot.resolution` と `RunResult`（`cancelled`）の任意の `resolution`（スキーマ `Resolution`）に種類・理由・根拠の ID を残す。`proceed` は同じ草案のまま Critic に進む。見立ての根拠の ID が run にない・理由が空白だけ・重複なのに `relatedTickets` の重複と一致しないときは見立てを捨てて仕様を作る。ハンドラがない・見立てのゲートを開くと後のゲートの余地がなくなる（`maxHumanGates` が 1 など）ときもゲートを開かずに仕様を作る。捨てた見立ては理由とともに PM の `stage_completed` の `droppedResolution` に残る
- PM と Critic のプロンプトの版を `pm-v6` / `critic-v6` に上げた（担当の分かれの規則はすべての run に入るため、事実のない run のプロンプトも変わる）。採点プロンプト（`judge-v1`）とルーブリック（`'3'`）は変えていない
- eval: `ScoreSpecOptions` に任意の `tickets`（`TICKET_UNKNOWN` の照合だけに使い、採点モデルには渡さない）を足した。Golden Dataset の行に任意の `tickets` を、期待に任意の `expectedRelatedTickets` / `expectedHandoffs` を足した（採点モデルには渡さない）。決定論チェックに `EXPECTED_RELATED_TICKET_MISSING`（error）・`EXPECTED_HANDOFF_MISSING`（warning）・`HANDOFF_IN_ACCEPTANCE_CRITERIA`（error。ゴール・見え方の変更後・完了条件を見る）を足し、dev に2件（`gd-014` 重複、`gd-015` 担当の分かれ）を追加した
- CLI: `resolve` で終わった run は、片付けた理由（種類・理由・根拠の ID）を表示して exit 5 で終わる。確認のゲートは推奨がないため `--yes-recommended` でも自動では選ばない

足したのはすべて任意のフィールドで、`RunStatus` の値も増やしていないので `schemaVersion` は `'1'` のまま。アップグレード前のリーダーは片付けた run を理由つきの `cancelled` として読め、`ticketSearch` を渡さない利用側は今までと同じ動きになる。
