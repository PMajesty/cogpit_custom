import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import type { ChatState } from "@/contexts/SessionContext"
import { capabilitiesFor, type AgentKind } from "@/lib/agents"
import { conversationStateFor, postConversationTransition } from "@/lib/conversationState"
import { flushSessionConfig, getSessionConfigKey } from "@/lib/sessionConfig"
import { useModelCapabilities } from "./useModelCapabilities"

interface Destination {
  agent: AgentKind
  instanceId: string
  label: string
  model: string
  effort: string
}

export function useConnectionSwitch(
  sessionId: string | null, kind: AgentKind, instanceId: string,
  onSwitch: (dirName: string, fileName: string, sessionId: string) => Promise<void>,
) {
  const scope = useDeviceScopedKey(sessionId ?? "")
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<Destination | null>(null)
  const [error, setError] = useState("")
  const [account, setAccount] = useState("")
  const [busy, setBusy] = useState(false)
  const attempt = useRef<{ id: string; payload: string; sending: boolean } | null>(null)
  const cancel = useCallback(() => {
    attempt.current = null
    setOpen(false)
    setTarget(null)
    setAccount("")
    setError("")
    setBusy(false)
  }, [])
  useLayoutEffect(() => {
    cancel()
    return () => { attempt.current = null }
  }, [scope, sessionId, cancel])

  const showPicker = useCallback(() => setOpen(true), [])
  function select(agent: AgentKind, id: string, label: string) {
    if (busy || attempt.current?.sending) return
    cancel()
    if (sessionId && (agent !== kind || id !== instanceId)) setTarget({ agent, instanceId: id, label, model: "", effort: "" })
  }
  async function switchAccount(id: string, label: string) {
    if (!sessionId || busy || attempt.current?.sending) return
    cancel()
    if (id === instanceId) return
    const owner = conversationStateFor(sessionId)
    const { conversation, freshness } = owner.snapshot()
    setAccount(label)
    if (freshness !== "current" || !conversation || conversation.binding.sessionId !== sessionId) {
      setError("Wait for the current chat to reconnect, then select the account again.")
      return
    }
    const request = { id: crypto.randomUUID(), payload: "", sending: true }
    attempt.current = request
    setBusy(true)
    try {
      await flushSessionConfig(getSessionConfigKey(sessionId, null)!)
      if (attempt.current !== request || conversationStateFor(sessionId) !== owner) return
      const result = await postConversationTransition({
        sessionId, expectedRevision: conversation.revision, mode: "switch-account",
        agent: kind, instanceId: id, commandId: request.id,
      })
      if (attempt.current !== request || conversationStateFor(sessionId) !== owner) return
      if (!result.dirName || !result.fileName || !result.sessionId) throw new Error("Reopen the chat to check the active account.")
      await onSwitch(result.dirName, result.fileName, result.sessionId)
      if (attempt.current === request) cancel()
    } catch (cause) {
      if (attempt.current === request) {
        attempt.current = null
        setBusy(false)
        setError(cause instanceof Error ? cause.message : "Could not switch accounts")
      }
    }
  }
  const capabilities = useModelCapabilities(target?.agent ?? kind, target?.model, target?.instanceId, !!target)
  const send: ChatState["sendMessage"] = async (message, images) => {
    if (!sessionId || !target || attempt.current?.sending) return false
    const owner = conversationStateFor(sessionId)
    const { conversation, freshness, pendingTransition } = owner.snapshot()
    if (freshness !== "current" || !conversation || conversation.binding.sessionId !== sessionId || pendingTransition) {
      setError(pendingTransition ? "Check the previous switch before sending." : "Wait for the current chat to reconnect.")
      return false
    }
    const { agent, instanceId, model } = target
    const effort = capabilities.normalizeEffort(target.effort)
    const body = { sessionId, expectedRevision: conversation.revision, mode: "continue", agent, instanceId, model, effort, message, images }
    const payload = JSON.stringify(body)
    const request = { id: attempt.current?.payload === payload ? attempt.current.id : crypto.randomUUID(), payload, sending: true }
    attempt.current = request
    setBusy(true)
    setError("")
    try {
      const result = await postConversationTransition({ ...body, commandId: request.id })
      if (attempt.current === request && conversationStateFor(sessionId) === owner) {
        try {
          if (!result.dirName || !result.fileName || !result.sessionId) throw new Error("Open the current conversation to see the accepted message.")
          await onSwitch(result.dirName, result.fileName, result.sessionId)
          if (attempt.current === request) cancel()
        } catch (cause) {
          // The message was already accepted. Do not restore it as an unsent draft.
          if (attempt.current === request) {
            request.sending = false
            setTarget(null)
            setAccount(target.label)
            setBusy(false)
            setError(cause instanceof Error ? cause.message : "Open the current conversation to see the accepted message.")
          }
        }
      }
      return true
    } catch (cause) {
      if (attempt.current === request) {
        request.sending = false
        setBusy(false)
        setError(cause instanceof Error ? cause.message : "Could not switch connections")
      }
      return false
    }
  }

  return {
    target, account, cancel, busy, error, send, showPicker,
    picker: { open, onOpenChange: setOpen, nativeAccount: capabilitiesFor(kind).nativeAccountSwitch
      ? { kind, instanceId, switchAccount } : undefined },
    imageInput: capabilities.imageInput,
    select,
    setModel: (model: string) => { if (!busy && target) setTarget({ ...target, model, effort: "" }) },
    setEffort: (effort: string) => { if (!busy && target) setTarget({ ...target, effort }) },
  }
}
