import { readFileSync } from 'node:fs'
import { defineConfig } from 'tsup'
import { baseOptions } from '../../tsup.base'

const { exports } = JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8'))

const entry = Object.fromEntries(
  Object.keys(exports)
    .filter((key) => key !== './package.json')
    .map((key) => key.replace(/^\.\/?/, ''))
    .map((subpath) => {
      const name = subpath ? `${subpath}/index` : 'index'
      return [name, `src/${name}.ts`]
    }),
)

export default defineConfig({
  ...baseOptions,
  entry,
  format: ['esm', 'cjs'],
  splitting: true,
  dts: true,
})
