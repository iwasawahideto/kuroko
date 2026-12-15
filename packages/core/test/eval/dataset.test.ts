import { describe, expect, it } from 'vitest'
import { KurokoError } from '../../src'
import { defaultRubric, evaluateGate, type GeneratedSpec, runDataset } from '../../src/eval'
import { createFakeModel } from '../../src/testing'
import { feedbackText, spec, triageResult } from '../fixtures'
import { createFakeLogger } from '../helpers'
import { draftOf, generated, record } from './fixtures'
import { judgeOutput } from './helpers'

describe('runDataset', () => {
  it('checks ideal specs deterministically when there is no judge model', async () => {
    const records = [record('a', 'dev', { idealSpec: { ...draftOf() } }), record('b', 'holdout')]
    const result = await runDataset({ records })
    expect(result.mode).toBe('deterministic')
    expect(result.judge).toBeUndefined()
    expect(result.records.map((r) => [r.id, r.status, r.passed])).toEqual([
      ['a', 'checked', true],
      ['b', 'skipped', undefined],
    ])
    expect(result.records[0]?.deterministic?.schemaValid).toBe(true)
    expect(result.records[1]?.notes).toEqual(['idealSpec がなく、Spec を生成していない'])
    expect(result.summary).toMatchObject({
      total: 2,
      passed: 1,
      failed: 0,
      skipped: 1,
      errored: 0,
    })
    expect(result.summary.overall.average).toBeUndefined()
    expect(
      result.summary.dimensions.every((d) => d.average === undefined && d.belowMin === 0),
    ).toBe(true)
  })

  it('checks generated specs deterministically and reports their errors', async () => {
    const vague = draftOf()
    const [ac] = vague.acceptanceCriteria
    if (!ac) throw new Error('fixture')
    const result = await runDataset({
      records: [record('a', 'dev'), record('b', 'holdout')],
      generate: async (r) =>
        r.id === 'a'
          ? generated()
          : generated({
              spec: { ...vague, acceptanceCriteria: [{ ...ac, then: '便利になる' }] },
              phase: 'draft',
            }),
      redactor: { redact: (text) => text },
      glossary: ['CSV', 'BOM', 'UTF'],
    })
    expect(result.records.map((r) => [r.id, r.status, r.passed])).toEqual([
      ['a', 'checked', true],
      ['b', 'checked', false],
    ])
    expect(result.records[1]?.issues.map((i) => i.code)).toEqual(['AC_UNVERIFIABLE'])
    expect(result.generator).toEqual({ modelIds: ['gen-model'], promptVersions: ['pm-v1'] })
  })

  it('matches quotes taken from the redacted text, redacting the feedback by default', async () => {
    const base = triageResult()
    const triage = {
      ...base,
      facts: [
        ...base.facts,
        { id: 'F3', statement: '連絡先がある', evidence: [{ quote: '連絡先は [EMAIL] です' }] },
      ],
    }
    const a = record('a', 'dev')
    const text = `${feedbackText}\n連絡先は taro@example.com です。`
    const options = {
      records: [{ ...a, feedback: { ...a.feedback, text } }],
      generate: async () => generated({ triage }),
    }
    const mismatches = (result: Awaited<ReturnType<typeof runDataset>>) =>
      result.records.flatMap((r) => r.issues).filter((i) => i.code === 'QUOTE_MISMATCH')
    expect(mismatches(await runDataset(options))).toEqual([])
    expect(mismatches(await runDataset({ ...options, redactor: false }))).toHaveLength(1)
  })

  it('generates, judges and summarizes each record with a judge model', async () => {
    const outcomes: Record<string, GeneratedSpec | Error> = {
      d1: generated(),
      d2: generated({ spec: draftOf(), phase: 'draft', note: '草案を採点した' }),
      d3: { kind: 'none', reason: 'run は needs_input で止まった' },
      h1: generated({ generator: { modelId: 'gen-model-2', promptVersion: 'pm-v1' } }),
      h2: generated(),
    }
    const model = createFakeModel([
      { object: judgeOutput(), modelId: 'judge-a' },
      { object: judgeOutput({ testability: 2, completeness: 3 }), modelId: 'judge-a' },
      { object: judgeOutput({ grounding: 3 }), modelId: 'judge-a' },
      { object: judgeOutput({ ambiguity_handling: 1 }), modelId: 'judge-a' },
    ])
    const logger = createFakeLogger()
    const result = await runDataset({
      records: [
        record('d1', 'dev'),
        record('d2', 'dev', { idealSpec: { title: '理想' } }),
        record('d3', 'dev'),
        record('h1', 'holdout'),
        record('h2', 'holdout'),
      ],
      model,
      generate: async (r) => {
        const outcome = outcomes[r.id]
        if (!outcome || outcome instanceof Error) throw outcome
        return outcome
      },
      logger,
      clock: { now: () => new Date() },
      abortSignal: new AbortController().signal,
      redactor: { redact: (text) => text },
    })
    expect(result.mode).toBe('llm')
    expect(result.judge).toEqual({ modelIds: ['judge-a'], promptVersion: 'judge-v1' })
    expect(result.generator.modelIds).toEqual(['gen-model', 'gen-model-2'])
    expect(result.records.map((r) => [r.id, r.status, r.passed, r.weightedScore])).toEqual([
      ['d1', 'scored', true, 1],
      ['d2', 'scored', true, 0.8625],
      ['d3', 'no_spec', false, 0],
      ['h1', 'scored', true, 0.95],
      ['h2', 'scored', false, 0.8875],
    ])
    expect(result.records[1]?.notes).toEqual(['草案を採点した'])
    expect(model.calls[1]?.prompt).toMatch(/<reference_spec_[0-9a-f]{12}>/)
    expect(model.calls[0]?.prompt).not.toContain('reference_spec')
    expect(result.summary.splits).toEqual({
      dev: { count: 3, scored: 2, passed: 2, average: 0.6208 },
      holdout: { count: 2, scored: 2, passed: 1, average: 0.9188 },
    })
    expect(result.summary.overall).toEqual({ count: 5, scored: 4, passed: 3, average: 0.74 })
    expect(result.records.flatMap((r) => r.issues).filter((i) => i.severity === 'error')).toEqual(
      [],
    )
    expect(evaluateGate(result)).toMatchObject({ passed: true, failures: [] })
    expect(result.summary.dimensions.find((d) => d.id === 'ambiguity_handling')).toEqual({
      id: 'ambiguity_handling',
      name: defaultRubric.dimensions[3]?.name,
      weight: 0.15,
      average: 3.25,
      belowMin: 1,
    })
    expect(logger.entries.filter((e) => e.msg === 'eval record finished')).toHaveLength(5)
  })

  it('checks related tickets against the record tickets with a judge model too', async () => {
    const citing = generated({
      spec: {
        ...spec(),
        relatedTickets: [{ ticketId: 'TKT-7', relation: 'related', reason: '同じ画面の報告' }],
      },
    })
    const model = createFakeModel([{ object: judgeOutput() }, { object: judgeOutput() }])
    const result = await runDataset({
      records: [
        record('t1', 'dev', { tickets: [{ id: 'TKT-7', title: '書き出しの不具合' }] }),
        record('t2', 'dev', { tickets: [{ id: 'TKT-8', title: '別の不具合' }] }),
      ],
      generate: async () => citing,
      model,
    })
    expect(
      result.records.map((r) => [r.id, r.issues?.some((issue) => issue.code === 'TICKET_UNKNOWN')]),
    ).toEqual([
      ['t1', false],
      ['t2', true],
    ])
    expect(model.calls[0]?.prompt).not.toContain('書き出しの不具合')
  })

  it('records generation and judge failures as errors without stopping', async () => {
    const result = await runDataset({
      records: [record('a', 'dev'), record('b', 'holdout'), record('c', 'holdout')],
      model: createFakeModel([
        { error: new KurokoError('invalid_model_output', 'broken') },
        { error: new KurokoError('invalid_model_output', 'broken') },
        { object: judgeOutput() },
      ]),
      generate: async (r) => {
        if (r.id === 'a') throw new KurokoError('model_unavailable', 'rate limited')
        if (r.id === 'c') throw 'boom'
        return generated()
      },
    })
    expect(result.records.map((r) => [r.id, r.status, r.notes])).toEqual([
      ['a', 'error', ['生成に失敗: KurokoError: rate limited']],
      ['b', 'error', ['採点に失敗: KurokoError: judge failed: broken']],
      ['c', 'error', ['生成に失敗: boom']],
    ])
    expect(result.summary.errored).toBe(3)
    expect(result.judge?.modelIds).toEqual([])
  })

  it('runs each record k times with a judge model and summarizes pass@k and pass^k', async () => {
    const pass = { object: judgeOutput(), modelId: 'judge-a' }
    const fail = { object: judgeOutput({ grounding: 1 }), modelId: 'judge-a' }
    const model = createFakeModel([
      pass,
      pass,
      pass,
      pass,
      fail,
      pass,
      fail,
      fail,
      fail,
      pass,
      pass,
    ])
    const logger = createFakeLogger()
    const calls: string[] = []
    const result = await runDataset({
      records: [
        record('h1', 'holdout'),
        record('h2', 'holdout'),
        record('h3', 'holdout'),
        record('d1', 'dev'),
      ],
      model,
      generate: async (r) => {
        calls.push(r.id)
        return r.id === 'd1' && calls.filter((id) => id === 'd1').length === 2
          ? { kind: 'none', reason: '草案もない' }
          : generated()
      },
      repeats: 3,
      logger,
    })
    expect(calls).toEqual(['h1', 'h1', 'h1', 'h2', 'h2', 'h2', 'h3', 'h3', 'h3', 'd1', 'd1', 'd1'])
    expect(model.calls).toHaveLength(11)
    expect(
      result.records.map((r) => [r.id, r.status, r.passed, r.passAll, r.passRate, r.weightedScore]),
    ).toEqual([
      ['h1', 'scored', true, true, 1, 1],
      ['h2', 'scored', false, false, 0.6667, 0.95],
      ['h3', 'scored', false, false, 0, 0.85],
      ['d1', 'scored', false, false, 0.6667, 0.6667],
    ])
    expect(result.records[1]?.scoreStats).toEqual({ min: 0.85, max: 1, stdev: 0.0707 })
    expect(
      result.records[1]?.runs?.map((run) => [run.status, run.passed, run.weightedScore]),
    ).toEqual([
      ['scored', true, 1],
      ['scored', false, 0.85],
      ['scored', true, 1],
    ])
    expect(result.records[1]?.runs?.[0]?.reasons).toEqual([])
    expect(result.records[1]?.runs?.[1]?.reasons).toEqual([
      `${defaultRubric.dimensions[0]?.name} が 1 点（最低 2 点）: grounding の根拠`,
    ])
    expect(result.records[3]?.runs?.[1]).toMatchObject({
      status: 'no_spec',
      passed: false,
      weightedScore: 0,
      reasons: ['草案もない'],
    })
    expect(result.records[3]?.notes).toEqual(['2 回目: 草案もない'])
    expect(result.summary.repeats).toBe(3)
    expect(result.summary.splits.holdout).toEqual({
      count: 3,
      scored: 3,
      passed: 1,
      average: 0.9333,
      passAtK: 0.6667,
      passHatK: 0.3333,
    })
    expect(result.summary.splits.dev).toMatchObject({ passAtK: 1, passHatK: 0 })
    expect(result.summary.overall).toMatchObject({ passed: 1, passAtK: 0.75, passHatK: 0.25 })
    expect(result.summary.dimensions[0]).toMatchObject({ id: 'grounding', belowMin: 4 })
    expect(result.judge?.modelIds).toEqual(['judge-a'])
    expect(result.notes).toEqual([
      'repeats 3: 各レコードを生成から 3 回ずつ独立に実行した。生成と採点の回数が 3 倍になるため、コストと所要時間も約 3 倍になる。',
    ])
    const runs = logger.entries.filter((e) => e.msg === 'eval run finished')
    expect(runs).toHaveLength(12)
    expect(runs[4]?.fields).toMatchObject({ recordId: 'h2', run: 2, repeats: 3, status: 'scored' })
    expect(
      logger.entries.find((e) => e.msg === 'eval record finished' && e.fields?.recordId === 'h2')
        ?.fields,
    ).toMatchObject({ runs: 3, repeats: 3, passRate: 0.6667 })
  })

  it('stops repeating a record at the first error and leaves it out of pass^k', async () => {
    let call = 0
    const result = await runDataset({
      records: [record('h1', 'holdout'), record('h2', 'holdout')],
      model: createFakeModel([
        { object: judgeOutput() },
        { object: judgeOutput() },
        { object: judgeOutput() },
        { object: judgeOutput() },
      ]),
      generate: async () => {
        call += 1
        if (call === 2) throw new KurokoError('model_unavailable', 'rate limited')
        return generated()
      },
      repeats: 3,
    })
    expect(call).toBe(5)
    expect(result.records[0]).toMatchObject({
      status: 'error',
      notes: ['2 回目: 生成に失敗: KurokoError: rate limited'],
    })
    expect(result.records[0]?.runs?.map((run) => run.status)).toEqual(['scored', 'error'])
    expect(result.records[0]?.runs?.[1]?.reasons).toEqual(['生成に失敗: KurokoError: rate limited'])
    expect(result.records[0]?.passRate).toBeUndefined()
    expect(result.records[0]?.weightedScore).toBeUndefined()
    expect(result.summary).toMatchObject({ errored: 1 })
    expect(result.summary.splits.holdout).toMatchObject({ passAtK: 1, passHatK: 1, average: 1 })
    expect(evaluateGate(result).failures).toContain('1 件で生成または採点に失敗した')
  })

  it('leaves the runs of an errored record out of the dimension averages', async () => {
    let call = 0
    const result = await runDataset({
      records: [record('h1', 'holdout'), record('h2', 'holdout')],
      model: createFakeModel([
        { object: judgeOutput({ grounding: 0 }) },
        { object: judgeOutput() },
        { object: judgeOutput() },
        { object: judgeOutput() },
      ]),
      generate: async () => {
        call += 1
        if (call === 2) throw new Error('down')
        return generated()
      },
      repeats: 3,
    })
    expect(result.records[0]?.status).toBe('error')
    expect(result.records[0]?.runs?.[0]?.score?.dimensions[0]).toMatchObject({ score: 0 })
    expect(result.summary.dimensions[0]).toMatchObject({
      id: 'grounding',
      average: 4,
      belowMin: 0,
    })
  })

  it('honors the abort signal between the runs of a record', async () => {
    const controller = new AbortController()
    let calls = 0
    const logger = createFakeLogger()
    await expect(
      runDataset({
        records: [record('h1', 'holdout')],
        model: createFakeModel([{ object: judgeOutput() }, { object: judgeOutput() }]),
        generate: async () => {
          calls += 1
          return generated()
        },
        repeats: 3,
        abortSignal: controller.signal,
        logger: {
          ...logger,
          info: (msg, fields) => {
            logger.info(msg, fields)
            if (msg === 'eval run finished') controller.abort(new Error('stop'))
          },
        },
      }),
    ).rejects.toThrow('stop')
    expect(calls).toBe(1)
    expect(logger.entries.filter((e) => e.msg === 'eval run finished')).toHaveLength(1)
  })

  it('runs each record once in deterministic mode even when repeats is given', async () => {
    let calls = 0
    const records = [record('a', 'dev'), record('b', 'holdout')]
    const result = await runDataset({
      records,
      generate: async () => {
        calls += 1
        return generated()
      },
      repeats: 3,
    })
    expect(calls).toBe(2)
    expect(result.notes).toEqual([
      '決定論チェックのみのため、repeats 3 を指定しても各レコードを 1 回だけ実行した（同じ入力なら結果が変わらない）。',
    ])
    expect(result.summary.repeats).toBeUndefined()
    expect(result.records.every((r) => r.runs === undefined && r.passRate === undefined)).toBe(true)
    const { notes: _notes, ...rest } = result
    expect(rest).toEqual(await runDataset({ records, generate: async () => generated() }))
  })

  it('keeps the result identical to the single-run result when repeats is 1', async () => {
    const run = (repeats?: number) =>
      runDataset({
        records: [record('a', 'dev'), record('b', 'holdout')],
        model: createFakeModel([
          { object: judgeOutput() },
          { object: judgeOutput({ grounding: 1 }) },
        ]),
        generate: async () => generated(),
        ...(repeats !== undefined && { repeats }),
      })
    const result = await run(1)
    expect(JSON.stringify(result)).toBe(JSON.stringify(await run()))
    expect(Object.keys(result)).toEqual([
      'mode',
      'rubric',
      'judge',
      'generator',
      'records',
      'summary',
    ])
    expect(Object.keys(result.summary)).not.toContain('repeats')
    expect(Object.keys(result.summary.overall)).toEqual(['count', 'scored', 'passed', 'average'])
    for (const r of result.records) {
      expect(Object.keys(r)).toEqual([
        'id',
        'split',
        'tags',
        'issues',
        'notes',
        'generator',
        'status',
        'passed',
        'weightedScore',
        'score',
        'deterministic',
      ])
    }
  })

  it('rejects repeats that are not positive integers', async () => {
    for (const repeats of [0, -1, 1.5, Number.NaN]) {
      await expect(runDataset({ records: [], repeats })).rejects.toMatchObject({
        code: 'invalid_input',
      })
    }
  })

  it('rejects an invalid rubric and honors the abort signal', async () => {
    await expect(
      runDataset({ records: [], rubric: { ...defaultRubric, passThreshold: 2 } }),
    ).rejects.toMatchObject({ code: 'invalid_rubric' })
    const controller = new AbortController()
    controller.abort(new Error('stop'))
    await expect(
      runDataset({ records: [record('a', 'dev')], abortSignal: controller.signal }),
    ).rejects.toThrow('stop')
  })
})
