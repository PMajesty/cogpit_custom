// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"
import { mayActHostWide } from "../../edition"
import { registerCodexUsageResetRoutes } from "../../routes/codex-usage-reset"
import { collectRoutes, createMockReqRes, getRouteHandler } from "../http-fixtures"

vi.mock("../../edition", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../edition")>(),
  mayActHostWide: vi.fn(),
}))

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
