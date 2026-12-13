import type { SpecDraft } from '../../src'
import {
  type GeneratedSpec,
  type GoldenRecord,
  GoldenRecord as GoldenRecordSchema,
} from '../../src/eval'
import { feedbackText, spec, triageResult } from '../fixtures'

export const record = (id: string, split: 'dev' | 'holdout', extra: Partial<GoldenRecord> = {}) =>
  GoldenRecordSchema.parse({
    id,
    split,
    feedback: { source: { kind: 'support_ticket', id, locale: 'ja-JP' }, text: feedbackText },
    expectations: { mustAsk: ['Excel のバージョン'], expectedOutOfScope: ['管理画面のデザイン'] },
    tags: ['synthetic', 'ja'],
    ...extra,
  })

export const draftOf = (): SpecDraft => {
  const { provenance: _provenance, ...rest } = spec()
  return rest
}

export const generated = (
  overrides: Partial<Extract<GeneratedSpec, { kind: 'spec' }>> = {},
): GeneratedSpec => ({
  kind: 'spec',
  spec: spec(),
  phase: 'finalize',
  triage: triageResult(),
  generator: { modelId: 'gen-model', promptVersion: 'pm-v1' },
  ...overrides,
})
