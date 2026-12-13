import { z } from 'zod'

export const logger = { console: 'not the global' }
export const schema = z.string()
export function createReqPmAgent() {
  return logger.console
}
