import { useMemo, useRef, useState, useLayoutEffect, useSyncExternalStore } from "react"
import { ArrowLeft, ArrowRight } from "lucide-react"
import { conversationStateFor, postConversationTransition } from "@/lib/conversationState"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Alert, AlertDescription } from "@/components/ui/alert"

export function ConversationActions({ sessionId, onOpen, switching }: {
  sessionId: string
  onOpen: (dirName: string, fileName: string) => void
  switching?: boolean
}) {
  const owner = useMemo(() => conversationStateFor(sessionId), [sessionId])
  const { conversation, currentAddress, previousAddress, pendingTransition } = useSyncExternalStore(owner.subscribe, owner.snapshot)
  const [recovered, setRecovered] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const targetSessionId = recovered.trim() || pendingTransition?.sessionId
  async function resolveSwitch(confirmNotCreated = false) {
    if (!pendingTransition || busy) return
    if (confirmNotCreated && !window.confirm("Have you checked the other connection’s history and confirmed that no session was created?")) return
    setBusy(true)
    setError("")
    try {
      const result = await postConversationTransition({
        action: "resolve", sessionId, commandId: pendingTransition.id, confirmNotCreated,
        targetSessionId: confirmNotCreated ? undefined : targetSessionId,
      })
      if (mounted.current && result.dirName && result.fileName) onOpen(result.dirName, result.fileName)
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "Could not recover the session")
    } finally { if (mounted.current) setBusy(false) }
  }
  return <div className="flex flex-wrap gap-1 px-3 empty:hidden">
    {previousAddress && <Button size="xs" variant="ghost" onClick={() => onOpen(previousAddress.dirName, previousAddress.fileName)}>
      <ArrowLeft data-icon="inline-start" /> Previous chat
    </Button>}
    {conversation && conversation.binding.sessionId !== sessionId && currentAddress &&
      <Button size="xs" variant="outline" onClick={() => onOpen(currentAddress.dirName, currentAddress.fileName)}>
        Open current conversation session <ArrowRight data-icon="inline-end" />
      </Button>}
    {pendingTransition && !switching && <Alert><AlertDescription className="flex flex-col gap-2">
      <p>The switch may have started. Check the other connection’s history before sending again.</p>
      <Input aria-label="Recovered session ID" placeholder={pendingTransition.sessionId || "Session ID found in history"} value={recovered} onChange={event => setRecovered(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button size="xs" disabled={busy || !targetSessionId} onClick={() => void resolveSwitch()}>Attach recovered session</Button>
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void resolveSwitch(true)}>Confirm no session was created</Button>
      </div>
      {error && <span role="alert" className="text-destructive">{error}</span>}
    </AlertDescription></Alert>}
  </div>
}
