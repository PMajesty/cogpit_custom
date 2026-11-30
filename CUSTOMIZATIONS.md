# Cogpit Custom

An unofficial, local Windows customization of [Cogpit v3.8.2](https://github.com/gentritbiba/cogpit/tree/v3.8.2), retaining the upstream MIT license and history. This repository contains source and generic setup helpers. It contains no account credentials, chat transcripts, native database, personal sidebar preferences, screenshots, or packaged application binaries.

## Current changes

- Compact sidebar with pinned chats, collapsible project folders, native Codex names, and a separate archived-history view. Canonical thread IDs and continuation aliases resolve to the current native rollout. The native SQLite database is opened read-only.
- Explicit Working / Waiting / Idle badges. These reflect recorded agent activity; they are not an independent process-health monitor.
- Darker sent-message bubbles, distinct cross-chat agent cards, readable asynchronous question replies, and hidden automatic goal-continuation prompts. Underlying transcript records are retained.
- Tool disclosures remain under the reader's control. The latest answer and pending questions stay visible; status refreshes do not automatically expand and collapse old work. Cold long chats get a short layout-settling screen. Existing row and block virtualization remains enabled.
- Failure badges use reported tool outcomes rather than guessing from printed source. Failed multi-file patches count once per operation. A single `rg` search returning exit code 1 displays **No matches**; real patch errors, test failures and command errors remain visible.
- Turn completion is retained in notification history without repeatedly asking for input. Genuine pending interactions retain their attention behavior.
- Native attached image files become fixed-size, lazy thumbnails with click-to-open originals. Previews are capped at 512 pixels, decoded one at a time, cached on disk, and loaded independently of transcript length. Attachments are copied on first view so Temp cleanup does not remove that saved preview. Files already missing before first view cannot be recovered. The local image route rejects non-image paths, traversal outside owner/project roots, cross-site requests, and network-sharing mode. Large or unsupported images show an unavailable placeholder.
- Custom-mode automatic application updates are paused to avoid overwriting the local changes.

## Local configuration

Install and sign in to Codex CLI normally. Reuse its existing `CODEX_HOME`; no auth files need to be copied into this repository.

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

This is a source snapshot, not an installer release. The upstream release/update configuration and license remain upstream's; do not publish upstream-branded installers from this branch without reviewing that configuration.

## Validation and known limits

The targeted UI, parser, sidebar, notification, attachment and session-state checks passed (438 tests across 16 suites). App/server production typechecks and the Electron production build passed. Live local checks confirmed the three screenshot attachments used lazy 512-pixel previews, dark message backgrounds, project grouping, activity badges, and hidden goal-context text. A cold Porter reload kept visible message positions within roughly one pixel after the settling screen; a warm switch still had a small initial placement adjustment.

The full root test command could not finish its prerequisites because Cargo is absent from the current shell. The separate memory-package suite reported Windows file-lock cleanup failures (`EBUSY`) and path-related assertions. The upstream agent-vocabulary ratchet also flags this fork's Codex-specific integration outside the original agent layer; the dependency-architecture check passes. Those wider checks are not green; no Rust code was changed. A complete cross-platform validation and multi-day soak test have not been performed. Native schema changes and future upstream upgrades require review.
