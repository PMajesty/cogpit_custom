import type { CodexNotification } from "../agents/codexAppServerProtocol"
import { readReasoningSummary } from "../../shared/session/codex"
import * as streamBus from "./streamBus"

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function stringField(value: Record<string, unknown>, key: string): string | undefined {
  const field = value[key]
  return typeof field === "string" && field ? field : undefined
}

/** Bridge stable app-server item events onto the shared browser stream. */
export function forwardCodexStreamNotification(notification: CodexNotification): void {
  if (!isObject(notification.params)) return
  const params = notification.params
  const threadId = stringField(params, "threadId")
  if (!threadId) return

  switch (notification.method) {
    case "item/agentMessage/delta": {
      const itemId = stringField(params, "itemId")
      const delta = stringField(params, "delta")
      if (itemId && delta) streamBus.publishTextDelta(threadId, itemId, delta)
      return
    }

    case "item/reasoning/summaryTextDelta": {
      const itemId = stringField(params, "itemId")
      const delta = stringField(params, "delta")
      const part = params.summaryIndex
      if (itemId && delta && typeof part === "number" && Number.isSafeInteger(part) && part >= 0 && part < 128) {
        streamBus.publishReasoningSummaryDelta(threadId, itemId, part, delta)
      }
      return
    }

    case "item/started": {
      const item = params.item
      if (!isObject(item)) return
      if (item.type === "contextCompaction") streamBus.publishCompacting(threadId, true)
      // A steer cancels the response being streamed. Its message never
      // completes and never reaches the rollout, so drop it when the steer
      // lands in the turn.
      if (item.type === "userMessage") streamBus.clear(threadId)
      return
    }

    case "item/completed": {
      const item = params.item
      if (!isObject(item)) return
      if (item.type === "contextCompaction") {
        streamBus.publishCompacting(threadId, false)
        return
      }
      const itemId = stringField(item, "id")
      if (item.type === "reasoning" && itemId) {
        const summary = readReasoningSummary(item.summary).slice(0, 128)
        if (summary.some((part) => part.trim())) {
          streamBus.publishCompleteMessage(threadId, {
            messageId: itemId, parentToolUseId: null, replace: true,
            blocks: summary.map((text) => ({ blockType: "reasoning_summary", text })),
          })
        }
        return
      }
      if (item.type !== "agentMessage") return
      if (itemId) streamBus.completeMessage(threadId, itemId)
      return
    }

    // A turn starting also clears, so an interrupted prior turn leaves no
    // stale overlay behind.
    case "turn/started":
    case "turn/completed":
    case "thread/closed":
      streamBus.clear(threadId)
      return
  }
}
