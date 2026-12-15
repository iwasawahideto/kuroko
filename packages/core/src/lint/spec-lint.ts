import type { CodeFinding, Spec, SpecDraft, TriageResult } from '../contracts'
import { codeFindingRefs } from '../contracts/spec-refs'
import { type LintCodeFinding, lintDecisionTable } from './decision-table'
import {
  SCOPE_CREEP_MIN_COVERAGE,
  SPEC_LINT_RULES,
  type SpecIssue,
  type SpecLintRuleId,
  UNVERIFIABLE_TERMS,
} from './rules'

export interface SpecLintOptions {
  /** 'finalize'（既定）のときだけ OPEN_BLOCKING を検査する */
  phase?: 'draft' | 'finalize'
  /** 指定すると SCOPE_CREEP を検査し、AC_NO_TRACE の照合先を traceability.factIds から triage の facts に替える */
  triage?: TriageResult
  /** CODE_FINDING_UNKNOWN の照合先。未指定なら traceability.codeFindingIds と照合する。values を持つ事実を渡すと、判定表の網羅と条件の値も検査する */
  codeFindings?: readonly LintCodeFinding[]
  /** 指定すると relatedTickets の ticketId をこのチケットと照合する（TICKET_UNKNOWN） */
  tickets?: readonly { id: string }[]
  /** 指定すると原文と照合して METRIC_UNSOURCED を検査する */
  feedback?: { text: string }
  /** 指定すると辞書にない略語を TERM_UNDEFINED として報告する */
  glossary?: readonly string[]
}

type Path = SpecIssue['path']

const normalize = (text: string): string => text.normalize('NFKC').toLowerCase()

const ASCII_ONLY = /^[\x20-\x7e]+$/
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const termMatchers: ((text: string) => boolean)[] = UNVERIFIABLE_TERMS.map((term) => {
  const normalized = normalize(term)
  if (ASCII_ONLY.test(normalized)) {
    const pattern = new RegExp(`\\b${escapeRegExp(normalized)}\\b`)
    return (text) => pattern.test(text)
  }
  return (text) => text.includes(normalized)
})

const QUOTED = /「[^」]{1,200}」|『[^』]{1,200}』|"[^"]{1,200}"|“[^”]{1,200}”|‘[^’]{1,200}’/
export const NUMBER_WITH_UNIT =
  /\d{1,15}(?:\.\d{1,15})?\s{0,3}(?:ミリ秒|秒|分|時間|日|%|件|回|px|円|ms\b|s\b|sec\b|seconds?\b|minutes?\b|hours?\b|days?\b)/
const HTTP_STATUS =
  /(?:http|status|ステータス|レスポンス|応答)\s{0,3}(?:code|コード)?\s{0,3}[:：]?\s{0,3}[1-5]\d{2}(?!\d)|(?<!\d)[1-5]\d{2}\s{0,3}(?:を返|が返|で返|で応答|を応答|ok\b|created\b|no content\b|not found\b)/

const hasMeasurableAnchor = (text: string): boolean =>
  QUOTED.test(text) || NUMBER_WITH_UNIT.test(text) || HTTP_STATUS.test(text)

const isUnverifiableThen = (then: string): boolean => {
  const text = normalize(then)
  return termMatchers.some((matches) => matches(text)) && !hasMeasurableAnchor(text)
}

export const bigrams = (text: string): Set<string> => {
  const compact = normalize(text).replace(/[\s\p{P}\p{S}]/gu, '')
  const chars = [...compact]
  if (chars.length < 2) return new Set(chars)
  const grams = new Set<string>()
  for (let i = 0; i < chars.length - 1; i++) grams.add(`${chars[i]}${chars[i + 1]}`)
  return grams
}

export const extractNumbers = (text: string): Set<number> => {
  const normalized = text.normalize('NFKC').replace(/(\d),(?=\d{3})/g, '$1')
  return new Set((normalized.match(/\d+(?:\.\d+)?/g) ?? []).map(Number))
}

export const codeFindingTexts = (findings: readonly CodeFinding[] = []): string[] =>
  findings.flatMap((finding) => [
    finding.condition,
    ...finding.values.flatMap((value) => [value.value, value.result]),
    ...(finding.valueSource === undefined ? [] : [finding.valueSource]),
  ])

const ABBREVIATION = /\b[A-Z][A-Z0-9]+\b/g

const textFields = (spec: SpecDraft): [string, Path][] => [
  [spec.title, ['title']],
  [spec.problemStatement, ['problemStatement']],
  ...spec.goals.map((goal, i): [string, Path] => [goal.statement, ['goals', i, 'statement']]),
  ...(spec.scenarios ?? []).flatMap((scenario, i): [string, Path][] => [
    [scenario.who, ['scenarios', i, 'who']],
    [scenario.situation, ['scenarios', i, 'situation']],
    [scenario.now, ['scenarios', i, 'now']],
    [scenario.after ?? '', ['scenarios', i, 'after']],
  ]),
  ...spec.acceptanceCriteria.flatMap((ac, i): [string, Path][] => [
    [ac.given, ['acceptanceCriteria', i, 'given']],
    [ac.when, ['acceptanceCriteria', i, 'when']],
    [ac.then, ['acceptanceCriteria', i, 'then']],
  ]),
  ...spec.outOfScope.flatMap((oos, i): [string, Path][] => [
    [oos.statement, ['outOfScope', i, 'statement']],
    [oos.reason, ['outOfScope', i, 'reason']],
  ]),
  ...(spec.handoffs ?? []).flatMap((h, i): [string, Path][] => [
    [h.statement, ['handoffs', i, 'statement']],
    [h.owner ?? '', ['handoffs', i, 'owner']],
  ]),
  ...spec.constraints.map((c, i): [string, Path] => [c.statement, ['constraints', i, 'statement']]),
  ...(spec.prohibitions ?? []).flatMap((p, i): [string, Path][] => [
    [p.statement, ['prohibitions', i, 'statement']],
    [p.reason ?? '', ['prohibitions', i, 'reason']],
  ]),
  ...spec.priorityRules.flatMap((rule, i): [string, Path][] => [
    [rule.when, ['priorityRules', i, 'when']],
    [rule.prefer, ['priorityRules', i, 'prefer']],
    [rule.rationale, ['priorityRules', i, 'rationale']],
  ]),
  ...spec.assumptions.flatMap((a, i): [string, Path][] => [
    [a.statement, ['assumptions', i, 'statement']],
    ...(a.proposal
      ? ([
          [a.proposal.question, ['assumptions', i, 'proposal', 'question']],
          [a.proposal.effort, ['assumptions', i, 'proposal', 'effort']],
          ...a.proposal.alternatives.flatMap((alt, j): [string, Path][] => [
            [alt.statement, ['assumptions', i, 'proposal', 'alternatives', j, 'statement']],
            [alt.effort, ['assumptions', i, 'proposal', 'alternatives', j, 'effort']],
          ]),
        ] as [string, Path][])
      : []),
  ]),
  ...spec.openQuestions.map((q, i): [string, Path] => [
    q.question,
    ['openQuestions', i, 'question'],
  ]),
  ...spec.risks.flatMap((risk, i): [string, Path][] => [
    [risk.statement, ['risks', i, 'statement']],
    [risk.mitigation ?? '', ['risks', i, 'mitigation']],
  ]),
]

export function specLint(spec: Spec | SpecDraft, options: SpecLintOptions = {}): SpecIssue[] {
  const issues: SpecIssue[] = []
  const report = (code: SpecLintRuleId, message: string, path: Path) => {
    issues.push({ code, severity: SPEC_LINT_RULES[code], message, path })
  }

  if (spec.acceptanceCriteria.length === 0) {
    report('AC_EMPTY', 'acceptanceCriteria must not be empty', ['acceptanceCriteria'])
  }

  const knownFactIds = new Set(
    options.triage ? options.triage.facts.map((fact) => fact.id) : spec.traceability.factIds,
  )
  const factSource = options.triage ? 'the triage result' : 'traceability.factIds'
  spec.acceptanceCriteria.forEach((ac, i) => {
    if (isUnverifiableThen(ac.then)) {
      report(
        'AC_UNVERIFIABLE',
        `${ac.id}: "then" relies on vague wording without a measurable or quoted outcome`,
        ['acceptanceCriteria', i, 'then'],
      )
    }
    if (ac.factIds.length === 0) {
      report('AC_NO_TRACE', `${ac.id}: must reference at least one fact`, [
        'acceptanceCriteria',
        i,
        'factIds',
      ])
    }
    ac.factIds.forEach((factId, j) => {
      if (!knownFactIds.has(factId)) {
        report('AC_NO_TRACE', `${ac.id}: fact "${factId}" does not exist in ${factSource}`, [
          'acceptanceCriteria',
          i,
          'factIds',
          j,
        ])
      }
    })
  })

  const knownCodeFindingIds = new Set(
    options.codeFindings
      ? options.codeFindings.map((finding) => finding.id)
      : (spec.traceability.codeFindingIds ?? []),
  )
  const codeFindingSource = options.codeFindings
    ? 'the code findings'
    : 'traceability.codeFindingIds'
  for (const ref of codeFindingRefs(spec)) {
    if (!knownCodeFindingIds.has(ref.id)) {
      report(
        'CODE_FINDING_UNKNOWN',
        `code finding "${ref.id}" does not exist in ${codeFindingSource}`,
        ref.path,
      )
    }
  }

  if (options.tickets) {
    const knownTicketIds = new Set(options.tickets.map((ticket) => ticket.id))
    const related = spec.relatedTickets ?? []
    related.forEach((ticket, i) => {
      if (!knownTicketIds.has(ticket.ticketId)) {
        report('TICKET_UNKNOWN', `ticket "${ticket.ticketId}" was not found by the ticket search`, [
          'relatedTickets',
          i,
          'ticketId',
        ])
      }
    })
  }

  lintDecisionTable(spec, options.codeFindings, report)

  if (spec.outOfScope.length === 0) {
    report('OOS_EMPTY', 'outOfScope must not be empty', ['outOfScope'])
  }

  if (spec.priorityRules.length === 0) {
    report('PRIORITY_EMPTY', 'priorityRules must not be empty', ['priorityRules'])
  }

  spec.assumptions.forEach((assumption, i) => {
    if (assumption.source === 'inferred' && !assumption.needsConfirmation) {
      report(
        'ASSUMPTION_UNMARKED',
        `${assumption.id}: inferred assumption must set needsConfirmation to true`,
        ['assumptions', i, 'needsConfirmation'],
      )
    }
  })

  if ((options.phase ?? 'finalize') === 'finalize') {
    spec.openQuestions.forEach((question, i) => {
      if (question.blocking) {
        report('OPEN_BLOCKING', `${question.id}: blocking open question remains`, [
          'openQuestions',
          i,
        ])
      }
    })
  }

  if (options.triage) {
    const requested = new Set<string>()
    for (const item of [...options.triage.expectedOutcomes, ...options.triage.requestedSolutions]) {
      for (const gram of bigrams(item.statement)) requested.add(gram)
    }
    for (const problem of options.triage.problems) {
      for (const gram of bigrams(problem.what)) requested.add(gram)
    }
    spec.goals.forEach((goal, i) => {
      const grams = bigrams(goal.statement)
      if (grams.size === 0) return
      const covered = [...grams].filter((gram) => requested.has(gram)).length
      if (covered / grams.size < SCOPE_CREEP_MIN_COVERAGE) {
        report(
          'SCOPE_CREEP',
          `${goal.id}: goal is not grounded in the customer's expected outcomes or requests`,
          ['goals', i, 'statement'],
        )
      }
    })
  }

  if (options.feedback) {
    const sourceNumbers = extractNumbers(options.feedback.text)
    spec.acceptanceCriteria.forEach((ac, i) => {
      if (ac.metric && !sourceNumbers.has(ac.metric.target)) {
        report(
          'METRIC_UNSOURCED',
          `${ac.id}: metric target ${ac.metric.target} does not appear in the feedback`,
          ['acceptanceCriteria', i, 'metric', 'target'],
        )
      }
    })
  }

  if (options.glossary) {
    const known = new Set(options.glossary.map((term) => term.normalize('NFKC').toUpperCase()))
    const reported = new Set<string>()
    for (const [text, path] of textFields(spec)) {
      for (const match of text.normalize('NFKC').matchAll(ABBREVIATION)) {
        const term = match[0]
        if (known.has(term) || reported.has(term)) continue
        reported.add(term)
        report('TERM_UNDEFINED', `"${term}" is not defined in the glossary`, path)
      }
    }
  }

  return issues
}
