import { notImplemented } from '../errors'
import type { ModelPort } from '../types'

export function createFakeModel(_responses: readonly unknown[] = []): ModelPort {
  throw notImplemented('createFakeModel')
}
