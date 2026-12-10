import { useRef, useState, type ReactNode } from "react"
import { Check, Users } from "lucide-react"
import { useTokenUsage, type UsageData } from "@/hooks/useTokenUsage"
import { useCapability } from "@/hooks/useCapability"
import { agentShortName } from "@/lib/agents/presentation"
import { cn } from "@/lib/utils"
import { authFetch } from "@/lib/auth"
import { quotaSourceFor } from "@/lib/agents/quota"
import { useProviderAccounts } from "@/lib/agents/providerAccounts"
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover"
import { DEFAULT_AGENT_KIND, type AgentKind } from "@/lib/agents"
import { formatTokenCount } from "@/lib/format"
import { formatMinorUnits } from "@/lib/localCommandReports"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Separator } from "@/components/ui/separator"

type UsageLevel = "nominal" | "caution" | "warning" | "danger"

/** Quota bands. Nominal reads neutral — only pressure earns a colour. */
function usageLevel(pct: number): UsageLevel {
  if (pct >= 90) return "danger"
  if (pct >= 80) return "warning"
  if (pct >= 60) return "caution"
  return "nominal"
}

const USAGE_TEXT_COLOR: Record<UsageLevel, string> = {
  nominal: "text-muted-foreground",
  caution: "text-warning",
  warning: "text-warning",
  danger: "text-destructive",
}

function levelColor(pct: number | undefined): string {
  return USAGE_TEXT_COLOR[pct == null ? "nominal" : usageLevel(pct)]
}

type Credits = NonNullable<UsageData["extraUsage"]> & { usedCredits: number }

function isSpendingCredits(extra: UsageData["extraUsage"]): extra is Credits {
  return !!extra?.isEnabled && extra.usedCredits != null
}

/** Share of the monthly credit limit spent; undefined when there is no limit. */
function creditsPct({ usedCredits, monthlyLimit, utilization }: Credits): number | undefined {
  if (monthlyLimit == null) return undefined
  return monthlyLimit > 0 ? utilization ?? usedCredits / monthlyLimit * 100 : 100
}

function headline(usage: UsageData): { text: string; pct?: number } | null {
  const planPct = usage.fiveHour?.utilization ?? usage.sevenDay?.utilization
  if (planPct != null) return { text: `${remaining(planPct).toFixed(0)}%`, pct: planPct }
  const credits = usage.extraUsage
  if (!isSpendingCredits(credits)) return usage.bankedResets ? { text: "Usage" } : null
  const pct = creditsPct(credits)
  return pct == null
    ? { text: formatMinorUnits(credits.usedCredits, credits.currency) }
    : { text: remaining(pct).toFixed(0) + "%", pct }
}

function remaining(used: number): number {
  return Math.max(0, Math.min(100, 100 - used))
}

function UsageRing({ text, used }: { text: string; used: number }) {
  const percent = remaining(used)
  return (
    <span className={cn("relative grid size-[34px] place-items-center tabular-nums", levelColor(used))}>
      <svg aria-hidden="true" focusable="false" className="absolute inset-0 size-full"
        viewBox="0 0 34 34" fill="none" stroke="currentColor" strokeWidth="3" shapeRendering="geometricPrecision">
        <circle cx="17" cy="17" r="14.75" strokeOpacity="0.2" />
        {percent > 0 && (
          <circle cx="17" cy="17" r="14.75" pathLength="100" transform="rotate(-90 17 17)"
            strokeDasharray={percent < 100 ? `${percent} 100` : undefined} />
        )}
      </svg>
      <span>{text}</span>
    </span>
  )
}

function CreditsSection({ credits }: { credits: Credits }) {
  const pct = creditsPct(credits)
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">Usage credits</span>
        <span className="font-semibold">{credits.monthlyLimit == null
          ? formatMinorUnits(credits.usedCredits, credits.currency) + " spent"
          : formatMinorUnits(Math.max(0, credits.monthlyLimit - credits.usedCredits), credits.currency) + " left"}</span>
      </div>
      {credits.monthlyLimit == null || pct == null ? (
        <div className="text-xs text-muted-foreground">No monthly limit</div>
      ) : (
        <>
          <Progress value={remaining(pct)} aria-label="Usage credits remaining" />
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{formatMinorUnits(credits.monthlyLimit, credits.currency)} monthly limit</span>
            <span className={cn("font-semibold", levelColor(pct))}>{remaining(pct).toFixed(1)}% left</span>
          </div>
        </>
      )}
    </div>
  )
}

function UsagePanel({ usage, accountLabel, resets }: { usage: UsageData; accountLabel?: string; resets: ReactNode }) {
  const rows: { label: string; pct: number; resetsAt?: string }[] = []

  if (usage.fiveHour) rows.push({ label: usage.fiveHour.label ?? "5-hour", pct: usage.fiveHour.utilization, resetsAt: usage.fiveHour.resetsAt })
  if (usage.sevenDay) rows.push({ label: usage.sevenDay.label ?? "7-day", pct: usage.sevenDay.utilization, resetsAt: usage.sevenDay.resetsAt })
  if (usage.sevenDayOpus) rows.push({ label: "Opus", pct: usage.sevenDayOpus.utilization, resetsAt: usage.sevenDayOpus.resetsAt })
  if (usage.sevenDaySonnet) rows.push({ label: "Sonnet", pct: usage.sevenDaySonnet.utilization, resetsAt: usage.sevenDaySonnet.resetsAt })

  return (
    <div className="flex min-w-[200px] flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="shrink-0 text-xs font-medium uppercase tracking-wide">{usage.agentKind ? agentShortName(usage.agentKind) : "Agent"} usage</span>
        <span className="flex min-w-0 items-center gap-1.5">
          {usage.workspaceName && (
            <span className="truncate text-xs text-muted-foreground" title={usage.workspaceName}>
              {usage.workspaceName}
            </span>
          )}
          {usage.subscriptionType && (
            <Badge variant="secondary">
              {usage.subscriptionType}
            </Badge>
          )}
        </span>
      </div>
      {accountLabel && <div className="truncate text-xs text-muted-foreground" title={accountLabel}>Account · {accountLabel}</div>}
      {rows.map((r) => {
        const resetMs = r.resetsAt && usage.fetchedAt != null
          ? new Date(r.resetsAt).getTime() - usage.fetchedAt
          : null
        const resetH = resetMs != null ? Math.max(0, Math.round(resetMs / 3_600_000)) : null
        const level = usageLevel(r.pct)
        return (
          <div key={r.label} className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">{r.label}</span>
              <span className={cn("font-semibold", USAGE_TEXT_COLOR[level])}>
                {remaining(r.pct).toFixed(1)}% left
              </span>
            </div>
            <Progress value={remaining(r.pct)} aria-label={r.label + " usage remaining"} />
            {resetH != null && (
              <div className="text-xs text-muted-foreground">Resets in {resetH}h</div>
            )}
          </div>
        )
      })}
      {resets}
      {isSpendingCredits(usage.extraUsage) && (
        <>
          {rows.length > 0 && <Separator />}
          <CreditsSection credits={usage.extraUsage} />
        </>
      )}
      {(usage.lifetimeTokens != null || usage.creditBalance || usage.creditsUnlimited) && (
        <div className="flex flex-col gap-1 pt-1 text-xs text-muted-foreground">
          <Separator />
          {usage.lifetimeTokens != null && <div>Lifetime: {formatTokenCount(usage.lifetimeTokens)} tokens</div>}
          {usage.creditsUnlimited
            ? <div>Credits: Unlimited</div>
            : usage.creditBalance ? <div>Credits: {usage.creditBalance}</div> : null}
        </div>
      )}
    </div>
  )
}

export function TokenUsageIndicator({ agentKind = DEFAULT_AGENT_KIND, instanceId = "default", onAccountChange }: {
  agentKind?: AgentKind
  instanceId?: string
  onAccountChange?: (instanceId: string) => void
}) {
  const { usage, loading, available, refresh } = useTokenUsage(agentKind, instanceId)
  const canViewUsage = useCapability("viewUsage")
  const source = quotaSourceFor(agentKind)
  const canSwitch = canViewUsage && source.accountPicker && onAccountChange
  const accounts = useProviderAccounts(instanceId !== "default" || Boolean(canSwitch))?.listing?.instances
  const named = accounts?.filter((account) => account.agent === agentKind && !account.retired) ?? []
  const showAccounts = canSwitch && (named.length > 0 || instanceId !== "default")
  const accountLabel = instanceId === "default" ? "CLI login" : accounts?.find((account) => account.id === instanceId)?.label ?? "Account"
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [resetting, setResetting] = useState(false)
  const [notice, setNotice] = useState<{ scope: string; text: string } | null>(null)
  const [lastReset, setLastReset] = useState<{ scope: string; at: number } | null>(null)
  const pendingResets = useRef(new Map<string, string>())
  const inFlight = useRef(false)

  const primary = available && usage ? headline(usage) : null
  if (!primary && !showAccounts) return null

  const endpoint = source.resetEndpoint
  const balance = usage?.agentKind === agentKind ? usage.bankedResets : undefined
  const scope = JSON.stringify([agentKind, instanceId, balance?.accountId, balance?.creditId])
  const awaitingBalance = lastReset?.scope === scope && (usage?.fetchedAt ?? 0) <= lastReset.at
  const canUseReset = !loading && !resetting && !awaitingBalance && (balance?.available ?? 0) > 0

  async function redeemReset() {
    if (!endpoint || !balance || !canUseReset || confirming !== scope || inFlight.current) return
    const id = pendingResets.current.get(scope) ?? crypto.randomUUID()
    pendingResets.current.set(scope, id)
    inFlight.current = true
    setResetting(true)
    setNotice(null)
    try {
      const response = await authFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(instanceId !== "default" && { instanceId }), idempotencyKey: id, accountId: balance.accountId, creditId: balance.creditId }),
      })
      const { outcome } = await response.json() as { outcome?: string }
      const accountChanged = response.status === 409
      if (!accountChanged && (!response.ok || !["reset", "alreadyRedeemed", "nothingToReset", "noCredit"].includes(outcome ?? ""))) {
        throw new Error("Reset confirmation unavailable")
      }

      pendingResets.current.delete(scope)
      setLastReset({ scope, at: Date.now() })
      setConfirming(null)
      const message = accountChanged ? "Account changed."
        : outcome === "nothingToReset" ? "Nothing to reset."
          : outcome === "noCredit" ? "No banked resets left." : null
      if (message) setNotice({ scope, text: message })
      void refresh()
    } catch {
      setNotice({ scope, text: "Couldn’t confirm the reset. Try again." })
    } finally {
      inFlight.current = false
      setResetting(false)
    }
  }

  const resetControls = endpoint && balance && (
    <>
      <Separator />
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="text-muted-foreground">Banked resets</span>
        <span className="font-semibold tabular-nums">{balance.available}</span>
      </div>
      {balance.available > 0 && (
        confirming === scope ? (
          <div className="flex justify-end gap-1">
            <Button type="button" size="xs" variant="ghost" autoFocus disabled={resetting} onClick={() => setConfirming(null)}>Cancel</Button>
            <Button type="button" size="xs" disabled={!canUseReset} onClick={() => void redeemReset()}>
              {resetting ? "Resetting…" : "Use one reset"}
            </Button>
          </div>
        ) : <Button type="button" size="xs" variant="outline" className="self-end" disabled={!canUseReset}
            onClick={() => { setNotice(null); setConfirming(scope) }}>Use reset</Button>
      )}
      {notice?.scope === scope && <div role="alert" className="text-xs text-muted-foreground">{notice.text}</div>}
    </>
  )

  return (
    <Popover modal={false} open={open} onOpenChange={next => {
      setOpen(next)
      if (next) void refresh()
      else setConfirming(null)
    }}>
      <PopoverTrigger render={<Button type="button" variant="ghost" size="xs"
        aria-label={`Usage${instanceId === "default" ? "" : ` for ${accountLabel}`}${primary?.pct == null ? "" : `, ${primary.text} remaining`}`}
        title={`Usage for ${accountLabel}`}
        className="size-10 rounded-md px-0 font-mono text-[10px]" />}>
        {primary ? primary.pct == null ? primary.text : <UsageRing text={primary.text} used={primary.pct} /> : <Users data-icon="icon" />}
      </PopoverTrigger>
      <PopoverContent side="left" align="end" className="flex min-w-[200px] max-w-72 flex-col gap-2 overflow-auto p-3">
        {showAccounts && (
          <div role="group" aria-label="Switch account" className="flex flex-col gap-0.5">
            {[{ id: "default", label: "CLI login" }, ...named].map(({ id, label }) => (
              <Button key={id} type="button" size="xs" variant="ghost" className="justify-between px-1.5"
                aria-pressed={id === instanceId} disabled={resetting}
                onClick={() => {
                  setOpen(false)
                  setConfirming(null)
                  if (id !== instanceId) onAccountChange?.(id)
                }}>
                <span className="truncate">{label}</span>
                {id === instanceId && <Check data-icon="inline-end" />}
              </Button>
            ))}
          </div>
        )}
        {showAccounts && <Separator />}
        {primary && usage
          ? <UsagePanel usage={usage} accountLabel={showAccounts ? undefined : accountLabel} resets={resetControls} />
          : <p role="status" className="text-xs text-muted-foreground">{loading ? "Checking usage…" : "Usage unavailable"}</p>}
      </PopoverContent>
    </Popover>
  )
}
