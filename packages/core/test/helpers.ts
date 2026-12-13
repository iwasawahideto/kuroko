import { expect } from 'vitest'
import type { ZodType } from 'zod'

export const expectValid = <T>(schema: ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value)
  if (!result.success) throw new Error(JSON.stringify(result.error.issues, null, 2))
  return result.data
}

export const expectInvalid = (schema: ZodType, value: unknown, path?: (string | number)[]) => {
  const result = schema.safeParse(value)
  expect(result.success).toBe(false)
  if (path && !result.success) {
    expect(result.error.issues.map((issue) => issue.path)).toContainEqual(path)
  }
}
