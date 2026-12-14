import type { EvalScore, Rubric } from '../contracts'
import type { EvalIssue } from './deterministic'
import { round } from './number'

export interface ScoreStats {
  min: number
  max: number
  /** 母標準偏差 */
  stdev: number
}

interface Judged {
  status: string
  notes: readonly string[]
  issues: readonly EvalIssue[]
  score?: EvalScore | undefined
}

export const judgementReasons = (rubric: Rubric, judged: Judged): string[] => {
  const reasons = judged.status === 'error' || judged.status === 'no_spec' ? [...judged.notes] : []
  for (const issue of judged.issues) {
    if (issue.severity === 'error') reasons.push(`${issue.code}: ${issue.message}`)
  }
  if (judged.score && judged.score.dimensions.length > 0) {
    for (const dimension of judged.score.dimensions) {
      if (dimension.score < rubric.minDimensionScore) {
        const name = rubric.dimensions.find((d) => d.id === dimension.id)?.name ?? dimension.id
        reasons.push(
          `${name} が ${dimension.score} 点（最低 ${rubric.minDimensionScore} 点）: ${dimension.rationale}`,
        )
      }
    }
    if (judged.score.weightedScore < rubric.passThreshold) {
      reasons.push(
        `重み付きスコア ${judged.score.weightedScore.toFixed(3)} が ${rubric.passThreshold.toFixed(2)} 未満`,
      )
    }
  }
  return reasons
}

export const scoreStats = (values: readonly number[]): ScoreStats => {
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length
  return {
    min: Math.min(...values),
    max: Math.max(...values),
    stdev: round(Math.sqrt(variance)),
  }
}

export const uniqueIssues = (issues: readonly EvalIssue[]): EvalIssue[] => {
  const seen = new Set<string>()
  return issues.filter((issue) => {
    const key = JSON.stringify([issue.severity, issue.code, issue.message, issue.path])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
