# ADR-0005: 既存コードを調べた事実（CodeFinding）を受け取り、Spec の根拠にする

- 状態: 採用（#40 で実装。第二段階のポートは #56 で実装し、[ADR-0011](0011-code-research-port.md) に記録）
- 日付: 2026-12-15
- 関連: [architecture.md §5.3](../architecture.md#53-spec), [architecture.md §5.3.2](../architecture.md#532-prd--design-doc--ai-spec-の責務), [architecture.md §6.1](../architecture.md#61-ファサード), [architecture.md §8](../architecture.md#8-speclint3境界の強制), [architecture.md §10.1](../architecture.md#101-何がどこへ送られるか), [ADR-0001](0001-framework-agnostic-core-with-di.md), [ADR-0003](0003-schema-version-compatibility.md), [ADR-0004](0004-prohibitions.md), [ADR-0011](0011-code-research-port.md), [docs/code-research.md](../code-research.md), Issue [#40](https://github.com/iwasawahideto/kuroko/issues/40), [#41](https://github.com/iwasawahideto/kuroko/issues/41), [#42](https://github.com/iwasawahideto/kuroko/issues/42)

## 文脈

PM が Spec の根拠にできるのは、今は顧客の原文から Intake が取り出した事実（`F1`, `F2`, ...）と人間の決定だけである。依頼が前提にしていることが今のコードと食い違っていても、PM はそれを知る手段がない。

Issue #40 の例: 「請求管理の権限を持つ人に『プランを変更』ボタンを見せてほしい」という依頼に対し、実際のコードでは

- 権限 A を付けられるのは役割 C（オーナー）だけで、
- 役割 C 以外はサーバー側で画面そのものに入れず（`/403`）、
- ボタンを出す条件は権限ではなく、別の API から届くプラン開始日が空でないこと

だった。原文だけを見た PM は「権限 A を持つ人にボタンを出す」と書き、実装した人が初めて矛盾に気づく。

コアはファイルを読むツールを持たない（ADR-0001。モデルは構造化出力だけ）。コードを調べるのはツールを持つエージェントか人で、コアはその結果を**事実として受け取る**側に立つ。決めることは次のとおり。

- 事実の形（#41 の決定表が使える粒度で、意図不明を表せること）
- Spec からの参照の仕方と、存在しない参照の扱い
- 受け取り方（`start()` の入力か、ポートか）
- 後方互換（渡さなければ今と同じ）と、保存・伏せ字

## 決定

### 1. 契約 `CodeFinding`（ID は `K1`, `K2`, ...）

```ts
const CodeFinding = z.object({
  id: z.string().regex(/^K\d+$/),          // 顧客の事実（F）と混ざらない接頭辞
  condition: z.string(),                   // 分岐の条件（コードの言葉）
  values: z.array(z.object({ value, result })).min(1), // 取りうる値と、それぞれの今の結果
  location: z.string(),                    // 'path:line'
  valueSource: z.string().optional(),      // 条件に使う値の出どころ（API・テーブル・設定）
  relevance: z.enum(['relevant', 'context']).default('relevant'),
  contextReason: z.string().optional(),    // relevance: 'context' なら必須
  alsoUsedAt: z.array(z.object({ location, area?, findingId? })).default([]), // 同じ条件を使うほかの箇所
  history: z.object({
    change: z.string().optional(),         // 条件が入った変更
    intent: z.object({ statement, source }).nullable(), // null = 意図不明
  }),
})
const CodeFindings = z.array(CodeFinding) // ID の一意性と alsoUsedAt.findingId の参照先を検査する
```

- **1件 = 1つの分岐**: 条件・値ごとの結果・場所を1件に持つ。#41 の決定表は「条件 × 値 → 結果」の行をそのまま作れる
- **意図不明を値で表す**: `history.intent` を必須の nullable にした。省略と「調べたが見つからなかった」を区別するため、`null` を明示させる。意図の文には引用元（`source`）を必須にし、調べる側の推測を混ぜない
- **`relevance` と `contextReason`**: Issue のコメントの設計どおり。調べた側が「依頼と関係ない」と判断した分岐も捨てずに渡し、理由を必須にする。その理由が成り立たない場合は Critic が `missing` として指摘する（§4）
- **`alsoUsedAt`**: 同じ条件を使う別の画面・箇所。変更が波及する範囲を PM と人間が見られる。調べた分岐なら `findingId` でつなぐ
- **`location` は自由な文字列**: `path:line` の形を正規表現で縛らない。行番号の範囲・シンボル名・モノレポのパッケージ名などの書き方を調べる側に任せ、Redactor がパスの一部を伏せても検証で落ちないようにする
- **`schemaVersion` は持たない**: `Spec` などに入れ子で使う契約と同じ扱い。保存先は `RunSnapshot`（`schemaVersion` あり）

### 2. Spec からは専用の `codeFindingIds` で参照する（`factIds` と混ぜない）

`AcceptanceCriterion` / `Prohibition` / `Assumption` / `OpenQuestion` / `Risk` に任意の `codeFindingIds?: string[]` を足し、`Traceability` にも任意の `codeFindingIds?`（参照されたものの和集合。なければキーを出さない）を足した。

- **`factIds` は顧客の事実のまま**: AC の `factIds.min(1)` は「この AC を依頼に結びつける顧客の事実」を要求している。K を混ぜると K だけで満たせてしまい、依頼にない AC がコードの事実だけを根拠に書ける。Markdown・ルーブリック・Critic も `factIds` を顧客の事実として扱っている
- **古いライブラリを壊さない**: `factIds` の値の範囲に K を足すと、古いライブラリの SpecLint（triage を渡したとき）が K を `AC_NO_TRACE` 相当で落とす。別のフィールドなら古いライブラリはキーを捨てるだけ（ADR-0003）
- **参照を許す枠**: PM へのルール（§4）で「変えない動き」は AC、依頼との矛盾は未確定事項か推測の前提に送るので、AC・前提・未確定事項に加え、禁止事項（コードの事実から「〜を変えない」と書く）とリスクに持たせた。`constraints` / `outOfScope` は `factIds` も持たないのでそろえた
- **存在しない参照は error**: SpecLint に `CODE_FINDING_UNKNOWN`（error）を足した。照合先は `specLint` の `codeFindings` オプション（run の事実）、なければ Spec 自身の `traceability.codeFindingIds`。PM の検証では `AC_NO_TRACE` と同じく再生成を1回促し、直らなければ `invalid_model_output`。人間の編集（`edit`）で存在しない K を書けば `invalid_human_decision`。確定時（`assertCanFinalize`）には、参照が run の事実にあること・`traceability` と一致することも確かめる

### 3. 第一段階は `start()` の入力で受け取る。ポートは第二段階（[#56](https://github.com/iwasawahideto/kuroko/issues/56)）で足した

```ts
interface StartInput { feedback: FeedbackInputInit; codeFindings?: CodeFindingInit[]; signal?: AbortSignal }
```

- **`start({ codeFindings })`**: 人か、ツールを持つ別のエージェントが先に調べた結果を渡す。CLI の `--code-findings <file|->` もこれを使う。不正なら run を作る前に `KurokoError('invalid_input')`。`run_started` の payload は、渡したときだけ件数（`codeFindings`）を持つ
- **ポート（コアが調べる側を呼ぶ口）は第一段階では入れなかった**: Issue #40 のコメントで「まず `start()` の `codeFindings`、ポートはあと」と段階を分けることに合意した
- **第二段階の `CodeResearchPort`**（`ReqPmConfig.codeResearch`）: 同じ `CodeFinding` の契約と `RunSnapshot.codeFindings` をそのまま使い回す。Intake が `triaged` になった後、関連チケットの検索と PM の前に1回だけ、`runId`・`triage`・`signal` を渡して呼ぶ（原文は渡さない）。`start()` に `codeFindings`（`[]` を含む）を渡した run では呼ばない。調べ損ねたら、`RunFailureReason` を足さずに run を `failed`（`model_unavailable` / `invalid_model_output`）にする。呼ぶ時機・順番・失敗の扱い・アップグレード前の run の `resume()` は [ADR-0011](0011-code-research-port.md)
- **採点にも同じ事実を渡せる**: `agent.score(spec, input?, { codeFindings? })` と `scoreSpec` の `codeFindings`。CLI は、確定した run の採点では run に保存した事実を渡し、`kuroko score --code-findings <file|->` でも渡せる

### 4. PM と Critic への指示

コードの事実がある run でだけ、PM のプロンプトに `<code_findings>` のデータ（境界タグで囲む。§3.1.1）と次の規則を足す。

1. 今の動きはコードの事実からだけ書く。示されていない動きと、`intent: null` の意図は推測しない
2. 変えない動きは「今のままである」という AC にし、`codeFindingIds`（その動き）と `factIds`（依頼に結びつける事実）の両方を持たせる
3. 依頼の前提とコードの事実が食い違えば、依頼が正しいものとして書かない。未確定事項（作業を始められないなら blocking）か、確認が要る推測の前提にし、コードの事実を指す
4. `codeFindingIds` には上の K の ID だけを書き、`factIds` には入れない
5. `relevance: 'context'` の理由がこの依頼に当てはまらなければ、関係する分岐として扱う

Critic にも、事実がある run でだけ「コードの事実が示していない今の動きの記述は `unsupported`」「`contextReason` が依頼の場面に当てはまらない `context` の事実は `missing`（`targetIds` に K）」を足す。存在しない K の参照は PM の事後検証と `edit` の検査で弾かれ、Critic には届かないので Critic には見させない。採点プロンプト（judge）にも、`codeFindings` を渡したときだけ同じデータを渡す。

コードの事実の文（`condition` / `values` / `valueSource`）は、PM の事後検証の `NUMBER_UNSOURCED` と、SpecLint・決定論チェックの `METRIC_UNSOURCED` の照合元（数値の出どころ）にも足す。コードにある閾値を「変えない動き」の AC に書いても落ちない。

### 5. 後方互換

[ADR-0003](0003-schema-version-compatibility.md) に従い、**`schemaVersion` は `'1'` のまま上げない**。足したのはすべて任意のフィールドで、列挙値の追加はない（SpecLint のルール ID は契約の列挙値ではない）。

| 場面 | 結果 |
|---|---|
| `codeFindings` を渡さない | PM / Critic / judge のプロンプトはバイト単位で同じ（既存のスナップショットが変わらない）。run・イベント・Spec も同じ。`codeFindings: []` を渡しても PM / Critic のプロンプトは同じ |
| プロンプトの版 | `pm-v2` / `critic-v2` / `judge-v1` のまま。ルーブリックも変えていない（下の「版の扱い」） |
| アップグレード前の run を `resume()` | `RunStore.load()` は解析し直さないので `snapshot.codeFindings` は `undefined`。プロンプトに事実の節は出ない |
| 古いデータを新しいライブラリで読む | 通る。`codeFindingIds` は `undefined` |
| 新しいデータを古いライブラリで読む | 通る。`z.object` が未知のキーを捨てるので、`codeFindingIds` と `RunSnapshot.codeFindings` は消える |

**版の扱い**: プロンプトの版は「事実の無い run のプロンプトが変わったら上げる。事実がある run だけに出る節の文言を変えたときも上げる」（[architecture.md §9.2.1](../architecture.md#921-実装eval)。PM / Critic / judge に共通）。今回は、事実の無い run のプロンプトは1バイトも変わらず、事実の節は新しく足したもので前の文言がない。holdout の物差し（事実の無いケースの採点）も変わらない。baseline はまだ作られていないので、作り直しの必要もない。

構造化出力の JSON Schema には、事実がない run でも任意の `codeFindingIds` が現れる（スキーマは run ごとに変えない）。任意なのでモデルは省略でき、既存の出力はそのまま通る。

### 6. 保存と伏せ字

渡された事実は `Redactor` を通してから `RunSnapshot.codeFindings` に保存し、モデルにはそれを送る（`redactor: false` なら通さない）。ID（`id` / `findingId`）は伏せない。事実は Spec に埋め込まず、`F` の事実と同じく ID で参照する（#41 の決定表は run の事実から作れる）。

### 7. 調べる側の手順

読む順番と毎回見る観点は [docs/code-research.md](../code-research.md) に置いた。コアの契約ではなく、調べる人・エージェント向けの手順である。

## 結果

良い面:

- 依頼の前提とコードが食い違うとき、PM はそれを未確定事項・推測の前提として書ける。今の動きを推測で書かない
- 「変えない動き」の AC がコードの事実を根拠に持ち、実装する人が場所（`location`）をたどれる
- 渡さなければ今と同じ。既存のスナップショット・Spec・保存済みの run がそのまま通る

悪い面:

- 古いライブラリで新しい Spec を読むと、`codeFindingIds` が黙って消える（ADR-0003 と同じ）
- 事実の正しさはコアでは確かめられない。調べる側の手順（docs/code-research.md）と Critic の `contextReason` の確認に頼る
- 事実の数だけプロンプトが長くなる。件数の上限は置いていない
- 構造化出力のスキーマには事実がない run でも `codeFindingIds` が載る

## 検討した代替案

| 案 | 採用しなかった理由 |
|---|---|
| K の ID を `factIds` に混ぜる | `factIds` の値の範囲が変わり、古いライブラリの SpecLint が K を未知の事実として落とす。AC の `factIds.min(1)` が K だけで満たせて、依頼に結びつかない AC が書ける。Markdown・ルーブリック・Critic が K を顧客の事実として扱う |
| AC の `factIds.min(1)` を「`factIds` か `codeFindingIds` のどちらか1件以上」に緩める | 依頼に結びつかない AC を許すことになる。必須の条件を緩めるのは、古いライブラリが新しい Spec を落とす変更になる |
| この PR で `CodeResearchPort`（Intake の後にコアが調べる側を呼ぶ口）も足す | Issue #40 で段階を分けることに合意した。ポートには、呼ぶ時機（`missing_info` のゲートで止まった run を再開したときに呼ぶか）・渡すもの・失敗の扱い（`RunFailureReason` を足さずに済むか）など、`start()` の入力にはない決めごとが多い。契約（`CodeFinding`）と保存先（`RunSnapshot.codeFindings`）を先に固めておけば、ポートは後から同じ契約で足せる（任意の設定なので `schemaVersion` も上げずに済む） |
| `CodeResearchPort` だけにする（`start()` には足さない） | 人が調べた結果や、別のパイプラインで調べた結果を渡すのにポートの実装が要る。CLI からファイルで渡せない |
| ポートを Intake の前に呼ぶ（後続の Issue 向けの検討） | 原文をポートに渡すことになる（伏せ字の前の文が外に出る）。`missing_info` で聞き返した答えで範囲が変わり、調べ直しになる |
| 事実を Spec に埋め込む（`spec.codeFindings`） | Spec が大きくなり、同じ事実が run と Spec に二重に残る。顧客の事実（`F`）も Spec には ID だけを持つ。#41 の決定表で Spec に持たせるかは改めて決める |
| プロンプトの版（`pm-v3` など）を上げる | 事実の無い run のプロンプトは1バイトも変わらず、holdout の物差しも変わらない。版の規則（「版の扱い」）に当たらない |
| `location` を `path:line` の正規表現で縛る | 範囲・シンボル名など書き方の幅を消す。Redactor が一部を伏せると、保存済みの事実が検証で落ちる |
| `CodeFinding` に `schemaVersion` を持たせる | 入れ子で使う契約はどれも持たない。保存先の `RunSnapshot` が版を持つ |
| 伏せ字の前の事実を保存する | 保存・ログには伏せた後の文面から作ったものだけを残す、という §10.1 の約束に反する |
| `history.intent` を任意（`.optional()`）にする | 「調べていない」と「調べたが意図は不明」を区別できない。PM に「意図は推測しない」と言うには、不明であることが値として要る |
