import type { PmInput } from '../../../src/agents/pm'
import type { PmModelOutput } from '../../../src/agents/pm/schema'
import { feedbackText, triageResult } from '../../fixtures'

export const inputHash = `sha256:${'ab'.repeat(32)}`

export const pmOutput = (): PmModelOutput => ({
  title: 'CSV エクスポートの文字化けを解消する',
  problemStatement: 'CSV を Excel で開くと日本語が文字化けし、利用者が週3回手作業で直している。',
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
  outOfScope: [
    {
      id: 'OOS-1',
      statement: '管理画面のデザイン変更',
      reason: '顧客が今のままで構わないと述べている',
    },
  ],
  constraints: [{ id: 'C1', statement: '既存の CSV 列順を変えない', kind: 'technical' }],
  prohibitions: [{ id: 'PH-1', statement: '既存の CSV の列名を変えない' }],
  affectedAreas: ['CSV エクスポート'],
  priorityRules: [
    {
      id: 'PR-1',
      when: 'Excel 互換と他ツール互換がぶつかる',
      prefer: 'Excel 互換',
      rationale: '顧客は Excel で開いている',
    },
    {
      id: 'PR-2',
      when: '文字化けの解消と列順の維持がぶつかる',
      prefer: '列順の維持',
      rationale: '既存の取り込み処理を壊さない',
    },
    {
      id: 'PR-3',
      when: '解消の範囲と納期がぶつかる',
      prefer: '日本語列の解消',
      rationale: '手作業の修正が発生している',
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
  openQuestions: [{ id: 'Q1', question: '対象の Excel のバージョンは何か', blocking: false }],
  risks: [
    {
      id: 'R1',
      statement: 'BOM 付与で他ツールが読めなくなる',
      likelihood: 'low',
      impact: 'medium',
    },
  ],
  dependencies: [],
  testPlan: [{ criterionId: 'AC-1', approach: '日本語を含む CSV を生成して文字列を比較する' }],
  requestedSolutionDecisions: [],
})

export const pmInput = (patch: Partial<PmInput> = {}): PmInput => ({
  triage: triageResult(),
  source: { kind: 'support_ticket' },
  feedbackText,
  language: 'ja',
  inputHash,
  ids: { specId: 'spec-run-1', version: 1, feedbackIds: ['TCK-1042'] },
  ...patch,
})
