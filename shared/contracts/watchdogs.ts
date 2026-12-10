export interface ChatWatchdog {
  id: string
  message: string
  minutes: number
  nextDueAt: number | null
  latest?: { state: string; reason?: string }
}
export interface WatchedChat {
  sessionId: string
  count: number
}
