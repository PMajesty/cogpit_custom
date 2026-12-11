# Cogpit Custom

An unofficial, local Windows customization of [Cogpit v3.8.2](https://github.com/gentritbiba/cogpit/tree/v3.8.2), retaining the upstream MIT license and history. This repository contains source and generic setup helpers. It contains no account credentials, chat transcripts, native database, personal sidebar preferences, screenshots, or packaged application binaries.

## Current changes

- New chats remember the last explicitly selected profile per agent and machine, including a manual switch back to the CLI login. The account picker in an existing Codex chat switches that thread and remembers the selection for new chats. Other existing chats keep their own profiles. The native sidebar reads each account’s index independently.

- The desktop workspace keeps chats reachable from Mission Control and labels the panel rail. New chat and Settings open in one click. The file panel remembers its split, accepts Enter on a filter result, and keeps the editor when toggled in the same project. Compact chat controls respond to the width of the conversation when another panel opens. Goal details expand above the composer. The session inventory checks the named account that owns each running turn.

- Compact sidebar with pinned chats, collapsible project folders, native Codex names, and a separate archived-history view. Canonical thread IDs and continuation aliases resolve to the current native rollout. The native SQLite database is opened read-only.
- **Projects → Add project** saves an existing folder or a folder created in the picker without starting a chat. Existing pins and project labels are retained, and adding the same folder again does not duplicate it.
- Crew relationships follow current chat continuations. The sidebar groups workers under their parent, keeps known owner names across project filters, and shows readable task titles and live crew counts. The Crew panel names the lead chat and gives each worker a Reports to link. Agent status summaries identify their owner, update time and purpose.
- Restore resolves literal constants in a script's first patch and ignores patch examples and unresolved JavaScript expressions instead of inventing file paths such as `${root}/file.ts`. Changes whose paths or content depend on executing a script are not reconstructed. Long restore paths and errors stay inside the confirmation dialog.
- Explicit Working / Waiting / Idle badges. Native navigation reads the running thread and pending input directly; stopped chats no longer inherit a stale Thinking label from their transcript. Continuation files share the canonical thread's current activity.
- A separate response-speed picker exposes the selected model's advertised tiers, including Ultrafast when available. The exact tier survives session settings and temporary model handoffs; legacy Fast settings remain supported.
- Stop shows acknowledgement progress and real request errors, cancels queued messages, and interrupts the active turn before waiting for a model handoff to settle. A late handoff acknowledgement is interrupted too.
- Token-overlay resets preserve the running-turn indicator during steering and automatic continuations. Session lookup follows the latest continuation while keeping real forks distinct.
- Darker sent-message bubbles, distinct cross-chat agent cards, readable asynchronous question replies, and hidden automatic goal-continuation prompts. Underlying transcript records are retained.
- Tool disclosures remain under the reader's control. The latest answer and pending questions stay visible; status refreshes do not automatically expand and collapse old work. Cold long chats get a short layout-settling screen. Existing row and block virtualization remains enabled.
- Failure badges use reported tool outcomes rather than guessing from printed source. Failed multi-file patches count once per operation. A single `rg` search returning exit code 1 displays **No matches**; real patch errors, test failures and command errors remain visible.
- Turn completion is retained in notification history without repeatedly asking for input. Actual pending questions, permissions and plans announce once per request, including an in-app toast for the focused chat. Confirmed delivered messages show Sent while their transcript catches up; delivered steering messages leave the queue.
- Native attached image files become fixed-size, lazy thumbnails with click-to-open originals. Previews are capped at 512 pixels, decoded one at a time, cached on disk, and loaded independently of transcript length. Attachments are copied on first view so Temp cleanup does not remove that saved preview. Files already missing before first view cannot be recovered. The local image route rejects non-image paths, traversal outside owner/project roots, cross-site requests, and network-sharing mode. Large or unsupported images show an unavailable placeholder.
- Custom-mode automatic application updates are paused to avoid overwriting the local changes.

The Codex access picker distinguishes **Full access · Auto-approve hook** from **Full access · Never ask**. Set `preferApprovalHook` to true in `config.local.json` to prefer the reviewed hook for new Codex chats. Each Codex account needs its own trusted hook registration.

## Local configuration

Install and sign in to Codex CLI normally. Reuse its existing `CODEX_HOME`; no auth files need to be copied into this repository.
Settings → Agent accounts can add separate signed-in profiles. A custom Codex wrapper must honor an explicitly supplied `CODEX_HOME` so named profiles use their own login and history.

The custom mode is enabled with `COGPIT_CODEX_SIDEBAR=1`. Put a **local, untracked** `codex-sidebar.json` in Cogpit's data root (the desktop app uses `%APPDATA%/cogpit`):

```json
{
  "projects": [{ "label": "Example", "path": "C:\\Projects\\Example" }],
  "pinned": []
}
```

`pinned` holds native Codex thread UUIDs. The adapter currently expects the native `state_5.sqlite` schema and a local Windows session store. It is not a bidirectional sidebar migration or a replacement for Codex archives.

Install Pillow in your Python environment. The helper [scripts/custom/Launch-Cogpit.ps1](scripts/custom/Launch-Cogpit.ps1) installs the thumbnail script into `%LOCALAPPDATA%/Cogpit` and sets the process-local proxy and Python configuration. It does not change Windows proxy settings or global environment variables:

```powershell
./scripts/custom/Launch-Cogpit.ps1 -ProxyUri http://127.0.0.1:2080 -PythonExecutable C:/Python314/python.exe
```

Use `-ProxyUri ''` without a proxy, or supply your own address. Existing local Codex wrappers can remain under `%LOCALAPPDATA%/Cogpit/bin`. Desktop-only Codex plugins may need disabling for CLI invocations; do not overwrite the shared Codex configuration to do that.

## Build and recovery

Follow the upstream [development guide](docs/development.md) for a full build. The local installation was tested as an overlay on the official Windows v3.8.2 application, reusing its bundled Rust core:

```powershell
bun install --ignore-scripts --frozen-lockfile
bun run build:generated
bun x tsc --noEmit --pretty false -p tsconfig.app.prod.json
bun x tsc --noEmit --pretty false -p tsconfig.node.prod.json
bun x electron-vite build
node scripts/custom/package-windows.mjs 'C:/path/to/stock/app.asar'
```

The last command writes `artifacts/custom-build/custom-app.asar` and preserves a stock backup beside it. Close Cogpit after its owned sessions finish, then replace the installed `resources/app.asar` with that file. Start through the proxy-aware launcher. To revert, close Cogpit and restore the stock backup. Keep the application profile and native Codex data in place.

For a staged local update, place the reviewed package at
`%LOCALAPPDATA%/Cogpit/pending-update/app.asar`, with `pending.json` containing
its `sha256` and the installed package's `previousSha256`. The launcher applies
it on a launch after Cogpit exits, checks both hashes, replaces the package
atomically and retains the previous package beside it. It preserves an
installation that changed after staging. No background updater stops active chats.

This is a source snapshot, not an installer release. The upstream release/update configuration and license remain upstream's; do not publish upstream-branded installers from this branch without reviewing that configuration.

## Validation and known limits

Dark themes use a lighter charcoal canvas and distinct sent-message surfaces.
The desktop header reserves a continuous drag strip while keeping its buttons
interactive. Native goal status sends render as session events; automatic goal
continuations stay hidden. A persistent composer banner reports compaction until
the native completion event. The context-window picker beside the model controls
offers Default, 270k, 500k and 1M; these are requested overrides, subject to the
model's actual limits. Mid-turn images use the existing lazy, size-reserving
previews, and accepted mid-turn messages replace their temporary Sent cards.

Native Codex chats now support temporary model handoffs from a live assistant
`TASK_REFUSED` prefix to GPT-6.1 Sol. A compact two-arrow indicator beside the
composer controls exposes status and the per-chat actions on demand. Confirmed
switches and returns raise one notification each, using a short in-app toast
for the focused chat and desktop notifications elsewhere. The preferred model is restored for
the next turn; active-turn overrides and native future defaults are separate.
A confirmed handoff followed by another in the same chat within five minutes
uses an extended instruction: complete the current subtask and related checks,
resolve errors, and report intermediate progress without ending the turn early.
The first handoff keeps the original short instruction. Timing is stored in the
receipt independently of the consecutive-attempt guard, survives recovery, and
expires after five minutes without a confirmed handoff. This changes the prompt,
not the temporary model's lifetime or the conditions for restoring the preferred model.
The implementation needs Codex 0.172.0's experimental turn-settings API and
enables its `step_model_switching` feature for the controlled thread. Unsupported
or rejected requests are shown as errors rather than silently retried.

Managed crew chats support the same automatic handoff as standalone chats, with
their own preferred model, enable switch and recovery receipt. A worker's switch
does not change its parent's model. The prefix matcher does not scan history, tool output or other chats. No model
classifier runs, no transcript or workspace rollback occurs, and no safety or
permission instructions are removed. A handoff receipt prevents blind retries
after uncertain submission. Three consecutive automatic handoffs stop routing
until user input. Native attached subagents and legacy `codex exec` sessions are excluded.
Every signed-in Codex account supports the same automatic handoff controls.
The historical `default` identifier only addresses the existing CLI login; it
confers no feature privileges. Account workers share the UI server's settings
store under account-qualified keys, including handoff receipts and recovery.
Worker notifications return through the server with account-qualified links.
Terminal Code Mode also uses each selected account's executable and home.
Config-backup recovery is dispatched to the account worker that reported the
failed start and remains limited to that account's own reported backup.
A model-picker change updates future native goal turns and the
restoration target without interrupting the current temporary segment.

To run the native loopback contract tests, set `COGPIT_NATIVE_CODEX` to the
installed native Codex executable and run
`bun x vitest run server/__tests__/agents/codexHandoff.native.test.ts`.
The fixture isolates CODEX_HOME and uses a local model endpoint; no model tokens
are purchased. Ordinary unit tests do not require a Codex installation.

The focused regression suites and the separate memory-package suite pass on
Windows. Typechecks, lint, agent-vocabulary and dependency-architecture checks
pass. Full-suite runs under a standard Windows account encounter fixtures
requiring symlink privileges and SQLite cleanup file locks; those full runs
are not wholly green. Local tests and builds are restricted to half of the
host's logical processors. Native sidebar, attachment and message parsing
helpers live in their agent-specific layers.

Native handoff tests run the real Codex executable against a local deterministic
model endpoint. They cover active and completed turns, return to the primary
model, a loaded skill, native goals, compaction and cold resume. They verify the
protocol rather than a real model's willingness to emit the marker. Marker
detection remains best-effort, and the manual continuation action is available
when a model omits it. Cross-platform execution and a multi-day soak test have
not been performed. Native schema changes and future upstream upgrades require
review.
