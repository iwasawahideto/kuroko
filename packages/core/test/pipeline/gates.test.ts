import { describe, expect, it } from 'vitest'
import { type CritiqueReport, HumanGate, type SpecDraft, type TriageResult } from '../../src'
import {
  approveDraft,
  checkGateQuality,
  detectMissingTargets,
  detectRiskTerms,
  detectScopeTerms,
  type GateCandidate,
  intakeGate,
  isGateBudgetExceeded,
  isPastDeadline,
  isRequesterGate,
  resolveUnknowns,
  reviewGate,
  withTimeout,
} from '../../src/pipeline/gates'
import { autoApprove } from '../../src/testing'
import { provisionalAnswer, requesterSpec, spec, triageResult } from '../fixtures'
import { codeWordsIn } from '../helpers'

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
        expect.objectContaining({ id: 'revise', recommended: false, input: 'optional' }),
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

  it('looks at the statement and reason of prohibitions, even when they are negative', () => {
    expect(
      detectRiskTerms(
        draft({
          prohibitions: [
            { id: 'PH-1', statement: '課金の設定を変えない' },
            { id: 'PH-2', statement: '既存の列を消さない', reason: '権限のない利用者も見るため' },
          ],
        }),
        triage(),
      ),
    ).toEqual(['課金', '権限'])
    expect(detectRiskTerms(draft({ prohibitions: [] }), triage())).toEqual([])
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
  const withConfirmed = () =>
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
    })

  it('marks every assumption that needed confirmation as confirmed by a stakeholder', () => {
    const approved = approveDraft(withConfirmed(), { auto: false })
    expect(approved.assumptions.map((a) => [a.id, a.source, a.needsConfirmation])).toEqual([
      ['A1', 'stated_by_stakeholder', false],
      ['A2', 'stated_by_customer', false],
    ])
  })

  it('keeps the source of an assumption when the approval was automatic', () => {
    const approved = approveDraft(withConfirmed(), { auto: true })
    expect(approved.assumptions.map((a) => [a.id, a.source, a.needsConfirmation])).toEqual([
      ['A1', spec().assumptions[0]?.source, false],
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

const unknown = (id: string, blocking: boolean, suggestedOptions: string[] = []) => ({
  id,
  question: `${id} の問い`,
  whyItMatters: 'w',
  blocking,
  suggestedOptions,
})

const highInferred = {
  id: 'A2',
  statement: '対象は管理者だけである',
  source: 'inferred' as const,
  riskIfWrong: 'high' as const,
  needsConfirmation: true,
}

describe('reviewGate: the stop conditions of §7.1', () => {
  it('#1 offers the directions of a split as options without recommending one', () => {
    const candidate = reviewGate({
      draft: draft({ openQuestions: [{ id: 'Q1', question: 'どちら？', blocking: true }] }),
      triage: triage({ unknowns: [unknown('U1', true, ['メール', 'アプリ内', 'メール'])] }),
      critique: critique(),
      language: 'ja',
    })
    expect(gate(candidate)).toMatchObject({
      kind: 'decision',
      blocking: true,
      title: '方針の選択',
      question: 'U1 の問い',
      options: [
        {
          id: 'branch:U1:1',
          label: 'メール',
          consequences: '「メール」を前提に PM が草案を作り直し、もう一度レビューする',
          recommended: false,
        },
        {
          id: 'branch:U1:2',
          label: 'アプリ内',
          consequences: expect.any(String),
          recommended: false,
        },
      ],
    })
    expect(candidate?.contextSummary).toContain('方針が分かれていて')
  })

  it('#1 falls back to a free answer when a split has more choices than a gate can show', () => {
    const candidate = reviewGate({
      draft: draft(),
      triage: triage({ unknowns: [unknown('U1', true, ['a', 'b', 'c', 'd', 'e'])] }),
      critique: critique(),
      language: 'ja',
    })
    expect(candidate).toMatchObject({ kind: 'missing_info', options: [] })
  })

  it('#2 asks to confirm an inferred high-risk assumption without recommending approval', () => {
    const candidate = reviewGate({
      draft: draft({ assumptions: [highInferred] }),
      triage: triage(),
      critique: critique(),
      language: 'ja',
    })
    expect(gate(candidate)).toMatchObject({
      kind: 'missing_info',
      blocking: true,
      options: [
        expect.objectContaining({ id: 'approve', recommended: false }),
        expect.objectContaining({ id: 'revise', recommended: false }),
      ],
    })
    expect(candidate?.contextSummary).toContain('原文にない前提（A2）が外れると要件が崩れる')
    expect(candidate?.options[0]?.consequences).toContain('A2')
  })

  it('#4 opens a scope gate when the draft would change existing behavior', () => {
    const candidate = reviewGate({
      draft: draft({
        risks: [
          {
            id: 'R9',
            statement: '既存 API のレスポンス形式を変更する',
            likelihood: 'medium',
            impact: 'high',
          },
        ],
      }),
      triage: triage(),
      critique: critique(),
      language: 'ja',
    })
    expect(gate(candidate)).toMatchObject({
      kind: 'scope',
      title: '触ってはいけない範囲の確認',
      options: [
        expect.objectContaining({ id: 'approve', recommended: false }),
        expect.objectContaining({ id: 'revise', recommended: false }),
      ],
    })
  })

  it('#4 does not open a scope gate for a prohibition not to change existing behavior', () => {
    const prohibited = draft({
      prohibitions: [
        {
          id: 'PH-1',
          statement: '既存の API のレスポンス形式を変えない',
          reason: '既存の連携先が今の形式を前提にしているため',
        },
      ],
    })
    expect(detectScopeTerms(prohibited)).toEqual([])
    expect(
      reviewGate({ draft: prohibited, triage: triage(), critique: critique(), language: 'ja' }),
    ).toBeNull()
  })

  it('#4 treats an unresolved scope-creep finding as a scope question and recommends revising', () => {
    const report: CritiqueReport = {
      schemaVersion: '1',
      findings: [
        { id: 'CR1', aspect: 'scope_creep', severity: 'high', message: '要望外', targetIds: [] },
      ],
    }
    const candidate = reviewGate({
      draft: draft(),
      triage: triage(),
      critique: report,
      language: 'en',
    })
    expect(candidate?.kind).toBe('scope')
    expect(candidate?.options.find((o) => o.recommended)?.id).toBe('revise')
  })

  it('#7 opens a non-blocking gate for a missing numeric target and recommends going on without it', () => {
    const vague = draft({ goals: [{ id: 'G1', statement: '承認にかかる時間を短くする' }] })
    const candidate = reviewGate({
      draft: vague,
      triage: triage(),
      critique: critique(),
      language: 'ja',
    })
    expect(gate(candidate)).toMatchObject({
      kind: 'missing_info',
      blocking: false,
      options: [
        expect.objectContaining({
          id: 'approve',
          label: '目標値なしで確定する',
          recommended: true,
        }),
        expect.objectContaining({ id: 'revise', recommended: false }),
      ],
    })
    expect(
      reviewGate({
        draft: vague,
        triage: triage(),
        critique: critique(),
        language: 'ja',
        allowNonBlocking: false,
      }),
    ).toBeNull()
    const withUnconfirmed = reviewGate({
      draft: { ...vague, assumptions: spec().assumptions },
      triage: triage(),
      critique: critique(),
      language: 'ja',
    })
    expect(withUnconfirmed).toMatchObject({ kind: 'decision', blocking: true })
    expect(withUnconfirmed?.contextSummary).toContain('目標（G1）に数値の目標値が原文になく')
  })

  it('orders the kinds: split, missing information, risk, conflict, assumption, scope, decision', () => {
    const scopeRisk = {
      id: 'R9',
      statement: 'breaking change to the API',
      likelihood: 'low' as const,
      impact: 'low' as const,
    }
    const kindOf = (d: SpecDraft, t: TriageResult, c: CritiqueReport) =>
      reviewGate({ draft: d, triage: t, critique: c, language: 'en' })?.kind
    const everything = draft({
      title: 'payment',
      assumptions: [highInferred],
      risks: [scopeRisk],
      openQuestions: [{ id: 'Q1', question: 'q', blocking: true }],
    })
    expect(
      kindOf(
        everything,
        triage({ unknowns: [unknown('U1', true, ['a', 'b'])] }),
        critique('high', 'high'),
      ),
    ).toBe('decision')
    expect(kindOf(everything, triage(), critique('high', 'high'))).toBe('missing_info')
    const noQuestions = { ...everything, openQuestions: [] }
    expect(kindOf(noQuestions, triage(), critique('high', 'high'))).toBe('risk')
    const noRisk = { ...noQuestions, title: 'export' }
    expect(kindOf(noRisk, triage(), critique('high', 'high'))).toBe('conflict')
    expect(kindOf(noRisk, triage(), critique())).toBe('missing_info')
    expect(kindOf({ ...noRisk, assumptions: [] }, triage(), critique())).toBe('scope')
    expect(kindOf({ ...noRisk, assumptions: [], risks: [] }, triage(), critique('high'))).toBe(
      'decision',
    )
  })
})

describe('reviewGate: the requester gate', () => {
  const requesterDraft = (patch: Partial<SpecDraft> = {}): SpecDraft => {
    const { provenance: _provenance, ...rest } = requesterSpec()
    return { ...rest, ...patch }
  }
  const open = (d: SpecDraft, patch: { critique?: CritiqueReport; confidence?: number } = {}) =>
    reviewGate({
      draft: d,
      triage: triage(patch.confidence === undefined ? {} : { confidence: patch.confidence }),
      critique: patch.critique ?? critique(),
      language: 'ja',
      hasCodeFindings: true,
    })

  it('asks the requester to take the provisional answers or correct rows, recommending OK', () => {
    const candidate = open(requesterDraft())
    expect(gate(candidate)).toEqual({
      schemaVersion: '1',
      id: 'g',
      runId: 'r',
      kind: 'decision',
      blocking: true,
      title: '起票者への確認（場面ごとの見え方と決めてほしいこと）',
      contextSummary:
        '仕様の分かれ目が 1 件あり、一番小さく作れる案を推す案（仮）にして草案を書いた。確認の文面を起票者に送り、返事を選んでください',
      question:
        '起票者の返事はどちらですか？（行の番号は場面ごとの見え方の並び順で、1 は最初の見え方）',
      options: [
        {
          id: 'approve',
          label: '推す案のまま OK',
          consequences: '推す案を起票者の決定として仕様に入れ、確定する',
          recommended: true,
        },
        {
          id: 'revise_rows',
          label: '行の番号で直す',
          consequences:
            '直した草案を送ると、直した行だけをもう一度確かめ、ほかは推す案で決まる。直し方を添えて選ぶと、草案を作り直してもう一度確かめる',
          recommended: false,
          input: 'required',
        },
      ],
      evidence: ['F1', 'F2'],
    })
    expect(isRequesterGate(gate(candidate))).toBe(true)
    expect(isRequesterGate(gate(open(draft({ assumptions: spec().assumptions }))))).toBe(false)
  })

  it.each(['ja', 'en'] as const)('shows no code words on the gate in %s', (language) => {
    const candidate = reviewGate({
      draft: requesterDraft({ title: 'payment' }),
      triage: triage(),
      critique: critique(),
      language,
      hasCodeFindings: true,
    })
    if (!candidate) throw new Error('no gate')
    const { evidence: _evidence, ...shown } = candidate
    expect(
      codeWordsIn(JSON.stringify(shown.options.map((o) => [o.label, o.consequences]))),
    ).toEqual([])
    expect(codeWordsIn([shown.title, shown.contextSummary, shown.question].join('\n'))).toEqual([])
  })

  it('becomes a risk gate, never decided automatically, when the change touches billing or auth', () => {
    const candidate = open(requesterDraft({ title: '請求の権限がある人にボタンを出す' }))
    expect(gate(candidate)).toMatchObject({
      kind: 'risk',
      title: '起票者への確認（場面ごとの見え方と決めてほしいこと）',
    })
    expect(candidate?.contextSummary).toContain(
      '課金・認証・個人情報・不可逆操作に関わる語（請求、権限）を含む',
    )
    expect(
      withTimeout(candidate as GateCandidate, new Date(0), {
        afterMs: 1,
        defaultOnTimeout: 'recommended',
      }).defaultOnTimeout,
    ).toBeUndefined()
  })

  it('is never decided automatically, even when no inferred assumption is left to confirm', async () => {
    const candidate = gate(open(requesterDraft()))
    const confirmed = approveDraft(requesterDraft(), { auto: false })
    expect(
      withTimeout(
        candidate,
        new Date(0),
        { afterMs: 1, defaultOnTimeout: 'recommended' },
        confirmed,
      ).defaultOnTimeout,
    ).toBeUndefined()
    expect(await autoApprove()(candidate, { runId: 'r', draft: confirmed })).toBeUndefined()
    expect(checkGateQuality({ ...candidate, defaultOnTimeout: { optionId: 'approve' } })).toEqual([
      'a requester gate must not be decided automatically',
    ])
  })

  it('adds the missing numeric targets to the reasons without their ids', () => {
    const candidate = open(
      requesterDraft({ goals: [{ id: 'G1', statement: '書き出しの待ち時間を短くする' }] }),
    )
    expect(candidate?.contextSummary).toBe(
      '仕様の分かれ目が 1 件あり、一番小さく作れる案を推す案（仮）にして草案を書いた、数値の目標値が原文にない目標が 1 件あり、完了条件を数値で確かめられない。確認の文面を起票者に送り、返事を選んでください',
    )
  })

  it('does not recommend finalizing provisional answers that the usual gate would settle without the requester', () => {
    const answer = provisionalAnswer()
    const inferred = {
      id: 'A1',
      statement: '影響を受けるのは書き出しの画面だけである',
      source: 'inferred' as const,
      riskIfWrong: 'medium' as const,
      needsConfirmation: true,
    }
    const usual = gate(open(requesterDraft({ assumptions: [inferred, answer] })))
    expect(isRequesterGate(usual)).toBe(false)
    expect(usual.contextSummary).toBe(
      '推測の前提（A1、A2）が確認されていない。推す案（仮）の前提（A2）は起票者が決める。ほかの前提や指摘を片づけると起票者への確認に進む。確定するか差し戻すかを決めてください',
    )
    expect(usual.options.map((o) => [o.id, o.recommended])).toEqual([
      ['approve', false],
      ['revise', false],
    ])
    expect(usual.options[0]?.consequences).toBe(
      '推測の前提（A1、A2）を関係者が確認したものとして確定する。推す案（仮）も起票者に聞かずに確定する',
    )
    const notInferred = gate(
      open(requesterDraft({ assumptions: [{ ...answer, source: 'default' }] })),
    )
    expect(isRequesterGate(notInferred)).toBe(false)
    expect(notInferred.options.some((o) => o.recommended)).toBe(false)
  })

  it('is not opened without code findings, so runs without them open the gates they opened before', () => {
    const withoutFindings = reviewGate({
      draft: requesterDraft(),
      triage: triage(),
      critique: critique(),
      language: 'ja',
    })
    expect(withoutFindings).toMatchObject({ kind: 'decision', title: 'Spec 草案の確認' })
    expect(isRequesterGate(gate(withoutFindings))).toBe(false)
  })

  it('leaves the draft to the usual gates while it is not ready for the requester', () => {
    const answer = provisionalAnswer()
    const many = requesterDraft({
      assumptions: ['A2', 'A3', 'A4', 'A5'].map((id) => ({ ...answer, id })),
    })
    const plain = requesterDraft({ assumptions: [answer, ...spec().assumptions] })
    const asked = requesterDraft({
      openQuestions: [{ id: 'Q1', question: 'q', blocking: true }],
    })
    expect(open(many)?.title).toBe('Spec 草案の確認')
    expect(open(plain)?.title).toBe('Spec 草案の確認')
    expect(open(asked)?.kind).toBe('missing_info')
    expect(open(requesterDraft(), { critique: critique('high') })?.title).toBe('Spec 草案の確認')
    expect(open(requesterDraft(), { confidence: 0.1 })?.title).toBe('Spec 草案の確認')
    expect(
      open(
        requesterDraft({
          assumptions: [
            { ...answer, ...{ needsConfirmation: false, source: 'stated_by_stakeholder' } },
          ],
        }),
      ),
    ).toBeNull()
  })
})

describe('detectScopeTerms', () => {
  const terms = (patch: Partial<SpecDraft>) => detectScopeTerms(draft(patch))

  it('finds changes to existing behavior in Japanese and English', () => {
    expect(terms({ affectedAreas: ['既存の仕様を置き換える'] })).toEqual(['既存の挙動の変更'])
    expect(terms({ problemStatement: '後方互換が崩れる' })).toEqual(['互換性'])
    expect(terms({ dependencies: ['破壊的な変更を含む'] })).toEqual(['破壊的変更'])
    expect(terms({ title: 'Breaking change: replace the existing response schema' })).toEqual([
      'breaking change',
      'change existing',
      'response format',
    ])
    expect(
      terms({ testPlan: [{ criterionId: 'AC-1', approach: 'Existing endpoints are modified' }] }),
    ).toEqual(['existing behavior change'])
    expect(
      terms({
        risks: [{ id: 'R1', statement: 'backwards-compatible?', likelihood: 'low', impact: 'low' }],
      }),
    ).toEqual(['backward compatibility'])
  })

  it('ignores the fields that state the boundary', () => {
    expect(
      terms({
        constraints: [
          { id: 'C1', statement: '既存 API のレスポンス形式を変えない', kind: 'technical' },
        ],
        outOfScope: [{ id: 'OOS-1', statement: '既存の仕様の変更', reason: 'r' }],
        priorityRules: [
          {
            id: 'PR-1',
            when: '既存の挙動とぶつかる',
            prefer: '既存の挙動を変えない',
            rationale: 'r',
          },
        ],
      }),
    ).toEqual([])
  })
})

describe('detectMissingTargets', () => {
  it('finds goals that ask to improve something without a metric', () => {
    const goals = [
      { id: 'G1', statement: '待ち時間を短縮する' },
      { id: 'G2', statement: 'Reduce failed exports' },
      { id: 'G3', statement: 'CSV を出力できる' },
    ]
    expect(detectMissingTargets(draft({ goals }))).toEqual(['G1', 'G2'])
  })

  it('does not ask when an acceptance criterion already has a metric', () => {
    const base = draft({ goals: [{ id: 'G1', statement: 'Improve the export' }] })
    const [ac] = base.acceptanceCriteria
    if (!ac) throw new Error('fixture')
    const metric = {
      ...ac,
      verification: 'metric' as const,
      metric: { name: 'm', target: 3, window: 'w' },
    }
    expect(detectMissingTargets({ ...base, acceptanceCriteria: [metric] })).toEqual([])
  })
})

describe('resolveUnknowns', () => {
  const t = triage({
    unknowns: [unknown('U1', true), unknown('U2', true, ['a', 'b']), unknown('U3', false)],
  })

  it('treats every blocking question as answered by a blocking missing_info gate', () => {
    const { triage: next, resolved } = resolveUnknowns(t, {
      kind: 'missing_info',
      blocking: true,
      options: [],
    })
    expect(resolved).toEqual(['U1', 'U2'])
    expect(next.unknowns.map((u) => u.blocking)).toEqual([false, false, false])
  })

  it('treats only the split as answered by a direction gate', () => {
    const candidate = reviewGate({
      draft: draft(),
      triage: t,
      critique: critique(),
      language: 'ja',
    })
    if (!candidate) throw new Error('no gate')
    const { triage: next, resolved } = resolveUnknowns(t, candidate)
    expect(resolved).toEqual(['U2'])
    expect(next.unknowns.map((u) => u.blocking)).toEqual([true, false, false])
  })

  it('leaves the questions alone for other gates', () => {
    const candidate = reviewGate({
      draft: draft(),
      triage: triage(),
      critique: critique('high'),
      language: 'ja',
    })
    if (!candidate) throw new Error('no gate')
    expect(resolveUnknowns(t, candidate)).toEqual({ triage: t, resolved: [] })
    expect(
      resolveUnknowns(t, { kind: 'missing_info', blocking: false, options: [] }).resolved,
    ).toEqual([])
  })
})

describe('gate deadlines', () => {
  const now = new Date('2026-12-15T00:00:00Z')
  const decision = () =>
    reviewGate({
      draft: draft({ assumptions: spec().assumptions }),
      triage: triage(),
      critique: critique(),
      language: 'ja',
    }) as GateCandidate
  const risk = () =>
    reviewGate({
      draft: draft({ title: 'payment' }),
      triage: triage(),
      critique: critique(),
      language: 'ja',
    }) as GateCandidate

  it('adds a deadline, and the recommended option as the default only when asked', () => {
    expect(withTimeout(decision(), now, undefined)).toEqual(decision())
    expect(withTimeout(decision(), now, { afterMs: 1_000 })).toMatchObject({
      deadlineAt: '2026-12-15T00:00:01.000Z',
    })
    expect(withTimeout(decision(), now, { afterMs: 1_000 }).defaultOnTimeout).toBeUndefined()
    expect(
      withTimeout(decision(), now, { afterMs: 1_000, defaultOnTimeout: 'recommended' })
        .defaultOnTimeout,
    ).toEqual({ optionId: 'approve' })
  })

  it('never adds a default to a risk gate or a gate without a recommendation', () => {
    const timeout = { afterMs: 1_000, defaultOnTimeout: 'recommended' as const }
    expect(withTimeout(risk(), now, timeout).defaultOnTimeout).toBeUndefined()
    expect(withTimeout(intakeGate([], 'ja'), now, timeout).defaultOnTimeout).toBeUndefined()
  })

  it('goes on with the recommendation of a non-blocking gate when it times out, even unasked', () => {
    const vague = draft({ goals: [{ id: 'G1', statement: '承認にかかる時間を短くする' }] })
    const candidate = reviewGate({
      draft: vague,
      triage: triage(),
      critique: critique(),
      language: 'ja',
    })
    if (!candidate) throw new Error('no gate')
    expect(withTimeout(candidate, now, { afterMs: 1_000 }, vague).defaultOnTimeout).toEqual({
      optionId: 'approve',
    })
  })

  it('does not approve automatically when an inferred assumption still needs a human', () => {
    const timeout = { afterMs: 1_000, defaultOnTimeout: 'recommended' as const }
    const withInferred = draft({ assumptions: spec().assumptions })
    expect(withTimeout(decision(), now, timeout, withInferred).defaultOnTimeout).toBeUndefined()
    const stated = draft({
      assumptions: spec().assumptions.map((a) => ({ ...a, source: 'stated_by_customer' as const })),
    })
    expect(withTimeout(decision(), now, timeout, stated).defaultOnTimeout).toEqual({
      optionId: 'approve',
    })
  })

  it('is past the deadline only after it', () => {
    const gate = { deadlineAt: '2026-12-15T00:00:01.000Z' }
    expect(isPastDeadline(gate, new Date('2026-12-15T00:00:01.000Z'))).toBe(false)
    expect(isPastDeadline(gate, new Date('2026-12-15T00:00:01.001Z'))).toBe(true)
    expect(isPastDeadline({}, new Date('2999-01-01T00:00:00Z'))).toBe(false)
  })
})

describe('gate quality (§7.3)', () => {
  const allGates = (language: 'ja' | 'en'): GateCandidate[] => {
    const scopeRisk = {
      id: 'R9',
      statement: 'breaking change',
      likelihood: 'low' as const,
      impact: 'low' as const,
    }
    const inputs: [SpecDraft, TriageResult, CritiqueReport, boolean?][] = [
      [
        draft({ openQuestions: [{ id: 'Q1', question: 'q', blocking: true }] }),
        triage(),
        critique(),
      ],
      [draft(), triage({ unknowns: [unknown('U1', true, ['a', 'b', 'c', 'd'])] }), critique()],
      [draft({ title: 'payment' }), triage(), critique()],
      [draft(), triage(), critique('medium', 'high')],
      [draft({ assumptions: [highInferred] }), triage(), critique()],
      [draft({ risks: [scopeRisk] }), triage(), critique()],
      [draft(), triage(), critique('high')],
      [draft(), triage({ confidence: 0.1 }), critique()],
      [draft(), triage(), critique('medium'), true],
      [draft({ assumptions: spec().assumptions }), triage(), critique()],
      [draft({ goals: [{ id: 'G1', statement: 'Reduce the time' }] }), triage(), critique()],
    ]
    const candidates = inputs.map(([d, t, c, revisionFailed]) =>
      reviewGate({
        draft: d,
        triage: t,
        critique: c,
        language,
        revisionFailed: revisionFailed ?? false,
      }),
    )
    const { provenance: _provenance, ...requester } = requesterSpec()
    candidates.push(
      reviewGate({
        draft: requester,
        triage: triage(),
        critique: critique(),
        language,
        hasCodeFindings: true,
      }),
    )
    return [
      ...candidates.filter((c): c is GateCandidate => c !== null),
      intakeGate([unknown('U1', true)], language),
    ]
  }

  it.each(['ja', 'en'] as const)('holds for every gate the pipeline opens in %s', (language) => {
    const gates = allGates(language)
    expect(new Set(gates.map((g) => g.kind))).toEqual(
      new Set(['missing_info', 'decision', 'risk', 'conflict', 'scope']),
    )
    expect(gates).toHaveLength(13)
    expect(gates.filter(isRequesterGate)).toHaveLength(1)
    for (const candidate of gates) {
      expect(checkGateQuality(candidate), candidate.title).toEqual([])
      expect(
        checkGateQuality(
          withTimeout(candidate, new Date(0), { afterMs: 1, defaultOnTimeout: 'recommended' }),
        ),
      ).toEqual([])
      gate(candidate)
      if (candidate.kind !== 'missing_info' || candidate.options.length > 0) {
        expect(candidate.options.length).toBeGreaterThanOrEqual(2)
        expect(candidate.options.length).toBeLessThanOrEqual(4)
      }
      expect(candidate.options.filter((o) => o.recommended).length).toBeLessThanOrEqual(1)
      expect(candidate.options.every((o) => o.consequences.length > 0)).toBe(true)
      expect(candidate.contextSummary.split('\n').length).toBeLessThanOrEqual(3)
      if (candidate.kind === 'risk') expect(candidate.blocking).toBe(true)
    }
  })

  it('reports every way a gate can fall short that the schema does not catch', () => {
    const option = (id: string, recommended = false) => ({
      id,
      label: id,
      consequences: 'c',
      recommended,
    })
    const base: GateCandidate = {
      kind: 'decision',
      blocking: true,
      title: 't',
      contextSummary: 's',
      question: 'q',
      options: [option('a'), option('b')],
      evidence: [],
    }
    expect(checkGateQuality(base)).toEqual([])
    expect(
      checkGateQuality({ ...base, title: ' ', contextSummary: '1\n2\n3\n4', question: ' ' }),
    ).toEqual(['title is empty', 'question is empty', 'contextSummary must be 1-3 lines'])
    expect(checkGateQuality({ ...base, kind: 'missing_info', options: [option('a')] })).toEqual([
      'missing_info gate has 1 option; it needs 0 or 2-4',
    ])
    expect(checkGateQuality({ ...base, kind: 'missing_info', options: [] })).toEqual([])
    expect(
      checkGateQuality({
        ...base,
        options: [option('a'), { id: 'b', label: 'b', consequences: ' ', recommended: false }],
      }),
    ).toEqual(['option b has no consequences'])
    expect(
      checkGateQuality({ ...base, kind: 'risk', defaultOnTimeout: { optionId: 'a' } }),
    ).toEqual(['a risk gate must not be decided automatically'])
  })

  it('never recommends an option that needs a comment', () => {
    const candidate = reviewGate({
      draft: draft(),
      triage: triage(),
      critique: critique('high'),
      language: 'ja',
    })
    if (!candidate) throw new Error('no gate')
    expect(checkGateQuality(candidate)).toEqual([])
    const options = candidate.options.map((o) => ({ ...o, input: 'required' as const }))
    expect(checkGateQuality({ ...candidate, options })).toEqual([
      'option revise needs a comment, so it must not be recommended',
    ])
  })

  it('leaves the rest to the HumanGate schema', () => {
    const gate = {
      schemaVersion: '1',
      id: 'g',
      runId: 'r',
      kind: 'risk',
      blocking: false,
      title: 't',
      contextSummary: 's',
      question: 'q',
      options: [
        { id: 'a', label: 'a', consequences: 'c', recommended: true },
        { id: 'a', label: 'b', consequences: 'c', recommended: true },
      ],
      defaultOnTimeout: { optionId: 'z' },
    }
    const parsed = HumanGate.safeParse(gate)
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues.map((i) => i.message)).toEqual(
      expect.arrayContaining([
        'At most one option can be recommended',
        'defaultOnTimeout refers to unknown option "z"',
        'A risk gate must be blocking',
      ]),
    )
    expect(
      HumanGate.safeParse({
        ...gate,
        kind: 'decision',
        blocking: true,
        options: [gate.options[0]],
        defaultOnTimeout: undefined,
      }).success,
    ).toBe(false)
  })
})
