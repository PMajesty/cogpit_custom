export interface CodexSidebarThread {
  id: string
  name: string
  fileName: string
  archived: boolean
  archivedAt: number
  worker: boolean
  cwd?: string
  projectPath?: string | null
  relativeFileName?: string
  updatedAt?: string
  running?: boolean
  waitingForInput?: boolean
}
export interface SwitchedThread {
  nativeId: string
  sessionId: string
  dirName: string
  fileName: string
  accounts: string[]
  running: boolean
}
export interface CodexSidebarData {
  indexedAccounts?: string[]
  projectsEnabled?: boolean
  switched?: SwitchedThread[]
  projects: Array<{ label: string; path: string }>
  pinned: string[]
  threads: Record<string, CodexSidebarThread>
  names: Record<string, string>
  archived: Record<string, number>
  kept: Record<string, number>
}
