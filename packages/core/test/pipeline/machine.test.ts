import { describe, expect, it } from 'vitest'
import { RunStatus, type SpecDraft, type TriageResult } from '../../src'
import { inMemoryStore } from '../../src/adapters/memory'
import {
  assertCanFinalize,
  assertDecisionAllowed,
  assertTransition,
  assertWithinAttemptLimits,
  attemptLimits,
  canTransition,
  finalizeBlockers,
  isTerminal,
  isWaiting,
} from '../../src/pipeline/machine'
import { RunRecorder } from '../../src/pipeline/recorder'
import { codeFindings, runSnapshot, spec, triageResult } from '../fixtures'
import { createFakeClock } from '../helpers'

const ALLOWED: Record<RunStatus, readonly RunStatus[]> = {
  created: ['intaking', 'failed', 'cancelled'],
  intaking: ['needs_input', 'drafting', 'failed', 'cancelled'],
  needs_input: ['intaking', 'failed', 'cancelled'],
  drafting: ['critiquing', 'awaiting_human', 'failed', 'cancelled'],
  critiquing: ['drafting', 'awaiting_human', 'finalizing', 'failed', 'cancelled'],
  awaiting_human: ['drafting', 'finalizing', 'failed', 'cancelled'],
  finalizing: ['completed', 'failed', 'cancelled'],
  completed: [],
  failed: [],
  cancelled: [],
}

const pairs = RunStatus.options.flatMap((from) =>
  RunStatus.options
    .filter((to) => to !== from)
    .map((to) => [from, to, ALLOWED[from].includes(to)] as const),
)

describe('state machine', () => {
  it('covers every pair of different states', () => {
    expect(pairs).toHaveLength(RunStatus.options.length * (RunStatus.options.length - 1))
  })

  it.each(pairs)('%s → %s allowed: %s', (from, to, allowed) => {
    expect(canTransition(from, to)).toBe(allowed)
    if (allowed) expect(() => assertTransition(from, to)).not.toThrow()
    else expect(() => assertTransition(from, to)).toThrow(`invalid run transition ${from} → ${to}`)
  })

  it('lets a run stay in its state while it saves progress', () => {
    for (const status of RunStatus.options)
      expect(() => assertTransition(status, status)).not.toThrow()
  })

  it('knows the terminal and the waiting states', () => {
    expect(RunStatus.options.filter(isTerminal)).toEqual(['completed', 'failed', 'cancelled'])
    expect(RunStatus.options.filter(isWaiting)).toEqual(['needs_input', 'awaiting_human'])
  })

  it('applies human decisions only while waiting at a gate', () => {
    for (const status of RunStatus.options) {
      if (isWaiting(status)) expect(() => assertDecisionAllowed(status)).not.toThrow()
      else expect(() => assertDecisionAllowed(status)).toThrow(/only be applied while waiting/)
    }
  })
})

const draft = (patch: Partial<SpecDraft> = {}): SpecDraft => {
  const { provenance: _provenance, ...rest } = spec()
  return { ...rest, assumptions: [], openQuestions: [], ...patch }
}

const triage = (patch: Partial<TriageResult> = {}): TriageResult => ({
  ...triageResult(),
  ...patch,
})

describe('finalizing invariants (§4.2)', () => {
  it('allows a draft without blocking items and with complete traceability', () => {
    expect(finalizeBlockers(draft(), triage())).toEqual([])
    expect(() => assertCanFinalize(draft(), triage())).not.toThrow()
  })

  it('blocks on every blocking question, unknown and unconfirmed assumption', () => {
    const blockers = finalizeBlockers(
      draft({
        openQuestions: [{ id: 'Q1', question: 'q', blocking: true }],
        assumptions: spec().assumptions,
      }),
      triage({
        unknowns: [
          { id: 'U7', question: 'q', whyItMatters: 'w', blocking: true, suggestedOptions: [] },
        ],
      }),
    )
    expect(blockers).toEqual([
      'open question Q1 is blocking',
      'intake unknown U7 is blocking',
      'assumption A1 needs confirmation',
    ])
  })

  it('checks the link between acceptance criteria and facts in both directions', () => {
    const base = draft()
    const [ac] = base.acceptanceCriteria
    if (!ac) throw new Error('fixture')
    expect(
      finalizeBlockers(
        {
          ...base,
          acceptanceCriteria: [{ ...ac, factIds: ['F9'] }],
          traceability: { ...base.traceability, factIds: ['F1', 'F8'] },
        },
        triage(),
      ),
    ).toEqual([
      'fact F9 referenced by an acceptance criterion does not exist',
      'fact F9 is missing from traceability',
      'traceability fact F8 does not exist',
    ])
    expect(
      finalizeBlockers({ ...base, acceptanceCriteria: [{ ...ac, factIds: [] }] }, triage()),
    ).toContain(`${ac.id} has no fact`)
  })

  it('checks the code findings that the draft cites against the run and the traceability', () => {
    const base = draft()
    const [ac] = base.acceptanceCriteria
    if (!ac) throw new Error('fixture')
    const citing = {
      ...base,
      acceptanceCriteria: [{ ...ac, codeFindingIds: ['K1', 'K9'] }],
      traceability: { ...base.traceability, codeFindingIds: ['K1', 'K8'] },
    }
    const known = codeFindings()
    expect(finalizeBlockers(citing, triage(), known)).toEqual([
      'code finding K9 referenced by the draft does not exist',
      'code finding K9 is missing from traceability',
      'traceability code finding K8 does not exist',
    ])
    expect(finalizeBlockers(citing, triage())).toContain(
      'code finding K1 referenced by the draft does not exist',
    )
    expect(finalizeBlockers(base, triage())).toEqual([])
  })

  it('needs out-of-scope items, priority rules, a draft and a triage', () => {
    expect(finalizeBlockers(draft({ outOfScope: [], priorityRules: [] }), triage())).toEqual([
      'outOfScope is empty',
      'priorityRules is empty',
    ])
    expect(finalizeBlockers(undefined, triage())).toEqual([
      'the run has no draft or triage to finalize',
    ])
    expect(() => assertCanFinalize(draft(), undefined)).toThrow(/cannot enter finalizing/)
  })

  it('makes the recorder refuse to enter finalizing while a blocking question remains', async () => {
    const store = inMemoryStore()
    const snapshot = {
      ...runSnapshot(),
      status: 'critiquing' as const,
      triage: triage(),
      specDraft: draft({ openQuestions: [{ id: 'Q1', question: 'q', blocking: true }] }),
    }
    await store.create(snapshot)
    const rec = new RunRecorder(store, createFakeClock(), snapshot, attemptLimits(3, 2))
    await expect(rec.update({}, 'finalizing')).rejects.toThrow(
      'cannot enter finalizing: open question Q1 is blocking',
    )
    expect((await store.load(snapshot.id))?.status).toBe('critiquing')
    await expect(rec.update({}, 'completed')).rejects.toThrow('invalid run transition')
  })
})

describe('attempt limits', () => {
  it('allows one pass per gate plus the first one', () => {
    expect(attemptLimits(3, 2)).toEqual({ intake: 4, pm: 8, critic: 8 })
  })

  it('throws once a stage runs more often than the limit', () => {
    const limits = attemptLimits(1, 2)
    expect(() => assertWithinAttemptLimits({ intake: 2, pm: 4, critic: 4 }, limits)).not.toThrow()
    expect(() => assertWithinAttemptLimits({ intake: 1, pm: 1, critic: 5 }, limits)).toThrow(
      'critic ran 5 times, more than the limit 4',
    )
  })
})
