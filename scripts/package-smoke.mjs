import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const { values: options } = parseArgs({
  options: {
    tarballs: { type: 'string' },
    keep: { type: 'boolean', default: false },
  },
})

const entries = ['', '/adapters/ai-sdk', '/adapters/memory', '/eval', '/testing']
const allowedInTarball = /^(dist\/.+|README\.md|LICENSE|package\.json)$/

function step(message) {
  process.stdout.write(`\n▶ ${message}\n`)
}

function run(command, args, { cwd, allowFailure = false } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    env: { ...process.env, npm_config_allow_file: 'root' },
  })
  if (result.error) throw result.error
  if (!allowFailure && result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} exited with ${result.status}\n${result.stdout}\n${result.stderr}`,
    )
  }
  return result
}

function packTarballs(destination) {
  for (const pkg of ['core', 'cli']) {
    if (!existsSync(join(repoRoot, 'packages', pkg, 'dist'))) {
      throw new Error(`packages/${pkg}/dist is missing. Run \`npm run build\` first.`)
    }
  }
  run(
    'npm',
    [
      'pack',
      '--workspace=packages/core',
      '--workspace=packages/cli',
      `--pack-destination=${destination}`,
    ],
    { cwd: repoRoot },
  )
}

function findTarball(dir, prefix) {
  const name = readdirSync(dir).find((file) => file.startsWith(prefix) && file.endsWith('.tgz'))
  if (!name) throw new Error(`no ${prefix}*.tgz in ${dir}`)
  return join(dir, name)
}

function checkTarballContents(tarball) {
  const files = run('tar', ['-tzf', tarball])
    .stdout.split('\n')
    .filter(Boolean)
    .map((entry) => entry.replace(/^package\//, ''))
  const unexpected = files.filter((file) => !allowedInTarball.test(file))
  assert.deepEqual(unexpected, [], `unexpected files in ${tarball}`)
  for (const required of ['package.json', 'README.md', 'dist/index.js']) {
    assert.ok(files.includes(required), `${required} is missing from ${tarball}`)
  }
  process.stdout.write(`  ${files.length} files: ${files.join(', ')}\n`)
}

function typescriptVersion() {
  const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8'))
  const version = lock.packages?.['node_modules/typescript']?.version
  if (!version) throw new Error('typescript is not in package-lock.json')
  return version
}

const esmCheck = `
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createReqPmAgent, KurokoError } from '@kuroko/core'
import { createAiSdkModel } from '@kuroko/core/adapters/ai-sdk'
import { inMemoryStore } from '@kuroko/core/adapters/memory'
import { runDataset, scoreSpec } from '@kuroko/core/eval'
import { createFakeModel } from '@kuroko/core/testing'

const isNotImplemented = (error) => error instanceof KurokoError && error.code === 'not_implemented'
assert.throws(() => createReqPmAgent({ model: {}, store: {} }), isNotImplemented)
assert.throws(() => createAiSdkModel({ model: null }), isNotImplemented)
assert.throws(() => inMemoryStore(), isNotImplemented)
assert.throws(() => createFakeModel(), isNotImplemented)
await assert.rejects(scoreSpec({}), isNotImplemented)
await assert.rejects(runDataset({ path: 'x' }), isNotImplemented)

const pkg = createRequire(import.meta.url)('@kuroko/core/package.json')
assert.equal(pkg.name, '@kuroko/core')

const names = {}
for (const entry of ${JSON.stringify(entries)}) {
  names[entry] = Object.keys(await import('@kuroko/core' + entry)).sort()
}
process.stdout.write(JSON.stringify(names))
`

const cjsCheck = `
const assert = require('node:assert/strict')
const { createReqPmAgent, KurokoError } = require('@kuroko/core')
const { createAiSdkModel } = require('@kuroko/core/adapters/ai-sdk')
const { inMemoryStore } = require('@kuroko/core/adapters/memory')
const { runDataset, scoreSpec } = require('@kuroko/core/eval')
const { createFakeModel } = require('@kuroko/core/testing')

const isNotImplemented = (error) => error instanceof KurokoError && error.code === 'not_implemented'
assert.throws(() => createReqPmAgent({ model: {}, store: {} }), isNotImplemented)
assert.throws(() => createAiSdkModel({ model: null }), isNotImplemented)
assert.throws(() => inMemoryStore(), isNotImplemented)
assert.throws(() => createFakeModel(), isNotImplemented)
assert.equal(require('@kuroko/core/package.json').name, '@kuroko/core')

;(async () => {
  await assert.rejects(scoreSpec({}), isNotImplemented)
  await assert.rejects(runDataset({ path: 'x' }), isNotImplemented)
  const names = {}
  for (const entry of ${JSON.stringify(entries)}) {
    names[entry] = Object.keys(require('@kuroko/core' + entry)).sort()
  }
  process.stdout.write(JSON.stringify(names))
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
`

const typeAssertions = (prefix) => `
type IsAny<T> = 0 extends 1 & T ? true : false
type ExpectFalse<T extends false> = T
export type NoAny = [
  ExpectFalse<IsAny<typeof ${prefix}createReqPmAgent>>,
  ExpectFalse<IsAny<typeof ${prefix}KurokoError>>,
  ExpectFalse<IsAny<typeof createAiSdkModel>>,
  ExpectFalse<IsAny<typeof inMemoryStore>>,
  ExpectFalse<IsAny<typeof scoreSpec>>,
  ExpectFalse<IsAny<typeof runDataset>>,
  ExpectFalse<IsAny<typeof createFakeModel>>,
]
`

const esmTypes = `
import { createReqPmAgent, KurokoError, type KurokoErrorCode, type ModelPort, type ReqPmAgent, type ReqPmConfig, type RunStore } from '@kuroko/core'
import { createAiSdkModel } from '@kuroko/core/adapters/ai-sdk'
import { inMemoryStore } from '@kuroko/core/adapters/memory'
import { runDataset, scoreSpec } from '@kuroko/core/eval'
import { createFakeModel } from '@kuroko/core/testing'
// @ts-expect-error deep imports outside of exports must not resolve
import * as deepImport from '@kuroko/core/dist/index.js'

export { deepImport }
export const factory: (config: ReqPmConfig) => ReqPmAgent = createReqPmAgent
export const model: ModelPort = createAiSdkModel({ model: null })
export const store: RunStore = inMemoryStore()
export const fake: ModelPort = createFakeModel()
export const code: KurokoErrorCode = new KurokoError('not_implemented', 'x').code
${typeAssertions('')}
`

const cjsTypes = `
import core = require('@kuroko/core')
import aiSdk = require('@kuroko/core/adapters/ai-sdk')
import memory = require('@kuroko/core/adapters/memory')
import evaluation = require('@kuroko/core/eval')
import testing = require('@kuroko/core/testing')

const { createAiSdkModel } = aiSdk
const { inMemoryStore } = memory
const { runDataset, scoreSpec } = evaluation
const { createFakeModel } = testing

export const factory: (config: core.ReqPmConfig) => core.ReqPmAgent = core.createReqPmAgent
export const model: core.ModelPort = createAiSdkModel({ model: null })
export const store: core.RunStore = inMemoryStore()
${typeAssertions('core.')}
`

const tsconfig = (compilerOptions) =>
  JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        lib: ['ES2022', 'DOM'],
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        types: [],
        ...compilerOptions,
      },
      files: ['types-esm.ts', 'types-cjs.cts'],
    },
    null,
    2,
  )

const workDir = mkdtempSync(join(tmpdir(), 'kuroko-smoke-'))
try {
  const tarballDir = options.tarballs ? resolve(options.tarballs) : join(workDir, 'tarballs')
  if (!options.tarballs) {
    step('npm pack (core, cli)')
    mkdirSync(tarballDir)
    packTarballs(tarballDir)
  }
  const coreTarball = findTarball(tarballDir, 'kuroko-core-')
  const cliTarball = findTarball(tarballDir, 'kuroko-cli-')

  step(`tarball contents: ${coreTarball}`)
  checkTarballContents(coreTarball)
  step(`tarball contents: ${cliTarball}`)
  checkTarballContents(cliTarball)

  const project = join(workDir, 'project')
  mkdirSync(project)
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({ name: 'kuroko-smoke', private: true, type: 'module' }, null, 2),
  )

  step('install tarballs into a fresh project outside the repository')
  run(
    'npm',
    [
      'install',
      '--no-audit',
      '--no-fund',
      '--no-package-lock',
      coreTarball,
      cliTarball,
      'zod@^4',
      `typescript@${typescriptVersion()}`,
    ],
    { cwd: project },
  )
  process.stdout.write(run('npm', ['ls', '--all', '@kuroko/core', 'zod'], { cwd: project }).stdout)

  step('runtime: ESM import and CJS require')
  writeFileSync(join(project, 'esm.mjs'), esmCheck)
  writeFileSync(join(project, 'cjs.cjs'), cjsCheck)
  const esmNames = JSON.parse(run(process.execPath, ['esm.mjs'], { cwd: project }).stdout)
  const cjsNames = JSON.parse(run(process.execPath, ['cjs.cjs'], { cwd: project }).stdout)
  assert.deepEqual(cjsNames, esmNames, 'ESM and CJS entry points must export the same names')
  for (const entry of entries) {
    process.stdout.write(`  @kuroko/core${entry}: ${esmNames[entry].join(', ')}\n`)
  }

  step('types: moduleResolution node16 and bundler')
  writeFileSync(join(project, 'types-esm.ts'), esmTypes)
  writeFileSync(join(project, 'types-cjs.cts'), cjsTypes)
  writeFileSync(
    join(project, 'tsconfig.node16.json'),
    tsconfig({ module: 'Node16', moduleResolution: 'Node16' }),
  )
  writeFileSync(
    join(project, 'tsconfig.bundler.json'),
    tsconfig({ module: 'Preserve', moduleResolution: 'Bundler' }),
  )
  const tsc = join(project, 'node_modules/typescript/bin/tsc')
  for (const config of ['tsconfig.node16.json', 'tsconfig.bundler.json']) {
    run(process.execPath, [tsc, '-p', config], { cwd: project })
    process.stdout.write(`  ${config}: ok\n`)
  }

  step('cli: node dist/index.js --help and bin "kuroko"')
  const cliDir = join(project, 'node_modules/@kuroko/cli')
  const cliPackage = JSON.parse(readFileSync(join(cliDir, 'package.json'), 'utf8'))
  assert.deepEqual(cliPackage.bin, { kuroko: './dist/index.js' })
  const help = run(process.execPath, ['dist/index.js', '--help'], { cwd: cliDir })
  assert.match(help.stdout, /kuroko <command> \[options\]/)
  const bin = join(
    project,
    'node_modules/.bin',
    process.platform === 'win32' ? 'kuroko.cmd' : 'kuroko',
  )
  assert.ok(existsSync(bin), 'node_modules/.bin/kuroko is missing')
  const version = run(bin, ['--version'], { cwd: project }).stdout.trim()
  assert.equal(version, cliPackage.version)
  const notImplemented = run(bin, ['validate', '--spec', 'spec.json'], {
    cwd: project,
    allowFailure: true,
  })
  assert.equal(notImplemented.status, 5)
  assert.match(notImplemented.stderr, /not implemented/)
  process.stdout.write(`  kuroko --version: ${version}\n`)

  process.stdout.write('\n✔ package smoke test passed\n')
} finally {
  if (options.keep) process.stdout.write(`\nkept ${workDir}\n`)
  else rmSync(workDir, { recursive: true, force: true })
}
