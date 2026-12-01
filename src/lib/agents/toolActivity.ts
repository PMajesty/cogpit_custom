import type { ToolCall } from "../../../shared/session/types"
import { extractCodexExecInvocations, extractJsStringPropertyValues, isCodexExecCall } from "../../../shared/session/codex-exec"

export function embeddedShellCommand(toolCall: ToolCall): string {
  if (!isCodexExecCall(toolCall)) return ""
  const calls = extractCodexExecInvocations(String(toolCall.input.raw ?? toolCall.input.code ?? ""))
  if (calls.length !== 1 || !/(?:^|[._])exec_command$/.test(calls[0].name)) return ""
  return extractJsStringPropertyValues(calls[0].argumentSource, "cmd")[0] ?? ""
}
