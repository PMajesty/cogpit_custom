// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { IncomingMessage, ServerResponse } from "node:http"
import { registerModelHandoffRoutes } from "../../routes/model-handoff"

const f = vi.hoisted(() => ({
  body: {} as unknown,
  origin: null as { parentSessionId: string } | null,
  allowed: true,
  continue: vi.fn(async () => {}),
  configure: vi.fn(async () => {}),
  restore: vi.fn(async () => {}),
  sendJson: vi.fn(),
  handPrompt: vi.fn(async (_req: unknown, _prompt: unknown, deliver: () => Promise<void>) => deliver()),
}))
vi.mock("../../agents/runtimes", () => ({ allRuntimes: () => ["default", "work", "personal"].map(instanceId => ({
  instanceId,
  kind: "codex", activity: () => ({ running: true }),
  modelHandoff: { status: () => ({ enabled: true, phase: "ready", preferredModel: "primary", temporaryModel: "fallback" }), prompt: "Continue the bounded segment.", continue: f.continue, configure: f.configure, restore: f.restore },
})) }))
vi.mock("../../edition", () => ({ authorizeSession: async () => f.allowed ? { sessionId: "chat" } : null, handPrompt: f.handPrompt }))
vi.mock("../../http", () => ({ readJsonBody: async () => f.body, sendJson: f.sendJson }))
vi.mock("../../lib/sessionOrigins", () => ({ sessionOrigin: async () => f.origin }))
vi.mock("../../lib/sessionConfigStore", () => ({ sessionConfigKey: (id: string) => id, readSessionConfig: async () => ({}), setAutomaticHandoff: vi.fn() }))

async function post(body: unknown, id = "chat") {
  f.body = body
  let handler!: (req: IncomingMessage, res: ServerResponse, next: () => void) => unknown
  registerModelHandoffRoutes((_path, run) => { handler = run })
  await handler({ method: "POST", url: `/${id}` } as IncomingMessage, {} as ServerResponse, () => {})
}
beforeEach(() => {
  vi.clearAllMocks()
  f.allowed = true
  f.origin = null
  f.handPrompt.mockImplementation(async (_req, _prompt, deliver) => deliver())
})

describe("model handoff authority", () => {
  it("accounts for an explicit continuation through the edition hook", async () => {
    await post({ action: "continue" })
    expect(f.handPrompt).toHaveBeenCalledOnce()
    expect(f.continue).toHaveBeenCalledWith("chat")
  })
  it("does not contact the runtime when the edition declines delivery", async () => {
    f.handPrompt.mockRejectedValueOnce(new Error("Delivery denied"))
    await post({ action: "continue" })
    expect(f.continue).not.toHaveBeenCalled()
  })
  it("does not mutate a session the caller cannot interact with", async () => {
    f.allowed = false
    await post({ enabled: false })
    expect(f.configure).not.toHaveBeenCalled()
  })
  it("allows a delegated crew chat to control its own handoff", async () => {
    f.origin = { parentSessionId: "parent" }
    await post({ enabled: false })
    expect(f.configure).toHaveBeenCalledWith("chat", false)
    expect(f.configure).not.toHaveBeenCalledWith("parent", expect.anything())
    expect(f.sendJson).toHaveBeenLastCalledWith(expect.anything(), 200, expect.objectContaining({ phase: "ready" }))
  })
  it.each(["work", "personal"])("allows handoff controls for the %s account", async account => {
    const id = `i-${account}__Y2hhdA`
    await post({ enabled: false }, id)
    expect(f.configure).toHaveBeenCalledWith(id, false)
    expect(f.sendJson).toHaveBeenLastCalledWith(expect.anything(), 200, expect.objectContaining({ phase: "ready" }))
  })
})
