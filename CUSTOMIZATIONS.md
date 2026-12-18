# Cogpit Custom for Windows

Local fork of [Cogpit v3.8.2](https://github.com/gentritbiba/cogpit/tree/v3.8.2), under the [MIT license](LICENSE).
Use `git diff v3.8.2 --stat` for tracked changes and `git status --short` for work in progress.
`git worktree list` shows checkout folders sharing this repository. A branch can stay
in Git without an extra folder.

## Where to look

| What you want to change | Where it lives |
| --- | --- |
| Connections and models | Settings → Model connections. [Account behavior](docs/orchestration.md#provider-accounts-and-acp) and [model picker](src/components/ChatInput/ChatInputSettings.tsx) |
| Project instructions | Git links the root `AGENTS.md` to [CLAUDE.md](CLAUDE.md). On Windows with symlinks disabled the file can contain only the target name. Edit the linked source. |
| Connection instructions | Each named Codex connection has its own `%APPDATA%/cogpit/provider-instances/<id>/config.toml` and optional `AGENTS.md`. The CLI login uses its own `CODEX_HOME`. [Session configuration](server/agents/codexSessionConfig.ts) and [runtime settings](server/agents/codexExecution.ts) |
| Curiosity | The compass selects Off, Curious, Deep or Max per chat. [Prompt text](shared/curiousMode.ts) and [delivery](server/agents/curiousPreference.ts) |
| Switch connection in chat | [What follows you](docs/orchestration.md#continuing-a-conversation), [picker and draft](src/hooks/useConnectionSwitch.ts), [native account history](server/agents/accountSwitchHistory.ts) and [recent text for other providers](server/agents/continuationContext.ts) |
| Temporary model switches | [Session guide](.claude/skills/cogpit/references/sessions.md#temporary-model-handoff), [state](server/agents/codexHandoff.ts) and [receipts](server/agents/handoffReceipt.ts) |
| Sidebar, pins and crew | [Native navigation](server/routes/codex-threads/sidebar.ts), [grouping](src/lib/agents/codexSidebarGroups.ts) and [crew](docs/orchestration.md#seeing-and-steering-a-crew) |
| Chat, images and notifications | [Timeline](src/components/timeline/), [attachments](server/routes/codex-threads/attachments.ts) and [delivery](server/lib/notificationDelivery.ts) |
| Windows startup and updates | [Launcher](scripts/custom/Launch-Cogpit.ps1), [desktop startup](electron/desktopStartup.ts) and [CLI environment](server/agents/desktopLaunch.ts) |

[How Cogpit works](.claude/skills/cogpit/references/how-cogpit-works.md) covers controls, chat status, notifications and files.
Edit source files here. A rebuild replaces the bundled skills and generated files.

## Local setup

Sign in with the CLI. Keep credentials, chat data and settings outside the repository.
A custom wrapper must honor the selected profile's `CODEX_HOME`.
The desktop reads `config.local.json` in `%APPDATA%/cogpit`.
`preferApprovalHook: true` selects the approval-hook profile for new Codex chats.
Each account needs its own trusted hook registration.

Cogpit enables experimental background compaction when you start or resume
a main Codex chat on an OpenAI connection. Codex sets the threshold and may
pause if the summary isn't ready. Under `[features]` in the connection's
`config.toml`, set `async_compaction = false` to opt out or
`async_compaction_root_only = false` to include subagents. An explicit
`async_compaction` setting takes precedence over both defaults.

The launcher enables `COGPIT_CODEX_SIDEBAR=1`. Example `%APPDATA%/cogpit/codex-sidebar.json`:

```json
{
  "projects": [{ "label": "Example", "path": "C:\\Projects\\Example" }],
  "pinned": []
}
```

`pinned` holds native Codex thread UUIDs. The adapter currently expects the native `state_5.sqlite` schema and a local Windows session store. It is not a bidirectional sidebar migration or a replacement for Codex archives.

Install Pillow for thumbnails. The launcher installs the helper under
`%LOCALAPPDATA%/Cogpit` and sets proxy variables for this process.
Use `-ProxyUri ''` for a direct connection.

```powershell
./scripts/custom/Launch-Cogpit.ps1 -ProxyUri http://127.0.0.1:2080 -PythonExecutable C:/Python314/python.exe
```

The sidebar reads native history in read-only mode. Lazy previews use a local
cache and open the original on click. An image deleted before first view may
be unavailable. Restore can miss file edits inside dynamic scripts.

## QCode keys and quota

In the regular Windows app, open **Settings → Model connections → Keys and quota**
on the local QCode connection, or use the key icon beside the connection in chat.
**Add key** checks a personal `cr_` key against the QCode model list without
sending a prompt. Choosing a saved key changes subsequent requests in all
chats using the local gateway. It preserves the chat, attachments and model.
**Forget** removes an inactive key from this PC only.

Use **Connect quota** with a read-only `qot_` token from the
[QCode Open API](https://qcode.cc/ru/api-key-usage-query-guide).
When an account has multiple plans, choose which plan to display for this key.
The dock checks every five minutes and shows the remaining quota. Open it for
the amounts in USD, today's spending (UTC+8), expiry and manual refresh.
Use **Change quota token** to replace or disconnect the token.

The local administrator controls these settings. The Windows gateway uses
`~/.local/share/cogpit-qcode/config.yaml` on port 19542, optionally through
the image relay on 19543. The active model key stays in the gateway's plaintext
configuration. Windows DPAPI encrypts the saved list and quota tokens in
`cogpit-keys.dpapi` alongside it for the current Windows user. Keep both files
private. Team connections and the portable app have separate settings.

## QCode model settings

The portable build reads GPT templates and reasoning settings from the bundled
Codex CLI by exact model ID. Building fails if GPT-6.3 Astra lacks Persistent
instructions or a time budget. Choose **GPT-6.3 Astra → Persistent** in the
reasoning menu. Codex supplies the instructions and deadline for that turn.
The gateway must preserve the effort sent by Codex, including `disabled` for
Persistent. The [portable gateway](scripts/qcode/network.mjs) lists the
supported levels on the Astra route for CLIProxyAPI 8.1.20.

For the separate Windows profile the optional installer below runs
[`sync-qcode-models.py`](scripts/custom/sync-qcode-models.py) before starting
Codex. It refreshes existing GPT entries from matching native Codex caches
and leaves the QCode menu and other providers alone. On the local gateway,
set `thinking.levels` on the `gpt-6.3-astra` model in `config.yaml` to
`[disabled, low, medium, high, xhigh, max, ultra, persistent]`.

## QCode and large conversations

If a chat stalls on size, choose **Context → Compact context now**, wait for completion,
then send **Continue**. This uses the same provider and may consume quota.
The original log and attachments remain intact. A paused goal stays paused.
Never truncate a live rollout.

The [optional installer](scripts/custom/install-qcode-images.py) sets Claude's
automatic compaction threshold to the lower of 240k tokens and 80% of the
model window, preserving existing lower settings. The gateway also limits
request size in bytes, independently of the context window.

The [image relay](scripts/custom/qcode_images.py) forwards loopback traffic from
port 19543 to 19542. It processes both regular turns and compaction above
13 MB for Claude and 30 MB for other models, leaving room under their
respective 16 MB and 32 MB limits. It compresses older tool screenshots
first and may replace them with text markers. It preserves user
attachments, text, tool IDs and the latest tool image. Requests over 512 MB,
unsupported media or oversized remaining content can still fail.

Install once on an idle local profile using the gateway on port 19542, Python 3.14,
Pillow and the custom `codex.cmd` launcher. Set `$profileHome` to its absolute path.

```powershell
$relay = Join-Path $env:LOCALAPPDATA 'Cogpit/bin/qcode_images.py'
Copy-Item scripts/custom/qcode_images.py $relay
python -B $relay --ensure
python -B scripts/custom/install-qcode-images.py $profileHome
```

Check `http://127.0.0.1:19543/health`. Workers may cache settings until exit.
To revert when idle, restore the changed entries in the profile's `config.toml`,
`qcode-models.json` and the launcher's `codex.cmd` from the timestamped
`%LOCALAPPDATA%/Cogpit/backup` folder. Preserve any newer edits.

## Build and recovery

Run the [development checks](docs/development.md#check-a-change). This overlay
uses the Rust core from the matching stock Windows application.

```powershell
bun install --ignore-scripts --frozen-lockfile
bun run build:generated
bun x tsc --noEmit --pretty false -p tsconfig.app.prod.json
bun x tsc --noEmit --pretty false -p tsconfig.node.prod.json
bun x electron-vite build
node scripts/custom/package-windows.mjs 'C:/path/to/stock/app.asar'
```

The [packager](scripts/custom/package-windows.mjs) keeps the first stock archive
in `artifacts/custom-build/app-stock-3.8.2.asar` and writes `custom-app.asar` beside it.
It replaces the complete `out/` tree on each run. Keep the stock backup.

Custom mode pauses automatic app updates. After all owned sessions finish, close
Cogpit and replace `resources/app.asar` with the custom archive. To revert, use
the stock backup. Leave profiles and native data in place.

For a staged update, `%LOCALAPPDATA%/Cogpit/pending-update/` holds `app.asar` and
`pending.json` with the new `sha256` and installed `previousSha256`. The
[update helper](scripts/custom/apply-pending-update.ps1) checks both hashes,
keeps the previous package and leaves an unexpected installation untouched.
Review branding and release configuration before distributing any installer.
