import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  type EvalScore,
  type HumanGate,
  RunEvent,
  type RunFailureReason,
  RunResult,
  RunSnapshot,
  RunStatus,
  type Spec,
} from '../../src'
import { humanGate, runSnapshot, spec } from '../fixtures'
import { expectInvalid, expectValid } from '../helpers'

describe('RunStatus', () => {
  it('covers every state of the pipeline', () => {
    expect(RunStatus.options).toEqual([
      'created',
      'intaking',
      'needs_input',
      'drafting',
      'critiquing',
      'awaiting_human',
      'finalizing',
      'completed',
      'failed',
      'cancelled',
    ])
  })
})

describe('RunEvent', () => {
  it('accepts a valid event and defaults payload', () => {
    const { payload: _, ...event } = runSnapshot().events[0] ?? {}
    expect(expectValid(RunEvent, event).payload).toEqual({})
  })

  it('rejects an unknown type and a negative seq', () => {
    const event = runSnapshot().events[0]
    expectInvalid(RunEvent, { ...event, type: 'run_paused' }, ['type'])
    expectInvalid(RunEvent, { ...event, seq: -1 }, ['seq'])
  })
})

describe('RunSnapshot', () => {
  it('accepts a valid snapshot', () => {
    expectValid(RunSnapshot, runSnapshot())
  })

  it('rejects an unknown status, version 0 and a non-ISO timestamp', () => {
    expectInvalid(RunSnapshot, { ...runSnapshot(), status: 'paused' }, ['status'])
    expectInvalid(RunSnapshot, { ...runSnapshot(), version: 0 }, ['version'])
    expectInvalid(RunSnapshot, { ...runSnapshot(), updatedAt: 'yesterday' }, ['updatedAt'])
  })

  it('requires inputHash and does not require the raw text', () => {
    const { inputHash: _, ...withoutHash } = runSnapshot()
    expectInvalid(RunSnapshot, withoutHash, ['inputHash'])
    expect(expectValid(RunSnapshot, runSnapshot()).input).not.toHaveProperty('text')
  })

  it('keeps decisions as records tied to a gate', () => {
    const parsed = expectValid(RunSnapshot, {
      ...runSnapshot(),
      decisions: [
        {
          gateId: 'gate-0',
          gateKind: 'missing_info',
          decision: { type: 'answer', text: '管理者のみ' },
          decidedAt: '2026-12-01T00:00:00.500Z',
        },
      ],
    })
    expect(parsed.decisions[0]).toMatchObject({ gateId: 'gate-0', auto: false })
    expectInvalid(RunSnapshot, { ...runSnapshot(), decisions: [{ type: 'answer', text: 'a' }] }, [
      'decisions',
      0,
      'gateId',
    ])
  })

  it('requires the field that each status depends on', () => {
    const { gate: _, ...withoutGate } = runSnapshot()
    expectInvalid(RunSnapshot, withoutGate, ['gate'])
    expectInvalid(RunSnapshot, { ...withoutGate, status: 'needs_input' }, ['gate'])
    expectInvalid(RunSnapshot, { ...runSnapshot(), status: 'needs_input' }, ['gate', 'kind'])
    expectValid(RunSnapshot, {
      ...runSnapshot(),
      status: 'needs_input',
      gate: { ...humanGate(), kind: 'missing_info', options: [] },
    })
    expectInvalid(RunSnapshot, { ...withoutGate, status: 'completed' }, ['spec'])
    expectValid(RunSnapshot, { ...withoutGate, status: 'completed', spec: spec() })
    expectInvalid(RunSnapshot, { ...withoutGate, status: 'failed' }, ['failure'])
    expectValid(RunSnapshot, { ...withoutGate, status: 'cancelled' })
    expectValid(RunSnapshot, { ...withoutGate, status: 'drafting' })
  })

  it('accepts a failed snapshot with a reason', () => {
    expectValid(RunSnapshot, {
      ...runSnapshot(),
      status: 'failed',
      gate: undefined,
      failure: { reason: 'no_human_gate_handler' },
    })
  })
})

describe('RunResult', () => {
  it.each([
    { schemaVersion: '1', status: 'completed', runId: 'run-1', spec: spec() },
    { schemaVersion: '1', status: 'awaiting_human', runId: 'run-1', gate: humanGate() },
    { schemaVersion: '1', status: 'failed', runId: 'run-1', reason: 'no_human_gate_handler' },
    { schemaVersion: '1', status: 'cancelled', runId: 'run-1', reason: 'rejected by PM' },
  ])('accepts $status', (result) => {
    expectValid(RunResult, result)
  })

  it('rejects an unknown failure reason and a gate-less awaiting_human', () => {
    expectInvalid(RunResult, { schemaVersion: '1', status: 'failed', runId: 'r', reason: 'oops' }, [
      'reason',
    ])
    expectInvalid(RunResult, { schemaVersion: '1', status: 'awaiting_human', runId: 'r' }, ['gate'])
  })

  it('narrows by status at the type level', () => {
    const narrow = (result: RunResult) => {
      switch (result.status) {
        case 'completed':
          expectTypeOf(result.spec).toEqualTypeOf<Spec>()
          expectTypeOf(result.score).toEqualTypeOf<EvalScore | undefined>()
          return
        case 'awaiting_human':
          expectTypeOf(result.gate).toEqualTypeOf<HumanGate>()
          return
        case 'failed':
          expectTypeOf(result.reason).toEqualTypeOf<RunFailureReason>()
          return
        case 'cancelled':
          expectTypeOf(result.reason).toEqualTypeOf<string | undefined>()
          return
        default:
          expectTypeOf(result).toBeNever()
      }
    }
    expect(narrow).toBeTypeOf('function')
    expectTypeOf<RunResult['status']>().toEqualTypeOf<
      'completed' | 'awaiting_human' | 'failed' | 'cancelled'
    >()
    expectTypeOf<Extract<RunResult, { status: 'awaiting_human' }>>().not.toHaveProperty('spec')
  })

  it('includes no_human_gate_handler as a failure reason', () => {
    expectTypeOf<'no_human_gate_handler'>().toExtend<RunFailureReason>()
  })
})
