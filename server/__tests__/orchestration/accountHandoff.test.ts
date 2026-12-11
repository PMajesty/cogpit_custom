// @vitest-environment node
import { afterEach, beforeEach, expect, it } from "vitest"
import { join } from "node:path"
import { dirs } from "../../dirs"
import { createProviderInstance } from "../../agents/instanceConfigurations"
import { createInstanceRuntime } from "../../agents/instanceRuntime"
import type { AgentRuntime } from "../../agents/runtimeTypes"
import { instanceSessionId } from "../../../shared/session/instances"
import { readSessionConfig, sessionConfigKey, updateSessionConfig } from "../../lib/sessionConfigStore"

const runtimes: AgentRuntime[] = []
beforeEach(() => { dirs.SESSION_CONFIG_DIR = join(process.env.COGPIT_ORCHESTRATION_ROOT!, "session-config") })
afterEach(async () => { await Promise.all(runtimes.splice(0).map(runtime => runtime.shutdown())) })

it("keeps handoff settings and recovery separate for two account workers with the same native thread id", async () => {
  const nativeId = "a0c1d2e3-4567-4890-abcd-0123456789ab"
  const accounts = await Promise.all(["First", "Second"].map(async label => {
    const account = await createProviderInstance({ agent: "codex", label })
    const runtime = createInstanceRuntime(account, process.env.COGPIT_ORCHESTRATION_ROOT!)
    runtimes.push(runtime)
    return { runtime, id: instanceSessionId(account.id, nativeId) }
  }))
  const [first, second] = accounts
  await updateSessionConfig(sessionConfigKey(first.id), () => ({ model: "first-model", effort: "high", modelHandoffReceipt: { phase: "waiting" } }))
  await updateSessionConfig(sessionConfigKey(second.id), () => ({ model: "second-model", serviceTier: "ultrafast" }))
  await Promise.all(accounts.map(({ runtime, id }) => runtime.modelHandoff!.configure(id, false)))
  expect(await readSessionConfig(sessionConfigKey(first.id))).toMatchObject({ model: "first-model", effort: "high", automaticHandoff: false, modelHandoffReceipt: { cancelled: true, phase: "stopped" } })
  expect(await readSessionConfig(sessionConfigKey(second.id))).toMatchObject({ model: "second-model", serviceTier: "ultrafast", automaticHandoff: false })
  expect(await readSessionConfig(sessionConfigKey(nativeId))).toEqual({})
  await first.runtime.modelHandoff!.configure(first.id, true)
  expect((await readSessionConfig(sessionConfigKey(first.id))).automaticHandoff).toBe(true)
  expect((await readSessionConfig(sessionConfigKey(second.id))).automaticHandoff).toBe(false)
  await Promise.all([
    first.runtime.modelHandoff!.configure(first.id, false),
    updateSessionConfig(sessionConfigKey(first.id), () => ({ effort: "xhigh", serviceTier: "ultrafast" })),
  ])
  expect(await readSessionConfig(sessionConfigKey(first.id))).toMatchObject({ automaticHandoff: false, effort: "xhigh", serviceTier: "ultrafast", model: "first-model" })
  expect(await first.runtime.modelHandoff!.refresh!(first.id)).toMatchObject({ phase: "pending" })
  expect(() => first.runtime.modelHandoff!.configure(second.id, true)).toThrow("different provider instance")
  expect(second.runtime.modelHandoff!.status(first.id).preferredModel).toBeUndefined()
}, 30000)
