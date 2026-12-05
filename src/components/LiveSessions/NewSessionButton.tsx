import { ChevronDown, FolderOpen, Loader2, MessageSquare, Plus } from "lucide-react"

import { ProjectSwitcherList, useProjectList } from "@/components/ProjectSwitcherList"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { AgentKind } from "@/lib/agents"
import { openFolderBrowser } from "@/lib/folders"
import { shortcutLabel } from "@/lib/keybindings"

/** The project the sidebar is focused on, which New session starts in at once. */
export interface NewSessionProject {
  dirName: string
  cwd?: string
  label: string
}

interface NewSessionButtonProps {
  quickStart?: boolean
  onGeneralChat?: () => void
  recentChats?: readonly { key: string; title: string; open: () => void }[]
  /** Null when the sidebar is not focused on a project. */
  project: NewSessionProject | null
  onNewSession: (dirName: string, cwd?: string) => void
  onNewFolder: (cwd: string) => void
  defaultAgentKind: AgentKind
  creatingSession?: boolean
  /** The project picker's open state, held by the list so its empty state can open it too. */
  pickerOpen: boolean
  onPickerOpenChange: (open: boolean) => void
}

function NewIcon({ creatingSession }: { creatingSession?: boolean }) {
  return creatingSession
    ? <Loader2 data-icon="inline-start" className="animate-spin" />
    : <Plus data-icon="inline-start" />
}

/**
 * The sidebar's New session control. Focused on a project, it starts there;
 * the list's options reach any other folder. The chat sidebar offers a new
 * chat and recent conversations, while the project sidebar offers projects.
 */
export function NewSessionButton({
  project,
  quickStart = false,
  onGeneralChat,
  recentChats,
  onNewSession,
  onNewFolder,
  defaultAgentKind,
  creatingSession,
  pickerOpen,
  onPickerOpenChange,
}: NewSessionButtonProps) {
  const projects = useProjectList(pickerOpen && !recentChats)

  if (project) {
    const label = `New session in ${project.label}`
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="shrink-0"
        disabled={creatingSession}
        onClick={() => onNewSession(project.dirName, project.cwd)}
        aria-label={label}
        title={label}
      >
        <NewIcon creatingSession={creatingSession} />
      </Button>
    )
  }

  const choose = (start: () => void) => {
    onPickerOpenChange(false)
    start()
  }
  const direct = quickStart && onGeneralChat
  return (
    <div className={direct ? "flex shrink-0 items-center rounded-md bg-[color-mix(in_srgb,var(--primary)_76%,var(--sidebar))] text-primary-foreground" : "contents"}>
      {direct && <Button type="button" variant="ghost" size="icon-sm" aria-label="New chat" disabled={creatingSession} title="Start a chat outside a project"
        className="rounded-r-none text-inherit hover:bg-primary-foreground/10 hover:text-inherit" onClick={onGeneralChat}>
        <NewIcon creatingSession={creatingSession} />
      </Button>}
      <Popover open={pickerOpen} onOpenChange={onPickerOpenChange}>
        <PopoverTrigger
          render={<Button type="button" variant="ghost" size="icon-sm" className={direct ? "h-8 w-7 rounded-l-none border-l border-primary-foreground/20 text-inherit hover:bg-primary-foreground/10 hover:text-inherit" : "shrink-0"} />}
          disabled={creatingSession}
          aria-label={recentChats ? "New chat menu" : "New session"}
          title={direct ? "More chat options" : recentChats ? "New chat" : `Start a new session (${shortcutLabel("newSession")})`}
        >
          {direct ? <ChevronDown className="size-3.5" /> : <NewIcon creatingSession={creatingSession} />}
        </PopoverTrigger>
        <PopoverContent align="start" className={recentChats ? "w-72 max-w-[calc(100vw-2rem)] overflow-y-auto p-1" : "w-96 max-w-[calc(100vw-2rem)] p-0"}>
          {onGeneralChat && !direct && <Button variant="ghost" className="w-full justify-start" onClick={() => choose(onGeneralChat)}>
            <Plus />{recentChats ? "New chat" : "New chat outside a project"}
          </Button>}
          {recentChats ? (
            <>
              <Button variant="ghost" className="w-full justify-start" onClick={() => choose(openFolderBrowser)}>
                <FolderOpen />New chat in folder…
              </Button>
              {recentChats.length > 0 && <div role="group" aria-label="Recent chats" className="mt-1 border-t pt-1">
                <div className="px-2 py-1 text-xs text-muted-foreground">Recent chats</div>
                {recentChats.map((chat) => (
                  <Button key={chat.key} variant="ghost" className="w-full min-w-0 justify-start" title={chat.title} onClick={() => choose(chat.open)}>
                    <MessageSquare className="shrink-0 text-muted-foreground" />
                    <span className="truncate">{chat.title}</span>
                  </Button>
                ))}
              </div>}
            </>
          ) : (
            <ProjectSwitcherList
              projects={projects}
              defaultAgentKind={defaultAgentKind}
              onNewSession={(dirName, cwd) => choose(() => onNewSession(dirName, cwd))}
              onNewFolder={(cwd) => choose(() => onNewFolder(cwd))}
            />
          )}
        </PopoverContent>
      </Popover>
    </div>
  )
}
