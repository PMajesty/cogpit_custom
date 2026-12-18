import { useState, type FormEvent } from "react"
import { allDescriptors, descriptorFor, type AgentKind } from "@/lib/agents"
import { connectionLabel, updateProviderAccounts, useProviderAccounts } from "@/lib/agents/providerAccounts"
import { startAgentSignIn, useCanRunSignIn } from "@/lib/agents/signIn"
import { useCopyWithFeedback } from "@/hooks/useCopyWithFeedback"
import { QCodeMenu } from "@/components/QCodeMenu"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

const teamAgent = allDescriptors().find(({ capabilities }) => capabilities.nativeAccountSwitch)?.kind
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
  const [agent, setAgent] = useState(signInAgents.find(({ kind }) => kind === defaultAgent)?.kind ?? signInAgents[0].kind)
  const [label, setLabel] = useState("")
  const [teamSetup, setTeamSetup] = useState(false)
  const [teamHost, setTeamHost] = useState("")
  const [teamKey, setTeamKey] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [signInCheck, recheck] = useState(0)
  const report = useProviderAccounts(active, signInCheck)
  const canRun = useCanRunSignIn()
  const listing = report?.listing

  async function update(action: Parameters<typeof updateProviderAccounts>[0]) {
    setBusy(true)
    setError(undefined)
    try {
      await updateProviderAccounts(action)
      if (action.action === "create") { setLabel(""); setTeamKey(""); setTeamHost(""); setTeamSetup(false) }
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
    <section aria-label="Model connections" className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">Model connections</h3>
      <Field>
        <FieldDescription>Connect another CLI profile or use an existing API connection. Choose the connection in each new chat.</FieldDescription>
        {(error || report?.error) && <p role="alert" className="text-xs text-destructive">{error || report?.error}</p>}
        {!report && active && <p role="status" className="text-xs text-muted-foreground">Loading connections…</p>}
        {listing && <>
          <ul className="divide-y rounded-md border">
            <li className="px-3 py-2 text-sm">CLI login <span className="text-xs text-muted-foreground">· Existing CLI sign-ins</span></li>
            {listing.instances.map((account) => (
              <li key={account.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium">{connectionLabel(account.agent, account.id, account)}</p>
                  <p className="text-xs text-muted-foreground" aria-live="polite">
                    {account.provider ? "Configured API connection" : "CLI sign-in profile"}
                    {account.teamHost && ` · ${account.teamHost}`}
                    {account.retired && " · Retired"}
                    {account.signedIn === true && " · Signed in"}
                    {account.signedIn === false && " · Signed out"}
                    {account.signedIn === "unknown" && " · Sign-in status unavailable"}
                  </p>
                </div>
                {listing.administer && <>
                  {!account.retired && account.localQCode && <QCodeMenu instanceId={account.id} />}
                  {!account.retired && account.teamHost && <a href={`https://${account.teamHost}/admin`} target="_blank" rel="noreferrer" className="text-xs text-info hover:underline">Team console</a>}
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
          {listing.administer && teamAgent && <Button className="self-start" type="button" size="xs" variant="outline" disabled={busy} onClick={() => { setTeamSetup(!teamSetup); setTeamKey(""); setError(undefined) }}>{teamSetup ? "Cancel QCode Team setup" : "Connect QCode Team"}</Button>}
          {listing.administer && teamSetup && teamAgent && <form onSubmit={(event) => {
            event.preventDefault()
            if (!busy && teamHost.trim() && teamKey) void update({ action: "create", agent: teamAgent, label: teamHost.trim(), qcodeTeam: { host: teamHost, key: teamKey } })
          }} className="flex flex-col gap-2 rounded-lg border p-3">
            <FieldLabel htmlFor="qcode-team-host">Team hostname</FieldLabel>
            <Input id="qcode-team-host" placeholder="e-yourteam.qcode.cc" value={teamHost} disabled={busy} onChange={(event) => setTeamHost(event.target.value)} />
            <FieldLabel htmlFor="qcode-team-key">Team API key</FieldLabel>
            <Input id="qcode-team-key" type="password" autoComplete="off" maxLength={259} value={teamKey} disabled={busy} onChange={(event) => setTeamKey(event.target.value)} />
            <FieldDescription>Before saving, Cogpit sends a short test prompt via the Responses API, without project data.</FieldDescription>
            <Button type="submit" size="sm" className="self-start" disabled={busy || !teamHost.trim() || !teamKey}>{busy ? "Checking…" : "Check and save"}</Button>
          </form>}
          {listing.administer && !teamSetup && <form onSubmit={add} className="flex flex-wrap items-end gap-2">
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
            <Button type="submit" disabled={busy || !label.trim()}>Add CLI profile</Button>
          </form>}
        </>}
      </Field>
    </section>
  )
}
