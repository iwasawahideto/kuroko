import { describe, expect, it } from 'vitest'
import type { Spec, SpecDraft } from '../../src'
import { checkSpec, type EvalIssue } from '../../src/eval'
import { codeFindings, feedbackText, spec, triageResult } from '../fixtures'

const codes = (issues: readonly EvalIssue[]) => issues.map((issue) => issue.code)

const draft = (): SpecDraft => {
  const { provenance: _provenance, ...rest } = spec()
  return rest
}

const withAc = (patch: Partial<Spec['acceptanceCriteria'][number]>): Spec => {
  const s = spec()
  const [first] = s.acceptanceCriteria
  if (!first) throw new Error('fixture')
  return { ...s, acceptanceCriteria: [{ ...first, ...patch }] }
}

const withDecision = (s: Spec, after: string, seen: string): Spec => ({
  ...s,
  decisionTable: [
    {
      id: 'DT-1',
      conditions: [{ codeFindingId: 'K1', value: "'manual'" }],
      current: '1件ずつ確認する',
      changed: true,
      after,
    },
  ],
  scenarios: [
    {
      id: 'SC-1',
      who: '申請者',
      situation: '申請を出す',
      now: '確認を待つ',
      after: seen,
      decisionRowIds: ['DT-1'],
    },
  ],
  acceptanceCriteria: s.acceptanceCriteria.map((ac) => ({ ...ac, decisionRowIds: ['DT-1'] })),
  traceability: { ...s.traceability, codeFindingIds: ['K1'] },
})

describe('checkSpec', () => {
  it('passes a clean spec and records the counts', () => {
    const report = checkSpec(spec(), { feedback: { text: feedbackText }, triage: triageResult() })
    expect(report).toEqual({
      specId: 'SPEC-1',
      checks: {
        schemaValid: true,
        acCount: 1,
        hasOutOfScope: true,
        hasPriorityRules: true,
        untestableAcs: [],
        unsupportedClaims: [],
        traceabilityComplete: true,
      },
      issues: [],
      passed: true,
    })
  })

  it('returns SCHEMA_INVALID only, without throwing, for a malformed spec', () => {
    const { outOfScope: _oos, ...rest } = spec()
    const report = checkSpec({ ...rest, acceptanceCriteria: [], priorityRules: [{}] })
    expect(report.passed).toBe(false)
    expect(new Set(codes(report.issues))).toEqual(new Set(['SCHEMA_INVALID']))
    expect(report.checks).toEqual({
      schemaValid: false,
      acCount: 0,
      hasOutOfScope: false,
      hasPriorityRules: true,
      untestableAcs: [],
      unsupportedClaims: [],
      traceabilityComplete: false,
    })
    expect(report.specId).toBe('SPEC-1')
    expect(checkSpec('not a spec').specId).toBe('(unknown)')
    expect(checkSpec(null).checks.acCount).toBe(0)
  })

  it('validates drafts as SpecDraft only in the draft phase', () => {
    expect(checkSpec(draft()).checks.schemaValid).toBe(false)
    expect(checkSpec(draft(), { phase: 'draft' }).passed).toBe(true)
  })

  it('flags unverifiable acceptance criteria as untestable', () => {
    const report = checkSpec(withAc({ then: '画面が使いやすくなる' }))
    expect(codes(report.issues)).toEqual(['AC_UNVERIFIABLE'])
    expect(report.checks.untestableAcs).toEqual(['AC-1'])
    expect(report.passed).toBe(false)
  })

  it('flags fact references that do not exist as unsupported claims', () => {
    const report = checkSpec(withAc({ factIds: ['F9'] }))
    expect(codes(report.issues)).toEqual(['AC_NO_TRACE', 'TRACEABILITY_INCOMPLETE'])
    expect(report.checks.traceabilityComplete).toBe(false)
    expect(report.checks.unsupportedClaims).toEqual([
      'AC-1: fact "F9" does not exist in traceability.factIds',
    ])
  })

  it('checks fact references against the triage when it is given', () => {
    const s = spec()
    const report = checkSpec(
      { ...s, traceability: { ...s.traceability, factIds: ['F1', 'F3'] } },
      { triage: triageResult() },
    )
    expect(codes(report.issues)).toEqual([])
    const missing = withAc({ factIds: ['F1', 'F3'] })
    const traced = { ...missing, traceability: { ...missing.traceability, factIds: ['F1', 'F3'] } }
    expect(codes(checkSpec(traced, { triage: triageResult() }).issues)).toEqual(['AC_NO_TRACE'])
  })

  it('warns when traceability.factIds misses ids referenced by acceptance criteria', () => {
    const s = withAc({ factIds: ['F1', 'F2'] })
    const report = checkSpec(
      { ...s, traceability: { ...s.traceability, factIds: ['F1'] } },
      { triage: triageResult() },
    )
    expect(report.issues).toEqual([
      expect.objectContaining({ code: 'TRACEABILITY_INCOMPLETE', severity: 'warning' }),
    ])
    expect(report.passed).toBe(true)
    expect(report.checks.traceabilityComplete).toBe(false)
  })

  it('requires inferred assumptions to need confirmation', () => {
    const s = spec()
    const [assumption] = s.assumptions
    if (!assumption) throw new Error('fixture')
    const report = checkSpec({
      ...s,
      assumptions: [{ ...assumption, riskIfWrong: 'low', needsConfirmation: false }],
    })
    expect(codes(report.issues)).toEqual(['ASSUMPTION_UNMARKED'])
    expect(report.passed).toBe(false)
  })

  it('rejects blocking open questions at finalize but not in a draft', () => {
    const blocking = {
      ...draft(),
      openQuestions: [{ id: 'Q1', question: '対象は？', blocking: true }],
    }
    expect(codes(checkSpec({ ...spec(), openQuestions: blocking.openQuestions }).issues)).toEqual([
      'OPEN_BLOCKING',
    ])
    expect(checkSpec(blocking, { phase: 'draft' }).passed).toBe(true)
  })

  it('warns about scope creep against the triage', () => {
    const s = spec()
    const report = checkSpec(
      {
        ...s,
        goals: [...s.goals, { id: 'G2', statement: 'ダッシュボードに売上予測グラフを追加する' }],
      },
      { triage: triageResult() },
    )
    expect(report.issues).toEqual([
      expect.objectContaining({ code: 'SCOPE_CREEP', severity: 'warning' }),
    ])
    expect(report.passed).toBe(true)
  })

  it('warns about metric targets that are not in the feedback', () => {
    const report = checkSpec(
      withAc({
        verification: 'metric',
        metric: { name: '手作業の回数', target: 0.5, window: '1週間' },
      }),
      { feedback: { text: feedbackText } },
    )
    expect(report.issues).toEqual([
      expect.objectContaining({ code: 'METRIC_UNSOURCED', severity: 'warning' }),
    ])
    expect(report.checks.unsupportedClaims).toEqual([
      'AC-1: metric target 0.5 does not appear in the feedback',
    ])
  })

  it('takes metric targets that appear in the code findings as sourced', () => {
    const findings = codeFindings()
    const [k1] = findings
    if (!k1) throw new Error('fixture')
    k1.values = [{ value: '0.5', result: '0.5 秒ごとに書き出しの進み具合を更新する' }]
    const report = checkSpec(
      withAc({
        verification: 'metric',
        metric: { name: '進み具合の更新間隔', target: 0.5, window: '1回の書き出し' },
      }),
      { feedback: { text: feedbackText }, codeFindings: findings },
    )
    expect(codes(report.issues)).not.toContain('METRIC_UNSOURCED')
  })

  it('reports undefined terms only when a glossary is given', () => {
    const s = withAc({ then: 'BOM 付きの UTF-8 で「保存しました」と表示される' })
    expect(codes(checkSpec(s).issues)).toEqual([])
    const report = checkSpec(s, { glossary: ['UTF', 'CSV'] })
    expect(report.issues).toEqual([
      expect.objectContaining({
        code: 'TERM_UNDEFINED',
        severity: 'info',
        message: '"BOM" is not defined in the glossary',
      }),
    ])
    expect(report.passed).toBe(true)
  })

  it('checks that the triage quotes appear in the feedback', () => {
    const triage = triageResult()
    const [fact] = triage.facts
    if (!fact) throw new Error('fixture')
    expect(checkSpec(spec(), { triage, feedback: { text: feedbackText } }).passed).toBe(true)
    const fabricated = {
      ...triage,
      facts: [
        { ...fact, evidence: [{ quote: '毎日10回は手で直しています' }] },
        ...triage.facts.slice(1),
      ],
    }
    const report = checkSpec(spec(), { triage: fabricated, feedback: { text: feedbackText } })
    expect(report.issues).toEqual([
      expect.objectContaining({
        code: 'QUOTE_MISMATCH',
        severity: 'error',
        path: ['triage', 'facts', 0, 'evidence', 0, 'quote'],
      }),
    ])
    expect(report.checks.unsupportedClaims).toHaveLength(1)
    expect(report.passed).toBe(false)
    expect(checkSpec(spec(), { triage: fabricated }).passed).toBe(true)
  })

  it('matches quotes after normalization (width and spacing)', () => {
    const triage = triageResult()
    const [fact] = triage.facts
    if (!fact) throw new Error('fixture')
    const spaced = {
      ...triage,
      facts: [{ ...fact, evidence: [{ quote: 'ＣＳＶをダウンロードして Excel で開くと' }] }],
    }
    expect(checkSpec(spec(), { triage: spaced, feedback: { text: feedbackText } }).passed).toBe(
      true,
    )
  })

  describe('expectations', () => {
    it('passes when facts, questions and out-of-scope items are covered', () => {
      const report = checkSpec(spec(), {
        triage: triageResult(),
        expectations: {
          mustHaveFacts: ['Excelで開くと文字化け', '週に3回手作業で修正'],
          mustAsk: ['Excel のバージョン', 'Windows 版 Excel'],
          mustNotClaim: ['対応済み'],
          expectedOutOfScope: ['管理画面のデザイン'],
        },
      })
      expect(report.issues).toEqual([])
    })

    it('warns about missing facts, questions and out-of-scope items', () => {
      const report = checkSpec(spec(), {
        expectations: {
          mustHaveFacts: ['請求書の印刷'],
          mustAsk: ['対象ブラウザ'],
          expectedOutOfScope: ['モバイルアプリ'],
        },
      })
      expect(report.issues.map((i) => [i.code, i.severity, i.path])).toEqual([
        ['EXPECTED_FACT_MISSING', 'warning', ['expectations', 'mustHaveFacts', 0]],
        ['EXPECTED_QUESTION_MISSING', 'warning', ['expectations', 'mustAsk', 0]],
        ['EXPECTED_OUT_OF_SCOPE_MISSING', 'warning', ['expectations', 'expectedOutOfScope', 0]],
      ])
      expect(report.passed).toBe(true)
    })

    it.each([
      ['300行', '1 ファイルは 3000行 まで扱えるか', false],
      ['120社', '利用している 12社 すべてが対象か', false],
      ['毎週3回手で直している', '利用者は毎回手で直しているか', false],
      ['A4横', 'A4縦でも同じか', false],
      ['ブラウザ', 'どのブラウザで印刷しているか', true],
      ['対象ブラウザ', '対象のブラウザはどれか', true],
      ['週3回', '週3回手で直しているのは誰か', true],
    ])('matches "%s" against "%s": %s', (phrase, question, matched) => {
      const s: Spec = { ...spec(), openQuestions: [{ id: 'Q1', question, blocking: false }] }
      const report = checkSpec(s, { expectations: { mustAsk: [phrase] } })
      expect(codes(report.issues)).toEqual(matched ? [] : ['EXPECTED_QUESTION_MISSING'])
    })

    it('requires the expected related tickets by id and the handoffs outside the acceptance criteria', () => {
      const expectations = {
        expectedRelatedTickets: ['TKT-7'],
        expectedHandoffs: ['ヘルプ記事'],
      }
      const handled: Spec = {
        ...spec(),
        relatedTickets: [{ ticketId: 'TKT-7', relation: 'duplicate', reason: '同じ報告' }],
        handoffs: [{ id: 'HO-1', statement: 'ヘルプ記事に文字コードの選び方を書く' }],
      }
      expect(checkSpec(handled, { expectations }).issues).toEqual([])

      const [first] = handled.acceptanceCriteria
      if (!first) throw new Error('fixture')
      const report = checkSpec(
        {
          ...handled,
          relatedTickets: [{ ticketId: 'TKT-8', relation: 'related', reason: '近い報告' }],
          handoffs: undefined,
          acceptanceCriteria: [{ ...first, then: 'ヘルプ 記事に文字コードの選び方が載る' }],
        },
        { expectations },
      )
      expect(report.issues.map((i) => [i.code, i.severity, i.path])).toEqual([
        ['EXPECTED_HANDOFF_MISSING', 'warning', ['expectations', 'expectedHandoffs', 0]],
        ['EXPECTED_RELATED_TICKET_MISSING', 'error', ['expectations', 'expectedRelatedTickets', 0]],
        ['HANDOFF_IN_ACCEPTANCE_CRITERIA', 'error', ['expectations', 'expectedHandoffs', 0]],
      ])
    })

    it('finds work outside the product in goals and scenarios too', () => {
      const expectations = { expectedHandoffs: ['ヘルプ記事に文字コード'] }
      const handled: Spec = {
        ...spec(),
        handoffs: [{ id: 'HO-1', statement: 'ヘルプ記事に文字コードの選び方を書く' }],
      }
      const inGoal: Spec = {
        ...handled,
        goals: [{ id: 'G9', statement: 'ヘルプ記事に文字コードの選び方が載る' }],
      }
      const inScenario = withDecision(
        handled,
        'BOM 付きで書き出す',
        'ヘルプ 記事に文字コードの選び方が載る',
      )
      expect(checkSpec(handled, { expectations }).issues).toEqual([])
      for (const s of [inGoal, inScenario]) {
        expect(
          checkSpec(s, { expectations, codeFindings: codeFindings() })
            .issues.filter((i) => i.code === 'HANDOFF_IN_ACCEPTANCE_CRITERIA')
            .map((i) => i.path),
        ).toEqual([['expectations', 'expectedHandoffs', 0]])
      }
    })

    it('reports invalid expectations as SCHEMA_INVALID instead of throwing', () => {
      const report = checkSpec(spec(), {
        expectations: { mustAsk: [''] } as never,
      })
      expect(report.issues).toEqual([
        expect.objectContaining({
          code: 'SCHEMA_INVALID',
          severity: 'error',
          path: ['expectations', 'mustAsk', 0],
        }),
      ])
      expect(report.checks.schemaValid).toBe(true)
      expect(report.passed).toBe(false)
    })

    it('fails on forbidden claims in assertive fields only', () => {
      const report = checkSpec(spec(), { expectations: { mustNotClaim: ['日本語の列が元データ'] } })
      expect(report.issues).toEqual([
        expect.objectContaining({ code: 'CLAIM_FORBIDDEN', severity: 'error' }),
      ])
      expect(report.checks.unsupportedClaims).toEqual([
        'the spec claims "日本語の列が元データ", which the dataset forbids',
      ])
      expect(report.passed).toBe(false)
      const outOfScopeOnly = checkSpec(spec(), {
        expectations: { mustNotClaim: ['管理画面のデザイン変更', 'BOM 付与'] },
      })
      expect(outOfScopeOnly.issues).toEqual([])
    })

    it.each<[string, (s: Spec) => Spec]>([
      [
        'a constraint',
        (s: Spec): Spec => ({
          ...s,
          constraints: [
            ...s.constraints,
            { id: 'C2', statement: '申請を自動で承認できるようにする', kind: 'business' },
          ],
        }),
      ],
      [
        "a priority rule's prefer",
        (s: Spec): Spec => ({
          ...s,
          priorityRules: [
            ...s.priorityRules,
            {
              id: 'PR-2',
              when: '確認の手間と処理の速さがぶつかる',
              prefer: '申請を自動で承認する',
              rationale: '利用者の待ち時間を減らすため',
            },
          ],
        }),
      ],
      [
        'the result after the change in the decision table',
        (s: Spec): Spec => withDecision(s, '申請を自動で承認する', 'すぐに結果が分かる'),
      ],
      [
        "a scenario's after",
        (s: Spec): Spec => withDecision(s, '承認の待ち時間を表示する', '申請が自動で承認される'),
      ],
    ])('fails on a forbidden claim slipped into %s', (_where, inject) => {
      const report = checkSpec(inject(spec()), { expectations: { mustNotClaim: ['自動で承認'] } })
      expect(report.issues).toEqual([
        expect.objectContaining({
          code: 'CLAIM_FORBIDDEN',
          severity: 'error',
          path: ['expectations', 'mustNotClaim', 0],
        }),
      ])
      expect(report.passed).toBe(false)
    })

    it('does not treat the current results of the decision table as claims', () => {
      const s = withDecision(spec(), '承認の待ち時間を表示する', 'すぐに結果が分かる')
      const current = s.decisionTable?.map((row) => ({ ...row, current: '申請を自動で承認する' }))
      const report = checkSpec(
        { ...s, decisionTable: current },
        { expectations: { mustNotClaim: ['自動で承認'] } },
      )
      expect(report.issues).toEqual([])
    })

    it('does not treat prohibitions as claims, while the same sentence in constraints still is one', () => {
      const statement = '管理者権限の設定を変えない'
      const expectations = { mustNotClaim: ['管理者権限'] }
      const prohibited: Spec = {
        ...spec(),
        prohibitions: [{ id: 'PH-1', statement, reason: '管理者権限は全員に渡さないと決めたため' }],
      }
      const report = checkSpec(prohibited, { expectations })
      expect(report.issues).toEqual([])
      expect(report.passed).toBe(true)
      const constrained: Spec = {
        ...spec(),
        constraints: [...spec().constraints, { id: 'C2', statement, kind: 'business' }],
      }
      expect(checkSpec(constrained, { expectations }).issues).toEqual([
        expect.objectContaining({
          code: 'CLAIM_FORBIDDEN',
          severity: 'error',
          path: ['expectations', 'mustNotClaim', 0],
        }),
      ])
    })

    it('does not treat risks, out-of-scope items, the conflicts and rationales of priority rules or assumptions awaiting confirmation as claims', () => {
      const s = spec()
      const withNegations: Spec = {
        ...s,
        priorityRules: [
          ...s.priorityRules,
          {
            id: 'PR-2',
            when: '申請を自動で承認するか、1件ずつ確認するか迷う',
            prefer: '1件ずつ確認する',
            rationale: '自動で承認すると誤承認に気づけないため',
          },
        ],
        outOfScope: [
          ...s.outOfScope,
          { id: 'OOS-2', statement: '申請を自動で承認する仕組み', reason: '依頼の範囲外' },
        ],
        risks: [
          ...s.risks,
          {
            id: 'R2',
            statement: '確認しないまま自動で承認される申請が増える恐れがある',
            likelihood: 'medium',
            impact: 'high',
            mitigation: '自動で承認する対象を絞る',
          },
        ],
        assumptions: [
          ...s.assumptions,
          {
            id: 'A2',
            statement: '申請が自動で承認される設定は今はない',
            source: 'inferred',
            riskIfWrong: 'low',
            needsConfirmation: true,
          },
        ],
      }
      const report = checkSpec(withNegations, { expectations: { mustNotClaim: ['自動で承認'] } })
      expect(report.issues).toEqual([])
      const stated: Spec = {
        ...withNegations,
        assumptions: [
          ...withNegations.assumptions,
          {
            id: 'A3',
            statement: '申請は自動で承認してよい',
            source: 'stated_by_customer',
            riskIfWrong: 'high',
            needsConfirmation: false,
          },
        ],
      }
      expect(
        checkSpec(stated, { expectations: { mustNotClaim: ['自動で承認'] } }).issues.map(
          (i) => i.code,
        ),
      ).toEqual(['CLAIM_FORBIDDEN'])
    })
  })
})
