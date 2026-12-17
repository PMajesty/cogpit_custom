import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SessionSource } from "@/lib/sessionSource"
import { instanceDirName } from "../../../shared/session/instances"
import type { AgentKind } from "@/lib/agents"
import type { ModelOption } from "@/lib/utils"

const modelOptions: Record<AgentKind, ModelOption[]> = {
  acp: [{ value: "", label: "Provider default" }],
  antigravity: [{ value: "", label: "Default" }],
  claude: [
    { value: "", label: "Default" },
    { value: "opus", label: "Opus" },
    { value: "haiku", label: "Haiku" },
  ],
  codex: [
    { value: "", label: "Default" },
    {
      value: "gpt-5.6-sol",
      label: "GPT-5.6 Sol",
      defaultReasoningEffort: "medium",
      serviceTiers: [{ value: "priority", label: "Fast" }, { value: "ultrafast", label: "Ultrafast" }],
    },
  ],
  copilot: [
    { value: "", label: "Default" },
    { value: "claude-sonnet-4.6", label: "Claude Sonnet 4.6" },
  ],
}

vi.mock("@/hooks/useModelOptions", () => ({
  useModelOptions: (agentKind: AgentKind) => modelOptions[agentKind],
}))

import { useComposerModel, useComposerSettings } from "@/hooks/useComposerSettings"
import { type SessionView, computeSessionDigest, EMPTY_SESSION_DIGEST } from "../../../shared/session/sessionDigest"

const sessionSource: SessionSource = {
  dirName: "-repo",
  fileName: "session.jsonl",
  watchOffset: 0, loadId: 1,
}

function makeSession(overrides: Partial<SessionView> = {}): SessionView {
  return {
    sessionId: "session-id",
    version: "1",
    gitBranch: "main",
    cwd: "/repo",
    slug: "session",
    name: "Session",
    model: "opus",
    turns: [],
    stats: {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      toolCallCounts: {},
      errorCount: 0,
      totalDurationMs: 0,
      turnCount: 0,
    },
    digest: EMPTY_SESSION_DIGEST,
    agentKind: "claude",
    ...overrides,
  }
}

function renderSettings(initial: {
  agentKind?: AgentKind
  session?: SessionView | null
  source?: SessionSource | null
  pendingDirName?: string | null
  isLive?: boolean
} = {}) {
  return renderHook(
    (props: typeof initial) => useComposerSettings({
      agentKind: props.agentKind,
      sessionModel: props.session?.model,
      modelFallback: props.session?.digest.modelFallback ?? null,
      sessionSource: props.source ?? null,
      pendingDirName: props.pendingDirName ?? null,
      isLive: props.isLive ?? false,
    }),
    { initialProps: initial },
  )
}

describe("useComposerSettings", () => {
  it("shares the home speed with the first turn for the chosen model and account only", () => {
    const home = renderHook(() => useComposerModel("codex", "one"))
    act(() => home.result.current.setSelectedModel("gpt-5.6-sol"))
    act(() => home.result.current.setSubagentTier("ultrafast"))
    const draft = (id: string) => ({ agentKind: "codex" as const, pendingDirName: instanceDirName(id, "-repo") })
    const { result, rerender } = renderSettings(draft("one"))
    expect(result.current.subagentTier).toBe("ultrafast")
    rerender(draft("two"))
    expect(result.current.subagentTier).toBeUndefined()
    rerender({ agentKind: "codex", source: sessionSource })
    expect(result.current.subagentTier).toBeUndefined()
    act(() => result.current.setSubagentTier("default"))
    rerender(draft("one"))
    expect(result.current.subagentTier).toBe("ultrafast")
    act(() => result.current.setSelectedModel(""))
    expect(result.current.subagentTier).toBeUndefined()
    act(() => result.current.setSelectedModel("gpt-5.6-sol"))
    expect(result.current.subagentTier).toBe("ultrafast")
    act(() => home.result.current.setSubagentTier(""))
    expect(result.current.subagentTier).toBeUndefined()
  })

  it("isolates subagent speed by account even for the same rollout", () => {
    const source = (id: string) => ({ ...sessionSource, dirName: instanceDirName(id, "-repo") })
    const { result, rerender } = renderSettings({ agentKind: "codex", source: source("one") })
    act(() => { result.current.setSelectedModel("gpt-5.6-sol"); result.current.setSubagentTier("ultrafast") })
    expect(result.current.subagentTier).toBe("ultrafast")
    rerender({ agentKind: "codex", source: source("two") })
    act(() => result.current.setSelectedModel("gpt-5.6-sol"))
    expect(result.current.subagentTier).toBeUndefined()
    rerender({ agentKind: "codex", source: source("one") })
    expect(result.current.subagentTier).toBe("ultrafast")
  })

  it("preserves the exact advertised tier and falls back when a model does not offer it", () => {
    const { result } = renderSettings({ agentKind: "codex" })
    act(() => result.current.setSelectedModel("gpt-5.6-sol"))
    act(() => result.current.setServiceTier("ultrafast"))
    expect(result.current.serviceTier).toBe("ultrafast")
    expect(result.current.fastModeActive).toBe(false)
    act(() => result.current.setServiceTier("priority"))
    expect(result.current.fastModeActive).toBe(true)
    act(() => result.current.setServiceTier("unavailable"))
    expect(result.current.serviceTier).toBe("")
  })

  beforeEach(() => {
    localStorage.clear()
    vi.useRealTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("keeps the draft limit when creation finishes and resets it for another session", () => {
    const { result, rerender } = renderSettings({ agentKind: "codex" })
    expect(result.current.contextWindowAvailable).toBe(true)
    act(() => result.current.setContextWindowTokens(1000000))
    rerender({ agentKind: "codex", source: sessionSource })
    expect(result.current.contextWindowTokens).toBe(1000000)
    rerender({ agentKind: "codex", source: { ...sessionSource, fileName: "other.jsonl" } })
    expect(result.current.contextWindowTokens).toBeNull()
    act(() => result.current.setContextWindowTokens(200000))
    rerender({ agentKind: "codex", source: null, pendingDirName: "new-project" })
    expect(result.current.contextWindowTokens).toBeNull()
    rerender({ agentKind: "claude" })
    expect(result.current.contextWindowAvailable).toBe(false)
  })

  it("derives provider capabilities and keeps the chosen effort under ultracode", () => {
    const { result } = renderSettings({ agentKind: "claude", session: makeSession() })

    expect(result.current.selectedModel).toBe("")
    expect(result.current.effectiveEffort).toBe("high")
    expect(result.current.ultracodeAvailable).toBe(true)
    expect(result.current.fastModeAvailable).toBe(false)
    expect(result.current.imageInputAvailable).toBe(true)

    act(() => result.current.setUltracodeEnabled(true))
    expect(result.current.ultracodeActive).toBe(true)
    expect(result.current.effectiveEffort).toBe("high")
  })

  it("turns ultracode off when another session is opened", async () => {
    const { result, rerender } = renderSettings({ agentKind: "claude", source: sessionSource })

    act(() => result.current.setUltracodeEnabled(true))
    expect(result.current.ultracodeEnabled).toBe(true)

    rerender({
      agentKind: "claude",
      source: { ...sessionSource, fileName: "other-session.jsonl" },
    })
    await waitFor(() => expect(result.current.ultracodeEnabled).toBe(false))
  })

  it("turns ultracode off when a new-session composer is opened", async () => {
    const { result, rerender } = renderSettings({ agentKind: "claude", source: sessionSource })

    act(() => result.current.setUltracodeEnabled(true))
    rerender({ agentKind: "claude", source: null, pendingDirName: "-repo" })

    await waitFor(() => expect(result.current.ultracodeEnabled).toBe(false))
  })

  it("keeps ultracode when the composed session becomes a real session", async () => {
    const { result, rerender } = renderSettings({
      agentKind: "claude",
      source: null,
      pendingDirName: "-repo",
    })

    act(() => result.current.setUltracodeEnabled(true))
    rerender({ agentKind: "claude", source: sessionSource })

    await waitFor(() => expect(result.current.ultracodeActive).toBe(true))
  })

  it("exposes Codex fast mode but never enables Claude-only ultracode", () => {
    const { result } = renderSettings({ agentKind: "codex" })

    act(() => {
      result.current.setSelectedModel("gpt-5.6-sol")
      result.current.setFastModeEnabled(true)
      result.current.setUltracodeEnabled(true)
    })

    expect(result.current.effectiveEffort).toBe("medium")
    expect(result.current.fastModeAvailable).toBe(true)
    expect(result.current.fastModeActive).toBe(true)
    expect(result.current.ultracodeAvailable).toBe(false)
    expect(result.current.ultracodeActive).toBe(false)
  })

  it("restores each chat's selection immediately and isolates the home draft", () => {
    const a = { agentKind: "codex" as const, source: sessionSource }
    const b = { ...a, source: { ...sessionSource, fileName: "second.jsonl" } }
    const { result, rerender } = renderSettings(a)
    act(() => result.current.setSelectedModel("gpt-6.2-astra"))
    const rejectA = result.current.handleModelRejected
    rerender(b)
    expect(result.current.selectedModel).toBe("")
    act(() => result.current.setSelectedModel("gpt-6.2-sol"))
    rerender({ agentKind: a.agentKind, source: null, pendingDirName: "-repo" })
    act(() => result.current.setSelectedModel("gpt-5.6-sol"))
    act(() => result.current.setSelectedEffort("low"))
    rerender(a)
    expect(result.current.selectedModel).toBe("gpt-6.2-astra")
    rerender(b)
    act(() => rejectA("gpt-6.2-sol"))
    expect(result.current.selectedModel).toBe("gpt-6.2-sol")
    act(() => result.current.setSelectedEffort("max"))
    rerender({ agentKind: a.agentKind, source: null, pendingDirName: "-repo" })
    expect(result.current.selectedModel).toBe("gpt-5.6-sol")
    expect(result.current.effectiveEffort).toBe("low")
  })

  it("restores each connection and model after switching and remounting", () => {
    const work = { agentKind: "claude" as const, pendingDirName: instanceDirName("work", "-repo") }
    const other = { ...work, pendingDirName: instanceDirName("other", "-repo") }
    const { result, rerender, unmount } = renderSettings(work)
    act(() => result.current.setSelectedModel("opus"))
    act(() => result.current.setSelectedEffort("max"))
    act(() => result.current.setSelectedModel("haiku"))
    act(() => result.current.setSelectedEffort("low"))
    rerender(other)
    expect(result.current.selectedModel).toBe("")
    expect(result.current.selectedEffort).toBe("")
    act(() => result.current.setSelectedModel("opus"))
    act(() => result.current.setSelectedEffort("medium"))
    rerender(work)
    expect(result.current.selectedModel).toBe("haiku")
    expect(result.current.effectiveEffort).toBe("low")
    act(() => result.current.setSelectedModel("opus"))
    expect(result.current.effectiveEffort).toBe("max")
    unmount()
    const restored = renderSettings(work)
    expect(restored.result.current.selectedModel).toBe("opus")
    expect(restored.result.current.effectiveEffort).toBe("max")
    restored.rerender(other)
    expect(restored.result.current.effectiveEffort).toBe("medium")
    act(() => restored.result.current.setSelectedModel(""))
    restored.unmount()
    expect(renderSettings(other).result.current.selectedModel).toBe("")
  })

  it("keeps a saved choice through catalog refreshes and clears a rejected model only for its owner", () => {
    const work = { agentKind: "claude" as const, pendingDirName: instanceDirName("work", "-repo") }
    const other = { ...work, pendingDirName: "-repo" }
    const { result, rerender } = renderSettings(work)
    act(() => result.current.setSelectedModel("opus"))
    act(() => result.current.setSelectedEffort("low"))
    const reject = result.current.handleModelRejected
    const original = modelOptions.claude
    try {
      modelOptions.claude = [{ value: "", label: "Loading" }]
      rerender(work)
      expect(result.current.selectedModel).toBe("opus")
      modelOptions.claude = original.filter(option => option.value !== "opus")
      rerender(work)
      expect(result.current.selectedModel).toBe("")
    } finally { modelOptions.claude = original }
    rerender(work)
    expect(result.current.effectiveEffort).toBe("low")
    rerender(other)
    act(() => result.current.setSelectedModel("opus"))
    act(() => reject("opus"))
    expect(result.current.selectedModel).toBe("opus")
    rerender(work)
    expect(result.current.selectedModel).toBe("")
  })

  it("clears a selected model when the active provider does not offer it", async () => {
    const { result, rerender } = renderSettings({
      agentKind: "claude",
      source: sessionSource,
    })

    act(() => result.current.setSelectedModel("opus"))
    expect(result.current.selectedModel).toBe("opus")

    rerender({ agentKind: "codex", source: sessionSource })
    await waitFor(() => expect(result.current.selectedModel).toBe(""))
  })

  it("clears only the rejected Codex model and keeps its callback stable", () => {
    const { result } = renderSettings({ agentKind: "codex", source: sessionSource })
    const reject = result.current.handleModelRejected

    act(() => result.current.setSelectedModel("gpt-5.6-sol"))
    act(() => result.current.handleModelRejected("another-model"))
    expect(result.current.selectedModel).toBe("gpt-5.6-sol")

    act(() => result.current.handleModelRejected("gpt-5.6-sol"))
    expect(result.current.selectedModel).toBe("")
    expect(result.current.modelFallbackNotice).toContain("gpt-5.6-sol is unavailable")
    expect(result.current.handleModelRejected).toBe(reject)
  })

  it("reports the latest live Claude fallback once and supports dismissal", async () => {
    const session = makeSession({
      digest: computeSessionDigest([
        {
          type: "system",
          subtype: "model_refusal_fallback",
          uuid: "fallback-1",
          original_model: "Fable",
          fallback_model: "Opus",
          api_refusal_explanation: "Capacity was unavailable.",
        },
      ]),
    })
    const { result, rerender } = renderSettings({
      agentKind: "claude",
      session,
      source: sessionSource,
      isLive: true,
    })

    await waitFor(() => {
      expect(result.current.modelFallbackNotice).toBe(
        "Fable could not handle this request, so Claude continued with Opus. Capacity was unavailable.",
      )
    })

    act(() => result.current.dismissModelFallbackNotice())
    expect(result.current.modelFallbackNotice).toBeNull()

    rerender({ agentKind: "claude", session: { ...session }, source: sessionSource, isLive: true })
    expect(result.current.modelFallbackNotice).toBeNull()
  })

  it("auto-dismisses fallback notices after twelve seconds", () => {
    vi.useFakeTimers()
    const session = makeSession({
      digest: computeSessionDigest([{
        type: "system",
        subtype: "model_refusal_fallback",
        uuid: "fallback-timer",
        original_model: "Fable",
        fallback_model: "Opus",
      }]),
    })
    const { result } = renderSettings({
      agentKind: "claude",
      session,
      source: sessionSource,
      isLive: true,
    })

    expect(result.current.modelFallbackNotice).not.toBeNull()
    act(() => vi.advanceTimersByTime(12_000))
    expect(result.current.modelFallbackNotice).toBeNull()
  })
})
