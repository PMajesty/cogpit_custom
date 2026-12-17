import { Archive, Pencil } from "lucide-react"
import { cn } from "@/lib/utils"
import { useRenameDialog } from "./useRenameDialog"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"

interface ProjectContextMenuProps {
  children: React.ReactNode
  projectLabel: string
  customName?: string
  /** Extra classes for the trigger wrapper (e.g. sticky positioning). */
  className?: string
  onRename: (name: string) => void
  /** Idle, unarchived sessions "Archive idle sessions" would hide. */
  archivableCount?: number
  onArchiveIdle?: () => void
}

export function ProjectContextMenu({
  children,
  projectLabel,
  customName,
  className,
  onRename,
  archivableCount = 0,
  onArchiveIdle,
}: ProjectContextMenuProps) {
  const { openRename, renameDialog } = useRenameDialog("project", projectLabel, customName, onRename)

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger render={<div className={cn("w-full", className)} />}>
          {children}
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-44">
          <ContextMenuGroup>
            <ContextMenuItem onClick={openRename}>
              <Pencil data-icon="inline-start" />
              Rename project
            </ContextMenuItem>
          </ContextMenuGroup>
          {onArchiveIdle && (
            <>
              <ContextMenuSeparator />
              <ContextMenuGroup>
                <ContextMenuItem onClick={onArchiveIdle} disabled={archivableCount === 0}>
                  <Archive data-icon="inline-start" />
                  {archivableCount > 0
                    ? `Archive ${archivableCount} idle ${archivableCount === 1 ? "session" : "sessions"}`
                    : "Archive idle sessions"}
                </ContextMenuItem>
              </ContextMenuGroup>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>

      {renameDialog}
    </>
  )
}
