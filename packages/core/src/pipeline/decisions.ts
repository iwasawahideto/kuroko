import type { PmDecision } from '../agents/pm/prompts'
import {
  type DecisionRecord,
  HumanDecision,
  type HumanDecisionInit,
  HumanGate,
  type RunSnapshot,
  SCHEMA_VERSION,
  SpecBase,
  SpecDraft,
  type TriageResult,
} from '../contracts'
import { KurokoError } from '../errors'
import { specLint } from '../lint'
import { APPROVE_OPTION_ID } from './gates'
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

export const gateHistory = (run: RunSnapshot): Map<string, HumanGate> => {
  const gates = new Map<string, HumanGate>()
  for (const event of run.events) {
    if (event.type !== 'gate_opened') continue
    const parsed = HumanGate.safeParse(event.payload.gate)
    if (parsed.success) gates.set(parsed.data.id, parsed.data)
  }
  if (run.gate) gates.set(run.gate.id, run.gate)
  return gates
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

export const pmDecisions = (run: RunSnapshot): PmDecision[] => {
  const gates = gateHistory(run)
  return effectiveDecisions(run)
    .filter(({ decision }) => decision.type === 'choose' || decision.type === 'answer')
    .filter(
      ({ decision }) => !(decision.type === 'choose' && decision.optionId === APPROVE_OPTION_ID),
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

const EditedSpec = SpecBase.omit({
  schemaVersion: true,
  specId: true,
  version: true,
  traceability: true,
  provenance: true,
})

const invalidEdit = (gateId: string, detail: string, cause?: unknown) =>
  new KurokoError(
    'invalid_human_decision',
    `the edit for gate "${gateId}" is not a valid spec: ${detail}`,
    cause === undefined ? undefined : { cause },
  )

export const parseEditPatch = (
  patch: string,
  context: { gateId: string; base: SpecDraft; triage: TriageResult },
): SpecDraft => {
  const { gateId, base, triage } = context
  let json: unknown
  try {
    json = JSON.parse(patch)
  } catch (error) {
    throw invalidEdit(gateId, 'patch must be the JSON of the whole spec draft', error)
  }
  const body = EditedSpec.safeParse(json)
  if (!body.success) throw invalidEdit(gateId, `\n${formatIssues(body.error.issues)}`, body.error)
  const factIds = [...new Set(body.data.acceptanceCriteria.flatMap((ac) => ac.factIds))]
  const draft = SpecDraft.safeParse({
    schemaVersion: SCHEMA_VERSION,
    specId: base.specId,
    version: base.version + 1,
    ...body.data,
    traceability: { feedbackIds: base.traceability.feedbackIds, factIds },
  })
  if (!draft.success) {
    throw invalidEdit(gateId, `\n${formatIssues(draft.error.issues)}`, draft.error)
  }
  const errors = specLint(draft.data, { phase: 'draft', triage }).filter(
    (issue) => issue.severity === 'error',
  )
  if (errors.length > 0) throw invalidEdit(gateId, `\n${formatIssues(errors)}`)
  return draft.data
}
