import { createReqPmAgent } from '@wasao/kuroko'
import { inMemoryStore } from '@wasao/kuroko/adapters/memory'

console.log(createReqPmAgent, inMemoryStore, process.stdin)
