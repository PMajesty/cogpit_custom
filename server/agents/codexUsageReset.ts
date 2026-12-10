import type { ConsumeAccountRateLimitResetCreditParams, ConsumeAccountRateLimitResetCreditResponse } from "./generated/codex-protocol"

export type UsageResetRequest = ConsumeAccountRateLimitResetCreditParams & { accountId: string | null }

export type UsageResetResult = ConsumeAccountRateLimitResetCreditResponse | null

export async function consumeUsageReset(client: { call<T>(method: string, params?: unknown): Promise<T> }, { accountId, ...params }: UsageResetRequest) {
  const snapshot = await client.call<{ accountId?: string | null }>("account/rateLimits/read")
  if ((snapshot.accountId ?? null) !== accountId) return null
  return client.call<ConsumeAccountRateLimitResetCreditResponse>("account/rateLimitResetCredit/consume", params)
}
