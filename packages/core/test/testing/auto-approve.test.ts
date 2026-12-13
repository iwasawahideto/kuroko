import { describe, expect, it } from 'vitest'
import type { Assumption, HumanGate, SpecDraft } from '../../src'
import { autoApprove } from '../../src/testing'
import { humanGate, spec } from '../fixtures'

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

  describe('when approving would confirm an inferred assumption', () => {
    const approveGate = (): HumanGate => ({
      ...humanGate(),
      options: [
        {
          id: 'approve',
          label: '確定する',
          consequences: '前提を確認済みにする',
          recommended: true,
        },
        { id: 'revise', label: '差し戻す', consequences: '作り直す', recommended: false },
      ],
    })
    const draftWith = (assumption: Partial<Assumption>): SpecDraft => {
      const { provenance: _provenance, ...draft } = spec()
      return {
        ...draft,
        assumptions: [
          {
            id: 'A1',
            statement: '対象は管理画面だけである',
            source: 'inferred',
            riskIfWrong: 'medium',
            needsConfirmation: true,
            ...assumption,
          },
        ],
      }
    }

    it('does not choose approve', async () => {
      await expect(
        autoApprove()(approveGate(), { ...ctx, draft: draftWith({}) }),
      ).resolves.toBeUndefined()
    })

    it('still chooses approve when the assumption is confirmed or not inferred', async () => {
      for (const draft of [
        draftWith({ needsConfirmation: false, riskIfWrong: 'low' }),
        draftWith({ source: 'default' }),
      ]) {
        await expect(autoApprove()(approveGate(), { ...ctx, draft })).resolves.toMatchObject({
          optionId: 'approve',
        })
      }
    })

    it('still chooses a recommended option other than approve', async () => {
      await expect(
        autoApprove()(humanGate(), { ...ctx, draft: draftWith({}) }),
      ).resolves.toMatchObject({ optionId: 'A' })
    })
  })
})
