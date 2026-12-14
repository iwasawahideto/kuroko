import { MockLanguageModelV4 } from 'ai/test'

const intake = {
  summary: 'CSV を Excel で開くと日本語が文字化けし、週3回手作業で直している',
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
      statement: '週に3回、文字化けを手作業で直している',
      evidence: [{ quote: '毎週3回は手で直していて、かなりの手間です。' }],
    },
    {
      id: 'F3',
      statement: '管理画面のデザイン変更は求めていない',
      evidence: [{ quote: '管理画面のデザインは今のままで構いません。' }],
    },
  ],
  problems: [
    {
      id: 'P1',
      what: 'CSV を Excel で開くと日本語が文字化けし、手で直している',
      factIds: ['F1', 'F2'],
    },
  ],
  expectedOutcomes: [
    { id: 'E1', statement: 'CSV を Excel で開いても日本語が正しく表示される', evidenceIds: ['F1'] },
  ],
  requestedSolutions: [],
  affectedSegments: [],
  outOfScopeHints: ['管理画面のデザイン変更'],
  unknowns: [],
  sentiment: 'frustrated',
  confidence: 0.85,
}

const draft = {
  title: 'CSV を Excel で開いても日本語が文字化けしないようにする',
  problemStatement:
    'ダウンロードした CSV を Excel で開くと日本語の列が文字化けし、利用者が手で直している',
  goals: [
    { id: 'G1', statement: 'CSV を Excel で開いても日本語が正しく表示される' },
    { id: 'G2', statement: '文字化けを手で直す作業を減らす' },
  ],
  acceptanceCriteria: [
    {
      id: 'AC-1',
      given: '日本語を含むデータがある',
      when: 'CSV をダウンロードして Excel で開く',
      then: '日本語の列が「文字化けせずに」表示される',
      verification: 'manual_check',
      factIds: ['F1'],
    },
  ],
  outOfScope: [
    {
      id: 'OOS-1',
      statement: '管理画面のデザイン変更',
      reason: '顧客が今のままでよいと述べている',
    },
  ],
  constraints: [],
  affectedAreas: ['CSV ダウンロード'],
  priorityRules: [
    {
      id: 'PR-1',
      when: 'Excel での表示と他の表計算ソフトでの表示がぶつかる',
      prefer: 'Excel での表示',
      rationale: '顧客が Excel で開いている',
    },
    {
      id: 'PR-2',
      when: '新しい出力形式と既存の出力形式がぶつかる',
      prefer: '既存の出力形式',
      rationale: '既存の利用者を壊さない',
    },
    {
      id: 'PR-3',
      when: '対応範囲と納期がぶつかる',
      prefer: '日本語の列の文字化け',
      rationale: '最も影響が大きい',
    },
  ],
  assumptions: [],
  openQuestions: [],
  risks: [],
  dependencies: [],
  testPlan: [{ criterionId: 'AC-1', approach: '日本語を含む CSV を Excel で開いて目視で確認する' }],
  requestedSolutionDecisions: [],
}

const critique = { findings: [] }

export function createMockLanguageModel(): MockLanguageModelV4 {
  const responses: unknown[] = [intake, draft, critique]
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
