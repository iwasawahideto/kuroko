# ADR-0009: 関連チケットを探し、仕様を作らずに片付く依頼は人のゲートで確かめて終え、プロダクトの外の作業は担当の分かれとして出す

- 状態: 採用（#44 で実装）
- 日付: 2026-12-15
- 関連: [architecture.md §3.2](../architecture.md#32-pm-の出力ルール), [architecture.md §4.5](../architecture.md#45-実装pipelinerunnerts), [architecture.md §4.6](../architecture.md#46-中断と再開resume--expire5), [architecture.md §5.6](../architecture.md#56-実行run), [architecture.md §6.2](../architecture.md#62-ポート定義), [architecture.md §8](../architecture.md#8-speclint3境界の強制), [ADR-0003](0003-schema-version-compatibility.md), [ADR-0005](0005-code-findings.md), [ADR-0007](0007-requester-gate.md), [ADR-0008](0008-lighter-spec.md), Issue [#44](https://github.com/iwasawahideto/kuroko/issues/44)

## 文脈

kuroko は届いた依頼をすべて仕様にしていた。実際の窓口に届く依頼には、仕様を作る前に片付くものが混ざる。

- すでに同じ依頼のチケットがある（重複）。進行中のチケットがそのまま片付ける
- 今のプロダクトのまま、設定・ヘルプ・運用の案内で片付く
- 1件の依頼に、プロダクトの変更と、プロダクトの外の作業（記事・ヘルプ・運用・文書）が混ざっている

今のコードでは、重複かどうかを PM が知る手段がない（チケットの置き場所はチームごとに違い、コアは外の I/O を持たない。ADR-0001）。仕様を作らずに終える状態もない。プロダクトの外の作業は、PM が完了条件に入れるか、捨てるかのどちらかになる。完了条件に入れると、エンジニアがコードで満たせない条件が残る。

終え方を表すには、`RunStatus` か `RunResult` の形を変えることになる。[ADR-0003](0003-schema-version-compatibility.md) の基準では、列挙値の追加・必須フィールドの任意化は `schemaVersion` を上げる変更で、`schemaVersion` は全契約で1つなので費用が大きい（ADR-0008 もこれを避けた）。

## 決定

### 1. 関連チケットは任意のポート `TicketSearchPort` で探す

```ts
interface TicketSearchPort {
  search(query: { triage: TriageResult; source: FeedbackSource; signal?: AbortSignal }): Promise<Ticket[]>
}
interface Ticket { id: string; title: string; summary?: string; status?: string }
```

- `ReqPmConfig.ticketSearch` で渡す。渡さなければ探さず、今までと同じ動き
- 呼ぶのは Intake の後・PM の前の1回だけ。渡すのは Triage と出所（`source`）で、原文は渡さない（Intake が抜き出した事実だけで探せる。外のサービスへ原文を流さない）
- 返ったチケットは `Redactor` を通してから（ID は除く）`Tickets`（ID の一意性つき）で検証し、依頼そのもの（`source.id` と同じ ID）を除いて `RunSnapshot.tickets` に保存する。PM と Critic には `tickets_` のデータ境界で渡す
- **検索の失敗で run を失敗させない**。投げた・不正な値を返したときは、警告のログと `stage_completed`（`{ stage: 'ticket_search', outcome: 'failed', reason }`。`reason` は `KurokoError` の `code`・`'error'`・`'invalid_result'`）を残し、探さなかったものとして進む。中断（`signal`）だけは中断理由を投げる。関連チケットは仕様の補助で、なくても仕様は作れるため（`exporter` のような予約ではなく、実際に呼ぶポートの初めての「失敗しても進む」例）
- 成功したら `stage_started` / `stage_completed`（`tickets`: 件数）を残す

### 2. 重複・関連は `Spec.relatedTickets` に載せる

```ts
relatedTickets?: { ticketId: string; relation: 'duplicate' | 'related'; reason: string }[]
```

- 任意のフィールド。PM は検索で見つかったチケットのうち、同じ問題のもの（`duplicate`。元のチケット）と同じ場面の別の問題（`related`）を理由つきで載せる。重複でも仕様の中身は変えない（チームが作ると決めることもあるため）
- 検索で見つからなかった ID は SpecLint の `TICKET_UNKNOWN`（error）。`tickets` を渡したときだけ検査する。チケットが0件（探していない・見つからない）の run では、PM の出力のスキーマから `relatedTickets` を外す（モデルが書いても捨てられ、`TICKET_UNKNOWN` による再生成や失敗は起きない）。`agent.score()` / `specLint()` を単独で呼ぶときは渡さなければ検査しない
- Critic の `unsupported` に「理由がチケットの題・要約に支えられていない関連チケット」を足す

### 3. 仕様を作らずに片付く依頼は、人のゲートで確かめて `cancelled` + `resolution` で終える

PM は、チケットかコードの事実がある run の**最初の草案**でだけ、草案と一緒に見立て `resolution` を出せる（`duplicate` / `in_progress` / `no_change_needed`、一文の理由、根拠のチケット・コードの事実の ID）。見立てを出しても仕様は全部書く。

- パイプラインは見立てを検査し、通らなければ見立てだけを捨てて進む（run を失敗させず、再生成もしない。Critic の根拠のない `alternative` を捨てる ADR-0008 の前例と同じ）。捨てる条件: 理由が空白だけ（`empty_statement`）・200文字を超える（`text_too_long`）・存在しない ID を指す（`unknown_reference`）・根拠の ID が1件もない（`no_reference`）・重複か進行中なのにチケットがない（`no_ticket`）・重複なのに根拠のチケットが草案の `relatedTickets` で `duplicate` としたものと一致しない（`duplicate_mismatch`）。捨てた理由と見立ての全体を PM の `stage_completed` の `droppedResolution` と警告のログに残す
- 最初の草案が事後検証で再生成になるときは、前の出力に見立てを戻して渡す（再生成で見立てが消えないため）
- 通れば、Critic の前に「仕様を作らずに片付くかの確認」のゲート（`decision`、blocking）を開く。選択肢は `resolve`（仕様を作らずに片付ける）と `proceed`（仕様を作って進める）で、**どちらも推奨にしない**。推奨がないので `autoApprove`・`gateTimeout` の自動決定・CLI の `--yes-recommended` では選ばれず、期限を過ぎれば `failed`（`gate_timeout`）。**自動では終えない**（ADR-0007 の起票者への確認と同じ考え方）
- 見立ては `gate_opened` の payload（`resolution`）に残し、決定の適用で読み出す（ゲートは `HumanGate` の形のまま。`gateHistory` と同じく、状態をイベントから読む前例）
- `resolve`: run を `cancelled` にし、`RunSnapshot.resolution` と `RunResult`（`cancelled`）の `resolution` に見立てを、`cancelReason` / `reason` に理由の文を入れる。`run_cancelled` の payload にも `resolution` を残す。`reason` に入るのは、人ではなく PM の書いた文（`reject` では人の書いた文）
- `proceed`: 同じ草案（版はそのまま）を Critic にかけ、以降は今までどおり。`approve` と同じく、以降の改稿で PM に人間の決定として渡さない
- `answer` は `revise` と同じく PM の改稿、`edit` は人間の差し替え、`reject` は今までどおり `resolution` なしの `cancelled`
- 見立てのゲートは、開いた後もゲートを1つ以上開ける余地があるとき（`gatesOpened + 1 < maxHumanGates`）だけ開く。`proceed` の後のレビューのゲートが予算を超えて `gate_budget_exceeded` にならないため。予算の意味（人を止める回数の上限）は変えない
- `onHumanGate` がないか、その余地がないときは、ゲートを開かずに仕様を作って進める（警告のログと、PM の `stage_completed` の `droppedResolution` に `no_human_gate_handler` / `gate_budget`）。見立ては補助で、今までなら仕様を作っていた run を、ハンドラがないことを理由に `failed` にしないため
- 改稿（Critic の指摘・人間の決定を受けた作り直し）では、見立てを求めない。プロンプトに見立ての規則を出さず、出力のスキーマにも `resolution` を入れない（`resolution` を入れたスキーマは最初の草案のときだけ使う）

### 4. プロダクトの外の作業は `Spec.handoffs` に出す

```ts
handoffs?: { id: string /* HO-1 */; statement: string; owner?: string }[]
```

- PM の規則（14）: ゴール・見え方・完了条件はプロダクトそのものの変更だけを書く。記事・ヘルプ・文書の作成や更新、人が行う運用は `handoffs` に書き、渡す先（チーム・役割・別のチケット）は事実に名前があるときだけ `owner` に書く。その作業でしか満たせない完了条件を書かない
- Critic の `scope_creep` に「ゴール・見え方・完了条件に入ったプロダクトの外の作業」を足す
- 業界・会社・言語に依存する固定の語のリスト（「ヘルプ」「記事」などの検出）は持たない。判断はプロンプトでモデルに任せ、Critic で確かめる
- `handoffs` の文はリスク語・境界不明の語の検出（§4.5）に入れない（`outOfScope` と同じく、この変更で作らないもののため）。`TEXT_TOO_LONG`・`TERM_UNDEFINED` の対象には入れる。Markdown では非対象の直後に「担当の分かれ / Handoffs」として出す

### 5. 版

- PM `pm-v6`・Critic `critic-v6`: 事実のない run のプロンプトが変わる（PM の規則 14・ID の一覧、Critic の `scope_creep`）。チケットの節と見立ての規則も同じ版に含む
- 採点プロンプト `judge-v1`・既定ルーブリック `default-v1` の `version: '3'` は変えない。Golden Dataset の新しい期待値（`expectedRelatedTickets` / `expectedHandoffs`）は決定論チェックだけに使い、採点モデルには渡さない（渡すと全レコードの採点プロンプトが変わり、baseline を作り直すことになる）

### 6. Golden Dataset

- `GoldenRecord.tickets`（検索が返すチケット。eval の生成では `ticketSearch` がそのまま返す）と、`expectations.expectedRelatedTickets`（`relatedTickets` に ID がなければ error の `EXPECTED_RELATED_TICKET_MISSING`）・`expectedHandoffs`（`handoffs` に見つからなければ warning の `EXPECTED_HANDOFF_MISSING`、完了条件に部分一致すれば error の `HANDOFF_IN_ACCEPTANCE_CRITERIA`）を足す。どれも任意で、省略時は検査しない
- dev に `gd-014`（重複の元のチケットが Spec に載る）と `gd-015`（ヘルプ記事の作業が完了条件に入らず担当の分かれに出る）を足す。dev 15 件・holdout 7 件で holdout は 31.8%（設計の 30% に最も近い）

## 後方互換

[ADR-0003](0003-schema-version-compatibility.md) に従い、**`schemaVersion` は `'1'` のまま上げない**。足したのはすべて任意のフィールドで、列挙値の追加も既存フィールドの必須・任意の変更もない。

| 場面 | 結果 |
|---|---|
| `relatedTickets` / `handoffs` を持つ Spec を古いライブラリで読む | 通る。`z.object` が未知のキーを捨てるので、2つの項目は消える |
| `tickets` / `resolution` を持つ `RunSnapshot`、`resolution` を持つ `RunResult` を古いライブラリで読む | 通る。`cancelled` の run として読め、`reason`（`cancelReason`）に片付けた理由の文が入っている。消えるのは種類と根拠の ID だけ |
| 古い Spec・run を新しいライブラリで読む | 通る（新しい項目は `undefined`。読み手は `?? []` で扱う） |
| アップグレード前に止まった run を `resume()` する | 改稿は `pm-v6`・Critic は `critic-v6` で行う。見立てのゲートは開かない（最初の草案でだけ開くため） |
| `ticketSearch` を渡さない利用 | 探さない。チケットもコードの事実もない run では、PM のプロンプトは `pm-v6` の規則 14 と ID の一覧（`HO-1`）のほかは今までと同じ。出力のスキーマには任意の `handoffs` が増える（すべての run）。`relatedTickets` はチケットが1件以上ある run でだけ、`resolution` はチケットかコードの事実がある最初の草案でだけ入る |

`cancelled` の意味（人間が仕様を作らずに run を終えた）は変えていない。今までも、重複と分かった依頼は人間が `reject` に理由を書いて `cancelled` にしていた。`resolution` はその理由を構造化したもので、古い読み手は今までの却下と同じものとして読む。

## 結果

良い面:

- 重複・進行中・設定で片付く依頼で、仕様を作る手間と Critic のモデル呼び出しを省ける。終えるかどうかは必ず人が決める
- 片付けた理由が種類・根拠の ID つきで run に残り、集計できる
- エンジニアがコードで満たせない完了条件が減り、プロダクトの外の作業は渡す先つきで仕様に残る
- `schemaVersion` は変わらず、利用側の型（`RunResult` の分岐）も壊れない
- チケットの置き場所（Jira・Linear・GitHub など）に依存せず、ポートで差し替えられる

悪い面・既知の限界:

- 終えた run は `cancelled` で、`completed` ではない。「片付いた」を数えるには `resolution` の有無を見る必要がある。CLI の終了コードも中止と同じ 5
- 見立てを聞くのは最初の草案の後だけ。Critic の指摘や人間の決定で状況が変わっても、もう一度は聞かない。`proceed` を選んだ後に重複だと分かったら `reject` で止める
- 見立てのゲートもゲートの予算（`maxHumanGates`）に数え、開いた後に1つ以上の余地が残るときだけ開く。`maxHumanGates` が 1 なら見立てのゲートは開かない。余地は1つだけ残すので、既定の 3 でも Intake の不足（1）→ 見立て（2）→ レビュー（3）と進んだ run で、その後に起票者への確認のゲートが要れば `gate_budget_exceeded` で `failed` になる（見立てのゲートがなければ開けていた4つ目ではなく、今までも予算を超えれば同じく失敗する）
- `proceed` で Critic にかけるとき、最初の草案の PM の事後検証の warning / info（Critic へのヒント）は渡らない（保存していないため）
- `no_change_needed` の根拠は、チケットかコードの事実の ID まで。設定やヘルプ記事そのものを確かめる手段はなく、本当に片付くかは人がゲートで判断する
- `Resolution.kind` は `z.enum` なので、種類を足すのは `schemaVersion` を上げる変更になる
- プロダクトの外の作業かどうかはモデルの判断に頼る。機械で落とす検査は足していない（Golden Dataset の `expectedHandoffs` で回帰を見る）
- 採点モデルには `tickets` を渡していない。関連チケットの理由が正しいかは Critic と決定論チェック（`TICKET_UNKNOWN`・`EXPECTED_RELATED_TICKET_MISSING`）に頼る
- 実モデルで、見立てを出しすぎないか・出すべきときに出すか、担当の分かれを正しく分けるかは未確認（#35）

## 検討した代替案

| 案 | 採用しなかった理由 |
|---|---|
| `completed` の変種にする（`spec` を任意にし、`resolution` を足す） | 古いライブラリは `completed` に `spec` を必須で求めるので、新しい run を読めない（ADR-0003 では版を上げる変更）。TypeScript の利用側も `result.spec` を `undefined` 込みで扱う必要が出て、コンパイルが壊れる。「完了 = 仕様がある」という意味も変わる |
| `RunStatus` に `resolved` を足す | 列挙値の追加で、古いライブラリは新しい run を読めない。`schemaVersion` を `'2'` に上げると `RunSnapshot`・`EvalBaseline` などすべての契約の読み分けか移行が要る。終了状態の扱い（`isTerminal`・遷移表・CLI・保存のアダプタ）もすべて増える |
| `RunFailureReason` に `resolved` を足して `failed` にする | 列挙値の追加で版を上げる変更。加えて、片付いたことを失敗として数えることになる |
| PM の見立てで自動的に終える | 重複や設定で片付くかの判断を間違えると、作るべき依頼が黙って消える。ADR-0007 と同じく、終える判断は人がする |
| 見立てのゲートで `resolve` を推奨にする | 推奨があると `autoApprove`・期限切れの自動決定・`--yes-recommended` が選び、自動で終わる |
| 見立てを `HumanGate` のフィールドにする | 公開契約（`HumanGate`）が変わり、Slack などのアダプタも見立てを解釈する必要が出る。`contextSummary` と `evidence` で人には伝わり、パイプラインはイベントから読める |
| 見立てが検査を通らなければ再生成する・run を失敗させる | 見立ては補助で、仕様は作れている。見立てのせいで仕様作りを失敗させない |
| `onHumanGate` がなければ他のゲートと同じく `failed`（`no_human_gate_handler`）にする | 今まで仕様を作っていた run が、見立てが出ただけで失敗に変わる。見立てを聞かずに進めるのは、今までの動きに戻るだけ |
| チケットの検索を PM の中で行う（モデルにツールとして渡す） | コアはツールを渡さない（§3.1.1）。モデルが外のサービスに何を送るかを固定できない |
| 検索に原文を渡す | 原文を外のサービスへ流すことになる。Triage の事実で十分に探せる |
| 検索の失敗で run を失敗させる | 関連チケットは補助で、なくても仕様は作れる。外のサービスの障害が仕様作りを止めるのを避ける |
| プロダクトの外の作業を `outOfScope` に入れる | 「今回やらないこと」と「誰かがやること」が混ざる。渡す先（`owner`）も書けない |
| 「ヘルプ」「記事」「マニュアル」などの語のリストで完了条件から外す | 業界・会社・言語に依存し、汎用のライブラリとして誤検知が多い（ヘルプ画面そのものを作る依頼もある）。判断はプロンプトと Critic に任せる |
| `handoffs` に事実の ID（`factIds`）を持たせる | `outOfScope` と同じく、作らないものに根拠の参照を求めると項目が重くなる。依頼の文から分かる |
| 新しい期待値を採点モデルにも渡す | 全レコードの採点プロンプトが変わり、`judge-v1` を上げて baseline を作り直すことになる。ID の一致と部分一致は決定論で足りる |
