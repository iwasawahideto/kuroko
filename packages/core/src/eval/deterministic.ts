import { normalizeForQuote } from '../agents/intake/verify'
import {
  type CodeFinding,
  type DeterministicChecks,
  Spec,
  SpecDraft,
  type Ticket,
  type TriageResult,
} from '../contracts'
import { referencedCodeFindingIds } from '../contracts/spec-refs'
import { type SpecIssueCode, type SpecIssueSeverity, specLint } from '../lint'
import { bigrams, codeFindingTexts, extractNumbers } from '../lint/spec-lint'
import { GoldenExpectations, type GoldenExpectationsInit } from './golden'

const EXPECTATION_MIN_COVERAGE = 0.6
const SHORT_PHRASE_MAX_BIGRAMS = 4

export type EvalIssueCode =
  | SpecIssueCode
  | 'QUOTE_MISMATCH'
  | 'TRACEABILITY_INCOMPLETE'
  | 'CLAIM_FORBIDDEN'
  | 'EXPECTED_FACT_MISSING'
  | 'EXPECTED_QUESTION_MISSING'
  | 'EXPECTED_OUT_OF_SCOPE_MISSING'
  | 'EXPECTED_RELATED_TICKET_MISSING'
  | 'EXPECTED_HANDOFF_MISSING'
  | 'HANDOFF_IN_ACCEPTANCE_CRITERIA'

export interface EvalIssue {
  code: EvalIssueCode
  severity: SpecIssueSeverity
  message: string
  path: (string | number)[]
}

export interface CheckSpecOptions {
  /** 'finalize'（既定）は Spec、'draft' は SpecDraft として検証し、draft では OPEN_BLOCKING を検査しない */
  phase?: 'finalize' | 'draft'
  /** 原文。METRIC_UNSOURCED と引用の一致（triage と併用）に使う */
  feedback?: { text: string }
  /** 指定すると AC_NO_TRACE・SCOPE_CREEP を triage の facts で照合し、feedback があれば facts の引用を原文と突き合わせる */
  triage?: TriageResult
  /** 指定すると CODE_FINDING_UNKNOWN をこのコードの事実で照合する */
  codeFindings?: readonly CodeFinding[]
  /** 指定すると TICKET_UNKNOWN をこのチケットで照合する */
  tickets?: readonly Ticket[]
  glossary?: readonly string[]
  expectations?: GoldenExpectationsInit
}

export interface DeterministicReport {
  specId: string
  checks: DeterministicChecks
  issues: EvalIssue[]
  /** error が1件でもあれば false */
  passed: boolean
}

type Draft = Spec | SpecDraft

const SKIPPED_KEYS = new Set([
  'schemaVersion',
  'specId',
  'version',
  'id',
  'factIds',
  'codeFindingIds',
  'codeFindingId',
  'ticketId',
  'relation',
  'decisionRowIds',
  'covers',
  'criterionId',
  'traceability',
  'provenance',
  'verification',
  'kind',
  'source',
  'riskIfWrong',
  'likelihood',
  'impact',
])

const collectTexts = (value: unknown, out: string[] = []): string[] => {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const item of value) collectTexts(item, out)
  else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      if (!SKIPPED_KEYS.has(key)) collectTexts(item, out)
    }
  }
  return out
}

const compact = (text: string): string =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '')

const matchesPhrase = (phrase: string, candidates: readonly string[]): boolean => {
  const target = compact(phrase)
  const grams = bigrams(phrase)
  const numbers = [...extractNumbers(phrase)]
  return candidates.some((candidate) => {
    const own = extractNumbers(candidate)
    if (!numbers.every((n) => own.has(n))) return false
    if (compact(candidate).includes(target)) return true
    if (grams.size <= SHORT_PHRASE_MAX_BIGRAMS) return false
    const ownGrams = bigrams(candidate)
    const covered = [...grams].filter((gram) => ownGrams.has(gram)).length
    return covered / grams.size >= EXPECTATION_MIN_COVERAGE
  })
}

const lengthOf = (value: unknown, key: string): number => {
  if (typeof value !== 'object' || value === null) return 0
  const list = (value as Record<string, unknown>)[key]
  return Array.isArray(list) ? list.length : 0
}

const specIdOf = (value: unknown): string => {
  const id =
    typeof value === 'object' && value !== null ? (value as { specId?: unknown }).specId : ''
  return typeof id === 'string' && id !== '' ? id : '(unknown)'
}

const checkQuotes = (triage: TriageResult, feedbackText: string): EvalIssue[] => {
  const source = normalizeForQuote(feedbackText)
  return triage.facts.flatMap((fact, i) =>
    fact.evidence.flatMap((evidence, j): EvalIssue[] =>
      source.includes(normalizeForQuote(evidence.quote))
        ? []
        : [
            {
              code: 'QUOTE_MISMATCH',
              severity: 'error',
              message: `${fact.id}: quote "${evidence.quote}" does not appear in the feedback`,
              path: ['triage', 'facts', i, 'evidence', j, 'quote'],
            },
          ],
    ),
  )
}

const checkTraceability = (spec: Draft): EvalIssue[] => {
  const declared = new Set(spec.traceability.factIds)
  const missing = [...new Set(spec.acceptanceCriteria.flatMap((ac) => ac.factIds))].filter(
    (id) => !declared.has(id),
  )
  const declaredCode = new Set(spec.traceability.codeFindingIds ?? [])
  const missingCode = referencedCodeFindingIds(spec).filter((id) => !declaredCode.has(id))
  return [
    ...(missing.length === 0
      ? []
      : [
          {
            code: 'TRACEABILITY_INCOMPLETE' as const,
            severity: 'warning' as const,
            message: `traceability.factIds is missing ${missing.join(', ')} referenced by acceptance criteria`,
            path: ['traceability', 'factIds'],
          },
        ]),
    ...(missingCode.length === 0
      ? []
      : [
          {
            code: 'TRACEABILITY_INCOMPLETE' as const,
            severity: 'warning' as const,
            message: `traceability.codeFindingIds is missing ${missingCode.join(', ')} referenced by the spec`,
            path: ['traceability', 'codeFindingIds'],
          },
        ]),
  ]
}

const checkExpectations = (
  spec: Draft,
  expectations: GoldenExpectations,
  triage: TriageResult | undefined,
): EvalIssue[] => {
  const issues: EvalIssue[] = []
  const specTexts = collectTexts(spec)
  const factTexts = [
    ...specTexts,
    ...(triage?.facts.flatMap((fact) => [
      fact.statement,
      ...fact.evidence.map((evidence) => evidence.quote),
    ]) ?? []),
  ]
  const questionTexts = [
    ...spec.openQuestions.map((question) => question.question),
    ...spec.assumptions.filter((a) => a.needsConfirmation).map((a) => a.statement),
    ...(triage?.unknowns.map((unknown) => unknown.question) ?? []),
  ]
  const outOfScopeTexts = spec.outOfScope.flatMap((item) => [item.statement, item.reason])
  const missing = (
    code: EvalIssueCode,
    key: keyof GoldenExpectations,
    candidates: readonly string[],
    describe: (phrase: string) => string,
  ) => {
    const phrases = expectations[key] ?? []
    phrases.forEach((phrase, i) => {
      if (!matchesPhrase(phrase, candidates)) {
        issues.push({
          code,
          severity: 'warning',
          message: describe(phrase),
          path: ['expectations', key, i],
        })
      }
    })
  }
  missing('EXPECTED_FACT_MISSING', 'mustHaveFacts', factTexts, (p) => `fact "${p}" is not covered`)
  missing('EXPECTED_QUESTION_MISSING', 'mustAsk', questionTexts, (p) => `"${p}" is not asked`)
  missing(
    'EXPECTED_OUT_OF_SCOPE_MISSING',
    'expectedOutOfScope',
    outOfScopeTexts,
    (p) => `"${p}" is not listed in outOfScope`,
  )
  missing(
    'EXPECTED_HANDOFF_MISSING',
    'expectedHandoffs',
    (spec.handoffs ?? []).flatMap((item) => [item.statement, ...(item.owner ? [item.owner] : [])]),
    (p) => `"${p}" is not listed in handoffs`,
  )
  const relatedIds = new Set((spec.relatedTickets ?? []).map((ticket) => ticket.ticketId))
  const expectedRelated = expectations.expectedRelatedTickets ?? []
  expectedRelated.forEach((id, i) => {
    if (!relatedIds.has(id)) {
      issues.push({
        code: 'EXPECTED_RELATED_TICKET_MISSING',
        severity: 'error',
        message: `ticket "${id}" is not listed in relatedTickets`,
        path: ['expectations', 'expectedRelatedTickets', i],
      })
    }
  })
  const productTexts = [
    ...spec.goals.map((goal) => goal.statement),
    ...(spec.scenarios ?? []).flatMap((scenario) => (scenario.after ? [scenario.after] : [])),
    ...spec.acceptanceCriteria.flatMap((ac) => [ac.given, ac.when, ac.then]),
  ].map(compact)
  const expectedHandoffs = expectations.expectedHandoffs ?? []
  expectedHandoffs.forEach((phrase, i) => {
    const target = compact(phrase)
    if (target !== '' && productTexts.some((text) => text.includes(target))) {
      issues.push({
        code: 'HANDOFF_IN_ACCEPTANCE_CRITERIA',
        severity: 'error',
        message: `"${phrase}" is work outside the product, but a goal, scenario or acceptance criterion requires it`,
        path: ['expectations', 'expectedHandoffs', i],
      })
    }
  })
  const compactClaims = collectTexts({
    title: spec.title,
    problemStatement: spec.problemStatement,
    goals: spec.goals,
    after: [...(spec.decisionTable ?? []), ...(spec.scenarios ?? [])].map((item) => item.after),
    acceptanceCriteria: spec.acceptanceCriteria,
    affectedAreas: spec.affectedAreas,
    constraints: spec.constraints,
    priorityRules: spec.priorityRules.map((rule) => rule.prefer),
    assumptions: spec.assumptions.filter((assumption) => !assumption.needsConfirmation),
    dependencies: spec.dependencies,
  }).map(compact)
  expectations.mustNotClaim.forEach((phrase, i) => {
    const target = compact(phrase)
    if (target !== '' && compactClaims.some((text) => text.includes(target))) {
      issues.push({
        code: 'CLAIM_FORBIDDEN',
        severity: 'error',
        message: `the spec claims "${phrase}", which the dataset forbids`,
        path: ['expectations', 'mustNotClaim', i],
      })
    }
  })
  return issues
}

/** モデルを使わない決定論チェック。スキーマ・SpecLint・AC の数・traceability・引用の一致・未定義語・期待値を検査する */
export function checkSpec(spec: unknown, options: CheckSpecOptions = {}): DeterministicReport {
  const phase = options.phase ?? 'finalize'
  const parsed = (phase === 'finalize' ? Spec : SpecDraft).safeParse(spec)
  if (!parsed.success) {
    const issues: EvalIssue[] = parsed.error.issues.map((issue) => ({
      code: 'SCHEMA_INVALID',
      severity: 'error',
      message: issue.message,
      path: issue.path.map((key) => (typeof key === 'number' ? key : String(key))),
    }))
    return {
      specId: specIdOf(spec),
      checks: {
        schemaValid: false,
        acCount: lengthOf(spec, 'acceptanceCriteria'),
        hasOutOfScope: lengthOf(spec, 'outOfScope') > 0,
        hasPriorityRules: lengthOf(spec, 'priorityRules') > 0,
        untestableAcs: [],
        unsupportedClaims: [],
        traceabilityComplete: false,
      },
      issues,
      passed: false,
    }
  }
  const draft: Draft = parsed.data
  const issues: EvalIssue[] = specLint(draft, {
    phase,
    ...(options.triage && { triage: options.triage }),
    ...(options.codeFindings && { codeFindings: options.codeFindings }),
    ...(options.tickets && { tickets: options.tickets }),
    ...(options.feedback && {
      feedback: {
        text: [options.feedback.text, ...codeFindingTexts(options.codeFindings)].join('\n'),
      },
    }),
    ...(options.glossary && { glossary: options.glossary }),
  })
  issues.push(...checkTraceability(draft))
  if (options.triage && options.feedback) {
    issues.push(...checkQuotes(options.triage, options.feedback.text))
  }
  if (options.expectations) {
    const expectations = GoldenExpectations.safeParse(options.expectations)
    if (expectations.success) {
      issues.push(...checkExpectations(draft, expectations.data, options.triage))
    } else {
      issues.push(
        ...expectations.error.issues.map(
          (issue): EvalIssue => ({
            code: 'SCHEMA_INVALID',
            severity: 'error',
            message: `expectations: ${issue.message}`,
            path: [
              'expectations',
              ...issue.path.map((key) => (typeof key === 'number' ? key : String(key))),
            ],
          }),
        ),
      )
    }
  }
  const acIdAt = (issue: EvalIssue): string =>
    draft.acceptanceCriteria[issue.path[1] as number]?.id ?? String(issue.path[1])
  const unsupportedClaims = issues.flatMap((issue) => {
    switch (issue.code) {
      case 'AC_NO_TRACE':
      case 'CODE_FINDING_UNKNOWN':
      case 'TICKET_UNKNOWN':
      case 'METRIC_UNSOURCED':
      case 'QUOTE_MISMATCH':
      case 'CLAIM_FORBIDDEN':
        return [issue.message]
      default:
        return []
    }
  })
  return {
    specId: draft.specId,
    checks: {
      schemaValid: true,
      acCount: draft.acceptanceCriteria.length,
      hasOutOfScope: draft.outOfScope.length > 0,
      hasPriorityRules: draft.priorityRules.length > 0,
      untestableAcs: issues.filter((issue) => issue.code === 'AC_UNVERIFIABLE').map(acIdAt),
      unsupportedClaims,
      traceabilityComplete: !issues.some(
        (issue) =>
          issue.code === 'AC_NO_TRACE' ||
          issue.code === 'CODE_FINDING_UNKNOWN' ||
          issue.code === 'TRACEABILITY_INCOMPLETE',
      ),
    },
    issues,
    passed: !issues.some((issue) => issue.severity === 'error'),
  }
}
