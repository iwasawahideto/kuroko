import { createReqPmAgent, Spec, type SpecExporter, validateSpec } from '@kuroko/core'
import { inMemoryStore } from '@kuroko/core/adapters/memory'
import { createFakeModel } from '@kuroko/core/testing'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { createStdoutExporter } from '../src'

const feedbackText =
  'CSVをダウンロードしてExcelで開くと、日本語の列がすべて文字化けします。\n管理画面のデザインは今のままで構いません。'

const intake = {
  summary: 'CSV を Excel で開くと日本語が文字化けする',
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
      statement: '管理画面のデザイン変更は求めていない',
      evidence: [{ quote: '管理画面のデザインは今のままで構いません。' }],
    },
  ],
  problems: [{ id: 'P1', what: 'CSV を Excel で開くと日本語が文字化けする', factIds: ['F1'] }],
  expectedOutcomes: [
    { id: 'E1', statement: 'CSV を Excel で開いても日本語が正しく表示される', evidenceIds: ['F1'] },
  ],
  outOfScopeHints: ['管理画面のデザイン変更'],
  unknowns: [],
  confidence: 0.9,
}

const draft = {
  title: 'CSV を Excel で開いても日本語が正しく表示される',
  problemStatement: 'CSV を Excel で開くと日本語が文字化けする',
  goals: [{ id: 'G1', statement: 'CSV を Excel で開いても日本語が正しく表示される' }],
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
    { id: 'OOS-1', statement: '管理画面のデザイン変更', reason: '顧客が不要と述べている' },
  ],
  constraints: [],
  affectedAreas: [],
  priorityRules: [
    {
      id: 'PR-1',
      when: '表示の正しさと実装の容易さがぶつかる',
      prefer: '表示の正しさ',
      rationale: '要望の核心',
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
      prefer: 'CSV の文字化け',
      rationale: '最も影響が大きい',
    },
  ],
  assumptions: [],
  openQuestions: [],
  risks: [],
  dependencies: [],
  testPlan: [],
  requestedSolutionDecisions: [],
}

const completedSpec = async () => {
  const agent = createReqPmAgent({
    model: createFakeModel([{ object: intake }, { object: draft }, { object: { findings: [] } }]),
    store: inMemoryStore(),
  })
  const run = await agent.start({
    feedback: { source: { kind: 'support_ticket', id: 'TCK-1' }, text: feedbackText },
  })
  if (run.status !== 'completed') throw new Error(`expected completed, got ${run.status}`)
  return { agent, run }
}

describe('createStdoutExporter', () => {
  it('implements the public SpecExporter port', () => {
    expectTypeOf(createStdoutExporter()).toEqualTypeOf<SpecExporter>()
  })

  it('writes the confirmed Spec as Markdown and returns a reference', async () => {
    const { agent, run } = await completedSpec()
    if (run.status !== 'completed') return
    const chunks: string[] = []
    const exporter = createStdoutExporter({ write: (chunk) => chunks.push(chunk) })
    const snapshot = await agent.getRun(run.runId)

    const result = await exporter.export(run.spec, {
      runId: run.runId,
      source: snapshot.input.source,
      inputHash: snapshot.inputHash,
    })

    expect(result.refs).toEqual([`stdout:${run.runId}:${run.spec.specId}@${run.spec.version}`])
    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toContain(run.spec.title)
    expect(chunks[0]).toContain('AC-1')
    expect(chunks[0]).not.toContain(feedbackText)
  })

  it('writes JSON that parses back into a valid Spec', async () => {
    const { run } = await completedSpec()
    if (run.status !== 'completed') return
    const chunks: string[] = []
    const exporter = createStdoutExporter({ format: 'json', write: (chunk) => chunks.push(chunk) })

    await exporter.export(run.spec, { runId: run.runId, source: { kind: 'support_ticket' } })

    const parsed = Spec.parse(JSON.parse(chunks.join('')))
    expect(parsed).toEqual(run.spec)
    expect(validateSpec(parsed).ok).toBe(true)
  })

  it('uses English headings when asked', async () => {
    const { run } = await completedSpec()
    if (run.status !== 'completed') return
    const chunks: string[] = []
    await createStdoutExporter({ language: 'en', write: (chunk) => chunks.push(chunk) }).export(
      run.spec,
      { runId: run.runId, source: { kind: 'chat' } },
    )
    expect(chunks[0]).toMatch(/Acceptance criteria/i)
  })
})
