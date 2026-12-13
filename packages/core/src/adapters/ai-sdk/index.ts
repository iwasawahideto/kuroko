import { notImplemented } from '../../errors'
import type { ModelPort } from '../../ports'

export type AiSdkModelOptions = {
  model: unknown
  temperature?: number
  maxOutputTokens?: number
}

export function createAiSdkModel(_options: AiSdkModelOptions): ModelPort {
  throw notImplemented('createAiSdkModel')
}
