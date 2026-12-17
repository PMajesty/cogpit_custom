import { useState } from "react"
import { Layers } from "lucide-react"
import { Button } from "@/components/ui/button"
import { compactThread } from "@/lib/agents/compactThread"
import type { AgentFailure } from "../../../shared/session/agentFailures"

export function contextFailureKind({ message, httpStatus }: AgentFailure) {
  if (httpStatus === 413 || /request (?:body|entity|payload) (?:size|too large)|payload too large|413 Request Entity/i.test(message)) return "bytes"
  if (/context_length_exceeded|context (?:window|length) (?:exceeded|limit)|maximum context length|conversation history is too long|prompt is too long/i.test(message)) return "tokens"
  return null
}

export function ContextFailure({ kind, sessionId, detail }: {
  kind: "bytes" | "tokens"
  sessionId?: string
  detail: string
}) {
  const [status, setStatus] = useState<"idle" | "starting" | "started">("idle")
  const [error, setError] = useState("")
  async function compact() {
    if (!sessionId || status !== "idle") return
    setStatus("starting")
    setError("")
    try {
      await compactThread(sessionId)
      setStatus("started")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not compact context")
      setStatus("idle")
    }
  }

  return <div role="status" data-agent-failed className="mx-4 my-3 space-y-1.5 rounded-lg border p-3 text-xs">
    <p className="font-medium">{kind === "bytes" ? "This request exceeded the upload limit" : "This conversation filled the context window"}</p>
    <p className="text-muted-foreground">{kind === "bytes"
      ? "Screenshots and tool results count toward the byte limit even when tokens are available. A larger context window won’t raise that limit."
      : "Compacting summarizes earlier work and keeps the original chat available."}</p>
    {sessionId && <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="xs" onClick={compact} disabled={status !== "idle"}>
        <Layers />{status === "starting" ? "Starting…" : status === "started" ? "Compaction requested" : "Compact context now"}
      </Button>
      <span className="text-muted-foreground">When it finishes, send “Continue” in this chat.</span>
    </div>}
    {error && <p role="alert" className="break-words text-destructive">{error}</p>}
    <details className="text-muted-foreground">
      <summary className="cursor-pointer">Technical details</summary>
      <p className="mt-1 whitespace-pre-wrap break-words">{detail}</p>
    </details>
  </div>
}
