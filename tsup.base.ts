import type { Options } from 'tsup'

export const baseOptions = {
  target: 'node20',
  sourcemap: true,
  treeshake: true,
  clean: true,
} satisfies Options
