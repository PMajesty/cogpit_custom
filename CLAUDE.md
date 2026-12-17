# Working on Cogpit

[Windows customization map](CUSTOMIZATIONS.md) · [Architecture](ARCHITECTURE.md) · [Development](docs/development.md)

## Testing policy

For every code change, update affected tests and cover new behavior. Run all
[development checks](docs/development.md#check-a-change), including the regular
and public application suites, the separate `packages/cogpit-memory` suite and
Rust fmt, clippy and tests. Fix failures before considering a change complete.
The root suite builds the Rust sidecar. A public checkout lacks the optional edition.

## Account Ownership

Every account owns its runtime, executable, login, history, usage, settings,
recovery receipts and notification links. `default` means the existing CLI
login. Never fall back to it for another profile. Keep worker operations in
parity with in-process runtimes. Test two named accounts with identical native
thread IDs. See [provider accounts](docs/orchestration.md#provider-accounts-and-acp).

## Agent Layer

Keep CLI-specific behavior in `server/agents/`, `src/lib/agents/` and
`shared/session/`. Elsewhere use descriptors for capabilities, `formatFor`
for transcripts, `storeFor` for files and `runtimeFor` for live processes.
[Layer rules](ARCHITECTURE.md#layer-rules) cover dependencies and registries.

`bun run check:agents` enforces per-file vocabulary budgets. Reduce budgets
with the code that removes agent names. Inspect the diff after running
`bun scripts/check-agents.ts --write`. Budgets may only shrink.

## Editions

The private `editions/team` submodule is present only if `index.ts` exists
there. Public clones must build, test and boot with an empty directory.
With access, enable checkout via `git config submodule.editions/team.update checkout`.
Keep edition code and docs in that repository. Publish its changes before
updating the parent pointer.

Use `server/edition/` and `src/edition/contract.ts` for optional behavior.
The package reaches core through `@cogpit/core/*` only. Follow the
[edition boundaries](ARCHITECTURE.md#editions) enforced by
`bun run check:architecture`. Keep edition names and routes out of shared
product code.

## Usage Data

Keep events typed in `server/telemetry/events.ts`. Use short tokens, numbers
or booleans and pass model names through `publicModelName`. Update
[the public telemetry inventory](docs/telemetry.md) in the same change for
every added, changed or removed event, property or counted feature.

## Adding New API Routes

Define the route module under `server/routes/` and register it once in
`server/api-routes.ts`. Vite, Electron, and standalone composition consume that
canonical ordered registry.

## Rust Core

[Rust core](docs/architecture/rust-core.md) handles terminals and file/git
routes under `server/core/` supervision. During a port keep the route id, use
`forwardToCore`, remove the old handler and register the crate in
`crates/cogpit-core/src/routes/mod.rs`. Packaged apps pass `coreBin` explicitly.
Avoid `COGPIT_CORE_BIN` in the environment inherited by terminals and agents.

## Desktop and releases

Electron starts the server in `electron/server-worker.ts`. Expose main-process
operations through `electron/preload.ts`. See [development](docs/development.md)
for build and update commands. The Windows overlay has its own
[backup and recovery procedure](CUSTOMIZATIONS.md#build-and-recovery).

The [release workflow](.github/workflows/release.yml) publishes on a `v*`
tag matching the package version. Branch dispatch is a public dry run.
[Quality](.github/workflows/quality.yml) runs Linux shards and the Windows
node project. Respect the shared 20-job limit. A version-only release commit
can reuse its parent's successful run. Wait for master to pass before pushing it.

## App icon

Edit only `public/cogpit.svg`. Keep the background rectangle's `id="bg"` and
`rx` so [the generator](scripts/generate-icons.ts) can remove the round corners
for iOS. Run `bun run generate:icons` with librsvg on macOS to refresh
`build/icon.{png,icns,ico}`, `public/apple-touch-icon.png` and the iOS app icon.

## cogpit-memory Distribution

Edit `packages/cogpit-memory/` here. Its own version controls npm releases.
The [mirror workflow](.github/workflows/mirror-cogpit-memory.yml) replaces
the standalone repository on master pushes. Never edit the mirror directly.
Regenerate the shared session modules with `bun scripts/sync-cogpit-memory.ts`.

## npm launcher

Release tags set the version of `packages/cogpit-cli/`. Keep its bundled
server dependency versions identical to the root and run
`bun run --cwd packages/cogpit-cli test:contracts`. The build takes per-platform
cores from `COGPIT_CORE_DIST` or the local build.

## Sessions and agent guidance

`server/sessionCli/commands.ts` implements `cogpit-session`. Route commands
through `server/sessionHosts/` for local and remote hosts. See
[orchestration](docs/orchestration.md), [remote workspaces](docs/remote-workspaces.md)
and [session commands](.claude/skills/cogpit/references/sessions.md).

[The Cogpit skill](.claude/skills/cogpit/SKILL.md) is a short index.
For any agent-visible change, update the relevant reference in the same
change, remove obsolete guidance and run `bun run sync-cogpit-skill`.
The app refreshes the installed skill on launch. Edit the sources of generated
references in `packages/cogpit-memory/skill/SKILL.md`, `docs/remote-workspaces.md`
and `src/viewKit/modules.ts`. The script also regenerates
`server/agents/bundledSkills.ts`.

## Nested iOS repository

Run Git commands for `ios/` in that private repository. Commit and push iOS
changes there, never stage them in the parent and report both statuses if
a task touches both.

## Browser Panel

The [browser shim](docs/browser.md) owns profiles, arguments and sockets.
Respect session ownership and access in `server/browser/owners.ts` and
`server/browser/access.ts`. Keep client and server types in `shared/browser/types.ts`.

## Showing media

Use Markdown image syntax with an absolute local path for screenshots and
videos. Show relevant evidence in replies. The tool preview is private.
`shared/mediaTypes.json` defines supported formats for the renderer and the
Rust `/api/local-file` route. The app blocks remote media.
