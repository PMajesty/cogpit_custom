import { describe, expect, it, vi } from "vitest"
vi.mock("../config", () => ({ getConfig: () => ({ networkAccess: false }), getDataRoot: () => "" }))
import { withinRoot } from "../routes/codex-threads/attachments"

describe("local attachment boundaries", () => {
  it("accepts children but rejects parent traversal and similarly named siblings", () => {
    expect(withinRoot("C:/Users/user/Temp/picture.png", "C:/Users/user")).toBe(true)
    expect(withinRoot("C:/Users/user/../other/picture.png", "C:/Users/user")).toBe(false)
    expect(withinRoot("C:/Users/user-other/picture.png", "C:/Users/user")).toBe(false)
    expect(withinRoot("D:/picture.png", "C:/Users/user")).toBe(false)
  })
})
