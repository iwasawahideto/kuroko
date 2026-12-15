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

/** 一時的な失敗（レート制限・タイムアウト）は KurokoError('model_unavailable')、やり直しても通らない失敗はそれに { retryable: false } を添え、構造化出力の不正は KurokoError('invalid_model_output') で投げる。リトライはコアが判断する */
export interface ModelPort {
  /** 構造化出力だけを返す。自由文は返させない */
  generateObject<T>(args: GenerateObjectArgs<T>): Promise<GenerateObjectResult<T>>
}
