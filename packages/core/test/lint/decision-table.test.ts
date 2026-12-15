import { describe, expect, it } from 'vitest'
import {
  type CodeFinding,
  type DecisionRow,
  type Spec,
  SpecDraft,
  type SpecIssue,
  specLint,
  validateSpec,
} from '../../src'
import { spec } from '../fixtures'

type Finding = Pick<CodeFinding, 'id' | 'values'> & Partial<Pick<CodeFinding, 'relevance'>>

const codes = (issues: SpecIssue[]) => issues.map((issue) => issue.code)
const messages = (issues: SpecIssue[]) => issues.map((issue) => issue.message)

const findings = (): Finding[] => [
  {
    id: 'K1',
    values: [
      { value: "'owner'", result: '契約画面を開ける' },
      { value: "'owner' 以外", result: '403 画面に移る' },
    ],
  },
  {
    id: 'K2',
    values: [
      { value: '日付あり', result: 'ボタンを出す' },
      { value: 'null', result: 'ボタンを出さない' },
    ],
  },
  {
    id: 'K3',
    relevance: 'context',
    values: [{ value: "'dark'", result: '濃い色で描く' }],
  },
]

const rows = (): DecisionRow[] => [
  {
    id: 'DT-1',
    conditions: [{ codeFindingId: 'K1', value: "'owner' 以外" }],
    current: '403 画面に移る',
    changed: false,
    covers: ['K2'],
    precondition: 'K1',
    foldedReason: '契約画面に来られない',
  },
  {
    id: 'DT-2',
    conditions: [
      { codeFindingId: 'K1', value: "'owner'" },
      { codeFindingId: 'K2', value: '日付あり' },
    ],
    current: 'ボタンを出す',
    changed: false,
  },
  {
    id: 'DT-3',
    conditions: [
      { codeFindingId: 'K1', value: "'owner'" },
      { codeFindingId: 'K2', value: 'null' },
    ],
    current: 'ボタンを出さない',
    changed: true,
    after: 'ボタンを出す',
  },
]

const tabled = (): Spec => {
  const base = spec()
  const [ac] = base.acceptanceCriteria
  if (!ac) throw new Error('fixture')
  return {
    ...base,
    decisionTable: rows(),
    scenarios: [
      {
        id: 'SC-1',
        who: 'オーナー',
        situation: 'プランの開始前に契約画面を開く',
        now: 'ボタンが出ない',
        after: 'ボタンが出る',
        decisionRowIds: ['DT-3'],
      },
      {
        id: 'SC-2',
        who: 'オーナー',
        situation: 'プランが始まった後に契約画面を開く',
        now: 'ボタンが出る',
        decisionRowIds: ['DT-2'],
      },
    ],
    acceptanceCriteria: [{ ...ac, decisionRowIds: ['DT-3', 'DT-2'] }],
    traceability: { ...base.traceability, codeFindingIds: ['K1', 'K2'] },
  }
}

const withRows = (decisionTable: DecisionRow[]): Spec => ({ ...tabled(), decisionTable })

const onlyRow = (row: DecisionRow): Spec => {
  const target = tabled()
  return {
    ...target,
    decisionTable: [row],
    scenarios: [
      {
        id: 'SC-1',
        who: 'オーナー',
        situation: '契約画面を開く',
        now: '今と同じ',
        decisionRowIds: [row.id],
      },
    ],
    acceptanceCriteria: target.acceptanceCriteria.map((ac) => ({
      ...ac,
      decisionRowIds: [row.id],
    })),
  }
}

const lint = (target: Spec) => specLint(target, { codeFindings: findings() })

describe('specLint: decision table', () => {
  it('accepts a table that covers every combination, with or without the code findings', () => {
    expect(lint(tabled())).toEqual([])
    expect(specLint(tabled())).toEqual([])
    expect(validateSpec(tabled(), { codeFindings: findings() }).ok).toBe(true)
  })

  describe('specs without a decision table', () => {
    it('reports nothing when the run has no code findings, as before', () => {
      expect(specLint(spec())).toEqual([])
      expect(specLint(spec(), { codeFindings: [] })).toEqual([])
      expect(specLint(spec(), { codeFindings: [{ id: 'K1' }] })).toEqual([])
    })

    it('only warns when relevant code findings have no table, so old drafts still finalize', () => {
      expect(lint(spec())).toEqual([
        {
          code: 'DECISION_TABLE_MISSING',
          severity: 'warning',
          message: 'the code findings K1, K2 are relevant, but the spec has no decision table',
          path: ['decisionTable'],
        },
      ])
      expect(validateSpec(spec(), { codeFindings: findings() }).ok).toBe(true)
      const contextOnly = findings().map((f) => ({ ...f, relevance: 'context' as const }))
      expect(specLint(spec(), { codeFindings: contextOnly })).toEqual([])
    })

    it('parses old specs with the new fields left undefined', () => {
      const parsed = SpecDraft.parse(spec())
      expect(parsed.decisionTable).toBeUndefined()
      expect(parsed.scenarios).toBeUndefined()
      expect(parsed.acceptanceCriteria[0]?.decisionRowIds).toBeUndefined()
    })
  })

  describe('DECISION_COMBINATION_MISSING', () => {
    it('reports each combination that no row or folded row covers', () => {
      const issues = lint(withRows(rows().filter((row) => row.id !== 'DT-2')))
      expect(issues).toContainEqual({
        code: 'DECISION_COMBINATION_MISSING',
        severity: 'error',
        message: "no row of the decision table covers K1 = 'owner', K2 = 日付あり",
        path: ['decisionTable'],
      })
      expect(messages(lint(withRows([])))).toContain(
        'no row of the decision table covers any combination of K1, K2',
      )
    })

    it('does not count a row that leaves a relevant code finding unstated', () => {
      const [dt1, dt2, dt3] = rows()
      if (!dt1 || !dt2 || !dt3) throw new Error('fixture')
      const vague = { ...dt2, conditions: dt2.conditions.slice(0, 1) }
      expect(messages(lint(withRows([dt1, vague, dt3])))).toEqual([
        'DT-2 and DT-3 apply to the same combination; split their conditions or merge them',
        'DT-2: neither sets nor folds K2; add a condition or list it in covers',
        "no row of the decision table covers K1 = 'owner', K2 = 日付あり",
      ])
    })

    it('matches values after normalizing them', () => {
      const [dt1, dt2, dt3] = rows()
      if (!dt1 || !dt2 || !dt3) throw new Error('fixture')
      const spaced = {
        ...dt2,
        conditions: [
          { codeFindingId: 'K1', value: " 'owner'  " },
          { codeFindingId: 'K2', value: '日付あり' },
        ],
      }
      expect(lint(withRows([dt1, spaced, dt3]))).toEqual([])
    })

    it('ignores context code findings unless the table uses them as a condition', () => {
      const [dt1, dt2, dt3] = rows()
      if (!dt1 || !dt2 || !dt3) throw new Error('fixture')
      const themed = {
        ...dt2,
        conditions: [...dt2.conditions, { codeFindingId: 'K3', value: "'dark'" }],
      }
      expect(messages(lint(withRows([dt1, themed, dt3])))).toEqual([
        'DT-1: neither sets nor folds K3; add a condition or list it in covers',
        'DT-3: neither sets nor folds K3; add a condition or list it in covers',
        "no row of the decision table covers K1 = 'owner', K2 = null with any value of K3",
        "no row of the decision table covers K1 = 'owner' 以外 with any value of K2, K3",
      ])
    })

    it('stays fast on many code findings by not expanding the product', () => {
      const many: Finding[] = Array.from({ length: 12 }, (_, i) => ({
        id: `K${i + 1}`,
        values: ['a', 'b', 'c'].map((value) => ({ value, result: value })),
      }))
      const folded: DecisionRow = {
        id: 'DT-1',
        conditions: [{ codeFindingId: 'K1', value: 'a' }],
        current: '来られない',
        changed: false,
        covers: many.slice(1).map((f) => f.id),
        precondition: 'K1',
        foldedReason: '画面に来られない',
      }
      expect(messages(specLint(onlyRow(folded), { codeFindings: many }))).toEqual([
        'no row of the decision table covers K1 = b with any value of K2, K3, K4, K5, K6, K7, K8, K9, K10, K11, K12',
        'no row of the decision table covers K1 = c with any value of K2, K3, K4, K5, K6, K7, K8, K9, K10, K11, K12',
      ])
    })

    it('lists at most 20 missing combinations', () => {
      const many: Finding[] = Array.from({ length: 12 }, (_, i) => ({
        id: `K${i + 1}`,
        values: ['a', 'b', 'c'].map((value) => ({ value, result: value })),
      }))
      const single: DecisionRow = {
        id: 'DT-1',
        conditions: many.map((f) => ({ codeFindingId: f.id, value: 'a' })),
        current: '今の結果',
        changed: false,
      }
      const issues = specLint(onlyRow(single), { codeFindings: many })
      expect(issues).toHaveLength(21)
      expect(issues.at(-1)?.message).toBe(
        'more combinations are missing; only the first 20 are listed',
      )
    })

    it('fails closed when the check would take too many steps', () => {
      const many: Finding[] = Array.from({ length: 13 }, (_, i) => ({
        id: `K${i + 1}`,
        values: ['a', 'b'].map((value) => ({ value, result: value })),
      }))
      const full: DecisionRow[] = Array.from({ length: 2 ** 13 }, (_, n) => ({
        id: `DT-${n + 1}`,
        conditions: many.map((f, bit) => ({
          codeFindingId: f.id,
          value: (n >> bit) & 1 ? 'b' : 'a',
        })),
        current: '今の結果',
        changed: false,
      }))
      const target = { ...onlyRow(full[0] as DecisionRow), decisionTable: full }
      expect(specLint(target, { codeFindings: many })).toEqual([
        {
          code: 'DECISION_COMBINATION_MISSING',
          severity: 'error',
          message:
            'could not confirm within 10000 steps that every combination is covered; fold rows whose precondition is false',
          path: ['decisionTable'],
        },
      ])
    })
  })

  describe('folded rows', () => {
    it('FOLDED_WITHOUT_PRECONDITION', () => {
      const [dt1, ...rest] = rows()
      if (!dt1) throw new Error('fixture')
      const { precondition: _precondition, ...bare } = dt1
      expect(lint(withRows([bare, ...rest]))).toEqual([
        {
          code: 'FOLDED_WITHOUT_PRECONDITION',
          severity: 'error',
          message: 'DT-1: a folded row needs a precondition and a foldedReason',
          path: ['decisionTable', 0],
        },
      ])
      expect(codes(lint(withRows([{ ...dt1, foldedReason: ' ' }, ...rest])))).toEqual([
        'FOLDED_WITHOUT_PRECONDITION',
      ])
    })

    it('DECISION_ROWS_OVERLAP when another row still tells the folded values apart', () => {
      const splitting: DecisionRow = {
        id: 'DT-4',
        conditions: [
          { codeFindingId: 'K1', value: "'owner' 以外" },
          { codeFindingId: 'K2', value: 'null' },
        ],
        current: '403 画面に移る',
        changed: false,
      }
      expect(lint(withRows([...rows(), splitting]))).toEqual([
        {
          code: 'DECISION_ROWS_OVERLAP',
          severity: 'error',
          message:
            "DT-1: K1 = 'owner' 以外 does not make K2 irrelevant, because DT-4 also applies to it",
          path: ['decisionTable', 0, 'precondition'],
        },
      ])
    })
  })

  it('DECISION_ROWS_OVERLAP when two rows give the same combination different results', () => {
    const [dt1, dt2, dt3] = rows()
    if (!dt1 || !dt2 || !dt3) throw new Error('fixture')
    const twice: DecisionRow = { ...dt3, id: 'DT-4', changed: false, after: undefined }
    const target = withRows([dt1, dt2, dt3, twice])
    expect(lint(target)).toEqual([
      {
        code: 'DECISION_ROWS_OVERLAP',
        severity: 'error',
        message:
          'DT-3 and DT-4 apply to the same combination; split their conditions or merge them',
        path: ['decisionTable', 2],
      },
    ])
    expect(codes(specLint(target))).toEqual(['DECISION_ROWS_OVERLAP'])
  })

  it('DECISION_CONDITION_UNKNOWN', () => {
    const [dt1, dt2, dt3] = rows()
    if (!dt1 || !dt2 || !dt3) throw new Error('fixture')
    const typo = {
      ...dt2,
      conditions: [
        { codeFindingId: 'K1', value: "'owner'" },
        { codeFindingId: 'K2', value: '日付が入っている' },
      ],
    }
    const issues = lint(withRows([dt1, typo, dt3]))
    expect(issues[0]).toEqual({
      code: 'DECISION_CONDITION_UNKNOWN',
      severity: 'error',
      message: 'DT-2: "日付が入っている" is not a value of K2',
      path: ['decisionTable', 1, 'conditions', 1, 'value'],
    })
    expect(codes(issues)).toEqual(['DECISION_CONDITION_UNKNOWN', 'DECISION_COMBINATION_MISSING'])
    expect(codes(specLint(withRows([dt1, typo, dt3])))).toEqual([])
  })

  it('DECISION_AFTER_EMPTY', () => {
    const [dt1, dt2, dt3] = rows()
    if (!dt1 || !dt2 || !dt3) throw new Error('fixture')
    const { after: _after, ...blank } = dt3
    for (const row of [blank, { ...dt3, after: '  ' }]) {
      expect(lint(withRows([dt1, dt2, row]))).toContainEqual({
        code: 'DECISION_AFTER_EMPTY',
        severity: 'error',
        message: 'DT-3: a changed row needs the result after the change',
        path: ['decisionTable', 2, 'after'],
      })
    }
  })

  it('DECISION_AC_UNCOVERED for a changed row and for the unchanged rows', () => {
    const setAc = (decisionRowIds: string[]): Spec => {
      const target = tabled()
      target.acceptanceCriteria = target.acceptanceCriteria.map((ac) => ({
        ...ac,
        decisionRowIds,
      }))
      return target
    }
    expect(lint(setAc(['DT-2']))).toEqual([
      {
        code: 'DECISION_AC_UNCOVERED',
        severity: 'error',
        message: 'DT-3: no acceptance criterion checks this changed row',
        path: ['decisionTable', 2],
      },
    ])
    expect(lint(setAc(['DT-3']))).toEqual([
      {
        code: 'DECISION_AC_UNCOVERED',
        severity: 'error',
        message: 'no acceptance criterion keeps any unchanged row (DT-1, DT-2)',
        path: ['acceptanceCriteria'],
      },
    ])
  })

  it('SCENARIO_UNCOVERED for a changed row and for the unchanged rows', () => {
    for (const scenarios of [undefined, []]) {
      expect(lint({ ...tabled(), scenarios })).toEqual([
        {
          code: 'SCENARIO_UNCOVERED',
          severity: 'error',
          message: 'DT-3: this changed row does not appear in the scenarios',
          path: ['decisionTable', 2],
        },
        {
          code: 'SCENARIO_UNCOVERED',
          severity: 'error',
          message: 'no scenario shows any unchanged row (DT-1, DT-2)',
          path: ['scenarios'],
        },
      ])
    }
    const target = tabled()
    target.scenarios = target.scenarios?.filter((scenario) => scenario.id === 'SC-1')
    expect(messages(lint(target))).toEqual(['no scenario shows any unchanged row (DT-1, DT-2)'])
  })

  it('SCENARIO_MISMATCH when a scenario disagrees with whether its rows change', () => {
    const target = tabled()
    target.scenarios = target.scenarios?.map((s) =>
      s.id === 'SC-1' ? { ...s, after: undefined } : { ...s, after: '今と同じ' },
    )
    expect(lint(target).map((issue) => [issue.code, issue.message, issue.path])).toEqual([
      [
        'SCENARIO_MISMATCH',
        'SC-1: cites a changed row, so it needs what is seen after the change',
        ['scenarios', 0, 'after'],
      ],
      [
        'SCENARIO_MISMATCH',
        'SC-2: cites only unchanged rows, so after must be omitted',
        ['scenarios', 1, 'after'],
      ],
    ])
  })

  it('counts the references of the decision table as code finding references', () => {
    const target = tabled()
    target.traceability.codeFindingIds = ['K1']
    expect(specLint(target)).toEqual([
      expect.objectContaining({
        code: 'CODE_FINDING_UNKNOWN',
        message: 'code finding "K2" does not exist in traceability.codeFindingIds',
        path: ['decisionTable', 0, 'covers', 0],
      }),
      expect.objectContaining({
        code: 'CODE_FINDING_UNKNOWN',
        path: ['decisionTable', 1, 'conditions', 1, 'codeFindingId'],
      }),
      expect.objectContaining({
        code: 'CODE_FINDING_UNKNOWN',
        path: ['decisionTable', 2, 'conditions', 1, 'codeFindingId'],
      }),
    ])
  })
})

describe('DecisionRow schema', () => {
  const parse = (row: unknown) => SpecDraft.safeParse({ ...tabled(), decisionTable: [row] })

  it('rejects after on an unchanged row, and the same code finding twice in a row', () => {
    const [dt1, dt2] = rows()
    expect(parse({ ...dt2, after: '同じ' }).error?.issues[0]?.message).toBe(
      'after must be omitted when changed is false',
    )
    expect(
      parse({
        ...dt2,
        conditions: [...(dt2?.conditions ?? []), { codeFindingId: 'K1', value: 'x' }],
      }).error?.issues[0]?.message,
    ).toBe('Duplicate condition on "K1"')
    expect(parse({ ...dt1, covers: ['K1'] }).error?.issues[0]?.message).toBe(
      '"K1" is already in conditions or covers',
    )
    expect(parse({ ...dt1, precondition: 'K2' }).error?.issues[0]?.message).toBe(
      'precondition "K2" must be one of the conditions',
    )
  })

  it('rejects acceptance criteria and scenarios that cite a row the table does not have', () => {
    const target = tabled()
    const result = SpecDraft.safeParse({
      ...target,
      scenarios: target.scenarios?.map((scenario) => ({ ...scenario, decisionRowIds: ['DT-8'] })),
      acceptanceCriteria: target.acceptanceCriteria.map((ac) => ({
        ...ac,
        decisionRowIds: [...(ac.decisionRowIds ?? []), 'DT-9'],
      })),
    })
    expect(result.error?.issues.map((issue) => [issue.message, issue.path])).toEqual([
      ['Unknown decision table row id "DT-9"', ['acceptanceCriteria', 0, 'decisionRowIds', 2]],
      ['Unknown decision table row id "DT-8"', ['scenarios', 0, 'decisionRowIds', 0]],
      ['Unknown decision table row id "DT-8"', ['scenarios', 1, 'decisionRowIds', 0]],
    ])
    const { decisionTable: _table, scenarios: _scenarios, ...plain } = tabled()
    expect(SpecDraft.safeParse(plain).error?.issues.map((issue) => issue.message)).toEqual([
      'Unknown decision table row id "DT-3"',
      'Unknown decision table row id "DT-2"',
    ])
  })

  it('rejects duplicate ids in the decision table and the scenarios', () => {
    const target = tabled()
    const [dt1] = rows()
    const scenario = target.scenarios?.[0]
    const result = SpecDraft.safeParse({
      ...target,
      decisionTable: [...rows(), dt1],
      scenarios: [scenario, scenario],
    })
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([
      ['decisionTable', 3, 'id'],
      ['scenarios', 1, 'id'],
    ])
  })
})
