import { MessagesSquare } from "lucide-react"
import { useSessionNames } from "@/hooks/useSessionNames"
import { UserMessage } from "./UserMessage"

export function ThreadMessage({ sender, body, timestamp = "", status }: { sender: string; body: string; timestamp?: string; status?: string }) {
  const { names } = useSessionNames()
  const name = names[sender] ?? (/^[a-f0-9-]{36}$/i.test(sender) ? `chat ${sender.slice(0, 8)}` : sender)
  return <div data-cross-chat-message className="my-2 border-l-2 border-sky-400/50 pl-3">
    <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-sky-400">
      <MessagesSquare aria-hidden className="size-3.5" />
      <span className="truncate" title={sender}>Agent message · From {name}</span>
      {status && <span className="ml-auto shrink-0 text-muted-foreground">{status}</span>}
    </div>
    <UserMessage content={body} timestamp={timestamp} compact />
  </div>
}
