import {
  type Assumption,
  type CodeFinding,
  CodeFindings,
  type EvalScore,
  type FeedbackInputInit,
  type HumanGate,
  type RubricDimension,
  type RubricInit,
  type RunSnapshot,
  type Spec,
  type TriageResult,
} from '../src'
import { createRunSnapshot } from '../src/testing'

export const feedbackText =
  'CSVをダウンロードしてExcelで開くと日本語が文字化けします。毎週3回は手で直しています。管理画面のデザインは今のままで構いません。'

export const codeFindings = (): CodeFinding[] =>
  CodeFindings.parse([
    {
      id: 'K1',
      condition: "org.csvEncoding === 'shift_jis'",
      values: [
        { value: "'shift_jis'", result: 'Shift_JIS で書き出す' },
        { value: "'utf-8'", result: 'BOM なしの UTF-8 で書き出す' },
      ],
      location: 'src/export/csv.ts:12',
      valueSource: '組織の設定 csvEncoding',
      alsoUsedAt: [{ location: 'src/import/csv.ts:40', area: 'CSV の取り込み' }],
      history: {
        change: 'PR #10',
        intent: { statement: '既存の顧客の取り込み処理を壊さない', source: 'PR #10 の説明文' },
      },
    },
    {
      id: 'K2',
      condition: 'columns.sortBy',
      values: [{ value: "'createdAt'", result: '列を作成日順に並べる' }],
      location: 'src/export/columns.ts:5',
      relevance: 'context',
      contextReason: '列の並びは文字化けに関係しない',
      history: { intent: null },
    },
  ])

export const feedbackInput = (): FeedbackInputInit => ({
  source: { kind: 'support_ticket', id: 'TCK-1042', receivedAt: '2026-12-01T09:00:00+09:00' },
  text: feedbackText,
})

export const triageResult = (): TriageResult => {
  const { triage } = createRunSnapshot()
  if (!triage) throw new Error('createRunSnapshot() must include a triage')
  return triage
}

export const spec = (): Spec => ({
  schemaVersion: '1',
  specId: 'SPEC-1',
  version: 1,
  title: 'CSV エクスポートの文字化けを解消する',
  problemStatement: 'CSV を Excel で開くと日本語が文字化けし、利用者が手作業で修正している。',
  goals: [{ id: 'G1', statement: 'CSVをExcelで開いても日本語が文字化けしない' }],
  acceptanceCriteria: [
    {
      id: 'AC-1',
      given: '日本語を含むデータがある',
      when: 'CSV をダウンロードして Excel で開く',
      then: '日本語の列が元データと同じ文字列で表示される',
      verification: 'automated_test',
      factIds: ['F1'],
    },
  ],
  outOfScope: [{ id: 'OOS-1', statement: '管理画面のデザイン変更', reason: '顧客が不要と明言' }],
  constraints: [{ id: 'C1', statement: '既存の CSV 列順を変えない', kind: 'technical' }],
  affectedAreas: ['CSV エクスポート'],
  priorityRules: [
    {
      id: 'PR-1',
      when: 'Excel 互換と他ツール互換がぶつかる',
      prefer: 'Excel 互換',
      rationale: '利用者の大半が Excel を使う',
    },
  ],
  assumptions: [
    {
      id: 'A1',
      statement: '利用者は Windows 版 Excel を使っている',
      source: 'inferred',
      riskIfWrong: 'medium',
      needsConfirmation: true,
    },
  ],
  openQuestions: [{ id: 'Q1', question: 'Mac 版 Excel も対象か', blocking: false }],
  risks: [
    {
      id: 'R1',
      statement: 'BOM 付与で他ツールが読めなくなる',
      likelihood: 'low',
      impact: 'medium',
      mitigation: '主要ツールで読み込みを確認する',
    },
  ],
  dependencies: [],
  testPlan: [{ criterionId: 'AC-1', approach: '日本語を含む CSV を生成して文字列を比較する' }],
  traceability: { feedbackIds: ['TCK-1042'], factIds: ['F1', 'F2'] },
  provenance: {
    runId: 'run-1',
    intakeVersion: 1,
    modelId: 'fake-model',
    promptVersion: 'pm-v2',
    createdAt: '2026-12-01T00:00:00.000Z',
  },
})

export const humanGate = (): HumanGate => {
  const { gate } = createRunSnapshot()
  if (!gate) throw new Error('createRunSnapshot() must include a gate')
  return gate
}

const dimension = (id: string, weight: number): RubricDimension => ({
  id,
  name: id,
  description: `${id} を見る`,
  weight,
  anchors: [0, 1, 2, 3, 4].map((score) => ({
    score: score as 0 | 1 | 2 | 3 | 4,
    description: `${score} 点の例`,
  })),
})

export const rubricInit = (): RubricInit => ({
  id: 'test-rubric',
  version: '1',
  dimensions: [
    dimension('grounding', 0.4),
    dimension('testability', 0.35),
    dimension('boundary', 0.25),
  ],
})

export const evalScore = (): EvalScore => ({
  schemaVersion: '1',
  specId: 'SPEC-1',
  rubricId: 'test-rubric',
  rubricVersion: '1',
  weightedScore: 0.85,
  maxTotal: 12,
  dimensions: [{ id: 'grounding', score: 3, rationale: '全 AC が事実に紐づく', evidence: ['F1'] }],
  deterministic: {
    schemaValid: true,
    acCount: 1,
    hasOutOfScope: true,
    hasPriorityRules: true,
    untestableAcs: [],
    unsupportedClaims: [],
    traceabilityComplete: true,
  },
  passed: true,
  judge: { modelId: 'judge-model', promptVersion: 'judge-v1' },
})

export const runSnapshot = (): RunSnapshot => createRunSnapshot()

export const provisionalAnswer = (): Assumption => ({
  id: 'A2',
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
        codeFindingIds: ['K1'],
      },
    ],
  },
})

export const requesterSpec = (): Spec => {
  const base = spec()
  return {
    ...base,
    decisionTable: [
      {
        id: 'DT-1',
        conditions: [{ codeFindingId: 'K1', value: "'shift_jis'" }],
        current: 'Shift_JIS で書き出す',
        changed: false,
      },
      {
        id: 'DT-2',
        conditions: [{ codeFindingId: 'K1', value: "'utf-8'" }],
        current: 'BOM なしの UTF-8 で書き出す',
        changed: true,
        after: 'BOM 付きの UTF-8 で書き出す',
      },
    ],
    scenarios: [
      {
        id: 'SC-1',
        who: '文字コードを指定していない組織の経理担当',
        situation: '書き出した CSV を Excel で開く',
        now: '日本語が文字化けする',
        after: '日本語がそのまま読める',
        decisionRowIds: ['DT-2'],
      },
      {
        id: 'SC-2',
        who: '文字コードを指定済みの組織の経理担当',
        situation: 'CSV を書き出す',
        now: '指定した文字コードで書き出される',
        decisionRowIds: ['DT-1'],
      },
    ],
    acceptanceCriteria: base.acceptanceCriteria.map((ac) => ({
      ...ac,
      codeFindingIds: ['K1'],
      decisionRowIds: ['DT-2', 'DT-1'],
    })),
    assumptions: [provisionalAnswer()],
    traceability: { ...base.traceability, codeFindingIds: ['K1'] },
  }
}
