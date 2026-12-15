# 既存コードを調べて、事実（CodeFinding）を書く手順

依頼を Spec にする前に、依頼が前提にしていることを今のコードと突き合わせるための手順です。読むのは、調べるエンジニアと、ツールを持つエージェント（`CodeResearchPort` の実装）です。契約と設計の理由は [ADR-0005](adr/0005-code-findings.md)、フィールドの定義は [architecture.md §5.3](architecture.md#53-spec) にあります。

kuroko のコアはコードを読みません。ここで書いた事実を `start({ feedback, codeFindings })`（CLI は `kuroko spec --code-findings <file>`）で渡すと、PM は今の動きをこの事実からだけ書き、依頼と食い違う点を未確定事項にします。

## 何を書くか

1件 = 1つの分岐です。「どの条件で、値ごとに今何が起きるか」と「どこにあるか」と「なぜそうなっているか」を書きます。

- **書く**: コードに書かれている条件と結果、その場所、条件に使う値の出どころ、条件が入った変更とその意図（引用元があるものだけ）
- **書かない**: 直し方・設計案（Spec と実装の責務）、引用元のない意図の推測、顧客の個人情報や秘密情報（Redactor は正規表現による近似で、すべては伏せられません）

## 読む順番

1. **サーバー側の権限**: 依頼に出てくる人（役割・権限）が、そもそもその画面・API に入れるか。画面側で隠しているだけか、サーバーで拒否しているか
2. **画面**: 依頼に出てくる表示・操作を出し分けている条件。権限以外の値で決まっていないか
3. **条件に使う値の出どころ**: その値はどの API・テーブル・設定から来るか。誰がいつ書くか。空になることはあるか

依頼の言葉（「権限 A を持つ人」）とコードの言葉（`role === 'owner'`）が違うことはよくあります。コードの言葉のまま書き、対応は PM と人間に任せます。

## 毎回見る観点

- **役割でデータを取りに行くかが分かれる所**: 役割によって API を呼ばない・別の API を呼ぶ分岐。画面が同じでも、届くデータが違うことがある
- **読み込み失敗**: 値を取れなかったとき（エラー・タイムアウト・権限不足）に、何を表示し、どちらの分岐に倒れるか
- **非同期で届く値**: 最初の描画の後に届く値。届く前の表示（空・読み込み中）と、届いた後の表示が違うか
- **同じ条件を使う別の画面**: 同じ条件・同じ値を見ている画面や処理。変更が波及する範囲になる（`alsoUsedAt`）

## フィールドの書き方

| フィールド | 書き方 |
|---|---|
| `id` | `K1`, `K2`, ... の連番。顧客の事実（`F1`）と混ざらないよう `K` で始める |
| `condition` | 分岐の条件をコードの言葉で（`subscription.planStartDate == null なら「プランを変更」ボタンを描かない`）。式が長ければ要点だけ |
| `values` | 条件が取りうる値と、それぞれの今の結果を1件ずつ。真偽だけでなく、`null`・読み込み失敗・読み込み中も分かれば並べる |
| `location` | `path:line`（`src/web/contract/PlanSection.tsx:57`）。範囲やシンボル名でもよい |
| `valueSource` | 条件に使う値の出どころ（「請求 API（GET /billing/subscription）の planStartDate」）。分からなければ省略 |
| `relevance` / `contextReason` | 依頼に関係する分岐は `relevant`（既定）。調べたが関係しないと判断した分岐は `context` にして、なぜ関係しないかを `contextReason` に書く（必須）。迷ったら `relevant` にする |
| `alsoUsedAt` | 同じ条件を使うほかの箇所（`location`・`area`）。そこも分岐として調べたなら `findingId` にその ID |
| `history.change` | 条件が入った変更（PR・コミット）。分からなければ省略 |
| `history.intent` | 変更の意図（`statement`）と引用元（`source`。PR の本文・Issue・設計書など）。**引用元が見つからなければ `null`**（意図不明）。推測で埋めない |

`context` にした分岐も捨てずに渡してください。理由が依頼の場面に当てはまらないとき、Spec Critic が「関係する分岐を落としている」と指摘できます。

## 例

依頼: 「請求管理の権限がある人に、契約画面の『プランを変更』ボタンを表示してほしい」

```json
[
  {
    "id": "K1",
    "condition": "grantPermission('billing:manage') は user.role === 'owner' のときだけ通す",
    "values": [
      {
        "value": "'owner'",
        "result": "請求管理の権限を付与できる"
      },
      {
        "value": "'owner' 以外",
        "result": "付与できず 403 を返す"
      }
    ],
    "location": "src/server/permissions/grant.ts:42",
    "valueSource": "users テーブルの role",
    "history": {
      "change": "PR #318",
      "intent": {
        "statement": "請求の権限は契約者（owner）だけに渡す",
        "source": "PR #318 の説明文"
      }
    }
  },
  {
    "id": "K2",
    "condition": "session.role !== 'owner' なら /403 へリダイレクトする",
    "values": [
      {
        "value": "'owner'",
        "result": "契約画面を表示する"
      },
      {
        "value": "'owner' 以外",
        "result": "403 画面に移り、契約画面には来られない"
      }
    ],
    "location": "src/server/routes/contract.ts:18",
    "valueSource": "ログイン時のセッションの role",
    "history": {
      "change": "コミット a1b2c3d",
      "intent": null
    }
  },
  {
    "id": "K3",
    "condition": "subscription.planStartDate == null なら「プランを変更」ボタンを描かない",
    "values": [
      {
        "value": "null（空）",
        "result": "「プランを変更」ボタンを出さない"
      },
      {
        "value": "日付あり",
        "result": "「プランを変更」ボタンを出す"
      }
    ],
    "location": "src/web/contract/PlanSection.tsx:57",
    "valueSource": "請求 API（GET /billing/subscription）の planStartDate",
    "alsoUsedAt": [
      {
        "location": "src/web/billing/InvoiceList.tsx:31",
        "area": "請求書一覧"
      }
    ],
    "history": {
      "change": "PR #402",
      "intent": {
        "statement": "プラン開始前の契約ではプランの変更を受け付けない",
        "source": "PR #402 の説明文"
      }
    }
  },
  {
    "id": "K4",
    "condition": "theme === 'dark' ならボタンの色を切り替える",
    "values": [
      {
        "value": "'dark'",
        "result": "ボタンを濃い色で描く"
      },
      {
        "value": "'light'",
        "result": "ボタンを薄い色で描く"
      }
    ],
    "location": "src/web/contract/PlanSection.tsx:64",
    "relevance": "context",
    "contextReason": "ボタンの色だけを決め、出すかどうかには関係しない",
    "history": {
      "intent": null
    }
  }
]
```

この事実を渡すと、PM は「請求管理の権限がある人にボタンを出す」とは書きません。「請求管理の権限を付けられるのはオーナーだけ（K1）」「オーナー以外はサーバー側で契約画面に入れない（K2）」「ボタンを決めているのは権限ではなく、請求 API から届くプラン開始日（K3）」を未確定事項・確認待ちの前提として人間に聞きます。K4 はボタンの色だけを決める分岐なので `context` にしています。合成データの全体は Golden Dataset の `gd-012`（`packages/core/test/golden/dev.jsonl`）にあります。

## 渡し方

- **CLI**: 上の JSON をファイルに置き、`kuroko spec --in feedback.md --code-findings findings.json`。`-` で標準入力からも読めます（`--in -` と同時には使えません）
- **ライブラリ**: `agent.start({ feedback, codeFindings })`
- **エージェントに調べさせる**: `createReqPmAgent({ ..., codeResearch })` に `CodeResearchPort` を渡すと、`codeFindings` を渡さなかった run でだけ、Intake が依頼を要約した後に1回呼ばれます。受け取るのは `runId` と `triage`（依頼の要約・事実・期待する結果。原文は渡しません）で、この文書の手順で調べた結果を `CodeFindingInit[]` で返します

形が不正（ID が `K` で始まらない・重複する、`context` なのに `contextReason` がない、`alsoUsedAt.findingId` が存在しない ID を指す など）だと、`start()` は run を作らずに `invalid_input`（CLI は exit 2）、ポートの戻り値なら run は `failed`（`invalid_model_output`）になります。
