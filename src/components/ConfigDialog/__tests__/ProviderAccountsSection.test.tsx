import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { authFetch } from "@/lib/auth"
import { registerSignInRunner } from "@/lib/agents/signIn"
import { ProviderAccountsSection } from "../ProviderAccountsSection"

vi.mock("@/lib/auth", async (original) => ({ ...await original<typeof import("@/lib/auth")>(), authFetch: vi.fn() }))
afterEach(() => vi.resetAllMocks())

it("adds a named account and signs in to that profile", async () => {
  const fetch = vi.mocked(authFetch)
  let added = false
  fetch.mockImplementation(async (_url, init) => {
    if (init?.method === "POST") {
      expect(JSON.parse(String(init.body))).toEqual({ action: "create", agent: "codex", label: "Work" })
      added = true
      return Response.json({}, { status: 201 })
    }
    return Response.json({ administer: true, instances: added ? [{ id: "work", agent: "codex", label: "Work", setupCommand: "codex login" }] : [] })
  })
  const run = vi.fn()
  const unregister = registerSignInRunner(run)
  const close = vi.fn()
  try {
    render(<ProviderAccountsSection active defaultAgent="codex" onSignInStarted={close} />)
    expect(screen.getByRole("heading", { name: "Profiles" })).toBeVisible()
    fireEvent.change(await screen.findByRole("textbox", { name: "Account name" }), { target: { value: "  Work  " } })
    fireEvent.click(screen.getByRole("button", { name: "Add account" }))
    fireEvent.click(await screen.findByRole("button", { name: "Sign in to Work" }))
    expect(run).toHaveBeenCalledExactlyOnceWith({ target: { kind: "codex", instanceId: "work" }, name: "Sign in to Codex" })
    expect(close).toHaveBeenCalledOnce()
  } finally {
    unregister()
  }
})

it("shows accounts without management actions to a non-administrator", async () => {
  vi.mocked(authFetch).mockResolvedValue(Response.json({
    administer: false,
    instances: [{ id: "work", agent: "codex", label: "Work" }],
  }))
  render(<ProviderAccountsSection active defaultAgent="codex" />)
  expect(screen.getByRole("heading", { name: "Profiles" })).toBeVisible()
  expect(await screen.findByText("Work")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: /Add account|Sign in|Retire/ })).not.toBeInTheDocument()
})

it("refreshes the profile's actual sign-in state", async () => {
  const fetch = vi.mocked(authFetch)
  let signedIn = false
  fetch.mockImplementation(async (path) => {
    expect(path).toBe("/api/provider-instances?checkSignIn=1")
    return Response.json({ administer: true, instances: [{ id: "work", agent: "codex", label: "Work", signedIn }] })
  })
  render(<ProviderAccountsSection active defaultAgent="codex" />)
  expect(screen.getByRole("heading", { name: "Profiles" })).toBeVisible()
  expect(await screen.findByText("Codex · Signed out")).toBeInTheDocument()
  signedIn = true
  fireEvent.click(screen.getByRole("button", { name: "Check sign-in" }))
  expect(await screen.findByText("Codex · Signed in")).toBeInTheDocument()
})
