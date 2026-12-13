import { z } from 'zod'

export const SCHEMA_VERSION = '1' as const

export const schemaVersion = z.literal(SCHEMA_VERSION)

export const schemaVersionWithDefault = z.literal(SCHEMA_VERSION).default(SCHEMA_VERSION)

export const isoDateTime = z.iso.datetime({ offset: true })

type IssuePath = (string | number)[]

export const checkUniqueIds = (
  ctx: z.RefinementCtx,
  items: readonly { id: string }[],
  path: IssuePath,
): void => {
  const seen = new Set<string>()
  items.forEach((item, index) => {
    if (seen.has(item.id)) {
      ctx.addIssue({
        code: 'custom',
        message: `Duplicate id "${item.id}"`,
        path: [...path, index, 'id'],
      })
    }
    seen.add(item.id)
  })
}

export const checkKnownIds = (
  ctx: z.RefinementCtx,
  ids: readonly string[],
  known: ReadonlySet<string>,
  path: IssuePath,
  label: string,
): void => {
  ids.forEach((id, index) => {
    if (!known.has(id)) {
      ctx.addIssue({
        code: 'custom',
        message: `Unknown ${label} id "${id}"`,
        path: [...path, index],
      })
    }
  })
}
