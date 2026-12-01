// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
const state = vi.hoisted(() => ({ dir: "", fail: false }))
vi.mock("../../dirs", () => ({ dirs: { get SESSION_CONFIG_DIR() { return state.dir } } }))
vi.mock("../../atomicJsonFile", async (original) => {
  const actual = await original<typeof import("../../atomicJsonFile")>()
  return { ...actual, writeOwnerOnlyJson: async (...args: Parameters<typeof actual.writeOwnerOnlyJson>) => {
    if (state.fail) throw new Error("disk full")
    return actual.writeOwnerOnlyJson(...args)
  } }
})
import { readSessionConfig, setAutomaticHandoff, updateSessionConfig } from "../../lib/sessionConfigStore"
beforeEach(async () => { state.dir = await mkdtemp(join(tmpdir(), "cogpit-handoff-setting-")); state.fail = false })
afterEach(async () => {
  if (!resolve(state.dir).startsWith(join(resolve(tmpdir()), "cogpit-handoff-setting-"))) throw new Error("Unexpected cleanup target")
  await rm(state.dir, { recursive: true, force: true })
})
describe("durable model handoff settings", () => {
  it("saves OFF and cancellation together", async () => {
    await updateSessionConfig("chat", () => ({ automaticHandoff: true, modelHandoffReceipt: { phase: "waiting" } }))
    await setAutomaticHandoff("chat", false)
    expect(await readSessionConfig("chat")).toMatchObject({ automaticHandoff: false, modelHandoffReceipt: { cancelled: true, phase: "stopped" } })
  })
  it("cannot save OFF while leaving the old waiting receipt when storage fails", async () => {
    await updateSessionConfig("chat", () => ({ automaticHandoff: true, modelHandoffReceipt: { phase: "waiting" } }))
    state.fail = true
    await expect(setAutomaticHandoff("chat", false)).rejects.toThrow("disk full")
    expect(await readSessionConfig("chat")).toMatchObject({ automaticHandoff: true, modelHandoffReceipt: { phase: "waiting" } })
  })
  it("keeps recovery information when switching off an outstanding hold", async () => {
    await updateSessionConfig("chat", () => ({ modelHandoffReceipt: { phase: "error", holdingContinuation: true, preferred: { model: "primary" } } }))
    await setAutomaticHandoff("chat", false)
    expect(await readSessionConfig("chat")).toMatchObject({ automaticHandoff: false, modelHandoffReceipt: { cancelled: true, phase: "error", holdingContinuation: true, preferred: { model: "primary" } } })
  })
})
