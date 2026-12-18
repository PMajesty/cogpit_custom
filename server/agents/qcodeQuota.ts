import { Agent, get } from "node:https"
import type { QCodePlan, QCodeStatus } from "../../shared/contracts/qcode"
import { sha256Hex } from "../lib/sha256"
import { OrchestrationError } from "../orchestration/store"

export const modelKey = /^cr_[A-Za-z0-9_-]{8,256}$/
const usageToken = /^qot_[A-Za-z0-9_-]{16,256}$/

// Use the gateway's proxy and the free model list. Never follow a redirect with credentials.
export async function verifyQCodeKey(key: string, proxy?: string): Promise<void> {
  const agent = new Agent({ proxyEnv: proxy ? { HTTPS_PROXY: proxy } : {} })
  try {
    await new Promise<void>((resolve, reject) => {
      const request = get("https://api.qcode.cc/openai/v1/models", {
        agent, signal: AbortSignal.timeout(12_000), headers: { Authorization: `Bearer ${key}` },
      }, response => {
        response.resume()
        if (response.statusCode === 200 && response.headers["content-type"]?.includes("application/json")) return resolve()
        const denied = response.statusCode === 401 || response.statusCode === 403
        reject(new OrchestrationError(denied ? 400 : 502, denied
          ? "QCode rejected this API key. Check the key and its permissions."
          : `QCode could not check this key (HTTP ${response.statusCode}).`))
      })
      request.on("error", reject)
    })
  } catch (error) {
    if (error instanceof OrchestrationError) throw error
    throw new OrchestrationError(502, "Cannot reach QCode to check the API key. Check the gateway connection.")
  } finally { agent.destroy() }
}

function amount(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}

function plan(raw: Record<string, unknown>): QCodePlan {
  const name = typeof raw.name === "string" && !/(?:cr|qot)_[\w-]+/.test(raw.name)
    ? raw.name.trim().slice(0, 100) : ""
  const expiresAt = typeof raw.expires_at === "string" && Number.isFinite(Date.parse(raw.expires_at))
    ? new Date(raw.expires_at).toISOString() : undefined
  return {
    id: sha256Hex(JSON.stringify([name, expiresAt])).slice(0, 24),
    name: name || "QCode",
    expiresAt,
    today: amount(raw.current_daily_cost), dailyLimit: amount(raw.daily_cost_limit),
    month: amount(raw.monthly_cost_used), monthlyLimit: amount(raw.monthly_cost_limit),
    opusWeek: amount(raw.opus_weekly_cost), opusLimit: amount(raw.opus_weekly_limit),
    balance: amount(raw.payg_remaining_usd), expired: raw.payg_expired === true,
    unavailable: raw.has_error === true,
  }
}

async function requestQuota(token: string) {
  const response = await fetch("https://qcode.cc/api/v1/openapi/keys", {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    redirect: "error", signal: AbortSignal.timeout(12_000),
  }).catch(() => { throw new OrchestrationError(502, "Cannot reach qcode.cc to read quota.") })
  if (!response.ok) {
    await response.body?.cancel()
    if ([401, 403].includes(response.status)) throw new OrchestrationError(400, "QCode rejected the read-only token. Replace it in quota settings.")
    if (response.status === 429) throw new OrchestrationError(429, "QCode quota checks are rate limited. Try again later.")
    throw new OrchestrationError(502, `QCode quota is unavailable (HTTP ${response.status}).`)
  }
  const body = await response.json().catch(() => null) as { ok?: unknown; data?: { keys?: unknown } } | null
  const rows = body?.data?.keys
  if (body?.ok !== true || !Array.isArray(rows) || rows.some(row => !row || typeof row !== "object")) {
    throw new OrchestrationError(502, "QCode returned an invalid quota response.")
  }
  return { plans: rows.filter(row => row.is_active !== false).map(plan), fetchedAt: Date.now() }
}

// The Open API has account-wide rate limits. Coalesce panel, settings and dock reads.
let recent: { id: string; until: number; request: Promise<NonNullable<QCodeStatus["quota"]>> } | undefined
export function readQCodeQuota(token: string) {
  if (!usageToken.test(token)) throw new OrchestrationError(400, "Enter a read-only QCode Open API token starting with qot_.")
  const id = sha256Hex(token)
  if (recent?.id !== id || recent.until <= Date.now()) {
    const request = requestQuota(token).catch(error => {
      if (recent?.id === id && error instanceof OrchestrationError && error.status === 502) recent = undefined
      throw error
    })
    recent = { id, until: Date.now() + 60_000, request }
  }
  return recent.request
}
