import { z } from 'zod'
import { checkUniqueIds } from './common'

export const Ticket = z.object({
  /** 課題管理での ID（'#123'・'PROJ-45' など）。Spec からはこの ID で参照する */
  id: z.string().min(1),
  title: z.string().min(1),
  /** 本文の要約か抜粋 */
  summary: z.string().min(1).optional(),
  /** 課題管理の状態をそのまま写す（'open'・'in progress'・'closed' など） */
  status: z.string().min(1).optional(),
})
export type Ticket = z.infer<typeof Ticket>
export type TicketInit = z.input<typeof Ticket>

export const Tickets = z.array(Ticket).superRefine((tickets, ctx) => {
  checkUniqueIds(ctx, tickets, [])
})
