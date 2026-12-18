import type { Turn, TurnContentBlock } from "../../shared/session/types"
import { startsCrewSession } from "@/lib/crewCommands"
import { formatDuration } from "@/lib/format"

/** Which blocks a turn hides behind its work disclosure. */
export interface FoldPlan {
  /** Indices into `contentBlocks` that disappear while the turn is folded. */
  foldedIndices: number[]
  /** Where the fold control renders, so hidden work collapses in place. */
  foldAnchorIndex: number
  /** False when folding would hide everything, or hide nothing worth hiding. */
  foldable: boolean
  /** Tool calls behind the fold, used to label turns with no measured duration. */
  hiddenToolCalls: number
}

/**
 * Blocks that stay put no matter what. These are things the user wrote, decided
 * on, or asked for — hiding them behind a "work" control would misfile them as
 * process. `task_notification` earns its place for the same reason: it is what
 * restarted the turn, so folding it away would leave the work after it with no
 * visible cause. A `notice` is the CLI telling the reader something happened.
 */
const PINNED_KINDS: ReadonlySet<TurnContentBlock["kind"]> = new Set([
  "text",
  "queued_prompt",
  "agent_message",
  "sub_agent",
  "background_agent",
  "plan_mode",
  "recap",
  "task_notification",
  "local_command",
  "notice",
])

/** Blocks that represent the agent working rather than answering. */
const WORK_KINDS: ReadonlySet<TurnContentBlock["kind"]> = new Set([
  "thinking",
  "tool_calls",
  "hook_event",
])

/** Tools that stop the turn and hand control to the user. */
const INTERACTIVE_TOOLS: ReadonlySet<string> = new Set([
  "AskUserQuestion",
  "ExitPlanMode",
])

/** Assistant output that proves the agent moved on past an earlier block. */
const CONTINUATION_KINDS: ReadonlySet<TurnContentBlock["kind"]> = new Set([
  "text",
  "thinking",
  "tool_calls",
])

/**
 * Sessions the turn started are part of the story, not its process: the
 * reader follows a crew by who was started and who reported back, so a
 * start stays in view when the rest of the work folds away. A question result
 * can also be the only transcript entry containing a reply typed in chat.
 */
function holdsStandaloneCall(block: TurnContentBlock): boolean {
  return block.kind === "tool_calls" && block.toolCalls.some(call =>
    call.userUpdate || startsCrewSession(call) ||
    (call.unansweredQuestions && Object.values(call.unansweredQuestions).includes("replied_in_chat")),
  )
}

function holdsUnansweredPrompt(block: TurnContentBlock): boolean {
  return block.kind === "tool_calls" && block.toolCalls.some(
    (toolCall) => INTERACTIVE_TOOLS.has(toolCall.name) && toolCall.result == null,
  )
}

/**
 * Index of the block holding a prompt the reader still owes an answer to, or -1.
 *
 * A blocked session writes nothing further to its JSONL, so the stream goes
 * quiet and the turn reads as settled roughly half a minute later. Folding then
 * files the prompt under finished work and hides the answer form, while the
 * status line — which reads the parsed session rather than liveness — still
 * says the session is waiting. Deciding this from the blocks themselves is what
 * stops any caller from losing the prompt by mistaking silence for done.
 *
 * Assistant content after the prompt means the agent gave up on it, the same
 * test `detectPendingInteraction` applies, so only a turn that ENDS on an open
 * prompt is pinned.
 *
 * An async question is the exception the blocks cannot settle alone: the agent
 * carries on working after asking, so its position says nothing about whether
 * it was answered, and the answer lands in a later turn this one cannot see.
 * Its id comes from the caller, which knows what the session is waiting on.
 */
function findOpenPromptIndex(blocks: TurnContentBlock[], openQuestionId?: string): number {
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (holdsUnansweredPrompt(blocks[i])) return i
    if (CONTINUATION_KINDS.has(blocks[i].kind)) break
  }
  if (!openQuestionId) return -1
  return blocks.findIndex((block) => (
    block.kind === "tool_calls" && block.toolCalls.some(
      (toolCall) => toolCall.id === openQuestionId && toolCall.asyncQuestion,
    )
  ))
}

const EMPTY_PLAN: FoldPlan = {
  foldedIndices: [],
  foldAnchorIndex: -1,
  foldable: false,
  hiddenToolCalls: 0,
}

/** Untagged transcripts keep their historical last-text fallback. */
export function finalTextIndex(blocks: TurnContentBlock[]): number {
  return blocks.findLastIndex(block => block.kind === "text" && !block.commentary)
}

export function workSectionStart(blocks: TurnContentBlock[], index: number): number {
  for (let i = index - 1; i >= 0; i--) {
    if (blocks[i].kind === "queued_prompt") return i + 1
  }
  return 0
}

export function planTurnFold(
  blocks: TurnContentBlock[],
  phase: "working" | "settled" = "settled",
  /** Tool call id of an async question the session is still waiting on. */
  openQuestionId?: string,
  inlineActivity = false,
): FoldPlan {
  if (blocks.length === 0) return EMPTY_PLAN

  if (!blocks.some(block => WORK_KINDS.has(block.kind))) return EMPTY_PLAN
  if (phase === "settled" && !blocks.some(block => block.kind === "text")) return EMPTY_PLAN

  const openPromptIndex = findOpenPromptIndex(blocks, openQuestionId)
  const foldedIndices: number[] = []
  let hiddenToolCalls = 0

  for (let i = 0; i < blocks.length; i++) {
    if (i === openPromptIndex) continue
    const block = blocks[i]
    if (PINNED_KINDS.has(block.kind) || holdsStandaloneCall(block)) continue
    if (inlineActivity && (block.kind === "thinking" || block.kind === "tool_calls")) continue

    foldedIndices.push(i)
    if (block.kind === "tool_calls") hiddenToolCalls += block.toolCalls.length
  }

  if (foldedIndices.length === 0) return EMPTY_PLAN

  return {
    foldedIndices,
    foldAnchorIndex: foldedIndices[0],
    foldable: true,
    hiddenToolCalls,
  }
}

export function hasProviderActivity(turn: Turn): boolean {
  return Boolean(turn.providerReasoningRecorded || turn.thinking.some((part) => part.providerSummary))
}

/** Provider activity has its own disclosure, so notes and calls never land on opposite sides of a work fold. */
export function planDisplayedWork(turn: Turn, active: boolean, openQuestionId?: string): FoldPlan {
  const blocks = turn.contentBlocks
  const awaitingReply = active && blocks.some(block => block.kind === "queued_prompt") && finalTextIndex(blocks) < 0
  return planTurnFold(blocks, awaitingReply ? "working" : "settled", openQuestionId, hasProviderActivity(turn))
}

/** The one line a folded turn shows in place of its work. */
export function turnFoldLabel(durationMs: number | null, hiddenToolCalls: number): string {
  if (durationMs !== null && durationMs > 0) return `Worked for ${formatDuration(durationMs)}`
  if (hiddenToolCalls > 0) {
    return `Worked through ${hiddenToolCalls} step${hiddenToolCalls === 1 ? "" : "s"}`
  }
  return "Show work"
}
