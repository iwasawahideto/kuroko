import { describe, it } from 'vitest'
import { EvalScore, Rubric, RubricDimension } from '../../src'
import { evalScore, rubricInit } from '../fixtures'
import { expectInvalid, expectValid } from '../helpers'

describe('RubricDimension', () => {
  it('accepts five distinct anchors', () => {
    expectValid(RubricDimension, rubricInit().dimensions[0])
  })

  it('rejects four anchors and duplicated scores', () => {
    const dimension = rubricInit().dimensions[0]
    if (!dimension) throw new Error('fixture')
    expectInvalid(RubricDimension, { ...dimension, anchors: dimension.anchors.slice(0, 4) }, [
      'anchors',
    ])
    const duplicated = dimension.anchors.map((anchor) => ({ ...anchor, score: 0 }))
    expectInvalid(RubricDimension, { ...dimension, anchors: duplicated }, ['anchors'])
  })
})

describe('Rubric', () => {
  it('accepts weights summing to 1.0 within tolerance', () => {
    const rubric = rubricInit()
    const [first, ...rest] = rubric.dimensions
    if (!first) throw new Error('fixture')
    expectValid(Rubric, { ...rubric, dimensions: [{ ...first, weight: 0.4009 }, ...rest] })
  })

  it('rejects duplicate dimension ids', () => {
    const rubric = rubricInit()
    const [first, second, third] = rubric.dimensions
    if (!first || !second || !third) throw new Error('fixture')
    expectInvalid(Rubric, { ...rubric, dimensions: [first, { ...second, id: first.id }, third] }, [
      'dimensions',
      1,
      'id',
    ])
  })

  it('rejects weights outside tolerance and fewer than 3 dimensions', () => {
    const rubric = rubricInit()
    const [first, ...rest] = rubric.dimensions
    if (!first) throw new Error('fixture')
    expectInvalid(Rubric, { ...rubric, dimensions: [{ ...first, weight: 0.402 }, ...rest] }, [
      'dimensions',
    ])
    expectInvalid(Rubric, { ...rubric, dimensions: rubric.dimensions.slice(0, 2) }, ['dimensions'])
  })
})

describe('EvalScore', () => {
  it('accepts a valid score', () => {
    expectValid(EvalScore, evalScore())
  })

  it('rejects out-of-range scores', () => {
    expectInvalid(EvalScore, { ...evalScore(), weightedScore: 1.5 }, ['weightedScore'])
    expectInvalid(
      EvalScore,
      { ...evalScore(), dimensions: [{ id: 'g', score: 5, rationale: 'r' }] },
      ['dimensions', 0, 'score'],
    )
  })
})
