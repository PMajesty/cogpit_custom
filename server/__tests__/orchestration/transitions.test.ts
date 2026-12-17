// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { IncomingMessage } from "node:http"
import { Socket } from "node:net"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { createProviderInstance } from "../../agents/instanceConfigurations"
import { dirs } from "../../dirs"
import { readSessionConfig, sessionConfigKey, updateSessionConfig } from "../../lib/sessionConfigStore"
import { instanceSessionId } from "../../../shared/session/instances"
import { splitConversationHistory } from "../../../shared/session/composerContext"
import { orchestrationStore } from "../../orchestration/storage"
import { resolveConversationTransition, transitionConversation } from "../../lib/conversationTransition"
import { __resetEditionForTest, PERSONAL_EDITION } from "../../edition"
import { installFakeEdition } from "../edition/fakeEdition"
import { descriptorFor } from "../../../shared/session/agent-descriptors"
const mocks = vi.hoisted(() => ({ start: vi.fn(), running: false, missingShortcut: false, target: vi.fn(), paths: new Map<string, string>() }))
vi.mock("../../agents/runtimes", () => ({
  resolveSessionAgent: async (id: string) => ({ kind: id === "source" ? mocks.missingShortcut ? "copilot" : "claude" : "codex", filePath: id === "source" && mocks.missingShortcut ? null : mocks.paths.get(id), instanceId: "default" }),
  runtimeFor: (agent: string, instance?: string) => { mocks.target(agent, instance); return { start: mocks.start, activity: () => ({ live: true, running: mocks.running }), descriptor: descriptorFor("codex") } },
}))
vi.mock("../../sessionPaths", () => ({ findJsonlPath: async (id: string) => mocks.paths.get(id) ?? null }))
const configDir = dirs.SESSION_CONFIG_DIR
const request = () => new IncomingMessage(new Socket())
beforeEach(async () => {
  __resetEditionForTest(); mocks.running = false; mocks.missingShortcut = false; mocks.start.mockReset(); mocks.target.mockReset(); mocks.paths.clear()
  const cwd = process.env.COGPIT_ORCHESTRATION_ROOT!
  dirs.SESSION_CONFIG_DIR = join(cwd, "session-config")
  for (const id of ["source", "recovered"]) {
    const path = join(cwd, `${id}.jsonl`); mocks.paths.set(id, path)
    await writeFile(path, JSON.stringify({ type: "user", sessionId: id, cwd, message: { role: "user", content: [{ type: "text", text: "Previous request" }, { type: "image", source: { data: "PRIVATE-IMAGE-DATA" } }] } }) + "\n")
  }
  mocks.start.mockImplementation(async (input) => { input.onSessionId?.("recovered"); return { sessionId: "recovered", dirName: "codex__project", fileName: "recovered.jsonl", filePath: mocks.paths.get("recovered") } })
})
afterEach(() => { dirs.SESSION_CONFIG_DIR = configDir; __resetEditionForTest() })
const input = () => ({ sessionId: "source", commandId: "handoff-command-1", expectedRevision: 1, mode: "handoff" as const, agent: "codex" as const, message: "Goal: check the current work. Next: read the failing test." })
describe("provider transition recovery", () => {
  it("continues on the next prompt, retains its project and preferences, and never replays on retry", async () => {
    const source = sessionConfigKey("source")
    await updateSessionConfig(source, () => ({ curiousMode: "deep", permissionMode: "bypassPermissions", model: "source-only" }))
    const command = { ...input(), mode: "continue" as const, model: "target-model", effort: "high", message: "Proceed" }
    const result = await transitionConversation(request(), command)
    expect(await transitionConversation(request(), command)).toEqual(result)
    expect(mocks.start).toHaveBeenCalledOnce()
    const started = mocks.start.mock.calls[0][0]
    expect(started).toMatchObject({ cwd: process.env.COGPIT_ORCHESTRATION_ROOT, model: "target-model", effort: "high", curiousMode: "deep" })
    expect(started).not.toHaveProperty("permissions")
    expect(splitConversationHistory(started.message)).toEqual({ text: "Proceed", history: "User\nPrevious request" })
    expect(await readSessionConfig(sessionConfigKey("recovered"))).toMatchObject({ model: "target-model", effort: "high", curiousMode: "deep" })
    const store = orchestrationStore()
    const conversation = store.findConversation({ hostId: "local", agent: "claude", instanceId: "default", sessionId: "source" })!
    expect(conversation.revision).toBe(2)
    expect(store.previousSessionId(conversation.binding)).toBe("source")
    expect(JSON.stringify(store.operation("local", `transition-${command.commandId}`))).not.toContain("Previous request")
  })
  it("keeps the original conversation available when no chat text can be read", async () => {
    const command = { ...input(), mode: "continue" as const }
    await writeFile(mocks.paths.get("source")!, JSON.stringify({ type: "user", sessionId: "source", cwd: process.env.COGPIT_ORCHESTRATION_ROOT, message: { role: "user", content: [{ type: "tool_result", content: "private" }] } }) + "\n")
    await expect(transitionConversation(request(), command)).rejects.toThrow("No recent chat text")
    expect(mocks.start).not.toHaveBeenCalled()
    await expect(transitionConversation(request(), input())).resolves.toMatchObject({ mode: "handoff" })
  })

  it("resolves an idle managed provider's history when its runtime shortcut has no file path", async () => {
    mocks.missingShortcut = true
    expect(await transitionConversation(request(), input())).toMatchObject({ mode: "handoff", sessionId: "recovered" })
    expect(mocks.start.mock.calls[0][0].message).toBe(input().message)
  })
  it("hands off text only and returns the same session when its HTTP response was lost", async () => {
    const first = await transitionConversation(request(), input())
    expect(mocks.start.mock.calls[0][0].message).toBe(input().message)
    expect(mocks.start.mock.calls[0][0].message).not.toContain("PRIVATE-IMAGE-DATA")
    expect(await transitionConversation(request(), input())).toEqual(first)
    expect(mocks.start).toHaveBeenCalledOnce()
    const conversation = orchestrationStore().findConversation({ hostId: "local", agent: "claude", instanceId: "default", sessionId: "source" })!
    expect(conversation.binding.sessionId).toBe("recovered")
  })
  it("starts through the explicitly selected connection and only includes the images supplied", async () => {
    const images = [{ data: "aW1hZ2U=", mediaType: "image/png" }]
    const command = { ...input(), instanceId: "second", images }
    await expect(transitionConversation(request(), { ...command, images: [{ data: "https://example.invalid/image", mediaType: "image/png" }] })).rejects.toThrow("four images")
    expect(mocks.start).not.toHaveBeenCalled()
    await transitionConversation(request(), command)
    expect(mocks.target).toHaveBeenLastCalledWith("codex", "second")
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ dirName: expect.stringMatching(/^instance__second__codex/), images }))
  })

  it("refuses an empty or oversized package without sending history", async () => {
    await expect(transitionConversation(request(), { ...input(), message: "" })).rejects.toThrow("non-empty transfer package")
    await expect(transitionConversation(request(), { ...input(), message: "x".repeat(24001) })).rejects.toThrow("non-empty transfer package")
    expect(mocks.start).not.toHaveBeenCalled()
  })
  it("does not allow another window to release an active switch", async () => {
    const command = { ...input(), mode: "continue" as const }
    const start = mocks.start.getMockImplementation()!
    mocks.start.mockImplementationOnce(async params => {
      await expect(resolveConversationTransition(request(), {
        sessionId: command.sessionId, commandId: command.commandId, confirmNotCreated: true,
      })).rejects.toThrow("Wait for the connection switch")
      return start(params)
    })
    await expect(transitionConversation(request(), command)).resolves.toMatchObject({ mode: "continue", sessionId: "recovered" })
  })

  it("keeps an uncertain creation fenced until its reported native session is attached", async () => {
    mocks.start.mockImplementation(async (request) => { request.onSessionId?.("recovered"); throw new Error("Transport disconnected") })
    await expect(transitionConversation(request(), input())).rejects.toThrow("disconnected")
    await expect(transitionConversation(request(), input())).rejects.toThrow("uncertain")
    const resolved = await resolveConversationTransition(request(), { sessionId: "source", commandId: input().commandId })
    expect(resolved).toMatchObject({ sessionId: "recovered", mode: "handoff" })
    expect(mocks.start).toHaveBeenCalledOnce()
    expect(await resolveConversationTransition(request(), { sessionId: "source", commandId: input().commandId })).toEqual(resolved)
  })
  it("blocks an old picker's implicit continuation between native accounts before starting a new thread", async () => {
    const source = await createProviderInstance({ agent: "codex", label: "Personal" })
    const target = await createProviderInstance({ agent: "codex", label: "Work" })
    const sessionId = instanceSessionId(source.id, "thread")
    mocks.paths.set(sessionId, mocks.paths.get("source")!)
    const command = { ...input(), sessionId, mode: "continue" as const, instanceId: target.id }
    await expect(transitionConversation(request(), command)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Reload Cogpit") })
    expect(mocks.start).not.toHaveBeenCalled()
    const store = orchestrationStore()
    expect(store.operation("local", `transition-${command.commandId}`)).toBeFalsy()
    expect(store.findConversation({ hostId: "local", agent: "codex", sessionId, nativeSessionId: "thread", instanceId: source.id })?.revision).toBe(1)

    await writeFile(join(target.homeDir, "config.toml"), 'model_provider = "qcode"')
    await expect(transitionConversation(request(), command)).resolves.toMatchObject({ mode: "continue", sessionId: "recovered" })
    expect(mocks.start).toHaveBeenCalledOnce()
  })
  it("requires an explicit destination account for a native switch", async () => {
    await expect(transitionConversation(request(), { ...input(), mode: "switch-account" })).rejects.toThrow("Select an account")
  })
  it("requires a native switch retry to validate history after a restart", async () => {
    const store = orchestrationStore()
    const source = store.ensureConversation({ hostId: "local", agent: "claude", sessionId: "source", instanceId: "default" })
    const command = { ...input(), mode: "switch-account", instanceId: "second" }
    const target = { ...source.binding, instanceId: "second", sessionId: "second-source" }
    store.beginTransition("local", `transition-${command.commandId}`, "hash", { input: command }, source.id, 1, target)
    const requestBody = { sessionId: "source", commandId: command.commandId }
    await expect(resolveConversationTransition(request(), { ...requestBody, targetSessionId: target.sessionId })).rejects.toThrow("verify the native history")
    expect(await resolveConversationTransition(request(), { ...requestBody, confirmNotCreated: true })).toMatchObject({ mode: "cancelled" })
    expect(store.findConversation(target)).toBeNull()
  })
  it("requires current access and refuses a switch during a running turn", async () => {
    mocks.running = true
    await expect(transitionConversation(request(), input())).rejects.toThrow("active turn")
    mocks.running = false
    installFakeEdition({ access: { ...PERSONAL_EDITION.access, levelOf: async () => "view" } })
    await expect(transitionConversation(request(), input())).rejects.toMatchObject({ status: 403 })
    expect(mocks.start).not.toHaveBeenCalled()
  })
})
