export interface LoggerOptions {
  console?: boolean
}

export type Sinks = { console: string }

export class Sink {
  console(): string {
    return 'sink'
  }
}

export const options: LoggerOptions = { console: true }
export const sinks: Sinks = { console: 'stderr' }
export const written = new Sink().console()
