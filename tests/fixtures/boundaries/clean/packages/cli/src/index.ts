import { createReqPmAgent } from '@kuroko/core'
import { inMemoryStore } from '@kuroko/core/adapters/memory'

console.log(createReqPmAgent, inMemoryStore, process.stdin)
