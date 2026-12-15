---
'@wasao/kuroko': minor
---

**破壊的変更**: `Redactor` を既定で適用するようにした。`createReqPmAgent` の `redactor` を指定しないと、モデルへ送る前に `createDefaultRedactor()`（メール・電話番号・カード番号・住所のマスク）で伏せる。保存（`RunStore`）・ログには伏せた後の文面から作ったものだけが残る（人間の決定の本文などの例外は [docs/architecture.md §10.1](https://github.com/iwasawahideto/kuroko/blob/main/docs/architecture.md#101-何がどこへ送られるか)）。`scoreSpec` / `runDataset`（`@wasao/kuroko/eval`）の `redactor` も同じ既定になり、採点モデルへ送る前と引用の照合の前に適用する。独自の `Redactor` を渡した場合は、既定の実装と重ねずにそれだけを使う。

既定でマスクされるため、伏せた文字列（`[EMAIL]` など）を引用した事実がある入力では `risk` ゲートが開く（これまでも Redactor を渡したときは同じ。CLI はもともと既定の Redactor を渡していたので挙動は変わらない）。`risk` ゲートは自動では決まらないため、`onHumanGate` がない構成（`failed`: `no_human_gate_handler`）、`autoApprove()` だけの構成（`awaiting_human` のまま）、`gateTimeout.defaultOnTimeout` に任せる構成（`failed`: `gate_timeout`）では、こうした入力で run が止まる。

`scoreSpec` / `runDataset` には、Spec を作った agent と同じ `redactor` の設定を渡す（違うと引用の照合が `QUOTE_MISMATCH` になる）。

移行方法: 以前の挙動（マスクしない）が必要なら `redactor: false` を渡す。

```ts
createReqPmAgent({ model, store, redactor: false })
scoreSpec(spec, feedback, { model, redactor: false })
runDataset({ records, redactor: false })
```

`redactor: createDefaultRedactor()` を明示している場合は、そのままでも外しても挙動は変わらない。
