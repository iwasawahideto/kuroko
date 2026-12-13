import { type ZodType, z } from 'zod'
import { Spec } from '../contracts'

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const unwrap = (schema: ZodType): ZodType =>
  schema instanceof z.ZodOptional || schema instanceof z.ZodDefault
    ? unwrap(schema.unwrap() as ZodType)
    : schema

const order = (value: unknown, schema: ZodType | undefined): unknown => {
  const inner = schema && unwrap(schema)
  if (Array.isArray(value)) {
    const element = inner instanceof z.ZodArray ? (inner.element as ZodType) : undefined
    return value.map((item) => order(item, element))
  }
  if (!isPlainObject(value)) return value
  const shape: Record<string, ZodType> = inner instanceof z.ZodObject ? inner.shape : {}
  const known = Object.keys(shape).filter((key) => key in value)
  const extra = Object.keys(value)
    .filter((key) => !(key in shape))
    .sort()
  return Object.fromEntries([...known, ...extra].map((key) => [key, order(value[key], shape[key])]))
}

/** Spec のスキーマ定義の順にキーを並べた JSON（スキーマにないキーは末尾に辞書順）。入力のキー順に左右されない */
export function formatSpecJson(spec: Spec): string {
  return JSON.stringify(order(spec, Spec), null, 2)
}
