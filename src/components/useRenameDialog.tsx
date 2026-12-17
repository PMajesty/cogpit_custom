import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"

export function useRenameDialog(
  kind: "project" | "session",
  label: string,
  currentName: string | undefined,
  onRename: ((name: string) => void) | undefined,
) {
  const [open, setOpen] = useState<boolean>()
  const [value, setValue] = useState("")
  const input = useRef<HTMLInputElement>(null)
  const id = `${kind}-rename`

  function openRename() {
    setValue(currentName ?? "")
    setOpen(true)
    requestAnimationFrame(() => input.current?.select())
  }

  // A long sidebar can have hundreds of rows. Mount only after the first rename.
  const renameDialog = open !== undefined && (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-foreground">Rename {kind}</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Give this {kind} a custom name. Clear to reset to default.
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={(event) => {
          event.preventDefault()
          onRename?.(value)
          setOpen(false)
        }}>
          <Field>
            <FieldLabel htmlFor={id}>{kind === "project" ? "Project" : "Session"} name</FieldLabel>
            <Input id={id} ref={input} value={value} onChange={(event) => setValue(event.target.value)} placeholder={label} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm">Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
  return { openRename, renameDialog }
}
