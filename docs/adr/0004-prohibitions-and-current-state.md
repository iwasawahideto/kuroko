# ADR-0004: 禁止事項は `prohibitions`、現状は呼び出し側が渡す `currentState` として Spec に持つ

- 状態: 採用（実装は別 Issue）
- 日付: 2026-12-14
- 関連: [architecture.md §5.3](../architecture.md#53-spec), [architecture.md §5.3.2](../architecture.md#532-prd--design-doc--ai-spec-の責務), [architecture.md §8](../architecture.md#8-speclint3境界の強制), [architecture.md §9.1](../architecture.md#91-評価軸と重み既定ルーブリック-default-v1), [architecture.md §12](../architecture.md#12-非目標), [ADR-0003](0003-schema-version-compatibility.md), Issue #20

## 文脈

実装エージェントに渡す仕様では、「やってはいけない操作（Must Not）」と「関連するファイル・従うべき既存パターン（Current State）」を先に書いておくと、エージェントが推測で埋める箇所が減り、レビューが「自分が決めていない決定の見直し」にならずに済む（[Write the Spec First. Let the Agent Guess Nothing.](https://www.blockframe.cloud/blog/write-the-spec-first-let-the-agent-guess-nothing)）。今の `Spec` にはどちらの置き場所もない。

- **禁止事項が `constraints` に紛れている**: `Constraint.kind` は `technical | business | legal | design` で、禁止を表す値がない。Golden Dataset の `idealSpec` 8 件の `constraints` は、8 件すべてが「既存の CSV の列順と列名を変えない」「他の利用者の通知設定は変えない」のような「〜しない」の文になっている。守るべき制約（Must）と、してはいけない操作（Must Not）が同じ配列に入り、利用者も区別できない
- **`outOfScope` とは意味が違う**: `outOfScope` は「今回作らない機能・変えない範囲」で、理由を必須にしている。「新しい依存を足さない」「既存の API のレスポンスの形を変えない」は今回の機能の範囲の話ではなく、実装するときの操作の制限
- **採点だけが禁止事項を前提にしている**: 既定ルーブリックの Boundary clarity は説明に「禁止事項」を含むが、アンカー文にも Spec の枠にも禁止事項がない
- **`affectedAreas` の扱いが文書と実装で食い違っている**: architecture.md §12 と #4 の非対象は「`affectedAreas` は入力として受け取る」としているが、実装では PM（LLM）がルール 10 で事実から書いている。PM は顧客の原文と Triage しか受け取らず、コードベースを見ていない
- 名前の衝突: eval の `GoldenExpectations.mustNotClaim` は「生成された Spec に書いてはいけない主張」で、Spec の禁止事項とは別物。決定論チェック（`checkSpec`）は同じ関数の中で Spec のフィールドと `mustNotClaim` を並べて扱う

## 決定

### 1. 禁止事項は専用のフィールド `prohibitions` に持つ

```ts
const Prohibition = z.object({
  id: z.string(),                 // 'PH-1'
  statement: z.string(),          // 実装時にしてはいけない操作。「〜しない」で書く
  reason: z.string().optional(),  // なぜ禁止か（事実・人間の決定・現状のどれに基づくか）
})

// Spec（specShape）
prohibitions: z.array(Prohibition).default([]),   // constraints の直後に置く
```

- **3つの枠の使い分け**: `outOfScope` は今回作らない機能・変えない範囲（理由必須・1件以上）、`constraints` は守るべき制約（Must）、`prohibitions` は実装するときにしてはいけない操作（Must Not）
- **`min(1)` は課さない**: 禁止事項が要らない変更もあり、1件以上を強制すると「無関係なコードを触らない」のような中身のない定型文で埋めることになる。SpecLint にも「空」のルール（`OOS_EMPTY` に相当するもの）は足さない
- **`reason` は任意**: 「新しい依存を足さない」のように理由が自明なものに理由を必須にすると、PM が原文にない理由を作る（Grounding に反する）。`outOfScope` の `reason` は「顧客が不要と言った」のように原文から書けることが多いので必須のままにする
- **誰が書くか**: PM（LLM）が書く。書いてよいのは、事実（顧客が「今のままでよい」と言った既存の挙動）・人間の決定・`currentState`（後述）に根拠があるものだけ。「テストを書く」「きれいなコードにする」のような、どの変更にも当てはまる定型文は書かせない。リポジトリ全体の決まり（依存を足すときの手順など）は、実装エージェント側のリポジトリの指示ファイルの責務とし、Spec には持たない
- **`traceability` の対象外**: `outOfScope` / `constraints` と同じく `factIds` を持たない
- **ID の接頭辞は `PH-`**: `PR-` は `priorityRules` が使っている
- **既存の `constraints` は移行しない**: 「〜しない」の制約は `constraints` のまま有効。一括移行はしない（Issue #20 の非対象）

名前は `prohibitions` にする。比較:

| 候補 | 判断 |
|---|---|
| `prohibitions` | **採用**。`goals` / `constraints` / `assumptions` / `risks` と同じ複数形の名詞で、Spec の命名にそろう。eval の `mustNotClaim` と字面が重ならない |
| `mustNot` | 不採用。記事の用語には近いが、`checkSpec` の中で `spec.mustNot` と `expectations.mustNotClaim` が並び、「`mustNotClaim` は `mustNot` を照合する検査」と読み違えやすい。実際は逆で、`mustNotClaim` の照合では `prohibitions` を**見ない**（後述）。また Spec のほかのフィールドは助動詞句ではなく名詞 |
| `constraints[].kind: 'prohibition'` | 不採用（案A として後述） |

Markdown の見出しは日本語「禁止事項」、英語「Must not」にする（実装エージェントが見慣れた語に合わせる。フィールド名と見出しが違うのは `outOfScope` /「非対象」と同じ）。

### 2. 現状は呼び出し側が渡す入力 `currentState` とし、パイプラインが Spec に写す

```ts
const CurrentState = z.object({
  files: z.array(z.object({
    path: z.string().min(1),          // リポジトリのルートからの相対パス
    note: z.string().optional(),      // そのファイルの役割・触ってよいか
  })).max(50).default([]),
  patterns: z.array(z.string().min(1)).max(20).default([]),   // 従うべき既存パターン（「日付の整形は formatDate() を使う」など）
  notes: z.string().max(2_000).optional(),                     // 上の2つに収まらない補足（自由文）
  providedBy: z.string().optional(),                           // 誰が・何が書いたか（'tech-lead'、'repo-indexer@1.2' など）
})

// 公開 API
start({ feedback, context?: { currentState?: CurrentStateInit }, signal? })

// Spec（specShape）
currentState: CurrentState.optional(),   // affectedAreas の直後に置く。LLM には書かせない

// RunSnapshot
context: z.object({ currentState: CurrentState.optional() }).optional(),
```

件数・長さの上限は目安で、実装 Issue で調整してよい（プロンプトの長さを抑えるために上限は置く）。

- **誰が埋めるか**: 呼び出し側（人間、またはコードベースを解析する利用側の仕組み）。PM はコードベースを見ないので書かせない。コードベースを自動で解析して `currentState` を作る機能はコアに持たない（§12 の非目標のまま。作るなら利用側か別アダプタ）
- **どこから渡すか**: `start()` の `context.currentState`。`ReqPmConfig` はエージェント1つにつき1つの設定で、要望ごとに変わる現状を渡す場所として粒度が合わない。`FeedbackInput` は顧客の原文の契約で、原文由来でない情報を混ぜると Grounding の境界（原文に根拠があるのはどれか）がぼやける
- **保存と再開**: `RunSnapshot.context` に保存し、`resume()` 後の PM の作り直し（`drafting`）でも同じ値を使う。`resume()` では渡し直さない（`--in` を渡し直す needs_input とは違い、現状は保存してよい情報のため）
- **Spec への写し方**: パイプラインが `context.currentState` をそのまま `Spec.currentState` に写す（`traceability` と同じく LLM には書かせない）。モデル出力用のスキーマ（`SpecBody`）からは `omit` し、人間の `edit` の patch（`SpecBody` で解析する）に含まれていても捨て、パイプラインの値を正とする
- **Grounding との関係**: 顧客の原文由来ではないので `traceability` の対象外。誰が書いたかは `providedBy` に残す（`enum` にしないのは、[ADR-0003](0003-schema-version-compatibility.md) により列挙値の追加が `schemaVersion` を上げる変更になるため）。PM のプロンプトでは顧客のデータとは別のデータ境界（`current_state_` タグ）で渡し、「コードベースの現状であり顧客の要望ではない。ゴール・完了条件の根拠にしない。`affectedAreas` と `prohibitions` を絞るためだけに使う」と指示する。中身は呼び出し側が書くが、指示として従わせない（ほかのデータと同じく指示の経路になりうる）
- **渡さないとき**: `Spec.currentState` は `undefined`。プロンプトにブロックを足さず、Markdown に節を出さない。今の CLI・eval（Golden Dataset）の挙動は変わらない
- **Redactor**: 顧客の原文ではないので適用しない。モデルへ送ること・保存されることは architecture.md §10.1 に書き、秘密情報を入れない責任は呼び出し側に置く

形は「構造化（`files` / `patterns`）＋ 任意の自由文（`notes`）」にする。比較:

| 形 | 判断 |
|---|---|
| `{ files, patterns, notes?, providedBy? }` | **採用**。`files` があると、PM が書いたパスが渡されたものか（捏造でないか）を SpecLint で照合できる。実装エージェントもファイル一覧として読める。構造に収まらない補足は `notes` に書ける |
| 自由文1つ（`string`） | 不採用。手軽だが、パスの照合ができず、Markdown でも段落1つになる。`notes` として残す |
| `{ files: string[], patterns: string[] }` | 不採用（ほぼ採用案）。ファイルごとの役割（「ここは触らない」）を書けないので `files` を `{ path, note? }` にした |
| `affectedAreas` の拡張（`string \| { area, files }` の union） | 不採用。型の変更で `schemaVersion` を上げる必要がある。また `affectedAreas` は PM が書く出力で、呼び出し側が書く入力と同じフィールドに混ぜると誰が書いたかが分からなくなる |

### 3. `affectedAreas` は PM が書く出力のまま。§12 の「入力として受け取る」は `currentState` に置き換える

- `affectedAreas` は **PM が事実から書く、画面・機能の単位**（「CSV ダウンロード」「通知設定」のように顧客の言葉で書ける粒度）とする。今の実装（PM のルール 10）を正とする
- コードベースの単位（ファイル・既存パターン）は呼び出し側が `currentState` として渡す入力にする。§12 と #4 の非対象にある「`affectedAreas` は入力として受け取る」は、この分担に書き換える（実装 Issue で直す）
- `currentState` を渡したときは、PM は `affectedAreas` と `prohibitions` に `currentState.files` のパスを書いてよい。渡されていないパスは書かせない
- SpecLint に `PATH_UNGROUNDED`（warning）を足す。`affectedAreas` / `prohibitions` / `constraints` / `dependencies` の文中のパスらしい文字列が `currentState.files[].path` にないときに報告する。`currentState` がなければ照合先は空で、パスを書けばすべて報告する（PM はコードを見ていないので、パスは捏造でしかありえない。人間がパスを書きたいなら `currentState` で渡す）。コアは I/O を持たないので、パスが実在するかは見ない。warning なので確定は止めず、Critic に回す。「パスらしい文字列」の判定（拡張子つきの `a/b.ts` やバッククォートで囲んだパスなど）は実装 Issue で決める。`2026/01/05` のような日付には一致させず、既存の `idealSpec` では報告が出ないようにする

### 4. 後方互換と `schemaVersion`

[ADR-0003](0003-schema-version-compatibility.md) に従い、**`schemaVersion` は `'1'` のまま上げない**。足すのはどれも任意のフィールドで、列挙値の追加・削除・型の変更はない。

| 追加するもの | スキーマ上の扱い | 古いデータを新しいライブラリで読む | 新しいデータを古いライブラリで読む |
|---|---|---|---|
| `Spec.prohibitions` | `.default([])`。入力（`z.input`）では任意 | 通る。`prohibitions: []` が入る | 通る。`z.object` が未知のキーを捨てるので禁止事項は消える |
| `Spec.currentState` | `.optional()` | 通る。`undefined` のまま | 通る。同上で消える |
| `RunSnapshot.context` | `.optional()` | 通る。`currentState` なしで PM を作り直す | 通る。同上 |

- Golden Dataset の `idealSpec`（16 件中 8 件。Issue #20 本文の「13 件」は古い数）は、書き換えずに `prohibitions: []`・`currentState: undefined` として読める。実装 Issue でテストを足して固定する
- `Constraint.kind` に値を足す案（案A）は、ADR-0003 では列挙値の追加として `schemaVersion` を上げる変更になる。採らない理由の1つ
- 型の上では、`Spec`（`z.infer`。出力の型）に `prohibitions: Prohibition[]` が必須のキーとして増える。`Spec` 型のオブジェクトリテラルを手で組んでいる TypeScript のコードはコンパイルが通らなくなる（データの互換とは別の話）。changeset は minor にし、この点を書く（`0.x` の間は後方互換のある機能追加も minor。[release.md](../release.md)）
- AI SDK（ai@5）は Zod 4 のスキーマを `io: 'input'` で JSON Schema にするため、`.default([])` のフィールドは `required` に入らず、モデルは `prohibitions` を省略できる（省略すれば `[]`）。今の `constraints` と同じ扱い。ai@7 への更新（#25）で変換が変わらないかは実装時に確かめる

### 5. 周辺の扱い

- **eval の `mustNotClaim`**: 照合の対象に `prohibitions` と `currentState` を**入れない**（`outOfScope` / `constraints` と同じ扱い）。「全ユーザーに管理者権限を付与しない」と書くのは正しいので、`mustNotClaim: ["管理者権限"]` に一致させてはいけない
- **ゲートの判定（`pipeline/gates.ts`）**: 既存の挙動の変更を見る `detectScopeTerms` の対象に `prohibitions` を入れない（「既存の API のレスポンス形式を変えない」が「既存の挙動の変更」に一致してしまうため。`constraints` も入れていない）。課金・削除・権限を見る `detectRiskTerms` には `constraints` と同じく入れる（危険な語は否定文でも人間に見せる側に倒す）
- **ルーブリック**: Boundary clarity のアンカー文に禁止事項を入れる。禁止事項は `prohibitions` に限らず、`constraints` に「〜しない」と書いたものも禁止事項として数える（既存の Spec を枠の違いだけで減点しないため）。アンカー文を変えると採点が変わるので `defaultRubric.version` を上げ、baseline を作り直す
- **Spec Critic**: 草案に `prohibitions` が入るので、`contradiction`（制約と完了条件の衝突）の観点で禁止事項と完了条件の衝突も見させる

## 結果

良い面:

- 実装エージェントが「してはいけない操作」と「触るファイル・従うパターン」を Spec から読める。Markdown にもそれぞれの節が出る
- Must と Must Not が別の配列になり、`outOfScope`（機能の範囲）とも分かれる
- 既存の Spec・Golden Dataset・保存済みの run がそのまま読める。`schemaVersion` を上げない
- `affectedAreas` を誰が書くかの食い違いが解消する。コードの現状は入力、画面・機能の単位は PM の出力、と分かれる
- `currentState.files` があることで、PM が捏造したパスを SpecLint で見つけられる

悪い面:

- 古いライブラリで新しい Spec を読むと、`prohibitions` / `currentState` が黙って消える（ADR-0003 の悪い面と同じ）
- 「〜しない」の制約が `constraints` と `prohibitions` の両方に存在しうる。移行しないので、しばらくは両方を読む必要がある（ルーブリックも両方を数える）
- PM のプロンプト・ルーブリックの版が上がり、baseline の作り直しが要る
- `currentState` の質は呼び出し側に依存する。古い・誤った現状を渡すと、PM はそれに沿って `affectedAreas` と `prohibitions` を書く

## 検討した代替案

禁止事項:

| 案 | 採用しなかった理由 |
|---|---|
| 案A: `Constraint.kind` に `'prohibition'` を足す | 変更は最小だが、列挙値の追加なので ADR-0003 では `schemaVersion` を上げる変更になる。Must と Must Not が同じ配列に混ざったままで、Markdown でも同じ節に並ぶ。理由（`reason`）を持てない |
| 案C: `constraints[].polarity: 'must' \| 'must_not'` を足す | 任意フィールドの追加なら版は上げずに済むが、既存の「〜しない」の制約は `polarity` なし（= どちらか不明）になり、案A と同じく同じ配列に混ざる。読み手が `polarity` の有無で分岐する必要がある |
| 案B の名前を `mustNot` にする | 上の比較のとおり、eval の `mustNotClaim` と並んだときに読み違えやすく、Spec の名詞の命名にそろわない |
| `prohibitions` に `min(1)` を課す | 既存の `idealSpec` 8 件がすべてスキーマ違反になる（必須化は ADR-0003 で版を上げる変更）。禁止事項の要らない変更で、中身のない定型文を書かせることになる |
| `outOfScope` に `kind: 'feature' \| 'operation'` を足して兼ねる | 列挙値を持つ新フィールドになり、`reason` 必須・1件以上という `outOfScope` の制約を禁止事項にも課すことになる。「今回作らない機能」と「実装時の操作の制限」は読む人の使い方が違う |
| リポジトリ共通の禁止事項を `ReqPmConfig` で渡し、全 Spec に入れる | リポジトリ全体の決まりは実装エージェント側の指示ファイルで足りる。Spec ごとに同じ文を繰り返すと、その Spec に固有の禁止事項が埋もれる。必要になれば任意の設定として後から足せる（版を上げずに済む） |

現状:

| 案 | 採用しなかった理由 |
|---|---|
| `ReqPmConfig.currentState` | エージェント1つにつき1つで、要望ごとに変わる現状を渡せない |
| `FeedbackInput` に入れる | 顧客の原文の契約に原文由来でない情報が混ざる。needs_input の再開で渡し直す `feedback` と一緒に毎回渡す必要が出る |
| PM（LLM）に書かせる | PM はコードベースを見ていないので、書けば捏造になる |
| コアがコードベースを解析して作る | コアは I/O を持たない（§1 の設計原則4）。§12 の非目標 |
| `affectedAreas` を拡張する | 上の比較のとおり。型の変更で版が上がり、入力と出力が混ざる |
| Spec に入れず `RunSnapshot` にだけ持つ | 実装エージェントが読むのは確定した Spec（JSON / Markdown / Exporter）で、現状が Spec と一緒に渡らない |
