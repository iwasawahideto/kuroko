import { describe, expect, it } from 'vitest'
import {
  SPEC_LINT_RULES,
  type Spec,
  type SpecIssue,
  type SpecLintRuleId,
  specLint,
  UNVERIFIABLE_TERMS,
  validateSpec,
} from '../../src'
import { feedbackText, spec, triageResult } from '../fixtures'

const codes = (issues: SpecIssue[]) => issues.map((issue) => issue.code)

const withAc = (overrides: Partial<Spec['acceptanceCriteria'][number]>): Spec => {
  const base = spec()
  const [ac] = base.acceptanceCriteria
  if (!ac) throw new Error('fixture')
  return { ...base, acceptanceCriteria: [{ ...ac, ...overrides }] }
}

describe('rule table', () => {
  it('matches architecture.md §8', () => {
    expect(SPEC_LINT_RULES).toEqual({
      AC_EMPTY: 'error',
      AC_UNVERIFIABLE: 'error',
      AC_NO_TRACE: 'error',
      CODE_FINDING_UNKNOWN: 'error',
      TICKET_UNKNOWN: 'error',
      OOS_EMPTY: 'error',
      PRIORITY_EMPTY: 'error',
      ASSUMPTION_UNMARKED: 'error',
      OPEN_BLOCKING: 'error',
      DECISION_COMBINATION_MISSING: 'error',
      DECISION_CONDITION_UNKNOWN: 'error',
      FOLDED_WITHOUT_PRECONDITION: 'error',
      DECISION_ROWS_OVERLAP: 'error',
      DECISION_AFTER_EMPTY: 'error',
      DECISION_AC_UNCOVERED: 'error',
      SCENARIO_UNCOVERED: 'error',
      SCENARIO_MISMATCH: 'error',
      SCOPE_CREEP: 'warning',
      METRIC_UNSOURCED: 'warning',
      DECISION_TABLE_MISSING: 'warning',
      TERM_UNDEFINED: 'info',
    })
  })

  it('fixes the unverifiable term list', () => {
    expect(UNVERIFIABLE_TERMS).toEqual([
      '使いやす',
      '使い易',
      '分かりやす',
      'わかりやす',
      '見やす',
      '快適',
      '早い',
      '早く',
      '速い',
      '速く',
      'いい感じ',
      '良い感じ',
      'スムーズ',
      '直感的',
      '便利',
      'シンプル',
      'ストレスなく',
      'ストレスフリー',
      'きれい',
      '綺麗',
      '適切',
      '最適',
      'user-friendly',
      'easy to use',
      'intuitive',
      'fast',
      'quick',
      'quickly',
      'smooth',
      'smoothly',
      'seamless',
      'better',
      'improved',
    ])
  })
})

describe('specLint', () => {
  it('reports nothing for a clean spec with full context', () => {
    expect(
      specLint(spec(), {
        triage: triageResult(),
        feedback: { text: feedbackText },
        glossary: ['CSV', 'BOM'],
      }),
    ).toEqual([])
  })

  it('AC_EMPTY', () => {
    const issues = specLint({ ...spec(), acceptanceCriteria: [] })
    expect(issues).toContainEqual({
      code: 'AC_EMPTY',
      severity: 'error',
      message: expect.any(String),
      path: ['acceptanceCriteria'],
    })
  })

  describe('AC_UNVERIFIABLE', () => {
    it.each([
      '画面が使いやすくなる',
      '操作が快適になる',
      '検索結果がいい感じに並ぶ',
      'レスポンスが早い',
      '一覧が速く表示される',
      'The page feels fast',
      'ＵＩがスムーズに動く',
      'ステップ1の画面が使いやすくなる',
      '使いやすい画面になる（v2 デザイン）',
      'Export completes and a better UI is shown in Step 2',
    ])('flags "%s"', (then) => {
      expect(codes(specLint(withAc({ then })))).toContain('AC_UNVERIFIABLE')
    })

    it.each([
      '一覧が3秒以内に表示される',
      '「保存しました」と表示され、操作が快適になる',
      '“保存しました” と表示され、操作が快適になる',
      '‘Saved’ is shown and the flow feels smooth',
      '一覧が3秒以内に表示され、快適に操作できる',
      '検索が２００ms以内に返り、スムーズに絞り込める',
      '失敗率が１％未満になり、操作が快適になる',
      'status 200 を返し、画面がスムーズに切り替わる',
      'API が 201 を返し、登録がスムーズに終わる',
      'The page loads in 2s and feels fast',
      '日本語の列が元データと同じ文字列で表示される',
      'The API responds with status 200',
      'breakfast menu is listed',
    ])('accepts "%s"', (then) => {
      expect(codes(specLint(withAc({ then })))).not.toContain('AC_UNVERIFIABLE')
    })

    it.each([
      ['opening brackets', '「'.repeat(20_000)],
      ['digits', '9'.repeat(20_000)],
      ['tabs after a status word', `応答${'\t'.repeat(20_000)}`],
    ])('checks a long run of %s in linear time', { timeout: 1_000 }, (_, run) => {
      expect(codes(specLint(withAc({ then: `快適になる${run}` })))).toContain('AC_UNVERIFIABLE')
    })
  })

  describe('AC_NO_TRACE', () => {
    it('flags an AC without fact references', () => {
      const issues = specLint(withAc({ factIds: [] }))
      expect(issues).toContainEqual(
        expect.objectContaining({
          code: 'AC_NO_TRACE',
          path: ['acceptanceCriteria', 0, 'factIds'],
        }),
      )
    })

    it('flags an AC referencing a fact outside traceability.factIds', () => {
      const issues = specLint(withAc({ factIds: ['F1', 'F9'] }))
      expect(issues).toContainEqual(
        expect.objectContaining({
          code: 'AC_NO_TRACE',
          path: ['acceptanceCriteria', 0, 'factIds', 1],
        }),
      )
    })

    it('checks AC facts against the triage when given, not the traceability bookkeeping', () => {
      const target = withAc({ factIds: ['F9'] })
      target.traceability.factIds.push('F9')
      expect(specLint(target)).toEqual([])
      expect(specLint(target, { triage: triageResult() })).toEqual([
        expect.objectContaining({
          code: 'AC_NO_TRACE',
          path: ['acceptanceCriteria', 0, 'factIds', 0],
        }),
      ])
    })

    it('does not fail on traceability entries that the triage or ACs lack', () => {
      const target = spec()
      target.traceability.factIds = ['F1']
      expect(specLint(target, { triage: triageResult() })).toEqual([])
      target.traceability.factIds = ['F1', 'F2', 'F9']
      expect(specLint(target, { triage: triageResult() })).toEqual([])
    })

    it('allows facts that no AC references', () => {
      expect(spec().traceability.factIds).toContain('F2')
      expect(codes(specLint(spec(), { triage: triageResult() }))).not.toContain('AC_NO_TRACE')
    })
  })

  describe('CODE_FINDING_UNKNOWN', () => {
    const citing = (): Spec => {
      const target = withAc({ codeFindingIds: ['K1'] })
      target.assumptions = target.assumptions.map((a) => ({ ...a, codeFindingIds: ['K2'] }))
      target.traceability.codeFindingIds = ['K1', 'K2']
      return target
    }

    it('checks every reference against the code findings when given', () => {
      expect(specLint(citing(), { codeFindings: [{ id: 'K1' }, { id: 'K2' }] })).toEqual([])
      expect(specLint(citing(), { codeFindings: [{ id: 'K1' }] })).toEqual([
        {
          code: 'CODE_FINDING_UNKNOWN',
          severity: 'error',
          message: 'code finding "K2" does not exist in the code findings',
          path: ['assumptions', 0, 'codeFindingIds', 0],
        },
      ])
      expect(codes(specLint(citing(), { codeFindings: [] }))).toEqual([
        'CODE_FINDING_UNKNOWN',
        'CODE_FINDING_UNKNOWN',
      ])
    })

    it('falls back to traceability.codeFindingIds without code findings', () => {
      expect(specLint(citing())).toEqual([])
      const target = citing()
      target.traceability.codeFindingIds = ['K1']
      expect(specLint(target)).toEqual([
        expect.objectContaining({
          code: 'CODE_FINDING_UNKNOWN',
          message: 'code finding "K2" does not exist in traceability.codeFindingIds',
        }),
      ])
    })

    it('keeps code findings out of factIds', () => {
      const target = withAc({ factIds: ['K1'] })
      expect(
        codes(specLint(target, { triage: triageResult(), codeFindings: [{ id: 'K1' }] })),
      ).toEqual(['AC_NO_TRACE'])
    })
  })

  it('TICKET_UNKNOWN checks related tickets only against the tickets given', () => {
    const target: Spec = {
      ...spec(),
      relatedTickets: [{ ticketId: 'TKT-7', relation: 'duplicate', reason: '同じ報告' }],
    }
    expect(specLint(target)).toEqual([])
    expect(specLint(target, { tickets: [{ id: 'TKT-7' }] })).toEqual([])
    expect(specLint(target, { tickets: [] })).toEqual([
      {
        code: 'TICKET_UNKNOWN',
        severity: 'error',
        message: 'ticket "TKT-7" was not found by the ticket search',
        path: ['relatedTickets', 0, 'ticketId'],
      },
    ])
  })

  it('OOS_EMPTY', () => {
    expect(codes(specLint({ ...spec(), outOfScope: [] }))).toEqual(['OOS_EMPTY'])
  })

  it('PRIORITY_EMPTY', () => {
    expect(codes(specLint({ ...spec(), priorityRules: [] }))).toEqual(['PRIORITY_EMPTY'])
  })

  it('ASSUMPTION_UNMARKED applies to every inferred assumption regardless of risk', () => {
    const target = spec()
    target.assumptions = [
      {
        id: 'A1',
        statement: 's',
        source: 'inferred',
        riskIfWrong: 'low',
        needsConfirmation: false,
      },
      { id: 'A2', statement: 's', source: 'default', riskIfWrong: 'low', needsConfirmation: false },
    ]
    expect(specLint(target)).toEqual([
      expect.objectContaining({
        code: 'ASSUMPTION_UNMARKED',
        path: ['assumptions', 0, 'needsConfirmation'],
      }),
    ])
  })

  it('OPEN_BLOCKING is checked at finalize (default) but not while drafting', () => {
    const target = spec()
    target.openQuestions = [{ id: 'Q1', question: '対象ブラウザは？', blocking: true }]
    expect(codes(specLint(target))).toEqual(['OPEN_BLOCKING'])
    expect(codes(specLint(target, { phase: 'finalize' }))).toEqual(['OPEN_BLOCKING'])
    expect(specLint(target, { phase: 'draft' })).toEqual([])
  })

  describe('SCOPE_CREEP', () => {
    it('flags a goal not grounded in expected outcomes or requests', () => {
      const target = spec()
      target.goals.push({ id: 'G2', statement: 'ダークモードを追加する' })
      expect(specLint(target, { triage: triageResult() })).toEqual([
        expect.objectContaining({
          code: 'SCOPE_CREEP',
          severity: 'warning',
          path: ['goals', 1, 'statement'],
        }),
      ])
    })

    it('accepts a goal that comes from a requested solution', () => {
      const target = spec()
      target.goals.push({ id: 'G2', statement: 'Shift_JIS で CSV を出力できる' })
      const triage = triageResult()
      triage.requestedSolutions = [
        { id: 'S1', statement: 'Shift_JISでCSVを出力してほしい', evidenceIds: ['F1'] },
      ]
      expect(specLint(target, { triage })).toEqual([])
    })

    it('is skipped without a triage result', () => {
      const target = spec()
      target.goals.push({ id: 'G2', statement: 'ダークモードを追加する' })
      expect(specLint(target)).toEqual([])
    })
  })

  describe('METRIC_UNSOURCED', () => {
    const metricSpec = (target: number) =>
      withAc({
        verification: 'metric',
        metric: { name: 'manual_fixes_per_week', target, window: '7d' },
      })

    it('flags a metric target absent from the feedback', () => {
      expect(specLint(metricSpec(50), { feedback: { text: feedbackText } })).toEqual([
        expect.objectContaining({ code: 'METRIC_UNSOURCED', severity: 'warning' }),
      ])
    })

    it('accepts a target that appears in the feedback, including full-width digits', () => {
      expect(specLint(metricSpec(3), { feedback: { text: feedbackText } })).toEqual([])
      expect(specLint(metricSpec(1000), { feedback: { text: '１，０００件' } })).toEqual([])
    })

    it('is skipped without feedback', () => {
      expect(specLint(metricSpec(50))).toEqual([])
    })
  })

  describe('TERM_UNDEFINED', () => {
    it('reports each abbreviation missing from the glossary once', () => {
      const issues = specLint(spec(), { glossary: ['csv'] })
      expect(issues).toEqual([
        expect.objectContaining({
          code: 'TERM_UNDEFINED',
          severity: 'info',
          path: ['risks', 0, 'statement'],
        }),
      ])
      expect(issues[0]?.message).toContain('BOM')
    })

    it('looks at the statement and reason of prohibitions', () => {
      const issues = specLint(
        {
          ...spec(),
          risks: [],
          prohibitions: [
            { id: 'PH-1', statement: 'SDK を足さない', reason: 'API の形を変えないため' },
            { id: 'PH-2', statement: '既存の列名を変えない' },
          ],
        },
        { glossary: ['csv'] },
      )
      expect(issues.map((issue) => [issue.code, issue.path])).toEqual([
        ['TERM_UNDEFINED', ['prohibitions', 0, 'statement']],
        ['TERM_UNDEFINED', ['prohibitions', 0, 'reason']],
      ])
      expect(specLint({ ...spec(), risks: [], prohibitions: [] }, { glossary: ['csv'] })).toEqual(
        [],
      )
    })

    it('is skipped without a glossary', () => {
      expect(specLint(spec())).toEqual([])
    })
  })
})

describe('validateSpec', () => {
  it('returns the parsed spec when valid', () => {
    const result = validateSpec(spec())
    expect(result.ok).toBe(true)
  })

  it('returns schema issues for malformed input', () => {
    const result = validateSpec({ ...spec(), acceptanceCriteria: [], testPlan: [] })
    expect(result).toEqual({
      ok: false,
      issues: [
        expect.objectContaining({
          code: 'SCHEMA_INVALID',
          severity: 'error',
          path: ['acceptanceCriteria'],
        }),
      ],
    })
    expect(validateSpec(null).ok).toBe(false)
  })

  const errorCases: [SpecLintRuleId, Spec][] = [
    ['AC_UNVERIFIABLE', withAc({ then: '画面が使いやすくなる' })],
    ['AC_NO_TRACE', withAc({ factIds: ['F9'] })],
    [
      'ASSUMPTION_UNMARKED',
      {
        ...spec(),
        assumptions: [
          {
            id: 'A',
            statement: 's',
            source: 'inferred',
            riskIfWrong: 'low',
            needsConfirmation: false,
          },
        ],
      },
    ],
    ['OPEN_BLOCKING', { ...spec(), openQuestions: [{ id: 'Q', question: 'q', blocking: true }] }],
  ]

  it.each(errorCases)('fails on %s', (code, target) => {
    const result = validateSpec(target)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(codes(result.issues)).toContain(code)
  })

  it('passes with warnings and info only', () => {
    const target = spec()
    target.goals.push({ id: 'G2', statement: 'ダークモードを追加する' })
    const result = validateSpec(target, { triage: triageResult(), glossary: [] })
    expect(result.ok).toBe(true)
    expect(codes(specLint(target, { triage: triageResult(), glossary: [] })).sort()).toEqual([
      'SCOPE_CREEP',
      'TERM_UNDEFINED',
      'TERM_UNDEFINED',
    ])
  })
})
