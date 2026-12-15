import type { OutputLanguage } from '../agents/boundary'
import type {
  Assumption,
  CritiqueFinding,
  CritiqueReport,
  HumanGate,
  HumanGateOption,
  Resolution,
  SpecDraft,
  TriageResult,
  Unknown,
} from '../contracts'
import { HUMAN_GATE_MAX_OPTIONS, HUMAN_GATE_MIN_OPTIONS } from '../contracts/limits'
import { REDACTION_LABELS } from '../privacy/redactor'

export const APPROVE_OPTION_ID = 'approve'
export const REVISE_OPTION_ID = 'revise'
export const REVISE_ROWS_OPTION_ID = 'revise_rows'
export const RESOLVE_OPTION_ID = 'resolve'
export const PROCEED_OPTION_ID = 'proceed'
export const REQUESTER_MAX_DECISIONS = 3
export const LOW_CONFIDENCE_THRESHOLD = 0.6

export type GateCandidate = Omit<HumanGate, 'schemaVersion' | 'id' | 'runId'>

export interface GateTimeoutConfig {
  /** ゲートを開いてから回答期限（deadlineAt）までのミリ秒 */
  afterMs: number
  /** 期限切れで推奨の選択肢を自動で選ぶ。risk ゲート・推奨のないゲート・推測の前提の確認が要る approve では選ばず failed（gate_timeout）にする */
  defaultOnTimeout?: 'recommended'
}

const JA_RISK_TERMS = [
  '課金',
  '決済',
  '支払',
  '返金',
  '引き落とし',
  '請求',
  '解約',
  '料金',
  'クレジットカード',
  '削除',
  '退会',
  '権限',
  '認証',
  'ログイン',
  'パスワード',
  '個人情報',
  'メールアドレス',
  '電話番号',
  '住所',
]

const EN_RISK_PATTERNS: readonly (readonly [string, RegExp])[] = [
  ['billing', /\bbilling\b/],
  ['charge', /\bcharg(?:e|ed|es|ing)\b/],
  ['subscription', /\bsubscriptions?\b/],
  ['invoice', /\binvoic\w*/],
  ['credit card', /\bcredit[- ]?cards?\b/],
  ['payment', /\bpayments?\b/],
  ['refund', /\brefund\w*/],
  [
    'cancel account',
    /\bcancel\w*\s+(?:(?:my|our|the|your|their|an?)\s+)?accounts?\b|\baccount\s+cancel\w*/,
  ],
  ['delete', /\bdelet\w*/],
  ['pii', /\bpii\b/],
  ['gdpr', /\bgdpr\b/],
  ['personal data', /\bpersonal\s+(?:data|information)\b/],
  ['oauth', /\boauth\w*/],
  ['auth', /\bauth(?:n|z|enticat\w*|oriz\w*)?\b/],
  ['role', /\broles?\b/],
  ['admin', /\badmin\w*/],
  ['permission', /\bpermissions?\b/],
  ['login', /\blog-?ins?\b|\blog\s+in\b/],
  ['sign-in', /\bsign[- ]?ins?\b/],
  ['password', /\bpasswords?\b/],
  ['sso', /\bsso\b|\bsingle\s+sign-on\b/],
]

const REDACTED = Object.values(REDACTION_LABELS)

const draftTexts = (draft: SpecDraft): string[] => [
  draft.title,
  draft.problemStatement,
  ...draft.goals.map((g) => g.statement),
  ...[...(draft.decisionTable ?? []), ...(draft.scenarios ?? [])].flatMap((item) =>
    item.after === undefined ? [] : [item.after],
  ),
  ...draft.acceptanceCriteria.flatMap((ac) => [
    ac.given,
    ac.when,
    ac.then,
    ...(ac.metric ? [ac.metric.name, ac.metric.window] : []),
  ]),
  ...draft.constraints.map((c) => c.statement),
  ...(draft.prohibitions ?? []).flatMap((p) => [p.statement, ...(p.reason ? [p.reason] : [])]),
  ...draft.affectedAreas,
  ...draft.priorityRules.flatMap((r) => [r.when, r.prefer, r.rationale]),
  ...draft.assumptions.map((a) => a.statement),
  ...draft.openQuestions.flatMap((q) => [q.question, ...(q.owner ? [q.owner] : [])]),
  ...draft.risks.flatMap((r) => [r.statement, ...(r.mitigation ? [r.mitigation] : [])]),
  ...draft.dependencies,
  ...draft.testPlan.map((t) => t.approach),
]

export const detectRiskTerms = (draft: SpecDraft, triage: TriageResult): string[] => {
  const factTexts = triage.facts.flatMap((f) => [f.statement, ...f.evidence.map((e) => e.quote)])
  const text = [...draftTexts(draft), ...factTexts].join('\n').normalize('NFKC').toLowerCase()
  const facts = factTexts.join('\n')
  return [
    ...JA_RISK_TERMS.filter((term) => text.includes(term)),
    ...EN_RISK_PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([label]) => label),
    ...REDACTED.filter((label) => facts.includes(label)),
  ]
}

const JA_SCOPE_PATTERNS: readonly (readonly [string, RegExp])[] = [
  [
    '既存の挙動の変更',
    /既存の?\s*(?:挙動|動作|仕様|api|レスポンス|エンドポイント|データ)[^。\n]*?(?:変更|変え|変わ|廃止|置き換|置換)/,
  ],
  ['互換性', /後方互換|互換性/],
  ['破壊的変更', /破壊的な?変更/],
  ['レスポンス形式', /レスポンスの?(?:形式|構造|フォーマット)/],
]

const EN_SCOPE_PATTERNS: readonly (readonly [string, RegExp])[] = [
  ['breaking change', /\bbreaking\s+changes?\b/],
  ['backward compatibility', /\bbackwards?[- ]compatib\w*/],
  [
    'existing behavior change',
    /\bexisting\s+(?:behaviou?rs?|apis?|endpoints?|responses?|data)\b[^.\n]*?\b(?:chang|modif|alter|replac|remov|deprecat)\w*/,
  ],
  ['change existing', /\b(?:chang|modif|alter|replac|deprecat)\w*\s+(?:the\s+)?existing\b/],
  ['response format', /\bresponse\s+(?:format|schema|shape|structure)\b/],
]

const scopeTexts = (draft: SpecDraft): string[] => [
  draft.title,
  draft.problemStatement,
  ...draft.goals.map((g) => g.statement),
  ...draft.acceptanceCriteria.flatMap((ac) => [ac.given, ac.when, ac.then]),
  ...draft.affectedAreas,
  ...draft.assumptions.map((a) => a.statement),
  ...draft.openQuestions.map((q) => q.question),
  ...draft.risks.flatMap((r) => [r.statement, ...(r.mitigation ? [r.mitigation] : [])]),
  ...draft.dependencies,
  ...draft.testPlan.map((t) => t.approach),
]

export const detectScopeTerms = (draft: SpecDraft): string[] => {
  const text = scopeTexts(draft).join('\n').normalize('NFKC').toLowerCase()
  return [...JA_SCOPE_PATTERNS, ...EN_SCOPE_PATTERNS]
    .filter(([, pattern]) => pattern.test(text))
    .map(([label]) => label)
}

const JA_IMPROVEMENT = /短く|短縮|減ら|削減|下げ|低減|増や|向上|改善|高め/
const EN_IMPROVEMENT =
  /\b(?:reduc\w*|decreas\w*|lower\w*|increas\w*|improv\w*|shorten\w*|boost\w*|faster|fewer)\b/

export const detectMissingTargets = (draft: SpecDraft): string[] => {
  if (draft.acceptanceCriteria.some((ac) => ac.metric !== undefined)) return []
  return draft.goals
    .filter((goal) => {
      const text = goal.statement.normalize('NFKC').toLowerCase()
      return JA_IMPROVEMENT.test(text) || EN_IMPROVEMENT.test(text)
    })
    .map((goal) => goal.id)
}

const BRANCH_OPTION_PREFIX = 'branch:'

const branchOptionId = (unknownId: string, index: number) =>
  `${BRANCH_OPTION_PREFIX}${unknownId}:${index + 1}`

const branchChoices = (unknown: Unknown): string[] => [
  ...new Set(unknown.suggestedOptions.map((option) => option.trim()).filter(Boolean)),
]

const findBranch = (triage: TriageResult): Unknown | undefined =>
  triage.unknowns.find((unknown) => {
    const count = branchChoices(unknown).length
    return unknown.blocking && count >= HUMAN_GATE_MIN_OPTIONS && count <= HUMAN_GATE_MAX_OPTIONS
  })

const branchUnknownId = (gate: Pick<HumanGate, 'options'>): string | undefined => {
  const ids = new Set(
    gate.options.map((option) =>
      option.id.startsWith(BRANCH_OPTION_PREFIX)
        ? option.id.slice(BRANCH_OPTION_PREFIX.length).replace(/:\d+$/, '')
        : undefined,
    ),
  )
  const [only] = ids
  return ids.size === 1 ? only : undefined
}

type Messages = {
  titles: Record<HumanGate['kind'], string>
  branchTitle: string
  blockingQuestions: (ids: string) => string
  blockingUnknowns: (count: number) => string
  branch: (question: string) => string
  highFindings: (ids: string) => string
  revisionFailed: (ids: string) => string
  lowConfidence: (confidence: number) => string
  unconfirmed: (ids: string) => string
  highInferred: (ids: string) => string
  risk: (terms: string) => string
  scope: (terms: string) => string
  missingTargets: (ids: string) => string
  answerToProceed: string
  decideToProceed: string
  chooseToProceed: string
  missingInfoIntro: string
  approveQuestion: string
  approve: string
  approveAsIs: string
  approveAssumptions: (ids: string) => string
  approveWithFindings: string
  approveWithoutTargets: string
  approveWithoutTargetsConsequences: string
  revise: string
  reviseConsequences: string
  reviseWithTargetsConsequences: string
  branchConsequences: (choice: string) => string
  requesterTitle: string
  requesterDecisions: (count: number) => string
  askRequester: string
  requesterQuestion: string
  requesterOk: string
  requesterOkConsequences: string
  requesterRevise: string
  requesterReviseConsequences: string
  requesterMissingTargets: (count: number) => string
  provisionalPending: (ids: string) => string
  provisionalWaitsForOthers: string
  approveProvisional: string
  resolutionTitle: string
  resolutionKinds: Record<Resolution['kind'], string>
  resolutionProposed: (kind: string, ids: string) => string
  resolveOrProceed: string
  resolutionQuestion: string
  resolve: string
  resolveConsequences: string
  proceed: string
  proceedConsequences: string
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
    branchTitle: '方針の選択',
    blockingQuestions: (ids) => `未確定事項（${ids}）が決まっていない`,
    blockingUnknowns: (count) => `Intake で確認が必要な点が ${count} 件ある`,
    branch: (question) => `方針が分かれていて、選び方で成果物が変わる（${question}）`,
    highFindings: (ids) => `Spec Critic の重大な指摘（${ids}）が2周で解消しなかった`,
    revisionFailed: (ids) => `Spec Critic の指摘（${ids}）を反映した改稿が作れなかった`,
    lowConfidence: (confidence) => `Intake の確からしさが低い（${confidence}）`,
    unconfirmed: (ids) => `推測の前提（${ids}）が確認されていない`,
    highInferred: (ids) => `原文にない前提（${ids}）が外れると要件が崩れる`,
    risk: (terms) => `課金・認証・個人情報・不可逆操作に関わる語（${terms}）を含む`,
    scope: (terms) =>
      `既存の挙動や互換性に関わる記述（${terms}）があり、触ってはいけない範囲が明確でない`,
    missingTargets: (ids) =>
      `目標（${ids}）に数値の目標値が原文になく、完了条件を数値で確かめられない`,
    answerToProceed: '回答があれば草案を更新できます',
    decideToProceed: '確定するか差し戻すかを決めてください',
    chooseToProceed: 'どの方針で進めるかを選んでください',
    missingInfoIntro: '次の点を教えてください。',
    approveQuestion: 'この草案で Spec を確定しますか？',
    approve: 'この草案で確定する',
    approveAsIs: '現在の草案のまま Spec を確定する',
    approveAssumptions: (ids) => `推測の前提（${ids}）を関係者が確認したものとして確定する`,
    approveWithFindings: 'Spec Critic の指摘は解消しないまま残る',
    approveWithoutTargets: '目標値なしで確定する',
    approveWithoutTargetsConsequences:
      '数値の目標値は決めずに確定し、non-blocking の未確定事項として残す',
    revise: '差し戻して作り直す',
    reviseConsequences: '指示をもとに PM が草案を作り直し、もう一度レビューする',
    reviseWithTargetsConsequences:
      '回答（answer）か comment に書いた目標値をもとに PM が完了条件を作り直し、もう一度レビューする',
    branchConsequences: (choice) =>
      `「${choice}」を前提に PM が草案を作り直し、もう一度レビューする`,
    requesterTitle: '起票者への確認（場面ごとの見え方と決めてほしいこと）',
    requesterDecisions: (count) =>
      `仕様の分かれ目が ${count} 件あり、一番小さく作れる案を推す案（仮）にして草案を書いた`,
    askRequester: '確認の文面を起票者に送り、返事を選んでください',
    requesterQuestion:
      '起票者の返事はどちらですか？（行の番号は場面ごとの見え方の並び順で、1 は最初の見え方）',
    requesterOk: '推す案のまま OK',
    requesterOkConsequences: '推す案を起票者の決定として仕様に入れ、確定する',
    requesterRevise: '行の番号で直す',
    requesterReviseConsequences:
      '直した草案を送ると、直した行だけをもう一度確かめ、ほかは推す案で決まる。直し方を添えて選ぶと、草案を作り直してもう一度確かめる',
    requesterMissingTargets: (count) =>
      `数値の目標値が原文にない目標が ${count} 件あり、完了条件を数値で確かめられない`,
    provisionalPending: (ids) => `推す案（仮）の前提（${ids}）は起票者が決める`,
    provisionalWaitsForOthers: 'ほかの前提や指摘を片づけると起票者への確認に進む',
    approveProvisional: '推す案（仮）も起票者に聞かずに確定する',
    resolutionTitle: '仕様を作らずに片付くかの確認',
    resolutionKinds: {
      duplicate: '既存のチケットと重複している',
      in_progress: '進行中のチケットで片付く',
      no_change_needed: '今のプロダクトのまま、設定・ヘルプ・運用で片付く',
    },
    resolutionProposed: (kind, ids) => `PM の見立てでは、${kind}（${ids}）`,
    resolveOrProceed: '仕様を作らずに片付けるか、仕様を作って進めるかを選んでください',
    resolutionQuestion: '仕様を作らずに片付けますか？',
    resolve: '仕様を作らずに片付ける',
    resolveConsequences:
      'Spec を作らずに run を cancelled で終え、片付けた理由（resolution）を残す',
    proceed: '仕様を作って進める',
    proceedConsequences: 'この草案を Spec Critic にかけ、いつもどおり仕様を作って進める',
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
    branchTitle: 'Choose a direction',
    blockingQuestions: (ids) => `open questions ${ids} are not answered`,
    blockingUnknowns: (count) => `intake raised ${count} question(s) that must be answered`,
    branch: (question) =>
      `the direction is split and the choice changes the deliverable (${question})`,
    highFindings: (ids) => `high-severity critic findings ${ids} remain after two rounds`,
    revisionFailed: (ids) => `the revision for critic findings ${ids} could not be produced`,
    lowConfidence: (confidence) => `intake confidence is low (${confidence})`,
    unconfirmed: (ids) => `inferred assumptions ${ids} are not confirmed`,
    highInferred: (ids) =>
      `assumptions ${ids} are not in the feedback and the requirements break if they are wrong`,
    risk: (terms) => `it mentions billing, auth, personal data or irreversible actions (${terms})`,
    scope: (terms) =>
      `it mentions existing behavior or compatibility (${terms}), so what must not change is unclear`,
    missingTargets: (ids) =>
      `goals ${ids} have no numeric target in the feedback, so they cannot be checked by a number`,
    answerToProceed: 'An answer lets the draft be updated',
    decideToProceed: 'Decide whether to finalize or send it back',
    chooseToProceed: 'Choose the direction to take',
    missingInfoIntro: 'Please answer the following.',
    approveQuestion: 'Finalize the spec with this draft?',
    approve: 'Finalize this draft',
    approveAsIs: 'The current draft becomes the spec as it is',
    approveAssumptions: (ids) => `Assumptions ${ids} are treated as confirmed by a stakeholder`,
    approveWithFindings: 'The critic findings stay unresolved',
    approveWithoutTargets: 'Finalize without a target',
    approveWithoutTargetsConsequences:
      'The spec is finalized without numeric targets, which stay as non-blocking open questions',
    revise: 'Send it back for revision',
    reviseConsequences: 'The PM revises the draft from your instructions and it is reviewed again',
    reviseWithTargetsConsequences:
      'The PM rewrites the acceptance criteria from the target in your answer or comment and it is reviewed again',
    branchConsequences: (choice) =>
      `The PM revises the draft assuming "${choice}" and it is reviewed again`,
    requesterTitle: 'Confirm with the requester: what each person sees and what to decide',
    requesterDecisions: (count) =>
      `the spec has ${count} open choice(s), drafted with the answer that is smallest to build as the provisional recommendation`,
    askRequester: 'Send the confirmation to the requester and choose their reply',
    requesterQuestion:
      'Which reply did the requester give? (Row numbers follow the order of what each person sees; 1 is the first.)',
    requesterOk: 'OK with the recommended answers',
    requesterOkConsequences:
      "The recommended answers become the requester's decisions and the spec is finalized",
    requesterRevise: 'Correct by row number',
    requesterReviseConsequences:
      'Sending the corrected draft checks only the corrected items again and settles the rest as recommended. Choosing this with the corrections revises the draft and reviews it again',
    requesterMissingTargets: (count) =>
      `${count} goal(s) have no numeric target in the feedback, so they cannot be checked by a number`,
    provisionalPending: (ids) =>
      `the requester decides the provisional answers in assumptions ${ids}`,
    provisionalWaitsForOthers:
      'Settling the other assumptions and findings moves on to the confirmation with the requester',
    approveProvisional: 'The provisional answers are finalized without asking the requester',
    resolutionTitle: 'Confirm closing the request without a spec',
    resolutionKinds: {
      duplicate: 'it duplicates an existing ticket',
      in_progress: 'a ticket in progress will solve it',
      no_change_needed:
        'the product already does it, so a setting, help or operations will solve it',
    },
    resolutionProposed: (kind, ids) => `the PM judges that ${kind} (${ids})`,
    resolveOrProceed: 'Choose whether to close it without a spec or to build the spec',
    resolutionQuestion: 'Close this request without a spec?',
    resolve: 'Close without a spec',
    resolveConsequences:
      'The run ends as cancelled without a spec, and the reason (resolution) is kept',
    proceed: 'Build the spec',
    proceedConsequences: 'The draft goes to the spec critic and the spec is built as usual',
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

export const resolutionGate = (resolution: Resolution, language: OutputLanguage): GateCandidate => {
  const m = MESSAGES[language]
  const refs = [...(resolution.ticketIds ?? []), ...(resolution.codeFindingIds ?? [])]
  const proposed = sentence(m, [
    m.resolutionProposed(m.resolutionKinds[resolution.kind], refs.join(m.separator)),
  ])
  return {
    kind: 'decision',
    blocking: true,
    title: m.resolutionTitle,
    contextSummary: [
      `${proposed}${m.period}`.trimEnd(),
      resolution.statement.replace(/\s+/g, ' ').trim(),
      m.resolveOrProceed,
    ].join('\n'),
    question: m.resolutionQuestion,
    options: [
      {
        id: RESOLVE_OPTION_ID,
        label: m.resolve,
        consequences: m.resolveConsequences,
        recommended: false,
      },
      {
        id: PROCEED_OPTION_ID,
        label: m.proceed,
        consequences: m.proceedConsequences,
        recommended: false,
      },
    ],
    evidence: refs,
  }
}

export interface ReviewGateInput {
  draft: SpecDraft
  triage: TriageResult
  critique: CritiqueReport
  language: OutputLanguage
  revisionFailed?: boolean
  allowNonBlocking?: boolean
  hasCodeFindings?: boolean
}

const hasPendingProposal = (assumption: Assumption): boolean =>
  assumption.needsConfirmation && assumption.proposal !== undefined

export const isProvisional = (assumption: Assumption): boolean =>
  hasPendingProposal(assumption) && assumption.source === 'inferred'

export const isRequesterGate = (gate: Pick<HumanGate, 'options'>): boolean =>
  gate.options.some((option) => option.id === REVISE_ROWS_OPTION_ID)

const ids = (m: Messages, items: readonly { id: string }[]) =>
  items.map((item) => item.id).join(m.separator)

const approveRevise = (
  m: Messages,
  approve: { label: string; consequences: string },
  revise: { consequences: string },
  recommend: 'approve' | 'revise' | undefined,
): HumanGateOption[] => [
  {
    id: APPROVE_OPTION_ID,
    label: approve.label,
    consequences: approve.consequences,
    recommended: recommend === 'approve',
  },
  {
    id: REVISE_OPTION_ID,
    label: m.revise,
    consequences: revise.consequences,
    recommended: recommend === 'revise',
    input: 'optional',
  },
]

export const reviewGate = ({
  draft,
  triage,
  critique,
  language,
  revisionFailed = false,
  allowNonBlocking = true,
  hasCodeFindings = false,
}: ReviewGateInput): GateCandidate | null => {
  const m = MESSAGES[language]
  const blockingQuestions = draft.openQuestions.filter((q) => q.blocking)
  const branch = findBranch(triage)
  const blockingUnknowns = triage.unknowns.filter((u) => u.blocking && u !== branch)
  const unresolved = critique.findings.filter(
    (f) => f.severity === 'high' || (revisionFailed && f.severity === 'medium'),
  )
  const lowConfidence = triage.confidence < LOW_CONFIDENCE_THRESHOLD
  const highInferred = draft.assumptions.filter(
    (a) => a.needsConfirmation && a.source === 'inferred' && a.riskIfWrong === 'high',
  )
  const unconfirmed = draft.assumptions.filter(
    (a) => a.needsConfirmation && !highInferred.includes(a),
  )
  const riskTerms = detectRiskTerms(draft, triage)
  const scopeTerms = detectScopeTerms(draft)
  const missingTargets = allowNonBlocking ? detectMissingTargets(draft) : []

  const blockingReasons = [
    ...(branch ? [m.branch(branch.question)] : []),
    ...(blockingQuestions.length > 0 ? [m.blockingQuestions(ids(m, blockingQuestions))] : []),
    ...(blockingUnknowns.length > 0 ? [m.blockingUnknowns(blockingUnknowns.length)] : []),
    ...(unresolved.length > 0
      ? [(revisionFailed ? m.revisionFailed : m.highFindings)(ids(m, unresolved))]
      : []),
    ...(lowConfidence ? [m.lowConfidence(triage.confidence)] : []),
    ...(highInferred.length > 0 ? [m.highInferred(ids(m, highInferred))] : []),
    ...(unconfirmed.length > 0 ? [m.unconfirmed(ids(m, unconfirmed))] : []),
    ...(riskTerms.length > 0 ? [m.risk(riskTerms.join(m.separator))] : []),
    ...(scopeTerms.length > 0 ? [m.scope(scopeTerms.join(m.separator))] : []),
  ]
  const evidence = draft.traceability.factIds
  const reasons = [
    ...blockingReasons,
    ...(missingTargets.length > 0
      ? [
          m.missingTargets(
            ids(
              m,
              missingTargets.map((id) => ({ id })),
            ),
          ),
        ]
      : []),
  ]

  if (blockingReasons.length === 0) {
    if (missingTargets.length === 0) return null
    return {
      kind: 'missing_info',
      blocking: false,
      title: m.titles.missing_info,
      contextSummary: `${sentence(m, reasons)}${m.period}${m.decideToProceed}`,
      question: m.approveQuestion,
      options: approveRevise(
        m,
        { label: m.approveWithoutTargets, consequences: m.approveWithoutTargetsConsequences },
        { consequences: m.reviseWithTargetsConsequences },
        'approve',
      ),
      evidence,
    }
  }

  if (branch) {
    return {
      kind: 'decision',
      blocking: true,
      title: m.branchTitle,
      contextSummary: `${sentence(m, reasons)}${m.period}${m.chooseToProceed}`,
      question: branch.question,
      options: branchChoices(branch).map((choice, index) => ({
        id: branchOptionId(branch.id, index),
        label: choice,
        consequences: m.branchConsequences(choice),
        recommended: false,
      })),
      evidence,
    }
  }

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

  const provisional = draft.assumptions.filter(isProvisional)
  const asksRequester =
    hasCodeFindings &&
    provisional.length > 0 &&
    provisional.length <= REQUESTER_MAX_DECISIONS &&
    [...highInferred, ...unconfirmed].every(isProvisional) &&
    unresolved.length === 0 &&
    !lowConfidence
  if (asksRequester) {
    const requesterReasons = [
      m.requesterDecisions(provisional.length),
      ...(riskTerms.length > 0 ? [m.risk(riskTerms.join(m.separator))] : []),
      ...(scopeTerms.length > 0 ? [m.scope(scopeTerms.join(m.separator))] : []),
      ...(missingTargets.length > 0 ? [m.requesterMissingTargets(missingTargets.length)] : []),
    ]
    return {
      kind: riskTerms.length > 0 ? 'risk' : 'decision',
      blocking: true,
      title: m.requesterTitle,
      contextSummary: `${sentence(m, requesterReasons)}${m.period}${m.askRequester}`,
      question: m.requesterQuestion,
      options: [
        {
          id: APPROVE_OPTION_ID,
          label: m.requesterOk,
          consequences: m.requesterOkConsequences,
          recommended: true,
        },
        {
          id: REVISE_ROWS_OPTION_ID,
          label: m.requesterRevise,
          consequences: m.requesterReviseConsequences,
          recommended: false,
          input: 'required',
        },
      ],
      evidence,
    }
  }

  const kind: HumanGate['kind'] =
    riskTerms.length > 0
      ? 'risk'
      : unresolved.some((f) => f.aspect === 'contradiction')
        ? 'conflict'
        : highInferred.length > 0
          ? 'missing_info'
          : scopeTerms.length > 0 || unresolved.some((f) => f.aspect === 'scope_creep')
            ? 'scope'
            : 'decision'
  const proposals = draft.assumptions.filter(hasPendingProposal)
  const recommend =
    unresolved.length > 0 || lowConfidence
      ? 'revise'
      : (kind === 'risk' || kind === 'decision') && proposals.length === 0
        ? 'approve'
        : undefined
  const needsConfirmation = [...highInferred, ...unconfirmed]
  const approveConsequences = [
    needsConfirmation.length > 0 ? m.approveAssumptions(ids(m, needsConfirmation)) : m.approveAsIs,
    ...(proposals.length > 0 ? [m.approveProvisional] : []),
    ...(unresolved.length > 0 ? [m.approveWithFindings] : []),
  ]
  const pending =
    proposals.length > 0
      ? [
          `${m.capitalize(m.provisionalPending(ids(m, proposals)))}${m.period}`,
          ...(hasCodeFindings ? [`${m.provisionalWaitsForOthers}${m.period}`] : []),
        ].join('')
      : ''
  const findingLines = unresolved.map((f: CritiqueFinding) => `${f.id}: ${f.message}`)
  return {
    kind,
    blocking: true,
    title: m.titles[kind],
    contextSummary: `${sentence(m, reasons)}${m.period}${pending}${m.decideToProceed}`,
    question:
      findingLines.length > 0
        ? `${m.approveQuestion}\n${bulletList(findingLines)}`
        : m.approveQuestion,
    options: approveRevise(
      m,
      { label: m.approve, consequences: approveConsequences.join(m.period) },
      { consequences: m.reviseConsequences },
      recommend,
    ),
    evidence,
  }
}

export const confirmAssumptions = (draft: SpecDraft, ids: ReadonlySet<string>): SpecDraft => ({
  ...draft,
  assumptions: draft.assumptions.map((assumption) =>
    assumption.needsConfirmation && ids.has(assumption.id)
      ? { ...assumption, source: 'stated_by_stakeholder', needsConfirmation: false }
      : assumption,
  ),
})

export const approveDraft = (draft: SpecDraft, options: { auto: boolean }): SpecDraft => ({
  ...draft,
  assumptions: draft.assumptions.map((assumption) => {
    if (!assumption.needsConfirmation) return assumption
    return options.auto
      ? { ...assumption, needsConfirmation: false }
      : { ...assumption, source: 'stated_by_stakeholder', needsConfirmation: false }
  }),
})

export const resolveUnknowns = (
  triage: TriageResult,
  gate: Pick<HumanGate, 'kind' | 'blocking' | 'options'>,
): { triage: TriageResult; resolved: string[] } => {
  const branchId = branchUnknownId(gate)
  const resolves = (unknown: Unknown) =>
    unknown.blocking && ((gate.kind === 'missing_info' && gate.blocking) || unknown.id === branchId)
  const resolved = triage.unknowns.filter(resolves).map((unknown) => unknown.id)
  if (resolved.length === 0) return { triage, resolved }
  return {
    triage: {
      ...triage,
      unknowns: triage.unknowns.map((unknown) =>
        resolves(unknown) ? { ...unknown, blocking: false } : unknown,
      ),
    },
    resolved,
  }
}

const needsHumanConfirmation = (draft: SpecDraft | undefined): boolean =>
  (draft?.assumptions ?? []).some(
    (assumption) => assumption.needsConfirmation && assumption.source === 'inferred',
  )

export const approveNeedsHuman = (
  recommended: Pick<HumanGateOption, 'id'> | undefined,
  draft: SpecDraft | undefined,
): boolean => recommended?.id === APPROVE_OPTION_ID && needsHumanConfirmation(draft)

export const withTimeout = (
  candidate: GateCandidate,
  now: Date,
  timeout: GateTimeoutConfig | undefined,
  draft?: SpecDraft,
): GateCandidate => {
  if (!timeout) return candidate
  const recommended = candidate.options.find((option) => option.recommended)
  const confirmsByHand = approveNeedsHuman(recommended, draft)
  const automatic =
    (timeout.defaultOnTimeout === 'recommended' || !candidate.blocking) &&
    candidate.kind !== 'risk' &&
    !isRequesterGate(candidate) &&
    !confirmsByHand &&
    recommended
  return {
    ...candidate,
    deadlineAt: new Date(now.getTime() + timeout.afterMs).toISOString(),
    ...(automatic && { defaultOnTimeout: { optionId: recommended.id } }),
  }
}

export const isPastDeadline = (gate: Pick<HumanGate, 'deadlineAt'>, at: Date): boolean =>
  gate.deadlineAt !== undefined && at.getTime() > Date.parse(gate.deadlineAt)

export const checkGateQuality = (gate: GateCandidate): string[] => {
  const problems: string[] = []
  const count = gate.options.length
  if (gate.title.trim() === '') problems.push('title is empty')
  if (gate.question.trim() === '') problems.push('question is empty')
  if (gate.contextSummary.trim() === '' || gate.contextSummary.split('\n').length > 3) {
    problems.push('contextSummary must be 1-3 lines')
  }
  if (gate.kind === 'missing_info' && count > 0 && count < HUMAN_GATE_MIN_OPTIONS) {
    problems.push(
      `missing_info gate has ${count} option; it needs 0 or ${HUMAN_GATE_MIN_OPTIONS}-${HUMAN_GATE_MAX_OPTIONS}`,
    )
  }
  for (const option of gate.options) {
    if (option.consequences.trim() === '') {
      problems.push(`option ${option.id} has no consequences`)
    }
    if (option.recommended && option.input === 'required') {
      problems.push(`option ${option.id} needs a comment, so it must not be recommended`)
    }
  }
  if (gate.kind === 'risk' && gate.defaultOnTimeout) {
    problems.push('a risk gate must not be decided automatically')
  }
  if (isRequesterGate(gate) && gate.defaultOnTimeout) {
    problems.push('a requester gate must not be decided automatically')
  }
  return problems
}

export const isGateBudgetExceeded = (gatesSoFar: number, maxHumanGates: number): boolean =>
  gatesSoFar >= maxHumanGates
