import { describe, expect, it } from 'vitest'
import { type RunResult, RunSnapshot, type TicketInit } from '../../src'
import { autoApprove, type FakeModelResponse } from '../../src/testing'
import { sample } from '../agents/intake/load-fixtures'
import { noFindings, pmResponseFor, setup } from './helpers'

const csv = () => sample('synthetic-01')
const intake = (): FakeModelResponse => ({ object: csv().modelResponse })

const resolution = {
  kind: 'duplicate',
  statement: 'TKT-7 と同じ文字化けの報告で、\nそちらで対応する',
  ticketIds: ['TKT-7'],
}

const pmResolving = (proposed: unknown = resolution): FakeModelResponse => ({
  object: {
    ...pmResponseFor(csv()),
    relatedTickets: [{ ticketId: 'TKT-7', relation: 'duplicate', reason: '同じ文字化けの報告' }],
    resolution: proposed,
  },
})

const tickets: TicketInit[] = [{ id: 'TKT-7', title: 'CSV が文字化けする', status: 'open' }]
const ticketSearch = { search: async () => tickets }

const expectStatus = <S extends RunResult['status']>(result: RunResult, status: S) => {
  expect(result.status).toBe(status)
  if (result.status !== status) throw new Error(JSON.stringify(result))
  return result as Extract<RunResult, { status: S }>
}

const startAtGate = async (responses: FakeModelResponse[]) => {
  const ctx = setup([intake(), pmResolving(), ...responses], {
    ticketSearch,
    onHumanGate: async () => undefined,
  })
  const result = expectStatus(await ctx.agent.start({ feedback: csv().feedback }), 'awaiting_human')
  return { ...ctx, result }
}

describe('closing a request without a spec', () => {
  it('asks before the critic at a gate that recommends neither answer', async () => {
    const { result, model } = await startAtGate([])
    expect(model.calls).toHaveLength(2)
    expect(result.gate).toMatchObject({
      kind: 'decision',
      blocking: true,
      title: '仕様を作らずに片付くかの確認',
      question: '仕様を作らずに片付けますか？',
      evidence: ['TKT-7'],
    })
    expect(result.gate.contextSummary.split('\n')).toEqual([
      'PM の見立てでは、既存のチケットと重複している（TKT-7）。',
      'TKT-7 と同じ文字化けの報告で、 そちらで対応する',
      '仕様を作らずに片付けるか、仕様を作って進めるかを選んでください',
    ])
    expect(result.gate.options.map((o) => [o.id, o.recommended])).toEqual([
      ['resolve', false],
      ['proceed', false],
    ])
  })

  it('ends as cancelled with the resolution when the team closes it', async () => {
    const { agent, result } = await startAtGate([])
    const closed = expectStatus(
      await agent.resume({
        runId: result.runId,
        gateId: result.gate.id,
        decision: { type: 'choose', optionId: 'resolve', decidedBy: 'pm-1' },
      }),
      'cancelled',
    )
    expect(closed).toMatchObject({ reason: resolution.statement, resolution })
    const run = await agent.getRun(result.runId)
    expect(RunSnapshot.safeParse(run).success).toBe(true)
    expect(run).toMatchObject({
      status: 'cancelled',
      resolution,
      cancelReason: resolution.statement,
    })
    expect(run.spec).toBeUndefined()
    expect(run.events.find((e) => e.type === 'run_cancelled')?.payload).toEqual({
      reason: resolution.statement,
      gateId: result.gate.id,
      resolution,
    })
    expect(
      run.events.find((e) => e.type === 'stage_completed' && e.payload.stage === 'pm')?.payload,
    ).toMatchObject({ resolution: 'duplicate' })
  })

  it('reviews the same draft and builds the spec when the team goes ahead', async () => {
    const { agent, model, result } = await startAtGate([noFindings()])
    const completed = expectStatus(
      await agent.resume({
        runId: result.runId,
        gateId: result.gate.id,
        decision: { type: 'choose', optionId: 'proceed' },
      }),
      'completed',
    )
    expect(model.calls).toHaveLength(3)
    expect(completed.spec.version).toBe(1)
    expect(completed.spec.relatedTickets?.map((t) => t.ticketId)).toEqual(['TKT-7'])
    expect(completed).not.toHaveProperty('resolution')
    expect((await agent.getRun(result.runId)).resolution).toBeUndefined()
  })

  it('cancels without a resolution when the team rejects the request', async () => {
    const { agent, result } = await startAtGate([])
    const rejected = expectStatus(
      await agent.resume({
        runId: result.runId,
        gateId: result.gate.id,
        decision: { type: 'reject', reason: '対応しない' },
      }),
      'cancelled',
    )
    expect(rejected).toEqual({
      schemaVersion: '1',
      status: 'cancelled',
      runId: result.runId,
      reason: '対応しない',
    })
  })

  it('never closes by itself, even with automatic decisions and timeouts', async () => {
    const { agent } = setup([intake(), pmResolving()], {
      ticketSearch,
      onHumanGate: autoApprove(),
      gateTimeout: { afterMs: 1000, defaultOnTimeout: 'recommended' },
    })
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'awaiting_human')
    expect(result.gate.options.map((o) => o.id)).toEqual(['resolve', 'proceed'])
    expect(result.gate.deadlineAt).toBeDefined()
    expect(result.gate).not.toHaveProperty('defaultOnTimeout')
  })

  it('builds the spec without asking when there is no human gate handler', async () => {
    const { agent, logger } = setup([intake(), pmResolving(), noFindings()], { ticketSearch })
    expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    expect(logger.entries).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        msg: 'resolution was not asked at a gate; building the spec',
      }),
    )
  })

  it('drops a resolution that cites a ticket the search did not find', async () => {
    const { agent } = setup(
      [intake(), pmResolving({ ...resolution, ticketIds: ['TKT-9'] }), noFindings()],
      { ticketSearch, onHumanGate: async () => undefined },
    )
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    const run = await agent.getRun(result.runId)
    expect(run.events.some((e) => e.type === 'gate_opened')).toBe(false)
    expect(
      run.events.find((e) => e.type === 'stage_completed' && e.payload.stage === 'pm')?.payload,
    ).toMatchObject({ droppedResolution: 'unknown_reference' })
  })
})
