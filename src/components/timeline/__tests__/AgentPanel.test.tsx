import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { InSession } from "@/__tests__/InSession"
import type { SessionControls } from "@/contexts/SessionContext"
import type { SubAgentMessage } from "../../../../shared/session/types"
import type { SessionView } from "../../../../shared/session/sessionDigest"
import { descriptorFor } from "@/lib/agents"
import { AgentPanel } from "../AgentPanel"
import { AgentActivityPreview } from "../AgentActivityPreview"

const authFetch = vi.hoisted(() => vi.fn())
vi.mock("@/lib/auth", () => ({ authFetch }))

const UNAVAILABLE = "Sub-agent transcripts aren't available in a shared session."

/**
 * A launch-event summary with no transcript inline — the only shape that makes
 * the panel fetch `.../subagents/agent-N.jsonl`, and so the only one a guest
 * can see fail.
 */
function summaryOnlyAgent(): SubAgentMessage {
  return {
    agentId: "ag1",
    agentName: "explorer",
    subagentType: "Explore",
    type: "assistant",
    content: null,
    toolCalls: [],
    thinking: [],
    text: [],
    timestamp: "2026-08-25T10:00:00Z",
    tokenUsage: null,
    model: null,
    isBackground: true,
    status: "async_launched",
  }
}

const SESSION = { sessionId: "sess-1", turns: [] } as unknown as SessionView

function renderPanel(messages: SubAgentMessage[] = [summaryOnlyAgent()], expandAll = true) {
  const controls = {
    sessionSource: { dirName: "-Users-me-proj", fileName: "sess-1.jsonl" },
    isLive: false,
    actions: { handleLoadSession: vi.fn() },
  } as unknown as SessionControls

  return render(
    <InSession session={SESSION} controls={controls}>
      <AgentPanel
        messages={messages}
        expandAll={expandAll}
        noun="Sub-agent"
      />
    </InSession>,
  )
}

beforeEach(() => {
  authFetch.mockReset()
  authFetch.mockResolvedValue({ ok: true, json: async () => ({ headerLines: [], tailLines: [], byteOffset: 0, hasMore: false }) })
  window.history.pushState({}, "", "/")
})

afterEach(() => {
  cleanup()
  window.history.pushState({}, "", "/")
})

it("opens a dated rollout in the same account and previews only public activity on demand", async () => {
  const provider = descriptorFor("codex")
  const parent = "01234567-1234-1234-1234-123456789012"
  const dirName = "instance__work__" + provider.dirName.encode("/work")
  const handleLoadSession = vi.fn()
  const controls = { sessionSource: { dirName, fileName: provider.sessionFile.name(parent) }, actions: { handleLoadSession } } as unknown as SessionControls
  authFetch.mockResolvedValue({ ok: true, json: async () => ({
    unit: "turns",
    headerLines: [JSON.stringify({ type: "session_meta", payload: { id: "ag1", cwd: "/work" } })],
    tailLines: [
      { type: "event_msg", payload: { type: "task_started", turn_id: "one" } },
      { type: "response_item", payload: { type: "reasoning", summary: [{ type: "summary_text", text: "Public progress" }], encrypted_content: "opaque-token" } },
      { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Checking files" }] } },
    ].map(record => JSON.stringify(record)),
  }) })
  render(<InSession session={SESSION} controls={controls}>
    <AgentPanel messages={[{ ...summaryOnlyAgent(), parentToolUseId: "spawn", status: "completed", prompt: "Check routes" }]}
      turnCalls={[{ id: "spawn", name: "spawn_agent", input: { service_tier: "ultrafast" }, result: null, isError: false, timestamp: "" }]}
      expandAll={false} noun="Sub-agent" />
  </InSession>)
  fireEvent.click(screen.getByRole("button", { name: /^Sub-agent/ }))
  expect(screen.getByText("Requested UltraFast")).toBeInTheDocument()
  expect(authFetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Recent activity" }))
  expect(await screen.findByText("Public progress")).toBeInTheDocument()
  expect(screen.getByText("Checking files")).toBeInTheDocument()
  expect(screen.queryByText(/opaque-token/)).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Open chat" }))
  expect(handleLoadSession).toHaveBeenCalledWith(dirName, parent + "/subagents/agent-ag1.jsonl")
})

it("refreshes only an expanded running agent and cancels work on close", async () => {
  vi.useFakeTimers()
  try {
    const address = { dirName: "project", fileName: "parent/subagents/agent-1.jsonl" }
    const view = render(<AgentActivityPreview {...address} running />)
    expect(authFetch).not.toHaveBeenCalled()
    const toggle = async (label: string) => {
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: label })) })
    }
    await toggle("Recent activity")
    expect(authFetch).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(authFetch).toHaveBeenCalledTimes(2)
    const signal = authFetch.mock.calls[1][1].signal
    await toggle("Hide activity")
    expect(signal.aborted).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(authFetch).toHaveBeenCalledTimes(2)
    view.rerender(<AgentActivityPreview {...address} running={false} />)
    await toggle("Recent activity")
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(authFetch).toHaveBeenCalledTimes(3)
  } finally {
    vi.useRealTimers()
  }
})

it("uses the same native parent folder for a named account's returned message", async () => {
  const parent = "01234567-1234-1234-1234-123456789012"
  const dirName = "instance__work__" + descriptorFor("codex").dirName.encode("/work")
  const controls = { sessionSource: { dirName, fileName: descriptorFor("codex").sessionFile.name(parent) },
    isLive: true, actions: { handleLoadSession: vi.fn() } } as unknown as SessionControls
  render(<InSession session={{ ...SESSION, sessionId: "i-work__ZW5jb2RlZA" }} controls={controls}>
    <AgentPanel messages={[{ ...summaryOnlyAgent(), durationMs: 1200 }]} expandAll noun="Sub-agent" />
  </InSession>)
  expect(authFetch).toHaveBeenCalledWith(
    "/api/sessions/" + dirName + "/" + parent + "/subagents/agent-ag1.jsonl?tail=1&projection=results-v1",
  )
  await waitFor(() => expect(screen.queryByText("Loading agent output...")).toBeNull())
})

describe("AgentPanel on a shared session", () => {
  it("says why the transcript is missing instead of expanding to nothing", () => {
    window.history.pushState({}, "", "/shared/sess-1")
    renderPanel()
    expect(screen.getByText(UNAVAILABLE)).toBeInTheDocument()
  })

  it("does not fire a request the guest allowlist would refuse", () => {
    window.history.pushState({}, "", "/shared/sess-1")
    renderPanel()
    expect(authFetch).not.toHaveBeenCalled()
  })

  it("hides the open-chat button, which a guest cannot act on", () => {
    window.history.pushState({}, "", "/shared/sess-1")
    renderPanel()
    expect(screen.queryByRole("button", { name: /open chat/i })).toBeNull()
  })

  it("says nothing of the sort for the host, who can load the file", async () => {
    renderPanel()
    expect(screen.queryByText(UNAVAILABLE)).toBeNull()
    expect(authFetch).toHaveBeenCalledWith(
      "/api/sessions/-Users-me-proj/sess-1/subagents/agent-ag1.jsonl?tail=1&projection=results-v1",
    )
    await waitFor(() => expect(screen.queryByText("Loading agent output...")).toBeNull())
  })

  it("stays quiet when the agent's transcript is already inline", () => {
    window.history.pushState({}, "", "/shared/sess-1")
    renderPanel([{ ...summaryOnlyAgent(), text: ["done"] }])
    expect(screen.queryByText(UNAVAILABLE)).toBeNull()
    expect(screen.getByText("done")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Open chat|Recent activity/ })).toBeNull()
  })
})

describe("AgentPanel nesting and run settings", () => {
  function agent(agentId: string, extra: Partial<SubAgentMessage>): SubAgentMessage {
    return { ...summaryOnlyAgent(), agentId, status: "completed", text: [`${agentId} said`], ...extra }
  }

  it("lists a nested agent under its parent and shows each agent's model and requested effort", () => {
    renderPanel([
      agent("outer1234", { model: "claude-haiku-4-5-20251001", effort: "low", parentToolUseId: "tool-outer" }),
      agent("twin5678", { parentToolUseId: "tool-twin" }),
      agent("inner9012", { parentAgentId: "outer1234", effort: "high", parentToolUseId: "tool-inner" }),
    ])

    const said = screen.getAllByText(/ said$/).map((node) => node.textContent)
    expect(said).toEqual(["outer1234 said", "inner9012 said", "twin5678 said"])
    expect(screen.getByText("Haiku 4.5 · low effort")).toBeInTheDocument()
    expect(screen.getByText("high effort")).toBeInTheDocument()
    expect(screen.getByText("inner9012 said").closest(".border-l")).toHaveClass("ml-4")
    expect(screen.getByText("outer1234 said").closest(".border-l")).not.toHaveClass("ml-4")
  })
})

describe("AgentPanel line", () => {
  function done(agentId: string, extra: Partial<SubAgentMessage> = {}): SubAgentMessage {
    return { ...summaryOnlyAgent(), agentId, status: "completed", durationMs: 61_000, toolUseCount: 4, ...extra }
  }

  it("names a lone agent and what it cost on one line, closed until asked", () => {
    renderPanel([done("solo1234")], false)

    const line = screen.getByRole("button", { name: /^Sub-agent/ })
    expect(line).toHaveAttribute("aria-expanded", "false")
    expect(line).toHaveTextContent("Sub-agentExplore - solo12341m 1s · 4 tool calls")
    expect(screen.queryByRole("button", { name: /open chat/i })).toBeNull()
  })

  it("counts several agents, lists them and adds up their work", () => {
    renderPanel([done("first123"), done("second12", { subagentType: "Plan", toolUseCount: 1 })], false)

    expect(screen.getByRole("button", { name: /^2 sub-agents/ })).toHaveTextContent(
      "2 sub-agentsExplore - first123, Plan - second122m 2s · 5 tool calls",
    )
  })

  it("flags the line only when an agent ended without finishing, not while one still runs", () => {
    const { unmount } = renderPanel([done("busy1234", { status: "running" })], false)
    expect(screen.queryByText(/Did not finish/)).toBeNull()
    unmount()

    renderPanel([done("dead1234", { status: "failed" })], false)
    expect(screen.getByText(/Did not finish/)).toHaveClass("text-destructive")
  })
})

describe("AgentPanel terminal states", () => {
  function ended(status: string, text: string[] = []): SubAgentMessage {
    return { ...summaryOnlyAgent(), isBackground: false, parentToolUseId: "tool-1", durationMs: 4_000, status, text }
  }

  it.each([
    ["failed", "Failed", "text-destructive"],
    ["errored", "Failed", "text-destructive"],
    ["interrupted", "Interrupted", "text-warning"],
    ["cancelled", "Cancelled", "text-warning"],
  ])("says a %s agent with no reply ended, instead of working forever", (status, label, tone) => {
    renderPanel([ended(status)])
    expect(screen.getByText(label)).toHaveClass(tone)
    expect(screen.getByText(`${label} before returning anything`)).toBeInTheDocument()
    expect(screen.queryByText("Working — no return yet")).toBeNull()
  })

  it("keeps the failure beside the error a failed agent reported", () => {
    renderPanel([ended("failed", ["Rate limited by the provider"])])
    expect(screen.getByText("Failed")).toBeInTheDocument()
    expect(screen.getByText("Rate limited by the provider")).toBeInTheDocument()
  })

  it("keeps an old launch static after leaving the live session", () => {
    renderPanel([ended("running")])
    expect(screen.queryByText("Working — no return yet")).toBeNull()
    expect(screen.queryByText("Working")).toBeNull()
    expect(screen.queryByText(/before returning anything/)).toBeNull()
  })
})
