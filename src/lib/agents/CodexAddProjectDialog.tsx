import { useState } from "react"
import { FolderBrowser } from "@/components/FolderBrowser"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { addCodexProject } from "./useCodexSidebar"

export function CodexAddProjectDialog({ paths, onClose }: { paths: string[]; onClose: () => void }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function add(path: string) {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await addCodexProject(path)
      onClose()
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not add project")
    } finally {
      setSaving(false)
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
    <DialogContent className="min-w-0" showCloseButton={!saving}>
      <DialogHeader>
        <DialogTitle>Add project</DialogTitle>
        <DialogDescription>Choose an existing folder or create one. It will appear in Projects.</DialogDescription>
      </DialogHeader>
      <fieldset disabled={saving} className={`min-w-0 ${saving ? "pointer-events-none opacity-60" : ""}`}>
        <FolderBrowser hostName={null} projectPaths={new Set(paths)} selectsOnly onStart={path => void add(path)} onBack={onClose} />
      </fieldset>
      {saving && <p role="status" className="text-sm text-muted-foreground">Adding project…</p>}
      {error && <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">{error}</p>}
    </DialogContent>
  </Dialog>
}
