import { describe, expect, it } from 'vitest'
import { KurokoError } from '../../src'
import { defaultRubric, evaluateGate, type GeneratedSpec, runDataset } from '../../src/eval'
import { createFakeModel } from '../../src/testing'
import { feedbackText, triageResult } from '../fixtures'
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
