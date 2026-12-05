import { useMemo, useState } from "react"
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Folder, Pin, Plus } from "lucide-react"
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
  const otherChats = groups.get(null) ?? []
  const populated = data.projects.filter(project => groups.get(project.path)?.length)
  const anyExpanded = populated.some(project => !closed.includes(project.path))
  const foldLabel = anyExpanded ? "Collapse all projects" : "Expand all projects"
  const list = (items: ActiveSessionInfo[]) => <SessionCardList {...props} sessions={items} lineageSessions={sessions} memberStatusOf={memberStatusOf} showProject={false} hideRecency compact deferIdleCards={sessions.length >= 64} groupCrews={groupCrews} older={{ canLoad: false, loading: false, load: () => {} }} />
  return <div className="flex flex-col gap-4" aria-label="Projects and chats">
    {pinned.length > 0 && <section aria-label="Pinned chats">
      <div className="mb-1 flex items-center gap-2 px-2 text-xs font-semibold text-muted-foreground"><Pin className="size-3" />Pinned</div>
      {list(pinned)}
    </section>}
    <section aria-label="Projects">
      <div className="mb-1 flex items-center gap-1 pl-2 text-xs font-semibold text-muted-foreground"><span className="mr-auto">Projects</span>
        {populated.length > 1 && <Button type="button" size="icon-sm" variant="ghost" aria-label={foldLabel} title={foldLabel}
          onClick={() => setClosed(anyExpanded ? data.projects.map(project => project.path) : [])}>
          {anyExpanded ? <ChevronsDownUp /> : <ChevronsUpDown />}
        </Button>}
        {canAddProjects && <Button size="xs" variant="ghost" onClick={() => setAddingProject(true)}><Plus />Add project</Button>}
      </div>
      {data.projects.map((project) => {
        const items = groups.get(project.path) ?? []
        const open = items.length > 0 && !closed.includes(project.path)
        return <div key={project.path} className="mb-1 last:mb-0">
          <div className="group/project flex items-center rounded-md hover:bg-sidebar-accent/70 focus-within:bg-sidebar-accent/70">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium text-muted-foreground enabled:hover:text-foreground focus-visible:outline-ring" disabled={items.length === 0} title={project.path} aria-expanded={items.length ? open : undefined} onClick={() => setClosed(open ? [...closed, project.path] : closed.filter((path) => path !== project.path))}>
              {items.length > 0
                ? <ChevronRight aria-hidden className={'size-3.5 shrink-0 motion-safe:transition-transform ' + (open ? "rotate-90" : "")} />
                : <Folder aria-hidden className="size-3.5 shrink-0 opacity-70" />}
              <span className="truncate">{project.label}</span>
              {!open && items.length > 0 && <span className="ml-auto text-[11px] tabular-nums">{items.length}</span>}
            </button>
            {onNewFolder && <Button variant="ghost" size="icon-sm" className="text-muted-foreground md:pointer-fine:opacity-0 md:pointer-fine:group-hover/project:opacity-100 md:pointer-fine:group-focus-within/project:opacity-100" title={`New chat in ${project.label}`} aria-label={`New chat in ${project.label}`} onClick={() => onNewFolder(project.path)}><Plus className="size-3" /></Button>}
          </div>
          {open && items.length > 0 && <div className="ml-[1.375rem]">{list(items)}</div>}
        </div>
      })}
    </section>
    {(otherChats.length > 0 || onGeneralChat) && <section aria-label="Other chats">
      <div className="mb-1 flex items-center justify-between pl-2 text-xs text-muted-foreground">Chats
        {onGeneralChat && <Button size="xs" variant="ghost" aria-label="New chat outside a project" title="Start a chat outside a project" onClick={onGeneralChat}><Plus />New chat</Button>}
      </div>
      {list(otherChats)}
    </section>}
    {addingProject && <CodexAddProjectDialog paths={data.projects.map(project => project.path)} onClose={() => setAddingProject(false)} />}
  </div>
}
