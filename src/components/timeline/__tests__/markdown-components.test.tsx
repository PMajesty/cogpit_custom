import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import ReactMarkdown from "react-markdown"
import { authUrl, jsonFetch } from "@/lib/auth"
import { MessageMarkdown, markdownComponents, markdownPlugins, parseLocalFileHref, preprocessMediaPaths } from "../markdown-components"
import { __resetCapabilitiesForTest, setMe } from "@/lib/capabilities"
import { NO_CAPABILITIES } from "../../../../shared/contracts/identity"

it("matches Markdown output for ordinary prose and for text that needs its parser", () => {
  for (const text of [
    "Привет, мир!  ", "Next step: run it (twice).", "Cafe\u0301 — готово…", "Hello\nworld",
    "Hello www.example.org.", "Mail a@example.org", "Hi **there**", "Hello &amp; goodbye",
    "1. item", "    code", "First\n\nSecond", "这是一个句子", "Hello\u00a0", "See [file](/a.txt)",
  ]) {
    const view = render(<ReactMarkdown components={markdownComponents} remarkPlugins={markdownPlugins}>{text}</ReactMarkdown>)
    const parsed = view.container.innerHTML
    view.rerender(<MessageMarkdown>{text}</MessageMarkdown>)
    expect(view.container.innerHTML, text).toBe(parsed)
    view.unmount()
  }
})

vi.mock("@/lib/auth", () => ({
  jsonFetch: vi.fn().mockResolvedValue({ ok: true }),
  // Identity by default; real authUrl applies the device prefix + token.
  authUrl: vi.fn((url: string) => url),
}))

const mockedAuthUrl = vi.mocked(authUrl)

it.each(["[!CURIOUS] ", "*Curious* · "])("highlights only the marked assistant paragraph (%s)", key => {
  const text = `${key}Проверю **архив**.\n\nПродолжаю.\n\n> ${key}Цитата\n\n\`\`\`txt\n${key}Пример\n\`\`\``
  const view = render(<MessageMarkdown assistant>{text}</MessageMarkdown>)
  const note = screen.getByRole("note")
  expect(note.textContent).toBe("CuriousПроверю архив.")
  expect(note.querySelector("strong")?.textContent).toBe("архив")
  view.rerender(<MessageMarkdown>{text}</MessageMarkdown>)
  expect(screen.queryByRole("note")).toBeNull()
})

afterEach(() => __resetCapabilitiesForTest())

describe("markdown file links", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("renders a document citation in a table as a short local file link", () => {
    const path = "C:/Project/Документы/Анкета #5 (весна).docx"
    render(<MessageMarkdown>{[
      "| Document | Reviewer |",
      "| --- | --- |",
      '| **Questionnaire** :codex-file-citation{path="' + path + '" purpose="source"} | Alex |',
    ].join("\n")}</MessageMarkdown>)

    const link = screen.getByRole("link", { name: "Анкета #5 (весна).docx" })
    expect(link.closest("td")).toHaveTextContent("Questionnaire Анкета #5 (весна).docx")
    expect(screen.getByRole("cell", { name: "Alex" })).toBeVisible()
    expect(screen.queryByText(/codex-file-citation/)).not.toBeInTheDocument()
    fireEvent.click(link)
    expect(jsonFetch).toHaveBeenCalledWith("/api/open-in-editor", {
      path, mode: "file", line: undefined, column: undefined,
    })
  })

  it("keeps local paths literal and supports citations with line references", () => {
    const path = "/work/__docs__/50%_[review].md"
    render(<MessageMarkdown>{':codex-file-citation[codex-file-citation]{line_range_start=2 path="' + path + '"}'}</MessageMarkdown>)
    fireEvent.click(screen.getByRole("link", { name: "50%_[review].md" }))
    expect(jsonFetch).toHaveBeenCalledWith("/api/open-in-editor", {
      path, mode: "file", line: 2, column: undefined,
    })
  })

  it("keeps citation examples literal in code and ordinary link labels", () => {
    const raw = ':codex-file-citation{path="/work/report.docx" purpose="output"}'
    const tick = String.fromCharCode(96)
    const { container } = render(<MessageMarkdown>{[
      tick + raw + tick,
      "",
      "[Syntax " + raw + "](https://example.com)",
      "",
      tick.repeat(3) + "text",
      raw,
      tick.repeat(3),
    ].join("\n")}</MessageMarkdown>)
    expect(container.querySelector("code")).toHaveTextContent(raw)
    expect(screen.getByRole("link", { name: "Syntax " + raw })).toHaveAttribute("href", "https://example.com")
    expect(container.querySelector("a a")).toBeNull()
  })

  it("keeps an absolute citation readable for members without opening the host file", () => {
    setMe({
      authenticated: true,
      edition: "team",
      user: { id: "u_member", username: "member", displayName: "Member" },
      capabilities: NO_CAPABILITIES,
    })
    render(<MessageMarkdown>{':codex-file-citation{path="/work/report.docx" purpose="source"}'}</MessageMarkdown>)
    expect(screen.getByText("report.docx")).toBeVisible()
    expect(screen.queryByRole("link")).not.toBeInTheDocument()
    expect(jsonFetch).not.toHaveBeenCalled()
  })

  it("parses encoded absolute paths and editor locations", () => {
    expect(parseLocalFileHref("/Users/me/My%20Project/src/app.ts:42:7")).toEqual({
      path: "/Users/me/My Project/src/app.ts",
      line: 42,
      column: 7,
    })
    expect(parseLocalFileHref("/Users/me/project/src/app.ts#L12C3")).toEqual({
      path: "/Users/me/project/src/app.ts",
      line: 12,
      column: 3,
    })
  })

  it("parses Windows paths, including the /C:/ form markdown links arrive in", () => {
    expect(parseLocalFileHref(String.raw`C:\repo\src\app.ts:42`)).toEqual({
      path: String.raw`C:\repo\src\app.ts`,
      line: 42,
      column: undefined,
    })
    expect(parseLocalFileHref("/C:%5Crepo%5Csrc%5Capp.ts#L3")).toEqual({
      path: String.raw`C:\repo\src\app.ts`,
      line: 3,
      column: undefined,
    })
  })

  it("does not treat web URLs as local files", () => {
    expect(parseLocalFileHref("https://example.com/src/app.ts:42")).toBeNull()
  })

  it("opens an absolute markdown file link in the configured editor", () => {
    render(
      <ReactMarkdown components={markdownComponents}>
        {"[Open app.ts](/Users/me/My%20Project/src/app.ts:42:7)"}
      </ReactMarkdown>,
    )

    fireEvent.click(screen.getByRole("link", { name: "Open app.ts" }))

    expect(jsonFetch).toHaveBeenCalledWith("/api/open-in-editor", {
      path: "/Users/me/My Project/src/app.ts",
      mode: "file",
      line: 42,
      column: 7,
    })
  })

  it("continues opening web links in the browser", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null)
    render(
      <ReactMarkdown components={markdownComponents}>
        {"[Open docs](https://example.com/docs)"}
      </ReactMarkdown>,
    )

    fireEvent.click(screen.getByRole("link", { name: "Open docs" }))

    expect(open).toHaveBeenCalledWith("https://example.com/docs", "_blank", "noopener,noreferrer")
    expect(jsonFetch).not.toHaveBeenCalled()
    open.mockRestore()
  })

  it("renders local file paths without a dead editor link for members", () => {
    setMe({
      authenticated: true,
      edition: "team",
      user: { id: "u_member", username: "member", displayName: "Member" },
      capabilities: NO_CAPABILITIES,
    })
    render(
      <ReactMarkdown components={markdownComponents}>
        {"[Open app.ts](/Users/me/project/app.ts)"}
      </ReactMarkdown>,
    )

    expect(screen.queryByRole("link", { name: "Open app.ts" })).not.toBeInTheDocument()
    expect(screen.getByText("Open app.ts")).toBeInTheDocument()
    expect(jsonFetch).not.toHaveBeenCalled()
  })
})

describe("markdown images", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedAuthUrl.mockImplementation((url: string) => url)
  })

  it("routes local image paths through authUrl (device prefix + token)", () => {
    render(
      <ReactMarkdown components={markdownComponents}>
        {"![shot](/tmp/screenshot.png)"}
      </ReactMarkdown>,
    )

    const img = screen.getByRole("img", { name: "shot" }) as HTMLImageElement
    // authUrl wraps the /api/local-file proxy URL.
    expect(mockedAuthUrl).toHaveBeenCalledWith(
      "/api/local-file?path=%2Ftmp%2Fscreenshot.png"
    )
    expect(img.getAttribute("src")).toBe(
      "/api/local-file?path=%2Ftmp%2Fscreenshot.png"
    )
  })

  it.each([
    ["a Windows path", String.raw`![shot](C:\Users\me\shot.png)`, String.raw`C:\Users\me\shot.png`],
    ["a Windows path with forward slashes", "![shot](C:/Users/me/shot.png)", "C:/Users/me/shot.png"],
    ["a Windows path with spaces", String.raw`![shot](<C:\Users\John Doe\shot.png>)`, String.raw`C:\Users\John Doe\shot.png`],
    ["a Windows file URL", "![shot](file:///C:/Users/me/shot.png)", "C:/Users/me/shot.png"],
    ["a POSIX file URL", "![shot](file:///tmp/my%20shot.png)", "/tmp/my shot.png"],
    ["a POSIX path with spaces", "![shot](</tmp/my shot.png>)", "/tmp/my shot.png"],
  ])("routes %s through the local file proxy", (_label, markdown, path) => {
    render(
      <ReactMarkdown components={markdownComponents} remarkPlugins={markdownPlugins}>
        {markdown}
      </ReactMarkdown>,
    )

    const img = screen.getByRole("img", { name: "shot" }) as HTMLImageElement
    expect(img.getAttribute("src")).toBe(`/api/local-file?path=${encodeURIComponent(path)}`)
  })

  it("does not request a local image proxy for members", () => {
    setMe({
      authenticated: true,
      edition: "team",
      user: { id: "u_member", username: "member", displayName: "Member" },
      capabilities: NO_CAPABILITIES,
    })
    render(
      <ReactMarkdown components={markdownComponents}>
        {"![shot](/tmp/screenshot.png)"}
      </ReactMarkdown>,
    )

    expect(screen.queryByRole("img", { name: "shot" })).not.toBeInTheDocument()
    expect(screen.getByText("shot")).toBeInTheDocument()
    expect(mockedAuthUrl).not.toHaveBeenCalled()
  })

  it("does not route external/data image URLs through authUrl (no token leak)", () => {
    render(
      <ReactMarkdown components={markdownComponents}>
        {"![remote](https://cdn.example.com/pic.png)"}
      </ReactMarkdown>,
    )

    const img = screen.getByRole("img", { name: "remote" }) as HTMLImageElement
    expect(mockedAuthUrl).not.toHaveBeenCalled()
    expect(img.getAttribute("src")).toBe("https://cdn.example.com/pic.png")
  })

  it("replaces a failed image with readable fallback text", () => {
    render(
      <ReactMarkdown components={markdownComponents}>
        {"![missing diagram](/tmp/missing.png)"}
      </ReactMarkdown>,
    )

    fireEvent.error(screen.getByRole("img", { name: "missing diagram" }))

    expect(screen.queryByRole("img", { name: "missing diagram" })).not.toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("Image unavailable: missing diagram")
  })

  it("opens markdown images in the shared contained viewer", () => {
    render(
      <ReactMarkdown components={markdownComponents}>
        {"![architecture](https://cdn.example.com/architecture.png)"}
      </ReactMarkdown>,
    )

    fireEvent.click(screen.getByRole("button", { name: "Open architecture" }))

    expect(screen.getByRole("dialog", { name: "Image viewer" })).toBeInTheDocument()
    expect(screen.getByRole("img", { name: "architecture" })).toBeInTheDocument()
  })
})

describe("markdown videos", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedAuthUrl.mockImplementation((url: string) => url)
  })

  it("renders a local video path as an inline player through the proxy", () => {
    const { container } = render(
      <ReactMarkdown components={markdownComponents}>
        {"![checkout flow](/tmp/checkout.mp4)"}
      </ReactMarkdown>,
    )

    const video = container.querySelector("video")
    expect(video).not.toBeNull()
    expect(video).toHaveAttribute("src", "/api/local-file?path=%2Ftmp%2Fcheckout.mp4")
    expect(video).toHaveAttribute("controls")
    expect(video).toHaveAttribute("aria-label", "checkout flow")
    expect(mockedAuthUrl).toHaveBeenCalledWith("/api/local-file?path=%2Ftmp%2Fcheckout.mp4")
    expect(screen.queryByRole("img")).not.toBeInTheDocument()
  })

  it("does not route external video URLs through authUrl", () => {
    const { container } = render(
      <ReactMarkdown components={markdownComponents}>
        {"![demo](https://cdn.example.com/demo.webm)"}
      </ReactMarkdown>,
    )

    expect(container.querySelector("video")).toHaveAttribute("src", "https://cdn.example.com/demo.webm")
    expect(mockedAuthUrl).not.toHaveBeenCalled()
  })

  it("does not request a local video for members", () => {
    setMe({
      authenticated: true,
      edition: "team",
      user: { id: "u_member", username: "member", displayName: "Member" },
      capabilities: NO_CAPABILITIES,
    })
    const { container } = render(
      <ReactMarkdown components={markdownComponents}>
        {"![checkout flow](/tmp/checkout.mp4)"}
      </ReactMarkdown>,
    )

    expect(container.querySelector("video")).toBeNull()
    expect(screen.getByText("checkout flow")).toBeInTheDocument()
    expect(mockedAuthUrl).not.toHaveBeenCalled()
  })

  it("replaces a failed video with readable fallback text", () => {
    const { container } = render(
      <ReactMarkdown components={markdownComponents}>
        {"![missing clip](/tmp/missing.mov)"}
      </ReactMarkdown>,
    )

    fireEvent.error(container.querySelector("video") as HTMLVideoElement)

    expect(container.querySelector("video")).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent("Video unavailable: missing clip")
  })
})

describe("preprocessMediaPaths", () => {
  it("promotes bare image and video paths on their own line to markdown media", () => {
    expect(preprocessMediaPaths("Result:\n/tmp/shot.PNG\n  /tmp/run.mp4  \nnot /tmp/inline.mp4 here")).toBe(
      "Result:\n![/tmp/shot.PNG](/tmp/shot.PNG)\n  ![/tmp/run.mp4](/tmp/run.mp4)\nnot /tmp/inline.mp4 here",
    )
  })

  it("promotes bare Windows media paths", () => {
    expect(preprocessMediaPaths(String.raw`C:\Users\me\shot.png`)).toBe(
      String.raw`![C:\Users\me\shot.png](C:\Users\me\shot.png)`,
    )
  })

  it("leaves paths that are already markdown or have other extensions alone", () => {
    const text = "![x](/tmp/a.png)\n/tmp/notes.md\n/tmp/archive.zip"
    expect(preprocessMediaPaths(text)).toBe(text)
  })
})

it("offers the native menu for local links, images and videos", () => {
  const showActions = vi.fn()
  window.cogpitFiles = { showActions }
  try {
    render(<MessageMarkdown>{"[Report](<C:/Тест/report 1.pdf:12>)\n\n![Photo](/tmp/photo.jpg)\n\n![Clip](/tmp/clip.mp4)\n\n[Web](https://example.com)"}</MessageMarkdown>)
    const menus = screen.getAllByRole("button", { name: /^Действия с файлом/ })
    expect(menus).toHaveLength(3)
    menus.forEach(button => fireEvent.click(button))
    expect(showActions.mock.calls).toEqual([["C:/Тест/report 1.pdf"], ["/tmp/photo.jpg"], ["/tmp/clip.mp4"]])
  } finally {
    delete window.cogpitFiles
  }
})
