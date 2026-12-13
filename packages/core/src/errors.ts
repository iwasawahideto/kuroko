export const KUROKO_ERROR_CODES = [
  'invalid_config',
  'invalid_rubric',
  'invalid_human_decision',
  'invalid_model_output',
  'model_unavailable',
  'not_implemented',
  'version_conflict',
] as const

export type KurokoErrorCode = (typeof KUROKO_ERROR_CODES)[number]

export class KurokoError extends Error {
  readonly code: KurokoErrorCode

  constructor(code: KurokoErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'KurokoError'
    this.code = code
  }
}

export function isKurokoError(error: unknown): error is KurokoError {
  if (typeof error !== 'object' || error === null) return false
  const { name, code } = error as { name?: unknown; code?: unknown }
  return name === 'KurokoError' && (KUROKO_ERROR_CODES as readonly unknown[]).includes(code)
}

export function notImplemented(name: string): KurokoError {
  return new KurokoError('not_implemented', `${name} is not implemented yet`)
}
