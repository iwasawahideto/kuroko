export const KUROKO_ERROR_CODES = [
  'invalid_config',
  'invalid_rubric',
  'invalid_human_decision',
  'invalid_input',
  'invalid_model_output',
  'model_unavailable',
  'not_implemented',
  'run_not_found',
  'version_conflict',
] as const

export type KurokoErrorCode = (typeof KUROKO_ERROR_CODES)[number]

export class KurokoError extends Error {
  readonly code: KurokoErrorCode
  /** model_unavailable のとき、プロバイダが指定した再試行までの待ち時間。コアはバックオフとの長い方だけ待つ */
  declare readonly retryAfterMs?: number
  /** model_unavailable のとき、false ならコアはやり直さずに失敗にする（要求の誤り・認証のエラーなど） */
  declare readonly retryable?: boolean

  constructor(
    code: KurokoErrorCode,
    message: string,
    options?: { cause?: unknown; retryAfterMs?: number; retryable?: boolean },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'KurokoError'
    this.code = code
    if (options?.retryAfterMs !== undefined) this.retryAfterMs = options.retryAfterMs
    if (options?.retryable !== undefined) this.retryable = options.retryable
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
