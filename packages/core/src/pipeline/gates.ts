import type { OutputLanguage } from '../agents/boundary'
import type {
  CritiqueFinding,
  CritiqueReport,
  HumanGate,
  HumanGateOption,
  SpecDraft,
  TriageResult,
  Unknown,
} from '../contracts'

export const APPROVE_OPTION_ID = 'approve'
export const REVISE_OPTION_ID = 'revise'
export const LOW_CONFIDENCE_THRESHOLD = 0.6

export type GateCandidate = Omit<HumanGate, 'schemaVersion' | 'id' | 'runId'>

const RISK_TERMS = [
  '課金',
  '決済',
  '支払',
  '返金',
  '引き落とし',
  '削除',
  '退会',
  '権限',
  '認証',
  'ログイン',
  'パスワード',
  '個人情報',
  'billing',
  'payment',
  'refund',
  'delete',
  'deletion',
  'permission',
  'permissions',
  'authentication',
  'login',
  'sign in',
  'sign-in',
  'password',
  'sso',
  'single sign-on',
  'personal data',
  'personal information',
]

const ASCII_ONLY = /^[\x20-\x7e]+$/
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const riskMatchers = RISK_TERMS.map((term): [string, (text: string) => boolean] => {
  if (!ASCII_ONLY.test(term)) return [term, (text) => text.includes(term)]
  const pattern = new RegExp(`\\b${escapeRegExp(term)}\\b`)
  return [term, (text) => pattern.test(text)]
})

export const detectRiskTerms = (draft: SpecDraft, triage: TriageResult): string[] => {
  const text = [
    draft.title,
    draft.problemStatement,
    ...draft.goals.map((g) => g.statement),
    ...draft.acceptanceCriteria.flatMap((ac) => [ac.given, ac.when, ac.then]),
    ...draft.constraints.map((c) => c.statement),
    ...draft.affectedAreas,
    ...triage.facts.flatMap((f) => [f.statement, ...f.evidence.map((e) => e.quote)]),
  ]
    .join('\n')
    .normalize('NFKC')
    .toLowerCase()
  return riskMatchers.filter(([, matches]) => matches(text)).map(([term]) => term)
}

type Messages = {
  titles: Record<HumanGate['kind'], string>
  blockingQuestions: (ids: string) => string
  blockingUnknowns: (count: number) => string
  highFindings: (ids: string) => string
  revisionFailed: (ids: string) => string
  lowConfidence: (confidence: number) => string
  unconfirmed: (ids: string) => string
  risk: (terms: string) => string
  answerToProceed: string
  decideToProceed: string
  missingInfoIntro: string
  approveQuestion: string
  approve: string
  approveAsIs: string
  approveAssumptions: (ids: string) => string
  approveWithFindings: string
  revise: string
  reviseConsequences: string
  separator: string
  period: string
  capitalize: (text: string) => string
}

const MESSAGES: Record<OutputLanguage, Messages> = {
  ja: {
    titles: {
      missing_info: 'Spec を確定するための情報が足りません',
      risk: '課金・認証・個人情報・不可逆操作に関わる変更の確認',
      conflict: '要件の矛盾の解消',
      decision: 'Spec 草案の確認',
      scope: '触ってはいけない範囲の確認',
    },
    blockingQuestions: (ids) => `未確定事項（${ids}）が決まっていない`,
    blockingUnknowns: (count) => `Intake で確認が必要な点が ${count} 件ある`,
    highFindings: (ids) => `Spec Critic の重大な指摘（${ids}）が2周で解消しなかった`,
    revisionFailed: (ids) => `Spec Critic の指摘（${ids}）を反映した改稿が作れなかった`,
    lowConfidence: (confidence) => `Intake の確からしさが低い（${confidence}）`,
    unconfirmed: (ids) => `推測の前提（${ids}）が確認されていない`,
    risk: (terms) => `課金・認証・個人情報・不可逆操作に関わる語（${terms}）を含む`,
    answerToProceed: '回答があれば草案を更新できます',
    decideToProceed: '確定するか差し戻すかを決めてください',
    missingInfoIntro: '次の点を教えてください。',
    approveQuestion: 'この草案で Spec を確定しますか？',
    approve: 'この草案で確定する',
    approveAsIs: '現在の草案のまま Spec を確定する',
    approveAssumptions: (ids) => `推測の前提（${ids}）を関係者が確認したものとして確定する`,
    approveWithFindings: 'Spec Critic の指摘は解消しないまま残る',
    revise: '差し戻して作り直す',
    reviseConsequences: '指示をもとに PM が草案を作り直し、もう一度レビューする',
    separator: '、',
    period: '。',
    capitalize: (text) => text,
  },
  en: {
    titles: {
      missing_info: 'More information is needed to finalize the spec',
      risk: 'Confirm a change to billing, auth, personal data or irreversible actions',
      conflict: 'Resolve conflicting requirements',
      decision: 'Review the draft spec',
      scope: 'Confirm what must not be changed',
    },
    blockingQuestions: (ids) => `open questions ${ids} are not answered`,
    blockingUnknowns: (count) => `intake raised ${count} question(s) that must be answered`,
    highFindings: (ids) => `high-severity critic findings ${ids} remain after two rounds`,
    revisionFailed: (ids) => `the revision for critic findings ${ids} could not be produced`,
    lowConfidence: (confidence) => `intake confidence is low (${confidence})`,
    unconfirmed: (ids) => `inferred assumptions ${ids} are not confirmed`,
    risk: (terms) => `it mentions billing, auth, personal data or irreversible actions (${terms})`,
    answerToProceed: 'An answer lets the draft be updated',
    decideToProceed: 'Decide whether to finalize or send it back',
    missingInfoIntro: 'Please answer the following.',
    approveQuestion: 'Finalize the spec with this draft?',
    approve: 'Finalize this draft',
    approveAsIs: 'The current draft becomes the spec as it is',
    approveAssumptions: (ids) => `Assumptions ${ids} are treated as confirmed by a stakeholder`,
    approveWithFindings: 'The critic findings stay unresolved',
    revise: 'Send it back for revision',
    reviseConsequences: 'The PM revises the draft from your instructions and it is reviewed again',
    separator: ', ',
    period: '. ',
    capitalize: (text) => text.charAt(0).toUpperCase() + text.slice(1),
  },
}

const sentence = (m: Messages, parts: readonly string[]): string =>
  m.capitalize(parts.join(m.separator))

const bulletList = (lines: readonly string[]): string => lines.map((line) => `- ${line}`).join('\n')

export const intakeGate = (
  unknowns: readonly Unknown[],
  language: OutputLanguage,
): GateCandidate => {
  const m = MESSAGES[language]
  const questions = unknowns.filter((u) => u.blocking)
  return {
    kind: 'missing_info',
    blocking: true,
    title: m.titles.missing_info,
    contextSummary: `${sentence(m, [m.blockingUnknowns(questions.length)])}${m.period}${m.answerToProceed}`,
    question: `${m.missingInfoIntro}\n${bulletList(questions.map((u) => u.question))}`,
    options: [],
    evidence: [],
  }
}

export interface ReviewGateInput {
  draft: SpecDraft
  triage: TriageResult
  critique: CritiqueReport
  language: OutputLanguage
  revisionFailed?: boolean
}

const ids = (m: Messages, items: readonly { id: string }[]) =>
  items.map((item) => item.id).join(m.separator)

export const reviewGate = ({
  draft,
  triage,
  critique,
  language,
  revisionFailed = false,
}: ReviewGateInput): GateCandidate | null => {
  const m = MESSAGES[language]
  const blockingQuestions = draft.openQuestions.filter((q) => q.blocking)
  const blockingUnknowns = triage.unknowns.filter((u) => u.blocking)
  const unresolved = critique.findings.filter(
    (f) => f.severity === 'high' || (revisionFailed && f.severity === 'medium'),
  )
  const lowConfidence = triage.confidence < LOW_CONFIDENCE_THRESHOLD
  const unconfirmed = draft.assumptions.filter((a) => a.needsConfirmation)
  const riskTerms = detectRiskTerms(draft, triage)

  const reasons = [
    ...(blockingQuestions.length > 0 ? [m.blockingQuestions(ids(m, blockingQuestions))] : []),
    ...(blockingUnknowns.length > 0 ? [m.blockingUnknowns(blockingUnknowns.length)] : []),
    ...(unresolved.length > 0
      ? [(revisionFailed ? m.revisionFailed : m.highFindings)(ids(m, unresolved))]
      : []),
    ...(lowConfidence ? [m.lowConfidence(triage.confidence)] : []),
    ...(unconfirmed.length > 0 ? [m.unconfirmed(ids(m, unconfirmed))] : []),
    ...(riskTerms.length > 0 ? [m.risk(riskTerms.join(m.separator))] : []),
  ]
  if (reasons.length === 0) return null

  const evidence = draft.traceability.factIds
  if (blockingQuestions.length > 0 || blockingUnknowns.length > 0) {
    return {
      kind: 'missing_info',
      blocking: true,
      title: m.titles.missing_info,
      contextSummary: `${sentence(m, reasons)}${m.period}${m.answerToProceed}`,
      question: `${m.missingInfoIntro}\n${bulletList([
        ...blockingQuestions.map((q) => `${q.id}: ${q.question}`),
        ...blockingUnknowns.map((u) => u.question),
      ])}`,
      options: [],
      evidence,
    }
  }

  const kind: HumanGate['kind'] =
    riskTerms.length > 0
      ? 'risk'
      : unresolved.some((f) => f.aspect === 'contradiction')
        ? 'conflict'
        : 'decision'
  const recommendRevise = unresolved.length > 0 || lowConfidence
  const approveConsequences = [
    unconfirmed.length > 0 ? m.approveAssumptions(ids(m, unconfirmed)) : m.approveAsIs,
    ...(unresolved.length > 0 ? [m.approveWithFindings] : []),
  ]
  const options: HumanGateOption[] = [
    {
      id: APPROVE_OPTION_ID,
      label: m.approve,
      consequences: approveConsequences.join(m.period),
      recommended: !recommendRevise,
    },
    {
      id: REVISE_OPTION_ID,
      label: m.revise,
      consequences: m.reviseConsequences,
      recommended: recommendRevise,
    },
  ]
  const findingLines = unresolved.map((f: CritiqueFinding) => `${f.id}: ${f.message}`)
  return {
    kind,
    blocking: true,
    title: m.titles[kind],
    contextSummary: `${sentence(m, reasons)}${m.period}${m.decideToProceed}`,
    question:
      findingLines.length > 0
        ? `${m.approveQuestion}\n${bulletList(findingLines)}`
        : m.approveQuestion,
    options,
    evidence,
  }
}

export const approveDraft = (draft: SpecDraft): SpecDraft => ({
  ...draft,
  assumptions: draft.assumptions.map((assumption) =>
    assumption.needsConfirmation
      ? { ...assumption, source: 'stated_by_stakeholder', needsConfirmation: false }
      : assumption,
  ),
})

export const isGateBudgetExceeded = (gatesSoFar: number, maxHumanGates: number): boolean =>
  gatesSoFar >= maxHumanGates
