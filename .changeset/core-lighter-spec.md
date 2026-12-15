---
'@kuroko/core': minor
'@kuroko/cli': minor
---

Spec が決めるのを見え方（誰に・どの場面で・何がどう見えるか）だけにし、作り方はエンジニアに任せるようにした。Critic にエンジニアの目の観点を足した（ADR-0008）。

- PM（`pm-v5`）: 作り方（コンポーネントの分け方・値や関数の名前・余白などの寸法・使う部品）を書かない規則を足した。優先順位ルールは起こりそうな衝突だけを1件以上にし、事後検証の3件以上の検査（`PRIORITY_RULES_TOO_FEW`）をやめた。制約・影響範囲・リスク・依存・テスト計画は根拠があるときだけ書く
- Critic（`critic-v5`）: 作り方まで決めたところを `scope_creep` で指摘する（すべての run）。コードの事実がある run では、同じ見え方をもっと小さく作れる案（`scope_creep`。PM が取り込む）、作る上の懸念（`missing`）、見え方は変わるがもっと小さく作れる案（`missing` と、新しい任意のフィールド `CritiqueFinding.alternative`）も見る。`alternative` は根拠のコードの事実の ID がその run にあるときだけ残り、PM が推す案のほかの案に足すので、起票者への確認の文面に「ほかの案」として出る
- 既定ルーブリック `default-v1` の `version` を `'3'` に上げた。`testPlan`・影響範囲・制約・禁止事項が空でも減点せず、迷いどころは優先ルール・推す案・質問のどれで答えてもよい。Completeness は利用者ごとの見え方を、Scope discipline は作り方まで決めていないことを見る。重みと採点プロンプト（`judge-v1`）は変えていない。旧版の baseline とは比べられない（回帰ゲートは `skipped`）
- CLI: `kuroko score` の表示が `default-v1 v3` になる

Spec のスキーマは変えておらず（`priorityRules` は1件以上のまま）、足したのは任意のフィールドだけなので `schemaVersion` は `'1'` のまま。既存の Spec・保存済みの run はそのまま読め、確定できる。
