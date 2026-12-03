import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { addCodexProject, useCodexSidebarSnapshot } from "@/lib/agents/useCodexSidebar"
import type { CodexSidebarData } from "../../../shared/session/codex-sidebar"

const mocks = vi.hoisted(() => ({ identity: 0, read: vi.fn(), write: vi.fn() }))
vi.mock("@/lib/auth", () => ({ authFetch: mocks.read, jsonFetch: mocks.write }))
vi.mock("@/lib/device", async (original) => ({
  ...await original<typeof import("@/lib/device")>(),
  getActiveIdentity: () => String(mocks.identity),
}))

const snapshot = (name: string): CodexSidebarData => ({
  projects: [], pinned: [], threads: {}, names: { id: name }, archived: {}, kept: {},
})
function deferredRead() {
  let finish!: (value: Response) => void
  const promise = new Promise<Response>(resolve => { finish = resolve })
  mocks.read.mockReturnValueOnce(promise)
  return finish
}

describe("native sidebar polling", () => {
  beforeEach(() => {
    mocks.identity++
    mocks.read.mockReset()
    mocks.write.mockReset()
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it("lets a slow initial read finish across several polls and retains it on a later failure", async () => {
    const finish = deferredRead()
    const { result } = renderHook(useCodexSidebarSnapshot)
    expect(result.current).toBeUndefined()
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
    expect(mocks.read).toHaveBeenCalledTimes(1)
    await act(async () => { finish(Response.json(snapshot("first"))) })
    expect(result.current?.names.id).toBe("first")
    mocks.read.mockResolvedValueOnce(new Response(null, { status: 503 }))
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(mocks.read).toHaveBeenCalledTimes(2)
    expect(result.current?.names.id).toBe("first")
  })

  it("settles an unavailable first read and never replaces a different account with a late result", async () => {
    const finish = deferredRead()
    const { result, rerender } = renderHook(useCodexSidebarSnapshot)
    mocks.identity++
    mocks.read.mockRejectedValueOnce(new Error("offline"))
    await act(async () => { rerender() })
    expect(result.current).toBeNull()
    await act(async () => { finish(Response.json(snapshot("previous account"))) })
    expect(result.current).toBeNull()
  })

  it("reads again after a project write even when a poll is in flight", async () => {
    const finish = deferredRead()
    const { result } = renderHook(useCodexSidebarSnapshot)
    mocks.write.mockResolvedValueOnce(new Response())
    mocks.read.mockResolvedValueOnce(Response.json(snapshot("after write")))
    await act(async () => { await addCodexProject("/project") })
    await act(async () => { finish(Response.json(snapshot("before write"))) })
    expect(result.current?.names.id).toBe("after write")
  })
})
