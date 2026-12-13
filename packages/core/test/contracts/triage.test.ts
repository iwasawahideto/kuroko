import { describe, expect, it } from 'vitest'
import { Evidence, Fact, Problem, TriageResult, Unknown } from '../../src'
import { triageResult } from '../fixtures'
import { expectInvalid, expectValid } from '../helpers'

describe('Evidence / Fact / Problem / Unknown', () => {
  it('accepts valid items', () => {
    expectValid(Evidence, { quote: '文字化けします', offset: 10 })
    expectValid(Fact, triageResult().facts[0])
    const problem = expectValid(Problem, { id: 'P1', what: '文字化け', factIds: ['F1'] })
    expect(problem.frequency).toBe('unknown')
    expect(problem.impact).toBe('unknown')
    expectValid(Unknown, triageResult().unknowns[0])
  })

  it('rejects an empty quote', () => {
    expectInvalid(Evidence, { quote: '' }, ['quote'])
  })

  it('rejects a fact without evidence', () => {
    expectInvalid(Fact, { id: 'F1', statement: 's', evidence: [] }, ['evidence'])
  })

  it('rejects a problem without facts', () => {
    expectInvalid(Problem, { id: 'P1', what: 'w', factIds: [] }, ['factIds'])
  })

  it('rejects an unknown without blocking', () => {
    expectInvalid(Unknown, { id: 'U1', question: 'q', whyItMatters: 'w' }, ['blocking'])
  })
})

describe('TriageResult', () => {
  it('accepts a valid result', () => {
    expectValid(TriageResult, triageResult())
  })

  it('has no solution or implementation fields', () => {
    expect(Object.keys(TriageResult.shape).sort()).toEqual(
      [
        'schemaVersion',
        'summary',
        'facts',
        'problems',
        'expectedOutcomes',
        'requestedSolutions',
        'affectedSegments',
        'outOfScopeHints',
        'unknowns',
        'sentiment',
        'confidence',
      ].sort(),
    )
  })

  it('records customer-proposed solutions as requestedSolutions', () => {
    const parsed = expectValid(TriageResult, {
      ...triageResult(),
      requestedSolutions: [
        { id: 'S1', statement: 'Shift_JIS で出力してほしい', evidenceIds: ['F1'] },
      ],
    })
    expect(parsed.requestedSolutions).toHaveLength(1)
  })

  it('rejects an empty facts array', () => {
    expectInvalid(TriageResult, { ...triageResult(), facts: [] }, ['facts'])
  })

  it('rejects references to unknown facts', () => {
    const triage = triageResult()
    triage.problems[0]?.factIds.push('F9')
    expectInvalid(TriageResult, triage, ['problems', 0, 'factIds', 2])
    expectInvalid(
      TriageResult,
      { ...triageResult(), expectedOutcomes: [{ id: 'E1', statement: 's', evidenceIds: ['F9'] }] },
      ['expectedOutcomes', 0, 'evidenceIds', 0],
    )
    expectInvalid(
      TriageResult,
      {
        ...triageResult(),
        requestedSolutions: [{ id: 'S1', statement: 's', evidenceIds: ['F9'] }],
      },
      ['requestedSolutions', 0, 'evidenceIds', 0],
    )
  })

  it('rejects duplicate ids within each collection', () => {
    const triage = triageResult()
    const [fact] = triage.facts
    if (!fact) throw new Error('fixture')
    expectInvalid(TriageResult, { ...triage, facts: [...triage.facts, fact] }, ['facts', 2, 'id'])
    const [unknown] = triage.unknowns
    if (!unknown) throw new Error('fixture')
    expectInvalid(TriageResult, { ...triage, unknowns: [unknown, unknown] }, ['unknowns', 1, 'id'])
  })

  it('rejects out-of-range confidence and long summary', () => {
    expectInvalid(TriageResult, { ...triageResult(), confidence: 1.2 }, ['confidence'])
    expectInvalid(TriageResult, { ...triageResult(), summary: 'あ'.repeat(401) }, ['summary'])
  })
})
