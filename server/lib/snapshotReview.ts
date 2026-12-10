import { createHash } from "node:crypto"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { getDataRoot } from "../config"
import type { IncomingMessage } from "node:http"
import { AGENT_KINDS, descriptorFor, type AgentKind } from "../../shared/session/agent-descriptors"
import { accessAtLeast } from "../../shared/contracts/sessionAccess"
import { accessLevelOf, mayActHostWide, startTurn } from "../edition"
import { resolveSessionAgent } from "../agents/runtimes"
import { nativeBinding } from "../agents/nativeBindings"
import { orchestrationStore } from "../orchestration/storage"
import { OrchestrationError } from "../orchestration/store"
import { parseSession } from "../../shared/session/parser"
import { readTranscriptText } from "../agents/transcriptFile"
import { commandScope } from "./durableSend"
import { runGit } from "./gitProject"
import { createSession } from "./sessionCreate"
import { resumeDelegations } from "./delegationAuthority"

async function reviewCwd(req: IncomingMessage, sessionId: string) {
  if (!mayActHostWide(req)) throw new OrchestrationError(403, "Snapshot review requires local project access")
  const access = await accessLevelOf(req, sessionId)
  if (!access || !accessAtLeast(access, "interact")) throw new OrchestrationError(403, "Session access is required")
  const source = await resolveSessionAgent(sessionId)
  const binding = await nativeBinding(sessionId, source.kind, source.filePath)
  const cwd = orchestrationStore().findConversation(binding)?.binding.cwd
    ?? (binding.filePath ? parseSession(await readTranscriptText(binding.filePath)).cwd : null)
  if (!cwd) throw new OrchestrationError(400, "No project folder is available for review")
  return cwd
}

export async function snapshotForReview(req: IncomingMessage, sessionId: string) {
  const cwd = await reviewCwd(req, sessionId)
  const [base, diff, untracked] = await runGit(cwd, ["rev-parse", "--verify", "HEAD"]).then((base) => {
    return Promise.all([base,
      runGit(cwd, ["diff", "--no-ext-diff", "--no-textconv", "--no-color", base.stdout.trim(), "--"]),
      runGit(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]),
    ])
  }).catch(() => { throw new OrchestrationError(400, "A Git project with an initial commit and a readable diff is required") })
  if (!diff.stdout.trim()) throw new OrchestrationError(400, "There are no tracked changes to review. Stage new files to include them.")
  if (diff.stdout.length > 32000) throw new OrchestrationError(400, "The diff is too large for snapshot review. Stage or split the work into a smaller review.")
  return { patch: diff.stdout, base: base.stdout.trim(), omittedUntracked: untracked.stdout.split("\0").filter(Boolean).length }
}

export async function startSnapshotReview(req: IncomingMessage, input: { sessionId: string; commandId: string; agent: AgentKind; instanceId?: string; reviewPackage?: string }) {
  if (!AGENT_KINDS.includes(input.agent) || !descriptorFor(input.agent).capabilities.readOnlyReview) throw new OrchestrationError(400, "Choose a connection that supports read-only review")
  if (typeof input.reviewPackage !== "string" || !input.reviewPackage.trim() || input.reviewPackage.length > 40000) throw new OrchestrationError(400, "Preview a review snapshot of up to 40,000 characters")
  if (typeof input.commandId !== "string" || !/^[A-Za-z0-9_-]{8,110}$/.test(input.commandId)) throw new OrchestrationError(400, "A stable review request id is required")
  await reviewCwd(req, input.sessionId)
  const scope = commandScope(req)
  const snapshot = createHash("sha256").update(input.reviewPackage).digest("hex").slice(0, 12)
  const message = `Review snapshot ${snapshot}. Do not edit or run setup. Review only the supplied diff and test notes, not the current working tree. Return findings with file/line references and mention that they apply to snapshot ${snapshot}.\n\n${input.reviewPackage}`
  const folderId = createHash("sha256").update(JSON.stringify([scope, input.sessionId, input.commandId])).digest("hex")
  const requestId = `review-${folderId}`
  const cwd = join(getDataRoot(), "review-snapshots", folderId)
  await mkdir(cwd, { recursive: true, mode: 0o700 })
  const started = await createSession({
    cwd, agent: input.agent, instanceId: input.instanceId, parentSessionId: input.sessionId,
    name: `Review · ${snapshot}`, message, snapshotReview: true, permissions: { mode: "plan" }, retry: { requestId, scope },
  }, (runtime, request) => startTurn(req, Date.now(), runtime, request))
  orchestrationStore().putTask(scope, { sourceId: requestId, parentSessionId: input.sessionId, childSessionId: started.sessionId, deliveryDisposition: "crew-only" })
  resumeDelegations(req, input.sessionId)
  return { sessionId: started.sessionId, dirName: started.dirName, fileName: started.fileName, snapshot }
}
