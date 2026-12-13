import { Spec } from '../contracts'
import type { SpecIssue } from './rules'
import { type SpecLintOptions, specLint } from './spec-lint'

export type ValidateSpecOptions = Omit<SpecLintOptions, 'phase'>

export type SpecValidationResult = { ok: true; spec: Spec } | { ok: false; issues: SpecIssue[] }

export function validateSpec(input: unknown, options?: ValidateSpecOptions): SpecValidationResult {
  const parsed = Spec.safeParse(input)
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((issue) => ({
        code: 'SCHEMA_INVALID',
        severity: 'error',
        message: issue.message,
        path: issue.path.map((key) => (typeof key === 'number' ? key : String(key))),
      })),
    }
  }
  const issues = specLint(parsed.data, { ...options, phase: 'finalize' })
  if (issues.some((issue) => issue.severity === 'error')) {
    return { ok: false, issues }
  }
  return { ok: true, spec: parsed.data }
}
