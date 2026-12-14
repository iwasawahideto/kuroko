import { MockLanguageModelV4 } from 'ai/test'

const intake = {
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
  requestedSolutions: [],
  affectedSegments: [],
  outOfScopeHints: [],
  unknowns: [],
  sentiment: 'frustrated',
  confidence: 0.85,
}

const draft = (version: 'first' | 'revised') => ({
  title: 'パスワードの再設定をエラーなく完了できるようにする',
  problemStatement:
    'ログイン画面でパスワードを再設定するとエラーになり、利用者が毎回サポートに連絡している',
  goals: [{ id: 'G1', statement: 'パスワードを再設定できる' }],
  acceptanceCriteria: [
    {
      id: 'AC-1',
      given: '登録済みの利用者がログイン画面にいる',
      when: 'パスワードの再設定を行う',
      then: '「パスワードを変更しました」と表示され、新しいパスワードでログインできる',
      verification: 'automated_test',
      factIds: ['F1'],
    },
  ],
  outOfScope: [
    {
      id: 'OOS-1',
      statement:
        version === 'first' ? 'ログイン画面のデザイン変更' : 'パスワードの強度ルールの変更',
      reason: '今回の要望に含まれない',
    },
  ],
  constraints: [],
  affectedAreas: ['パスワード再設定'],
  priorityRules: [
    {
      id: 'PR-1',
      when: '再設定の手軽さと本人確認の厳しさがぶつかる',
      prefer: '本人確認の厳しさ',
      rationale: '他人に再設定させない',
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
      prefer: '再設定のエラーの解消',
      rationale: '最も影響が大きい',
    },
  ],
  assumptions: [],
  openQuestions: [],
  risks: [],
  dependencies: [],
  testPlan: [],
  requestedSolutionDecisions: [],
})

const critique = { findings: [] }

export function createMockLanguageModel(): MockLanguageModelV4 {
  const responses: unknown[] = [
    intake,
    draft('first'),
    critique,
    draft('revised'),
    critique,
    draft('revised'),
    critique,
  ]
  return new MockLanguageModelV4({
    provider: 'mock',
    modelId: 'mock-model',
    doGenerate: async () => {
      const next = responses.shift()
      if (next === undefined) throw new Error('The mock model has no scripted response left.')
      return {
        content: [{ type: 'text', text: JSON.stringify(next) }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 0, text: 0, reasoning: undefined },
        },
        warnings: [],
      }
    },
  })
}
