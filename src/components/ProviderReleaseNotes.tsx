import { useEffect, useState } from "react"
import ReactMarkdown from "react-markdown"
import { BookOpen, ChevronDown, ExternalLink } from "lucide-react"
import { descriptorFor, type AgentKind } from "@/lib/agents"
import { authFetch } from "@/lib/auth"
import { cn } from "@/lib/utils"

function ReleaseDocument({ provider, version, url }: { provider: AgentKind; version: string; url: string }) {
  const [body, setBody] = useState<string | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    const search = new URLSearchParams({ provider, version })
    void authFetch(`/api/provider-updates/notes?${search}`, { signal: abort.signal })
      .then(async response => {
        const result = response.ok ? await response.json() as { body?: string } : null
        if (!abort.signal.aborted) setBody(result?.body || "")
      }).catch(() => { if (!abort.signal.aborted) setBody("") })
    return () => abort.abort()
  }, [provider, version])
  return <>
    {body ? <div tabIndex={0} role="region" aria-label={`Release notes for ${version}`}
      className="max-h-72 overflow-y-auto overscroll-contain rounded-md border bg-canvas p-3 text-[13px] leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring [&_li]:ml-4 [&_li+li]:mt-1 [&_ol]:list-decimal [&_ul]:list-disc [&_p+p]:mt-2 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_:is(h1,h2,h3):not(:first-child)]:mt-3 [&_code]:break-all [&_pre]:overflow-x-auto">
      <ReactMarkdown skipHtml components={{
        a: ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer" className="underline">{children}</a>,
        img: () => null,
      }}>{body}</ReactMarkdown>
    </div> : <p role="status" className="text-xs text-muted-foreground">{body === null ? "Loading release notes…" : "Release notes couldn’t be loaded here."}</p>}
    <a className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline" href={url} target="_blank" rel="noopener noreferrer">Open this release on GitHub <ExternalLink className="size-3" /></a>
  </>
}

export function ProviderReleaseNotes({ provider, installed, latest }: { provider: AgentKind; installed?: string | null; latest?: string | null }) {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<"installed" | "latest">("latest")
  const source = descriptorFor(provider).cli.releaseNotes
  if (!source) return null
  const version = selected === "installed" ? installed || latest : latest || installed
  const releases = `https://github.com/${source.repository}/releases`
  return <div className="min-w-0">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
      className="flex items-center gap-1.5 rounded-sm py-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
      <BookOpen className="size-3.5" /> Changelog <ChevronDown className={cn("size-3 motion-safe:transition-transform", open && "rotate-180")} />
    </button>
    {open && <div className="mt-1 flex flex-col items-start gap-2">
      {installed && latest && installed !== latest && <div role="group" aria-label="Release version" className="flex rounded-md bg-muted p-0.5">
        {(["latest", "installed"] as const).map(item => <button key={item} type="button" aria-pressed={selected === item} onClick={() => setSelected(item)}
          className="rounded px-2 py-1 text-xs text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground">
          {item === "latest" ? `Latest · ${latest}` : `Installed · ${installed}`}
        </button>)}
      </div>}
      {version && <ReleaseDocument key={version} provider={provider} version={version} url={`${releases}/tag/${source.tagPrefix}${encodeURIComponent(version)}`} />}
      <a href={releases} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline">All {descriptorFor(provider).displayName} releases <ExternalLink className="size-3" /></a>
    </div>}
  </div>
}
