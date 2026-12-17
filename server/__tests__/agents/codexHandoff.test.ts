// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CodexHandoff, HANDOFF_PROMPT, EXTENDED_HANDOFF_PROMPT, HANDOFF_REPEAT_WINDOW_MS, REFUSAL_INSTRUCTION, refusalPrefix, withRefusalInstruction } from "../../agents/codexHandoff"
import { HANDOFF_MODEL, handoffModelChanges, type HandoffReceipt } from "../../agents/handoffReceipt"

function fixture() {
  let active: string | undefined = "first"
  let pending = false
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const persist = vi.fn(async (_id: string, _receipt: HandoffReceipt) => {})
  const notify = vi.fn()
  const call = vi.fn(async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    calls.push({ method, params })
    if (method === "turn/settings/update") return { status: "applied" }
    if (method === "turn/start") { active = "second"; return { turn: { id: active } } }
    return {}
  })
  const controller = new CodexHandoff({
    call: async <T>(method: string, params: Record<string, unknown>) => await call(method, params) as T,
    active: () => active, pending: () => pending, persist, notify,
    fallbackSettings: async () => ({ model: HANDOFF_MODEL, effort: "high", serviceTier: null }),
  })
  controller.attach("thread", { model: "primary", effort: "xhigh", serviceTier: "priority" })
  controller.installed("thread")
  const delta = (text: string, id = "message", threadId = "thread", turnId = "first") => controller.observe({ method: "item/agentMessage/delta", params: { threadId, turnId, itemId: id, delta: text } })
  const complete = (id = "first") => {
    active = undefined
    controller.observe({ method: "turn/completed", params: { threadId: "thread", turn: { id, status: "completed" } } })
  }
  return { controller, calls, call, persist, notify, delta, complete, setActive: (id?: string) => { active = id }, setPending: (value: boolean) => { pending = value } }
}

describe("refusal marker contract", () => {
  it("preserves instructions and installs one canonical copy", () => {
    const text = withRefusalInstruction("Ponytail full\nBrowser guidance", true)
    expect(text).toContain("Ponytail full\nBrowser guidance")
    expect(withRefusalInstruction(text, true)).toBe(text)
    expect(text.split(REFUSAL_INSTRUCTION)).toHaveLength(2)
    expect(withRefusalInstruction("User guidance", false)).toBe("User guidance")
  })
  it.each(["TASK_REFUSEDLY", "Example: TASK_REFUSED", "`TASK_REFUSED`", "```\nTASK_REFUSED", "> TASK_REFUSED"])("does not match %s", (text) => expect(refusalPrefix(text, true)).toBe("no"))
  it("handles whitespace, punctuation and a complete bare token", () => {
    expect(refusalPrefix(" \nTASK_REFUSED. Declined")).toBe("match")
    expect(refusalPrefix("TASK_REFUSED")).toBe("pending")
    expect(refusalPrefix("TASK_REFUSED", true)).toBe("match")
  })
})

describe("repeat handoff instructions", () => {
  const start = Date.parse("2026-12-08T16:34:00Z")
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(start) })
  afterEach(() => vi.useRealTimers())

  function nextTurn(f: ReturnType<typeof fixture>, id: string, previous = "first") {
    f.complete(previous)
    f.setActive(id)
    f.controller.observe({ method: "turn/started", params: { threadId: "thread", turn: { id } } })
  }
  function lastPrompt(f: ReturnType<typeof fixture>) {
    const sent = f.calls.findLast(c => c.method === "turn/steer" || c.method === "turn/start")!
    return (sent.params.input as Array<{ text: string }>)[0].text
  }
  const wrapped = (prompt: string) => `<agent-message from="Cogpit automatic model handoff">${prompt}</agent-message>`

  it("keeps the first instruction unchanged and persists its confirmed time", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    expect(lastPrompt(f)).toBe(wrapped(HANDOFF_PROMPT))
    expect(f.persist.mock.calls.at(-1)![1]).toMatchObject({ lastHandoffAt: new Date(start).toISOString(), extendedPrompt: false })
    expect(EXTENDED_HANDOFF_PROMPT).not.toMatch(/\b(ask|wait|user)\b/i)
  })

  it.each([false, true])("extends a quick repeat on a %s idle source", async idle => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    vi.setSystemTime(start + 60_000)
    nextTurn(f, "repeat")
    // An ordinary primary-model turn resets the retry guard, but not the time window.
    nextTurn(f, "repeat-after-ordinary", "repeat")
    if (idle) f.complete("repeat-after-ordinary")
    f.delta("TASK_REFUSED.", "repeat-message", "thread", "repeat-after-ordinary")
    await f.controller.settled("thread")
    expect(lastPrompt(f)).toBe(wrapped(EXTENDED_HANDOFF_PROMPT))
    expect(f.controller.preference("thread")?.model).toBe("primary")
    f.complete(idle ? "second" : "repeat-after-ordinary")
    expect(f.controller.status("thread").phase).toBe("ready")
    if (idle) expect(f.calls.at(-2)).toMatchObject({ method: "thread/settings/update", params: { model: "primary" } })
  })

  it.each([-1, 0, HANDOFF_REPEAT_WINDOW_MS - 1, HANDOFF_REPEAT_WINDOW_MS, HANDOFF_REPEAT_WINDOW_MS + 1])("uses the five-minute boundary and handles clock changes (%i ms)", async elapsed => {
    const f = fixture()
    await f.controller.request("thread", "first")
    vi.setSystemTime(start + elapsed)
    nextTurn(f, "repeat")
    await f.controller.request("thread", "repeat")
    expect(lastPrompt(f)).toBe(wrapped(elapsed >= 0 && elapsed < HANDOFF_REPEAT_WINDOW_MS ? EXTENDED_HANDOFF_PROMPT : HANDOFF_PROMPT))
  })

  it("measures the next repeat from the most recent confirmed handoff", async () => {
    const f = fixture()
    await f.controller.request("thread", "first")
    for (const [minute, previous, id] of [[4, "first", "second"], [8, "second", "third"]] as const) {
      vi.setSystemTime(start + minute * 60_000)
      nextTurn(f, id, previous)
      await f.controller.request("thread", id)
      expect(lastPrompt(f)).toBe(wrapped(EXTENDED_HANDOFF_PROMPT))
    }
  })

  it("does not extend another chat's first handoff", async () => {
    const f = fixture()
    await f.controller.request("thread", "first")
    f.controller.attach("other", { model: "other-primary" })
    f.controller.installed("other")
    await f.controller.request("other", "first")
    expect(lastPrompt(f)).toBe(wrapped(HANDOFF_PROMPT))
    expect(f.calls.at(-1)?.params.threadId).toBe("other")
  })

  it("retains the repeat window across receipt recovery", async () => {
    const f = fixture()
    await f.controller.request("thread", "first")
    f.complete()
    const receipt = structuredClone(f.persist.mock.calls.at(-1)![1])
    const cold = fixture()
    await cold.controller.recover("thread", receipt)
    cold.controller.installed("thread")
    vi.setSystemTime(start + 60_000)
    nextTurn(cold, "repeat")
    await cold.controller.request("thread", "repeat")
    expect(lastPrompt(cold)).toBe(wrapped(EXTENDED_HANDOFF_PROMPT))
  })

  it.each([undefined, "not-a-date"])("accepts legacy or invalid timing receipts (%s)", async lastHandoffAt => {
    const f = fixture()
    await f.controller.recover("thread", { sourceTurnId: "old", sourceItemId: "old-message", preferred: { model: "primary" }, phase: "ready", lastHandoffAt })
    await f.controller.request("thread", "first")
    expect(lastPrompt(f)).toBe(wrapped(HANDOFF_PROMPT))
  })

  it("does not count a rejected handoff as a confirmed switch", async () => {
    const f = fixture()
    f.call.mockRejectedValueOnce(new Error("unavailable"))
    await f.controller.request("thread", "first")
    expect(f.persist.mock.calls.at(-1)![1].lastHandoffAt).toBeUndefined()
    await f.controller.retryRestore("thread")
    nextTurn(f, "retry")
    await f.controller.request("thread", "retry")
    expect(lastPrompt(f)).toBe(wrapped(HANDOFF_PROMPT))
  })

  it("does not renew the time window for duplicate refusal events", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    vi.setSystemTime(start + 60_000)
    f.delta("TASK_REFUSED.", "duplicate")
    await f.controller.settled("thread")
    expect(f.calls.filter(c => c.method === "turn/steer")).toHaveLength(1)
    expect(f.persist.mock.calls.at(-1)![1].lastHandoffAt).toBe(new Date(start).toISOString())
  })
})

describe("temporary model handoff", () => {
  it("switches and restores a crew worker without changing its parent", async () => {
    const f = fixture()
    f.controller.attach("parent", { model: "parent-model", effort: "high", serviceTier: null })
    f.controller.installed("parent")
    f.delta("TASK_REFUSED. Synthetic crew check.")
    await f.controller.settled("thread")
    expect(f.controller.status("thread").phase).toBe("temporary")
    expect(f.controller.status("parent")).toMatchObject({ phase: "ready", preferredModel: "parent-model" })
    expect(f.controller.status("parent").modelChanges).toBeUndefined()
    f.complete()
    await f.controller.settled("thread")
    expect(f.controller.status("thread")).toMatchObject({ phase: "ready", preferredModel: "primary" })
    expect(f.calls.every(call => call.params.threadId === "thread")).toBe(true)
    expect(f.persist.mock.calls.every(([id]) => id === "thread")).toBe(true)
  })

  it("records the acknowledged model change for response badges and its restoration", async () => {
    const f = fixture()
    await f.controller.request("thread", "first")
    const changes = f.controller.status("thread").modelChanges
    expect(changes).toEqual([{ turnId: "first", model: HANDOFF_MODEL, at: expect.any(String) }])
    expect(Date.parse(changes![0].at)).toBeGreaterThan(0)
    await f.controller.beforeInput("thread")
    expect(f.controller.status("thread").modelChanges?.map(change => change.model)).toEqual([HANDOFF_MODEL, "primary"])
    expect(f.persist).toHaveBeenLastCalledWith("thread", expect.objectContaining({ modelChanges: expect.any(Array) }))
  })

  it("does not attribute old mixed-model turns to just the original model", () => {
    expect(handoffModelChanges({ notified: true, sourceTurnId: "same", fallbackTurnId: "same" }))
      .toEqual([{ turnId: "same", at: "", model: "<mixed>" }])
    expect(handoffModelChanges({ notified: true, sourceTurnId: "first", fallbackTurnId: "next" }))
      .toEqual([{ turnId: "next", at: "", model: HANDOFF_MODEL }])
  })

  it("interrupts a temporary turn acknowledged after Stop without announcing it", async () => {
    const f = fixture()
    f.complete()
    let acknowledge!: () => void
    f.call.mockImplementation(async (method) => {
      if (method === "turn/start") return new Promise(done => { acknowledge = () => { f.setActive("late"); done({ turn: { id: "late" } }) } })
      return {}
    })
    const switching = f.controller.request("thread", "first")
    await vi.waitFor(() => expect(acknowledge).toBeTypeOf("function"))
    expect(f.controller.cancel("thread")).toBe(true)
    acknowledge()
    await switching
    expect(f.call).toHaveBeenCalledWith("turn/interrupt", { threadId: "thread", turnId: "late" })
    expect(f.notify).not.toHaveBeenCalled()
    expect(f.controller.status("thread").phase).toBe("stopped")
  })
  it("announces confirmed transitions once and keeps question continuations in one segment", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    expect(f.notify.mock.calls.map((call) => call[1])).toEqual(["fallback"])
    f.setPending(true)
    f.complete()
    expect(f.notify).toHaveBeenCalledTimes(1)
    f.setPending(false)
    await f.controller.answer("thread", "first", "yes", "answer")
    expect(f.notify).toHaveBeenCalledTimes(1)
    f.complete("second")
    expect(f.notify.mock.calls.map((call) => call[1])).toEqual(["fallback", "returned"])
    f.complete("second")
    expect(f.notify).toHaveBeenCalledTimes(2)
  })

  it("does not announce a rejected or stopped switch", async () => {
    const f = fixture()
    f.call.mockRejectedValueOnce(new Error("unavailable"))
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    expect(f.notify).not.toHaveBeenCalled()
  })

  it("does not let notification delivery interrupt a successful handoff", async () => {
    const f = fixture()
    f.notify.mockImplementation(() => { throw new Error("desktop offline") })
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    expect(f.controller.status("thread").phase).toBe("temporary")
  })
  it("keeps a picker change as the future model without interrupting the temporary segment", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    f.calls.length = 0
    await f.controller.prefer("thread", { model: "new-primary", effort: "high", serviceTier: null })
    expect(f.calls).toEqual([{ method: "thread/settings/update", params: { threadId: "thread", model: "new-primary", effort: "high", serviceTier: null } }])
    expect(f.controller.status("thread")).toMatchObject({ phase: "temporary", preferredModel: "new-primary" })
    expect(f.persist.mock.calls.at(-1)?.[1].preferred.model).toBe("new-primary")
    f.complete()
    expect(f.controller.status("thread").phase).toBe("ready")
  })
  it("updates a waiting segment without losing its question ownership", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    f.setPending(true)
    f.complete()
    await f.controller.prefer("thread", { model: "new-primary" })
    expect(f.controller.status("thread")).toMatchObject({ phase: "waiting", preferredModel: "new-primary" })
    expect(f.controller.ownsAnswer("thread", "first")).toBe(true)
    expect(f.calls.at(-1)).toEqual({ method: "thread/settings/update", params: { threadId: "thread", model: "new-primary" } })
  })
  it("retries a rejected preferred setting even when the picker value is unchanged", async () => {
    const f = fixture()
    const choice = { model: "new-primary" }
    f.call.mockRejectedValueOnce(new Error("temporary transport failure"))
    await expect(f.controller.prefer("thread", choice)).rejects.toThrow("temporary transport failure")
    expect(f.controller.status("thread").recoveryRequired).toBe(true)
    await f.controller.prefer("thread", choice)
    expect(f.calls.at(-1)).toEqual({ method: "thread/settings/update", params: { threadId: "thread", model: "new-primary" } })
    expect(f.controller.status("thread")).toMatchObject({ phase: "ready", recoveryRequired: false })
  })
  it("handles every marker split without changing future thread defaults", async () => {
    for (let split = 1; split < 13; split++) {
      const f = fixture()
      f.delta("TASK_REFUSED. ".slice(0, split))
      f.delta("TASK_REFUSED. ".slice(split))
      await f.controller.settled("thread")
      expect(f.calls.map((c) => c.method)).toEqual(["turn/settings/update", "turn/steer"])
      expect(f.calls[0].params).toMatchObject({ model: HANDOFF_MODEL, turnId: "first" })
      expect(f.controller.status("thread")).toMatchObject({ phase: "temporary", preferredModel: "primary" })
      f.complete()
      expect(f.controller.status("thread").phase).toBe("ready")
    }
  })
  it("ignores unrelated threads, stale turns, tools and duplicate messages", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.", "x", "child")
    f.delta("TASK_REFUSED.", "x", "thread", "old")
    f.controller.observe({ method: "item/completed", params: { threadId: "thread", turnId: "first", item: { id: "tool", type: "commandExecution", text: "TASK_REFUSED." } } })
    expect(f.call).not.toHaveBeenCalled()
    f.delta("TASK_REFUSED.")
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    expect(f.calls.filter((c) => c.method === "turn/steer")).toHaveLength(1)
  })
  it("uses a late completed message and restores native defaults before releasing goal continuation", async () => {
    const f = fixture()
    f.complete()
    f.controller.observe({ method: "item/completed", params: { threadId: "thread", turnId: "first", item: { type: "agentMessage", id: "final", text: "TASK_REFUSED" } } })
    await f.controller.settled("thread")
    expect(f.calls.map((c) => c.method)).toEqual(["thread/increment_elicitation", "turn/start", "thread/settings/update", "thread/decrement_elicitation"])
    expect(f.calls[2].params).toMatchObject({ model: "primary", effort: "xhigh", serviceTier: "priority" })
    expect(f.controller.continuation("thread", "first")).toBe("second")
  })
  it("does not start a new turn when stopped during the receipt write", async () => {
    const f = fixture()
    let release!: () => void
    f.persist.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve }))
    f.delta("TASK_REFUSED.")
    f.controller.cancel("thread")
    release()
    await f.controller.settled("thread")
    expect(f.call).not.toHaveBeenCalled()
    f.delta("TASK_REFUSED.", "late")
    expect(f.call).not.toHaveBeenCalled()
  })
  it("retains temporary selection across a question answer and then returns", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    f.setPending(true)
    f.complete()
    expect(f.controller.status("thread").phase).toBe("waiting")
    f.setPending(false)
    expect(await f.controller.answer("thread", "first", "yes", "durable-answer")).toEqual({ delivery: "started", turnId: "second" })
    expect(f.calls.find((c) => c.method === "turn/start")?.params.clientUserMessageId).toBe("durable-answer")
    expect(f.calls.find((c) => c.method === "turn/start")?.params.model).toBe(HANDOFF_MODEL)
    f.complete("second")
    expect(f.controller.status("thread").phase).toBe("ready")
  })
  it("reports RPC rejection and never retries the same source turn", async () => {
    const f = fixture()
    f.call.mockRejectedValueOnce(new Error("unsupported model override"))
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    expect(f.controller.status("thread")).toMatchObject({ phase: "error", message: "unsupported model override" })
    await expect(f.controller.request("thread", "first")).rejects.toThrow("Restore the preferred model")
    expect(f.call).toHaveBeenCalledTimes(1)
  })
  it("does not retry Sol or a disabled feature", async () => {
    const f = fixture()
    f.controller.attach("thread", { model: HANDOFF_MODEL })
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    expect(f.call).not.toHaveBeenCalled()
    await f.controller.configure("thread", false)
    f.delta("TASK_REFUSED.")
    expect(f.call).not.toHaveBeenCalled()
  })

  it("recovers the saved preference instead of the resumed temporary model", async () => {
    const f = fixture()
    f.controller.attach("thread", { model: HANDOFF_MODEL })
    await f.controller.recover("thread", { sourceTurnId: "old", sourceItemId: "message", phase: "switching", preferred: { model: "primary", effort: "xhigh", serviceTier: "priority" } })
    expect(f.calls[0]).toMatchObject({ method: "thread/settings/update", params: { model: "primary", effort: "xhigh", serviceTier: "priority" } })
    expect(f.calls.some((c) => c.method === "turn/start")).toBe(false)
  })

  it("does not hand an older refusal into a newer turn, even if it already ended", async () => {
    const f = fixture()
    let release!: () => void
    f.persist.mockImplementationOnce(() => new Promise<void>((done) => { release = done }))
    f.delta("TASK_REFUSED.")
    f.complete()
    f.controller.observe({ method: "turn/started", params: { threadId: "thread", turn: { id: "unrelated" } } })
    f.complete("unrelated")
    release()
    await f.controller.settled("thread")
    expect(f.call).not.toHaveBeenCalled()
    expect(f.controller.status("thread").phase).toBe("ready")
  })

  it("does not resurrect a source interrupted while its receipt is pending", async () => {
    const f = fixture()
    let release!: () => void
    f.persist.mockImplementationOnce(() => new Promise<void>((done) => { release = done }))
    f.delta("TASK_REFUSED.")
    f.setActive(undefined)
    f.controller.observe({ method: "turn/completed", params: { threadId: "thread", turn: { id: "first", status: "interrupted" } } })
    release()
    await f.controller.settled("thread")
    expect(f.call).not.toHaveBeenCalled()
  })

  it("restores an owned active override before new user input", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    f.controller.cancel("thread")
    await f.controller.restoreActive("thread")
    expect(f.calls.at(-1)).toMatchObject({ method: "turn/settings/update", params: { turnId: "first", model: "primary" } })
  })

  it("returns busy when a question continuation was cancelled before submission", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    f.setPending(true)
    f.complete()
    let release!: () => void
    f.call.mockImplementationOnce(async () => new Promise((done) => { release = () => done({}) }))
    const answer = f.controller.answer("thread", "first", "yes", "answer-command")
    await vi.waitFor(() => expect(release).toBeTypeOf("function"))
    f.controller.cancelAll()
    release()
    expect(await answer).toEqual({ delivery: "busy" })
    expect(f.calls.some((c) => c.method === "turn/start")).toBe(false)
    await expect(f.controller.answer("thread", "first", "yes", "answer-command")).resolves.toBeUndefined()
  })

  it("keeps recovery single-flight while releasing its native hold", async () => {
    const f = fixture()
    f.complete()
    let restored = false
    let release!: () => void
    f.call.mockImplementation(async (method) => {
      if (method === "turn/start") { f.setActive("second"); return { turn: { id: "second" } } }
      if (method === "thread/settings/update" && !restored) throw new Error("offline")
      if (method === "thread/decrement_elicitation") await new Promise<void>((done) => { release = done })
      return {}
    })
    await f.controller.request("thread", "first")
    expect(f.controller.status("thread")).toMatchObject({ phase: "error", recoveryRequired: true })
    restored = true
    const first = f.controller.retryRestore("thread")
    const second = f.controller.retryRestore("thread")
    await vi.waitFor(() => expect(release).toBeTypeOf("function"))
    expect(f.call.mock.calls.filter(([method]) => method === "thread/decrement_elicitation")).toHaveLength(1)
    release()
    await Promise.all([first, second])
    expect(f.controller.status("thread").recoveryRequired).toBe(false)
  })

  it("restores an applied override when steering fails", async () => {
    const f = fixture()
    f.call.mockResolvedValueOnce({ status: "applied" }).mockRejectedValueOnce(new Error("steer failed"))
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    expect(f.call.mock.calls.at(-1)).toMatchObject(["turn/settings/update", { model: "primary", turnId: "first" }])
    expect(f.controller.status("thread").phase).toBe("error")
  })

  it("does not route an old primary-model question through the temporary segment", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    f.setPending(true)
    f.complete()
    expect(await f.controller.answer("thread", "old-primary-turn", "yes", "old-answer")).toBeUndefined()
    expect(f.calls.some((c) => c.method === "turn/start")).toBe(false)
  })

  it("retries failed cold recovery without accepting the resumed temporary default", async () => {
    const f = fixture()
    const receipt = { sourceTurnId: "old", sourceItemId: "message", phase: "switching", preferred: { model: "primary", effort: "xhigh" } }
    f.call.mockRejectedValueOnce(new Error("offline"))
    await expect(f.controller.recover("thread", receipt)).rejects.toThrow("offline")
    f.controller.attach("thread", { model: HANDOFF_MODEL })
    f.controller.installed("thread")
    expect(f.controller.status("thread")).toMatchObject({ preferredModel: "primary", phase: "error" })
    await f.controller.recover("thread", receipt)
    expect(f.call).toHaveBeenLastCalledWith("thread/settings/update", expect.objectContaining({ model: "primary" }))
  })

  it("acknowledges a delivered answer even if restoring defaults fails", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    f.setPending(true)
    f.complete()
    f.call.mockImplementation(async (method) => {
      if (method === "turn/start") { f.setActive("answer1"); return { turn: { id: "answer1" } } }
      if (method === "thread/settings/update") throw new Error("restore offline")
      return {}
    })
    await expect(f.controller.answer("thread", "first", "yes", "answer-command")).resolves.toEqual({ delivery: "started", turnId: "answer1" })
    expect(f.controller.status("thread")).toMatchObject({ phase: "error", recoveryRequired: true })
    await expect(f.controller.answer("thread", "first", "yes", "answer-command")).resolves.toEqual({ delivery: "started", turnId: "answer1" })
    expect(f.call.mock.calls.filter(([method]) => method === "turn/start")).toHaveLength(1)
  })

  it("does not label an idle controller temporary after restoring defaults", async () => {
    const f = fixture()
    f.setActive(undefined)
    await f.controller.retryRestore("thread")
    expect(f.controller.status("thread").phase).toBe("ready")
  })

  it.each(["off", "stop"])("does not revive a waiting segment after %s and a restart", async (action) => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    f.setPending(true)
    f.complete()
    if (action === "off") await f.controller.configure("thread", false)
    else f.controller.cancel("thread")
    const receipt = structuredClone(f.persist.mock.calls.at(-1)![1])
    const cold = fixture()
    cold.setActive(undefined)
    await cold.controller.recover("thread", receipt)
    cold.controller.installed("thread")
    expect(cold.controller.ownsAnswer("thread", "first")).toBe(false)
    expect(await cold.controller.answer("thread", "first", "yes", "later-answer")).toBeUndefined()
    expect(cold.call.mock.calls.some(([method]) => method === "turn/start")).toBe(false)
  })

  it("preserves delivery when the final answer receipt cannot be written", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    f.setPending(true)
    f.complete()
    f.persist.mockImplementation(async () => {
      if (["temporary", "error"].includes(f.controller.status("thread").phase)) throw new Error("disk full")
    })
    expect(await f.controller.answer("thread", "first", "yes", "answer-command")).toEqual({ delivery: "started", turnId: "second" })
    expect(f.controller.status("thread")).toMatchObject({ phase: "error", recoveryRequired: true })
  })

  it("preserves a waiting receipt during ordinary runtime shutdown", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    f.setPending(true)
    f.complete()
    const receipt = structuredClone(f.persist.mock.calls.at(-1)![1])
    f.persist.mockClear()
    f.controller.clear()
    expect(f.persist).not.toHaveBeenCalled()
    const cold = fixture()
    cold.setActive(undefined)
    await cold.controller.recover("thread", receipt)
    expect(cold.controller.ownsAnswer("thread", "first")).toBe(true)
    expect(cold.controller.status("thread").phase).toBe("waiting")
  })

  it("waits for the cancellation receipt before reporting settlement", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    let release!: () => void
    f.persist.mockImplementationOnce(() => new Promise<void>((done) => { release = done }))
    f.controller.cancel("thread")
    let done = false
    const waiting = f.controller.settled("thread").then(() => { done = true })
    await Promise.resolve()
    expect(done).toBe(false)
    release()
    await waiting
    expect(done).toBe(true)
  })

  it("does not mark an answer sent when acquiring its hold failed", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    f.setPending(true)
    f.complete()
    f.call.mockRejectedValueOnce(new Error("hold rejected"))
    await expect(f.controller.answer("thread", "first", "yes", "answer-command")).rejects.toThrow("hold rejected")
    await f.controller.retryRestore("thread")
    await expect(f.controller.answer("thread", "first", "yes", "answer-command")).resolves.toEqual({ delivery: "started", turnId: "second" })
  })

  it("does not report OFF as successful if its cancellation cannot be saved", async () => {
    const f = fixture()
    f.delta("TASK_REFUSED.")
    await f.controller.settled("thread")
    f.persist.mockRejectedValueOnce(new Error("disk full"))
    await expect(f.controller.configure("thread", false)).rejects.toThrow("Cancellation could not be saved")
    expect(f.controller.status("thread").phase).toBe("error")
  })
})
