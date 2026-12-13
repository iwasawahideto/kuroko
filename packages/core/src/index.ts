import { notImplemented } from './errors'
import type { ReqPmAgent, ReqPmConfig } from './types'

export * from './contracts'
export type { KurokoErrorCode } from './errors'
export { KurokoError } from './errors'
export * from './lint'
export type * from './ports'
export type * from './types'

export function createReqPmAgent(_config: ReqPmConfig): ReqPmAgent {
  throw notImplemented('createReqPmAgent')
}
