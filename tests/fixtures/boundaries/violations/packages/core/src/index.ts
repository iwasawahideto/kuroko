import { run } from '../../cli/src/index'
import '@kuroko/cli'

console.log(run)
process.stdin.on('data', () => {})
const { stdin } = process
globalThis.console.error(stdin)
