---
'@kuroko/core': minor
---

**破壊的変更**: `Redactor` を既定で適用するようにした。`createReqPmAgent` の `redactor` を指定しないと `createDefaultRedactor()`（メール・電話番号・カード番号・住所のマスク）を使い、モデルへの送信前・`RunStore` への保存前・ログ / イベント出力前の 3 経路で個人情報を伏せる。`scoreSpec` / `runDataset`（`@kuroko/core/eval`）の `redactor` も同じ既定になった。独自の `Redactor` を渡した場合は、既定の実装と重ねずにそれだけを使う。

既定でマスクされるため、伏せた文字列（`[EMAIL]` など）が Triage の事実に残る入力では `risk` ゲートが開く（これまでも Redactor を渡したときは同じ）。

移行方法: これまでどおりマスクせずに使いたい場合は `redactor: false` を渡す。

```ts
createReqPmAgent({ model, store, redactor: false })
scoreSpec(spec, feedback, { model, redactor: false })
runDataset({ records, redactor: false })
```

`redactor: createDefaultRedactor()` を明示している場合は、そのままでも外しても挙動は変わらない。
