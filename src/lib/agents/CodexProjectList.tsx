import { useMemo, useState } from "react"
import { ChevronRight, Folder, Pin, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useLocalStorage } from "@/hooks/useLocalStorage"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import type { CodexSidebarData } from "../../../shared/session/codex-sidebar"
import { SessionCardList, type SessionListSharedProps } from "../../components/LiveSessions/SessionCardList"
import type { ActiveSessionInfo } from "../../components/LiveSessions/types"
import { groupByCodexProject } from "./codexSidebarGroups"
import { CodexAddProjectDialog } from "./CodexAddProjectDialog"
import type { MemberStatus } from "../../components/LiveSessions/crew"

export function CodexProjectList({ data, sessions, onNewFolder, onGeneralChat, canAddProjects = false, groupCrews = true, memberStatusOf, ...props }: SessionListSharedProps & {
  data: CodexSidebarData
  sessions: ActiveSessionInfo[]
  onGeneralChat?: () => void
  onNewFolder?: (cwd: string) => void
  canAddProjects?: boolean
  groupCrews?: boolean
  memberStatusOf?: (member: ActiveSessionInfo) => MemberStatus
}) {
  const [addingProject, setAddingProject] = useState(false)
  const [closed, setClosed] = useLocalStorage<string[]>(useDeviceScopedKey("codex-collapsed-projects"), [])
  const { isPinned } = props
  const { pinned, groups } = useMemo(() => {
    const pinned = sessions.filter(s => !s.archived && isPinned?.(s))
    const pinnedIds = new Set(pinned.map(s => s.sessionId))
    return { pinned, groups: groupByCodexProject(sessions.filter(s => !pinnedIds.has(s.sessionId)), data) }
  }, [sessions, isPinned, data])
  const list = (items: ActiveSessionInfo[]) => <SessionCardList {...props} sessions={items} lineageSessions={sessions} memberStatusOf={memberStatusOf} showProject={false} hideRecency compact deferIdleCards={sessions.length >= 64} groupCrews={groupCrews} older={{ canLoad: false, loading: false, load: () => {} }} />
  return <div className="flex flex-col gap-3" aria-label="Projects and chats">
    {pinned.length > 0 && <section aria-label="Pinned chats">
      <div className="mb-1 flex items-center gap-2 px-2 text-xs text-muted-foreground"><Pin className="size-3" />Pinned</div>
      {list(pinned)}
    </section>}
    <section aria-label="Projects">
      <div className="mb-1 flex items-center justify-between pl-2 text-xs text-muted-foreground">Projects
        {canAddProjects && <Button size="xs" variant="ghost" onClick={() => setAddingProject(true)}><Plus />Add project</Button>}
      </div>
      {data.projects.map((project) => {
        const items = groups.get(project.path) ?? []
        const open = !closed.includes(project.path)
        return <div key={project.path}>
          <div className="group flex items-center">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent" aria-expanded={open} onClick={() => setClosed(open ? [...closed, project.path] : closed.filter((path) => path !== project.path))}>
              <ChevronRight className={`size-3 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} /><Folder className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{project.label}</span><span className="ml-auto text-xs text-muted-foreground">{items.length || ""}</span>
            </button>
            {onNewFolder && <Button variant="ghost" size="icon-sm" aria-label={`New chat in ${project.label}`} onClick={() => onNewFolder(project.path)}><Plus className="size-3" /></Button>}
          </div>
          {open && items.length > 0 && <div className="ml-4 border-l pl-1">{list(items)}</div>}
        </div>
      })}
    </section>
    <section aria-label="Other chats">
      <div className="mb-1 flex items-center justify-between pl-2 text-xs text-muted-foreground">Chats
        {onGeneralChat && <Button size="xs" variant="ghost" aria-label="New chat outside a project" title="Start a chat outside a project" onClick={onGeneralChat}><Plus />New chat</Button>}
      </div>
      {list(groups.get(null) ?? [])}
    </section>
    {addingProject && <CodexAddProjectDialog paths={data.projects.map(project => project.path)} onClose={() => setAddingProject(false)} />}
  </div>
}
