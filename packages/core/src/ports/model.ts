import type { ZodType } from 'zod'

export interface GenerateObjectArgs<T> {
  schema: ZodType<T>
  system: string
  prompt: string
  temperature?: number
  maxOutputTokens?: number
  abortSignal?: AbortSignal
}

export interface GenerateObjectResult<T> {
  object: T
  usage?: { inputTokens: number; outputTokens: number }
  modelId: string
}

export interface ModelPort {
  /** 構造化出力だけを返す。自由文は返させない */
  generateObject<T>(args: GenerateObjectArgs<T>): Promise<GenerateObjectResult<T>>
}
