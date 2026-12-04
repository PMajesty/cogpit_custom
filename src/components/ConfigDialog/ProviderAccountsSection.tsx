import { useState, type FormEvent } from "react"
import { Users } from "lucide-react"
import { allDescriptors, descriptorFor, type AgentKind } from "@/lib/agents"
import { updateProviderAccounts, useProviderAccounts } from "@/lib/agents/providerAccounts"
import { startAgentSignIn, useCanRunSignIn } from "@/lib/agents/signIn"
import { useCopyWithFeedback } from "@/hooks/useCopyWithFeedback"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SectionTrigger } from "./SectionTrigger"

const signInAgents = allDescriptors().filter(({ cli }) => cli.signIn)

function CopyLogin({ command }: { command: string }) {
  const [copied, copy] = useCopyWithFeedback()
  return <Button type="button" size="xs" variant="outline" onClick={() => copy(command)}>
    {copied ? "Copied" : "Copy sign-in command"}
  </Button>
}

export function ProviderAccountsSection({ active, defaultAgent, onSignInStarted }: {
  active: boolean
  defaultAgent?: AgentKind
  onSignInStarted?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [agent, setAgent] = useState(signInAgents.find(({ kind }) => kind === defaultAgent)?.kind ?? signInAgents[0].kind)
  const [label, setLabel] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [signInCheck, recheck] = useState(0)
  const report = useProviderAccounts(active && open, signInCheck)
  const canRun = useCanRunSignIn()
  const listing = report?.listing

  async function update(action: Parameters<typeof updateProviderAccounts>[0]) {
    setBusy(true)
    setError(undefined)
    try {
      await updateProviderAccounts(action)
      if (action.action === "create") setLabel("")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update agent accounts")
    } finally {
      setBusy(false)
    }
  }

  function add(event: FormEvent) {
    event.preventDefault()
    if (listing?.administer && !busy && label.trim()) void update({ action: "create", agent, label: label.trim() })
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-2">
      <SectionTrigger icon={Users} title="Agent accounts" summary="" open={open} />
      <CollapsibleContent>
        <Field>
          <FieldDescription>Add a profile, sign in once, then choose its account when starting a chat.</FieldDescription>
          {(error || report?.error) && <p role="alert" className="text-xs text-destructive">{error || report?.error}</p>}
          {!report && open && <p role="status" className="text-xs text-muted-foreground">Loading accounts…</p>}
          {listing && <>
            <ul className="divide-y rounded-md border">
              <li className="px-3 py-2 text-sm">Default <span className="text-xs text-muted-foreground">· Existing CLI sign-ins</span></li>
              {listing.instances.map((account) => (
                <li key={account.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">{account.label}</p>
                    <p className="text-xs text-muted-foreground" aria-live="polite">
                      {descriptorFor(account.agent).displayName}
                      {account.retired && " · Retired"}
                      {account.signedIn === true && " · Signed in"}
                      {account.signedIn === false && " · Signed out"}
                      {account.signedIn === "unknown" && " · Sign-in status unavailable"}
                    </p>
                  </div>
                  {listing.administer && <>
                    {!account.retired && account.setupCommand && descriptorFor(account.agent).cli.signIn &&
                      (canRun ? <Button type="button" size="xs" variant="outline" aria-label={`${account.signedIn === true ? "Sign in again" : "Sign in"} to ${account.label}`} onClick={() => {
                        if (startAgentSignIn({ kind: account.agent, instanceId: account.id })) onSignInStarted?.()
                      }}>{account.signedIn === true ? "Sign in again" : "Sign in"}</Button> : <CopyLogin command={account.setupCommand} />)}
                    <Button type="button" size="xs" variant="ghost" disabled={busy}
                      aria-label={`${account.retired ? "Restore" : "Retire"} ${account.label}`}
                      onClick={() => void update({ action: account.retired ? "restore" : "remove", instanceId: account.id })}>
                      {account.retired ? "Restore" : "Retire"}
                    </Button>
                  </>}
                </li>
              ))}
            </ul>
            {listing.administer && listing.instances.some((account) => !account.retired) && (
              <div><Button type="button" size="xs" variant="ghost" onClick={() => recheck((count) => count + 1)}>Check sign-in</Button></div>
            )}
            {listing.administer && <form onSubmit={add} className="flex flex-wrap items-end gap-2">
              <Field className="w-auto">
                <FieldLabel>Agent</FieldLabel>
                <Select value={agent} onValueChange={(next) => next && setAgent(next)} disabled={busy}>
                  <SelectTrigger aria-label="Agent"><SelectValue>{descriptorFor(agent).displayName}</SelectValue></SelectTrigger>
                  <SelectContent><SelectGroup>{signInAgents.map(({ kind, displayName }) =>
                    <SelectItem key={kind} value={kind}>{displayName}</SelectItem>,
                  )}</SelectGroup></SelectContent>
                </Select>
              </Field>
              <Field className="min-w-28 flex-1">
                <FieldLabel htmlFor="agent-account-label">Account name</FieldLabel>
                <Input id="agent-account-label" value={label} maxLength={80} onChange={(event) => setLabel(event.target.value)} disabled={busy} />
              </Field>
              <Button type="submit" disabled={busy || !label.trim()}>Add account</Button>
            </form>}
          </>}
        </Field>
      </CollapsibleContent>
    </Collapsible>
  )
}
