// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest"
import { collectRoutes, createMockReqRes, getRouteHandler } from "../http-fixtures"
import { registerAgentAccountRoutes } from "../../routes/agent-accounts"

const mocks = vi.hoisted(() => ({ admin: vi.fn(() => true), keys: vi.fn(), provider: vi.fn() }))
vi.mock("../../agents/qcodeKeys", () => ({ qcodeKeys: mocks.keys }))
vi.mock("../../agents/instanceConfigurations", async original => ({
  ...await original<typeof import("../../agents/instanceConfigurations")>(), configuredModelProvider: mocks.provider,
}))
vi.mock("../../orchestration/storage", async original => ({
  ...await original<typeof import("../../orchestration/storage")>(),
  orchestrationStore: () => ({ instances: () => [
    { id: "local", homeDir: "instance" }, { id: "old", homeDir: "retired", retired: true },
  ] }),
}))
vi.mock("../../edition", async original => ({
  ...await original<typeof import("../../edition")>(), mayActHostWide: mocks.admin,
}))

async function call(method: string, opts: Parameters<typeof createMockReqRes>[2] = {}, id = "local") {
  const { req, res, next, sendBody } = createMockReqRes(method, "/?instanceId=" + id, {
    ...opts, headers: { host: "127.0.0.1:19384", ...opts.headers },
  })
  await getRouteHandler(collectRoutes(registerAgentAccountRoutes), "/api/qcode")(req, res, next)
  sendBody()
  await vi.waitFor(() => expect(res.end).toHaveBeenCalled())
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
  return res
}

afterEach(() => vi.resetAllMocks())

it("keeps local gateway credentials out of remote, forwarded, cross-site, and non-admin requests", async () => {
  const blocked: Parameters<typeof createMockReqRes>[2][] = [
    { remoteAddress: "192.0.2.1" }, { headers: { origin: "https://example.org" } },
    { headers: { host: "other.example" } }, { headers: { "x-forwarded-for": "192.0.2.1" } },
  ]
  for (const opts of blocked) {
    expect((await call("POST", opts)).statusCode).toBe(403)
  }
  mocks.admin.mockReturnValueOnce(false)
  expect((await call("GET")).statusCode).toBe(403)
  expect(mocks.keys).not.toHaveBeenCalled()
})

it("accepts only a live local QCode instance and scopes actions to the expected active key", async () => {
  mocks.provider.mockResolvedValueOnce({ provider: "qcode", teamHost: "e-test.qcode.cc" })
  expect((await call("GET")).statusCode).toBe(404)
  expect((await call("GET", {}, "old")).statusCode).toBe(404)
  expect((await call("GET", {}, "unknown")).statusCode).toBe(404)
  mocks.provider.mockResolvedValue({ provider: "qcode", localQCode: true })
  expect((await call("POST", { body: "{}" })).statusCode).toBe(400)
  expect(mocks.keys).not.toHaveBeenCalled()
  mocks.keys.mockResolvedValue({ activeId: "a" })
  expect((await call("GET")).statusCode).toBe(200)
  const change = { action: "select", id: "b", activeId: "a" }
  expect((await call("POST", { body: JSON.stringify(change) })).statusCode).toBe(200)
  expect(mocks.keys).toHaveBeenLastCalledWith("instance", change, "a")
})
