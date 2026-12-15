# ADR-0011: 既存コードを調べるポート（CodeResearchPort）を Intake の後に1回呼び、調べ損ねたら run を失敗にする

- 状態: 採用（#56 で実装）
- 日付: 2026-12-15
- 関連: [architecture.md §4.5](../architecture.md#45-実装pipelinerunnerts), [architecture.md §4.6](../architecture.md#46-中断と再開resume--expire5), [architecture.md §6.2](../architecture.md#62-ポート定義), [architecture.md §10.1](../architecture.md#101-何がどこへ送られるか), [architecture.md §11](../architecture.md#11-失敗モードとリトライ), [ADR-0001](0001-framework-agnostic-core-with-di.md), [ADR-0003](0003-schema-version-compatibility.md), [ADR-0005](0005-code-findings.md), [ADR-0009](0009-intake-triage.md), Issue [#56](https://github.com/iwasawahideto/kuroko/issues/56), [#40](https://github.com/iwasawahideto/kuroko/issues/40)

## 文脈

[ADR-0005](0005-code-findings.md) の第一段階では、調べ終わったコードの事実（`CodeFinding`）を `start({ feedback, codeFindings })` で受け取るだけにした。調べるのは人か、ツールを持つ別のエージェントで、利用側が `start()` の前に呼んでおく必要がある。

第二段階では、利用側がツールを持つエージェントをポートとして注入し、コアが Intake の後に呼んで `codeFindings` を埋める。コアはファイルを読まず、特定の SDK にも依存しない（ADR-0001）ので、調べ方はポートの実装に任せる。決めることは次のとおり。

- ポートの形と、渡すもの
- 呼ぶ時機と、呼ばない条件
- 関連チケットの検索（[ADR-0009](0009-intake-triage.md) の `TicketSearchPort`）との順番
- 失敗の扱い。`TicketSearchPort` は「失敗しても run を止めない」にしている
- アップグレード前に保存した run を `resume()` したときの呼ばれ方

## 決定

### 1. ポートの形と渡すもの

```ts
interface CodeResearchQuery { runId: string; triage: TriageResult; signal?: AbortSignal }
interface CodeResearchPort { research(query: CodeResearchQuery): Promise<CodeFindingInit[]> }
```

- `ReqPmConfig.codeResearch` で渡す。渡さなければ呼ばず、今までと同じ動き
- 戻り値は `start()` の `codeFindings` と同じ `CodeFindingInit[]`。契約（`CodeFinding`）と保存先（`RunSnapshot.codeFindings`）は ADR-0005 のまま使い回す
- 渡すのは `runId`・`triage`（複製。書き換えても run には影響しない）・`signal` だけ。原文・`source`・`meta` は渡さない（`SpecExporter` と同じ考え方）。`triage` は Redactor を通した原文から Intake が抜き出した事実（引用を含む）で、調べる範囲を決めるのに足りる。`runId` は、調べる側のログ・作業場所・キャッシュを run に結びつけるのに使う。`source` は `TicketSearchPort` には渡す（依頼そのもののチケットを除くため）が、コードを調べるのには使わない

### 2. 呼ぶ時機と、呼ばない条件

- Intake が `triaged` になった後、PM の前に1回だけ呼ぶ。`insufficient` なら呼ばずに `missing_info` のゲートを開く（聞き返した答えで調べる範囲が変わるため、答えを受けた再 Intake の後に呼ぶ）
- run に `codeFindings` がすでにあれば呼ばない。`start()` で渡した run（`[]` を含む）がこれに当たる。「まだ調べていない」は `snapshot.codeFindings === undefined` だけで判定し、新しいフィールドは足さない
- 調べている間の状態は `drafting`（Intake の後と同じ）。`RunStatus` に値を足すと、列挙値の追加で ADR-0003 の版を上げる変更になる

### 3. 順番は、コードの調査 → 関連チケットの検索 → PM

- コードの調査は失敗で run を止める（§4）。止まりうる段を先に置けば、失敗する run で外のサービス（チケットの検索）を呼ばずに済む
- 仕様の根拠（調べると決めた run では欠かせない）を先に、補助（なくても仕様は作れる）を後に置く
- どちらも相手の結果を入力に取らない（チケットの検索に渡すのは Triage と `source` だけ）。順番で結果は変わらない
- イベントの形をそろえる。どちらも `stage_started`（`{ stage }`）と `stage_completed`（`{ stage, <件数> }`）を残し、ステージ名は `code_research` / `ticket_search`、件数のキーは `codeFindings` / `tickets`

### 4. 調べ損ねたら run を `failed` にする（`TicketSearchPort` と逆）

| 場面 | 扱い |
|---|---|
| `KurokoError('model_unavailable')` を投げた | `failed`（`model_unavailable`）。`detail` は `code research failed: <message>` |
| `KurokoError('invalid_model_output')` を投げた | `failed`（`invalid_model_output`）。`detail` は同上 |
| 返した値が、`Redactor` を通した後の形で `CodeFindings` として不正（ID の重複・`alsoUsedAt.findingId` の参照先がない・伏せ字で必須の文字列が空になったなどを含む） | `failed`（`invalid_model_output`）。`detail` に Zod の issue |
| それ以外の例外（ほかの `code` の `KurokoError` を含む） | そのまま投げる。run は `drafting` のまま残る（`ModelPort` の、`KurokoError` でない例外と同じ） |
| 中断（`signal`） | 中断理由を投げる。run は `drafting` のまま残る |

いずれも、関連チケットの検索と PM は呼ばない。`run_failed` の前に `stage_completed` は残さない（Intake や PM の失敗と同じく、`stage_started` の後に `run_failed` が続く）。

- **コードの事実は仕様の根拠そのもの**: 調べると決めた run で事実なしに進めると、PM は今の動きを原文だけから書く（ADR-0005 の文脈の失敗）。出来た Spec からは、調べて関係する分岐がなかったのか、調べ損ねたのかが読めない
- **関連チケットとは重さが違う**: チケットは重複を指摘する補助で、なくても仕様の中身は変わらない（ADR-0009 で止めないとした理由）
- **`RunFailureReason` を足さない**: 調べる側はモデルを使うエージェントなので、`model_unavailable`（一時的に使えない）と `invalid_model_output`（出力が不正）がそのまま当てはまる。値を足すのは列挙値の追加で、ADR-0003 では版を上げる変更になる
- **コアはやり直さない**: `ModelPort` の失敗にはコアが修復リトライとバックオフをかける（§11）が、コードの調査は1回が長く（ツールを何度も使う）費用も大きい。どこまでやり直すかは調べる側が知っているので、ポートの中で決める。`retryAfterMs` も見ない。検証エラーを添えて作り直させる口もポートにはない
- **調べられなくても進めたい利用者は `[]` を返す**: ポートの中で例外を捕まえて `[]` を返せば、事実のない run と同じプロンプトで進む（ADR-0005 §5。`snapshot.codeFindings` は `[]`）。書き方の例は [packages/core/README.md](../../packages/core/README.md#reqpmagent)

### 5. 検証と保存

`start()` の `codeFindings` と同じ扱いにする。`Redactor` を通してから（ID は伏せない）`CodeFindings` で1回だけ検証し、`RunSnapshot.codeFindings` に保存し、PM と Critic に渡す。件数は `stage_completed` の `codeFindings` に残す。`run_started` の `codeFindings`（件数）は、`start()` に渡したときだけ持つ。

### 6. アップグレード前の run と `resume()`

| `resume()` する run | ポートの呼ばれ方 |
|---|---|
| `needs_input` で待っている（ポートのない版・ポートを渡していない agent で作ったものを含む） | 回答で再 Intake して `triaged` になった後、`codeFindings` がなければ1回呼ぶ。`start()` で `codeFindings` を渡した run では呼ばない |
| Intake の後まで進んだ（`awaiting_human`。ポートのない版で作ったものを含む） | 呼ばない。`needs_input` 以外の決定は Intake からやり直さないので、ポートを呼ぶ経路を通らない |
| ポートで調べた後にゲートで止まった | 呼ばない（同じ run で2回調べない） |

Intake の後まで進んだ run では、PM が事実なしで草案を書き、人がゲートでそれを見ている。ここで事実を足すと、草案の根拠（今の動き）が変わり、改稿では判定表が要るようになる（`DECISION_TABLE_MISSING`）など、ゲートで見たものと別の仕様になる。そのため、事実を足すのは PM がまだ動いていない run（`needs_input` から Intake をやり直すもの）だけにする。

### 7. 後方互換と版

[ADR-0003](0003-schema-version-compatibility.md) に従い、**`schemaVersion` は `'1'` のまま上げない**。足したのは `ReqPmConfig` の任意の設定とポートの型だけで、契約・列挙値は変えていない（ステージ名は `payload` の文字列で、列挙値ではない）。

| 場面 | 結果 |
|---|---|
| `codeResearch` を渡さない | 今までと同じ（run・イベント・プロンプト） |
| `start()` に `codeFindings` を渡す | ポートを渡していても呼ばない。#40 と同じ動き |
| ポートが `[]` を返す | PM / Critic のプロンプトは事実のない run と同じ |
| プロンプトの版 | `pm-v7`・`critic-v6`・`judge-v1`、既定ルーブリック `default-v1` の `version: '3'` のまま。事実の節と規則は ADR-0005 のものをそのまま使い、文言を変えていない |
| 新しい run を古いライブラリで読む | 通る。`code_research` のイベントは `payload` が違うだけの `stage_started` / `stage_completed` |

## 結果

良い面:

- 利用側は `start()` の前に調べる処理を組まなくてよい。Intake の Triage（伏せ字の後の事実）を使って調べる範囲を決められる
- 調べ損ねた run は止まるので、根拠のない「今の動き」を書いた Spec ができない
- 契約・保存先・プロンプトは ADR-0005 のままで、`start({ codeFindings })` の利用者は何も変わらない

悪い面・既知の限界:

- 調べる側の障害で run が `failed` になる（関連チケットの検索とは扱いが違う）。`failed` は終了状態で `resume()` できないので、`start()` からやり直す。進めたいなら利用者が `[]` で包む
- `[]` で包むと、「調べられなかった」と「関係する分岐がなかった」は run からは区別できない（利用者のログに頼る）
- コアはやり直さないので、一時的な失敗でもポートの中でやり直さなければ `failed` になる
- 失敗した run の `attempts.pm` は 1 になる（Intake の直後に数えるため。PM は呼んでいない。関連チケットの検索と同じ位置）
- 調べるのは Intake の後の1回だけ。Critic の指摘や `awaiting_human` での回答で範囲が変わっても調べ直さない
- 事実の正しさはコアでは確かめられない（ADR-0005 と同じ）。調べる側には [docs/code-research.md](../code-research.md) の手順を渡す
- Golden Dataset と eval は `start({ codeFindings })` で事実を渡し、ポートは使わない。ポートの呼ばれ方は単体テストだけで固定している

## 検討した代替案

| 案 | 採用しなかった理由 |
|---|---|
| 調べ損ねても進める（`TicketSearchPort` と同じ） | 事実なしで「今の動き」を書いた Spec ができ、調べた上で事実がなかった Spec と見分けがつかない。進めたい利用者は `[]` を返せば同じことができる |
| `RunFailureReason` に `code_research_failed` などを足す | 列挙値の追加で、古いライブラリが新しい run を読めなくなる（ADR-0003 で版を上げる変更）。既存の `model_unavailable` / `invalid_model_output` で意味が足りる |
| `model_unavailable` をコアがバックオフでやり直す（`generateStructured` と同じ） | 1回が長く費用も大きい。やり直しの回数・待ち方は調べる側が知っている |
| 関連チケットの検索を先に呼ぶ | 調べ損ねて止まる run で、外のサービスを無駄に呼ぶ。根拠より補助が先になる |
| 関連チケットの検索と並行して呼ぶ | イベントの並びが実行ごとに変わる。調べ損ねたときに検索を取り消す手段がない。短くなる時間は、調べる時間に比べて小さい |
| 原文や `source` も渡す | 原文を外へ流すことになる。調べる範囲は Triage で決められる |
| Intake が `insufficient` のときも呼ぶ | 不完全な Triage は保存しない（§4.5）。聞き返した答えで範囲が変わり、調べ直しになる |
| Intake の後まで進んだ run も、`resume()` で事実がなければ調べる | PM が事実なしで書いた草案を人がすでに見ている。事実を足すと、ゲートで見たものと別の仕様になる（§6） |
| `RunStatus` に `researching` を足す | 列挙値の追加。調べている間は `drafting` で足りる（関連チケットの検索と同じ） |
| ADR-0005 を書き換えるだけにする | 順番・失敗の扱い・やり直し・`resume()` の扱いなど、ADR-0005 にない判断が多い。ADR-0005 の §3 からこの ADR を指す |
