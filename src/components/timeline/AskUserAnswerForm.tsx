import { useEffect, useRef } from "react"
import { useDisclosureKey, useTimelineDraft, useTimelineState } from "./disclosure"
import { Check, ChevronDown, MessageCircleQuestion, Send } from "lucide-react"
import type { ToolCall } from "../../../shared/session/types"
import { submitUserQuestionAnswers } from "@/lib/askUserApi"
import { conversationStateFor } from "@/lib/conversationState"
import { useSessionChatContext } from "@/contexts/SessionContext"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/Spinner"
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { AnswerTextarea } from "@/components/pending-input/AnswerTextarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

export interface AskUserQuestion {
  question: string
  header?: string
  options?: Array<{ label: string; description?: string }>
  multiSelect?: boolean
  allowFreeform?: boolean
}

/** The marker and label of one option row, shared by the form and the history. */
export function QuestionOptionBody({
  option,
  multiSelect,
  selected,
  showSelectedBadge = false,
}: {
  option: { label: string; description?: string }
  multiSelect?: boolean
  selected: boolean
  showSelectedBadge?: boolean
}): React.ReactElement {
  return (
    <>
      <span
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center border",
          multiSelect ? "rounded" : "rounded-full",
          selected ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/30",
        )}
        aria-hidden="true"
      >
        {selected && <Check className="size-3" strokeWidth={3} data-icon="icon" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">
          {option.label}
          {showSelectedBadge && selected && (
            <Badge variant="secondary" className="ml-2">Selected</Badge>
          )}
        </span>
        {option.description && (
          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
            {option.description}
          </span>
        )}
      </span>
    </>
  )
}

type AnswerDelivery = {
  status: "sending" | "accepted" | "sent" | "failed"
  skipped?: boolean
  commandId: string
  contents: string
  error?: string
}

export function AskUserAnswerForm({
  toolCall,
  sessionId,
  canSkip = false,
}: {
  toolCall: ToolCall
  sessionId: string
  /** Offer Skip, which tells the agent the questions were skipped instead of ending its turn. */
  canSkip?: boolean
}): React.ReactElement | null {
  const questions = (toolCall.input.questions as AskUserQuestion[] | undefined) ?? []
  // A half-typed answer and a sent one both outlive the row: scrolling away
  // must neither lose the draft nor offer to send it twice.
  const [answers, setAnswers] = useTimelineDraft<Record<string, string>>(useDisclosureKey(`answers:${toolCall.id}`), () => (
    Object.fromEntries(questions.map((question) => [question.question, ""]))
  ))
  const [custom, setCustom] = useTimelineDraft<Record<string, { open: boolean; text: string }>>(useDisclosureKey(`answers:${toolCall.id}:custom`), () => ({}))
  const [delivery, setDelivery] = useTimelineState<AnswerDelivery | null>(useDisclosureKey(`answers:${toolCall.id}:delivery`), null)
  const [collapsed, setCollapsed] = useTimelineState(useDisclosureKey(`answers:${toolCall.id}:collapsed`), false)
  const sending = useRef(false)
  const { chat: { sendMessage } } = useSessionChatContext()

  useEffect(() => {
    if (delivery?.status !== "accepted") return
    const owner = conversationStateFor(sessionId)
    const stopWatching = owner.watch(delivery.commandId)
    const update = () => {
      const receipt = owner.snapshot().commands.find(command => command.id === delivery.commandId)
      if (receipt?.delivery) {
        setDelivery({ ...delivery, status: "sent" })
      } else if (receipt?.state === "failed" || receipt?.state === "cancelled") {
        setDelivery({ ...delivery, commandId: crypto.randomUUID(), status: "failed", error: receipt.error ?? "The answer couldn’t be delivered. Try again." })
      }
    }
    const unsubscribe = owner.subscribe(update)
    update()
    return () => { unsubscribe(); stopWatching() }
  }, [delivery, sessionId, setDelivery])

  if (questions.length === 0) return null

  const submitting = delivery?.status === "sending"
  const submitted = delivery?.status === "sent" || delivery?.status === "accepted"
  const answerFor = (question: string) => (custom[question]?.open ? custom[question].text : answers[question])?.trim() ?? ""
  const canSend = questions.every(({ question }) => Boolean(answerFor(question)))

  async function deliver(skip: boolean) {
    if (sending.current || submitting || submitted || (!skip && !canSend)) return
    const response = skip ? [] : Object.fromEntries(questions.map(({ question }) => [question, answerFor(question)]))
    const contents = JSON.stringify([skip, response])
    const commandId = delivery?.contents === contents ? delivery.commandId : crypto.randomUUID()
    const attempt = { commandId, contents, skipped: skip }
    sending.current = true
    setDelivery({ ...attempt, status: "sending" })
    try {
      const result = await submitUserQuestionAnswers(sessionId, toolCall.id, response, skip ? "skipped" : undefined, commandId)
      if (result.ok) {
        setDelivery({ ...attempt, status: result.accepted ? "accepted" : "sent" })
        return
      }
      // A stale synchronous prompt may be resumed with a normal reply. An
      // async answer already is a message, so a missing question can mean
      // that message has arrived. Do not send it again as chat.
      if (result.gone && !skip && !toolCall.asyncQuestion) {
        const text = questions.map(({ question }) => questions.length === 1 ? answerFor(question) : `${question}\n${answerFor(question)}`).join("\n\n")
        if (await sendMessage(text)) {
          setDelivery({ ...attempt, status: "sent" })
          return
        }
      }
      setDelivery({ ...attempt, status: "failed", error: result.gone ? "This question is no longer waiting for an answer." : "Couldn’t confirm the answer. You can try again." })
    } catch {
      setDelivery({ ...attempt, status: "failed", error: "Couldn’t confirm the answer. You can try again." })
    } finally {
      sending.current = false
    }
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    void deliver(false)
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-3"
      aria-busy={submitting || undefined}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Button type="button" variant="ghost" size="sm" className="min-w-0 flex-1 justify-start px-1 text-left"
          aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
          <MessageCircleQuestion className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{questions.length === 1 ? "Question from the agent" : `${questions.length} questions from the agent`}</span>
          <ChevronDown className={cn("size-3.5 shrink-0", collapsed && "-rotate-90")} />
        </Button>
        {canSkip && !submitted && (
          <Button type="button" variant="outline" size="sm" disabled={submitting}
            onClick={() => { void deliver(true) }} title="Continue without answering">
            Skip
          </Button>
        )}
      </div>
      {!collapsed && questions.map((question, questionIndex) => {
        const isMultipleChoice = Boolean(question.options?.length)
        const canWrite = isMultipleChoice && question.allowFreeform !== false && (toolCall.asyncQuestion || canSkip || question.allowFreeform)
        const customAnswer = custom[question.question]
        const writing = Boolean(canWrite && customAnswer?.open)
        const selectedAnswers = new Set(
          question.multiSelect
            ? (answers[question.question] ?? "").split(", ").filter(Boolean)
            : [],
        )
        const answerInputId = `ask-user-answer-${toolCall.id}-${questionIndex}`
        return (
          <FieldSet key={questionIndex} disabled={submitting || submitted} className="min-w-0 gap-2">
            {(question.header || question.question) && (
              <FieldLegend variant="label" className="mb-2 flex flex-col items-start gap-0.5">
                {question.header && (
                  <span className="text-xs font-medium text-muted-foreground">
                    {question.header}
                  </span>
                )}
                <span className="text-sm font-medium leading-relaxed text-foreground">
                  {question.question}
                </span>
              </FieldLegend>
            )}
            {isMultipleChoice && !writing ? (
              <ToggleGroup
                multiple={question.multiSelect}
                orientation="vertical"
                variant="outline"
                value={question.multiSelect
                  ? Array.from(selectedAnswers)
                  : answers[question.question]
                    ? [answers[question.question]]
                    : []}
                onValueChange={(nextSelected) => {
                  if (!question.multiSelect && nextSelected.length === 0) return
                  const nextValue = question.multiSelect
                    ? nextSelected.join(", ")
                    : nextSelected[0]
                  setAnswers((current) => ({ ...current, [question.question]: nextValue }))
                }}
                className="grid w-full gap-1.5"
              >
                {question.options!.map((option, optionIndex) => {
                  const isSelected = question.multiSelect
                    ? selectedAnswers.has(option.label)
                    : answers[question.question] === option.label
                  return (
                    <ToggleGroupItem
                      key={optionIndex}
                      value={option.label}
                      aria-label={option.label}
                      disabled={submitting || submitted}
                      className="h-auto w-full items-start justify-start gap-2.5 rounded-lg border-border px-3 py-2 text-left whitespace-normal data-pressed:border-primary/50 data-pressed:bg-primary/10"
                    >
                      <QuestionOptionBody
                        option={option}
                        multiSelect={question.multiSelect}
                        selected={isSelected}
                      />
                    </ToggleGroupItem>
                  )
                })}
              </ToggleGroup>
            ) : (
              <Field>
                <FieldLabel
                  className="sr-only"
                  htmlFor={answerInputId}
                >
                  Answer
                </FieldLabel>
                <AnswerTextarea
                  id={answerInputId}
                  onEnter={() => void deliver(false)}
                  autoFocus={writing}
                  value={writing ? customAnswer?.text ?? "" : answers[question.question] ?? ""}
                  onChange={(event) => {
                    const text = event.target.value
                    if (writing) setCustom(current => ({ ...current, [question.question]: { open: true, text } }))
                    else setAnswers(current => ({ ...current, [question.question]: text }))
                  }}
                  rows={2}
                  placeholder="Write your answer…"
                />
              </Field>
            )}
            {canWrite && (
              <Button type="button" variant="ghost" size="xs" className="-ml-2 self-start text-muted-foreground"
                aria-expanded={writing} disabled={submitting || submitted}
                onClick={() => setCustom(current => ({ ...current, [question.question]: { open: !writing, text: customAnswer?.text ?? "" } }))}>
                {writing ? "Use the choices" : "Write your own answer"}
              </Button>
            )}
          </FieldSet>
        )
      })}
      {delivery?.error && <p role="alert" className="text-xs text-destructive">{delivery.error}</p>}
      {(!collapsed || submitted) && <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
        {submitted ? <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Check className="size-3.5 text-success" />{delivery.skipped ? (delivery.status === "accepted" ? "Skip requested" : "Skipped") : delivery.status === "accepted" ? "Answer accepted" : "Answer sent"}
        </p> : <Button
          type="submit"
          size="sm"
          disabled={submitting || !canSend}
        >
          {submitting ? <Spinner className="size-3.5" /> : <Send className="size-3.5" />}
          {submitting ? "Sending answer…" : delivery?.status === "failed" ? "Try again" : "Send answer"}
        </Button>}
      </div>}
    </form>
  )
}
