// @vitest-environment node
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { qcodeGateway, qcodeKeys } from "../../agents/qcodeKeys"
import { OrchestrationError } from "../../orchestration/store"

const mocks = vi.hoisted(() => ({ home: "", verify: vi.fn(), quota: vi.fn() }))
vi.mock("node:os", async original => ({
  ...await original<typeof import("node:os")>(),
  homedir: () => mocks.home,
}))
vi.mock("../../agents/qcodeQuota", async original => ({
  ...await original<typeof import("../../agents/qcodeQuota")>(),
  verifyQCodeKey: mocks.verify, readQCodeQuota: mocks.quota,
}))
vi.mock("../../agents/qcodeWindows", () => ({
  protectQCodeData: (op: string, value: string) => op === "Protect"
    ? Buffer.from(value).toString("base64") : Buffer.from(value, "base64").toString(),
}))

const one = "cr_firstSyntheticKey"
const two = "cr_secondFixture1234"
const token = "qot_syntheticReadonlyToken"
const config = `# preserve comments and aliases
server: {host: 127.0.0.1, port: 19542}
access: {api-keys: [local-access]}
requests: {proxy-url: "http://localhost:9000"}
api-keys:
  claude:
    - base-url: https://api.qcode.cc/api
      keys:
        - api-key: &qcode_key ${one}
  codex:
    - base-url: https://api.qcode.cc/openai
      keys:
        - api-key: *qcode_key
          disable-codex-cloaking: true
      models: [{name: demo}]
`
let file: string
let vault: string

describe("the local QCode key selector", () => {
  beforeEach(async () => {
    mocks.home = await mkdtemp(join(tmpdir(), "qcode-keys-"))
    const root = join(mocks.home, ".local/share/cogpit-qcode")
    await mkdir(root, { recursive: true })
    file = join(root, "config.yaml")
    vault = join(root, "cogpit-keys.dpapi")
    await writeFile(file, config)
    await writeFile(join(mocks.home, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "local-access" }))
    mocks.quota.mockResolvedValue({ plans: [{ id: "plan-a" }, { id: "plan-b" }], fetchedAt: 123 })
  })
  afterEach(async () => {
    vi.resetAllMocks()
    await rm(mocks.home, { recursive: true, force: true })
  })

  it("uses the current key, switches every provider together and restores the original quota", async () => {
    const first = await qcodeKeys(mocks.home)
    expect(first.keys).toEqual([{ id: first.activeId, label: "QCode · ••••cKey" }])
    const link = await qcodeKeys(mocks.home, { action: "token", token }, first.activeId)
    expect(link.linked).toBe(true)
    await qcodeKeys(mocks.home, { action: "plan", id: "plan-b" }, first.activeId)
    const second = await qcodeKeys(mocks.home, { action: "add", key: two, label: " Spare " }, first.activeId)
    expect(second.keys).toHaveLength(2)
    expect(second.keys[1].label).toBe("Spare · ••••1234")
    expect(second.linked).toBe(false)
    expect(second.quota).toBeUndefined()
    expect(mocks.verify).toHaveBeenCalledWith(two, "http://localhost:9000")
    expect(await readFile(file, "utf8")).toBe(config.replace(one, two))
    expect(await qcodeKeys(mocks.home)).toEqual(second)
    await expect(qcodeKeys(mocks.home, { action: "unlink" }, first.activeId)).rejects.toMatchObject({ status: 409 })
    const restored = await qcodeKeys(mocks.home, { action: "select", id: first.activeId }, second.activeId)
    expect(restored).toMatchObject({ linked: true, planId: "plan-b", quota: { fetchedAt: 123 } })
    expect(await readFile(file, "utf8")).toBe(config)
    expect(await readFile(join(mocks.home, "auth.json"), "utf8")).toBe('{"OPENAI_API_KEY":"local-access"}')
    const visible = JSON.stringify([first, second, restored]) + await readFile(vault, "utf8")
    for (const secret of [one, two, token, "local-access"]) expect(visible).not.toContain(secret)
    await expect(qcodeKeys(mocks.home, { action: "forget", id: first.activeId }, first.activeId)).rejects.toMatchObject({ status: 400 })
    await qcodeKeys(mocks.home, { action: "forget", id: second.activeId }, first.activeId)
    await qcodeKeys(mocks.home, { action: "unlink" }, first.activeId)
    expect(await qcodeKeys(mocks.home)).toEqual(first)
  })

  it("keeps a working configuration on duplicate, malformed and rejected credentials", async () => {
    const { activeId } = await qcodeKeys(mocks.home)
    for (const key of [one, "missingPrefix", two + "\nmalformed", token]) {
      await expect(qcodeKeys(mocks.home, { action: "add", key, label: "" }, activeId)).rejects.toThrow()
    }
    await expect(qcodeKeys(mocks.home, { action: "add", key: two, label: two }, activeId)).rejects.toThrow()
    expect(mocks.verify).not.toHaveBeenCalled()
    mocks.verify.mockRejectedValue(new Error(two))
    await expect(qcodeKeys(mocks.home, { action: "add", key: two, label: "" }, activeId)).rejects.not.toThrow(two)
    mocks.quota.mockRejectedValue(new OrchestrationError(400, "Rejected"))
    await expect(qcodeKeys(mocks.home, { action: "token", token }, activeId)).rejects.toThrow("Rejected")
    expect(await readFile(file, "utf8")).toBe(config)
    await expect(readFile(vault)).rejects.toMatchObject({ code: "ENOENT" })
  })

  it("guards against concurrent edits, mismatched profiles and invalid encrypted storage", async () => {
    const { activeId } = await qcodeKeys(mocks.home)
    mocks.verify.mockImplementationOnce(() => writeFile(file, config + "# external edit"))
    await expect(qcodeKeys(mocks.home, { action: "add", key: two, label: "" }, activeId)).rejects.toMatchObject({ status: 409 })
    expect(await readFile(file, "utf8")).toBe(config + "# external edit")
    await writeFile(vault, "unreadable")
    await expect(qcodeKeys(mocks.home)).rejects.toThrow("Cannot access")
    expect(await readFile(vault, "utf8")).toBe("unreadable")
    expect(() => qcodeGateway(config, "another-profile")).toThrow()
    expect(() => qcodeGateway(config.replace("api.qcode.cc", "api.qcode.cc.invalid"), "local-access")).toThrow()
    expect(() => qcodeGateway(config.replace("*qcode_key", two), "local-access")).toThrow()
    expect(() => qcodeGateway(config + "unexpected: *qcode_key\n", "local-access").replace(two)).toThrow()
  })
})
