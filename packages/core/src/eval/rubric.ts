import { Rubric, type RubricInit } from '../contracts'
import { KurokoError } from '../errors'

export function defineRubric(input: RubricInit): Rubric {
  const parsed = Rubric.safeParse(input)
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
      .join('; ')
    throw new KurokoError('invalid_rubric', `Invalid rubric: ${detail}`, { cause: parsed.error })
  }
  return parsed.data
}
