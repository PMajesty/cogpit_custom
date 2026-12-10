// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { IncomingMessage } from "node:http"
import { Socket } from "node:net"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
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
const request = () => new IncomingMessage(new Socket())
beforeEach(async () => {
  __resetEditionForTest(); mocks.running = false; mocks.missingShortcut = false; mocks.start.mockReset(); mocks.target.mockReset(); mocks.paths.clear()
  const cwd = process.env.COGPIT_ORCHESTRATION_ROOT!
  for (const id of ["source", "recovered"]) {
    const path = join(cwd, `${id}.jsonl`); mocks.paths.set(id, path)
    await writeFile(path, JSON.stringify({ type: "user", sessionId: id, cwd, message: { role: "user", content: [{ type: "text", text: "Previous request" }, { type: "image", source: { data: "PRIVATE-IMAGE-DATA" } }] } }) + "\n")
  }
  mocks.start.mockImplementation(async (input) => { input.onSessionId?.("recovered"); return { sessionId: "recovered", dirName: "codex__project", fileName: "recovered.jsonl", filePath: mocks.paths.get("recovered") } })
})
afterEach(() => __resetEditionForTest())
const input = () => ({ sessionId: "source", commandId: "handoff-command-1", expectedRevision: 1, mode: "handoff" as const, agent: "codex" as const, message: "Goal: check the current work. Next: read the failing test." })
describe("provider transition recovery", () => {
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
  it("keeps an uncertain creation fenced until its reported native session is attached", async () => {
    mocks.start.mockImplementation(async (request) => { request.onSessionId?.("recovered"); throw new Error("Transport disconnected") })
    await expect(transitionConversation(request(), input())).rejects.toThrow("disconnected")
    await expect(transitionConversation(request(), input())).rejects.toThrow("uncertain")
    const resolved = await resolveConversationTransition(request(), { sessionId: "source", commandId: input().commandId })
    expect(resolved).toMatchObject({ sessionId: "recovered", mode: "handoff" })
    expect(mocks.start).toHaveBeenCalledOnce()
    expect(await resolveConversationTransition(request(), { sessionId: "source", commandId: input().commandId })).toEqual(resolved)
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
