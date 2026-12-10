// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"
import { runtimeFor } from "../../agents/runtimes"
import { mayActHostWide } from "../../edition"
import { registerCodexUsageResetRoutes } from "../../routes/codex-usage-reset"
import { collectRoutes, createMockReqRes, getRouteHandler } from "../http-fixtures"

vi.mock("../../edition", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../edition")>(),
  mayActHostWide: vi.fn(),
}))

vi.mock("../../agents/runtimes", async original => ({ ...await original<typeof import("../../agents/runtimes")>(), runtimeFor: vi.fn() }))

const call = vi.fn()
const handler = getRouteHandler(collectRoutes(use => registerCodexUsageResetRoutes(use, { call })), "/api/codex/usage/reset")
const request = { accountId: "test-account", creditId: "credit-1", idempotencyKey: "test-reset-attempt" }

async function reset(body: unknown = request, method = "POST") {
  const { req, res, next, sendBody } = createMockReqRes(method, "/", { body: JSON.stringify(body) })
  const finished = handler(req, res, next)
  sendBody()
  await finished
  return { status: res._getStatus(), body: JSON.parse(res._getData()) }
}

describe("usage resets", () => {
  beforeEach(() => {
    call.mockReset().mockResolvedValueOnce({ accountId: "test-account" }).mockResolvedValueOnce({ outcome: "reset" })
    vi.mocked(mayActHostWide).mockReturnValue(true)
  })

  it("uses the selected credit and preserves its redemption key", async () => {
    expect(await reset()).toEqual({ status: 200, body: { outcome: "reset" } })
    expect(call.mock.calls).toEqual([
      ["account/rateLimits/read"],
      ["account/rateLimitResetCredit/consume", { creditId: "credit-1", idempotencyKey: "test-reset-attempt" }],
    ])
  })

  it("redeems only in the selected runtime, including conflicts and unavailable instances", async () => {
    const named = vi.fn().mockResolvedValueOnce({ outcome: "reset" }).mockResolvedValueOnce(null)
    vi.mocked(runtimeFor).mockReturnValue({ consumeUsageReset: named } as unknown as ReturnType<typeof runtimeFor>)
    expect(await reset({ ...request, instanceId: "work" })).toMatchObject({ status: 200 })
    expect(runtimeFor).toHaveBeenCalledWith("codex", "work")
    expect(named).toHaveBeenCalledWith(request)
    expect(await reset({ ...request, instanceId: "work" })).toMatchObject({ status: 409 })
    vi.mocked(runtimeFor).mockReturnValue({} as ReturnType<typeof runtimeFor>)
    expect(await reset({ ...request, instanceId: "unavailable" })).toMatchObject({ status: 501 })
    expect(call).not.toHaveBeenCalled()
  })

  it("refuses a stale account snapshot before redeeming", async () => {
    expect(await reset({ ...request, accountId: "previous-account" })).toMatchObject({ status: 409 })
    expect(call.mock.calls).toEqual([["account/rateLimits/read"]])
  })

  it("requires a host administrator, a POST, and a valid key", async () => {
    vi.mocked(mayActHostWide).mockReturnValueOnce(false)
    expect(await reset()).toMatchObject({ status: 403 })
    expect(await reset(request, "GET")).toMatchObject({ status: 405 })
    expect(await reset({ ...request, idempotencyKey: "" })).toMatchObject({ status: 400 })
    expect(call).not.toHaveBeenCalled()
  })
})
