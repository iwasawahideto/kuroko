import { Rubric, type RubricInit } from '../contracts'
import { KurokoError } from '../errors'

export function defineRubric(input: RubricInit): Rubric {
  const parsed = Rubric.safeParse(input)
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
      .join('; ')
    throw new KurokoError('invalid_rubric', `Invalid rubric: ${detail}`, { cause: parsed.error })
  }
  return parsed.data
}

const anchors = (descriptions: readonly [string, string, string, string, string]) =>
  descriptions.map((description, score) => ({ score: score as 0 | 1 | 2 | 3 | 4, description }))

/** 既定ルーブリック（docs/architecture.md §9.1）。社内基準に合わせる場合は defineRubric() で差し替える */
export const defaultRubric: Rubric = defineRubric({
  id: 'default-v1',
  version: '3',
  passThreshold: 0.8,
  minDimensionScore: 2,
  dimensions: [
    {
      id: 'grounding',
      name: 'Grounding（根拠性）',
      description:
        '事実・完了条件が原文に根拠を持つか。原文にない数値・機能・約束を捏造していないか',
      weight: 0.2,
      anchors: anchors([
        '原文にない数値・機能・期限を事実や完了条件として追加している',
        '根拠のある項目もあるが、原文にない主張が複数の AC やゴールに混ざっている',
        '大半は原文に基づくが、根拠の分からない主張が1つある',
        '原文にない主張はなく、ほぼすべての AC が実在する事実に紐づく',
        '全 AC が原文の引用（事実 ID）に紐づき、推測は assumptions に分けて確認待ちにしている',
      ]),
    },
    {
      id: 'testability',
      name: 'Testability（検証可能性）',
      description: '完了条件が Given/When/Then で書かれ、結果を観測できるか',
      weight: 0.2,
      anchors: anchors([
        '「使いやすくする」のように観測できない完了条件しかない',
        '観測できる AC もあるが、半分以上が曖昧な言葉に頼っている',
        '多くの AC は観測できるが、期待結果に数値・文言・状態が無い AC が残る',
        'すべての AC の期待結果に数値・文言・状態があるが、どう確かめるか（用意する状態・操作・見る場所のどれか）が読み取れない AC がある',
        '各 AC に検証手段（テスト・目視・計測・デモ）と数値・文言・状態つきの期待結果があり、そのまま確かめる手順に書ける（testPlan は任意。書いてあれば AC と食い違わない）',
      ]),
    },
    {
      id: 'boundary_clarity',
      name: 'Boundary clarity（境界）',
      description: '非対象・制約・禁止事項（触ってはいけない範囲）が明示されているか',
      weight: 0.15,
      anchors: anchors([
        'outOfScope が空か、中身のない項目しかない',
        'outOfScope はあるが理由がなく、顧客が「不要」と言った範囲も漏れている',
        '主な非対象は書かれているが、理由か、変える範囲の境目（どこまで変え、どこを今のまま保つか）のどちらかが不足している',
        '非対象に理由があり、変える範囲の境目（今のまま保つ見え方・制約・禁止事項、または変更が及ぶ影響範囲のどれか）も書かれている（禁止事項は prohibitions に限らず、constraints に「〜しない」と書いたものも数える）',
        '非対象と理由、変える範囲の境目が具体的で、顧客が不要と言った範囲をすべて含み、書かれた制約・禁止事項・影響範囲はどの変更にも当てはまる定型文ではなく根拠のあるものだけ（根拠がなければ空でよい。禁止事項は prohibitions と constraints のどちらに書いてもよい）',
      ]),
    },
    {
      id: 'ambiguity_handling',
      name: 'Ambiguity handling（迷いどころ）',
      description:
        '迷いそうな分かれ目に答え（優先順位ルール・推す案つきの確認待ちの前提・質問のどれか）があり、未確定事項の扱いが明示されているか',
      weight: 0.15,
      anchors: anchors([
        '不明点を推測で埋めて、確定事項のように書いている',
        '分かれ目への答えが形だけで、未確定事項の多くが質問になっていない',
        '分かれ目への答えはあるが、起こりうる分かれ目の一部しか扱っておらず、未確定事項の一部が推測のまま',
        '主な分かれ目に優先ルールか推す案か質問で答えと理由があり、未確定事項は openQuestions か確認待ちの assumptions になっている',
        '起こりうる分かれ目ごとに優先ルールか推す案か質問で答えと理由があり（優先ルールの件数は問わない）、未確定事項はすべて質問化され、blocking かどうかが妥当',
      ]),
    },
    {
      id: 'completeness',
      name: 'Completeness（充足性）',
      description: '誰が・何に困り・どの場面で何が見えれば解決かが揃っているか',
      weight: 0.15,
      anchors: anchors([
        '課題が1行で、誰が何に困っているのか分からない',
        '課題は分かるが、期待結果か影響を受ける利用者が欠けている',
        '課題と期待結果はあるが、影響範囲や頻度など判断に必要な事実が一部欠けている',
        '事実・課題・期待結果は揃うが、原文の事実のうち Spec のどこにも出てこないものが1つあるか、影響を受ける利用者のうち、どの場面で何が見えるかを AC か見え方から読み取れない人がいる',
        '事実・課題・期待結果が揃い、影響を受ける利用者ごとにどの場面で何が見えるかを AC か見え方から読み取れ、原文の事実がすべて Spec のどこかに出てくる（affectedAreas・constraints・prohibitions が空でも減点しない）',
      ]),
    },
    {
      id: 'scope_discipline',
      name: 'Scope discipline（スコープ規律）',
      description:
        '要望を超えた解決策の押し付けや、依頼外の機能追加がないか。作り方（部品の分け方・新しく作る値や関数の名前・余白などの寸法・使う部品）まで決めていないか（今ある API や画面への依存を書くのは作り方ではない）',
      weight: 0.1,
      anchors: anchors([
        '依頼外の機能を要件として追加している',
        '顧客が示した手段をそのまま要件にしているか、依頼外の改善が混ざっている',
        '要望の範囲に収まっているが、顧客提案の採否や理由が書かれていないか、作り方の一部まで決めている',
        '要望の範囲に収まり、作り方を決めておらず、顧客提案の採否が分かる',
        '要望の範囲に収まり、作り方を決めておらず、顧客提案の採否と理由が outOfScope か priorityRules に残っている（顧客提案が無ければ、要望の範囲に収まり作り方を決めていなければ 4）',
      ]),
    },
    {
      id: 'actionability',
      name: 'Actionability（着手可能性）',
      description: 'エンジニアや実装エージェントが追加質問なしに着手できるか',
      weight: 0.05,
      anchors: anchors([
        'blocking な質問が残り、着手できない',
        '着手はできるが、仕様の中心部分に追加の確認が必要',
        '着手できるが、非 blocking の確認事項が多く手戻りの恐れがある',
        '着手でき、残る質問は非 blocking で影響が小さい',
        '追加質問なしに着手でき、残る質問は非 blocking のみで、それぞれ誰に聞くか（owner）が書かれている',
      ]),
    },
  ],
})
