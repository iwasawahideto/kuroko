import { notImplemented } from '../errors'
import type { ModelPort } from '../ports'

export function createFakeModel(_responses: readonly unknown[] = []): ModelPort {
  throw notImplemented('createFakeModel')
}
