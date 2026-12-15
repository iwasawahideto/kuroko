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
  version: '2',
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
        'すべての AC の期待結果に数値・文言・状態があるが、testPlan が具体的でない（手順・対象・環境のどれかが無い）',
        '各 AC に検証手段（テスト・目視・計測・デモ）と数値・文言・状態つきの期待結果があり、testPlan もそのままテストに書ける',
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
        '主な非対象は書かれているが、理由か影響範囲のどちらかが不足している',
        '非対象に理由があり、制約か禁止事項と、影響範囲（affectedAreas）も書かれている（禁止事項は prohibitions に限らず、constraints に「〜しない」と書いたものも数える）',
        '非対象と理由、制約か禁止事項、影響範囲が具体的で、顧客が不要と言った範囲をすべて含み、禁止事項はどの変更にも当てはまる定型文ではなく根拠のあるものだけ（禁止事項は prohibitions と constraints のどちらに書いてもよい）',
      ]),
    },
    {
      id: 'ambiguity_handling',
      name: 'Ambiguity handling（迷いどころ）',
      description: '迷ったときの優先順位ルールと、未確定事項の扱いが明示されているか',
      weight: 0.15,
      anchors: anchors([
        '不明点を推測で埋めて、確定事項のように書いている',
        '優先順位ルールが形だけで、未確定事項の多くが質問になっていない',
        '優先順位ルールはあるが、起こりうる衝突の一部しか扱っておらず、未確定事項の一部が推測のまま',
        '主な衝突に優先ルールと理由があり、未確定事項は openQuestions か確認待ちの assumptions になっている',
        '起こりうる分岐ごとに優先ルールと理由があり、未確定事項はすべて質問化され、blocking かどうかが妥当',
      ]),
    },
    {
      id: 'completeness',
      name: 'Completeness（充足性）',
      description: '誰が・何に困り・どうなれば解決かが揃っているか',
      weight: 0.15,
      anchors: anchors([
        '課題が1行で、誰が何に困っているのか分からない',
        '課題は分かるが、期待結果か影響を受ける利用者が欠けている',
        '課題と期待結果はあるが、影響範囲や頻度など判断に必要な事実が一部欠けている',
        '事実・課題・期待結果は揃うが、affectedAreas が空か、constraints と prohibitions がどちらも空か、原文の事実のうち Spec のどこにも出てこないものが1つある',
        '事実・課題・期待結果に加えて affectedAreas と、constraints か prohibitions が書かれ、原文の事実がすべて Spec のどこかに出てくる',
      ]),
    },
    {
      id: 'scope_discipline',
      name: 'Scope discipline（スコープ規律）',
      description: '要望を超えた解決策の押し付けや、依頼外の機能追加がないか',
      weight: 0.1,
      anchors: anchors([
        '依頼外の機能を要件として追加している',
        '顧客が示した手段をそのまま要件にしているか、依頼外の改善が混ざっている',
        '要望の範囲に収まっているが、顧客提案の採否や理由が書かれていない',
        '要望の範囲に収まり、顧客提案の採否が分かる',
        '要望の範囲に収まり、顧客提案の採否と理由が outOfScope か priorityRules に残っている（顧客提案が無ければ、要望の範囲に収まっていれば 4）',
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
