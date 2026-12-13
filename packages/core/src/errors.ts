export type KurokoErrorCode = 'not_implemented'

export class KurokoError extends Error {
  readonly code: KurokoErrorCode

  constructor(code: KurokoErrorCode, message: string) {
    super(message)
    this.name = 'KurokoError'
    this.code = code
  }
}

export function notImplemented(name: string): KurokoError {
  return new KurokoError('not_implemented', `${name} is not implemented yet`)
}
