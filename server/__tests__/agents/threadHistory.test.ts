// @vitest-environment node
import { expect, it, vi } from "vitest"
import { instanceSessionId } from "../../../shared/session/instances"
import { withThreadHistory } from "../../agents/threadHistory"
import { NO_ACTIVITY, type AgentRuntime } from "../../agents/runtimeTypes"
import { CodexAppServer } from "../../agents/codexAppServer"
import { createCodexThreadControl } from "../../agents/codexThreadControl"

function fixture() {
  const release = vi.fn().mockResolvedValue(undefined)
  const send = vi.fn().mockResolvedValue({ delivery: "started" })
  const activity = vi.fn().mockReturnValue(NO_ACTIVITY)
  const runtime = withThreadHistory({ send, activity, threadControl: { releaseAccountThread: release } } as unknown as AgentRuntime)
  return { runtime, send, activity, release }
}

it.each(["running", "agentsRunning"])("leaves a session with %s alone", async flag => {
  const { runtime, activity, release } = fixture()
  activity.mockReturnValue({ ...NO_ACTIVITY, [flag]: true })
  const edit = vi.fn()
  await expect(runtime.withHistoryEdit!("thread", edit)).rejects.toMatchObject({ status: 409 })
  expect(release).not.toHaveBeenCalled()
  expect(edit).not.toHaveBeenCalled()
})

it("reserves only the affected thread and account until rollback has finished", async () => {
  const first = fixture(), second = fixture()
  const a = instanceSessionId("first", "same")
  const b = instanceSessionId("second", "same")
  const edit = async () => {
    expect(first.release).toHaveBeenCalledWith(a)
    expect(await first.runtime.send(a, {})).toEqual({ delivery: "busy" })
    expect(await first.runtime.send(instanceSessionId("first", "other"), {})).toEqual({ delivery: "started" })
    expect(await second.runtime.send(b, {})).toEqual({ delivery: "started" })
    throw new Error("rolled back")
  }
  await expect(first.runtime.withHistoryEdit!(a, edit)).rejects.toThrow("rolled back")
  expect(second.release).not.toHaveBeenCalled()
  expect(await first.runtime.send(a, {})).toEqual({ delivery: "started" })
})

it("refuses a concurrent resume and clears the reservation even on failed release", async () => {
  const { runtime, release } = fixture()
  const pending = runtime.send("thread", {})
  const edit = vi.fn()
  await expect(runtime.withHistoryEdit!("thread", edit)).rejects.toMatchObject({ status: 409 })
  await pending
  expect(release).not.toHaveBeenCalled()
  release.mockRejectedValueOnce(new Error("worker unavailable"))
  await expect(runtime.withHistoryEdit!("thread", edit)).rejects.toThrow("worker unavailable")
  expect(edit).not.toHaveBeenCalled()
  expect(await runtime.send("thread", {})).toEqual({ delivery: "started" })
})

it("does not start a cold native client to release a thread", async () => {
  const spawn = vi.fn()
  const client = new CodexAppServer({ spawn })
  await createCodexThreadControl(client).releaseAccountThread!("thread")
  expect(spawn).not.toHaveBeenCalled()
})

it("checks active children in the worker and waits for later loaded-thread pages", async () => {
  const client = new CodexAppServer()
  vi.spyOn(client, "hasProcess").mockReturnValue(true)
  vi.spyOn(client, "hasActiveDescendantTurn").mockReturnValueOnce(true)
  const call = vi.spyOn(client, "call")
    .mockResolvedValueOnce({ status: "unsubscribed" })
    .mockResolvedValueOnce({ data: ["other"], nextCursor: "next" })
    .mockResolvedValueOnce({ data: ["thread"] })
    .mockResolvedValueOnce({ data: ["other"] })
  const control = createCodexThreadControl(client)
  await expect(control.releaseAccountThread!("thread")).rejects.toThrow("active turn")
  expect(call).not.toHaveBeenCalled()
  await control.releaseAccountThread!("thread")
  expect(call).toHaveBeenNthCalledWith(1, "thread/unsubscribe", { threadId: "thread" })
  expect(call).toHaveBeenNthCalledWith(3, "thread/loaded/list", { cursor: "next" })
  expect(call).toHaveBeenCalledTimes(4)
})
