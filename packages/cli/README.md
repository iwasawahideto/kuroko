# @wasao/kuroko-cli

`@wasao/kuroko` を手元で試すための薄い CLI アダプター。顧客要望をファイルか標準入力から渡し、人間ゲートを対話で回して、Spec を JSON / Markdown で出力します。

CLI はコアの公開 API だけを呼びます。判断ロジック・プロンプト・停止条件はコアにあり、CLI は入力の収集・ゲートの提示・出力の整形だけを担います。

## インストール

```bash
npm install -g @wasao/kuroko-cli ai @ai-sdk/anthropic
# または
npx -p @wasao/kuroko-cli -p ai -p @ai-sdk/anthropic kuroko --help
```

- 対応 Node.js: 26 以上
- 依存は `@wasao/kuroko` だけです。モデルを呼ぶには任意の peer 依存 `ai`（7 系）と、使うプロバイダのパッケージ（`@ai-sdk/anthropic` 4 系など、ai@7 に対応する版）を一緒に入れてください

## モデルの指定

`--model <provider>:<model>`、または環境変数 `KUROKO_MODEL` で指定します（`--model` が優先）。`spec` / `resume` / `score` で必須です。

```bash
export ANTHROPIC_API_KEY=...
kuroko spec --in feedback.md --model anthropic:claude-haiku-5-5
```

| provider | 解決のしかた |
|---|---|
| `fake` | `fake:<file>`。`<file>` は応答を並べた JSON 配列（`[{ "object": ... }, ...]`）で、コアの `createFakeModel()`（`@wasao/kuroko/testing`）に渡します。モデルを呼ばずに一連を試すとき・テスト用 |
| `gateway` | `gateway:<provider>/<model>`（例: `gateway:anthropic/claude-haiku-5-5`）。AI Gateway のモデル ID としてそのまま使います（`AI_GATEWAY_API_KEY` が必要）。`/` がなければ exit 2 |
| それ以外 | `@ai-sdk/<provider>` の既定のプロバイダ（`anthropic` / `openai` / `google` など、パッケージ名を camelCase にした export）でモデルを作ります。パッケージが入っていなければ `npm install @ai-sdk/<provider>` を促して exit 2、その export がなければ exit 2。AI Gateway へは自動で切り替えません |

API キーは各プロバイダのパッケージ（AI Gateway）が読む環境変数で渡します。CLI は読みません。

## コマンド

```bash
kuroko spec --in <file|-> [--out <path>] [--format json|markdown|both]
            [--interactive | --non-interactive] [--yes-recommended]
            [--rubric <file>] [--store <dir>] [--max-gates <n>] [--model <provider:model>]
            [--code-findings <file|->]
kuroko resume --run <id> --gate <id> --decision <json|-> [--in <file|->]
              [spec と同じ出力・ゲート・モデルのオプション]
kuroko score --spec <file|-> [--in <file|->] [--rubric <file>] [--out <file>] [--model <provider:model>]
             [--code-findings <file|->]
kuroko validate --spec <file|->
kuroko --help | kuroko <command> --help
kuroko --version
```

### `kuroko spec`

フィードバックから Spec を作ります（Intake → PM → Spec Critic → 人間ゲート → 確定）。確定したら、続けてルーブリックで採点します（`agent.score()`。run に保存したコードの事実も渡します）。

```bash
# ファイルから。標準入力が TTY なら対話でゲートを確認し、spec.json と spec.md を書き出す
kuroko spec --in feedback.md

# 標準入力から。JSON だけを標準出力へ
cat feedback.txt | kuroko spec --in - --format json > spec.json

# 非対話（人間の判断が要るゲートがあれば exit 3 で止まり、再開のコマンドを表示する）
kuroko spec --in feedback.md --non-interactive

# 推奨の選択肢で進める（risk ゲートと、確認が要る推測の前提を承認するゲートは人間に聞く）
kuroko spec --in feedback.md --yes-recommended

# エンジニアが既存コードを調べた事実を根拠として渡す
kuroko spec --in feedback.md --code-findings findings.json
```

| フラグ | 既定 | 意味 |
|---|---|---|
| `--in <file\|->` | 必須 | フィードバックのファイル。`-` は標準入力。UTF-8（BOM は除く）。空、または 20,000 文字を超えると exit 2（分割して1件ずつ実行してください） |
| `--out <path>` | 標準出力 | `json` / `markdown` はそのファイルへ（ディレクトリなら `spec.json` / `spec.md`）。`both` はディレクトリ（既定はカレントディレクトリ）か接頭辞（`--out out/result` → `out/result.json` と `out/result.md`。`.json` / `.md` は外す）。対話モードでは既存のファイルを上書きする前に確認し、断ると exit 2（モデルは呼ばない） |
| `--format` | `both` | `json`: Spec の JSON（`provenance` を含む。コアの `formatSpecJson`）/ `markdown`: コアの `formatSpecMarkdown` / `both`: 両方をファイルに |
| `--interactive` | 標準入力が TTY なら有効 | ゲートを対話で提示する。`--in -` のときは端末（`/dev/tty`）から読む |
| `--non-interactive` | — | ゲートを提示しない。blocking なゲートが開けば run を保存して exit 3（Spec は書かない）。non-blocking なゲート（数値目標がないだけ）は推奨（目標値なしで確定）で進める |
| `--yes-recommended` | false | 推奨の選択肢を自動で選ぶ。**`risk` ゲート（課金・削除・権限・個人情報など）、推奨のないゲート、確認が要る推測の前提（`source: inferred` かつ `needsConfirmation`）があるのに承認（approve）を推すゲートは対象外**で、対話モードなら人間に聞き、非対話なら exit 3。判定はコアの `autoApprove()` と同じ |
| `--rubric <file>` | `default-v1` | 採点に使うルーブリック JSON（`defineRubric()` で検証。不正なら exit 2） |
| `--store <dir>` | `<OS の一時ディレクトリ>/kuroko-<uid>/runs` | run（`RunSnapshot`）の保存先。`resume` に同じ値を渡す。自分が所有し group / other に権限のないディレクトリでなければ exit 2（uid のない Windows では `<OS の一時ディレクトリ>/kuroko/runs` で、この検査はしない） |
| `--max-gates <n>` | 3 | 1 run で開くゲートの上限（コアの `maxHumanGates`） |
| `--model <provider:model>` | `KUROKO_MODEL` | 上の「モデルの指定」 |
| `--code-findings <file\|->` | — | 既存コードを調べた事実（コアの `CodeFinding` の配列の JSON。ID は `K1`, `K2`, ...）。`-` は標準入力（`--in -` と同時には使えず exit 2）。JSON として読めない・形が不正なら exit 2（モデルは呼ばない）。伏せ字にしてから run に保存し、`resume` では保存した事実を使うので渡し直さない。書き方は [docs/code-research.md](https://github.com/iwasawahideto/kuroko/blob/main/docs/code-research.md) |

### 対話の流れ

標準エラー出力にゲートを表示し、番号で選びます。

```
$ kuroko spec --in feedback.md --model anthropic:claude-haiku-5-5
✔ Intake 完了: 事実 3 / 課題 1 / 不明点 0

? Spec 草案の確認 [decision]
  推測の前提（A1）が確認されていない。確定するか差し戻すかを決めてください

  質問: この草案で Spec を確定しますか？
  根拠:
    - F1: 「CSVをダウンロードしてExcelで開くと、日本語の列がすべて文字化けします。」
  選択肢:
    1) この草案で確定する — 推測の前提（A1）を関係者が確認したものとして確定する （推奨）
    2) 差し戻して作り直す — 指示をもとに PM が草案を作り直し、もう一度レビューする
    o) その他（自由記述）
    s) 保留（中断して、後で kuroko resume で再開する）
選んでください [1-2, o, s]: 1
✔ 決定: 1) この草案で確定する
→ spec.json, spec.md を書き出しました
✔ Spec を確定しました: AC 1件 / 非対象 1件 / 優先ルール 3件 / スコア 0.86（合格, default-v1）
```

- 番号: その選択肢を選ぶ（`choose`）。`comment` の要る選択肢（コアの選択肢の `input`。`@wasao/kuroko` の README の「外部の画面から決める」）では、続けて「<選択肢の label>」の内容を聞いて `comment` に入れる
- 根拠: ゲートの `evidence` を、顧客の事実なら原文の引用、コードの事実なら条件と場所、関連チケットならタイトルにして出す（コアの `gateEvidence()`）
- `o`: 自由記述で答える（`answer`。草案があれば PM が作り直し、Intake 段階なら原文に回答を足して Intake からやり直す）
- `s`（または入力の終わり）: 保留。run は保存済みなので、表示される `kuroko resume ...` で再開できる（exit 3）
- 色は標準エラー出力が TTY のときだけ ANSI で付けます（`NO_COLOR` で無効）。パイプやファイルへの出力には色を付けません

`--code-findings` でコードの事実を渡し、PM が仕様の分かれ目を推す案（仮）で埋めた草案では、「起票者への確認（場面ごとの見え方と決めてほしいこと）」のゲートが開きます（ADR-0007）。ゲートの説明のあとに、起票者に送る文面（場面ごとの見え方の表（行の番号つき）と決めてほしいこと（推す案とほかの案、それぞれの作る重さ））を、字下げせず前後に区切り線を入れて表示します。区切り線の間をそのまま起票者に送り、返事に合わせて選びます。文面の下には、操作者向けに行の番号と見え方の ID の対応（`1 = SC-1、2 = SC-2`）を出します。このゲートは `--yes-recommended` でも自動では選びません。

- `1) 推す案のまま OK`: 推す案を起票者の決定として確定する
- `2) 行の番号で直す`: 続けて「行の番号で直す」の内容（起票者が直した行と直し方）を聞き、その文を添えて PM が草案を作り直す（空なら選び直し、入力の終わりなら保留）
- 直した草案（JSON）があるときは、`kuroko resume` に `{"type":"edit","patch":"<草案の JSON>"}` を送ると、直した行と、それに関係する完了条件だけを Critic がもう一度確かめ、ほかの推す案はそのまま決まる
- 止まったとき（`--non-interactive` など）も、同じ文面と `edit` の送り方を標準エラー出力に表示します

`--code-findings` を渡した run で、PM が今のプロダクトのまま設定やヘルプで片付くと見立てたときは、Critic の前に「仕様を作らずに片付くかの確認」のゲートが開きます（ADR-0009）。選択肢は「仕様を作らずに片付ける」（`resolve`）と「仕様を作って進める」（`proceed`）で、どちらも推奨ではないため `--yes-recommended` でも自動では選びません。`resolve` を選ぶと Spec を書かずに、片付けた理由（種類・理由・根拠の ID）を表示して exit 5 で終わります。

### `kuroko resume`

ゲートで止まった run に決定を送って続けます（別のプロセスから再開できます）。止まったときは、ゲートの説明・質問・選択肢（ID・帰結・推奨。`comment` なしでは選べない選択肢には「（comment が必要）」を付け、`--decision` のひな形にも `comment` を入れる）と、再開のコマンドを標準エラー出力に表示します。コマンドには `--run` / `--gate` / `--store` と、元の `--format` / `--out` / `--rubric` / `--max-gates` / `--model`（`needs_input` なら `--in` も）を引き継ぎます。`--decision` は `'{"type":"choose","optionId":"<選択肢の ID>"}'` のようなひな形なので、選んだ選択肢の ID に書き換えて実行してください（推奨の選択肢を埋めておくことはしません）。

```bash
kuroko resume --run <run-id> --gate <gate-id> --store /tmp/kuroko-501/runs \
  --decision '{"type":"choose","optionId":"revise","comment":"対象は管理者だけ"}' \
  --model anthropic:claude-haiku-5-5

# 決定を標準入力から
echo '{"type":"answer","text":"対象は管理者"}' | kuroko resume --run <id> --gate <id> --decision - --in feedback.md
```

- `--decision` は `HumanDecision` の JSON（`choose` / `answer` / `edit` / `reject`。詳細は `@wasao/kuroko` の README）。`decidedBy` を省くと `kuroko-cli` を入れます
- **Intake 段階のゲート（情報不足で止まった `needs_input`）に `answer` を返すときは `--in` で元のフィードバックを渡します**（原文は保存していないため。内容がハッシュと一致しなければ exit 2）
- gate の ID が違うなど、決定が受け付けられなければコアのエラー（`invalid_input: ...`）をそのまま出して exit 2
- 同じゲートに同じ決定を何度送っても1回だけ適用されます。適用済みのゲートに別の決定を送ると exit 5（`version_conflict`）
- 新しいゲートが開いたら `spec` と同じように扱います（`--interactive` / `--non-interactive` / `--yes-recommended`）

### `kuroko validate`

Spec の JSON をコアの `validateSpec()`（スキーマ + SpecLint）で検証します。有効なら exit 0、error があれば標準エラー出力に一覧を出して exit 4。JSON として読めなければ exit 2。

### `kuroko score`

Spec の JSON をルーブリックで採点し（`agent.score()`）、`EvalScore` の JSON を標準出力（`--out` があればそのファイル）に出します。`--in` で元のフィードバックを渡すと、引用・数値の照合と採点に使います。`--code-findings <file|->`（`spec` と同じ JSON）を渡すと、Spec の `codeFindingIds` の照合と採点に使います（`--spec -` と同時に `-` は使えず、不正なら exit 2）。採点できれば合否にかかわらず exit 0（合否は要約と `passed` で確認）。Spec がスキーマを満たさなければ exit 4。

## 出力

- **標準出力には成果物（Spec の JSON / Markdown、`score` の `EvalScore`）だけ**を出します。進捗・ゲート・要約・エラーは標準エラー出力です
- `spec` / `resume` の最後の行は要約です（完了なら AC 件数・非対象件数・優先ルール件数・スコア、止まったら run と gate の ID）

## 保存（再開用）

- `--store` のディレクトリに、1 run を1つの JSON（`<run-id>.json`。`RunSnapshot`）として保存します。ディレクトリは `0700`、ファイルは `0600` で作ります。既定の保存先はユーザーごと（`kuroko-<uid>`）で、既にあるディレクトリが自分の所有でない、または group / other に権限があれば exit 2（`--store` で別の場所を指定してください）
- **原文は保存しません**。保存するのは原文のハッシュ（`inputHash`）と、コアの既定の `Redactor`（`createDefaultRedactor()`。メールアドレス・電話番号・カード番号・住所らしき文字列を伏せる）を通した後の引用です。モデルにも Redactor を通した文面を送ります
- 人間の決定の本文（自由記述・`comment`）は監査のためそのまま保存されます
- 保存と追記はロックファイル（`<run-id>.json.lock`）で不可分にしているので、別のプロセスが同じ run に同時に書いても、楽観的ロック（`version_conflict`）が働きます。ロックが取れなければ最大 5 秒待って `version_conflict`（exit 5）、30 秒より古いロックは異常終了の残りとみなして取り直します

## 終了コード

| コード | 意味 |
|---|---|
| 0 | 完了（Spec を出力した。`validate` は有効、`score` は採点できた） |
| 2 | 引数・入力の誤り（必須オプションなし・不明なオプション・ファイルがない・空・20,000 文字超・UTF-8 でない・JSON が不正・モデル未指定・`ai` や `@ai-sdk/<provider>` が入っていない・ルーブリックが不正・保存先の権限が広い・`--interactive` で標準入力を使っていて端末がない・`resume` の run / gate / 決定 / `--in` の誤り・上書きを断った） |
| 3 | 人間の判断待ち（非対話モードで blocking なゲートが開いた、非対話の `--yes-recommended` で対象外のゲート（risk ゲート・推奨のないゲート・確認が要る推測の前提の承認）が開いた、対話で保留した）。run は保存済みで `kuroko resume` で再開できる |
| 4 | 検証エラー（`validate` の error、`score` で Spec がスキーマを満たさない） |
| 5 | 実行失敗（モデル不能・出力不正・ゲート予算超過・`version_conflict`・run が中止（reject）された・仕様を作らずに片付けた（`resolve`）） |

## サンプル

tarball（または npm）から入れて `kuroko spec` を動かす手順と、モデルを呼ばずに試すための応答ファイル（`fake:`）: https://github.com/iwasawahideto/kuroko/tree/main/examples/cli

## ドキュメント

- 設計の詳細: [docs/architecture.md §6.4](https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md#64-cli-アダプタ仕様packagescli)
- 変更履歴: 同梱の `CHANGELOG.md`（https://github.com/iwasawahideto/kuroko/blob/main/packages/cli/CHANGELOG.md）

## セキュリティ

脆弱性の報告は [SECURITY.md](https://github.com/iwasawahideto/kuroko/blob/main/SECURITY.md) の手順で、公開の Issue ではなく非公開で行ってください。

## ライセンス

[MIT](https://github.com/iwasawahideto/kuroko/blob/main/LICENSE)
