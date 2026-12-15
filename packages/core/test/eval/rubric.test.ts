import { describe, expect, it } from 'vitest'
import { defineRubric, Rubric } from '../../src'
import { defaultRubric } from '../../src/eval'
import { rubricInit } from '../fixtures'

describe('defaultRubric (default-v1)', () => {
  it('has the seven dimensions and weights of §9.1', () => {
    expect(defaultRubric.id).toBe('default-v1')
    expect(defaultRubric.version).toBe('2')
    expect(defaultRubric.dimensions.map((d) => [d.id, d.weight])).toEqual([
      ['grounding', 0.2],
      ['testability', 0.2],
      ['boundary_clarity', 0.15],
      ['ambiguity_handling', 0.15],
      ['completeness', 0.15],
      ['scope_discipline', 0.1],
      ['actionability', 0.05],
    ])
    const total = defaultRubric.dimensions.reduce((sum, d) => sum + d.weight, 0)
    expect(total).toBeCloseTo(1, 10)
    expect(Rubric.safeParse(defaultRubric).success).toBe(true)
  })

  it('writes a distinct, non-empty anchor for each score from 0 to 4', () => {
    for (const dimension of defaultRubric.dimensions) {
      expect(
        dimension.anchors.map((a) => a.score),
        dimension.id,
      ).toEqual([0, 1, 2, 3, 4])
      const descriptions = dimension.anchors.map((a) => a.description.trim())
      expect(
        descriptions.every((d) => d.length >= 10),
        dimension.id,
      ).toBe(true)
      expect(new Set(descriptions).size, dimension.id).toBe(5)
    }
  })

  it('counts prohibitions, and negative constraints as prohibitions, in the boundary anchors', () => {
    const boundary = defaultRubric.dimensions.find((d) => d.id === 'boundary_clarity')
    expect(boundary?.description).toContain('禁止事項')
    for (const score of [3, 4]) {
      const anchor = boundary?.anchors.find((a) => a.score === score)?.description
      expect(anchor, String(score)).toContain('禁止事項')
      expect(anchor, String(score)).toContain('constraints')
    }
  })

  it('passes at 0.8 with every dimension at 2 or more', () => {
    expect(defaultRubric.passThreshold).toBe(0.8)
    expect(defaultRubric.minDimensionScore).toBe(2)
  })
})

describe('defineRubric', () => {
  it('accepts a custom rubric and rejects weights that do not sum to 1', () => {
    expect(defineRubric(rubricInit()).id).toBe('test-rubric')
    const [first, ...rest] = rubricInit().dimensions
    if (!first) throw new Error('fixture')
    expect(() =>
      defineRubric({ ...rubricInit(), dimensions: [{ ...first, weight: 0.5 }, ...rest] }),
    ).toThrow(expect.objectContaining({ code: 'invalid_rubric' }))
  })

  it('rejects a dimension with fewer than five anchors', () => {
    const [first, ...rest] = rubricInit().dimensions
    if (!first) throw new Error('fixture')
    expect(() =>
      defineRubric({
        ...rubricInit(),
        dimensions: [{ ...first, anchors: first.anchors.slice(0, 4) }, ...rest],
      }),
    ).toThrow(expect.objectContaining({ code: 'invalid_rubric' }))
  })
})
