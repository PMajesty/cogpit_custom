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
export interface CodexSidebarData {
  projects: Array<{ label: string; path: string }>
  pinned: string[]
  threads: Record<string, CodexSidebarThread>
  names: Record<string, string>
  archived: Record<string, number>
  kept: Record<string, number>
}
