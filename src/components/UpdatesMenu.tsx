import { useEffect, useState, type ReactNode } from "react"
import { ArrowUpCircle, Download, ExternalLink, Loader2, RotateCw } from "lucide-react"
import { toast } from "sonner"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useCogpitUpdate } from "@/hooks/useCogpitUpdate"
import { useProviderUpdates } from "@/hooks/useProviderUpdates"
import { useCan } from "@/hooks/useCapability"
import type { ProviderUpdateInfo } from "@/lib/providerUpdates"
import { cn } from "@/lib/utils"
import { allDescriptors, descriptorFor } from "@/lib/agents"
import { refreshAgentAvailability } from "@/lib/agents/availability"
import { ProviderReleaseNotes } from "./ProviderReleaseNotes"

const documented = allDescriptors().filter(agent => agent.cli.releaseNotes)

function versionChange(info: ProviderUpdateInfo): string {
  const from = info.currentVersion ? `v${info.currentVersion}` : "an older build"
  return `${from} → v${info.latestVersion}`
}

function UpdateRow({ title, detail, tone, children }: {
  title: string
  detail?: string
  tone?: "destructive"
  children?: ReactNode
}) {
  return (
    <li className="flex flex-col gap-2 px-3 py-2.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className={cn("text-sm font-medium", tone === "destructive" && "text-destructive")}>{title}</span>
        {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
      </div>
      {children && <div className="flex items-center gap-1.5">{children}</div>}
    </li>
  )
}

interface UpdatesMenuProps {
  /** Which way the list opens from its button. */
  side?: "left" | "bottom"
  className?: string
}

/**
 * Desktop and CLI updates share one entry point. Release notes remain
 * available after a version has been installed or dismissed.
 *
 * The CLIs belong to the host, so only someone who may change its config is
 * offered their updates.
 */
export function UpdatesMenu({ side = "left", className }: UpdatesMenuProps) {
  const can = useCan()
  const { update: cogpit, restarting, install } = useCogpitUpdate()
  const { providers: inventory, pending, updating, outcome, update, dismiss, clearOutcome } = useProviderUpdates()
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  const [checkMessage, setCheckMessage] = useState("")
  const owner = can("configWrite")
  const providers = owner ? pending : []
  const failure = outcome && outcome.status !== "succeeded" ? outcome : null

  async function check() {
    setChecking(true)
    setCheckMessage("")
    const ok = await refreshAgentAvailability(true)
    setCheckMessage(ok ? "Version check finished." : "Couldn’t reach this machine. Try again.")
    setChecking(false)
  }

  useEffect(() => {
    if (outcome?.status !== "succeeded") return
    toast.success(outcome.message, { description: "New sessions will use the updated CLI." })
    clearOutcome()
  }, [outcome, clearOutcome])

  const cogpitWaiting = cogpit.status === "ready" || cogpit.status === "failed"
  const count = providers.length + (cogpitWaiting ? 1 : 0) + (failure ? 1 : 0)
  if (!owner && count === 0) return null

  const urgent = cogpit.status === "failed" || failure !== null
  const label = count === 0 ? "Updates" : count === 1 ? "1 update" : `${count} updates`

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger delay={350} disabled={side !== "left" || open} render={
          <PopoverTrigger
            render={(
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={label}
                title={side === "left" ? undefined : label}
                className={cn("relative rounded-md data-popup-open:bg-accent", side === "left" && "workspace-rail-tile", className)}
              />
            )}
          >
            {updating ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <ArrowUpCircle data-icon="inline-start" />}
            {count > 0 && <span
              aria-hidden
              className={cn("absolute right-1 top-1 size-1.5 rounded-full", urgent ? "bg-destructive" : "bg-info")}
            />}
          </PopoverTrigger>
        } />
        <TooltipContent side="left" sideOffset={14}>{label}</TooltipContent>
      </Tooltip>
      <PopoverContent side={side} sideOffset={side === "left" ? 14 : undefined} align="end" aria-label="Updates" className="max-h-[min(42rem,var(--available-height))] w-[28rem] max-w-[calc(100vw-1rem)] overflow-y-auto p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <span className="text-sm font-semibold">Updates</span>
          {owner && <Button variant="ghost" size="xs" disabled={checking || updating !== null} onClick={() => void check()}>
            <RotateCw className={cn("size-3.5", checking && "animate-spin")} />{checking ? "Checking…" : "Check now"}
          </Button>}
        </div>
        {checkMessage && <p role="status" className="px-3 pt-2 text-xs text-muted-foreground">{checkMessage}</p>}
        <ul className="flex flex-col divide-y">
          {cogpit.status === "ready" && (
            <UpdateRow
              title={`Cogpit v${cogpit.version} is ready`}
              detail={cogpit.asksForPassword
                ? "Restart and enter your password to install it."
                : "Restart to finish updating, or it installs the next time you quit."}
            >
              <Button variant="outline" size="xs" disabled={restarting} onClick={install}>
                <RotateCw data-icon="inline-start" />
                Restart now
              </Button>
            </UpdateRow>
          )}

          {cogpit.status === "failed" && (
            <UpdateRow
              tone="destructive"
              title={`Cogpit v${cogpit.version} could not be installed`}
              detail={cogpit.message}
            >
              <Button
                variant="outline"
                size="xs"
                render={<a href={cogpit.url} target="_blank" rel="noopener noreferrer" />}
                nativeButton={false}
              >
                <Download data-icon="inline-start" />
                Download
              </Button>
            </UpdateRow>
          )}

          {failure && (
            <UpdateRow tone={failure.status === "failed" ? "destructive" : undefined} title={failure.status === "failed" ? "Update did not complete" : "Version unchanged"} detail={failure.message}>
              {failure.output && <details className="min-w-0 text-xs"><summary className="cursor-pointer">Details</summary><pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all">{failure.output}</pre></details>}
              <Button variant="ghost" size="xs" onClick={clearOutcome}>Dismiss</Button>
            </UpdateRow>
          )}

          {owner && documented.map(agent => {
            const info = inventory?.find(entry => entry.provider === agent.kind) ?? providers.find(entry => entry.provider === agent.kind)
            const behind = info?.status === "behind"
            const detail = !info ? "Version information unavailable." : !info.installed ? "Not installed on this machine."
              : behind ? `Installed ${info.currentVersion} · Latest ${info.latestVersion}`
              : info.status === "current" ? `Installed ${info.currentVersion} · Up to date`
              : `Installed ${info.currentVersion ?? "version unknown"} · Latest version unavailable`
            return <li key={agent.kind} className="flex flex-col gap-2 px-3 py-3">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1"><p className="text-sm font-medium">{agent.displayName} CLI</p><p className="text-xs text-muted-foreground">{detail}</p></div>
                {behind && info.updateCommand && <Button size="xs" variant="outline" aria-label={`Update ${agent.displayName}`} disabled={updating !== null}
                  onClick={() => void update(agent.kind, info.latestVersion ?? undefined)}>{updating === agent.kind ? "Updating…" : `Update to ${info.latestVersion}`}</Button>}
              </div>
              {behind && !info.updateCommand && <p className="text-xs text-muted-foreground">Cogpit couldn’t identify the installer for this copy.</p>}
              <ProviderReleaseNotes provider={agent.kind} installed={info?.currentVersion} latest={info?.latestVersion} />
              {behind && providers.some(entry => entry.provider === agent.kind) && <button type="button" disabled={updating !== null} onClick={() => dismiss(info)}
                className="self-start rounded-sm text-xs text-muted-foreground hover:underline">Skip this version</button>}
            </li>
          })}
          {providers.filter(info => !descriptorFor(info.provider).cli.releaseNotes).map((info) => (
            <UpdateRow
              key={info.provider}
              title={`${info.displayName} ${versionChange(info)}`}
              detail={info.updateCommand
                ? `Cogpit can run \`${info.updateCommand}\` for you.`
                : "Update it with whatever installed it. Cogpit could not tell."}
            >
              {info.updateCommand && (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={updating !== null}
                  onClick={() => void update(info.provider)}
                  aria-label={`Update ${info.displayName}`}
                >
                  <ArrowUpCircle data-icon="inline-start" />
                  {updating === info.provider ? "Updating…" : "Update"}
                </Button>
              )}
              <Button
                variant="ghost"
                size="xs"
                disabled={updating !== null}
                onClick={() => dismiss(info)}
                aria-label={`Skip this ${info.displayName} version`}
                className="text-muted-foreground"
              >
                Skip this version
              </Button>
            </UpdateRow>
          ))}
        </ul>
        <a href="https://github.com/gentritbiba/cogpit/releases" target="_blank" rel="noopener noreferrer"
          className="flex items-center gap-1.5 border-t px-3 py-2 text-xs text-muted-foreground hover:text-foreground">Cogpit release notes <ExternalLink className="size-3" /></a>
      </PopoverContent>
    </Popover>
  )
}
