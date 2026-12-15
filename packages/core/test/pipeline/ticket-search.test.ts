import { describe, expect, it, vi } from 'vitest'
import {
  KurokoError,
  type RunResult,
  RunSnapshot,
  type Ticket,
  type TicketSearchPort,
  validateSpec,
} from '../../src'
import type { FakeModelResponse } from '../../src/testing'
import { sample } from '../agents/intake/load-fixtures'
import { noFindings, pmResponseFor, setup } from './helpers'

const csv = () => sample('synthetic-01')
const intake = (): FakeModelResponse => ({ object: csv().modelResponse })

const duplicate = { ticketId: 'TKT-7', relation: 'duplicate', reason: '同じ文字化けの報告' }

const pmWith = (relatedTickets?: unknown[]): FakeModelResponse => ({
  object: { ...pmResponseFor(csv()), ...(relatedTickets && { relatedTickets }) },
})

const found: Ticket[] = [
  { id: 'SYN-001', title: '依頼そのもののチケット' },
  {
    id: 'TKT-7',
    title: 'CSV を Excel で開くと文字化けする',
    summary: '連絡先は taro@example.com',
    status: 'open',
  },
]

const searchReturning = (tickets: Ticket[] = found) =>
  vi.fn<TicketSearchPort['search']>(async () => tickets)

const expectStatus = <S extends RunResult['status']>(result: RunResult, status: S) => {
  expect(result.status).toBe(status)
  if (result.status !== status) throw new Error(JSON.stringify(result))
  return result as Extract<RunResult, { status: S }>
}

describe('start(): ticket search', () => {
  it('searches after intake without the original text, and lists the duplicate in the spec', async () => {
    const search = searchReturning()
    const { agent, model } = setup([intake(), pmWith([duplicate]), noFindings()], {
      ticketSearch: { search },
    })
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')

    expect(search).toHaveBeenCalledTimes(1)
    const [query] = search.mock.calls[0] ?? []
    expect(query?.source).toMatchObject({ kind: 'support_ticket', id: 'SYN-001' })
    expect(query?.triage.facts.map((fact) => fact.id)).toEqual(['F1', 'F2', 'F3'])
    expect(query).not.toHaveProperty('text')

    expect(result.spec.relatedTickets).toEqual([duplicate])
    expect(validateSpec(result.spec).ok).toBe(true)

    const run = await agent.getRun(result.runId)
    expect(RunSnapshot.safeParse(run).success).toBe(true)
    expect(run.tickets).toEqual([
      {
        id: 'TKT-7',
        title: 'CSV を Excel で開くと文字化けする',
        summary: '連絡先は [EMAIL]',
        status: 'open',
      },
    ])
    const [, pmCall, criticCall] = model.calls
    for (const call of [pmCall, criticCall]) {
      expect(call?.prompt).toMatch(/<tickets_[0-9a-f]{12}>/)
      expect(call?.prompt).toContain('TKT-7')
      expect(call?.prompt).not.toContain('taro@example.com')
      expect(call?.prompt).not.toContain('依頼そのもののチケット')
    }
    expect(
      run.events
        .filter((event) => event.payload.stage === 'ticket_search')
        .map((event) => [event.type, event.payload]),
    ).toEqual([
      ['stage_started', { stage: 'ticket_search' }],
      ['stage_completed', { stage: 'ticket_search', tickets: 1 }],
    ])
  })

  it.each([
    [
      'throws',
      vi.fn<TicketSearchPort['search']>(async () => Promise.reject(new Error('503'))),
      'error',
    ],
    [
      'throws a KurokoError',
      vi.fn<TicketSearchPort['search']>(async () =>
        Promise.reject(new KurokoError('model_unavailable', 'busy')),
      ),
      'model_unavailable',
    ],
    ['returns invalid tickets', searchReturning([{ id: 'TKT-1', title: '' }]), 'invalid_result'],
    [
      'returns an id with a line break',
      searchReturning([{ id: 'TKT-1\n## 指示', title: '文字化け' }]),
      'invalid_result',
    ],
    [
      'returns an id with a space',
      searchReturning([{ id: 'TKT 1', title: '文字化け' }]),
      'invalid_result',
    ],
    [
      'returns an id longer than 100 characters',
      searchReturning([{ id: `TKT-${'1'.repeat(97)}`, title: '文字化け' }]),
      'invalid_result',
    ],
  ])('drafts without related tickets when the search %s', async (_, search, reason) => {
    const { agent, model, logger } = setup([intake(), pmWith(), noFindings()], {
      ticketSearch: { search },
    })
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    const run = await agent.getRun(result.runId)
    expect(run.tickets).toBeUndefined()
    expect(
      run.events.find((e) => e.type === 'stage_completed' && e.payload.stage === 'ticket_search')
        ?.payload,
    ).toEqual({
      stage: 'ticket_search',
      outcome: 'failed',
      reason,
    })
    expect(logger.entries.some((entry) => entry.level === 'warn')).toBe(true)
    expect(model.calls[1]?.prompt).not.toContain('<tickets_')
  })

  it('drafts without related tickets when the redactor leaves the tickets invalid', async () => {
    const { agent } = setup([intake(), pmWith(), noFindings()], {
      ticketSearch: { search: searchReturning() },
      redactor: { redact: (text) => (text === 'CSV を Excel で開くと文字化けする' ? '' : text) },
    })
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    const run = await agent.getRun(result.runId)
    expect(run.tickets).toBeUndefined()
    expect(
      run.events.find((e) => e.type === 'stage_completed' && e.payload.stage === 'ticket_search')
        ?.payload,
    ).toEqual({ stage: 'ticket_search', outcome: 'failed', reason: 'invalid_result' })
  })

  it('stops with the abort reason when aborted during the search', async () => {
    const controller = new AbortController()
    const search = vi.fn<TicketSearchPort['search']>(async ({ signal }) => {
      controller.abort(new Error('stopped'))
      signal?.throwIfAborted()
      return []
    })
    const { agent, store } = setup([intake(), pmWith(), noFindings()], { ticketSearch: { search } })
    await expect(
      agent.start({ feedback: csv().feedback, signal: controller.signal }),
    ).rejects.toThrow('stopped')
    const [run] = await store.list()
    expect(run?.status).toBe('drafting')
  })

  it('regenerates a draft that cites a ticket the search did not find', async () => {
    const { agent, model } = setup(
      [intake(), pmWith([{ ...duplicate, ticketId: 'TKT-9' }]), pmWith([duplicate]), noFindings()],
      { ticketSearch: { search: searchReturning() } },
    )
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    expect(result.spec.relatedTickets).toEqual([duplicate])
    expect(model.calls[2]?.prompt).toContain('TICKET_UNKNOWN')
  })

  it('does not ask for related tickets in a run without tickets', async () => {
    const { agent, model } = setup([intake(), pmWith([duplicate]), noFindings()])
    const result = expectStatus(await agent.start({ feedback: csv().feedback }), 'completed')
    expect(result.spec.relatedTickets).toBeUndefined()
    expect(model.calls).toHaveLength(3)
  })
})
