# How Cogpit works

## The pieces

- **Server.** One Cogpit server per machine starts the agent CLIs, reads their
  transcripts and serves the apps. Its port is `$COGPIT_PORT`, else
  `~/.cogpit/port`, else `19384`. Never stop, restart or kill the Cogpit server
  or app from a session: yours runs under it, and a restart stops every session
  that was mid-turn.
- **Apps.** The desktop app, a browser tab (`npx cogpit`) and a phone all show
  the same server, and the user may be on any of them.
- **Agents.** Claude Code, Codex and GitHub Copilot CLI, each with the user's
  own login. Transcripts stay where each CLI writes them (`~/.claude/projects`,
  `~/.codex/sessions`, `~/.copilot/session-state`); Cogpit reads them in place.
  When one is missing or signed out, point the user at Settings → Agents or
  ⌘K → "Check agent setup", which show each CLI's state and the command that
  fixes it. `GET /api/agent-check` returns the same as JSON, read from local
  state without calling a model.
- **Accounts.** In Settings → Agent accounts, add a named profile and sign in
  through the agent's CLI. Each profile keeps its own login, settings and
  history. The profile's sign-in status refreshes when you open Settings or
  use Check sign-in. Cogpit remembers your last account choice for each agent
  and machine in this app, including an explicit switch back to the CLI login.
  New chats reuse that choice. Existing chats keep their own accounts.
  Every account has the same supported features. The historical `default`
  identifier addresses the existing CLI login; it is not a privileged account.
  Automatic handoff, model restoration and notifications follow the chat's
  owning account. Code Mode and config-backup recovery also use that account's
  executable and home.
  Click the desktop Codex usage meter to pick an account. In an open chat the
  meter switches an idle Codex thread directly, keeping its full native history.
  The chat composer also shows its account picker. A successful switch remembers
  the selected account for future chats. Other existing chats keep their account.
- **Devices.** One Cogpit can switch between other machines that run Cogpit,
  from the device menu, ⌃⌘1–9 (Ctrl+Alt+1–9) or a two-finger sideways swipe. Machines already
  opened stay loaded, so switching back finds them as they were. Each session
  runs on one machine, and its file paths belong to that machine. Each machine
  keeps its own theme (`GET`/`PUT /api/appearance`), so it looks the same from
  every computer that opens it.

## What the user sees

With `COGPIT_CODEX_SIDEBAR=1`, the local custom build uses native Codex
projects/pins, muted sent bubbles and labeled cross-chat deliveries.
Projects → Add project opens a folder picker and saves the chosen folder in the
sidebar without starting a chat. The picker can also create a new folder.
Crew workers appear under the chat that started them. The Crew panel names its
lead chat, and each worker has a Reports to link to its parent, including when
filters hide that parent. Agent status summary is an agent-maintained snapshot
of a crew's work; it names its owner and update time and does not control execution.
Managed chats on every account support automatic model handoff with
independent settings and restoration; switching a worker does not switch its parent.
A first handoff asks the temporary model to finish the current segment and checks.
A repeat within five minutes of the last confirmed handoff in that chat asks it
to finish and verify the whole current subtask, using commentary for intermediate
progress. The repeat window survives ordinary turns and receipt recovery, expires
after five minutes without a confirmed handoff, and does not change model restoration.
Restore only reverts captured file changes; edits inside dynamic scripts may
remain. Paths and errors wrap or scroll within the restore confirmation.
The Curious button in the chat composer toggles an ongoing exploration preference for that chat. It works alongside a Goal and does not start a turn.
Automatic goal-continuation prompts are hidden; goal changes appear as expandable
session events without internal tags. Compaction has a persistent composer
indicator, and supported context-window overrides have their own picker.
Work after a reader's mid-turn follow-up starts expanded, and the reader can
collapse each section independently. The agent's written updates, answers, and pending questions
stay visible. In a written answer, Enter submits and Shift+Enter adds a line.
Native screenshot
attachments, including images sent during a running turn, use lazy previews
and open their originals on click.
Cogpit sends a "Ready for your input" notification after a final reply when the
chat is ready for you. Agent-to-agent turns and automatic continuations stay
quiet. Questions and approvals still notify you. See `CUSTOMIZATIONS.md` in the
source checkout for the local setup and its limits.

- Your replies render as Markdown. Your tool calls, command output and diffs
  appear in the timeline under each turn, so a reply does not need to repeat
  them.
- `![alt](/absolute/path)` shows images and videos inline, and the
  [structured blocks](structure.md) render as cards, and a
  [`cogpit-view` block](views.md) runs as a live page. Enabled Cogpit plugins can
  add their own fenced blocks; their instructions appear in your context while
  they are installed.
- Finishing a turn, or asking through your CLI's own question and approval
  tools, notifies the user, and pushes to their phone when they set that up.
  Those questions appear above the composer until answered.
- The user can send messages while you work. Depending on the agent, a message
  joins your running turn or waits for it to end.
- The Library panel keeps what your replies share, per session, project or
  everywhere: images and videos you show with `![alt](/absolute/path)`, links,
  absolute-path links to documents (reports, PDFs, HTML, Markdown, CSV) and
  views. It copies local media and documents into `~/.cogpit/library`, so a
  screenshot under `/tmp` outlives a reboot. Code blocks, inline code and
  `file:line` references are not collected. To keep something for the user,
  link it in your reply.
- Panels beside the chat show the files you changed per turn, git worktrees,
  terminals and project scripts, the [Browser panel](browser.md), and
  integrations such as GitHub pull requests, ClickUp, Vercel and Cloudflare.
  Select terminal text and use Copy selection, Ctrl+C on Windows or Linux,
  or Cmd+C on macOS. Ctrl+C still interrupts a process when no text is selected.
- On desktop, the **+** button in the project sidebar opens a general chat. Its arrow opens folder and recent-chat choices. Type in **Search chats** to filter the sidebar. Project folders can be collapsed or expanded together.
- The desktop rail labels the workspace panels. Dragging its divider remembers the split. Hiding Files in the same project keeps the open editor and its unsaved text. In Files, Enter in a filter opens the first matching file, and Escape clears the filter. Settings opens directly from the rail or Ctrl+, on Windows and remembers the last section. Agent accounts lists the profiles on this machine.
- Search in the sidebar and in a
  project’s dashboard filters session names immediately.
  With at least two characters, **In conversations** also finds stored conversation
  text. Select a snippet to open its turn; archived text opens read-only. Meaning
  matches have a small marker. Without embeddings, keyword matches still work.
  Older devices may show only the session list.
- Sessions you start with `cogpit-session` are linked to yours and appear as
  your crew.

The Codex access picker labels the local hook profile **Full access · Auto-approve hook**. The composer shows **Auto-approve hook** while it is selected. It uses on-request approvals with automatic review as fallback. **Full access · Never ask** skips approval requests. When the local Cogpit configuration sets `preferApprovalHook` to true, new Codex chats start with the hook profile.

## Where Cogpit keeps things

| Path | Contents |
| --- | --- |
| `~/.cogpit/bin` | `cogpit-session` and the `agent-browser` shim, rewritten on every start |
| `~/.cogpit/browser` | Browser profiles and their logins |
| `~/.cogpit/workspaces` | Worktrees for tasks other devices sent to this one |
| `~/.cogpit/views` | [Interactive views](views.md): each view's source and built versions |
| `~/.cogpit/library` | The Library: what replies shared, and its copies of shared local files |
| `~/.cogpit/notifications.json` | The notification inbox |
| `~/.cogpit/port` | Port of the running server |

Do not edit these by hand; Cogpit owns them.

## The local API

Prefer the CLIs: `cogpit-session` for sessions and devices
([sessions.md](sessions.md)), `cogpit-memory` for history
([memory.md](memory.md)) and `agent-browser` for browsers
([browser.md](browser.md)). They wrap the server's HTTP API at
`http://localhost:$PORT/api/`. `cogpit-session help` lists every command.
