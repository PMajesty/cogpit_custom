import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react"
import type { ProviderInstance } from "../../shared/contracts/orchestration"
import { AGENT_KINDS, descriptorFor, type AgentKind } from "@/lib/agents"
import { activeComposer } from "@/plugins/composerBridge"
import { unsentRecovery } from "./ChatInput/unsentRecovery"
import { flushSessionConfig } from "@/lib/sessionConfig"
import { authFetch } from "@/lib/auth"
import { conversationStateFor } from "@/lib/conversationState"
import { refreshNativeSidebar } from "@/lib/agents/nativeNavigation"
import { usePreferredAccount } from "@/lib/agents/preferredAccount"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

export function ConversationActions({ sessionId, onOpen, open, initialTarget, onOpenChange }: {
  sessionId: string
  onOpen: (dirName: string, fileName: string) => void
  open: boolean
  initialTarget?: string
  onOpenChange: (open: boolean) => void
}) {
  const owner = useMemo(() => conversationStateFor(sessionId), [sessionId])
  const { remember: rememberAccount } = usePreferredAccount()
  const state = useSyncExternalStore(owner.subscribe, owner.snapshot)
  const [instances, setInstances] = useState<ProviderInstance[]>([])
  const [target, setTarget] = useState(initialTarget ?? AGENT_KINDS.at(-1)!)
  const [message, setMessage] = useState("")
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
    const epoch = ownerEpoch.current
    return () => { ownerEpoch.current = epoch + 1 }
  }, [sessionId])
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void authFetch("/api/provider-instances", { signal: controller.signal }).then(async (response) => {
      if (!response.ok) return
      const data = await response.json() as { instances: ProviderInstance[] }
      if (!controller.signal.aborted) setInstances(data.instances.filter((instance) => !instance.retired))
    }).catch(() => {})
    return () => controller.abort()
  }, [open, sessionId])
  useEffect(() => {
    if (!closeCompleted || !pendingDestination || pendingDestination.epoch !== ownerEpoch.current) return
    setPendingDestination(null)
    onOpen(pendingDestination.dirName, pendingDestination.fileName)
  }, [closeCompleted, pendingDestination, onOpen])
  const targetInstance = instances.find((instance) => instance.id === target)
  const validTarget = Boolean(targetInstance || AGENT_KINDS.includes(target as AgentKind))
  const source = state.conversation?.binding
  const nativeSwitch = Boolean(source && descriptorFor(source.agent).capabilities.nativeAccountSwitch)
  const directSwitch = Boolean(initialTarget && nativeSwitch)
  const accountTarget = Boolean(nativeSwitch && (targetInstance?.agent ?? target) === source?.agent)
  const directAttempt = useRef<string | null>(null)
  const switchFromMeter = useEffectEvent(() => { void transition("switch-account", initialTarget) })
  useEffect(() => {
    if (!open) { directAttempt.current = null; return }
    if (directSwitch && initialTarget && directAttempt.current !== initialTarget) {
      directAttempt.current = initialTarget
      switchFromMeter()
    }
  }, [open, directSwitch, initialTarget])
  async function transition(mode: "resume" | "handoff" | "switch-account", selected?: string) {
    if (!state.conversation || (mode === "handoff" && !validTarget)) return
    const epoch = ownerEpoch.current
    const binding = state.conversation.binding
    const selectedInstance = selected ? (selected === binding.agent ? "default" : selected) : targetInstance?.id ?? "default"
    if (mode === "switch-account" && selectedInstance === binding.instanceId) { onOpenChange(false); return }
    const body = { sessionId, expectedRevision: state.conversation.revision, mode, agent: mode !== "handoff" ? binding.agent : targetInstance?.agent ?? target as AgentKind, instanceId: mode === "resume" ? binding.instanceId : selectedInstance, ...(mode === "handoff" && { message }) }
    const payload = JSON.stringify(body)
    if (!attempt.current || attempt.current.payload !== payload) attempt.current = { id: crypto.randomUUID(), payload }
    setBusy(true); setError(null)
    try {
      if (mode === "switch-account") {
        await flushSessionConfig(`${sessionId}.jsonl`)
        if (epoch !== ownerEpoch.current) return
      }
      const response = await authFetch("/api/conversation-transition", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, commandId: attempt.current.id }) })
      const result = await response.json() as { error?: string; dirName?: string; fileName?: string; sessionId?: string }
      if (epoch !== ownerEpoch.current) return
      if (!response.ok) { if (mode === "switch-account") attempt.current = null; throw new Error(result.error || "Account change failed") }
      if (result.dirName && result.fileName) {
        if (mode === "switch-account" && result.sessionId) {
          await refreshNativeSidebar()
          if (epoch !== ownerEpoch.current) return
          const composer = activeComposer()?.snapshot()
          if (composer && JSON.parse(composer.scope.identity)[1] === sessionId) {
            const [device, cwd] = JSON.parse(composer.scope.key)
            const identity = JSON.stringify([result.dirName, result.sessionId])
            unsentRecovery(JSON.stringify([device, cwd, identity])).replaceDraft(composer.draft)
          }
        }
        if (mode !== "resume") rememberAccount(body.agent, body.instanceId)
        if (selected) {
          setCloseCompleted(true)
          onOpenChange(false)
          attempt.current = null
          onOpen(result.dirName, result.fileName)
          return
        }
        setPendingDestination({ dirName: result.dirName, fileName: result.fileName, epoch })
      }
      onOpenChange(false); attempt.current = null
    } catch (cause) { if (epoch === ownerEpoch.current) setError(cause instanceof Error ? cause.message : "Provider handoff failed") } finally { if (epoch === ownerEpoch.current) setBusy(false) }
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
    {state.conversation && state.conversation.binding.sessionId !== sessionId && state.currentAddress && <Button size="xs" variant="outline" onClick={() => onOpen(state.currentAddress!.dirName, state.currentAddress!.fileName)}>Open current conversation session</Button>}
    {state.pendingTransition && <Alert><AlertDescription className="flex flex-col gap-2"><p>A provider handoff needs reconciliation. Inspect the target provider’s history before choosing a recovery action.</p><Input aria-label="Recovered session ID" placeholder={state.pendingTransition.sessionId || "Native session ID found in history"} value={recoveredSessionId} onChange={(event) => setRecoveredSessionId(event.target.value)} /><Button size="xs" disabled={busy || !(recoveredSessionId || state.pendingTransition.sessionId)} onClick={() => void resolveHandoff()}>Attach recovered session</Button><Button size="xs" variant="outline" disabled={busy} onClick={() => void resolveHandoff(true)}>Confirm no session was created</Button></AlertDescription></Alert>}
    {open && initialTarget && (!source || directSwitch) && <div role="status">{error || (state.error ?? "Switching account…")}{error && <Button size="xs" onClick={() => void transition("switch-account", initialTarget)}>Retry</Button>}{(error || state.error) && <Button size="xs" variant="outline" onClick={() => onOpenChange(false)}>Dismiss</Button>}</div>}
    {!(initialTarget && (!source || directSwitch)) && (open || !closeCompleted) && <Dialog open={open} onOpenChange={(next) => { if (next) setCloseCompleted(false); onOpenChange(next) }} onOpenChangeComplete={(isOpen) => {
      setCloseCompleted(!isOpen)
    }}><DialogContent><DialogHeader><DialogTitle>Continue this conversation</DialogTitle><DialogDescription>{accountTarget ? "Continue this thread with the selected account and its full history." : "A context handoff starts a new session with up to 12 recent turns and 24,000 characters of text. Files remain in the same project."}</DialogDescription></DialogHeader><FieldDescription>Conversation: {state.conversation?.id || "Loading…"}</FieldDescription>{error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}<FieldGroup>
      <Field><FieldLabel>Target provider or account</FieldLabel><Select value={target} onValueChange={(value) => value && setTarget(value)}><SelectTrigger aria-label="Handoff provider"><SelectValue>{targetInstance?.label ?? (validTarget ? descriptorFor(target as AgentKind).displayName : "Select an account")}</SelectValue></SelectTrigger><SelectContent><SelectGroup>{AGENT_KINDS.map((kind) => <SelectItem key={kind} value={kind}>{descriptorFor(kind).displayName} · CLI login</SelectItem>)}{instances.map((instance) => <SelectItem key={instance.id} value={instance.id}>{instance.label}</SelectItem>)}</SelectGroup></SelectContent></Select></Field>
      {!accountTarget && <Field><FieldLabel htmlFor="handoff-message">Next request</FieldLabel><Input id="handoff-message" value={message} onChange={(event) => setMessage(event.target.value)} /><FieldDescription>Tool state and permissions are established by the new provider.</FieldDescription></Field>}
      <Button disabled={busy || !state.conversation || !validTarget} onClick={() => void transition(accountTarget ? "switch-account" : "handoff")}>{accountTarget ? "Switch account" : "Start context handoff"}</Button><Button variant="outline" disabled={busy || !state.conversation} onClick={() => void transition("resume")}>Keep current native session</Button>
    </FieldGroup></DialogContent></Dialog>}
    {!open && error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
  </div>
}
