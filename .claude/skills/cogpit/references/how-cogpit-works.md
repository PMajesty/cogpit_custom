# How Cogpit works

## The pieces

- **Server.** One Cogpit server per machine starts the agent CLIs, reads their
  transcripts and serves the apps. Its port is `$COGPIT_PORT`, else
  `~/.cogpit/port`, else `19384`. Never stop, restart or kill the Cogpit server
  or app from a session: yours runs under it, and a restart stops every session
  that was mid-turn.
- **Apps.** The desktop app, a browser tab (`npx cogpit`) and a phone all show
  the same server, and the user may be on any of them.
- **Agents.** Cogpit reads native history where the CLIs store it. Settings →
  Agents, Ctrl+K → Check agent setup and `GET /api/agent-check` show local
  installation and login status without calling a model.
- **Accounts.** In Settings → Model connections, add a named profile and sign in
  through the agent's CLI. Choose a connection beside the model. Switching
  between native Codex accounts immediately reopens the same idle thread.
  Both profiles share its transcript, including attachments and tool output.
  Logins and permissions stay separate. For other providers, the next message
  starts a native session in the same folder and supplies recent text. Scroll
  up in the same conversation to read earlier messages from the old connection. New chats reuse the last connection selected in a new
  chat unless the folder has a project default. Each connection remembers
  its model and each model remembers its reasoning level on this device.
- **Devices.** One Cogpit can switch between other machines that run Cogpit,
  from the device menu, ⌃⌘1–9 (Ctrl+Alt+1–9) or a two-finger sideways swipe. Machines already
  opened stay loaded, so switching back finds them as they were. Each session
  runs on one machine, and its file paths belong to that machine. Each machine
  keeps its own theme (`GET`/`PUT /api/appearance`), so it looks the same from
  every computer that opens it.

## What the user sees

In the local Windows build, `COGPIT_CODEX_SIDEBAR=1` enables native projects
and pins. Projects → Add project saves a folder without starting a chat.
See `CUSTOMIZATIONS.md` in the source checkout for setup and recovery.

- The compass sets Curiosity per chat. All levels consider what the user
  might find useful. Curious follows clues, Deep revisits the problem and
  tests alternatives, and Max explores unexpected directions. Off restores
  ordinary guidance. Changes work alongside a Goal and do not start a turn.
- Goal changes appear as events. Automatic continuations stay hidden.
  Context shows window overrides and compaction progress.
- In Cogpit QCode, select GPT-6.3 Astra and choose Persistent in the
  reasoning effort menu for an extended turn. This is separate from Goal.
- The sidebar groups workers under their lead. Crew → Reports to opens the
  parent even across filters. A status summary reports progress only.
  [Temporary handoff](sessions.md#temporary-model-handoff) is per chat.
- In a Codex chat, the speed picker sets Subagent speed separately from the
  main response. Inherit uses the parent speed. Standard, Fast and Ultrafast
  depend on the model. The home composer remembers the choice per model and
  account. A chat override applies to new subagents from the next turn.
  The speed preference only applies when delegation is already requested.
- Agents in the chat header lists subagents in the loaded conversation.
  Expand a subagent in the timeline for its task, status and requested speed.
  Recent activity shows messages, tool activity and any provider-supplied
  reasoning summaries. Open chat shows the transcript. Main returns to the parent.
- Users can expand or collapse work, see answers and pending questions,
  and open original attachments from previews. Enter submits a written
  answer and Shift+Enter inserts a line break.
- Restore reverts captured edits. Changes inside dynamic scripts may remain.
- Your replies render as Markdown. Tool activity shows actions in order with any
  published model notes. While working, the latest steps can stay in view; the
  earlier steps, full notes, command output and diffs are expandable. A reply
  does not need to repeat them.
- `![alt](/absolute/path)` shows images and videos inline, and the
  [structured blocks](structure.md) render as cards, and a
  [`cogpit-view` block](views.md) runs as a live page. Enabled Cogpit plugins can
  add their own fenced blocks; their instructions appear in your context while
  they are installed.
- Final replies, questions and approvals notify the user. Background
  continuations and agent-to-agent turns stay quiet. Requests appear above
  the composer until answered.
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
- Desktop **+** opens a general chat. Its arrow offers folders and recent
  chats. Search filters names immediately. **In conversations** searches
  stored text from two characters, with semantic matches when available.
  Archived chats open read-only.
- The desktop rail opens Settings (Ctrl+, on Windows). Drag the divider to
  resize panels. Files retains unsaved edits within the same project.
  Enter opens the first filter result and Escape clears the filter.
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
