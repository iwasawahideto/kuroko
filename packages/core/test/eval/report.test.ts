import { describe, expect, it } from 'vitest'
import type { Spec } from '../../src'
import {
  checkRegression,
  createEvalBaseline,
  type DatasetResult,
  EvalBaseline,
  evaluateGate,
  formatEvalReport,
  runDataset,
} from '../../src/eval'
import { createFakeModel } from '../../src/testing'
import { spec } from '../fixtures'
import { generated, record } from './fixtures'
import { goldenRecords, judgeOutput } from './helpers'

const vagueSpec = (): Spec => {
  const s = spec()
  const [ac] = s.acceptanceCriteria
  if (!ac) throw new Error('fixture')
  return { ...s, acceptanceCriteria: [{ ...ac, then: '画面が見やすい | <b>' }] }
}

const llmResult = (
  holdoutScores: Partial<Record<string, number>>[],
  options: { vagueHoldout?: string } = {},
) =>
  runDataset({
    records: [
      record('gd-001', 'dev'),
      record('gd-002', 'dev'),
      ...holdoutScores.map((_, i) =>
        record(`gd-10${i + 1}`, 'holdout', {
          expectations: {
            mustHaveFacts: i === 0 ? ['請求書の印刷'] : [],
            mustAsk: [],
            mustNotClaim: [],
            expectedOutOfScope: [],
          },
        }),
      ),
    ],
    model: createFakeModel(
      [
        { object: judgeOutput({ testability: 3 }) },
        ...holdoutScores.map((scores) => ({ object: judgeOutput(scores) })),
      ],
      { modelId: 'judge-model' },
    ),
    generate: async (r) => {
      if (r.id === 'gd-002')
        return { kind: 'none', reason: 'run は failed (model_unavailable) で止まり、草案もない' }
      if (r.id === options.vagueHoldout) return generated({ spec: vagueSpec() })
      return generated()
    },
  })

const baselineOf = (result: DatasetResult, holdoutAverage: number): EvalBaseline => {
  const baseline = createEvalBaseline(result)
  if (!baseline) throw new Error('no baseline')
  return { ...baseline, holdout: { ...baseline.holdout, average: holdoutAverage } }
}

describe('checkRegression', () => {
  it('fails when the holdout average drops by 5 points or more', async () => {
    const result = await llmResult([{}, {}])
    expect(result.summary.splits.holdout.average).toBe(1)
    expect(checkRegression(result, baselineOf(result, 1))).toEqual({
      status: 'pass',
      current: 1,
      baseline: 1,
      delta: 0,
    })
    const dropped = await llmResult([{ grounding: 2 }, { grounding: 2 }])
    expect(dropped.summary.splits.holdout.average).toBe(0.9)
    expect(checkRegression(dropped, baselineOf(result, 0.95))).toMatchObject({
      status: 'fail',
      delta: -0.05,
    })
    expect(checkRegression(dropped, baselineOf(result, 0.9499))).toMatchObject({
      status: 'pass',
      delta: -0.0499,
    })
    expect(checkRegression(dropped, baselineOf(result, 0.85))).toMatchObject({
      status: 'pass',
      delta: 0.05,
    })
  })

  it('skips without a baseline, without LLM scores or without holdout records', async () => {
    const result = await llmResult([{}])
    expect(checkRegression(result, undefined)).toEqual({
      status: 'skipped',
      reason: 'baseline がない',
    })
    const deterministic = await runDataset({ records: goldenRecords() })
    expect(checkRegression(deterministic, baselineOf(result, 0.9))).toMatchObject({
      status: 'skipped',
    })
    const noHoldout = await llmResult([])
    expect(checkRegression(noHoldout, baselineOf(result, 0.9))).toEqual({
      status: 'skipped',
      reason: 'holdout の平均がない',
    })
  })
  it('skips when the rubric, the judge prompt or the holdout size differs from the baseline', async () => {
    const result = await llmResult([{ grounding: 0 }, { grounding: 0 }])
    const baseline = baselineOf(result, 1)
    expect(
      checkRegression(result, { ...baseline, rubric: { id: 'default-v1', version: '0' } }),
    ).toEqual({
      status: 'skipped',
      reason: 'ルーブリックが baseline と違う（default-v1@0 → default-v1@1）',
    })
    expect(
      checkRegression(result, {
        ...baseline,
        judge: { ...baseline.judge, promptVersion: 'judge-v0' },
      }),
    ).toEqual({
      status: 'skipped',
      reason: '採点プロンプトの版が baseline と違う（judge-v0 → judge-v1）',
    })
    expect(checkRegression(result, { ...baseline, holdout: { average: 1, count: 3 } })).toEqual({
      status: 'skipped',
      reason: 'holdout の件数が baseline と違う（3 → 2）',
    })
    expect(checkRegression(result, baseline)).toMatchObject({ status: 'fail' })
  })
})

describe('evaluateGate', () => {
  it('passes a healthy LLM run and fails on a low holdout average or a regression', async () => {
    const healthy = await llmResult([{}, {}])
    expect(evaluateGate(healthy)).toMatchObject({ passed: true, failures: [] })
    const low = await llmResult([
      { grounding: 1, testability: 1 },
      { grounding: 1, testability: 1 },
    ])
    expect(evaluateGate(low).failures).toEqual(['holdout の平均 0.700 が合格基準 0.80 を下回った'])
    const regressed = await llmResult([{ grounding: 2 }, { grounding: 2 }])
    expect(evaluateGate(regressed, { baseline: baselineOf(healthy, 0.96) })).toMatchObject({
      passed: false,
      failures: [
        'holdout の平均が前回の 0.960 から 0.900 に下がった（-6.0 pt。5 pt 以上の低下で fail）',
      ],
      regression: { status: 'fail' },
    })
    expect(evaluateGate(await llmResult([])).failures).toEqual(['holdout のレコードがない'])
  })

  it('fails an LLM run with a deterministic error even when the judge gives full marks', async () => {
    const result = await llmResult([{}, {}], { vagueHoldout: 'gd-102' })
    expect(result.summary.splits.holdout.average).toBe(1)
    expect(result.records.find((r) => r.id === 'gd-102')).toMatchObject({
      weightedScore: 1,
      passed: false,
    })
    expect(evaluateGate(result)).toMatchObject({
      passed: false,
      failures: ['決定論チェックの error がある: gd-102'],
    })
  })

  it('fails on errored records and on deterministic errors in deterministic mode', async () => {
    const errored = await runDataset({
      records: [record('a', 'holdout')],
      model: createFakeModel([]),
      generate: async () => {
        throw new Error('down')
      },
    })
    expect(evaluateGate(errored).failures).toContain('1 件で生成または採点に失敗した')
    const broken = await runDataset({
      records: [record('a', 'dev', { idealSpec: { ...vagueSpec() } })],
    })
    expect(evaluateGate(broken).failures).toEqual(['決定論チェックの error がある: a'])
  })
})

describe('createEvalBaseline', () => {
  it('builds a baseline only from LLM runs with holdout records', async () => {
    const result = await llmResult([{}, { grounding: 3 }])
    const baseline = createEvalBaseline(result)
    expect(EvalBaseline.safeParse(baseline).success).toBe(true)
    expect(baseline).toMatchObject({
      schemaVersion: '1',
      rubric: { id: 'default-v1', version: '1' },
      judge: { modelIds: ['judge-model'], promptVersion: 'judge-v1' },
      generator: { modelIds: ['gen-model'], promptVersions: ['pm-v1'] },
      holdout: { average: 0.975, count: 2 },
      dev: { average: 0.475, count: 2 },
    })
    expect(baseline?.dimensions.grounding).toBe(3.6667)
    expect(createEvalBaseline(await runDataset({ records: goldenRecords() }))).toBeUndefined()
    expect(createEvalBaseline(await llmResult([]))).toBeUndefined()
  })
})

describe('formatEvalReport', () => {
  it('renders an LLM run with failures and the diff from the baseline', async () => {
    const before = await llmResult([{}, {}])
    const result = await llmResult([{ grounding: 1 }, { boundary_clarity: 3 }], {
      vagueHoldout: 'gd-102',
    })
    const baseline = baselineOf(before, 0.98)
    const gate = evaluateGate(result, { baseline })
    expect(
      formatEvalReport(result, gate, {
        baseline,
        datasets: ['test/golden/dev.jsonl', 'test/golden/holdout.jsonl'],
        notes: ['生成と採点に同じモデルを使っている。'],
      }),
    ).toMatchSnapshot()
  })

  it('renders a deterministic-only run', async () => {
    const result = await runDataset({ records: goldenRecords() })
    expect(
      formatEvalReport(result, evaluateGate(result), {
        datasets: ['test/golden/dev.jsonl', 'test/golden/holdout.jsonl'],
        notes: ['ANTHROPIC_API_KEY が設定されていないため、決定論チェックだけを行った。'],
      }),
    ).toMatchSnapshot()
  })

  it('shows which dimension is weakest and which specs failed', async () => {
    const result = await llmResult([{ testability: 1 }, {}], { vagueHoldout: 'gd-102' })
    const report = formatEvalReport(result, evaluateGate(result))
    expect(report).toContain('| Testability（検証可能性） | 0.20 | 2.67 | 1 | 最も弱い |')
    expect(report).toContain('### gd-002（dev、0.000）')
    expect(report).toContain('- run は failed (model_unavailable) で止まり、草案もない')
    expect(report).toContain('- Testability（検証可能性） が 1 点（最低 2 点）')
    expect(report).toContain('AC_UNVERIFIABLE: AC-1')
    expect(report).toContain('回帰ゲート: skipped（baseline がない）')
    expect(report).toContain('- gd-101: EXPECTED_FACT_MISSING: fact "請求書の印刷" is not covered')
  })
})
