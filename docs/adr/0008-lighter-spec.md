# ADR-0008: 仕様は見え方だけを決め、作り方はエンジニアに任せる

- 状態: 採用（#43 で実装）
- 日付: 2026-12-15
- 関連: [architecture.md §3.2](../architecture.md#32-pm-の出力ルール), [architecture.md §3.3](../architecture.md#33-spec-critic-の観点別モデルまたは別プロンプトで実行), [architecture.md §5.3.2](../architecture.md#532-prd--design-doc--ai-spec-の責務), [architecture.md §9.1](../architecture.md#91-評価軸と重み既定ルーブリック-default-v1), [ADR-0003](0003-schema-version-compatibility.md), [ADR-0004](0004-prohibitions.md), [ADR-0007](0007-requester-gate.md), Issue [#43](https://github.com/iwasawahideto/kuroko/issues/43)

## 文脈

kuroko の Spec は長い PRD を避けるための短い構造化データだが、まだ重い。Issue #43 では、仕様が決めるのは「見え方」（誰に・どの場面で・何がどう見えるか）だけにして、作り方（コンポーネントの分け方・値や関数の名前・余白の px・使う部品）はエンジニアに任せたい、とした。作り方まで仕様が決めると、エンジニアがもっと簡単な作り方に気づいても変えられなくなる。

今のコードを調べると、重さの出どころは項目ごとに違った。

- **`priorityRules`**: スキーマは `min(1)`（`contracts/spec.ts`）、SpecLint は空なら `PRIORITY_EMPTY`（error）、確定の不変条件も空を拒む（`finalizeBlockers`）。そのうえで PM の事後検証が3件以上を求めていた（`PM_MIN_PRIORITY_RULES = 3`・`PRIORITY_RULES_TOO_FEW`）。Golden Dataset の `idealSpec` 11 件はすべて3件で、うち 9 件の1件は「対応範囲を広げるか迷う → 今の範囲だけ」の形で、非対象（`outOfScope`）と同じことを繰り返している。件数を満たすための行になっている
- **`constraints`・`risks`・`testPlan`・`affectedAreas`・`dependencies`**: スキーマはすでに `.default([])` で、構造化出力の JSON Schema でも `required` に入らない（ai@7 は `io: 'input'` で変換する）。PM のプロンプトも件数を求めていない。重くしていたのは既定ルーブリックのアンカーで、Completeness の 4 点は `affectedAreas` と制約か禁止事項、Boundary clarity の 3 点は影響範囲、Testability の 4 点は具体的な `testPlan` を求めていた。採点で上を取るには、根拠がなくても埋めることになる
- **作り方**: PM のプロンプトにも Critic の観点にも、作り方を書かない・書いたら指摘する、という規則がない
- **作る重さ**: Critic（`critic-v4`）が見るのは、推す案（仮）の作る重さがコードの事実に支えられているか（`unsupported`）だけで、「同じ見え方をもっと小さく作れる」「見え方は変わるがもっと小さく作れる」は見ていない

Issue のコメントで次のことを確かめた。

- Critic の位置は今のまま（PM の草案の直後、起票者への確認のゲートの前）。変えるのは扱いで、見え方が変わらない Critic の提案は草案に取り込み、見え方が変わる案だけをゲートの選択肢（推す案のほかの案）として出す
- 「推す答えは、困りごとが片付く中で一番小さく作れる案にする」は #42 の `pm-v4` の規則 11 で実装済み。重ねて書かない
- `priorityRules` を任意にするならルーブリックのアンカーの意味が変わる。版を上げ、軸ごとの重みとアンカーの変更理由を残す
- `testPlan` などを任意にするなら、`testPlan[].criterionId` の参照検査が空の配列で通ることを確かめる

## 決定

### 1. 項目ごとの扱い

| 項目 | 契約（スキーマ） | PM の事後検証 | PM のプロンプト（`pm-v5`） | ルーブリック（`version: '3'`） |
|---|---|---|---|---|
| `priorityRules` | `min(1)` のまま（2） | 3件以上の検査をやめる（`PM_MIN_PRIORITY_RULES` と `PRIORITY_RULES_TOO_FEW` を消す）。1件以上はスキーマが見る | 起こりそうな衝突だけを1件以上。件数を増やすためだけに書かない | 迷いどころは優先ルール・推す案・質問のどれで答えてもよく、件数を問わない |
| `constraints` | `.default([])` のまま | 変えない | 事実から書けるものがあるときだけ書き、なければ空にする | 空でも減点しない（書いたなら根拠があること） |
| `affectedAreas` | 同上 | 変えない | 同上 | 同上 |
| `risks` | 同上 | 変えない | 同上 | アンカーに出てこない（変えない） |
| `dependencies` | 同上 | 変えない | 同上 | アンカーに出てこない（変えない） |
| `testPlan` | 同上 | 変えない | 同上 | 任意。書いたなら AC と食い違わないこと |
| `prohibitions` | `.optional()` のまま（ADR-0004） | 変えない | 変えない | 書いたなら根拠があること（今と同じ） |
| `goals`・`acceptanceCriteria`・`outOfScope` | `min(1)` のまま | 変えない | 変えない | 変えない |

`testPlan[].criterionId` の参照検査（`refineSpecReferences`）は配列を1件ずつ見るだけなので、空の配列でそのまま通る。`priorityRules` 1件で `constraints`・`affectedAreas`・`risks`・`dependencies`・`testPlan` のキーがない Spec が、スキーマ・SpecLint・PM の事後検証を通ることをテストで固定した。

### 2. `priorityRules` の下限は1件にし、スキーマは変えない

Issue の「最低件数を外すか、1 件にする」のうち、1件にする方を取る。

- [ADR-0003](0003-schema-version-compatibility.md) の基準は「古いライブラリが新しいデータを読めなくなるか」。`min(1)` を外して空の配列を許すと、新しいライブラリが書いた `priorityRules: []` の Spec を古いライブラリが `min(1)` で拒む。列挙値の追加と同じく、読めなくなる方向の変更なので `schemaVersion` を上げる変更になる
- `schemaVersion` は全契約で1つ（`SCHEMA_VERSION`）なので、上げると `RunSnapshot`・`EvalBaseline` なども含めて読み分けが要る。Spec を軽くするために払う費用として大きすぎる
- 1件ならスキーマも SpecLint の `PRIORITY_EMPTY`（公開のルール ID）も確定の不変条件も変えずに済み、新旧のライブラリが互いのデータを読める
- PM の事後検証の3件以上は消す。1件以上はスキーマが見るので、PM 専用の検査は要らない（`DraftCheckCode` は公開していない）
- 1件も要らない Spec が必要になったら、`schemaVersion` を上げる変更として別に扱う

### 3. PM は作り方を書かない

PM のシステムプロンプトの冒頭に「Spec は見え方だけを決め、作り方はエンジニアに任せる」を足し、規則 13 を足した（旧 13 は 14 になった）。

> Decide only what people will see: who, in which situation, and what they see or get. Never decide how to build it, such as how to split it into components, the names of values or functions, sizes such as pixel margins, or which parts or libraries to use. Leave that to the engineers, so that they can take a simpler way to build the same thing.

- AC の `then` が画面・API のレスポンス・ログ・メトリクスで観測できること（規則 2）は変えない。外から見える結果は見え方に含む
- 今ある API や画面への依存（`dependencies`）を書くのは作り方ではない。新しく作るものの形を決めることが作り方
- 規則 7（`priorityRules`）と規則 10（`constraints` など）を 1 のとおりに書き換えた

### 4. Critic にエンジニアの目を足す

観点は既存の指摘の種類（`aspect`）に収め、種類は足さない。

| 観点 | `aspect` | 重要度 | 出る run | 扱い |
|---|---|---|---|---|
| 作り方まで決めすぎているところ | `scope_creep` | medium | すべて | PM が改稿で外す |
| 同じ見え方をもっと小さく作れる案 | `scope_creep` | medium | コードの事実がある run | 見え方が変わらないので、PM が改稿で取り込む |
| 作る重さと懸念（変えた行と一緒に変わる `alsoUsedAt` の場所など） | `missing` | medium | コードの事実がある run | PM が改稿で見え方・AC に足す。推す案の作る重さが事実に合わないものは、今までどおり `unsupported` |
| 見え方は変わるが、もっと小さく作れる案 | `missing`（`alternative` つき） | medium | コードの事実がある run | PM は草案の見え方を変えず、推す案のほかの案（`proposal.alternatives`）に足す。起票者への確認のゲートで「ほかの案」として出る |

- **種類を足さない**: `z.enum` への値の追加は ADR-0003 で `schemaVersion` を上げる変更になる。作り方を決めることは「Spec が決める範囲を超えている」ので `scope_creep` の定義を広げ、見え方が変わる小さい案は「起票者に見せるべき案が抜けている」ので `missing` にした。PM の改稿が失敗して medium の `scope_creep` が解消しないまま残ったときに、ゲートの種類が `scope` になるのも意味が合う（改稿が成功していれば medium の指摘はゲートの種類に効かない）
- **作り方の観点だけはすべての run に出す**: 作り方を書いたかどうかは草案だけで判断できる。作る重さに関わる3つは、コードの事実（`alsoUsedAt` など）がないと推測になるので、事実がある run の節（`CRITIC_CODE_FINDING_RULES`）にだけ書き、「重さはコードの事実からだけ判断し、ほかから推測しない」と指示した
- **`CritiqueFinding.alternative`（任意）を足す**

```ts
const CritiqueFinding = z.object({
  id: z.string(),
  aspect: z.enum(['contradiction', 'unverifiable', 'unsupported', 'missing', 'scope_creep', 'terminology']),
  severity: z.enum(['high', 'medium', 'low']),
  message: z.string(),
  targetIds: z.array(z.string()).default([]),
  alternative: ProposalAlternative.optional(),
})
```

  形は推す案のほかの案（`ProposalAlternative`。`statement`・`effort`・`codeFindingIds`）と同じにした。PM はそのまま `proposal.alternatives` に移せる。見え方が変わるかどうかを Critic が `alternative` の有無ではっきり示すので、PM が指摘の文から読み取らずに済む。`targetIds` には、その分かれ目の推す案の前提の ID（なければ変わる行と見え方の ID）を入れさせる
- **推測の重さと、足せない案を通さない**: `critiqueSpec` は `missing` の指摘の `alternative` を次の順で確かめ、どれかに当たれば**指摘ごと捨てる**（件数はログの `droppedAlternatives`）
  - `codeFindingIds` が1件もないか、その run のコードの事実にない ID を含む（コードの事実のない run では必ず当たる）
  - `targetIds` が `proposal` を持つ前提を指し、そのほかの案がどれもすでに `PROPOSAL_MAX_ALTERNATIVES`（3）件ある
  - `targetIds` が `proposal` を持つ前提を指さず、草案の推す案（仮）がすでに `REQUESTER_MAX_DECISIONS`（3）件ある

  `alternative` だけを外して指摘を残すと、根拠のない作る重さや、足す先のない案が指摘の文のまま PM の改稿に届き、PM が見え方を書き換えるか、文から案を拾ってしまいうる。規則 14 に当てはまらない `alternative` の指摘には、PM が正しく取れる扱いがないので捨てる。上限で捨てるのは、足すとスキーマ（`alternatives` の `max(3)`）に反して改稿が失敗するか、推す案が4件になって起票者への確認のゲートが開かなくなるため。`missing` 以外の指摘に付いた `alternative` は外し、指摘は残す（矛盾などは直す必要があるため）。Critic の規則にも「ほかの案がすでに3件なら出さない」「推す案がなく、推す案がすでに3件なら出さない」を書いた
- **Critic の位置は変えない**: PM の草案の直後、起票者への確認のゲートの前。軽い案と作る重さを、起票者への1往復に載せられる

### 5. PM の改稿での扱い

コードの事実がある run の PM の規則に 14 を足した。

- `alternative` つきの指摘は、見え方が変わるので起票者が選ぶ。PM は草案を書き換えず、`targetIds` の推す案の `proposal.alternatives` に、起票者の言葉で作る重さと根拠の事実を添えて足す。その分かれ目に推す案がなければ、草案が今従っている答えを新しい推す案（仮）にし、指摘の案をほかの案にする。推す案がすでに3件なら新しい推す案は作らない（Critic の側でも、足せない案は捨てている）
- `alternative` のない「同じ見え方をもっと小さく作れる」指摘は、見え方が変わらないので、草案を直して取り込む
- 推す案は入れ替えない。Critic の案の方が小さくても、それで困りごとが片付くかどうか（見え方が変わってよいか）は起票者が決めることで、入れ替えると判定表・見え方・AC を全部書き直すことになる
- 足したほかの案は、PM の事後検証（`TEXT_TOO_LONG`・`NUMBER_UNSOURCED`・`CODE_FINDING_UNKNOWN`）と次の周の Critic（`terminology` など）を、推す案のほかの案と同じく通る

### 6. ルーブリック: `default-v1` の `version` を `'3'` に上げる

アンカー文を変えたので `version` を上げる（#47 の前例どおり `id` は `default-v1` のまま）。採点プロンプトのテンプレート（`eval/prompts.ts`）の文言は変えていないので `judge-v1` のまま。重みは変えない（7軸とも見るものは残り、軸の間の重要さの順も変わらないため。重みを変えると旧版との点の比較がさらに難しくなる）。

| 軸（重み） | 点 | 旧（version 2） | 新（version 3） | 理由 |
|---|---|---|---|---|
| Testability（0.20） | 3 | すべての AC の期待結果に数値・文言・状態があるが、testPlan が具体的でない（手順・対象・環境のどれかが無い） | すべての AC の期待結果に数値・文言・状態があるが、どう確かめるか（用意する状態・操作・見る場所のどれか）が読み取れない AC がある | `testPlan` を任意にした。確かめ方は AC の given / when / then と `verification` から読めればよい |
| | 4 | 各 AC に検証手段と数値・文言・状態つきの期待結果があり、testPlan もそのままテストに書ける | 各 AC に検証手段と数値・文言・状態つきの期待結果があり、そのまま確かめる手順に書ける（testPlan は任意。書いてあれば AC と食い違わない） | 同上 |
| Boundary clarity（0.15） | 2 | 主な非対象は書かれているが、理由か影響範囲のどちらかが不足している | 主な非対象は書かれているが、理由か、変える範囲の境目（どこまで変え、どこを今のまま保つか）のどちらかが不足している | 影響範囲（`affectedAreas`）は任意にした。見るのは、どこまで変え、どこを今のまま保つかの境目が分かるか |
| | 3 | 非対象に理由があり、制約か禁止事項と、影響範囲も書かれている | 非対象に理由があり、変える範囲の境目（今のまま保つ見え方・制約・禁止事項、または変更が及ぶ影響範囲のどれか）も書かれている | 同上。旧 3 を満たす Spec は新 3 も満たす |
| | 4 | 非対象と理由、制約か禁止事項、影響範囲が具体的で、顧客が不要と言った範囲をすべて含み、禁止事項は根拠のあるものだけ | 非対象と理由、変える範囲の境目が具体的で、顧客が不要と言った範囲をすべて含み、書かれた制約・禁止事項・影響範囲は根拠のあるものだけ（根拠がなければ空でよい） | 根拠のない制約や影響範囲で埋めることを上の点にしない |
| Ambiguity handling（0.15） | 説明 | 迷ったときの優先順位ルールと、未確定事項の扱いが明示されているか | 迷いそうな分かれ目に答え（優先順位ルール・推す案つきの確認待ちの前提・質問のどれか）があり、未確定事項の扱いが明示されているか | `priorityRules` の下限を1件にした。分かれ目には ADR-0007 の推す案（仮）でも答えられる |
| | 1〜4 | 「優先順位ルール」「優先ルール」が形だけ／一部／主な衝突に／分岐ごとに | 「分かれ目への答え」「優先ルールか推す案か質問」が形だけ／一部／主な分かれ目に／分かれ目ごとに（4 は「優先ルールの件数は問わない」） | 同上。答えの置き場所を広げただけで、旧アンカーを満たす Spec は新アンカーも満たす |
| Completeness（0.15） | 説明 | 誰が・何に困り・どうなれば解決かが揃っているか | 誰が・何に困り・どの場面で何が見えれば解決かが揃っているか | Spec が決めるのを見え方に絞った |
| | 3 | 事実・課題・期待結果は揃うが、affectedAreas が空か、constraints と prohibitions がどちらも空か、原文の事実のうち Spec のどこにも出てこないものが1つある | 事実・課題・期待結果は揃うが、原文の事実のうち Spec のどこにも出てこないものが1つあるか、影響を受ける利用者のうち、どの場面で何が見えるかを AC か見え方から読み取れない人がいる | 空の `affectedAreas`・制約で減点しない。代わりに見え方の網羅を見る |
| | 4 | 事実・課題・期待結果に加えて affectedAreas と、constraints か prohibitions が書かれ、原文の事実がすべて Spec のどこかに出てくる | 事実・課題・期待結果が揃い、影響を受ける利用者ごとにどの場面で何が見えるかを AC か見え方から読み取れ、原文の事実がすべて Spec のどこかに出てくる（affectedAreas・constraints・prohibitions が空でも減点しない） | 同上 |
| Scope discipline（0.10） | 説明 | 要望を超えた解決策の押し付けや、依頼外の機能追加がないか | 同じ文に「作り方（部品の分け方・新しく作る値や関数の名前・余白などの寸法・使う部品）まで決めていないか（今ある API や画面への依存を書くのは作り方ではない）」を足した | 作り方を Spec の範囲の外にした |
| | 2 | 要望の範囲に収まっているが、顧客提案の採否や理由が書かれていない | 同じ文に「か、作り方の一部まで決めている」を足した | 同上 |
| | 3・4 | （作り方の条件なし） | 「作り方を決めておらず」を足した（4 の顧客提案がないときの例外も同じ） | 同上 |
| Grounding（0.20）・Actionability（0.05） | — | — | 変えない | 見え方に絞っても意味が変わらない |

**既存のケースで採点が下がらないことの見通し**: 新しいアンカーは、旧アンカーの条件を外すか、答えの置き場所を広げたもので、旧アンカーを満たす Spec は新アンカーも満たす。例外は条件が増えた次の4つで、(a) Completeness 3・4 の「利用者ごとにどの場面で何が見えるかを AC か見え方から読み取れる」、(b) Scope discipline 2〜4 の「作り方を決めていない」、(c) Boundary clarity 4 の「書いた制約・影響範囲は根拠のあるものだけ」（旧 4 で根拠を求めていたのは禁止事項（`constraints` の「〜しない」を含む）だけ）、(d) Testability 4 が AC ごとに「そのまま確かめる手順に書ける」と読めること（旧 4 は `testPlan` に求めていた）。Golden Dataset の `idealSpec` 11 件を読み、(a) はすべての AC が誰が（given）・どの場面で（when）・何が見えるか（then）の形で書かれていること、(b) は作り方を決めた項目がないこと（`gd-012` の `dependencies` の「請求 API の planStartDate」と `gd-107` の「GET /reports/sales」は今ある API への依存）、(c) は `affectedAreas` がすべて原文かコードの事実（`gd-012` の請求書一覧は K3 の `alsoUsedAt`）にある画面・機能で、`constraints` は「〜しない」の形（旧 4 でも根拠を求めていた）か原文にあるもの（`gd-011` の「編集できるのは予定を作った本人に限る」）であること、(d) はすべての AC の given / when / then に用意する状態・操作・見る場所が書かれていることを確かめた。API キーがないので LLM 採点では確かめていない。決定論チェック（`npm run eval -- --deterministic-only`）は全件通る。`baseline.json` はまだないので作り直すものはない（作るときは `version: '3'` で作る）。

### 7. 版

- PM `pm-v5`・Critic `critic-v5`: 事実のない run のプロンプトも変わる（§9.2.1 の規則）
- 採点プロンプト `judge-v1` のまま（テンプレートの文言は変えていない）
- 既定ルーブリック `default-v1` の `version: '3'`

## 後方互換

[ADR-0003](0003-schema-version-compatibility.md) に従い、**`schemaVersion` は `'1'` のまま上げない**。Spec のスキーマは変えておらず、Critique に任意のフィールド（`CritiqueFinding.alternative`）を足しただけ。

| 場面 | 結果 |
|---|---|
| `priorityRules` 3件以上などを持つ既存の Spec・`idealSpec`・保存済みの run を新しいライブラリで読む・確定する | 通る。スキーマ・SpecLint・確定の不変条件は変えていない |
| 新しいライブラリが書いた Spec を古いライブラリで読む | 通る。`priorityRules` は1件以上のまま |
| `alternative` を持つ `CritiqueReport`（run に保存される）を古いライブラリで読む | 通る。`z.object` が未知のキーを捨てるので `alternative` は消える |
| `alternative` のない古い `CritiqueReport` を新しいライブラリで読む | 通る（`alternative` は `undefined`） |
| アップグレード前に止まった run を `resume()` する | 改稿は `pm-v5`・Critic は `critic-v5` で行う。保存された状態の形は同じ |
| 旧版（`version: '2'`）の採点結果・baseline と比べる | 版が違うので回帰ゲートは今までどおり `skipped`（理由つき）。比べるには作り直す |

## 結果

良い面:

- PM は件数を満たすためだけの優先順位ルールと、根拠のない制約・影響範囲・テスト計画を書かなくてよくなる。採点もそれで減点しない
- 作り方を書かないことが PM の規則になり、書けば Critic が指摘して PM が外す
- 同じ見え方をもっと小さく作れる案は改稿で取り込まれ、見え方が変わる小さい案は作る重さつきで起票者に届く。どちらも今の1往復（起票者への確認のゲート）に収まる
- 推測の重さは、事実の ID で裏づけられない限り起票者に届かない
- Spec のスキーマと `schemaVersion` は変わらない

悪い面・既知の限界:

- `priorityRules` は1件は要る。衝突のない変更でも1件書くことになる（なくすには `schemaVersion` を上げる）
- Critic の最後の周（2周目）に出た medium の指摘は今までどおり改稿されない。`alternative` つきの指摘も、2周目に初めて出ると起票者に届かない
- 作り方を書いたかどうか、見え方が変わるかどうかは、Critic と PM のプロンプトに頼る。機械で落とす検査（SpecLint のルール）は足していない
- `alternative` の根拠の検査は、事実の ID が実在するかまでで、その事実が本当にその重さを支えているかは Critic（次の周の `unsupported`）に頼る
- 新しいアンカーで採点が下がらないことは、決定論チェックと `idealSpec` の読み合わせでしか確かめていない。実モデルでの確認が要る（#35）
- 起票者の `edit` のあと Critic をかけ直したとき、`alternative` つきの指摘で PM が新しい推す案を作ると、起票者への確認がもう一度開きうる（起票者との往復が2回になる。ゲートの予算 `maxHumanGates` で上限はある）

## 検討した代替案

| 案 | 採用しなかった理由 |
|---|---|
| `priorityRules` を任意（空の配列を許す）にし、`schemaVersion` は `'1'` のまま | 古いライブラリが新しい Spec（`priorityRules: []`）を `min(1)` で拒む。ADR-0003 の基準では版を上げる変更で、上げずに出すと読めない Spec が黙って生まれる |
| `priorityRules` を任意にし、`schemaVersion` を `'2'` に上げる | `schemaVersion` は全契約で1つなので、`RunSnapshot`・`EvalBaseline` などの読み分けか移行が要る。1件の下限を外すことに比べて費用が大きい |
| `priorityRules` を Spec から消す | 破壊的な変更。迷いどころのうち、推す案や質問にならない衝突（「表示の正しさと速さがぶつかったら」）の置き場所がなくなる |
| `constraints` などを `.optional()` に変える | 今の `.default([])` で、モデルは省略でき、読み手は配列として扱える。`.optional()` にすると `Spec` 型の出力が `undefined` を含み、利用側のコードがコンパイルできなくなる（ADR-0004 の `prohibitions` とは逆の理由で、すでに必須でない） |
| Critic の指摘の種類に `over_specified`・`simpler_option` を足す | 列挙値の追加は ADR-0003 で `schemaVersion` を上げる変更。既存の `scope_creep` / `missing` の定義を広げれば表せる |
| `alternative` を持たせず、指摘の文だけで案を伝える | 見え方が変わるかどうかを PM が文から読み取ることになり、作る重さの根拠（事実の ID）も機械で確かめられない |
| Critic の案をパイプラインがそのまま `proposal.alternatives` に足す（PM を通さない） | 起票者の言葉への書き直しと、PM の事後検証（`TEXT_TOO_LONG`・`NUMBER_UNSOURCED`）を通らない。推す案のない分かれ目では、足す先の前提を作れない |
| Critic の案の方が小さければ推す案を入れ替える | 見え方が変わってよいかは起票者が決める。入れ替えると判定表・見え方・AC を全部書き直し、確かめ直すことになる |
| Critic を起票者への確認のゲートの後に回す | 起票者が選んだあとに「もっと小さい案がある」が出て、往復が2回になる（Issue のコメントで合意） |
| 作り方を検出する SpecLint のルール（px・camelCase・コンポーネント名の正規表現）を足す | 言語・業界・UI の種類に依存し、汎用のライブラリとして誤検知が多い（観測できる画面の文言や今ある API の名前を AC に書くのは正しい）。Critic で拾う |
| ルーブリックの `id` を `default-v2` にする | #47 の前例（アンカー文の変更は `id` を変えず `version` を上げる）に合わせた。`id` は軸の構成が変わったときに変える |
| ルーブリックの重みを変える（Boundary clarity を下げるなど） | 7軸とも見るものは残る。重みも変えると、旧版との点の差がアンカーの変更によるものか重みによるものか分からなくなる |
