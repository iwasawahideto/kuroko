import { describe, expect, it } from 'vitest'
import { type CritiqueReport, HumanGate, type SpecDraft, type TriageResult } from '../../src'
import {
  approveDraft,
  detectRiskTerms,
  intakeGate,
  isGateBudgetExceeded,
  reviewGate,
} from '../../src/pipeline/gates'
import { canTransition, isTerminal } from '../../src/pipeline/machine'
import { spec, triageResult } from '../fixtures'

const draft = (patch: Partial<SpecDraft> = {}): SpecDraft => {
  const { provenance: _provenance, ...rest } = spec()
  return { ...rest, assumptions: [], openQuestions: [], ...patch }
}

const triage = (patch: Partial<TriageResult> = {}): TriageResult => ({
  ...triageResult(),
  ...patch,
})

const critique = (...severities: ('high' | 'medium' | 'low')[]): CritiqueReport => ({
  schemaVersion: '1',
  findings: severities.map((severity, i) => ({
    id: `CR${i + 1}`,
    aspect: i === 0 ? 'unverifiable' : 'contradiction',
    severity,
    message: `指摘${i + 1}`,
    targetIds: [],
  })),
})

const gate = (candidate: ReturnType<typeof reviewGate>) =>
  HumanGate.parse({ schemaVersion: '1', id: 'g', runId: 'r', ...candidate })

describe('reviewGate', () => {
  it('returns null when the draft can be finalized as it is', () => {
    expect(
      reviewGate({
        draft: draft(),
        triage: triage(),
        critique: critique('medium', 'low'),
        language: 'ja',
      }),
    ).toBeNull()
  })

  it('asks to confirm inferred assumptions and recommends approving', () => {
    const candidate = reviewGate({
      draft: draft({ assumptions: spec().assumptions }),
      triage: triage(),
      critique: critique(),
      language: 'ja',
    })
    expect(gate(candidate)).toMatchObject({
      kind: 'decision',
      blocking: true,
      title: 'Spec 草案の確認',
      contextSummary: '推測の前提（A1）が確認されていない。確定するか差し戻すかを決めてください',
      question: 'この草案で Spec を確定しますか？',
      evidence: ['F1', 'F2'],
      options: [
        {
          id: 'approve',
          label: 'この草案で確定する',
          consequences: '推測の前提（A1）を関係者が確認したものとして確定する',
          recommended: true,
        },
        expect.objectContaining({ id: 'revise', recommended: false }),
      ],
    })
  })

  it('opens a conflict gate that recommends revising when a contradiction remains', () => {
    const candidate = reviewGate({
      draft: draft(),
      triage: triage(),
      critique: critique('high', 'high'),
      language: 'ja',
    })
    expect(gate(candidate)).toMatchObject({
      kind: 'conflict',
      question: 'この草案で Spec を確定しますか？\n- CR1: 指摘1\n- CR2: 指摘2',
      options: [
        expect.objectContaining({
          id: 'approve',
          recommended: false,
          consequences: expect.stringContaining('Spec Critic の指摘は解消しないまま残る'),
        }),
        expect.objectContaining({ id: 'revise', recommended: true }),
      ],
    })
  })

  it('puts medium findings on the gate when the revision for them could not be produced', () => {
    const input = { draft: draft(), triage: triage(), critique: critique('medium', 'low') }
    expect(reviewGate({ ...input, language: 'ja' })).toBeNull()
    expect(gate(reviewGate({ ...input, language: 'ja', revisionFailed: true }))).toMatchObject({
      kind: 'decision',
      contextSummary:
        'Spec Critic の指摘（CR1）を反映した改稿が作れなかった。確定するか差し戻すかを決めてください',
      question: 'この草案で Spec を確定しますか？\n- CR1: 指摘1',
      options: [
        expect.objectContaining({ id: 'approve', recommended: false }),
        expect.objectContaining({ id: 'revise', recommended: true }),
      ],
    })
    expect(
      gate(reviewGate({ ...input, language: 'en', revisionFailed: true })).contextSummary,
    ).toContain('The revision for critic findings CR1 could not be produced')
  })

  it('opens a decision gate for a remaining high finding that is not a contradiction', () => {
    expect(
      reviewGate({ draft: draft(), triage: triage(), critique: critique('high'), language: 'ja' })
        ?.kind,
    ).toBe('decision')
  })

  it('opens a missing_info gate without options for blocking questions, whatever else is wrong', () => {
    const candidate = reviewGate({
      draft: draft({ openQuestions: [{ id: 'Q1', question: '対象ブラウザは？', blocking: true }] }),
      triage: triage({
        confidence: 0.2,
        unknowns: [
          {
            id: 'U9',
            question: '誰が使う？',
            whyItMatters: 'w',
            blocking: true,
            suggestedOptions: [],
          },
        ],
      }),
      critique: critique('high'),
      language: 'ja',
    })
    expect(gate(candidate)).toMatchObject({
      kind: 'missing_info',
      blocking: true,
      options: [],
      question: '次の点を教えてください。\n- Q1: 対象ブラウザは？\n- 誰が使う？',
    })
    expect(candidate?.contextSummary).toContain('未確定事項（Q1）')
    expect(candidate?.contextSummary).toContain('Intake で確認が必要な点が 1 件ある')
  })

  it('opens a risk gate when the change touches billing, auth or personal data', () => {
    const candidate = reviewGate({
      draft: draft({ title: 'パスワード再設定メールが届かない' }),
      triage: triage(),
      critique: critique('high'),
      language: 'ja',
    })
    expect(gate(candidate)).toMatchObject({ kind: 'risk', blocking: true })
    expect(candidate?.contextSummary).toContain('パスワード')
  })

  it.each(['ja', 'en'] as const)('builds a valid gate of every kind in %s', (language) => {
    const cases = [
      {
        draft: draft({ openQuestions: [{ id: 'Q1', question: 'q', blocking: true }] }),
        critique: critique(),
      },
      { draft: draft({ title: 'payment' }), critique: critique() },
      { draft: draft(), critique: critique('medium', 'high') },
      { draft: draft(), critique: critique('high') },
    ]
    expect(cases.map((c) => gate(reviewGate({ ...c, triage: triage(), language })).kind)).toEqual([
      'missing_info',
      'risk',
      'conflict',
      'decision',
    ])
    expect(gate(intakeGate([], language)).kind).toBe('missing_info')
  })

  it('writes English gates for English feedback', () => {
    const candidate = reviewGate({
      draft: draft({ assumptions: spec().assumptions }),
      triage: triage({ confidence: 0.4 }),
      critique: critique(),
      language: 'en',
    })
    expect(gate(candidate)).toMatchObject({
      title: 'Review the draft spec',
      contextSummary:
        'Intake confidence is low (0.4), inferred assumptions A1 are not confirmed. Decide whether to finalize or send it back',
      question: 'Finalize the spec with this draft?',
      options: [
        expect.objectContaining({ label: 'Finalize this draft', recommended: false }),
        expect.objectContaining({ label: 'Send it back for revision', recommended: true }),
      ],
    })
  })
})

describe('detectRiskTerms', () => {
  const terms = (title: string) => detectRiskTerms(draft({ title }), triage())

  it('matches Japanese terms by substring and English terms by stem', () => {
    expect(terms('退会時のデータ削除')).toEqual(['削除', '退会'])
    expect(terms('Add Okta SSO')).toEqual(['sso'])
    expect(terms('We do not need social logins or deleted rows')).toEqual(['delete', 'login'])
    expect(terms('Payments are charged twice and refunded late')).toEqual([
      'charge',
      'payment',
      'refund',
    ])
    expect(terms('Reset passwords after users log in')).toEqual(['login', 'password'])
  })

  it.each([
    ['請求書の送付先と料金', ['請求', '料金']],
    ['解約とクレジットカードの登録', ['解約', 'クレジットカード']],
    ['メールアドレスと電話番号と住所', ['メールアドレス', '電話番号', '住所']],
    ['Change the subscription invoice and credit card', ['subscription', 'invoice', 'credit card']],
    ['Let users cancel their account', ['cancel account']],
    ['Export PII under GDPR as personal data', ['pii', 'gdpr', 'personal data']],
    ['Add OAuth to the admin role', ['oauth', 'role', 'admin']],
    ['Fix auth and authorization', ['auth']],
  ])('picks up the billing, personal data and access vocabulary: %s', (title, expected) => {
    expect(terms(title)).toEqual(expected)
  })

  it('does not take words that only start like a risk term', () => {
    expect(terms('Show the author and the charger on the console')).toEqual([])
  })

  it('looks at the facts as well as the draft', () => {
    const facts = [{ id: 'F1', statement: '請求', evidence: [{ quote: '二重で課金されている' }] }]
    expect(detectRiskTerms(draft(), triage({ facts }))).toEqual(['課金', '請求'])
  })

  it('treats redacted personal data in the facts as a risk', () => {
    const facts = [
      {
        id: 'F1',
        statement: '連絡先',
        evidence: [{ quote: '[EMAIL] か [PHONE] に連絡してほしい' }],
      },
    ]
    expect(detectRiskTerms(draft(), triage({ facts }))).toEqual(['[EMAIL]', '[PHONE]'])
    expect(terms('Mask [CARD] in logs')).toEqual([])
  })

  it('looks at every text field of the draft', () => {
    const base = draft()
    expect(
      detectRiskTerms(
        draft({
          priorityRules: [{ ...base.priorityRules[0], id: 'PR-1', when: '課金と速度がぶつかる' }],
          assumptions: [
            {
              id: 'A1',
              statement: '退会済みの利用者は対象外',
              source: 'inferred',
              riskIfWrong: 'low',
              needsConfirmation: true,
            },
          ],
          openQuestions: [{ id: 'Q1', question: '権限は誰が持つか', blocking: false }],
          risks: [
            {
              id: 'R1',
              statement: 'r',
              likelihood: 'low',
              impact: 'low',
              mitigation: '返金で補う',
            },
          ],
          dependencies: ['決済サービス'],
          testPlan: [{ criterionId: 'AC-1', approach: 'パスワードを変えて確かめる' }],
        } as Partial<SpecDraft>),
        triage(),
      ),
    ).toEqual(['課金', '決済', '返金', '退会', '権限', 'パスワード'])
  })

  it('ignores the out-of-scope list', () => {
    expect(
      detectRiskTerms(
        draft({ outOfScope: [{ id: 'OOS-1', statement: '決済画面', reason: '対象外' }] }),
        triage(),
      ),
    ).toEqual([])
  })
})

describe('intakeGate', () => {
  it('asks the blocking questions as a missing_info gate', () => {
    const candidate = intakeGate(
      [
        {
          id: 'U1',
          question: 'どの画面ですか？',
          whyItMatters: 'w',
          blocking: true,
          suggestedOptions: [],
        },
        {
          id: 'U2',
          question: '頻度は？',
          whyItMatters: 'w',
          blocking: false,
          suggestedOptions: [],
        },
      ],
      'en',
    )
    expect(gate(candidate)).toMatchObject({
      kind: 'missing_info',
      blocking: true,
      options: [],
      title: 'More information is needed to finalize the spec',
      question: 'Please answer the following.\n- どの画面ですか？',
      contextSummary:
        'Intake raised 1 question(s) that must be answered. An answer lets the draft be updated',
    })
  })
})

describe('approveDraft', () => {
  it('marks every assumption that needed confirmation as confirmed by a stakeholder', () => {
    const approved = approveDraft(
      draft({
        assumptions: [
          ...spec().assumptions,
          {
            id: 'A2',
            statement: 's',
            source: 'stated_by_customer',
            riskIfWrong: 'low',
            needsConfirmation: false,
          },
        ],
      }),
    )
    expect(approved.assumptions.map((a) => [a.id, a.source, a.needsConfirmation])).toEqual([
      ['A1', 'stated_by_stakeholder', false],
      ['A2', 'stated_by_customer', false],
    ])
  })
})

describe('gate budget', () => {
  it('is exceeded once the run has used maxHumanGates gates', () => {
    expect(isGateBudgetExceeded(2, 3)).toBe(false)
    expect(isGateBudgetExceeded(3, 3)).toBe(true)
  })
})

describe('state machine', () => {
  it.each([
    ['created', 'intaking', true],
    ['intaking', 'drafting', true],
    ['intaking', 'needs_input', true],
    ['needs_input', 'intaking', true],
    ['drafting', 'critiquing', true],
    ['drafting', 'awaiting_human', true],
    ['drafting', 'finalizing', false],
    ['critiquing', 'drafting', true],
    ['critiquing', 'awaiting_human', true],
    ['critiquing', 'finalizing', true],
    ['awaiting_human', 'finalizing', true],
    ['awaiting_human', 'drafting', true],
    ['finalizing', 'completed', true],
    ['drafting', 'failed', true],
    ['awaiting_human', 'cancelled', true],
    ['intaking', 'finalizing', false],
    ['drafting', 'completed', false],
    ['needs_input', 'drafting', false],
    ['completed', 'failed', false],
    ['cancelled', 'intaking', false],
    ['failed', 'cancelled', false],
  ] as const)('%s → %s is %s', (from, to, allowed) => {
    expect(canTransition(from, to)).toBe(allowed)
  })

  it('knows the terminal states', () => {
    expect(['completed', 'failed', 'cancelled'].every((s) => isTerminal(s as never))).toBe(true)
    expect(isTerminal('awaiting_human')).toBe(false)
  })
})
