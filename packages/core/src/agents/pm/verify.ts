import {
  type CodeFinding,
  type Resolution,
  SCHEMA_VERSION,
  SpecDraft,
  type Ticket,
  type Traceability,
  type TriageResult,
} from '../../contracts'
import { referencedCodeFindingIds } from '../../contracts/spec-refs'
import { type SpecIssueCode, type SpecIssueSeverity, specLint } from '../../lint'
import { extractNumbers, NUMBER_WITH_UNIT } from '../../lint/spec-lint'
import { PM_MAX_SHORT_TEXT_LENGTH, type SettledAssumption } from './prompts'
import type { PmModelOutput, RequestedSolutionDecision, SpecBody } from './schema'

export type DraftCheckCode =
  | SpecIssueCode
  | 'NUMBER_UNSOURCED'
  | 'TEXT_TOO_LONG'
  | 'SOLUTION_DECISION_MISSING'
  | 'SOLUTION_DECISION_INVALID'
  | 'SETTLED_ASSUMPTION_CHANGED'

export interface DraftIssue {
  code: DraftCheckCode
  severity: SpecIssueSeverity
  message: string
  path: (string | number)[]
}

export interface DraftIds {
  specId: string
  version: number
  feedbackIds: string[]
}

export const isBlockingDraftIssue = (issue: DraftIssue): boolean =>
  issue.severity === 'error' ||
  issue.code === 'METRIC_UNSOURCED' ||
  issue.code === 'DECISION_TABLE_MISSING'

export const traceabilityOf = (body: SpecBody, feedbackIds: string[]): Traceability => {
  const factIds = [...new Set(body.acceptanceCriteria.flatMap((ac) => ac.factIds))]
  const codeFindingIds = referencedCodeFindingIds(body)
  return { feedbackIds, factIds, ...(codeFindingIds.length > 0 && { codeFindingIds }) }
}

export const assembleDraft = (output: PmModelOutput, ids: DraftIds): SpecDraft => {
  const { requestedSolutionDecisions: _decisions, ...body } = output
  return SpecDraft.parse({
    schemaVersion: SCHEMA_VERSION,
    specId: ids.specId,
    version: ids.version,
    ...body,
    traceability: traceabilityOf(body, ids.feedbackIds),
  })
}

type Path = DraftIssue['path']

const prohibitionTexts = (draft: SpecDraft): [string, Path][] =>
  (draft.prohibitions ?? []).flatMap((p, i): [string, Path][] => [
    [p.statement, ['prohibitions', i, 'statement']],
    [p.reason ?? '', ['prohibitions', i, 'reason']],
  ])

const decisionTexts = (draft: SpecDraft): [string, Path][] => [
  ...(draft.decisionTable ?? []).flatMap((row, i): [string, Path][] => [
    [row.current, ['decisionTable', i, 'current']],
    [row.after ?? '', ['decisionTable', i, 'after']],
  ]),
  ...(draft.scenarios ?? []).flatMap((scenario, i): [string, Path][] => [
    [scenario.now, ['scenarios', i, 'now']],
    [scenario.after ?? '', ['scenarios', i, 'after']],
  ]),
]

const proposalTexts = (draft: SpecDraft): [string, Path][] =>
  draft.assumptions.flatMap((a, i): [string, Path][] =>
    a.proposal
      ? [
          [a.proposal.question, ['assumptions', i, 'proposal', 'question']],
          [a.proposal.effort, ['assumptions', i, 'proposal', 'effort']],
          ...a.proposal.alternatives.flatMap((alt, j): [string, Path][] => [
            [alt.statement, ['assumptions', i, 'proposal', 'alternatives', j, 'statement']],
            [alt.effort, ['assumptions', i, 'proposal', 'alternatives', j, 'effort']],
          ]),
        ]
      : [],
  )

const shortTexts = (draft: SpecDraft): [string, Path][] => [
  ...draft.goals.map((g, i): [string, Path] => [g.statement, ['goals', i, 'statement']]),
  ...decisionTexts(draft),
  ...(draft.decisionTable ?? []).map((row, i): [string, Path] => [
    row.foldedReason ?? '',
    ['decisionTable', i, 'foldedReason'],
  ]),
  ...(draft.scenarios ?? []).flatMap((scenario, i): [string, Path][] => [
    [scenario.who, ['scenarios', i, 'who']],
    [scenario.situation, ['scenarios', i, 'situation']],
  ]),
  ...draft.acceptanceCriteria.flatMap((ac, i): [string, Path][] => [
    [ac.given, ['acceptanceCriteria', i, 'given']],
    [ac.when, ['acceptanceCriteria', i, 'when']],
    [ac.then, ['acceptanceCriteria', i, 'then']],
    ...(ac.metric
      ? ([
          [ac.metric.name, ['acceptanceCriteria', i, 'metric', 'name']],
          [ac.metric.window, ['acceptanceCriteria', i, 'metric', 'window']],
        ] as [string, Path][])
      : []),
  ]),
  ...draft.outOfScope.flatMap((o, i): [string, Path][] => [
    [o.statement, ['outOfScope', i, 'statement']],
    [o.reason, ['outOfScope', i, 'reason']],
  ]),
  ...(draft.handoffs ?? []).flatMap((h, i): [string, Path][] => [
    [h.statement, ['handoffs', i, 'statement']],
    ...(h.owner ? ([[h.owner, ['handoffs', i, 'owner']]] as [string, Path][]) : []),
  ]),
  ...draft.constraints.map((c, i): [string, Path] => [
    c.statement,
    ['constraints', i, 'statement'],
  ]),
  ...prohibitionTexts(draft),
  ...draft.affectedAreas.map((a, i): [string, Path] => [a, ['affectedAreas', i]]),
  ...draft.priorityRules.flatMap((r, i): [string, Path][] => [
    [r.when, ['priorityRules', i, 'when']],
    [r.prefer, ['priorityRules', i, 'prefer']],
    [r.rationale, ['priorityRules', i, 'rationale']],
  ]),
  ...draft.assumptions.map((a, i): [string, Path] => [
    a.statement,
    ['assumptions', i, 'statement'],
  ]),
  ...proposalTexts(draft),
  ...draft.openQuestions.map((q, i): [string, Path] => [
    q.question,
    ['openQuestions', i, 'question'],
  ]),
  ...draft.risks.flatMap((r, i): [string, Path][] => [
    [r.statement, ['risks', i, 'statement']],
    [r.mitigation ?? '', ['risks', i, 'mitigation']],
  ]),
  ...draft.dependencies.map((d, i): [string, Path] => [d, ['dependencies', i]]),
  ...(draft.relatedTickets ?? []).map((t, i): [string, Path] => [
    t.reason,
    ['relatedTickets', i, 'reason'],
  ]),
  ...draft.testPlan.map((t, i): [string, Path] => [t.approach, ['testPlan', i, 'approach']]),
]

const NUMBERS_WITH_UNIT = new RegExp(NUMBER_WITH_UNIT.source, 'g')

const numberedTexts = (draft: SpecDraft): [string, Path][] => [
  ...draft.acceptanceCriteria.flatMap((ac, i): [string, Path][] => [
    [ac.given, ['acceptanceCriteria', i, 'given']],
    [ac.when, ['acceptanceCriteria', i, 'when']],
    [ac.then, ['acceptanceCriteria', i, 'then']],
  ]),
  ...draft.goals.map((g, i): [string, Path] => [g.statement, ['goals', i, 'statement']]),
  ...draft.constraints.map((c, i): [string, Path] => [
    c.statement,
    ['constraints', i, 'statement'],
  ]),
  ...prohibitionTexts(draft),
  ...decisionTexts(draft),
  ...proposalTexts(draft),
]

const checkNumbers = (draft: SpecDraft, feedbackText: string): DraftIssue[] => {
  const sourceNumbers = extractNumbers(feedbackText)
  return numberedTexts(draft).flatMap(([text, path]) =>
    [
      ...text
        .normalize('NFKC')
        .toLowerCase()
        .replace(/(\d),(?=\d{3})/g, '$1')
        .matchAll(NUMBERS_WITH_UNIT),
    ]
      .filter((match) => !sourceNumbers.has(Number.parseFloat(match[0])))
      .map(
        (match): DraftIssue => ({
          code: 'NUMBER_UNSOURCED',
          severity: 'error',
          message: `"${match[0].trim()}" does not appear in the feedback; ask for the number in openQuestions instead`,
          path,
        }),
      ),
  )
}

const checkSolutionDecisions = (
  draft: SpecDraft,
  decisions: readonly RequestedSolutionDecision[],
  triage: TriageResult,
): DraftIssue[] => {
  const issues: DraftIssue[] = []
  const invalid = (message: string, path: Path) =>
    issues.push({ code: 'SOLUTION_DECISION_INVALID', severity: 'error', message, path })
  const solutionIds = new Set(triage.requestedSolutions.map((s) => s.id))
  const outOfScopeIds = new Set(draft.outOfScope.map((o) => o.id))
  const priorityRuleIds = new Set(draft.priorityRules.map((r) => r.id))
  for (const solution of triage.requestedSolutions) {
    const count = decisions.filter((d) => d.solutionId === solution.id).length
    if (count === 0) {
      issues.push({
        code: 'SOLUTION_DECISION_MISSING',
        severity: 'error',
        message: `requested solution ${solution.id} has no adoption decision`,
        path: ['requestedSolutionDecisions'],
      })
    } else if (count > 1) {
      invalid(`requested solution ${solution.id} has ${count} decisions`, [
        'requestedSolutionDecisions',
      ])
    }
  }
  decisions.forEach((decision, i) => {
    const path = ['requestedSolutionDecisions', i]
    if (!solutionIds.has(decision.solutionId)) {
      invalid(`${decision.solutionId} is not a requested solution`, [...path, 'solutionId'])
    } else if (!decision.adopted && !outOfScopeIds.has(decision.rationaleId)) {
      invalid(
        `${decision.solutionId} is not adopted, so rationaleId must be an outOfScope id that gives the reason`,
        [...path, 'rationaleId'],
      )
    } else if (
      decision.adopted &&
      !outOfScopeIds.has(decision.rationaleId) &&
      !priorityRuleIds.has(decision.rationaleId)
    ) {
      invalid(
        `${decision.solutionId} is adopted, so rationaleId must be a priorityRules or outOfScope id that gives the reason`,
        [...path, 'rationaleId'],
      )
    }
  })
  return issues
}

const checkSettled = (draft: SpecDraft, settled: readonly SettledAssumption[]): DraftIssue[] =>
  settled.flatMap((kept): DraftIssue[] => {
    const index = draft.assumptions.findIndex((a) => a.id === kept.id)
    const now = draft.assumptions[index]
    if (
      now?.statement === kept.statement &&
      now.source === kept.source &&
      now.needsConfirmation === kept.needsConfirmation
    ) {
      return []
    }
    return [
      {
        code: 'SETTLED_ASSUMPTION_CHANGED',
        severity: 'error',
        message: `${kept.id} was settled by the requester; keep it with the same statement and source "${kept.source}", and with needsConfirmation false`,
        path: index < 0 ? ['assumptions'] : ['assumptions', index],
      },
    ]
  })

export type ResolutionProblem =
  | 'empty_statement'
  | 'text_too_long'
  | 'unknown_reference'
  | 'no_reference'
  | 'no_ticket'
  | 'duplicate_mismatch'

export const resolutionProblem = (
  resolution: Resolution,
  context: {
    tickets?: readonly { id: string }[] | undefined
    codeFindings?: readonly { id: string }[] | undefined
    relatedTickets?: readonly { ticketId: string; relation: string }[] | undefined
  },
): ResolutionProblem | undefined => {
  const ticketIds = resolution.ticketIds ?? []
  const codeFindingIds = resolution.codeFindingIds ?? []
  const knownTickets = new Set((context.tickets ?? []).map((ticket) => ticket.id))
  const knownFindings = new Set((context.codeFindings ?? []).map((finding) => finding.id))
  if (resolution.statement.trim() === '') return 'empty_statement'
  if ([...resolution.statement].length > PM_MAX_SHORT_TEXT_LENGTH) return 'text_too_long'
  if (
    ticketIds.some((id) => !knownTickets.has(id)) ||
    codeFindingIds.some((id) => !knownFindings.has(id))
  ) {
    return 'unknown_reference'
  }
  if (ticketIds.length + codeFindingIds.length === 0) return 'no_reference'
  if (resolution.kind !== 'no_change_needed' && ticketIds.length === 0) return 'no_ticket'
  if (resolution.kind === 'duplicate') {
    const duplicates = new Set(
      (context.relatedTickets ?? [])
        .filter((related) => related.relation === 'duplicate')
        .map((related) => related.ticketId),
    )
    const cited = new Set(ticketIds)
    if (cited.size !== duplicates.size || [...cited].some((id) => !duplicates.has(id))) {
      return 'duplicate_mismatch'
    }
  }
  return undefined
}

export const checkDraft = (
  draft: SpecDraft,
  decisions: readonly RequestedSolutionDecision[],
  context: {
    triage: TriageResult
    feedbackText: string
    codeFindings?: readonly CodeFinding[] | undefined
    tickets?: readonly Ticket[] | undefined
    settled?: readonly SettledAssumption[] | undefined
  },
): DraftIssue[] => {
  const issues: DraftIssue[] = specLint(draft, {
    phase: 'draft',
    triage: context.triage,
    codeFindings: context.codeFindings ?? [],
    tickets: context.tickets ?? [],
    feedback: { text: context.feedbackText },
  })
  for (const [text, path] of shortTexts(draft)) {
    const length = [...text].length
    if (length > PM_MAX_SHORT_TEXT_LENGTH) {
      issues.push({
        code: 'TEXT_TOO_LONG',
        severity: 'error',
        message: `must be at most ${PM_MAX_SHORT_TEXT_LENGTH} characters, got ${length}`,
        path,
      })
    }
  }
  issues.push(...checkNumbers(draft, context.feedbackText))
  issues.push(...checkSolutionDecisions(draft, decisions, context.triage))
  issues.push(...checkSettled(draft, context.settled ?? []))
  return issues
}
