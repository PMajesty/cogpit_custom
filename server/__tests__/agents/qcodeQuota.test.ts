// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest"
import { readQCodeQuota } from "../../agents/qcodeQuota"
import { protectQCodeData } from "../../agents/qcodeWindows"

const token = "qot_syntheticReadonlyToken"
afterEach(() => vi.unstubAllGlobals())

it("normalizes the Open API response and coalesces checks for the same read-only token", async () => {
  const request = vi.fn(async () => Response.json({ ok: true, data: { keys: [
    { name: "Monthly", is_active: true, expires_at: "2027-01-01T10:00:00.000Z",
      current_daily_cost: 5.3, daily_cost_limit: 0, monthly_cost_used: 150.25, monthly_cost_limit: 4000,
      opus_weekly_cost: 2, opus_weekly_limit: 50, internal: token },
    { name: "Daily", current_daily_cost: 0, daily_cost_limit: 20 },
    { name: "Prepaid", payg_remaining_usd: 0, payg_expired: true },
    { name: "Error", has_error: true, current_daily_cost: -1 },
    { name: "Disabled", is_active: false },
  ] } }))
  vi.stubGlobal("fetch", request)
  const [a, b] = await Promise.all([readQCodeQuota(token), readQCodeQuota(token)])
  expect(a).toEqual(b)
  expect(request).toHaveBeenCalledExactlyOnceWith("https://qcode.cc/api/v1/openapi/keys",
    expect.objectContaining({ redirect: "error", headers: expect.objectContaining({ Authorization: "Bearer " + token }) }))
  expect(a.plans).toHaveLength(4)
  expect(a.plans[0]).toMatchObject({ name: "Monthly", today: 5.3, dailyLimit: 0, month: 150.25, monthlyLimit: 4000, opusWeek: 2, opusLimit: 50 })
  expect(a.plans[1]).toMatchObject({ today: 0, dailyLimit: 20 })
  expect(a.plans[2]).toMatchObject({ balance: 0, expired: true })
  expect(a.plans[3]).toMatchObject({ unavailable: true, today: undefined })
  expect(JSON.stringify(a)).not.toContain(token)
})

it("never submits a model key to the quota API or echoes an upstream error", async () => {
  const request = vi.fn().mockResolvedValueOnce(new Response(token, { status: 401 }))
    .mockResolvedValueOnce(new Response(token, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ ok: true, data: { keys: [null] } }))
  vi.stubGlobal("fetch", request)
  expect(() => readQCodeQuota("cr_modelKeyFixture")).toThrow("read-only")
  expect(request).not.toHaveBeenCalled()
  await expect(readQCodeQuota(token + "A")).rejects.toThrow("rejected the read-only token")
  await expect(readQCodeQuota(token + "B")).rejects.toMatchObject({ status: 429 })
  await expect(readQCodeQuota(token + "C")).rejects.toThrow("invalid quota response")
})

it("allows retry after a transient outage and does not cache one token's quota for a different key", async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ ok: true, data: { keys: [{ current_daily_cost: 1 }] } }))
    .mockResolvedValueOnce(Response.json({ ok: true, data: { keys: [{ current_daily_cost: 2 }] } }))
  vi.stubGlobal("fetch", request)
  await expect(readQCodeQuota(token + "D")).rejects.toMatchObject({ status: 502 })
  expect((await readQCodeQuota(token + "D")).plans[0].today).toBe(1)
  expect((await readQCodeQuota(token + "E")).plans[0].today).toBe(2)
  expect(request).toHaveBeenCalledTimes(3)
})

it.runIf(process.platform === "win32")("protects the saved list with current-user DPAPI", async () => {
  const value = JSON.stringify({ label: "Основной", token })
  const encrypted = await protectQCodeData("Protect", value)
  expect(encrypted).not.toContain(token)
  expect(await protectQCodeData("Unprotect", encrypted)).toBe(value)
}, 20_000)
