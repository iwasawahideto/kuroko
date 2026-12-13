import { stdin } from 'node:process'
import { log } from 'node:console'

globalThis.process.stdin.on('data', () => {})
console.log(stdin, log)
