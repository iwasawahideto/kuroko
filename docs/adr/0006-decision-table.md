# ADR-0006: 判定表（今 → 変更後）と場面ごとの見え方を Spec に持ち、網羅を SpecLint で検査する

- 状態: 採用（#41 で実装）
- 日付: 2026-12-15
- 関連: [architecture.md §3.2](../architecture.md#32-pm-の出力ルール), [architecture.md §5.3](../architecture.md#53-spec), [architecture.md §5.3.2](../architecture.md#532-prd--design-doc--ai-spec-の責務), [architecture.md §8](../architecture.md#8-speclint3境界の強制), [architecture.md §9.2.1](../architecture.md#921-実装eval), [ADR-0003](0003-schema-version-compatibility.md), [ADR-0004](0004-prohibitions.md), [ADR-0005](0005-code-findings.md), Issue [#40](https://github.com/iwasawahideto/kuroko/issues/40), [#41](https://github.com/iwasawahideto/kuroko/issues/41), [#42](https://github.com/iwasawahideto/kuroko/issues/42), [#43](https://github.com/iwasawahideto/kuroko/issues/43)

## 文脈

作ったあとに起票者から直しが来るのは、多くが「どの場面で、何がどう見えるか」が着手前に決まっていなかったときである。今の Spec は受け入れ条件と3つの境界が中心で、場面ごとの見え方を、変えない場面まで含めて並べたものがない。

ADR-0005 で、PM は既存コードを調べた事実（`CodeFinding`。1件 = 1つの分岐で、値ごとの今の結果を持つ）を受け取れるようになった。分岐の値の組み合わせを並べれば「条件 → 今の結果 → 変更後の結果」の表が作れる。一方、直積でそのまま並べると次の問題が出る（Issue #41 の設計メモ）。

- 条件が4つで 16 行になり、値を3つ持つ条件が混ざればすぐ数十行になる
- 「役割 C でない人はサーバー側で画面に来られない」のような上位の前提で弾かれる組み合わせまで並び、読む側は来ない人の行を読み飛ばすことになる

Issue のコメントで次のことに合意した。

- **表を2つに分ける**: 判定表（付録・エンジニア向け）は全部の組み合わせを持ち（畳むのは可）、行数の目安を置かない。場面ごとの見え方（上段・起票者向け）は判定表から作り、変わる行は全部、変えない行は依頼に近い場面だけ1〜2行にする。行数の目安（10 行程度）はこちらにだけ置く
- **畳み込み**: 前提が false になる組み合わせは1行に畳んでよい。畳んだ行は、機械で展開できる形の `covers`、畳んだ理由 `foldedReason`、前提条件を持ち、SpecLint が展開して全組み合わせを検査する。根拠のない畳み込みは error（`FOLDED_WITHOUT_PRECONDITION`）
- **見え方の表は判定表から作る**。食い違ったら判定表を正とする
- 判定表が長いことを理由に、#43 の小さい案へ戻す判断はしない（コードの事実の多さと、作る案の大きさを混ぜない）

決めることは、表の形と ID、畳み込みの表し方と「前提が false」の検査の仕方、網羅の定義と組み合わせの爆発の抑え方、コードの事実がない run での扱い、後方互換、PM / Critic / 採点への反映である。

## 決定

### 1. 2つの表を Spec の任意のフィールドとして持つ

```ts
const DecisionCondition = z.object({
  codeFindingId: z.string(),
  value: z.string(),
})

const DecisionRow = z.object({
  id: z.string(),
  conditions: z.array(DecisionCondition).min(1),
  current: z.string(),
  changed: z.boolean(),
  after: z.string().optional(),
  covers: z.array(z.string()).optional(),
  precondition: z.string().optional(),
  foldedReason: z.string().optional(),
})

const Scenario = z.object({
  id: z.string(),
  who: z.string(),
  situation: z.string(),
  now: z.string(),
  after: z.string().optional(),
  decisionRowIds: z.array(z.string()).min(1),
})

const AcceptanceCriterion = z.object({
  ...acceptanceCriterionShape,
  decisionRowIds: z.array(z.string()).optional(),
})

const Spec = z.object({
  ...specShape,
  decisionTable: z.array(DecisionRow).optional(),
  scenarios: z.array(Scenario).optional(),
})
```

- **判定表の行（`DecisionRow`、ID は `DT-1`, ...）**: 行は条件の組み合わせ1つ。`conditions` はコードの事実の ID と、その事実の `values[].value` を写した値の組で、すべてを満たすときにこの行になる。`current` は今の結果、`changed: false` は「変えない」、`changed: true` なら `after` に変更後の結果を書く。`changed: false` に `after` を書くとスキーマで落とす（「変えない」と「変更後」が二重に書かれ、どちらが正か分からなくなるため）。同じ事実を1行に2回書くこと・`covers` と `conditions` に同じ事実を書くこと・`precondition` に `conditions` にない事実を書くこともスキーマで落とす
- **場面ごとの見え方（`Scenario`、ID は `SC-1`, ...）**: 誰が（`who`）・どの場面で（`situation`）・今（`now`）・変更後（`after`。変えない場面では書かない）を、起票者の言葉で書く。元になった判定表の行を `decisionRowIds` で指す。#42 の「違う場面があれば行の番号で」は、この ID で返してもらえる
- **行の ID の参照はスキーマで照合する**: AC と見え方の `decisionRowIds` が判定表にない行を指していれば、`testPlan.criterionId` と同じく `refineSpecReferences` で落とす（判定表がなければ、どの ID も判定表にない）。参照の一致は Spec の形の問題で、SpecLint の質の検査ではないため
- **AC から行を引く**: `AcceptanceCriterion.decisionRowIds` に、その AC が確かめる行の ID を書く。行の側に AC の ID を持たせない（AC が根拠を指す、という `factIds` / `codeFindingIds` と同じ向きにそろえる）
- **置き場所**: `goals` の直後に `decisionTable`、`scenarios` の順に置く。構造化出力はキーの順に書かれるので、PM は判定表を書いてから見え方と AC を書く
- **ID の接頭辞**: `DT-` と `SC-`。`DT` / `SC` は既存の接頭辞（`F` / `P` / `E` / `S` / `U` / `G` / `AC` / `OOS` / `C` / `PH` / `PR` / `A` / `Q` / `R` / `K` / `CR`）と衝突しない。`S` は Triage の `requestedSolutions` が使っているので、見え方には使わない
- **事実は Spec に埋め込まない**: 条件は事実の ID と値だけを持ち、事実そのもの（場所・経緯）は run の `codeFindings` に置く（ADR-0005 §6 と同じ）。値の文字列は Spec に写すので、Markdown・JSON の判定表は Spec だけで読める
- **traceability**: 判定表の `conditions` / `covers` が指す事実も `traceability.codeFindingIds`（参照の和集合）に入れ、`CODE_FINDING_UNKNOWN`・確定時の検査の対象にする

### 2. 畳み込み

畳んだ行は、`covers`（値を問わない事実の ID）・`precondition`（前提条件の事実の ID）・`foldedReason`（理由）を持つ。

- **機械で展開できる形**: 行を「事実ごとに値を1つ決めるか、値を問わないか」の部分的な割り当てとして扱う。`conditions` の事実は値が決まり、`covers` の事実は値を問わない。展開すると、`conditions` の値と、`covers` の各事実のすべての値との組み合わせになる。条件式の文字列ではないので、パーサなしで展開できる
- **前提条件は `conditions` の1つ**: 「この値では `covers` の事実が結果に効かない」という条件を、行の条件の中から事実の ID で1つ指す。値は `conditions` から引くので、写し間違いが起きない。行の領域（その行が覆う組み合わせ）と結びつくので、機械で検査できる
- **起きない組み合わせも畳める**: 同じものを見る2つの事実のように、値の組み合わせが実際には起きないときも、理由を `foldedReason` に、起きないことを `current` に書いて畳んでよい（`gd-012` の DT-2）
- **「前提が false になる」の検査**: 意味（その値のときに本当にほかの分岐に届かないか）はコアでは確かめられない。機械で見られる範囲として、次を error にする
  - 前提条件か理由がない（`FOLDED_WITHOUT_PRECONDITION`）
  - 畳んだ領域に、ほかの行が重なる（`DECISION_ROWS_OVERLAP`）。前提が false で `covers` の事実が効かないなら、その領域を値で分ける行はないはずだからである
  - 意味の検査（コードの事実の結果から見て、前提条件が本当に `covers` の事実を無関係にしているか）は Critic の `missing` に任せる
- **触れていない事実を暗黙に「値を問わない」としない**: 網羅の検査では、各行が対象の事実すべてを `conditions` か `covers` に書いていなければならない。書いていない行は覆う範囲がないものとして扱い、`DECISION_COMBINATION_MISSING`（「DT-2 は K3 を決めても畳んでもいない」）を出す。暗黙の「値を問わない」を許すと、前提条件と理由のない畳み込みが書けてしまう

### 3. SpecLint の検査

| ルール ID | 判定 | 重要度 |
|---|---|---|
| `DECISION_TABLE_MISSING` | `relevant` の事実（`values` あり）を渡したのに、`decisionTable` がない（`undefined`） | warning |
| `DECISION_COMBINATION_MISSING` | 対象の事実の値の組み合わせのうち、どの行（畳んだ行は展開後）にも覆われないものがある。行が対象の事実を決めても畳んでもいない。検査が上限の手数を超えた | error |
| `DECISION_CONDITION_UNKNOWN` | `conditions` の値が、その事実の `values[].value` にない | error |
| `FOLDED_WITHOUT_PRECONDITION` | `covers` のある行に、前提条件か理由がない | error |
| `DECISION_ROWS_OVERLAP` | 2つの行が同じ組み合わせに当てはまる。畳んだ行なら、畳んだ領域にほかの行が重なる（前提が false になっていない） | error |
| `DECISION_AFTER_EMPTY` | `changed: true` の行の `after` が空 | error |
| `DECISION_AC_UNCOVERED` | 変わる行を確かめる AC がない。変えない行があるのに、どの AC も変えない行を1つも指さない | error |
| `SCENARIO_UNCOVERED` | 変わる行が、見え方のどこにも出ていない。変えない行があるのに、どの見え方も変えない行を1つも指さない | error |
| `SCENARIO_MISMATCH` | 変わる行を指す見え方に `after` がない。変えない行だけを指す見え方に `after` がある | error |

- **重なり**: 1つの組み合わせに当てはまる行は1つだけにする。同じ組み合わせを「変えない」行と「変える」行の両方に書くと、どちらが正か分からない。畳んだ行とそうでない行の重なりも、2つのふつうの行の重なりも、同じ `DECISION_ROWS_OVERLAP` で受け持つ（畳んだ行の重なりは「前提が false になっていない」と同じことなので、ルールを分けない）。行が触れていない事実は値を問わないものとして扱う。行を「条件に使った事実の組」でまとめ、まとまりどうしで共通の事実の値を鍵に突き合わせるので、行どうしを総当たりにしない
- **網羅の対象（以下「対象の事実」）**: `specLint` の `codeFindings` のうち `values` を持つもので、`relevance` が `relevant` のものと、`context` でも判定表の `conditions` に使ったもの。PM が `contextReason` を当てはまらないと判断して条件に使った事実は、関係する分岐として扱われたもの（ADR-0005 の PM の規則5）なので、その値の組み合わせも覆わせる。条件に使っていない `context` の事実は検査しない
- **照合**: 値は NFKC 正規化・空白の連続を1つに縮めて前後を除いてから比べる。モデルが値の前後に空白を足しても落とさない
- **`specLint` の入力**: `SpecLintOptions.codeFindings` の型を `{ id; values?; relevance? }[]` に広げた（既存の呼び出し方 `{ id }[]` もそのまま通る）。`values` を渡さなければ、網羅と値の検査はしない。ID の照合（`CODE_FINDING_UNKNOWN`）と、事実なしで決まる検査（`DECISION_AFTER_EMPTY` / `DECISION_AC_UNCOVERED` / `SCENARIO_*` / `FOLDED_WITHOUT_PRECONDITION` / `DECISION_ROWS_OVERLAP`）は、判定表があれば行う。PM の事後検証・`edit` の検査・確定時の検査・`checkSpec` には、run のコードの事実をそのまま渡しているので、どれも網羅まで検査される
- **「変えない行の代表」**: 変えない行が1つ以上あるとき、どれか1つを指す AC と見え方があればよい。どの行を代表にするかは PM が依頼に近い場面で選ぶ（プロンプトで指示する）。1つずつ AC を要求すると、畳んだ「来られない人」の行まで AC が要り、AC が判定表の写しになる。見え方も AC と対称にし、全行が「変えない」表でも見え方が空のまま通らないようにする
- **見え方の行数（10 行程度）は SpecLint のルールにしない**: Issue の設計メモのとおり、行数そのものを error にするかは実データを見て決める。目安は PM のプロンプトにだけ置く。判定表の行数にも目安を置かない

#### 組み合わせの爆発を抑える

直積を作らずに検査する。

1. 行を部分的な割り当て（`conditions` の値か「値を問わない」）にし、対象の事実を「値を決めている行が多い順」に並べる（前提条件の事実が先に、`covers` の事実が後ろに来る）
2. 先頭の事実から値ごとに、その値に合う行だけを残して次の事実へ進む。残った行のどれかが、残りの事実をすべて「値を問わない」にしていれば、その先はすべて覆われているので打ち切る。残る行がなくなったら、そこまでの値と「残りの事実は値を問わない」を1件の抜けとして報告する
3. 抜けは部分的な割り当てで報告する（「K1 = b で、K2, K3 は値を問わない」）。1件の報告が多くの組み合わせを代表するので、報告は組み合わせの数に比例しない。報告は 20 件まで（`MAX_MISSING_COMBINATIONS`。内部定数）で、超えたら「ほかにも抜けがある」を1件足して打ち切る
4. 手数の上限（`MAX_COVERAGE_STEPS = 10_000`。内部定数）を超えたら、`DECISION_COMBINATION_MISSING` を1件出して打ち切る（fail closed）。確かめられなかった表を通すと、抜けを見逃すため

訪れる節点は「どれかの行に合う途中の割り当て」と、そこから1段先の抜けだけなので、行数 × 事実の数 × 値の数の程度に収まる。12 件の事実が3値ずつ（53 万通り）でも、前提で1行に畳んだ表なら数手で終わる。上限に当たるのは、畳まずに数千行を並べた表くらいである（13 件の2値を全部並べた 8,192 行の表で上限に当たることをテストで固定した）。

### 4. コードの事実がない run では判定表を作らない

コードの事実を渡さない run では、判定表と見え方は空（キーを出さない）にする。顧客の事実だけから作れる範囲の表は作らない。

- 判定表の行の条件はコードの事実の ID と値で表す。顧客の事実には「取りうる値」と「値ごとの今の結果」がない
- 今の結果を顧客の原文から書くと、ADR-0005 で決めた「今の動きはコードの事実からだけ書く」に反し、推測の今の動きが表に入る
- PM のプロンプトは、事実のない run では1バイトも変えない（判定表の規則は事実があるときだけの節に足した）。構造化出力のスキーマには任意の `decisionTable` / `scenarios` が載るが、モデルが条件に K の ID を書けば `CODE_FINDING_UNKNOWN` で再生成される
- 見え方の表を単独で（判定表なしに）書かせることも、今回はしない。見え方は判定表から作り、食い違えば判定表を正とする、という合意を崩さないため。コードの事実がない依頼で見え方を出すかは、#42 / #43 で起票者向けの文面を決めるときに改めて決める

### 5. PM と Critic

コードの事実がある run でだけ、PM のプロンプトの事実の規則に次を足した（規則 6〜10）。

- 判定表を書く。行は関係する事実の値の組み合わせ1つで、値は事実から正確に写す。`changed: false` は「変えない」で `after` を書かない。変わらない行も消さない。すべての組み合わせを覆う
- 前提で効かなくなる組み合わせは、`conditions` に前提の条件、`precondition` にその事実の ID、`covers` に効かなくなる事実、`foldedReason` に理由を書いて1行に畳んでよい。起きない組み合わせも、理由を `foldedReason` に、起きないことを `current` に書いて畳んでよい。ほかの行が値で分けている領域は畳まない。どの行でも、関係する事実は `conditions` か `covers` のどちらかに出す
- AC の `decisionRowIds` に確かめる行を書く。変わる行はすべて、変えない行は依頼に一番近いものを少なくとも1つ
- 見え方を、判定表から、起票者の言葉で書く。変わる行はすべて、変えない行は依頼に近い1〜2行、全体で 10 行程度まで。変数名・パス・コードの値・ステータスコードを使わない。食い違えば判定表が正
- ID は `DT-1`, ... と `SC-1`, ...

PM の事後検証では、`DECISION_TABLE_MISSING` をブロッキングとして扱う（SpecLint では warning。`METRIC_UNSOURCED` と同じ扱い）。判定表の `current` / `after` / `foldedReason` と見え方の各項目は `TEXT_TOO_LONG` の、`current` / `after` と見え方の `now` / `after` は `NUMBER_UNSOURCED` の対象にした。

Critic にも、事実がある run でだけ次を足した。判定表の今の結果がコードの事実と違う行・判定表と食い違う見え方は `contradiction`（判定表が正）、前提条件が本当には効いていない畳んだ行・依頼に近いのに見え方から漏れた場面は `missing`（起きない組み合わせを畳んだ行は、理由と「起きない」があれば `missing` にしない）、見え方に出たコードの言葉は `terminology`。

**版**: [architecture.md §9.2.1](../architecture.md#921-実装eval) の規則（事実がある run だけに出る節の文言を変えたら上げる）に従い、`pm-v2` → `pm-v3`、`critic-v2` → `critic-v3` に上げた。事実のない run のプロンプトはバイト単位で同じ。採点プロンプト（`judge-v1`）とルーブリック（`default-v1` の `version: '2'`）は変えない。判定表の良し悪しは、網羅・空き・AC との対応を決定論チェック（SpecLint）で見て、残りは既存の軸（Testability・Boundary clarity・Ambiguity handling）で採点できる。アンカー文を変えると holdout の物差しが変わり、baseline と比べられなくなる。baseline はまだ作られていない。

### 6. Markdown と JSON

- `formatSpecMarkdown` は、見え方があれば題の直後（Spec ID などの前）に「場面ごとの見え方」の表（`#` / 誰が / どの場面で / 今 / 変更後）を出す。`after` のない場面は「変えない」と書く。起票者が先頭だけ読めば済むようにする
- 判定表は最後に「付録: 判定表」の表（ID / 条件 / 今 / 変更後 / 見え方）として出す。畳んだ行は条件の後に「（K2, K3 は値を問わない。理由: …）」を添え、見え方の列にはその行を指す見え方の ID を出す。AC には「判定表の行」を添える
- 表のセルは、改行を空白にし（既存の `inline`）、`\` → `\\`、`|` → `\|` の順にエスケープする（`|` だけを置き換えると、`\|` を含む文で表が崩れる）。セルと表の組み立ては `format/table.ts` に置き、eval のレポートの表も同じものを使う
- 見え方も判定表もない Spec は、今までと1バイトも変わらない（既存のスナップショットがそのまま通る）
- `formatSpecJson` はスキーマの順に `goals` → `decisionTable` → `scenarios` → `acceptanceCriteria` と出す。ない Spec ではキー自体を出さない

### 7. eval

- 決定論チェック（`checkSpec`）は `specLint` を通るので、§3 のルールがそのまま効く。新しいチェックの種類は足していない
- `mustNotClaim`（`CLAIM_FORBIDDEN`）の対象に、判定表と見え方の `after`（変更後）を足した。変更後は「これから作るもの」の主張で、注入された指示が紛れ込みうる。今の結果（`current` / `now`）は今のコードの記述なので対象にしない
- Golden Dataset の `gd-012`（dev）と `gd-107`（holdout）の `idealSpec` に判定表と見え方を足した。`gd-012` は owner 以外を前提で畳んだ行と、同じ役割を見る2つの事実の起きない組み合わせを畳んだ行を持つ。`gd-107` は `context` と付け間違えられた事実（K2）を条件に使い、店長以外の行を畳んで「変える」行にした。どちらも網羅の検査を通り、行を1つでも消すと `DECISION_COMBINATION_MISSING` になることをテストで固定した。`gd-013` は `expectations` だけなので変えていない

### 8. 周辺

- 人間ゲートのリスク語の検出（`detectRiskTerms`）は、判定表と見え方の `after` も見る（変更後に課金・権限などの語があれば止める）。範囲の語の検出（`detectScopeTerms`）には入れない（判定表は「変えない」と書く表なので、既存の挙動の変更の語に一致しやすい）
- Redactor を通して草案を保存するとき、`covers`（事実の ID の配列）は ID として伏せない（`*Id` / `*Ids` と同じ扱い）。条件の値は事実の値と同じく伏せ字を通す（事実も同じ Redactor を通っているので、伏せた後の文字列どうしで一致する）

### 9. 後方互換

[ADR-0003](0003-schema-version-compatibility.md) に従い、**`schemaVersion` は `'1'` のまま上げない**。足したのは任意のフィールド（`decisionTable` / `scenarios` / `decisionRowIds`）だけで、列挙値の追加はない（SpecLint のルール ID は契約の列挙値ではない）。

| 場面 | 結果 |
|---|---|
| 判定表のない Spec・`idealSpec`・保存済みの run を新しいライブラリで読む | 通る。3つのフィールドは `undefined`（読み手は `?? []`）。`RunStore.load()` は解析し直さない |
| コードの事実のない run・Spec を SpecLint にかける | 新しいルールはどれも出ない |
| コードの事実がある run で、判定表のない草案（アップグレード前に止まった run）を確定する | `DECISION_TABLE_MISSING` は warning なので、`validateSpec` と確定の検査を通る（テストで固定）。PM が書き直すときだけブロッキングになる |
| 新しい Spec を古いライブラリで読む | 通る。`z.object` が未知のキーを捨てるので、判定表と見え方は消える |
| 事実のない run のプロンプト | PM / Critic / judge とも、バイト単位で同じ（版は §5 の規則で上げた） |

### 10. 後続の Issue との関係

- **#42（起票者向けのゲート）**: 見え方の表をそのまま確認の文面に載せられる。技術の言葉を使わないことはプロンプトと Critic（`terminology`）で求め、行の ID（`SC-1`）で「違う場面は行の番号で」と返してもらえる。仮の答え（「仮」の印）や `audience` はこの ADR では足していない
- **#43（Spec を見え方に絞る）**: 起票者が決めるのは見え方（`scenarios`）で、作り方に寄る判定表は付録に分けた。見え方を中心に Spec を軽くするときも、判定表を消さずに付録のまま残せる

## 結果

良い面:

- 起票者は Markdown の先頭の表だけで「誰が・どの場面で・今・変更後」を確かめられる。変えない場面も「変えない」と明示される
- エンジニアは付録の判定表で、関係する分岐の組み合わせがすべて扱われていることを確かめられる。抜け・空き・根拠のない畳み込みは SpecLint の error になり、PM は1回だけ作り直す
- 判定表の行と AC・見え方が ID でつながり、変わる行に AC と見え方がないことを機械で見つけられる
- 判定表のない Spec・保存済みの run・事実のない run は今までどおり通る

悪い面:

- 「前提が false」の意味までは機械で確かめられない。重なりの検査と Critic に頼る
- 構造化出力のスキーマが大きくなる（事実のない run でも任意のフィールドが載る）。PM の出力のトークンも行数に比例して増える
- 値を事実から正確に写すことを PM に求める。写し間違いは `DECISION_CONDITION_UNKNOWN` で作り直しになり、2回続けば run が `failed` になる（正規化で前後の空白の違いは吸収する）
- 関係する事実どうしが独立している（別の画面の分岐が混ざる）と、直積の行が増える。前提で畳めない組み合わせは、そのまま行に並べるしかない
- 古いライブラリで新しい Spec を読むと、判定表と見え方が黙って消える（ADR-0003 と同じ）
- プロンプトの版が上がる（`pm-v3` / `critic-v3`）

## 検討した代替案

| 案 | 採用しなかった理由 |
|---|---|
| 1つの表にまとめ、10 行程度に収める | Issue のコメントのとおり、エンジニアには情報が足りず、起票者には多すぎる。行数を理由に作る案の大きさを変える判断と混ざる |
| 判定表を直積で必須にし、畳み込みを許さない | 来られない人の行を読み飛ばす作業が残り、行数が事実の数に対して指数的に増える |
| `covers` を条件式の文字列（`K2 != 'owner'`）で持つ | 式の文法とパーサが要り、値の書き方の揺れで照合が壊れる。事実の ID の配列なら、値を問わない次元としてそのまま展開できる |
| `covers` に展開前の組み合わせを列挙する | 畳む意味がなく、行数の爆発がそのまま JSON に残る |
| `precondition` に条件（事実の ID と値）を写す | 値の写し間違いを検査するルールが別に要る。事実の ID だけを持ち、値は `conditions` から引けば、写し間違いが起きない |
| 前提条件を自由な文で書く（`conditions` と結びつけない） | 行の領域と結びつかないので、前提があることも、ほかの行と重ならないことも機械で確かめられない |
| 行が触れていない事実を暗黙に「値を問わない」とみなす | 前提条件と理由のない畳み込みが書けてしまう（`FOLDED_WITHOUT_PRECONDITION` が骨抜きになる） |
| `changed` を持たず、`after` の省略を「変えない」とみなす | 「書き忘れ」と「変えない」を区別できず、「変更後に空きがない」を検査できない |
| `after: '変えない'` の文字列で表す | 出力の言語ごとに語が変わり、機械で判定できない |
| 条件の値を `values` の添字で指す | Spec だけでは表が読めない（Markdown・JSON に値が出ない）。事実の値の並びを変えると意味が変わる |
| AC の ID を判定表の行に持たせる | AC が根拠を指す向き（`factIds` / `codeFindingIds`）と逆になる。人間が AC を消したときに、行の側の参照が残る |
| 畳んだ行の重なりだけを検査する | 同じ組み合わせを「変えない」行と「変える」行に二重に書いた表が通る |
| AC と見え方の行の ID の参照を SpecLint のルールにする | 参照の一致は Spec の形の問題で、`testPlan.criterionId` はスキーマで落としている。前例にそろえた |
| `DECISION_TABLE_MISSING` を error にする | アップグレード前に止まった、事実のある run の草案が確定で落ちる。PM の事後検証でだけブロッキングにすれば、新しく作る草案には必ず判定表が付く |
| 網羅を直積の列挙で検査する | 事実が十数件で数十万通りになり、検査も報告も爆発する |
| 手数の上限を超えたら warning にして通す | 確かめていない表を通すことになり、抜けを見逃す |
| コードの事実がない run で、顧客の事実だけから判定表を作る | 顧客の事実には取りうる値と今の結果がなく、今の動きを推測で書くことになる（ADR-0005 の規則1に反する） |
| 見え方の行数（10 行）を SpecLint のルールにする | Issue の設計メモのとおり、実データを見てから決める。目安はプロンプトにだけ置く |
| 見え方を判定表から機械で作る（Markdown の整形で組み立てる） | 判定表はコードの言葉で書かれ、起票者の言葉に直せない。誰が・どの場面でという括り方も判定表の行とは一致しない |
| 変えない行を1つずつ AC で覆わせる | 畳んだ行まで AC が要り、AC が判定表の写しになる。代表1つ以上にした |
| 見え方の ID を `S1` / `V1` にする | `S` は Triage の `requestedSolutions` と同じ。ほかの Spec の項目（`AC-` / `PH-` / `PR-`）にそろえてハイフン付きの2文字にした |
| ルーブリックのアンカー文に判定表を入れる | holdout の物差しが変わり、baseline と比べられなくなる。判定表の機械で見られる性質は決定論チェックで落とせる |
