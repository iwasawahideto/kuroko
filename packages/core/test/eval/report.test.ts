import { describe, expect, it } from 'vitest'
import type { Spec } from '../../src'
import {
  checkCaseRegression,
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
      reason: 'ルーブリックが baseline と違う（default-v1@0 → default-v1@2）',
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

const casesOf = (result: DatasetResult): EvalBaseline => {
  const baseline = createEvalBaseline(result)
  if (!baseline?.cases) throw new Error('no baseline cases')
  return baseline
}

const renameCase = (baseline: EvalBaseline, from: string, to: string): EvalBaseline => ({
  ...baseline,
  cases: baseline.cases?.map((c) => (c.id === from ? { ...c, id: to } : c)),
})

describe('checkCaseRegression', () => {
  it('compares holdout cases by ID and fails only on pass → fail by default', async () => {
    const before = await llmResult([{ grounding: 1 }, {}])
    const after = await llmResult([{}, { grounding: 1 }])
    expect(after.summary.splits.holdout.average).toBe(before.summary.splits.holdout.average)
    expect(checkCaseRegression(after, casesOf(before))).toEqual({
      status: 'fail',
      mode: 'fail',
      cases: [
        {
          id: 'gd-101',
          change: 'improved',
          baseline: { status: 'scored', passed: false, weightedScore: 0.85 },
          current: { status: 'scored', passed: true, weightedScore: 1 },
          delta: 0.15,
        },
        {
          id: 'gd-102',
          change: 'regressed',
          baseline: { status: 'scored', passed: true, weightedScore: 1 },
          current: { status: 'scored', passed: false, weightedScore: 0.85 },
          delta: -0.15,
        },
      ],
    })
    expect(checkCaseRegression(before, casesOf(before))).toMatchObject({ status: 'pass' })
  })

  it('fails on a drop of 0.10 or more only in strict mode', async () => {
    const before = await llmResult([{}, {}])
    const after = await llmResult([{ grounding: 2, testability: 2 }, {}])
    const baseline = casesOf(before)
    expect(checkCaseRegression(after, baseline)).toMatchObject({
      status: 'pass',
      cases: [{ id: 'gd-101', change: 'declined', delta: -0.2 }, { change: 'unchanged' }],
    })
    expect(checkCaseRegression(after, baseline, 'strict')).toMatchObject({
      status: 'fail',
      mode: 'strict',
    })
    const slight = await llmResult([{ actionability: 3 }, {}])
    expect(checkCaseRegression(slight, baseline, 'strict')).toMatchObject({
      status: 'pass',
      cases: [{ change: 'unchanged', delta: -0.0125 }, { change: 'unchanged' }],
    })
  })

  it('counts a drop of exactly 0.10 as declined', async () => {
    const after = await llmResult([{ grounding: 2, testability: 2 }])
    expect(after.records.find((r) => r.id === 'gd-101')?.weightedScore).toBe(0.8)
    const base = casesOf(after)
    const baseline = {
      ...base,
      cases: base.cases?.map((c) => ({ ...c, weightedScore: 0.9 })),
    }
    expect(checkCaseRegression(after, baseline)).toMatchObject({
      cases: [{ id: 'gd-101', change: 'declined', delta: -0.1 }],
    })
    const slightly = {
      ...after,
      records: after.records.map((r) => (r.id === 'gd-101' ? { ...r, weightedScore: 0.8001 } : r)),
    }
    expect(checkCaseRegression(slightly, baseline)).toMatchObject({
      cases: [{ id: 'gd-101', change: 'unchanged', delta: -0.0999 }],
    })
  })

  it('treats an errored record as failed against a passing baseline case', async () => {
    const before = await llmResult([{}])
    const errored = await runDataset({
      records: [record('gd-101', 'holdout')],
      model: createFakeModel([]),
      generate: async () => {
        throw new Error('down')
      },
    })
    expect(
      checkCaseRegression(
        { ...errored, judge: { modelIds: [], promptVersion: 'judge-v1' } },
        casesOf(before),
      ),
    ).toMatchObject({
      status: 'fail',
      cases: [{ id: 'gd-101', change: 'regressed', current: { status: 'error', passed: false } }],
    })
  })

  it('reports removed and added IDs, failing on removals only in strict mode', async () => {
    const three = await llmResult([{}, {}, {}])
    const two = await llmResult([{}, {}])
    const removed = checkCaseRegression(two, casesOf(three))
    expect(removed).toMatchObject({
      status: 'skipped',
      reason: 'holdout の件数が baseline と違う（3 → 2）。strict なら ID が一致するケースを比べる',
      cases: [{ id: 'gd-101' }, { id: 'gd-102' }, { id: 'gd-103', change: 'removed' }],
    })
    expect(evaluateGate(two, { baseline: casesOf(three) }).passed).toBe(true)
    expect(evaluateGate(two, { baseline: casesOf(three), caseRegression: 'strict' })).toMatchObject(
      {
        passed: false,
        failures: ['gd-103 が baseline にあって今回の holdout にない（削除か改名）'],
        regression: { status: 'skipped' },
        caseRegression: { status: 'fail', mode: 'strict' },
      },
    )

    const added = checkCaseRegression(three, casesOf(two), 'strict')
    expect(added).toMatchObject({
      status: 'pass',
      cases: [{ id: 'gd-101' }, { id: 'gd-102' }, { id: 'gd-103', change: 'added' }],
    })
    expect(checkCaseRegression(three, casesOf(two))).toMatchObject({ status: 'skipped' })

    const replaced = renameCase(casesOf(two), 'gd-102', 'gd-109')
    expect(checkCaseRegression(two, replaced)).toMatchObject({
      status: 'pass',
      cases: [
        { id: 'gd-101' },
        { id: 'gd-109', change: 'removed' },
        { id: 'gd-102', change: 'added' },
      ],
    })
    expect(checkCaseRegression(two, replaced, 'strict')).toMatchObject({ status: 'fail' })
  })

  it('skips with a reason for old baselines, other rubrics or prompts, missing inputs and off', async () => {
    const result = await llmResult([{}, {}])
    const { cases: _cases, ...old } = casesOf(result)
    expect(EvalBaseline.parse(old)).toEqual(old)
    expect(checkCaseRegression(result, old)).toEqual({
      status: 'skipped',
      reason: 'baseline に cases がない（古い baseline。createEvalBaseline で作り直す）',
    })
    expect(evaluateGate(result, { baseline: old })).toMatchObject({
      passed: true,
      regression: { status: 'pass' },
      caseRegression: { status: 'skipped' },
    })
    const baseline = casesOf(result)
    expect(
      checkCaseRegression(
        result,
        { ...baseline, rubric: { id: 'default-v1', version: '0' } },
        'strict',
      ),
    ).toEqual({
      status: 'skipped',
      reason: 'ルーブリックが baseline と違う（default-v1@0 → default-v1@2）',
    })
    expect(
      checkCaseRegression(result, {
        ...baseline,
        judge: { ...baseline.judge, promptVersion: 'judge-v0' },
      }),
    ).toEqual({
      status: 'skipped',
      reason: '採点プロンプトの版が baseline と違う（judge-v0 → judge-v1）',
    })
    expect(checkCaseRegression(result, undefined)).toEqual({
      status: 'skipped',
      reason: 'baseline がない',
    })
    expect(
      checkCaseRegression(await runDataset({ records: goldenRecords() }), baseline),
    ).toMatchObject({ status: 'skipped', reason: 'LLM 採点をしていないため比較しない' })
    expect(checkCaseRegression(await llmResult([]), baseline)).toEqual({
      status: 'skipped',
      reason: 'holdout のレコードがない',
    })
    expect(checkCaseRegression(result, baseline, 'off')).toEqual({
      status: 'skipped',
      reason: 'ケース単位の比較を off にしている',
    })
  })
})

describe('evaluateGate', () => {
  it('fails when one holdout case falls from pass to fail even if the average is unchanged', async () => {
    const before = await llmResult([{ grounding: 1 }, {}])
    const after = await llmResult([{}, { grounding: 1 }])
    const baseline = casesOf(before)
    expect(evaluateGate(after, { baseline })).toMatchObject({
      passed: false,
      failures: ['gd-102 が前回の pass から fail に転落した（1.000 → 0.850）'],
      regression: { status: 'pass', delta: 0 },
      caseRegression: { status: 'fail' },
    })
    expect(evaluateGate(after, { baseline, caseRegression: 'off' })).toMatchObject({
      passed: true,
      caseRegression: { status: 'skipped' },
    })
  })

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
  it('records every holdout case so that the same result passes the case comparison', async () => {
    const holdout = goldenRecords()
      .filter((r) => r.split === 'holdout')
      .map((r) => record(r.id, 'holdout'))
    expect(holdout).toHaveLength(7)
    const result = await runDataset({
      records: holdout,
      model: createFakeModel(
        holdout.map(() => ({ object: judgeOutput() })),
        { modelId: 'judge-model' },
      ),
      generate: async () => generated(),
    })
    const baseline = EvalBaseline.parse(JSON.parse(JSON.stringify(createEvalBaseline(result))))
    expect(baseline.cases).toEqual(
      holdout.map((r) => ({
        id: r.id,
        split: 'holdout',
        status: 'scored',
        passed: true,
        weightedScore: 1,
      })),
    )
    expect(evaluateGate(result, { baseline })).toMatchObject({
      passed: true,
      caseRegression: { status: 'pass' },
    })
  })

  it('records no_spec cases as failed and rejects malformed cases', async () => {
    const result = await llmResult([{}])
    const noSpec = await runDataset({
      records: [record('gd-101', 'holdout'), record('gd-102', 'holdout')],
      model: createFakeModel([{ object: judgeOutput() }]),
      generate: async (r) => (r.id === 'gd-102' ? { kind: 'none', reason: 'なし' } : generated()),
    })
    expect(createEvalBaseline(noSpec)?.cases).toEqual([
      { id: 'gd-101', split: 'holdout', status: 'scored', passed: true, weightedScore: 1 },
      { id: 'gd-102', split: 'holdout', status: 'no_spec', passed: false, weightedScore: 0 },
    ])
    const baseline = casesOf(result)
    const [first] = baseline.cases ?? []
    if (!first) throw new Error('fixture')
    for (const broken of [
      { ...first, split: 'dev' },
      { ...first, weightedScore: 1.5 },
      { ...first, passed: undefined },
      { ...first, id: '' },
      { ...first, status: 'checked' },
      { ...first, status: 'skipped' },
    ]) {
      expect(EvalBaseline.safeParse({ ...baseline, cases: [broken] }).success).toBe(false)
    }
    const duplicated = EvalBaseline.safeParse({ ...baseline, cases: [first, first] })
    expect(duplicated.success).toBe(false)
    expect(duplicated.error?.issues).toMatchObject([
      { message: 'Duplicate id "gd-101"', path: ['cases', 1, 'id'] },
    ])
  })

  it('builds a baseline only from LLM runs with holdout records', async () => {
    const result = await llmResult([{}, { grounding: 3 }])
    const baseline = createEvalBaseline(result)
    expect(EvalBaseline.safeParse(baseline).success).toBe(true)
    expect(baseline).toMatchObject({
      schemaVersion: '1',
      rubric: { id: 'default-v1', version: '2' },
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

  it('renders the per-case table with the reasons of regressed cases', async () => {
    const before = await llmResult([{}, { grounding: 1 }, {}, {}, {}])
    const result = await llmResult([{ grounding: 1 }, {}, { grounding: 2, testability: 2 }, {}, {}])
    const baseline = renameCase(casesOf(before), 'gd-105', 'gd-100')
    const gate = evaluateGate(result, { baseline, caseRegression: 'strict' })
    expect(gate.failures).toEqual([
      'gd-101 が前回の pass から fail に転落した（1.000 → 0.850）',
      'gd-103 のスコアが前回の 1.000 から 0.800 に下がった（-20.0 pt。strict では 10 pt 以上の低下で fail）',
      'gd-100 が baseline にあって今回の holdout にない（削除か改名）',
    ])
    expect(formatEvalReport(result, gate, { baseline })).toMatchSnapshot()
  })

  it('marks the table and the reasons as reference when the case gate is skipped', async () => {
    const before = casesOf(await llmResult([{}, {}, {}]))
    const result = await llmResult([{ grounding: 1 }, {}])
    const gate = evaluateGate(result, { baseline: before })
    expect(gate).toMatchObject({
      passed: true,
      caseRegression: { status: 'skipped' },
    })
    expect(gate.caseRegression.cases?.map((c) => c.change)).toEqual([
      'regressed',
      'unchanged',
      'removed',
    ])
    const report = formatEvalReport(result, gate, { baseline: before })
    expect(report).toContain('## 判定: PASS')
    expect(report).toContain('参考: 次の表はゲートの判定には使っていない。')
    expect(report).toContain('### gd-101 が転落した理由（参考）（1.000 → 0.850）')
    const strict = formatEvalReport(
      result,
      evaluateGate(result, { baseline: before, caseRegression: 'strict' }),
      { baseline: before },
    )
    expect(strict).not.toContain('参考')
    expect(strict).toContain('### gd-101 が転落した理由（1.000 → 0.850）')
  })

  it('explains why cases are not compared and warns about removed IDs', async () => {
    const result = await llmResult([{}, {}])
    const { cases: _cases, ...old } = casesOf(result)
    expect(
      formatEvalReport(result, evaluateGate(result, { baseline: old }), { baseline: old }),
    ).toContain(
      'ケース単位の回帰ゲート: skipped（baseline に cases がない（古い baseline。createEvalBaseline で作り直す））',
    )
    const three = casesOf(await llmResult([{}, {}, {}]))
    const report = formatEvalReport(result, evaluateGate(result, { baseline: three }), {
      baseline: three,
    })
    expect(report).toContain(
      'ケース単位の回帰ゲート: skipped（holdout の件数が baseline と違う（3 → 2）。strict なら ID が一致するケースを比べる）',
    )
    expect(report).toContain('| gd-103 | 1.000（pass） | — | — | 削除（baseline のみ） |')
    expect(report).toContain(
      '警告: baseline にあって今回の holdout にない ID（削除か改名）: gd-103。',
    )
    const replaced = renameCase(casesOf(result), 'gd-102', 'gd-109')
    const failMode = formatEvalReport(result, evaluateGate(result, { baseline: replaced }), {
      baseline: replaced,
    })
    expect(failMode).toContain(
      'ケース単位の回帰ゲート: pass（モード fail。pass から fail への転落で fail）',
    )
    expect(failMode).toContain('| gd-102 | — | 1.000（pass） | — | 追加（今回のみ） |')
    expect(failMode).toContain(
      '警告: baseline にあって今回の holdout にない ID（削除か改名）: gd-109。',
    )
    const strictGate = evaluateGate(result, { baseline: replaced, caseRegression: 'strict' })
    expect(formatEvalReport(result, strictGate, { baseline: replaced })).not.toContain(
      '警告: baseline',
    )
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

  it('keeps the table columns when a reason contains backslashes or a pipe', async () => {
    const reasons: Record<string, string> = {
      'gd-001': 'C:\\temp\\| で止まった',
      'gd-002': 'a \\\\| b',
      'gd-003': '末尾が \\',
    }
    const result = await runDataset({
      records: Object.keys(reasons).map((id) => record(id, 'dev')),
      generate: async (r) => ({ kind: 'none', reason: reasons[r.id] ?? '' }),
    })
    const lines = formatEvalReport(result, evaluateGate(result)).split('\n')
    const cellsOf = (row: string) =>
      row
        .slice(1, -1)
        .split(/(?<=(?<!\\)(?:\\\\)*)\|/)
        .map((c) => c.trim().replace(/\\([\\|])/g, '$1'))
    for (const [id, reason] of Object.entries(reasons)) {
      const row = lines.find((line) => line.startsWith(`| ${id} |`))
      expect(row && cellsOf(row)).toEqual([id, 'dev', 'スキップ', '—', '—', reason])
    }
  })
})

const runsOf = (pattern: string) =>
  [...pattern].map((c) => ({ object: c === 'p' ? judgeOutput() : judgeOutput({ grounding: 1 }) }))

const repeatedResult = (holdout: readonly string[], dev: readonly string[] = []) =>
  runDataset({
    records: [
      ...dev.map((_, i) => record(`gd-00${i + 1}`, 'dev')),
      ...holdout.map((_, i) => record(`gd-10${i + 1}`, 'holdout')),
    ],
    model: createFakeModel([...dev, ...holdout].flatMap(runsOf), { modelId: 'judge-model' }),
    generate: async () => generated(),
    repeats: holdout[0]?.length ?? 3,
  })

describe('repeats', () => {
  it('fails on an unstable holdout case by default and only reports it with flaky: report', async () => {
    const result = await repeatedResult(['ppp', 'ppp', 'pfp', 'ppp', 'ppp'], ['fpp'])
    expect(result.summary.splits.holdout).toMatchObject({ passHatK: 0.8, passAtK: 1 })
    const gate = evaluateGate(result)
    expect(gate).toMatchObject({
      passed: false,
      failures: ['holdout に不安定なケースがある（3 回のうち一部だけ pass）: gd-103（2/3）'],
      flaky: {
        status: 'fail',
        mode: 'fail',
        cases: [
          { id: 'gd-001', split: 'dev', passes: 2, repeats: 3 },
          { id: 'gd-103', split: 'holdout', passes: 2, repeats: 3 },
        ],
      },
    })
    expect(evaluateGate(result, { flaky: 'report' })).toMatchObject({
      passed: true,
      failures: [],
      flaky: { status: 'pass', mode: 'report' },
    })
    const devOnly = await repeatedResult(['ppp', 'ppp'], ['fpp'])
    expect(evaluateGate(devOnly)).toMatchObject({ passed: true, flaky: { status: 'pass' } })
  })

  it('still fails on the holdout pass^k with flaky: report', async () => {
    const result = await repeatedResult(['ppp', 'pfp', 'ppp', 'pfp', 'ppp', 'ppp'])
    expect(result.summary.splits.holdout).toMatchObject({ passHatK: 0.6667, average: 0.9833 })
    expect(evaluateGate(result, { flaky: 'report' })).toMatchObject({
      passed: false,
      failures: [
        'holdout の pass^3 0.667 が合格基準 0.80 を下回った（3 回すべて pass したケースの割合）',
      ],
      flaky: {
        status: 'pass',
        mode: 'report',
        cases: [{ id: 'gd-102' }, { id: 'gd-104' }],
      },
    })
  })

  it('applies passThreshold to the holdout pass^k and does not count 0/k cases as unstable', async () => {
    const result = await repeatedResult(['ppp', 'fff', 'fff'])
    expect(result.summary.splits.holdout).toMatchObject({
      average: 0.9,
      passHatK: 0.3333,
      passAtK: 0.3333,
    })
    expect(evaluateGate(result)).toMatchObject({
      passed: false,
      failures: [
        'holdout の pass^3 0.333 が合格基準 0.80 を下回った（3 回すべて pass したケースの割合）',
      ],
      flaky: { status: 'pass', cases: [] },
    })
  })

  it('records repeats and passRate in the baseline and skips comparisons when repeats differ', async () => {
    const single = await llmResult([{}, {}, {}])
    const singleBaseline = casesOf(single)
    expect('repeats' in singleBaseline).toBe(false)
    expect(singleBaseline.cases?.every((c) => !('passRate' in c))).toBe(true)
    expect(evaluateGate(single, { baseline: singleBaseline }).flaky).toBeUndefined()

    const repeated = await repeatedResult(['ppp', 'pfp', 'ppp'], ['ppp', 'ppp'])
    const baseline = EvalBaseline.parse(JSON.parse(JSON.stringify(createEvalBaseline(repeated))))
    expect(baseline.repeats).toBe(3)
    expect(baseline.cases?.map((c) => [c.id, c.passed, c.weightedScore, c.passRate])).toEqual([
      ['gd-101', true, 1, 1],
      ['gd-102', false, 0.95, 0.6667],
      ['gd-103', true, 1, 1],
    ])
    expect(checkRegression(repeated, baseline)).toMatchObject({ status: 'pass', delta: 0 })
    expect(checkCaseRegression(repeated, baseline)).toMatchObject({ status: 'pass' })

    const reason = 'repeats が baseline と違う（1 → 3。実行回数が違う平均と合否は比べられない）'
    expect(checkRegression(repeated, singleBaseline)).toEqual({ status: 'skipped', reason })
    expect(checkCaseRegression(repeated, singleBaseline, 'strict')).toEqual({
      status: 'skipped',
      reason,
    })
    expect(checkRegression(single, baseline)).toEqual({
      status: 'skipped',
      reason: 'repeats が baseline と違う（3 → 1。実行回数が違う平均と合否は比べられない）',
    })
    const report = formatEvalReport(
      repeated,
      evaluateGate(repeated, { baseline: singleBaseline }),
      {
        baseline: singleBaseline,
      },
    )
    expect(report).toContain(`回帰ゲート: skipped（${reason}）`)
    expect(report).toContain(`ケース単位の回帰ゲート: skipped（${reason}）`)

    for (const broken of [
      { ...baseline, repeats: 0 },
      { ...baseline, repeats: 1.5 },
      { ...baseline, cases: baseline.cases?.map((c) => ({ ...c, passRate: 1.5 })) },
    ]) {
      expect(EvalBaseline.safeParse(broken).success).toBe(false)
    }
  })

  it('notes that a deterministic-only run ignores repeats', async () => {
    const result = await runDataset({ records: goldenRecords(), repeats: 3 })
    const report = formatEvalReport(result, evaluateGate(result), {
      notes: ['--deterministic-only のため、決定論チェックだけを行った。'],
    })
    expect(report).toContain(
      '> --deterministic-only のため、決定論チェックだけを行った。\n>\n> 決定論チェックのみのため、repeats 3 を指定しても各レコードを 1 回だけ実行した（同じ入力なら結果が変わらない）。',
    )
    expect(report).not.toContain('| repeats |')
    expect(report).not.toContain('不安定なケース')
    expect(report).toContain('| ID | 分割 | 状態 | スコア | 判定 | 備考 |')
  })

  it('renders a k = 3 run with an unstable case, per-run reasons and the per-case diff', async () => {
    const before = await repeatedResult(['ppp', 'ppp', 'fff'], ['ppp'])
    const result = await repeatedResult(['ppp', 'pfp', 'fff'], ['fpp'])
    const baseline = casesOf(before)
    const gate = evaluateGate(result, { baseline })
    expect(gate.failures).toEqual([
      'holdout の pass^3 0.333 が合格基準 0.80 を下回った（3 回すべて pass したケースの割合）',
      'holdout に不安定なケースがある（3 回のうち一部だけ pass）: gd-102（2/3）',
      'gd-102 が前回の pass から fail に転落した（1.000 → 0.950）',
    ])
    expect(
      formatEvalReport(result, gate, {
        baseline,
        datasets: ['test/golden/dev.jsonl', 'test/golden/holdout.jsonl'],
      }),
    ).toMatchSnapshot()
  })
})
