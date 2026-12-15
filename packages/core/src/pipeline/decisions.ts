import type { PmDecision } from '../agents/pm/prompts'
import { SpecBody } from '../agents/pm/schema'
import { traceabilityOf } from '../agents/pm/verify'
import {
  type Assumption,
  type CodeFinding,
  type DecisionRecord,
  HumanDecision,
  type HumanDecisionInit,
  HumanGate,
  Resolution,
  type RunSnapshot,
  SCHEMA_VERSION,
  SpecDraft,
  type Ticket,
  type TriageResult,
} from '../contracts'
import { KurokoError } from '../errors'
import { specLint } from '../lint'
import { APPROVE_OPTION_ID, isProvisional, PROCEED_OPTION_ID } from './gates'
import { formatIssues } from './generate'

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    )
  }
  return value
}

export const sameDecision = (a: HumanDecision, b: HumanDecision): boolean => {
  const { decidedBy: _a, ...left } = a
  const { decidedBy: _b, ...right } = b
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right))
}

export const parseDecision = (init: HumanDecisionInit, gateId: string): HumanDecision => {
  const parsed = HumanDecision.safeParse(init)
  if (!parsed.success) {
    throw new KurokoError(
      'invalid_human_decision',
      `the decision for gate "${gateId}" is invalid:\n${formatIssues(parsed.error.issues)}`,
      { cause: parsed.error },
    )
  }
  return parsed.data
}

export const latestRecord = (run: RunSnapshot, gateId: string): DecisionRecord | undefined =>
  run.decisions.filter((record) => record.gateId === gateId).at(-1)

const gateHistory = (run: RunSnapshot): Map<string, HumanGate> => {
  const gates = new Map<string, HumanGate>()
  for (const event of run.events) {
    if (event.type !== 'gate_opened') continue
    const parsed = HumanGate.safeParse(event.payload.gate)
    if (parsed.success) gates.set(parsed.data.id, parsed.data)
  }
  if (run.gate) gates.set(run.gate.id, run.gate)
  return gates
}

export const proposedResolution = (run: RunSnapshot, gateId: string): Resolution => {
  const opened = run.events.findLast(
    (event) => event.type === 'gate_opened' && event.payload.gateId === gateId,
  )
  const parsed = Resolution.safeParse(opened?.payload.resolution)
  if (!parsed.success) {
    throw new Error(`gate "${gateId}" of run "${run.id}" has no resolution to apply`)
  }
  return parsed.data
}

export const knownGateIds = (run: RunSnapshot): Set<string> =>
  new Set([
    ...run.events
      .filter((event) => event.type === 'gate_opened')
      .map((event) => event.payload.gateId)
      .filter((id): id is string => typeof id === 'string'),
    ...run.decisions.map((record) => record.gateId),
    ...(run.gate ? [run.gate.id] : []),
  ])

export const effectiveDecisions = (run: RunSnapshot): DecisionRecord[] => {
  const last = new Map<string, DecisionRecord>()
  for (const record of run.decisions) {
    last.delete(record.gateId)
    last.set(record.gateId, record)
  }
  return [...last.values()]
}

const optionLabel = (gate: HumanGate | undefined, decision: HumanDecision) =>
  decision.type === 'choose'
    ? gate?.options.find((option) => option.id === decision.optionId)?.label
    : undefined

const UNINFORMATIVE_OPTION_IDS = new Set([APPROVE_OPTION_ID, PROCEED_OPTION_ID])

export const pmDecisions = (run: RunSnapshot): PmDecision[] => {
  const gates = gateHistory(run)
  return effectiveDecisions(run)
    .filter(({ decision }) => decision.type === 'choose' || decision.type === 'answer')
    .filter(
      ({ decision }) =>
        !(decision.type === 'choose' && UNINFORMATIVE_OPTION_IDS.has(decision.optionId)),
    )
    .map((record) => {
      const gate = gates.get(record.gateId)
      const label = optionLabel(gate, record.decision)
      return {
        ...record,
        ...(gate && { question: gate.question }),
        ...(label !== undefined && { optionLabel: label }),
      }
    })
}

export const decisionTexts = (run: RunSnapshot): string[] => {
  const gates = gateHistory(run)
  return effectiveDecisions(run).flatMap((record) => {
    const { decision } = record
    if (decision.type === 'answer') return [decision.text]
    if (decision.type !== 'choose') return []
    const label = optionLabel(gates.get(record.gateId), decision)
    return [...(label ? [label] : []), ...(decision.comment ? [decision.comment] : [])]
  })
}

const invalidEdit = (gateId: string, detail: string, cause?: unknown) =>
  new KurokoError(
    'invalid_human_decision',
    `the edit for gate "${gateId}" is not a valid spec: ${detail}`,
    cause === undefined ? undefined : { cause },
  )

export const parseEditPatch = (
  patch: string,
  context: {
    gateId: string
    base: SpecDraft
    triage: TriageResult
    codeFindings?: readonly CodeFinding[] | undefined
    tickets?: readonly Ticket[] | undefined
  },
): SpecDraft => {
  const { gateId, base, triage, codeFindings = [], tickets = [] } = context
  let json: unknown
  try {
    json = JSON.parse(patch)
  } catch (error) {
    throw invalidEdit(gateId, 'patch must be the JSON of the whole spec draft', error)
  }
  const body = SpecBody.safeParse(json)
  if (!body.success) throw invalidEdit(gateId, `\n${formatIssues(body.error.issues)}`, body.error)
  const draft = SpecDraft.safeParse({
    schemaVersion: SCHEMA_VERSION,
    specId: base.specId,
    version: base.version + 1,
    ...body.data,
    traceability: traceabilityOf(body.data, base.traceability.feedbackIds),
  })
  if (!draft.success) {
    throw invalidEdit(gateId, `\n${formatIssues(draft.error.issues)}`, draft.error)
  }
  const errors = specLint(draft.data, { phase: 'draft', triage, codeFindings, tickets }).filter(
    (issue) => issue.severity === 'error',
  )
  if (errors.length > 0) throw invalidEdit(gateId, `\n${formatIssues(errors)}`)
  return draft.data
}

const ITEM_LISTS = [
  'goals',
  'decisionTable',
  'scenarios',
  'acceptanceCriteria',
  'outOfScope',
  'handoffs',
  'constraints',
  'prohibitions',
  'priorityRules',
  'assumptions',
  'openQuestions',
  'risks',
] as const

const DERIVED_FIELDS = new Set(['schemaVersion', 'specId', 'version', 'traceability', 'provenance'])

const itemsById = (draft: SpecDraft): Map<string, { id: string; value: string }> =>
  new Map([
    ...ITEM_LISTS.flatMap((key) =>
      (draft[key] ?? []).map((item): [string, { id: string; value: string }] => [
        item.id,
        { id: item.id, value: JSON.stringify(canonical(item)) },
      ]),
    ),
    ...draft.testPlan.map((item, i): [string, { id: string; value: string }] => [
      `testPlan:${item.criterionId}:${i}`,
      { id: item.criterionId, value: JSON.stringify(canonical(item)) },
    ]),
  ])

const otherFields = (draft: SpecDraft): string => {
  const listed = new Set<string>([...ITEM_LISTS, 'testPlan'])
  return JSON.stringify(
    canonical(
      Object.fromEntries(
        Object.entries(draft).filter(([key]) => !listed.has(key) && !DERIVED_FIELDS.has(key)),
      ),
    ),
  )
}

const changedItemIds = (before: SpecDraft, after: SpecDraft): string[] => {
  const old = itemsById(before)
  const now = itemsById(after)
  const ids = [
    ...[...now]
      .filter(([key, item]) => old.get(key)?.value !== item.value)
      .map(([, item]) => item.id),
    ...[...old].filter(([key]) => !now.has(key)).map(([, item]) => item.id),
  ]
  return [...new Set(ids)]
}

const CITED_NUMBER = /\d{1,4}/g

const citedNumbers = (comment: string, limit: number): number[] | undefined => {
  const numbers = [...comment.normalize('NFKC').matchAll(CITED_NUMBER)].map((m) => Number(m[0]))
  if (numbers.length === 0) return undefined
  const low = Math.min(...numbers)
  const high = Math.max(...numbers)
  if (low < 1 || high > limit) return undefined
  return Array.from({ length: high - low + 1 }, (_, i) => low + i)
}

const linkedCodeFindingIds = (assumption: Assumption): string[] => [
  ...(assumption.codeFindingIds ?? []),
  ...(assumption.proposal?.alternatives ?? []).flatMap((alt) => alt.codeFindingIds ?? []),
]

export const untouchedProvisionalIds = (draft: SpecDraft, comment: string): string[] => {
  const provisional = draft.assumptions.filter(isProvisional)
  const scenarios = draft.scenarios ?? []
  const cited = citedNumbers(comment, Math.max(scenarios.length, provisional.length))
  if (!cited) return []
  const rows = new Map((draft.decisionTable ?? []).map((row) => [row.id, row]))
  const touched = new Set(
    cited
      .flatMap((n) => scenarios.slice(n - 1, n))
      .flatMap((scenario) => scenario.decisionRowIds)
      .flatMap((id) => rows.get(id) ?? [])
      .flatMap((row) => [...row.conditions.map((c) => c.codeFindingId), ...(row.covers ?? [])]),
  )
  return provisional
    .filter((assumption, i) => {
      const linked = linkedCodeFindingIds(assumption)
      return !cited.includes(i + 1) && linked.length > 0 && !linked.some((id) => touched.has(id))
    })
    .map((assumption) => assumption.id)
}

export const settledAssumptionIds = (run: RunSnapshot): string[] => [
  ...new Set(
    run.events.flatMap((event) => {
      const ids = event.payload.confirmedAssumptionIds
      return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []
    }),
  ),
]

export const focusIds = (before: SpecDraft, after: SpecDraft): string[] | undefined => {
  if (otherFields(before) !== otherFields(after)) return undefined
  const changed = new Set(changedItemIds(before, after))
  const referencing = [...after.acceptanceCriteria, ...(after.scenarios ?? [])]
  const rows = new Set([
    ...changed,
    ...referencing
      .filter((item) => changed.has(item.id))
      .flatMap((item) => item.decisionRowIds ?? []),
  ])
  const related = referencing
    .filter((item) => (item.decisionRowIds ?? []).some((id) => rows.has(id)))
    .map((item) => item.id)
  return [...new Set([...changed, ...rows, ...related])]
}
