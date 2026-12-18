import { useState, type ReactNode } from "react"
import { Check, Gauge, KeyRound, Plus, RefreshCw, Trash2 } from "lucide-react"
import type { QCodePlan, QCodeStatus } from "../../shared/contracts/qcode"
import { useQCode } from "@/lib/agents/useQCode"
import { formatMinorUnits } from "@/lib/localCommandReports"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Progress } from "@/components/ui/progress"

function usd(amount: number) {
  return formatMinorUnits(Math.round(amount * 100), "USD")
}

function limits(plan: QCodePlan) {
  const rows = [
    { label: "Daily", used: plan.today, limit: plan.dailyLimit },
    { label: "Monthly", used: plan.month, limit: plan.monthlyLimit },
    { label: "Opus weekly", used: plan.opusWeek, limit: plan.opusLimit },
  ]
  return rows.flatMap(({ label, used, limit }) => used === undefined || !limit ? [] : [{
    label, used, limit, left: Math.max(0, limit - used), pct: Math.min(100, used / limit * 100),
  }])
}

function currentPlan(status?: QCodeStatus) {
  const plans = status?.quota?.plans ?? []
  if (!status?.planId && plans.length === 1) return plans[0]
  const selected = plans.filter(plan => plan.id === status?.planId)
  return selected.length === 1 ? selected[0] : undefined
}

function Quota({ plan }: { plan: QCodePlan }) {
  const rows = limits(plan)
  return (
    <div className="space-y-2 rounded-lg bg-muted/50 p-2.5 tabular-nums">
      <div className="break-words font-medium">{plan.name}</div>
      {plan.unavailable ? <p role="status">Usage unavailable for this plan.</p> : <>
        {rows.map(row => <div key={row.label} className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span>{row.label}</span>
            <strong>{usd(row.left)} left</strong>
          </div>
          <Progress aria-label={`${row.label} quota remaining`} value={100 - row.pct} />
          <div className="flex justify-between gap-2 text-muted-foreground">
            <span>{usd(row.used)} of {usd(row.limit)} used</span>
            <span>{(100 - row.pct).toFixed(1)}% left</span>
          </div>
        </div>)}
        {plan.balance !== undefined && <div className="flex justify-between"><span>Balance</span>
          <strong>{plan.expired ? "Expired" : usd(plan.balance)}</strong></div>}
        {plan.today !== undefined && !plan.dailyLimit && <div className="flex justify-between">
          <span>Spent today (UTC+8)</span><span>{usd(plan.today)}</span>
        </div>}
        {!rows.length && plan.balance === undefined && plan.today === undefined && <p>No quota reported.</p>}
      </>}
      {plan.expiresAt && <p className="text-muted-foreground">Expires {new Date(plan.expiresAt).toLocaleString()}</p>}
    </div>
  )
}

type Controls = ReturnType<typeof useQCode>

function Settings({ status, save, saving, clearError }: Pick<Controls, "save" | "saving" | "clearError"> & { status: QCodeStatus }) {
  const [form, setForm] = useState<"key" | "token" | "">("")
  const [forget, setForget] = useState("")
  const adding = form === "key"
  const plans = status.quota?.plans
  const selected = currentPlan(status)
  const choosePlan = plans && (plans.length > 1 || (plans.length === 1 && !selected))
  return (
    <fieldset disabled={saving} className="min-w-0 space-y-3">
      <div className="space-y-1">
        {status.keys.map(entry => {
          const active = entry.id === status.activeId
          return <div key={entry.id} className="flex items-center gap-1">
            <Button type="button" size="sm" variant={active ? "secondary" : "ghost"}
              aria-pressed={active} disabled={active} title={active ? "Active key" : "Use this key"}
              className="min-w-0 flex-1 justify-start disabled:opacity-100"
              onClick={() => void save({ action: "select", id: entry.id })}>
              {active ? <Check /> : <KeyRound />}<span className="truncate">{entry.label}</span>
            </Button>
            {!active && (forget === entry.id
              ? <><Button type="button" variant="outline" size="xs" onClick={() => void save({ action: "forget", id: entry.id })}>Forget</Button>
                <Button type="button" variant="ghost" size="xs" onClick={() => setForget("")}>Cancel</Button></>
              : <Button type="button" variant="ghost" size="xs" aria-label={`Forget ${entry.label}`} onClick={() => setForget(entry.id)}><Trash2 /></Button>)}
          </div>
        })}
        <p className="px-1 text-muted-foreground">Applies to new requests in all local QCode chats. Your chats stay open.</p>
      </div>
      {!form && <div className="flex flex-wrap gap-1">
        <Button type="button" size="xs" variant="outline" onClick={() => setForm("key")}><Plus />Add key</Button>
        <Button type="button" size="xs" variant="ghost" onClick={() => setForm("token")}>{status.linked ? "Change quota token" : "Connect quota"}</Button>
      </div>}
      {form && <form className="space-y-2" onKeyDown={event => event.stopPropagation()} onPaste={event => event.stopPropagation()} onSubmit={async event => {
        event.preventDefault()
        event.stopPropagation()
        const data = new FormData(event.currentTarget)
        const secret = String(data.get("secret") ?? "").trim()
        if (await save(adding ? { action: "add", key: secret, label: String(data.get("label") ?? "") } : { action: "token", token: secret })) setForm("")
      }}>
        {adding && <Input name="label" aria-label="Key name" placeholder="Key name (optional)" maxLength={48} autoComplete="off" />}
        <label className="block space-y-1">
          <span>{adding ? "QCode API key" : "Read-only quota token"}</span>
          <Input name="secret" type="password" autoComplete="off" spellCheck={false} required maxLength={260}
            placeholder={adding ? "cr_…" : "qot_…"} />
        </label>
        <p className="text-muted-foreground">{adding
          ? "Cogpit checks the key using the model list. The local gateway stores the active key in its config."
          : <>Create a read-only token under Open API in the <a className="text-info underline" target="_blank" rel="noreferrer" href="https://qcode.cc/ru/dashboard">QCode dashboard</a>. It applies to the selected key.</>}</p>
        <div className="flex flex-wrap gap-1">
          <Button type="submit" size="xs">{adding ? "Check and use" : "Save token"}</Button>
          <Button type="button" size="xs" variant="ghost" onClick={() => { setForm(""); clearError() }}>Cancel</Button>
          {!adding && status.linked && <Button type="button" size="xs" variant="ghost" onClick={async () => {
            if (await save({ action: "unlink" })) setForm("")
          }}>Unlink quota</Button>}
        </div>
      </form>}
      {saving && <p role="status">Checking QCode settings…</p>}
      {status.quotaError && <p role="alert" className="text-destructive">{status.quotaError}</p>}
      {plans && plans.length === 0 && <p role="status">No active QCode plans.</p>}
      {choosePlan && <div className="space-y-1">
        <p>Choose the plan for this key. QCode reports all plans on the account.</p>
        {plans.map((plan, index) => <Button key={index} type="button" size="xs" variant="outline" className="w-full justify-start"
          aria-pressed={plan === selected} disabled={plan === selected || plans.some(other => other !== plan && other.id === plan.id)}
          onClick={() => void save({ action: "plan", id: plan.id })}>
          {plan === selected && <Check />}<span className="truncate">{plan.name}{plan.expiresAt && ` · ${new Date(plan.expiresAt).toLocaleDateString()}`}</span>
        </Button>)}
      </div>}
      {selected && <Quota plan={selected} />}
      {!selected && choosePlan && plans.map((plan, index) => <Quota key={index} plan={plan} />)}
      {status.quota && <p className="text-muted-foreground">Updated {new Date(status.quota.fetchedAt).toLocaleTimeString()} · Checks every 5 min</p>}
    </fieldset>
  )
}

export function QCodeMenu({ instanceId, compact, meter }: {
  instanceId: string
  compact?: boolean
  meter?: (used: number) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const { status, error, saving, loading, save, refresh, clearError } = useQCode(instanceId, open || !!meter)
  const plan = currentPlan(status)
  const row = plan && !plan.unavailable ? limits(plan)[0] : undefined
  const balance = !plan?.unavailable && !plan?.expired ? plan?.balance : undefined
  const title = "QCode keys and quota"
  const detail = row ? `, ${(100 - row.pct).toFixed(0)}% remaining` : balance !== undefined ? `, ${usd(balance)} remaining` : ""
  const amount = balance !== undefined && new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1,
  }).format(balance)
  return <Popover open={open} onOpenChange={next => {
    setOpen(next)
    if (!next) clearError()
    if (next && meter) void refresh()
  }}>
    <PopoverTrigger render={<Button type="button" size="xs" variant={meter || compact ? "ghost" : "outline"}
      className={meter ? "size-10 rounded-md px-0 font-mono text-[10px]" : undefined}
      aria-label={title + detail} title={title + detail} />}>
      {meter ? row ? meter(row.pct) : amount || <Gauge /> : <><KeyRound />{!compact && "Keys and quota"}</>}
    </PopoverTrigger>
    <PopoverContent side={meter ? "left" : "top"} align={meter ? "end" : "start"} aria-label={title}
      className="w-80 max-w-[calc(100vw-1.5rem)] space-y-2 overflow-auto p-3 text-xs">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{title}</h3>
        <Button type="button" size="xs" variant="ghost" disabled={saving || loading} aria-label="Refresh QCode quota" onClick={() => void refresh()}>
          <RefreshCw className={loading ? "animate-spin" : undefined} />
        </Button>
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {!status && loading && <p role="status">Loading QCode settings…</p>}
      {status && <Settings key={status.activeId} status={status} saving={saving} save={save} clearError={clearError} />}
    </PopoverContent>
  </Popover>
}
