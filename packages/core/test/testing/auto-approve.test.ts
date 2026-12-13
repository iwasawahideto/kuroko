import { describe, expect, it } from 'vitest'
import type { HumanGate } from '../../src'
import { autoApprove } from '../../src/testing'
import { humanGate } from '../fixtures'

const ctx = { runId: 'run-1' }

describe('autoApprove', () => {
  it('chooses the recommended option', async () => {
    await expect(autoApprove()(humanGate(), ctx)).resolves.toEqual({
      type: 'choose',
      optionId: 'A',
      decidedBy: 'autoApprove',
    })
    await expect(autoApprove({ decidedBy: 'ci' })(humanGate(), ctx)).resolves.toMatchObject({
      decidedBy: 'ci',
    })
  })

  it('never decides a risk gate', async () => {
    const risk: HumanGate = { ...humanGate(), kind: 'risk' }
    await expect(autoApprove()(risk, ctx)).resolves.toBeUndefined()
  })

  it('does not decide a gate without a recommended option', async () => {
    const missingInfo: HumanGate = { ...humanGate(), kind: 'missing_info', options: [] }
    await expect(autoApprove()(missingInfo, ctx)).resolves.toBeUndefined()
    const noRecommendation: HumanGate = {
      ...humanGate(),
      options: humanGate().options.map((o) => ({ ...o, recommended: false })),
    }
    await expect(autoApprove()(noRecommendation, ctx)).resolves.toBeUndefined()
  })
})
