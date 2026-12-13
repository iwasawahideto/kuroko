import { notImplemented } from '../../errors'
import type { ModelPort } from '../../types'

export type AiSdkModelOptions = {
  model: unknown
  temperature?: number
  maxOutputTokens?: number
}

export function createAiSdkModel(_options: AiSdkModelOptions): ModelPort {
  throw notImplemented('createAiSdkModel')
}
