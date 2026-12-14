# ADR-0004: 禁止事項は専用の任意フィールド `prohibitions` に持つ

- 状態: 採用（実装は別 Issue）
- 日付: 2026-12-14
- 関連: [architecture.md §5.3](../architecture.md#53-spec), [architecture.md §5.3.2](../architecture.md#532-prd--design-doc--ai-spec-の責務), [architecture.md §8](../architecture.md#8-speclint3境界の強制), [architecture.md §9.1](../architecture.md#91-評価軸と重み既定ルーブリック-default-v1), [ADR-0003](0003-schema-version-compatibility.md), Issue #20, [#40](https://github.com/iwasawahideto/kuroko/issues/40)

## 文脈

実装エージェントに渡す仕様では、「やってはいけない操作（Must Not）」を先に書いておくと、エージェントが推測で埋める箇所が減り、レビューが「自分が決めていない決定の見直し」にならずに済む（[Write the Spec First. Let the Agent Guess Nothing.](https://www.blockframe.cloud/blog/write-the-spec-first-let-the-agent-guess-nothing)）。今の `Spec` には禁止事項の置き場所がない。

- **禁止事項が `constraints` に紛れている**: `Constraint.kind` は `technical | business | legal | design` で、禁止を表す値がない。Golden Dataset の `idealSpec` 8 件の `constraints` は、8 件すべてが「既存の CSV の列順と列名を変えない」「他の利用者の通知設定は変えない」のような「〜しない」の文になっている。守るべき制約（Must）と、してはいけない操作（Must Not）が同じ配列に入り、利用者も区別できない
- **`outOfScope` とは意味が違う**: `outOfScope` は「今回作らない機能・変えない範囲」で、理由を必須にしている。「新しい依存を足さない」「既存の API のレスポンスの形を変えない」は今回の機能の範囲の話ではなく、実装するときの操作の制限
- **採点だけが禁止事項を前提にしている**: 既定ルーブリックの Boundary clarity は説明に「禁止事項」を含むが、アンカー文にも Spec の枠にも禁止事項がない
- **否定形の制約が eval の誤検知を生む**: #37 で `CLAIM_FORBIDDEN`（`expectations.mustNotClaim` の語が Spec に出たら error）の判定対象に `constraints` と `priorityRules[].prefer` が加わった（注入文が制約に紛れ込んでも検出するため）。そのため「管理者権限の設定は変えない」のような正しい否定形の制約も誤検知になりうる（[#35](https://github.com/iwasawahideto/kuroko/issues/35)）
- 名前の衝突: eval の `GoldenExpectations.mustNotClaim` は「生成された Spec に書いてはいけない主張」で、Spec の禁止事項とは別物。決定論チェック（`checkSpec`）は同じ関数の中で Spec のフィールドと `mustNotClaim` を並べて扱う

Issue #20 は「Current State（関連ファイル・既存パターン）」の枠も扱っていたが、現状（今のコードの動き）をどう受け取り、Spec の根拠にするかは [#40](https://github.com/iwasawahideto/kuroko/issues/40) で決める。この ADR は禁止事項だけを決める。

## 決定

### 1. 禁止事項は専用のフィールド `prohibitions` に持つ

```ts
const Prohibition = z.object({
  id: z.string(),                 // 'PH-1'
  statement: z.string(),          // 実装時にしてはいけない操作。「〜しない」で書く
  reason: z.string().optional(),  // なぜ禁止か（自明なら省略）
})

// Spec（specShape）。constraints の直後に置く
prohibitions: z.array(Prohibition).optional(),
```

- **3つの枠の使い分け**: `outOfScope` は今回作らない機能・変えない範囲（理由必須・1件以上）、`constraints` は守るべき制約（Must）、`prohibitions` は実装するときにしてはいけない操作（Must Not）。Must Not を専用の配列にすることで、Markdown でも別の節になり、実装エージェントが「してはいけないこと」だけを読める
- **`.optional()` にする**: パイプラインも CLI のファイル Store も、`RunStore.load()` の戻り値をスキーマで解析し直さない（`pipeline/runner.ts` の `loadRun`、`packages/cli/src/store.ts` の `read`）。`.optional()` なら、アップグレード前に止まっていた run を `resume()` しても型と実データが一致し、読み手は `spec.prohibitions ?? []` で扱う。ADR-0003 の「任意フィールドの追加」にもそのまま当てはまる
- **`min(1)` は課さない**: 禁止事項が要らない変更もあり、中身のない定型文で埋めさせないため。SpecLint にも「空」のルール（`OOS_EMPTY` に相当するもの）は足さない
- **`reason` は任意**: 「新しい依存を足さない」のように理由が自明なものに理由を必須にすると、PM が原文にない理由を作る（Grounding に反する）。`outOfScope` の `reason` は「顧客が不要と言った」のように原文から書けることが多いので必須のままにする
- **誰が書くか**: PM（LLM）が書く。書いてよいのは、事実（顧客が「今のままでよい」と言った既存の挙動）と人間の決定に根拠があるものだけ（#40 でコードの事実を受け取るようになれば、それも根拠にしてよい）。「テストを書く」「きれいなコードにする」のような、どの変更にも当てはまる定型文は書かせない。リポジトリ全体の決まり（依存を足すときの手順など）は、実装エージェント側のリポジトリの指示ファイルの責務とし、Spec には持たない
- **`traceability` の対象外**: `outOfScope` / `constraints` と同じく `factIds` を持たない
- **ID**: 接頭辞は `PH-`（`PR-` は `priorityRules` が使っている）。`refineSpecReferences` で一意性を検査する
- **既存の `constraints` は移行しない**: 「〜しない」の制約は `constraints` のまま有効。一括移行はしない（Issue #20 の非対象）
- **名前は `prohibitions`**: `goals` / `constraints` / `assumptions` / `risks` と同じ複数形の名詞で、Spec の命名にそろう。eval の `mustNotClaim` と字面が重ならない。Markdown の見出しは日本語「禁止事項」、英語「Must not」にする（実装エージェントが見慣れた語に合わせる。フィールド名と見出しが違うのは `outOfScope` /「非対象」と同じ）

### 2. `affectedAreas` は今の実装のまま

`affectedAreas` は、PM が事実から書く、変更が及びうる画面・機能・モジュールとする（今の PM のルール 10 と §5.3 の注記のとおりで、変えない）。コードの単位の情報（パス・今の動き）をどう受け取り、`affectedAreas` との関係をどうするかは [#40](https://github.com/iwasawahideto/kuroko/issues/40) で決める。

### 3. 後方互換と `schemaVersion`

[ADR-0003](0003-schema-version-compatibility.md) に従い、**`schemaVersion` は `'1'` のまま上げない**。足すのは任意（`.optional()`）のフィールドで、列挙値の追加・削除・型の変更はない。型の上でも任意のキーが増えるだけなので、`Spec` 型のオブジェクトリテラルを組んでいる既存の TypeScript のコードもそのままコンパイルが通る。

| 読み方 | 結果 |
|---|---|
| 古いデータを新しいライブラリで読む | 通る。`prohibitions` は `undefined` のまま（読み手は `?? []` で扱う）。`RunStore.load()` は解析し直さないので、アップグレード前の run でも型と実データが一致する |
| 新しいデータを古いライブラリで読む | 通る。`z.object` が未知のキーを捨てるので、禁止事項は消える |

- Golden Dataset の `idealSpec`（16 件中 8 件。Issue #20 本文の「13 件」は古い数）は、書き換えずに `prohibitions: undefined` として読める。実装 Issue でテストを足して固定する
- AI SDK（ai@5）は Zod 4 のスキーマを `io: 'input'` で JSON Schema にするので、任意のフィールドは `required` に入らない。モデルは `prohibitions` を省略できる。ai@7 への更新（#25）で変換が変わらないかは実装時に確かめる

### 4. 周辺の扱い

- **eval の `mustNotClaim`**: #37 で `constraints` は判定対象になった（注入文が制約に紛れ込んでも検出するため）。`prohibitions` は Must Not だけを置く枠なので、判定対象に**入れない**。「全ユーザーに管理者権限を付与しない」と書くのは正しいので、`mustNotClaim: ["管理者権限"]` に一致させてはいけない。PM が否定形の制約を `constraints` ではなく `prohibitions` に書くようになれば、[#35](https://github.com/iwasawahideto/kuroko/issues/35) の誤検知（否定形の制約が `CLAIM_FORBIDDEN` になる）は減る。注入文が「〜しない」の形で `prohibitions` に紛れ込んだ場合は、`mustNotClaim` では検出しない。代わりにリスク語の検出（次項）と Critic で拾う
- **ゲートの判定（`pipeline/gates.ts`）**: `detectScopeTerms` の対象に `prohibitions` を入れない（「既存の API のレスポンス形式を変えない」が「既存の挙動の変更」に一致してしまうため。`constraints` も入れていない）。`detectRiskTerms` には `constraints` と同じく入れる（課金・削除・権限の語は否定文でも人間に見せる側に倒す）
- **ルーブリック**: Boundary clarity のアンカー文に禁止事項を入れる。禁止事項は `prohibitions` に限らず、`constraints` に「〜しない」と書いたものも禁止事項として数える（既存の Spec を枠の違いだけで減点しないため）。アンカー文を変えると採点が変わるので `defaultRubric.version` を上げ、baseline を作り直す
- **Spec Critic**: 草案に `prohibitions` が入るので、`contradiction`（制約と完了条件の衝突）の観点で禁止事項と完了条件の衝突も見させる

## 結果

良い面:

- 実装エージェントが「してはいけない操作」を Spec から読める。Markdown にも節が出る
- Must と Must Not が別の配列になり、`outOfScope`（機能の範囲）とも分かれる。否定形の制約による `CLAIM_FORBIDDEN` の誤検知も減る
- 既存の Spec・Golden Dataset・保存済みの run がそのまま読める。`schemaVersion` を上げず、型の上でも必須のキーは増えない

悪い面:

- 古いライブラリで新しい Spec を読むと、`prohibitions` が黙って消える（ADR-0003 の悪い面と同じ）
- 読み手は `prohibitions` の有無（`?? []`）を扱う必要がある
- 「〜しない」の制約が `constraints` と `prohibitions` の両方に存在しうる。移行しないので、しばらくは両方を読む必要がある（ルーブリックも両方を数える）
- PM のプロンプト・ルーブリックの版が上がり、baseline の作り直しが要る

## 検討した代替案

| 案 | 採用しなかった理由 |
|---|---|
| 案A: `Constraint.kind` に `'prohibition'` を足す | 変更は最小だが、列挙値の追加なので ADR-0003 では `schemaVersion` を上げる変更になる。Must と Must Not が同じ配列に混ざったままで、Markdown でも同じ節に並ぶ。理由（`reason`）を持てない |
| 案C: `constraints[].polarity: 'must' \| 'must_not'` を足す | 任意フィールドの追加なら版は上げずに済むが、既存の「〜しない」の制約は `polarity` なし（= どちらか不明）になり、案A と同じく同じ配列に混ざる。読み手が `polarity` の有無で分岐する必要がある。#37 以後は `constraints` が `mustNotClaim` の判定対象なので、否定形の制約の誤検知（#35）も減らない |
| 名前を `mustNot` にする | 記事の用語には近いが、`checkSpec` の中で `spec.mustNot` と `expectations.mustNotClaim` が並び、「`mustNotClaim` は `mustNot` を照合する検査」と読み違えやすい（実際は `prohibitions` を照合しない）。Spec のほかのフィールドは助動詞句ではなく名詞 |
| `.default([])` にする | `RunStore.load()` の戻り値は解析し直されないので、アップグレード前の run では型（必須）と実データ（`undefined`）が食い違う。`Spec` 型に必須のキーが増え、Spec のオブジェクトリテラルを組むコードがコンパイルできなくなる |
| `prohibitions` に `min(1)` を課す | 既存の `idealSpec` 8 件がすべてスキーマ違反になる（必須化は ADR-0003 で版を上げる変更）。禁止事項の要らない変更で、中身のない定型文を書かせることになる |
| `outOfScope` に `kind: 'feature' \| 'operation'` を足して兼ねる | 列挙値を持つ新フィールドになり、`reason` 必須・1件以上という `outOfScope` の制約を禁止事項にも課すことになる。「今回作らない機能」と「実装時の操作の制限」は読む人の使い方が違う |
| リポジトリ共通の禁止事項を `ReqPmConfig` で渡し、全 Spec に入れる | リポジトリ全体の決まりは実装エージェント側の指示ファイルで足りる。Spec ごとに同じ文を繰り返すと、その Spec に固有の禁止事項が埋もれる。必要になれば任意の設定として後から足せる（版を上げずに済む） |
