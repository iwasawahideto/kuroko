import { z } from 'zod'

export const schema = z.string()
export function createReqPmAgent() {
  return schema
}
