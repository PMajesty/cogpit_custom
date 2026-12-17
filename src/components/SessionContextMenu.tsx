import { useState } from "react"
import { Archive, ArchiveRestore, Copy, Trash2, Pencil, Pin, PinOff } from "lucide-react"
import { useRenameDialog } from "./useRenameDialog"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"

interface SessionContextMenuProps {
  children: React.ReactNode
  sessionLabel: string
  customName?: string
  pinned?: boolean
  onTogglePin?: () => void
  onDuplicate?: () => void
  onDelete?: () => void
  onRename?: (name: string) => void
  onArchive?: () => void
  onUnarchive?: () => void
  /** A running session cannot be archived — it would only come straight back. */
  archiveDisabled?: boolean
}

export function SessionContextMenu({
  children,
  sessionLabel,
  customName,
  onDuplicate,
  onDelete,
  onRename,
  onArchive,
  onUnarchive,
  archiveDisabled = false,
  pinned,
  onTogglePin,
}: SessionContextMenuProps) {
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<boolean | undefined>(undefined)
  const { openRename, renameDialog } = useRenameDialog("session", sessionLabel, customName, onRename)

  const hasActions = onTogglePin || onRename || onDuplicate || onArchive || onUnarchive

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger render={<div className="w-full" />}>{children}</ContextMenuTrigger>
        <ContextMenuContent className="min-w-44">
          {hasActions && (
            <ContextMenuGroup>
              {onTogglePin && <ContextMenuItem onClick={onTogglePin}>
                {pinned ? <PinOff /> : <Pin />}{pinned ? "Unpin chat" : "Pin chat"}
              </ContextMenuItem>}
              {onRename && (
                <ContextMenuItem onClick={openRename}>
                  <Pencil data-icon="inline-start" />
                  Rename session
                </ContextMenuItem>
              )}
              {onDuplicate && (
                <ContextMenuItem onClick={onDuplicate}>
                  <Copy data-icon="inline-start" />
                  Duplicate session
                </ContextMenuItem>
              )}
              {onUnarchive ? (
                <ContextMenuItem onClick={onUnarchive}>
                  <ArchiveRestore data-icon="inline-start" />
                  Restore from archive
                </ContextMenuItem>
              ) : onArchive && (
                <ContextMenuItem onClick={onArchive} disabled={archiveDisabled}>
                  <Archive data-icon="inline-start" />
                  {archiveDisabled ? "Archive (stop the session first)" : "Archive session"}
                </ContextMenuItem>
              )}
            </ContextMenuGroup>
          )}
          {onDelete && (
            <>
              {hasActions && <ContextMenuSeparator />}
              <ContextMenuGroup>
                <ContextMenuItem
                  variant="destructive"
                  onClick={() => setShowDeleteConfirm(true)}
                >
                  <Trash2 data-icon="inline-start" />
                  Delete session
                </ContextMenuItem>
              </ContextMenuGroup>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>

      {showDeleteConfirm !== undefined && <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete session?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete{" "}
              <span className="font-medium text-foreground">{sessionLabel}</span>.
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={() => {
                onDelete?.()
                setShowDeleteConfirm(false)
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>}

      {renameDialog}
    </>
  )
}
