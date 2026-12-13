import { z } from 'zod'

export const SCHEMA_VERSION = '1' as const

export const schemaVersion = z.literal(SCHEMA_VERSION)

export const schemaVersionWithDefault = z.literal(SCHEMA_VERSION).default(SCHEMA_VERSION)

export const isoDateTime = z.iso.datetime({ offset: true })
