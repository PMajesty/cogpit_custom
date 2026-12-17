// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest"
import { instanceSessionId, splitInstanceSessionId } from "../../../shared/session/instances"
import { registerCuriousModeRoutes } from "../../routes/curious-mode"

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), native: vi.fn(), read: vi.fn(), write: vi.fn(), list: vi.fn(), visible: vi.fn() }))
vi.mock("../../edition", () => ({ authorizeSession: mocks.authorize, filterVisible: mocks.visible }))
vi.mock("../../agents/runtimes", () => ({
  resolveSessionAgent: async (id: string) => ({ kind: "codex", instanceId: splitInstanceSessionId(id).instanceId }),
  runtimeFor: (_kind: string, owner: string) => ({ threadControl: { setCuriousMode: (id: string, level: string) => mocks.native(owner, id, level) } }),
}))
vi.mock("../../http", () => ({ readJsonBody: async (req: {body: unknown}) => req.body, sendJson: (res: {json: (status: number, body: unknown) => void}, status: number, body: unknown) => res.json(status, body) }))
vi.mock("../../lib/sessionConfigStore", () => ({ sessionConfigKey: (id: string) => id, readSessionConfig: mocks.read, updateSessionConfig: mocks.write, listCuriousSessions: mocks.list }))
vi.mock("../../routes/agentErrors", () => ({ sendAgentError: vi.fn() }))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.authorize.mockImplementation(async (_req, _res, session) => session)
  mocks.read.mockResolvedValue({})
})

async function request(method: string, id: string, body?: unknown) {
  const use = vi.fn()
  registerCuriousModeRoutes(use)
  const json = vi.fn()
  await use.mock.calls[0][1]({ method, url: "/" + id, body }, { json }, vi.fn())
  return json
}

it("routes the same native thread ID to its owning account", async () => {
  for (const owner of ["one","two"]) {
    const id = instanceSessionId(owner, "same-thread")
    const response = await request("PUT", id, { enabled: owner === "one" })
    const level = owner === "one" ? "curious" : "off"
    expect(mocks.native).toHaveBeenCalledWith(owner, id, level)
    expect(response).toHaveBeenCalledWith(200, { enabled: owner === "one", level })
    const next = owner === "one" ? "deep" : "max"
    const changed = await request("PUT", id, { level: next })
    expect(mocks.native).toHaveBeenCalledWith(owner, id, next)
    expect(changed).toHaveBeenCalledWith(200, { enabled: true, level: next })
  }
})

it("filters the sidebar summary by session visibility", async () => {
  mocks.list.mockResolvedValue([{ sessionId: "mine", level: "deep" }, { sessionId: "private", level: "max" }])
  type Chat = { sessionId: string }
  mocks.visible.mockImplementation((_req, chats: Chat[], address: (chat: Chat) => Chat) =>
    chats.filter(chat => address(chat).sessionId === "mine"))
  expect(await request("GET", "?summary=1")).toHaveBeenCalledWith(200, ["mine"])
  expect(await request("GET", "?summary=1&levels=1")).toHaveBeenCalledWith(200, [{ sessionId: "mine", level: "deep" }])
})

it("reads existing and new levels", async () => {
  for (const [mode, level] of [[true, "curious"], [false, "off"], [undefined, "off"], ["max", "max"]] as const) {
    mocks.read.mockResolvedValueOnce({ curiousMode: mode })
    expect(await request("GET", "chat")).toHaveBeenCalledWith(200, { enabled: level !== "off", level })
  }
})

it("requires interaction access and a valid setting before changing the mode", async () => {
  expect(await request("PUT", "chat", { enabled: "yes" })).toHaveBeenCalledWith(400, expect.anything())
  expect(await request("PUT", "chat", { level: "invalid" })).toHaveBeenCalledWith(400, expect.anything())
  mocks.authorize.mockResolvedValue(null)
  await request("PUT","chat",{ enabled: true })
  expect(mocks.authorize).toHaveBeenLastCalledWith(expect.anything(),expect.anything(),{ sessionId: "chat" },"interact")
  expect(mocks.native).not.toHaveBeenCalled()
})
