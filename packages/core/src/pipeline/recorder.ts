import {
  type RunAttempts,
  type RunEvent,
  type RunEventType,
  type RunFailureReason,
  type RunResult,
  type RunSnapshot,
  type RunStatus,
  SCHEMA_VERSION,
} from '../contracts'
import { isKurokoError } from '../errors'
import type { Clock, RunStore } from '../ports'
import {
  assertCanFinalize,
  assertTransition,
  assertWithinAttemptLimits,
  isTerminal,
  isWaiting,
} from './machine'

export const TERMINAL_EVENT_ATTEMPTS = 3

export const resultOf = (run: RunSnapshot): RunResult => {
  const base = { schemaVersion: SCHEMA_VERSION, runId: run.id }
  if (run.status === 'completed' && run.spec)
    return { ...base, status: 'completed', spec: run.spec }
  if (run.status === 'failed' && run.failure) {
    return {
      ...base,
      status: 'failed',
      reason: run.failure.reason,
      ...(run.failure.detail !== undefined && { detail: run.failure.detail }),
    }
  }
  if (run.status === 'cancelled') {
    return {
      ...base,
      status: 'cancelled',
      ...(run.cancelReason !== undefined && { reason: run.cancelReason }),
      ...(run.resolution && { resolution: run.resolution }),
    }
  }
  if (run.gate && isWaiting(run.status)) {
    return { ...base, status: 'awaiting_human', gate: run.gate }
  }
  throw new Error(`run "${run.id}" has no result while it is ${run.status}`)
}

export const isVersionConflict = (error: unknown): boolean =>
  isKurokoError(error) && error.code === 'version_conflict'

export const isSettled = (run: RunSnapshot): boolean =>
  isTerminal(run.status) || (run.gate !== undefined && isWaiting(run.status))

export const gatesOpened = (run: RunSnapshot): number =>
  run.events.filter((event) => event.type === 'gate_opened').length

const withoutGate = ({ gate: _gate, ...rest }: RunSnapshot): RunSnapshot => rest

export class RunRecorder {
  readonly #store: RunStore
  readonly #clock: Clock
  readonly #limits: RunAttempts
  snapshot: RunSnapshot

  constructor(store: RunStore, clock: Clock, snapshot: RunSnapshot, limits: RunAttempts) {
    this.#store = store
    this.#clock = clock
    this.#limits = limits
    this.snapshot = snapshot
  }

  now(): string {
    return this.#clock.now().toISOString()
  }

  async update(
    patch: Partial<RunSnapshot>,
    status: RunStatus = this.snapshot.status,
    options: { clearGate?: boolean } = {},
  ) {
    assertTransition(this.snapshot.status, status)
    const expectedVersion = this.snapshot.version
    const merged: RunSnapshot = {
      ...this.snapshot,
      ...patch,
      status,
      version: expectedVersion + 1,
      updatedAt: this.now(),
    }
    if (status === 'finalizing' && this.snapshot.status !== 'finalizing') {
      assertCanFinalize(merged.specDraft, merged.triage, merged.codeFindings)
    }
    assertWithinAttemptLimits(merged.attempts, this.#limits)
    const next = options.clearGate ? withoutGate(merged) : merged
    await this.#store.save(next, { expectedVersion })
    this.snapshot = next
  }

  async event(
    type: RunEventType,
    payload: Record<string, unknown> = {},
    extra: Pick<RunEvent, 'promptVersion' | 'modelId'> = {},
    attempts = 1,
  ) {
    for (let attempt = 1; ; attempt++) {
      const events = (await this.#store.load(this.snapshot.id))?.events ?? this.snapshot.events
      const event: RunEvent = {
        schemaVersion: SCHEMA_VERSION,
        seq: events.length,
        runId: this.snapshot.id,
        at: this.now(),
        type,
        payload,
        ...extra,
        inputHash: this.snapshot.inputHash,
      }
      try {
        await this.#store.appendEvent(this.snapshot.id, event)
      } catch (error) {
        if (attempt < attempts && isVersionConflict(error)) continue
        throw error
      }
      this.snapshot = { ...this.snapshot, events: [...events, event] }
      return
    }
  }

  async fail(
    reason: RunFailureReason,
    detail?: string,
    payload: Record<string, unknown> = {},
  ): Promise<RunResult> {
    await this.update({ failure: { reason, ...(detail !== undefined && { detail }) } }, 'failed')
    await this.event('run_failed', { reason, ...payload }, {}, TERMINAL_EVENT_ATTEMPTS)
    return resultOf(this.snapshot)
  }
}
