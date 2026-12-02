// SHARED SESSION CORE: edit shared/session only; cogpit-memory copies are generated.
import type { ToolCall } from "./types"
import { extractCodexExecInvocations, readJsStringLiteral } from "./codex-exec"

function isApplyPatchText(value: string): boolean {
  return value.includes("*** Begin Patch") && value.includes("*** End Patch")
}

function staticString(source: string, constants: ReadonlyMap<string, string>): string | null {
  const literal = readJsStringLiteral(source, 0)
  if (!literal || literal.endIndex !== source.length) return null
  if (!literal.interpolated) return literal.value

  let unresolved = false
  const resolved = source.replace(/\\[\s\S]|\$\{([^}]*)\}/g, (token, expression: string | undefined) => {
    if (expression === undefined) return token
    const value = /^[A-Za-z_$][\w$]*$/.test(expression.trim()) ? constants.get(expression.trim()) : undefined
    if (value === undefined) { unresolved = true; return token }
    return JSON.stringify(value).slice(1, -1).replace(/`/g, "\\`")
  })
  return unresolved ? null : readJsStringLiteral(resolved, 0)?.value ?? null
}

/** Only an uninterrupted preamble of literal constants is safe to substitute without executing JavaScript. */
function literalPreamble(source: string): { end: number; constants: Map<string, string> } {
  const constants = new Map<string, string>()
  let cursor = 0
  for (;;) {
    const trivia = source.slice(cursor).match(/^(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/)
    cursor += trivia?.[0].length ?? 0
    const declaration = source.slice(cursor).match(/^const\s+([A-Za-z_$][\w$]*)\s*=\s*/)
    if (!declaration) break
    const start = cursor + declaration[0].length
    const literal = readJsStringLiteral(source, start)
    if (!literal) break
    const value = staticString(source.slice(start, literal.endIndex), constants)
    const terminator = source.slice(literal.endIndex).match(/^[ \t]*(?:;|\r?\n|$)/)
    if (value === null || !terminator || constants.has(declaration[1])) break
    constants.set(declaration[1], value)
    cursor = literal.endIndex + terminator[0].length
  }
  return { end: cursor, constants }
}

/** Extract patch payloads passed to nested `tools.apply_patch(...)` calls in Codex exec scripts. */
export function extractApplyPatchInputs(execSource: string): string[] {
  if (!execSource.includes("apply_patch") || !execSource.includes("*** Begin Patch")) return []

  const preamble = literalPreamble(execSource)
  const patches: string[] = []
  const seen = new Set<string>()
  for (const { name, argumentSource, startIndex } of extractCodexExecInvocations(execSource)) {
    if (name !== "apply_patch") continue
    // A block or intervening statement could shadow a constant. Only substitute at the first direct call.
    const direct = /^\s*(?:(?:const|let)\s+[A-Za-z_$][\w$]*\s*=\s*)?(?:await\s+|(?:text|image|audio)\s*\(\s*)*$/.test(execSource.slice(preamble.end, startIndex))
    const patch = staticString(argumentSource, direct ? preamble.constants : new Map())
    // An unresolved ${root} must never become an undo target.
    if (!patch || !isApplyPatchText(patch) || seen.has(patch)) continue
    seen.add(patch)
    patches.push(patch)
  }

  return patches
}

function resolveCodexPatchPath(filePath: string, cwd: string): string {
  if (!cwd || filePath.startsWith("/") || /^[A-Za-z]:[\\/]/.test(filePath)) return filePath
  const base = cwd.replace(/[\\/]+$/, "")
  const relative = filePath.replace(/^\.[\\/]/, "")
  return /^[A-Za-z]:[\\/]/.test(cwd)
    ? `${base}\\${relative.replace(/\//g, "\\")}`
    : `${base}/${relative}`
}

/** Parse a Codex apply_patch string into per-file Edit/Write tool calls. */
export function parseApplyPatch(
  patchText: string,
  callId: string,
  timestamp: string,
  cwd = "",
): ToolCall[] {
  const toolCalls: ToolCall[] = []
  // Split into per-file sections
  const filePattern = /^\*\*\*\s+(Update File|Add File|Delete File):\s*(.+)$/gm
  const sections: Array<{ action: string; filePath: string; headerIdx: number; startIdx: number }> = []
  let match: RegExpExecArray | null
  while ((match = filePattern.exec(patchText)) !== null) {
    sections.push({
      action: match[1],
      filePath: match[2].trim(),
      headerIdx: match.index,
      startIdx: match.index + match[0].length,
    })
  }

  for (let i = 0; i < sections.length; i++) {
    const section = sections[i]
    const endIdx = i + 1 < sections.length ? sections[i + 1].headerIdx : patchText.length
    const body = patchText.slice(section.startIdx, endIdx)
    const movedTo = body.match(/^\*\*\*\s+Move to:\s*(.+)$/m)?.[1]?.trim()
    const sourcePath = resolveCodexPatchPath(section.filePath, cwd)
    const filePath = resolveCodexPatchPath(movedTo || section.filePath, cwd)

    // Parse hunks between @@ markers
    const hunkBodies = body.split(/^@@.*$/m).filter((s) => s.trim())
    const oldLines: string[] = []
    const newLines: string[] = []

    for (const hunk of hunkBodies) {
      for (const line of hunk.split("\n")) {
        if (line.startsWith("-")) {
          oldLines.push(line.slice(1))
        } else if (line.startsWith("+")) {
          newLines.push(line.slice(1))
        } else if (line.startsWith(" ")) {
          oldLines.push(line.slice(1))
          newLines.push(line.slice(1))
        }
      }
    }

    const fileId = sections.length > 1 ? `${callId}:file-${i}` : callId

    if (section.action === "Add File") {
      toolCalls.push({
        id: fileId,
        name: "Write",
        input: { file_path: filePath, content: newLines.join("\n") },
        result: null,
        isError: false,
        timestamp,
      })
    } else if (section.action === "Delete File") {
      toolCalls.push({
        id: fileId,
        name: "Edit",
        input: { file_path: filePath, old_string: oldLines.join("\n"), new_string: "" },
        result: null,
        isError: false,
        timestamp,
      })
    } else {
      // Update File → Edit
      toolCalls.push({
        id: fileId,
        name: "Edit",
        input: {
          file_path: filePath,
          ...(movedTo ? { old_path: sourcePath } : {}),
          old_string: oldLines.join("\n"),
          new_string: newLines.join("\n"),
        },
        result: null,
        isError: false,
        timestamp,
      })
    }
  }

  return toolCalls
}

/** Normalize direct and exec-wrapped Codex apply_patch calls into file tool calls. */
export function parseCodexToolPatches(
  toolName: string,
  rawInput: string,
  callId: string,
  timestamp: string,
  cwd = "",
): ToolCall[] {
  if (toolName === "apply_patch") {
    return parseApplyPatch(rawInput, callId, timestamp, cwd)
  }

  return extractApplyPatchInputs(rawInput).flatMap((patch, patchIndex) =>
    parseApplyPatch(patch, `${callId}:patch-${patchIndex}`, timestamp, cwd)
  )
}

/** Attribute an exec-wrapper patch failure without tainting earlier successful patch calls. */
export function findFailedNestedPatchCallIds(
  output: string,
  wrapperIsError: boolean,
  calls: readonly ToolCall[],
): Set<string> {
  if (!wrapperIsError
    || !/(?:apply[_ ]patch|invalid patch|invalid context|failed to (?:apply|find)|could not apply)/i.test(output)) {
    return new Set()
  }

  const groups = new Map<number, ToolCall[]>()
  for (const call of calls) {
    const patchIndex = call.id.match(/:patch-(\d+)(?::file-\d+)?$/)?.[1]
    if (patchIndex === undefined) continue
    const index = Number(patchIndex)
    const group = groups.get(index) ?? []
    group.push(call)
    groups.set(index, group)
  }
  if (groups.size === 0) return new Set(calls.map((call) => call.id))

  const normalizedOutput = output.toLowerCase().replaceAll("\\", "/")
  const mentionedGroups = new Set<number>()
  for (const [index, group] of groups) {
    if (group.some((call) => {
      const filePath = String(call.input.file_path ?? "").toLowerCase().replaceAll("\\", "/")
      if (!filePath) return false
      const segments = filePath.split("/").filter(Boolean)
      const suffix = segments.slice(-2).join("/")
      return normalizedOutput.includes(filePath)
        || (suffix.includes("/") && normalizedOutput.includes(suffix))
    })) {
      mentionedGroups.add(index)
    }
  }

  for (const match of normalizedOutput.matchAll(/\bpatch\s*(?:#|-)?\s*(\d+)\b/g)) {
    const index = Number(match[1])
    if (groups.has(index)) mentionedGroups.add(index)
  }

  // Exec scripts run nested calls sequentially. If the aggregate error does
  // not identify a patch, attribute it to the final call that could have failed.
  if (mentionedGroups.size === 0) mentionedGroups.add(Math.max(...groups.keys()))

  const firstFailedIndex = Math.min(...mentionedGroups)
  for (const index of groups.keys()) {
    if (index >= firstFailedIndex) mentionedGroups.add(index)
  }

  return new Set(
    [...mentionedGroups].flatMap((index) => groups.get(index)?.map((call) => call.id) ?? []),
  )
}
