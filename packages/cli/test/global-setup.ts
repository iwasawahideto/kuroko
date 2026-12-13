import { fileURLToPath } from 'node:url'
import { build, type Options } from 'tsup'
import config from '../tsup.config'

export default async function setup() {
  await build({
    ...(config as Options),
    entry: [fileURLToPath(new URL('../src/index.ts', import.meta.url))],
    outDir: fileURLToPath(new URL('../dist', import.meta.url)),
    config: false,
    silent: true,
  })
}
