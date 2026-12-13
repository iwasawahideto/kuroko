import type { Options } from 'tsup'

export const baseOptions = {
  target: 'node22',
  sourcemap: true,
  treeshake: true,
  clean: true,
} satisfies Options
