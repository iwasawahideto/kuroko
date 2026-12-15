---
'@wasao/kuroko': minor
'@wasao/kuroko-cli': minor
---

Spec に禁止事項（実装時にしてはいけない操作。Must Not）を置く任意のフィールド `prohibitions?: { id, statement, reason? }[]` を足した（ID は `PH-1` から。新しいスキーマ `Prohibition` を公開）。任意のキーなので型も既存データも壊れず、`schemaVersion` は `'1'` のまま。`prohibitions` のない既存の Spec・保存済みの run（アップグレード前に止まった run の `resume()` を含む）はそのまま読め、値は `undefined` になる（読み手は `spec.prohibitions ?? []` で扱う）。PM のプロンプトを `pm-v2` に上げ、否定形の制約（「〜を変えない」）を `constraints` ではなく `prohibitions` に、根拠のあるものだけ書かせる。Critic のプロンプトを `critic-v2` に上げ、禁止事項と完了条件の衝突を `contradiction` として見させる。`formatSpecMarkdown` は制約の後に「禁止事項 / Must not」の節を出し（CLI の Markdown 出力も同じ）、`formatSpecJson` は `constraints` の直後に出す。PM の事後検証（`TEXT_TOO_LONG` / `NUMBER_UNSOURCED`）・SpecLint の `TERM_UNDEFINED`・リスク語のゲートは禁止事項の文も見る。境界不明の語のゲートと、決定論チェックの `CLAIM_FORBIDDEN`（`mustNotClaim`）は禁止事項を見ない（同じ文が `constraints` にあれば今までどおり error）。既定ルーブリック `default-v1` の `version` を `'2'` に上げ、Boundary clarity のアンカー 3・4 に禁止事項を入れた（`constraints` の「〜しない」も禁止事項として数える）。ルーブリックの版が変わるため、`version: '1'` で作った baseline との平均・ケース単位の比較は理由つきの `skipped` になる。
