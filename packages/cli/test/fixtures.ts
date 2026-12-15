type Ref = { id: string; statement: string; evidenceIds: string[] }

type IntakeResponse = {
  summary: string
  facts: { id: string; statement: string; evidence: { quote: string }[] }[]
  problems: { id: string; what: string; factIds: string[] }[]
  expectedOutcomes: Ref[]
  outOfScopeHints: string[]
  unknowns: { id: string; question: string; whyItMatters: string; blocking: boolean }[]
  confidence: number
}

export type Response = { object: unknown }

export const csvFeedback =
  'CSVをダウンロードしてExcelで開くと、日本語の列がすべて文字化けします。\n毎週3回は手で直していて、かなりの手間です。\n管理画面のデザインは今のままで構いません。'

export const csvIntake = (): IntakeResponse => ({
  summary: 'CSV を Excel で開くと日本語が文字化けし、週3回手作業で修正している',
  facts: [
    {
      id: 'F1',
      statement: 'CSV を Excel で開くと日本語の列が文字化けする',
      evidence: [
        { quote: 'CSVをダウンロードしてExcelで開くと、日本語の列がすべて文字化けします。' },
      ],
    },
    {
      id: 'F2',
      statement: '週に3回手作業で修正している',
      evidence: [{ quote: '毎週3回は手で直していて' }],
    },
    {
      id: 'F3',
      statement: '管理画面のデザイン変更は求めていない',
      evidence: [{ quote: '管理画面のデザインは今のままで構いません。' }],
    },
  ],
  problems: [
    { id: 'P1', what: 'CSV を Excel で開くと日本語が文字化けする', factIds: ['F1', 'F2'] },
  ],
  expectedOutcomes: [
    { id: 'E1', statement: 'CSV を Excel で開いても日本語が正しく表示される', evidenceIds: ['F1'] },
  ],
  outOfScopeHints: ['管理画面のデザイン変更'],
  unknowns: [],
  confidence: 0.85,
})

export const riskFeedback =
  'ログイン画面でパスワードを再設定するとエラーになります。\n毎回サポートに連絡しています。'

export const riskIntake = (): IntakeResponse => ({
  summary: 'パスワードの再設定でエラーになり、毎回サポートに連絡している',
  facts: [
    {
      id: 'F1',
      statement: 'パスワードの再設定でエラーになる',
      evidence: [{ quote: 'ログイン画面でパスワードを再設定するとエラーになります。' }],
    },
    {
      id: 'F2',
      statement: '毎回サポートに連絡している',
      evidence: [{ quote: '毎回サポートに連絡しています。' }],
    },
  ],
  problems: [{ id: 'P1', what: 'パスワードを再設定できない', factIds: ['F1', 'F2'] }],
  expectedOutcomes: [{ id: 'E1', statement: 'パスワードを再設定できる', evidenceIds: ['F1'] }],
  outOfScopeHints: [],
  unknowns: [],
  confidence: 0.85,
})

export const vagueFeedback = 'なんか使いにくい'

export const vagueIntake = () => ({
  summary: '具体的な課題が書かれていない',
  facts: [],
  problems: [],
  expectedOutcomes: [],
  unknowns: [],
  confidence: 0.1,
})

export const pmResponse = (
  intake: IntakeResponse,
  options: { inferredAssumption?: boolean; defaultAssumption?: boolean } = {},
): Record<string, unknown> => ({
  title: intake.expectedOutcomes[0]?.statement,
  problemStatement: intake.problems[0]?.what,
  goals: intake.expectedOutcomes.map((o, i) => ({ id: `G${i + 1}`, statement: o.statement })),
  acceptanceCriteria: intake.expectedOutcomes.map((o, i) => ({
    id: `AC-${i + 1}`,
    given: '対象の利用者が該当の画面を使っている',
    when: '問題が起きていた操作を行う',
    then: `「${o.statement}」ことが画面で確認できる`,
    verification: 'manual_check',
    factIds: o.evidenceIds,
  })),
  outOfScope:
    intake.outOfScopeHints.length > 0
      ? intake.outOfScopeHints.map((hint, i) => ({
          id: `OOS-${i + 1}`,
          statement: hint,
          reason: '顧客が不要と述べている',
        }))
      : [{ id: 'OOS-1', statement: '画面のデザイン変更', reason: '今回の要望に含まれない' }],
  constraints: [],
  affectedAreas: [],
  priorityRules: [
    {
      id: 'PR-1',
      when: '顧客の期待と実装の容易さがぶつかる',
      prefer: '顧客の期待',
      rationale: '要望の核心だから',
    },
    {
      id: 'PR-2',
      when: '新しい挙動と既存の挙動がぶつかる',
      prefer: '既存の挙動',
      rationale: '既存の利用者を壊さない',
    },
    {
      id: 'PR-3',
      when: '対応範囲と納期がぶつかる',
      prefer: '最初の期待結果',
      rationale: '最も影響が大きい',
    },
  ],
  assumptions:
    options.inferredAssumption || options.defaultAssumption
      ? [
          {
            id: 'A1',
            statement: '影響を受けるのは記載の画面だけである',
            source: options.inferredAssumption ? 'inferred' : 'default',
            riskIfWrong: 'medium',
            needsConfirmation: true,
          },
        ]
      : [],
  openQuestions: [],
  risks: [],
  dependencies: [],
  testPlan: [],
  requestedSolutionDecisions: [],
})

const RUBRIC_DIMENSIONS = [
  'grounding',
  'testability',
  'boundary_clarity',
  'ambiguity_handling',
  'completeness',
  'scope_discipline',
  'actionability',
]

export const noFindings = (): Response => ({ object: { findings: [] } })

export const judge = (score = 3): Response => ({
  object: {
    dimensions: RUBRIC_DIMENSIONS.map((id) => ({
      id,
      score,
      rationale: `${id} の採点理由`,
      evidence: [],
    })),
  },
})

export const completes = (intake = csvIntake()): Response[] => [
  { object: intake },
  { object: pmResponse(intake) },
  noFindings(),
  judge(),
]

export const completesWithDecisionTable = (intake = csvIntake()): Response[] => {
  const pm = pmResponse(intake) as { acceptanceCriteria: Record<string, unknown>[] }
  return [
    { object: intake },
    {
      object: {
        ...pm,
        decisionTable: [
          {
            id: 'DT-1',
            conditions: [{ codeFindingId: 'K1', value: 'shift_jis' }],
            current: 'Shift_JIS で書き出す',
            changed: false,
          },
        ],
        scenarios: [
          {
            id: 'SC-1',
            who: '経理担当',
            situation: 'CSV を書き出す',
            now: '今と同じ',
            decisionRowIds: ['DT-1'],
          },
        ],
        acceptanceCriteria: pm.acceptanceCriteria.map((ac) => ({
          ...ac,
          decisionRowIds: ['DT-1'],
        })),
      },
    },
    noFindings(),
    judge(),
  ]
}

export const opensRequesterGate = (intake = csvIntake()): Response[] => {
  const [, pm] = completesWithDecisionTable(intake) as [
    Response,
    { object: Record<string, unknown> },
  ]
  return [
    { object: intake },
    {
      object: {
        ...pm.object,
        assumptions: [
          {
            id: 'A1',
            statement: '文字コードを指定済みの組織の書き出しは今のままにする',
            source: 'inferred',
            riskIfWrong: 'medium',
            needsConfirmation: true,
            codeFindingIds: ['K1'],
            proposal: {
              question: '文字コードを指定済みの組織の書き出しも変えますか？',
              effort: '今の書き出しのまま。作り足しはない',
              alternatives: [
                {
                  statement: '文字コードを指定済みの組織も Excel で開ける形に変える',
                  effort: '文字コードの設定を変えるので、同じ設定を使う取り込みにも効く',
                },
              ],
            },
          },
        ],
      },
    },
    noFindings(),
  ]
}

export const opensDecisionGate = (intake = csvIntake()): Response[] => [
  { object: intake },
  { object: pmResponse(intake, { inferredAssumption: true }) },
  noFindings(),
]

export const opensDefaultAssumptionGate = (intake = csvIntake()): Response[] => [
  { object: intake },
  { object: pmResponse(intake, { defaultAssumption: true }) },
  noFindings(),
]

export const revises = (intake = csvIntake()): Response[] => [
  { object: pmResponse(intake) },
  noFindings(),
  judge(),
]
