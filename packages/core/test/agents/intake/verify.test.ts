import { describe, expect, it } from 'vitest'
import { IncompleteTriage, IntakeModelOutput } from '../../../src/agents/intake/schema'
import {
  nextUnknownId,
  normalizeForQuote,
  pruneReferences,
  verifyFacts,
} from '../../../src/agents/intake/verify'

describe('normalizeForQuote', () => {
  it('applies NFKC, removes whitespace and keeps one space between ASCII words', () => {
    expect(normalizeForQuote('ＣＳＶ　を\r\nｴｸｾﾙ で 開く')).toBe('CSVをエクセルで開く')
    expect(normalizeForQuote('ｶﾞｲﾄﾞ')).toBe('ガイド')
    expect(normalizeForQuote('  not \t\n able ')).toBe('not able')
    expect(normalizeForQuote('Excel で開く')).toBe('Excelで開く')
  })
})

describe('verifyFacts', () => {
  const source = 'CSVをダウンロードしてExcelで開くと\r\n文字化けします。'
  const fact = (id: string, ...quotes: string[]) => ({
    id,
    statement: 's',
    evidence: quotes.map((quote) => ({ quote })),
  })

  it('replaces every matched quote with the original span and its offset', () => {
    const { kept, discarded } = verifyFacts(
      [
        fact('F1', 'Excelで開くと'),
        fact('F2', 'ＣＳＶ を ダウンロードして'),
        fact('F3', '開くと\n文字化けします'),
        fact('F4', 'Excel で開くと'),
      ],
      source,
    )
    expect(discarded).toEqual([])
    expect(kept.map((f) => f.evidence)).toEqual([
      [{ quote: 'Excelで開くと', offset: 12 }],
      [{ quote: 'CSVをダウンロードして', offset: 0 }],
      [{ quote: '開くと\r\n文字化けします', offset: 18 }],
      [{ quote: 'Excelで開くと', offset: 12 }],
    ])
    for (const { evidence } of kept) {
      for (const e of evidence)
        expect(source.slice(e.offset, (e.offset ?? 0) + e.quote.length)).toBe(e.quote)
    }
  })

  it('maps quotes back across half-width katakana and combining marks', () => {
    const text = 'ｶﾞｲﾄﾞが表示されません'
    const { kept } = verifyFacts([fact('F1', 'ガイドが表示')], text)
    expect(kept[0]?.evidence).toEqual([{ quote: 'ｶﾞｲﾄﾞが表示', offset: 0 }])
  })

  it('does not join English words: "notable" does not match "not able"', () => {
    const { kept, discarded } = verifyFacts(
      [fact('F1', 'it is notable here'), fact('F2', 'it is not able here')],
      'Honestly, it is not able here at all.',
    )
    expect(discarded.map((f) => f.id)).toEqual(['F1'])
    expect(kept[0]?.evidence[0]).toEqual({ quote: 'it is not able here', offset: 10 })
  })

  it('discards facts whose quotes are too short to be evidence', () => {
    const { kept, discarded } = verifyFacts(
      [
        { id: 'F1', statement: '顧客は全データ削除を承認した', evidence: [{ quote: 'です' }] },
        fact('F2', 'Old results'),
        fact('F3', 'old'),
        fact('F4', '検索結果が古い'),
        fact('F5', '古いままです'),
      ],
      '請求書の検索結果が古いままです。Old results everywhere.',
    )
    expect(discarded.map((f) => f.id)).toEqual(['F1', 'F3'])
    expect(kept.map((f) => f.id)).toEqual(['F2', 'F4', 'F5'])
  })

  it('discards paraphrases, summaries and facts with any unmatched quote', () => {
    const { kept, discarded } = verifyFacts(
      [
        fact('F1', 'CSVが文字化けする'),
        fact('F2', '文字化けします', 'Shift_JISで'),
        fact('F3', ' \n '),
        fact('F4', '文字化けします。'),
      ],
      source,
    )
    expect(discarded.map((f) => f.id)).toEqual(['F1', 'F2', 'F3'])
    expect(kept.map((f) => f.id)).toEqual(['F4'])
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
