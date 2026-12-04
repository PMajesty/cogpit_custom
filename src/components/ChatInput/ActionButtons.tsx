import { ArrowUp, Loader2, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip"
import { useSessionChatContext, useSessionControls } from "@/contexts/SessionContext"
import { agentKindForDirName } from "@/lib/agents"
import { agentInterruptLabel } from "@/lib/agents/presentation"

interface ActionButtonsProps {
  canInterrupt: boolean
  hasContent: boolean
  onSubmit: () => void
  submitLabel?: string
}

export function ActionButtons({
  canInterrupt,
  hasContent,
  onSubmit,
  submitLabel = "Send message",
}: ActionButtonsProps) {
  const { sessionSource } = useSessionControls()
  const { chat: { isStopping, interrupt: onInterrupt } } = useSessionChatContext()
  const showAgentControls = canInterrupt || isStopping
  const agentKind = sessionSource?.agentKind ?? agentKindForDirName(sessionSource?.dirName ?? null)
  const interruptLabel = agentInterruptLabel(agentKind)

  const buttonClass = "size-8 shrink-0 rounded-full disabled:opacity-45 [&_svg]:size-4"
  return (
    <div className="flex items-center gap-1.5">
      {/* Interrupt button -- sends a stop request to the active agent */}
      {showAgentControls && (
        <Tooltip>
          <TooltipTrigger render={<Button
              variant="outline"
              size="icon-sm"
              type="button"
              className={`${buttonClass} border-warning/40 text-warning hover:bg-warning/10 hover:text-warning`}
              onClick={onInterrupt}
              disabled={isStopping}
              aria-busy={isStopping || undefined}
              aria-label={interruptLabel}
              title={interruptLabel}
            />}>
              {isStopping ? <Loader2 className="animate-spin" /> : <Square aria-hidden className="scale-75 fill-current" />}
          </TooltipTrigger>
          <TooltipContent>{interruptLabel} (Esc)</TooltipContent>
        </Tooltip>
      )}

      {(!showAgentControls || hasContent) && <Button
        type="button"
        variant={hasContent ? "default" : "outline"}
        size="icon-sm"
        className={buttonClass}
        disabled={!hasContent}
        onClick={onSubmit}
        aria-label={submitLabel}
        title={submitLabel}
      >
        <ArrowUp aria-hidden strokeWidth={2.25} />
      </Button>}
    </div>
  )
}
