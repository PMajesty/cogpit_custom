// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"
import { resolve } from "node:path"
import { listCodexSkills } from "../../agents/codexSkills"
import { mayActHostWide } from "../../edition"
import { registerCodexSkillRoutes } from "../../routes/codex-threads/skills"
import { collectRoutes, createMockReqRes, getRouteHandler } from "../http-fixtures"

vi.mock("../../edition", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../edition")>(),
  mayActHostWide: vi.fn(),
}))

const list = vi.fn()
const handler = getRouteHandler(collectRoutes(use => registerCodexSkillRoutes(use, list)), "/api/codex/skills")

async function request(query = "", method = "GET") {
  const { req, res, next } = createMockReqRes(method, `/${query}`)
  await handler(req, res, next)
  return { status: res._getStatus(), body: JSON.parse(res._getData()) }
}

describe("native skill discovery", () => {
  beforeEach(() => {
    list.mockReset().mockResolvedValue([])
    vi.mocked(mayActHostWide).mockReturnValue(true)
  })

  it("uses the current directory and instance without treating either as a session", async () => {
    const cwd = resolve("project")
    expect(await request(`?cwd=${encodeURIComponent(cwd)}&instanceId=alt`))
      .toEqual({ status: 200, body: { suggestions: [] } })
    expect(list).toHaveBeenCalledWith(cwd, "alt")
    expect((await request()).status).toBe(200)
    expect(list).toHaveBeenCalledWith(undefined, "default")
  })

  it("does not expose skill paths to guests or accept invalid parameters", async () => {
    vi.mocked(mayActHostWide).mockReturnValueOnce(false)
    expect((await request()).status).toBe(403)
    expect((await request("", "POST")).status).toBe(405)
    expect((await request("?cwd=relative/path")).status).toBe(400)
    expect((await request("?instanceId=%2F..%2F")).status).toBe(400)
    expect(list).not.toHaveBeenCalled()
  })

  it("returns enabled native skills and preserves distinct same-name paths", async () => {
    const first = { name: "audit", description: "Long", shortDescription: "Short", scope: "user", enabled: true, path: "C:\\skills\\audit\\SKILL.md" }
    const second = { ...first, scope: "repo", path: "C:\\project\\audit\\SKILL.md", interface: { shortDescription: "Project" } }
    const call = vi.fn().mockResolvedValue({ data: [{ skills: [first, second, first, { ...first, name: "disabled", enabled: false }] }] })
    expect(await listCodexSkills("C:/project", { call })).toEqual([
      { name: "audit", type: "skill", description: "Short", source: "user", filePath: "C:/skills/audit/SKILL.md" },
      { name: "audit", type: "skill", description: "Project", source: "project", filePath: "C:/project/audit/SKILL.md" },
    ])
    expect(call).toHaveBeenCalledWith("skills/list", { cwds: ["C:/project"] })
  })
})
