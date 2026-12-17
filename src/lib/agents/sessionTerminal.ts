import { toast } from "sonner"
import { jsonFetch } from "@/lib/auth"
import { readError } from "@/lib/httpJson"
import { splitInstanceDirName, splitInstanceSessionId } from "../../../shared/session/instances"
import { getResumeCommand, getResumeSpawn, type AgentKind } from "./index"

interface ResumeTerminal { command: string; spawn: { command: string; args: string[] } }

export function withResumeTerminal(kind: AgentKind, id: string, dirName: string | null | undefined, cwd: string | undefined, open: (terminal: ResumeTerminal) => void) {
  const { instanceId, nativeId } = splitInstanceSessionId(id)
  const projectAccount = splitInstanceDirName(dirName).instanceId
  if (kind !== "codex" || (instanceId === "default" && projectAccount === "default")) {
    open({ command: getResumeCommand(kind, id, cwd), spawn: getResumeSpawn(kind, id) })
    return
  }
  if (instanceId !== "default" && projectAccount !== "default" && instanceId !== projectAccount) {
    toast.error("Reopen the chat to use its current account.")
    return
  }
  void jsonFetch("/api/provider-instances", {
    action: "resumeCommand", instanceId: instanceId === "default" ? projectAccount : instanceId, sessionId: nativeId, cwd,
  }).then(async response => {
    if (!response.ok) throw new Error(await readError(response, "Could not open this account's terminal."))
    open(await response.json() as ResumeTerminal)
  }).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not open this account's terminal."))
}
