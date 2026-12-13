import { describe, expect, it } from 'vitest'
import { IncompleteTriage, IntakeModelOutput } from '../../../src/agents/intake/schema'
import {
  nextUnknownId,
  normalizeForQuote,
  pruneReferences,
  verifyFacts,
} from '../../../src/agents/intake/verify'

describe('normalizeForQuote', () => {
  it('applies NFKC and removes whitespace including line breaks', () => {
    expect(normalizeForQuote('ＣＳＶ　を\r\nｴｸｾﾙ で 開く')).toBe('CSVをエクセルで開く')
    expect(normalizeForQuote('  a \t b\rc\n')).toBe('abc')
  })
})

describe('verifyFacts', () => {
  const source = 'CSVをダウンロードしてExcelで開くと\r\n文字化けします。'

  it('keeps verbatim quotes with offsets and normalized matches without offsets', () => {
    const { kept, discarded } = verifyFacts(
      [
        { id: 'F1', statement: 's', evidence: [{ quote: 'Excelで開くと' }] },
        { id: 'F2', statement: 's', evidence: [{ quote: 'ＣＳＶ を ダウンロードして' }] },
        { id: 'F3', statement: 's', evidence: [{ quote: '開くと\n文字化けします' }] },
      ],
      source,
    )
    expect(discarded).toEqual([])
    expect(kept.map((fact) => fact.evidence)).toEqual([
      [{ quote: 'Excelで開くと', offset: 12 }],
      [{ quote: 'ＣＳＶ を ダウンロードして' }],
      [{ quote: '開くと\n文字化けします' }],
    ])
  })

  it('discards paraphrases, summaries and facts with any unmatched quote', () => {
    const { kept, discarded } = verifyFacts(
      [
        { id: 'F1', statement: 's', evidence: [{ quote: 'CSVが文字化けする' }] },
        {
          id: 'F2',
          statement: 's',
          evidence: [{ quote: '文字化けします' }, { quote: 'Shift_JIS' }],
        },
        { id: 'F3', statement: 's', evidence: [{ quote: ' \n ' }] },
        { id: 'F4', statement: 's', evidence: [{ quote: '文字化けします。' }] },
      ],
      source,
    )
    expect(discarded.map((fact) => fact.id)).toEqual(['F1', 'F2', 'F3'])
    expect(kept.map((fact) => fact.id)).toEqual(['F4'])
  })
})

describe('pruneReferences', () => {
  it('drops references to discarded facts and items left without evidence', () => {
    const output = IntakeModelOutput.parse({
      summary: 's',
      facts: [
        { id: 'F1', statement: 's', evidence: [{ quote: 'q' }] },
        { id: 'F2', statement: 's', evidence: [{ quote: 'q' }] },
      ],
      problems: [
        { id: 'P1', what: 'w', factIds: ['F1', 'F2'] },
        { id: 'P2', what: 'w', factIds: ['F2'] },
      ],
      expectedOutcomes: [{ id: 'E1', statement: 's', evidenceIds: ['F2'] }],
      requestedSolutions: [{ id: 'S1', statement: 's', evidenceIds: ['F1'] }],
      confidence: 0.5,
    })
    const pruned = pruneReferences(output, new Set(['F1']))
    expect(pruned.problems.map((p) => [p.id, p.factIds])).toEqual([['P1', ['F1']]])
    expect(pruned.expectedOutcomes).toEqual([])
    expect(pruned.requestedSolutions.map((r) => r.id)).toEqual(['S1'])
  })
})

describe('nextUnknownId', () => {
  it('returns the next U-number after the largest one', () => {
    expect(nextUnknownId([])).toBe('U1')
    expect(nextUnknownId([{ id: 'U1' }, { id: 'U3' }, { id: 'X9' }])).toBe('U4')
  })
})

describe('intake schemas', () => {
  it('lets the model write neither schemaVersion nor offsets', () => {
    expect(Object.keys(IntakeModelOutput.shape)).not.toContain('schemaVersion')
    const parsed = IntakeModelOutput.parse({
      summary: 's',
      facts: [{ id: 'F1', statement: 's', evidence: [{ quote: 'q', offset: 3 }] }],
      problems: [],
      expectedOutcomes: [],
      confidence: 0.5,
      schemaVersion: '1',
    })
    expect(parsed).not.toHaveProperty('schemaVersion')
    expect(parsed.facts[0]?.evidence[0]).toEqual({ quote: 'q' })
  })

  it('allows empty facts, problems and expected outcomes but re-applies the reference checks', () => {
    const empty = { summary: 's', facts: [], problems: [], expectedOutcomes: [], confidence: 0 }
    expect(IntakeModelOutput.safeParse(empty).success).toBe(true)
    expect(IncompleteTriage.safeParse({ ...empty, schemaVersion: '1' }).success).toBe(true)
    const dangling = IntakeModelOutput.safeParse({
      ...empty,
      problems: [{ id: 'P1', what: 'w', factIds: ['F1'] }],
    })
    expect(dangling.success).toBe(false)
    const duplicate = IncompleteTriage.safeParse({
      ...empty,
      schemaVersion: '1',
      unknowns: [
        { id: 'U1', question: 'q', whyItMatters: 'w', blocking: true },
        { id: 'U1', question: 'q', whyItMatters: 'w', blocking: true },
      ],
    })
    expect(duplicate.success).toBe(false)
  })

  it('has no solution or implementation fields', () => {
    expect(Object.keys(IntakeModelOutput.shape).sort()).toEqual(
      [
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
})
