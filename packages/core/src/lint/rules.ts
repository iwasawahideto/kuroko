export type SpecIssueSeverity = 'error' | 'warning' | 'info'

export const SPEC_LINT_RULES = {
  AC_EMPTY: 'error',
  AC_UNVERIFIABLE: 'error',
  AC_NO_TRACE: 'error',
  CODE_FINDING_UNKNOWN: 'error',
  OOS_EMPTY: 'error',
  PRIORITY_EMPTY: 'error',
  ASSUMPTION_UNMARKED: 'error',
  OPEN_BLOCKING: 'error',
  DECISION_COMBINATION_MISSING: 'error',
  DECISION_CONDITION_UNKNOWN: 'error',
  FOLDED_WITHOUT_PRECONDITION: 'error',
  FOLDED_PRECONDITION_NOT_FALSE: 'error',
  DECISION_AFTER_EMPTY: 'error',
  DECISION_ROW_UNKNOWN: 'error',
  DECISION_AC_UNCOVERED: 'error',
  SCENARIO_CHANGE_MISSING: 'error',
  SCENARIO_MISMATCH: 'error',
  SCOPE_CREEP: 'warning',
  METRIC_UNSOURCED: 'warning',
  DECISION_TABLE_MISSING: 'warning',
  TERM_UNDEFINED: 'info',
} as const satisfies Record<string, SpecIssueSeverity>

export type SpecLintRuleId = keyof typeof SPEC_LINT_RULES

export type SpecIssueCode = SpecLintRuleId | 'SCHEMA_INVALID'

export interface SpecIssue {
  code: SpecIssueCode
  severity: SpecIssueSeverity
  message: string
  path: (string | number)[]
}

export const UNVERIFIABLE_TERMS: readonly string[] = [
  '使いやす',
  '使い易',
  '分かりやす',
  'わかりやす',
  '見やす',
  '快適',
  '早い',
  '早く',
  '速い',
  '速く',
  'いい感じ',
  '良い感じ',
  'スムーズ',
  '直感的',
  '便利',
  'シンプル',
  'ストレスなく',
  'ストレスフリー',
  'きれい',
  '綺麗',
  '適切',
  '最適',
  'user-friendly',
  'easy to use',
  'intuitive',
  'fast',
  'quick',
  'quickly',
  'smooth',
  'smoothly',
  'seamless',
  'better',
  'improved',
]

export const SCOPE_CREEP_MIN_COVERAGE = 0.3

export const MAX_MISSING_COMBINATIONS = 20

export const MAX_COVERAGE_STEPS = 10_000
