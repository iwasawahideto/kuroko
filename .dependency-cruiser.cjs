const coreExports = require('./packages/core/package.json').exports
const corePublicSubpaths = Object.keys(coreExports)
  .filter((key) => key !== '.')
  .map((key) => key.replace(/^\.\//, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))

module.exports = {
  forbidden: [
    {
      name: 'core-imports-no-other-workspace',
      comment: 'packages/core must not import other workspaces (cli, adapters).',
      severity: 'error',
      from: { path: '^packages/core/' },
      to: { path: ['^packages/(?!core/)', '(^|/)node_modules/@kuroko/', '^@kuroko/'] },
    },
    {
      name: 'consumer-no-core-relative-path',
      comment:
        'cli and adapters must import @kuroko/core by package name, not by a path into packages/core.',
      severity: 'error',
      from: { path: '^packages/(cli|adapters)/' },
      to: { path: '^packages/core/' },
    },
    {
      name: 'consumer-only-core-exports',
      comment:
        'cli and adapters may only import the subpaths listed in the exports of @kuroko/core.',
      severity: 'error',
      from: { path: '^packages/(cli|adapters)/' },
      to: {
        path: ['^@kuroko/core/', '(^|/)node_modules/@kuroko/core/'],
        pathNot: [
          `^@kuroko/core/(${corePublicSubpaths.join('|')})$`,
          '(^|/)node_modules/@kuroko/core/(dist/|package\\.json$)',
        ],
      },
    },
  ],
  options: {
    doNotFollow: { path: ['node_modules', '(^|/)dist/'] },
    preserveSymlinks: true,
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
  },
}
