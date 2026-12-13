import { notImplemented } from '../../errors'
import type { RunStore } from '../../ports'

export function inMemoryStore(): RunStore {
  throw notImplemented('inMemoryStore')
}
