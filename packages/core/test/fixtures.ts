import type {
  EvalScore,
  FeedbackInputInit,
  HumanGate,
  RubricDimension,
  RubricInit,
  RunSnapshot,
  Spec,
  TriageResult,
} from '../src'

export const feedbackText =
  'CSVをダウンロードしてExcelで開くと日本語が文字化けします。毎週3回は手で直しています。管理画面のデザインは今のままで構いません。'

export const feedbackInput = (): FeedbackInputInit => ({
  source: { kind: 'support_ticket', id: 'TCK-1042', receivedAt: '2026-12-01T09:00:00+09:00' },
  text: feedbackText,
})

export const triageResult = (): TriageResult => ({
  schemaVersion: '1',
  summary: 'CSV を Excel で開くと日本語が文字化けする',
  facts: [
    {
      id: 'F1',
      statement: 'CSV を Excel で開くと日本語が文字化けする',
      evidence: [{ quote: 'CSVをダウンロードしてExcelで開くと日本語が文字化けします', offset: 0 }],
    },
    {
      id: 'F2',
      statement: '週に3回手作業で修正している',
      evidence: [{ quote: '毎週3回は手で直しています' }],
    },
  ],
  problems: [
    {
      id: 'P1',
      who: '経理担当者',
      what: 'CSVをExcelで開くと日本語が文字化けする',
      reproductionSteps: ['CSV をダウンロードする', 'Excel で開く'],
      frequency: 'always',
      impact: 'high',
      factIds: ['F1', 'F2'],
    },
  ],
  expectedOutcomes: [
    { id: 'E1', statement: 'CSVをExcelで開いても日本語が文字化けしない', evidenceIds: ['F1'] },
  ],
  requestedSolutions: [],
  affectedSegments: ['enterprise'],
  outOfScopeHints: ['管理画面のデザイン変更'],
  unknowns: [
    {
      id: 'U1',
      question: '対象の Excel のバージョンは何ですか？',
      whyItMatters: '文字コードの扱いが変わるため',
      blocking: false,
      suggestedOptions: ['Microsoft 365', 'Excel 2016'],
    },
  ],
  sentiment: 'frustrated',
  confidence: 0.85,
})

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
    promptVersion: 'pm-v1',
    createdAt: '2026-12-01T00:00:00.000Z',
  },
})

export const humanGate = (): HumanGate => ({
  schemaVersion: '1',
  id: 'gate-1',
  runId: 'run-1',
  kind: 'decision',
  blocking: true,
  title: '文字コードの方針',
  contextSummary: '文字コードを決めると実装が確定します',
  question: 'CSV の文字コードをどうしますか？',
  options: [
    {
      id: 'A',
      label: 'UTF-8 (BOM 付き)',
      consequences: '既存処理の変更が小さい',
      recommended: true,
    },
    { id: 'B', label: 'Shift_JIS', consequences: '絵文字が失われる', recommended: false },
  ],
  evidence: ['F1'],
})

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

export const runSnapshot = (): RunSnapshot => ({
  schemaVersion: '1',
  id: 'run-1',
  version: 1,
  status: 'awaiting_human',
  input: {
    schemaVersion: '1',
    source: { kind: 'support_ticket' },
    text: '[REDACTED]',
    attachments: [],
    meta: {},
  },
  triage: triageResult(),
  gate: humanGate(),
  decisions: [],
  events: [
    {
      schemaVersion: '1',
      seq: 0,
      runId: 'run-1',
      at: '2026-12-01T00:00:00.000Z',
      type: 'run_started',
      payload: {},
      inputHash: 'sha256:abc',
    },
  ],
  attempts: { intake: 1, pm: 1, critic: 1 },
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:01.000Z',
})
