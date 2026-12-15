import type { Options } from 'tsup'

export const baseOptions = {
  target: 'node26',
  sourcemap: true,
  treeshake: true,
  clean: true,
} satisfies Options
