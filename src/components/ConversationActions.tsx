import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { AGENT_KINDS, descriptorFor } from "@/lib/agents"
import { activeComposer } from "@/plugins/composerBridge"
import type { ComposerAttachment } from "../../shared/session/composerContext"
import { ClipboardCheck } from "lucide-react"
import { authFetch } from "@/lib/auth"
import { conversationStateFor } from "@/lib/conversationState"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { connectionLabel, useProviderAccounts } from "@/lib/agents/providerAccounts"
import { Textarea } from "@/components/ui/textarea"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

const TEMPLATE = "Goal:\n\nDecisions and changes:\n\nTests or checks:\n\nNext step:\n"

export function ConversationActions({ sessionId, onOpen, open: transferOpen, initialTarget, onOpenChange }: {
  sessionId: string
  onOpen: (dirName: string, fileName: string) => void
  open: boolean
  initialTarget?: string
  onOpenChange: (open: boolean) => void
}) {
  const [reviewOpen, setReviewOpen] = useState(false)
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([])
  const [includedImages, setIncludedImages] = useState<string[]>([])
  const open = transferOpen || reviewOpen
  const [review, setReview] = useState<{ patch: string; base: string; omittedUntracked: number } | null>(null)
  const [testNotes, setTestNotes] = useState("")
  const [previewError, setPreviewError] = useState("")
  const owner = useMemo(() => conversationStateFor(sessionId), [sessionId])
  const state = useSyncExternalStore(owner.subscribe, owner.snapshot)
  const report = useProviderAccounts(open)
  const [target, setTarget] = useState(initialTarget ?? "")
  const [message, setMessage] = useState(TEMPLATE)
  const [busy, setBusy] = useState(false)
  const [recoveredSessionId, setRecoveredSessionId] = useState("")
  const [error, setError] = useState<string | null>(null)
  const attempt = useRef<{ id: string; payload: string } | null>(null)
  const [pendingDestination, setPendingDestination] = useState<{ dirName: string; fileName: string; epoch: number } | null>(null)
  const [closeCompleted, setCloseCompleted] = useState(!open)
  const ownerEpoch = useRef(0)
  useEffect(() => {
    if (!open) return
    setCloseCompleted(false)
    if (initialTarget) setTarget(initialTarget)
  }, [open, initialTarget])
  useEffect(() => {
    if (!transferOpen) return
    const draft = activeComposer()?.snapshot()
    setAttachments(draft && JSON.parse(draft.scope.identity)[1] === sessionId ? draft.draft.attachments.filter((item) => !item.contextId) : [])
    setIncludedImages([])
  }, [transferOpen, sessionId])
  useEffect(() => {
    const epoch = ownerEpoch.current
    return () => { ownerEpoch.current = epoch + 1 }
  }, [sessionId])
  useEffect(() => {
    if (!closeCompleted || !pendingDestination || pendingDestination.epoch !== ownerEpoch.current) return
    setPendingDestination(null)
    onOpen(pendingDestination.dirName, pendingDestination.fileName)
  }, [closeCompleted, pendingDestination, onOpen])
  const source = state.conversation?.binding
  const reviewPackage = review ? `Base: ${review.base}\nTests (reported by caller): ${testNotes.trim() || "Not supplied"}\n\n${review.patch}` : ""
  const destinations = [
    ...AGENT_KINDS.map((agent) => ({ key: agent, agent, instanceId: "default", label: connectionLabel(agent, "default") })),
    ...(report?.listing?.instances ?? []).filter((account) => !account.retired).map((account) => ({ key: account.id, agent: account.agent, instanceId: account.id, label: connectionLabel(account.agent, account.id, account) })),
  ].filter((option) => reviewOpen ? descriptorFor(option.agent).capabilities.readOnlyReview : option.agent !== source?.agent || option.instanceId !== source.instanceId)
  const destination = destinations.find((option) => option.key === target)
  const targetLabel = destination?.label
  const supportsImages = !!destination && descriptorFor(destination.agent).capabilities.imageInput
  const images = supportsImages ? attachments.filter((item) => includedImages.includes(item.id)).map(({ data, mediaType }) => ({ data, mediaType })) : []
  const imagesTooLarge = images.length > 4 || images.reduce((length, image) => length + image.data.length, 0) > 4_000_000
  async function previewReview() {
    if (busy || !source?.cwd) return
    const epoch = ownerEpoch.current
    setBusy(true); setPreviewError(""); setError(null)
    try {
      const response = await authFetch("/api/conversation-transition", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "review-preview", sessionId }) })
      const result = await response.json()
      if (epoch !== ownerEpoch.current) return
      if (!response.ok) throw new Error(result.error || "Could not capture the diff")
      setReview(result)
    } catch (cause) {
      if (epoch === ownerEpoch.current) setPreviewError(cause instanceof Error ? cause.message : "Could not capture the diff")
    } finally { if (epoch === ownerEpoch.current) setBusy(false) }
  }
  async function transition() {
    if (imagesTooLarge || busy || !state.conversation || !destination || state.pendingTransition || (reviewOpen ? !reviewPackage : !message.trim() || message.trim() === TEMPLATE.trim())) return
    const epoch = ownerEpoch.current
    const body = { sessionId, expectedRevision: state.conversation.revision, agent: destination.agent, instanceId: destination.instanceId, ...(reviewOpen ? { action: "review-start", reviewPackage } : { mode: "handoff", message, ...(images.length ? { images } : {}) }) }
    const payload = JSON.stringify(body)
    if (!attempt.current || attempt.current.payload !== payload) attempt.current = { id: crypto.randomUUID(), payload }
    setBusy(true); setError(null)
    try {
      const response = await authFetch("/api/conversation-transition", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, commandId: attempt.current.id }) })
      const result = await response.json() as { error?: string; dirName?: string; fileName?: string; sessionId?: string }
      if (epoch !== ownerEpoch.current) return
      if (!response.ok) throw new Error(result.error || "Transfer failed")
      window.dispatchEvent(new Event("cogpit-command-accepted"))
      if (reviewOpen) { setReviewOpen(false); setReview(null); setTestNotes("") }
      else setIncludedImages([])
      if (!reviewOpen && result.dirName && result.fileName) {
        setPendingDestination({ dirName: result.dirName, fileName: result.fileName, epoch })
      }
      onOpenChange(false); attempt.current = null
    } catch (cause) {
      if (epoch === ownerEpoch.current) {
        setError(cause instanceof Error ? cause.message : "Transfer failed")
        window.dispatchEvent(new Event("cogpit-command-accepted"))
      }
    } finally { if (epoch === ownerEpoch.current) setBusy(false) }
  }
  async function resolveHandoff(confirmNotCreated = false) {
    if (!state.pendingTransition) return
    if (confirmNotCreated && !window.confirm("Confirm you inspected the target provider’s history and no session was created for this handoff. This releases the conversation so you can start a new handoff.")) return
    const epoch = ownerEpoch.current
    setBusy(true); setError(null)
    try {
      const response = await authFetch("/api/conversation-transition", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "resolve", sessionId, commandId: state.pendingTransition.id, confirmNotCreated, targetSessionId: confirmNotCreated ? undefined : recoveredSessionId || state.pendingTransition.sessionId }) })
      const result = await response.json() as { error?: string; dirName?: string; fileName?: string; sessionId?: string }
      if (epoch !== ownerEpoch.current) return
      if (!response.ok) throw new Error(result.error || "Handoff reconciliation failed")
      attempt.current = null
      window.dispatchEvent(new Event("cogpit-command-accepted"))
      if (result.dirName && result.fileName) onOpen(result.dirName, result.fileName)
    } catch (cause) { if (epoch === ownerEpoch.current) setError(cause instanceof Error ? cause.message : "Handoff reconciliation failed") } finally { if (epoch === ownerEpoch.current) setBusy(false) }
  }
  return <div className="flex flex-col gap-2 px-3 empty:hidden">
    {source?.cwd && source.sessionId === sessionId && <Button className="self-start" type="button" size="xs" variant="ghost" onClick={() => { setError(null); setReviewOpen(true) }}><ClipboardCheck data-icon="inline-start" /> Invite to review</Button>}
    {state.conversation && state.conversation.binding.sessionId !== sessionId && state.currentAddress && <Button size="xs" variant="outline" onClick={() => onOpen(state.currentAddress!.dirName, state.currentAddress!.fileName)}>Open current conversation session</Button>}
    {state.pendingTransition && <Alert><AlertDescription className="flex flex-col gap-2"><p>A provider handoff needs reconciliation. Inspect the target provider’s history before choosing a recovery action.</p><Input aria-label="Recovered session ID" placeholder={state.pendingTransition.sessionId || "Native session ID found in history"} value={recoveredSessionId} onChange={(event) => setRecoveredSessionId(event.target.value)} /><Button size="xs" disabled={busy || !(recoveredSessionId || state.pendingTransition.sessionId)} onClick={() => void resolveHandoff()}>Attach recovered session</Button><Button size="xs" variant="outline" disabled={busy} onClick={() => void resolveHandoff(true)}>Confirm no session was created</Button></AlertDescription></Alert>}
    {(open || !closeCompleted) && <Dialog open={open} onOpenChange={(next) => { if (reviewOpen) setReviewOpen(next); else onOpenChange(next) }} onOpenChangeComplete={(isOpen) => setCloseCompleted(!isOpen)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{reviewOpen ? "Invite to review" : "Transfer task"}</DialogTitle>
          <DialogDescription>{reviewOpen ? "Send a frozen diff for a one-shot review, without project or tool access. Results appear in Crew and do not start a turn in this chat." : "Start a new session in the same project. Only the package and images you select below are sent as the first prompt. The original chat and draft stay here."}</DialogDescription>
        </DialogHeader>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="transfer-connection">Destination connection</FieldLabel>
            <Select value={target || null} disabled={busy} onValueChange={(value) => { setTarget(value ?? ""); setIncludedImages([]) }}>
              <SelectTrigger id="transfer-connection" aria-label="Destination connection"><SelectValue placeholder="Choose a connection">{targetLabel || undefined}</SelectValue></SelectTrigger>
              <SelectContent><SelectGroup>{destinations.map((option) => <SelectItem key={option.key} value={option.key}>{option.label}</SelectItem>)}</SelectGroup></SelectContent>
            </Select>
          </Field>
          {reviewOpen ? <Field>
            <Button className="self-start" type="button" size="xs" variant="outline" disabled={busy} onClick={() => void previewReview()}>{review ? "Recapture diff" : "Preview current diff"}</Button>
            {previewError && <p role="alert" className="text-xs text-destructive">{previewError}</p>}
            {review && <>
              <FieldDescription>Base {review.base.slice(0, 12)} · {review.omittedUntracked} untracked files omitted. Check the diff for secrets before sending.</FieldDescription>
              <pre tabIndex={0} aria-label="Frozen diff" className="max-h-48 overflow-auto rounded border p-2 text-xs">{review.patch}</pre>
              <FieldLabel htmlFor="review-tests">Test results (optional)</FieldLabel>
              <Textarea id="review-tests" maxLength={4000} value={testNotes} onChange={(event) => setTestNotes(event.target.value)} />
            </>}
          </Field> : <Field>
            <FieldLabel htmlFor="transfer-package">Package to send</FieldLabel>
            <Textarea id="transfer-package" className="min-h-36 max-h-56" maxLength={24000} value={message} onChange={(event) => setMessage(event.target.value)} />
            <FieldDescription>Review for secrets before sending. Chat history, tool permissions and unselected attachments are not copied.</FieldDescription>
            {supportsImages && attachments.length > 0 && <fieldset className="flex flex-wrap gap-2">
              <legend className="text-xs text-muted-foreground">Include images from this draft (optional)</legend>
              {attachments.map((item, index) => <label key={item.id} className="flex items-center gap-1 rounded border p-1 text-xs">
                <input type="checkbox" aria-label={`Include image ${index + 1}`} checked={includedImages.includes(item.id)} onChange={(event) => setIncludedImages(event.target.checked ? [...includedImages, item.id] : includedImages.filter((id) => id !== item.id))} />
                <img alt={`Draft image ${index + 1}`} className="h-9 w-12 object-contain" src={`data:${item.mediaType};base64,${item.data}`} />
              </label>)}
            </fieldset>}
            {imagesTooLarge && <p role="alert" className="text-xs text-destructive">Select at most four images, up to 3 MB combined.</p>}
          </Field>}
          <Button disabled={imagesTooLarge || busy || !source || source.sessionId !== sessionId || !destination || (reviewOpen ? !reviewPackage : !message.trim() || message.trim() === TEMPLATE.trim()) || !!state.pendingTransition} onClick={() => void transition()}>
            {busy ? "Working…" : reviewOpen ? (destination ? `Send review to ${targetLabel}` : "Send review") : destination ? `Transfer to ${targetLabel}` : "Transfer task"}
          </Button>
        </FieldGroup>
      </DialogContent>
    </Dialog>}
    {!open && error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
  </div>
}
