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
    expect(screen.getByRole("heading", { name: "Model connections" })).toBeVisible()
    fireEvent.change(await screen.findByRole("textbox", { name: "Account name" }), { target: { value: "  Work  " } })
    fireEvent.click(screen.getByRole("button", { name: "Add CLI profile" }))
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
  expect(screen.getByRole("heading", { name: "Model connections" })).toBeVisible()
  expect(await screen.findByText("Codex · Work")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: /Add CLI profile|Connect QCode Team|Sign in|Retire/ })).not.toBeInTheDocument()
})

it("refreshes the profile's actual sign-in state", async () => {
  const fetch = vi.mocked(authFetch)
  let signedIn = false
  fetch.mockImplementation(async (path) => {
    expect(path).toBe("/api/provider-instances?checkSignIn=1")
    return Response.json({ administer: true, instances: [{ id: "work", agent: "codex", label: "Work", signedIn }] })
  })
  render(<ProviderAccountsSection active defaultAgent="codex" />)
  expect(screen.getByRole("heading", { name: "Model connections" })).toBeVisible()
  expect(await screen.findByText("CLI sign-in profile · Signed out")).toBeInTheDocument()
  signedIn = true
  fireEvent.click(screen.getByRole("button", { name: "Check sign-in" }))
  expect(await screen.findByText("CLI sign-in profile · Signed in")).toBeInTheDocument()
})

it("validates and saves a team connection in one action without keeping the key in the form", async () => {
  const fetch = vi.mocked(authFetch)
  const created = { id: "team-work", agent: "codex", label: "e-fixture.qcode.cc", provider: "qcode", teamHost: "e-fixture.qcode.cc" }
  let saved = false
  fetch.mockImplementation(async (_url, init) => {
    if (init?.method !== "POST") return Response.json({ administer: true, instances: saved ? [created] : [] })
    expect(JSON.parse(String(init.body))).toMatchObject({ action: "create", agent: "codex", qcodeTeam: { host: created.teamHost, key: "cr_syntheticTeamKey" } })
    saved = true
    return Response.json({ instance: created }, { status: 201 })
  })
  render(<ProviderAccountsSection active defaultAgent="codex" />)
  fireEvent.click(await screen.findByRole("button", { name: "Connect QCode Team" }))
  expect(screen.getByRole("button", { name: "Check and save" })).toBeDisabled()
  fireEvent.change(screen.getByLabelText("Team hostname"), { target: { value: created.teamHost } })
  fireEvent.change(screen.getByLabelText("Team API key"), { target: { value: "cr_syntheticTeamKey" } })
  fireEvent.click(screen.getByRole("button", { name: "Check and save" }))
  expect(await screen.findByText("Codex · QCode / e-fixture.qcode.cc")).toBeVisible()
  expect(screen.queryByLabelText("Team API key")).not.toBeInTheDocument()
})
