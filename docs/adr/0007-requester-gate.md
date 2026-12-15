# ADR-0007: 仕様の分かれ目は推す案（仮）で埋め、起票者に1往復で確かめる

- 状態: 採用（#42 で実装。直し方の文だけの直しの扱いは #60 で [ADR-0010](0010-revise-rows-confirm.md) に改めた）
- 日付: 2026-12-15
- 関連: [architecture.md §3.2](../architecture.md#32-pm-の出力ルール), [architecture.md §4.5](../architecture.md#45-実装pipelinerunnerts), [architecture.md §4.6](../architecture.md#46-中断と再開resume--expire5), [architecture.md §5.3](../architecture.md#53-spec), [architecture.md §7.1](../architecture.md#71-停止条件ゲートを開く条件), [ADR-0003](0003-schema-version-compatibility.md), [ADR-0005](0005-code-findings.md), [ADR-0006](0006-decision-table.md), Issue [#42](https://github.com/iwasawahideto/kuroko/issues/42), [#43](https://github.com/iwasawahideto/kuroko/issues/43)

## 文脈

ADR-0005 / ADR-0006 で、PM は既存コードを調べた事実（`CodeFinding`）から判定表と場面ごとの見え方を書けるようになった。調べると、依頼の前提と今のコードが食い違う点や、「今の挙動を変えるか」「どこまで広げるか」のような、起票者（ビジネス側）が決める仕様の分かれ目が見つかる（`gd-012` では、ボタンが出ない本当の条件はプラン開始日で、「プラン開始前の契約でもボタンを出すか」を決める必要がある）。

これまでは、分かれ目を blocking な未確定事項（`openQuestions`）にして `missing_info` のゲートで止めていた。この形には次の問題がある。

- 問いが開いたままなので、起票者は選択肢も、それぞれを作る重さも分からないまま答えることになる。答えたあとに PM が作り直し、もう一度確かめるので、往復が増える
- ゲートはエンジニア（ゲートの操作者）向けの文面で、事実の ID やコードの言葉を含む。起票者にそのまま送れない

Issue のコメントで次のことに合意した。

- 順番は「PM の草案（判定表つき）→ Critic → 起票者への1往復」。顧客の事実が足りないとき（`missing_info`）は今までどおり先に聞く
- ゲートは `awaiting_human` の `decision` で、選択肢は「推す案のまま OK」と「行の番号で直す」の2つ
- 起票者に送る文面は、`formatSpecMarkdown` と並ぶ別の整形関数 `formatRequesterConfirmation(spec)` で作る。中身は場面ごとの見え方の表、決めてほしいこと（最大3件。推す案を先頭に）、結びの1文「推す案でよければ OK とだけ返してください。違う場面があれば行の番号で」
- 行の番号での直しは既存の `edit` の決定で受け取る。`resume()` の契約は変えない
- `HumanGate` に `audience`（誰に見せるか）を足さない

決めることは、仮の答えの表し方、ゲートを開く条件と順番、文面の中身、返事ごとの扱い、直した行だけを確かめる方法、後方互換である。

## 決定

### 1. 仮の答えは、`proposal` を持つ確認待ちの前提で表す

```ts
const ProposalAlternative = z.object({
  statement: z.string(),
  effort: z.string(),
  codeFindingIds: z.array(z.string()).optional(),
})

const AssumptionProposal = z.object({
  question: z.string(),
  effort: z.string(),
  alternatives: z.array(ProposalAlternative).min(1).max(3),
})

const Assumption = z.object({
  id: z.string(),
  statement: z.string(),
  source: z.enum(['stated_by_customer', 'stated_by_stakeholder', 'inferred', 'default']),
  riskIfWrong: z.enum(['high', 'medium', 'low']),
  needsConfirmation: z.boolean(),
  codeFindingIds: z.array(z.string()).optional(),
  proposal: AssumptionProposal.optional(),
})
```

- 推す案は前提の `statement` に書き、その根拠のコードの事実を前提の `codeFindingIds` で指す。`proposal` には起票者への問い（`question`）、推す案の作る重さ（`effort`）、ほかの案（`alternatives`。1〜3件。案の文と作る重さ、根拠の事実）を持たせる
- 「仮」の印は、既存の `source: 'inferred'`・`needsConfirmation: true` をそのまま使う（`proposal` があっても `source` が `inferred` でなければ推す案として扱わない）。起票者が OK すると、既存の `approve` と同じく `stated_by_stakeholder`・`needsConfirmation: false` になる。`proposal` は経緯として残す
- こうすると、確定の不変条件（確認待ちの前提があれば確定しない）、`approve` での変換、`autoApprove` と期限切れの自動決定が `inferred` の確認を代わりにしないこと、SpecLint の `ASSUMPTION_UNMARKED` が、どれも手を入れずにそのまま効く
- 推す案は**一番小さく作れる案**にする（条件や分岐を足さない・減らす案を、足す案より先に）。PM のプロンプトの規則で求める
- 作る重さは、ビジネスの言葉で1行。根拠はコードの事実だけで、`alsoUsedAt`（同じ条件を使うほかの場所）があれば「ほかの画面にも効く」と書く。日数や人数は書かない（原文や事実にない単位付きの数値は `NUMBER_UNSOURCED` で落ちる）
- 問い・作る重さ・ほかの案は、PM の事後検証の `TEXT_TOO_LONG`（200文字）と `NUMBER_UNSOURCED`、SpecLint の `TERM_UNDEFINED` の対象にする。ほかの案の `codeFindingIds` は `CODE_FINDING_UNKNOWN` と `traceability.codeFindingIds` の対象にする
- 定数 `PROPOSAL_MAX_ALTERNATIVES = 3`（ほかの案の上限）を `contracts/limits.ts` に置く

### 2. ゲートを開く条件と順番

`reviewGate`（§4.5 の表）の、方針の分岐（1）と blocking な未確定事項（2）の後、ほかの条件より先に判定する。次をすべて満たすときだけ、起票者への確認のゲートを開く。

- run にコードの事実がある（`snapshot.codeFindings` が1件以上）
- 推す案（仮）の前提（`proposal` を持ち `source: 'inferred'`・`needsConfirmation: true`）が1〜3件（`REQUESTER_MAX_DECISIONS = 3`）
- 確認が要る前提がすべて推す案（ほかに確認の要る推測の前提がない）
- 未解決の Critic の指摘がない
- Intake の confidence が低くない（0.6 以上）

| 項目 | 値 |
|---|---|
| `kind` | リスク語（課金・権限など。§4.5 と同じ検出）があれば `risk`、なければ `decision` |
| `blocking` | `true` |
| `title` | 起票者への確認（場面ごとの見え方と決めてほしいこと） |
| `contextSummary` | 分かれ目の件数と、リスク語・範囲の語・数値の目標値のない目標（件数だけ）があればその理由。ID は書かない |
| `question` | 起票者の返事はどちらですか？（行の番号は場面ごとの見え方の並び順で、1 は最初の見え方）。行の番号の意味を、「行の番号で直す」の決定と一緒に PM へ渡すため |
| 選択肢 | `approve`「推す案のまま OK」（推奨）/ `revise_rows`「行の番号で直す」 |
| `evidence` | 今までどおり `traceability.factIds` |

- 条件を満たさなければ、今までどおりのゲート（`decision` などの `approve` / `revise`）になる。起票者に聞く前に、エンジニアが片づけるべきもの（推測の前提、Critic の指摘、低い確からしさ）を残さないため
- ただし草案に推す案（`proposal` を持つ確認待ちの前提。`source` を問わない）があれば、そのゲートでは `approve` を推奨にしない（未解決の指摘か低い確からしさがあれば `revise`、なければ推奨なし）。`approve` を選ぶと推す案も起票者に聞かずに確定するため。`contextSummary` には操作者向けに「推す案（仮）の前提（ID）は起票者が決める。ほかの前提や指摘を片づけると起票者への確認に進む」を、`approve` の帰結には「推す案（仮）も起票者に聞かずに確定する」を出す
- ゲートは選択肢の ID（`revise_rows`）で見分ける（`isRequesterGate(gate)`。方針の分岐を `branch:` の接頭辞で見分けるのと同じ）。`HumanGate` の契約は変えず、`audience` も足さない
- 起票者への確認のゲートは、`kind` によらず自動では決めない。`autoApprove`（CLI の `--yes-recommended` も使う）と期限切れの自動決定（`withTimeout`）がゲートの種類（`isRequesterGate`）で除き、`checkGateQuality()` も自動の決定を持つ起票者への確認のゲートを実装の誤りとして落とす。推す案の前提が `inferred` で確認待ちであること（`approveNeedsHuman`）に頼らない。起票者の返事は必ず人間が送る

### 3. 起票者に送る文面（`formatRequesterConfirmation`）

```ts
export function formatRequesterConfirmation(
  spec: Spec | SpecDraft,
  options?: { language?: 'ja' | 'en' },
): string
```

- 「場面ごとの見え方」の表（行 / 誰が / どの場面で / 今 / 変更後）。行は `scenarios` の並び順に 1 から番号を振り、変えない場面は「変えない」と書く。起票者の言う「行の番号」はこの番号（`scenarios` の n 番目）
- 「決めてほしいこと」: 推す案（仮）の前提ごとに、番号つきの問い、「推す案（仮）: 推す案（作る重さ: …）」、「ほかの案: …（作る重さ: …）」
- 結び: 「推す案でよければ OK とだけ返してください。」と、見え方があれば「違う場面があれば行の番号で教えてください。」。推す案がなければ「この見え方でよければ OK とだけ返してください。」
- ID（`SC-1`・`A1`・`K1`）、ファイルの場所（`path:line`）、コードの識別子は出さない。表のセルは `formatSpecMarkdown` と同じヘルパー（`format/table.ts`）でエスケープする
- 見え方の本文をコードの言葉で書かないことは、PM のプロンプトと Critic（`terminology`）で求める。整形関数が足す文言にコードの言葉が入らないことは、日本語・英語ともテストで固定する（ID・`path:line`・camelCase・snake_case・バッククォートを検出）

ADR-0006 §10 では「行の ID（`SC-1`）で返してもらえる」としていたが、起票者に ID を見せないことにしたため、番号は文面の行の番号にした。番号から見え方の ID への読み替えは、草案を直す人（ゲートの操作者）が行う。

### 4. 返事ごとの扱い

| 返事 | 決定 | 扱い |
|---|---|---|
| OK | `choose` の `approve` | 既存の `approve` と同じ。推す案を `stated_by_stakeholder` にして確定する。**1回の `resume()` で `completed`**。モデルは呼ばない |
| 行の番号で直した（草案を直せる） | `edit` | ゲートを開いた草案で推す案（仮）だった前提のうち、直した草案でまだ確認待ちのものを `stated_by_stakeholder` にする（返事は全部の行を読んだうえでのものなので、直さなかった分かれ目は推す案で決まる）。`edit` で足した推測の前提は起票者に聞いていないので確認待ちのまま残し、Critic の後の停止条件で普通のゲートに回す。記録は `spec_revised` の `confirmedAssumptionIds`。そのうえで、直した項目だけを Critic にかけ直す（5） |
| 行の番号で直した（直し方の文だけ） | `choose` の `revise_rows` ＋ `comment` | 直し方が行の番号で触れていない推す案（仮）を、PM に渡す前に `stated_by_stakeholder` にする（見分け方は [ADR-0010](0010-revise-rows-confirm.md)。見分けられなければ何も確定しない）。そのうえで既存の `revise` と同じく、直し方を PM に渡して改稿し、Critic にかけ直す。確定した前提は PM の改稿で書き換えさせない |
| そのほか | `answer` / `reject` | 今までどおり（`answer` は PM の改稿、`reject` は `cancelled`） |

- `resume()` の契約（入力・決定の型・冪等性・競合の扱い）は変えない
- `edit` での自動の確認は、起票者への確認のゲート（`isRequesterGate`）への `edit` のときだけ行う。ほかのゲートへの `edit` は今までどおり

### 5. 直した行だけを確かめる

- 比べる元は、ゲートを開いた草案に同じ変換（推す案を `stated_by_stakeholder` にする）をしたもの。項目ごとに（ID のある項目は ID で、`testPlan` は `criterionId` と並び順で）中身を比べ、変わった項目の ID を集める。判定表の行や見え方が変われば、それを `decisionRowIds` で指す完了条件と見え方も足す
- ID のない項目（`title`・`problemStatement`・`affectedAreas`・`dependencies` など、リストの項目と、版・`traceability` のようにパイプラインが決めるものを除いた残り）が変わっていれば、範囲を絞らずに草案全体を Critic にかける。どの項目に効くかを ID で示せないため
- Critic には `changed_items_` のデータ境界で ID の一覧を渡し、「起票者はこの項目だけを直し、ほかは確かめた。これらと、ほかの部分がこれらに合っているかだけを見る」と指示する。返った指摘は、`targetIds` が空か一覧と重なるものだけを残す（捨てた件数は `meta.outsideFocus` と `critique_recorded` の `outsideFocus`）。`stage_started`（Critic）に `focusIds` を残す
- 何も変わっていなければ Critic を呼ばず、指摘のない Critique として停止条件に進む（確定するか、リスク語があれば下の `risk` のゲート）。飛ばしたことは `stage_completed`（`{ stage: 'critic', round, outcome: 'skipped' }`）に残す
- **SpecLint は草案全体を検査する**。判定表の網羅（`DECISION_COMBINATION_MISSING`）や AC と見え方の対応は表全体で決まり、直した行だけを見ても判定できないため。SpecLint は決定的で速く、範囲を絞る利点がない
- Critic の指摘を受けて PM が改稿したら、次の周も同じ元と比べて範囲を決める（PM の直した項目も範囲に入る）

### 6. PM と Critic

- PM（`pm-v4`）: コードの事実がある run のための規則を3つ足した。起票者が決める分かれ目で、どちらでも作業を進められるものは blocking な質問にせず、一番小さく作れる案を推す案（仮）にする。作る重さはコードの事実（`alsoUsedAt`）から1行で書く。問い・案・作る重さは起票者の言葉で書き、ほかの推測の前提は起票者に送るのを止めるので、起票者に答えられないものだけを書く
- Critic（`critic-v4`）: コードの事実がある run の観点に、推す案に従っていない判定表の行・見え方・AC（`contradiction`）と、事実が支えない作る重さ（`unsupported`）を足した。5 の範囲の指示は、`edit` のときだけ足す
- 事実のない run のプロンプトは、PM・Critic ともバイト単位で同じ（スナップショットで固定）。版は §9.2.1 の規則（事実があるときだけに出る節の文言を変えた）で上げた

### 7. CLI

- 対話のゲートで、起票者への確認のゲートなら、ゲートの説明のあとに `formatRequesterConfirmation` の出力を、字下げせず前後に区切り線を入れて出す（区切り線の間をそのまま起票者に貼れる）。その下に、操作者向けに行の番号と見え方の ID の対応（`1 = SC-1、2 = SC-2`）を出す
- 「行の番号で直す」を選ぶと、続けて「起票者が直した行と直し方」を聞き、`comment` に入れて送る（空なら選び直し）
- 止まったとき（非対話・保留）も同じ文面を出し、直した草案を `{"type":"edit","patch":"<草案の JSON>"}` で送れば直した行だけを確かめることを添える
- `--yes-recommended` でも、このゲートは自動では選ばない（2）
- そのために `isRequesterGate` と `REVISE_ROWS_OPTION_ID` をコアのルートから公開する

### 8. eval

- `gd-012` の `idealSpec` を書き換えた。blocking だった Q1（プラン開始日が空の契約でもボタンを出してよいか）を、推す案（仮）の前提 A1（「プラン開始前の契約では、今どおりボタンを出さない」。ほかの案は「プラン開始前の契約でもボタンを出す」で、作る重さは「同じ条件を請求書一覧も使っているので、契約画面の条件だけを切り分けて作り直す」（K3 の `alsoUsedAt`））にした。旧 A1（問い合わせているのはプラン開始日が空の契約の owner である）は、起票者に聞くことではなく、同じことを non-blocking の Q2（サポートが確かめる）で聞いているので外した。Q1 を参照していた PR-1 と R1 の文も直した
- 判定表のすべての行が「変えない」のは、推す案（今のまま）を取った結果として正しい。依頼に応える変更は、起票者がほかの案を選んだときに初めて生まれる。分かれ目を確かめずに作り始めないことが、この例の要点なので、`idealSpec` は推す案のまま確定する前の草案として書く
- `mustAsk`（「プラン開始日が空」）は、確認待ちの前提の文にも一致するので、そのまま通る
- `gd-012` の `idealSpec` で起票者への確認のゲートが `risk`（請求・権限の語）で開くことと、文面にコードの言葉が出ないことをテストで固定した。コードの事実を持つ `idealSpec` が分かれ目を「blocking な質問か推す案の前提で」コードの事実に結びつけることも、テストの条件を広げて確かめる
- ルーブリックは変えていないので、版（`default-v1`）は上げない

## 後方互換

[ADR-0003](0003-schema-version-compatibility.md) に従い、**`schemaVersion` は `'1'` のまま上げない**。足したのは任意のフィールド（`Assumption.proposal`）だけで、列挙値の追加はない（選択肢の ID は契約の列挙値ではない）。

| 場面 | 結果 |
|---|---|
| コードの事実のない run | 起票者への確認のゲートは開かない。PM・Critic のプロンプトもバイト単位で同じ。推す案の前提を書いた草案が来ても、今までどおりのゲートになる（テストで固定） |
| アップグレード前に止まった run を `resume()` する | ゲートは保存されたものなので、`revise_rows` を持たない。`edit` しても推す案の自動の確認も範囲の絞り込みもせず、今までどおり草案全体を Critic にかける（テストで固定） |
| `proposal` のない Spec・`idealSpec`・保存済みの run を新しいライブラリで読む | 通る（`proposal` は `undefined`） |
| 新しい Spec を古いライブラリで読む | 通る。`z.object` が未知のキーを捨てるので `proposal` は消える（前提の文は残る） |
| 古い `HumanGateHandler` / CLI | 起票者への確認のゲートも、選択肢2件の普通のゲートとして扱える。`revise_rows` を選ぶと `revise` と同じく PM が改稿する（`comment` に行の番号があれば、触れていない推す案は先に確定する。[ADR-0010](0010-revise-rows-confirm.md)） |

## 結果

良い面:

- 起票者は、場面ごとの見え方と、推す案・ほかの案・作る重さを一度に見て、「OK」か行の番号で返すだけで済む。OK なら1回の `resume()` で確定する
- 分かれ目が開いた質問のまま止まらず、草案は推す案で最後まで書かれる。判定表・見え方・AC が推す案に合っていることを Critic が確かめてから起票者に送る
- 行の番号で直されたときは、直した項目だけを Critic が確かめるので、確かめ済みの部分への指摘で往復が増えない
- 既存の確認待ちの前提の仕組みを使うので、確定の不変条件・自動決定の禁止・監査の記録（`decisions` / `gate_decided`）に新しい経路がない

悪い面・既知の限界:

- 「行の番号で直す」を直し方の文だけで選ぶと、PM が草案全体を作り直し、Critic も全体を見る。直し方が行の番号で触れていない推す案は PM に渡す前に確定し、改稿で書き換えさせない（#60。[ADR-0010](0010-revise-rows-confirm.md)）。ただし、直し方が触れた推す案と、触れたかどうかを見分けられない推す案（直し方に番号がない・範囲外の番号がある・コードの事実で行と結びつけられない）は確定しない。それらが改稿した草案に推す案のまま残ると、もう一度起票者への確認のゲートが開き、起票者との往復が2回になりうる（ゲートの予算 `maxHumanGates` で上限はある）。確実に1往復で終えるには、ゲートの操作者が草案を直して `edit` で送る
- `risk` の起票者への確認のゲートに `edit` を送ると、範囲を絞った Critic の後に、リスク語のために操作者向けの普通の `risk` のゲートがもう一度開く。起票者への往復は1回のままだが、ゲートの数は1つ増える
- 文面のうちモデルが書いた部分（見え方・問い・案・作る重さ）にコードの言葉が混ざらないことは、プロンプトと Critic に頼る。機械で落とす検査（SpecLint のルール）は足していない。整形関数が足す文言だけをテストで固定している
- 作る重さの正しさは、事実の ID の実在・単位付きの数値・Critic でしか確かめられない
- `targetIds` が空の Critic の指摘は、範囲の外か内か分からないので残す
- 範囲の決め方は項目単位の比較なので、項目の中のどの文を直したかまでは区別しない
- プロンプトの版が上がる（`pm-v4` / `critic-v4`）

## 検討した代替案

| 案 | 採用しなかった理由 |
|---|---|
| 推す案を `openQuestions` に持たせる（`recommended` と `alternatives` を足す） | 未確定事項は「決まっていない」ことを表し、blocking なら確定を止める。推す案で草案を最後まで書く（判定表・AC が推す案に従う）ことと合わず、「仮」の印と確定時の変換を別に作ることになる |
| Spec に新しい `decisions` のフィールドを足す | 確認待ちの前提と同じ「確定前に人間が確かめる」を二重に表すことになる。確定の不変条件・`approve` の変換・自動決定の禁止をすべて作り直す必要がある |
| 「仮」を新しい `source`（`'provisional'`）で表す | 列挙値の追加は ADR-0003 で `schemaVersion` を上げる変更になる。古いライブラリで読めなくなる |
| `HumanGate` に `audience: 'requester'` を足す | Issue のコメントで足さないことに合意した。選択肢の ID で見分ければ契約を変えずに済む（方針の分岐の `branch:` と同じ） |
| 起票者への文面をゲートの `contextSummary` に入れる | `contextSummary` は1〜3行（`checkGateQuality`）で、表が入らない。整形を利用側が言語や出し先に合わせて選べるよう、別の関数にした |
| 起票者への確認を、ほかのゲート（`risk` など）の後に開く | 起票者の答えでリスクのある変更をするかどうかが決まるので、先に聞く方が往復が少ない。リスク語があれば `kind` を `risk` にして自動の決定を防ぐ |
| ほかの推測の前提があっても起票者に聞く | 起票者に答えられない前提（エンジニアが確かめること）を残したまま送ると、起票者の OK で確かめていない前提まで確定してしまう |
| コードの事実がない run でも起票者に聞く | 判定表と見え方がなく、作る重さの根拠もない（ADR-0006 §4 と同じ）。事実のない run は今までどおりにした |
| 行の番号での直しを新しい決定の型（`correct_rows`）で受け取る | Issue のコメントで、既存の `edit` で受け取り `resume()` の契約を変えないことに合意した |
| `edit` のとき SpecLint も直した行だけにする | 網羅や AC と見え方の対応は表全体で決まり、一部だけでは判定できない。SpecLint は決定的で速く、絞る利点がない |
| `edit` のとき Critic を呼ばない | 直した行と、ほかの部分（AC・見え方）の食い違いを見つけられない |
| 範囲の外の指摘も残し、重さだけ下げる | 起票者が確かめた部分への指摘で PM の改稿やゲートが増え、1往復で終えるという合意に反する |
| `gd-012` の Q1 を blocking のまま残し、推す案の例を別のレコードで作る | `gd-012` は Issue #40 / #42 の例そのもので、分かれ目を推す案で埋める形に直すのが自然。holdout は回帰ゲートの物差しなので触らない |
