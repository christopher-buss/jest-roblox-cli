# Backends

| Backend    | Flag                   | Requirements                                                         | Coverage |
| ---------- | ---------------------- | -------------------------------------------------------------------- | -------- |
| Auto       | `--backend auto`       | (default) see below                                                  | -        |
| studio-cli | `--backend studio-cli` | Roblox Studio installed and logged in, `rojo` on PATH                | yes      |
| studio-mcp | `--backend studio-mcp` | Headless Studio (Early Access), signed in; `rojo` on PATH            | yes      |
| Open Cloud | `--backend open-cloud` | `ROBLOX_OPEN_CLOUD_API_KEY`, `ROBLOX_UNIVERSE_ID`, `ROBLOX_PLACE_ID` | yes      |
| r-engine   | `--backend r-engine`   | r-engine 0.30.0 or later and `rojo` on PATH                          | yes      |
| Studio     | `--backend studio`     | Studio open with the jest-roblox plugin installed                    | no       |

## Auto

With Studio installed, `auto` picks `studio-mcp` where
[Headless Studio is available](#headless-studio-check), otherwise `studio-cli`.
Without Studio, it picks `open-cloud`. Studio counts as installed when
`studioPath` (or `--studioPath`, `JEST_ROBLOX_STUDIO_PATH`) is set or discovery
finds it. Discovery covers Windows and macOS only; on Linux or WSL, `auto` picks
`open-cloud` unless a path is set. If discovery cannot read the Studio folder
and finds no other Studio, the run fails: set `studioPath`, or use
`--backend open-cloud`.

`JEST_ROBLOX_STUDIO_DISCOVERY=off` turns discovery off, so `auto` picks
`open-cloud` unless a Studio path is set. Values other than `on`, `off` or empty
are an error.

The pick is made once, before the run. A failed `studio-cli` or `studio-mcp` run
fails the run, and a wrong `studioPath` fails at launch. In either case, the CLI
does not try another backend. `auto` never picks `studio` or `r-engine`.

### Headless Studio check

`auto` picks `studio-mcp` when all of these hold:

- The run is not a workspace run and does not use `--experimental-vm-parallel`
  or `--headed`.
- `JEST_ROBLOX_STUDIO_HOME` is not set.
- The stored Studio channel is `zheadlessdaemon`.
- The Studio that the run would start meets the version in
  [studio-mcp](#studio-mcp).

Otherwise it picks `studio-cli`, and the `Backend:` line gives the reason.

Tests on `studio-mcp` run in the Edit DataModel, not in a running game. A
project whose tests need a running game names `studio-cli` as its `backend`.

Roblox does not document the stored channel, so it is a hint: it does not prove
that the account is enrolled or signed in. If Headless Studio then fails to
start, the run fails. Use `--backend studio-cli` to run on full Studio.

## studio-cli

Owns the whole Studio lifecycle: builds its own place, launches an isolated
hidden Studio, runs the tests, and quits. No API key, no upload, no plugin to
install: it builds and installs its own plugin on first use after an upgrade.
Studio windows already open stay untouched.

- Each CLI run starts one session and ignores `--parallel`. Concurrent CLI runs
  on one machine serialize startup to protect Studio's saved login. The next
  launch can proceed once the bootstrap starts, while the tests still run.
  Waiting for another launch does not consume the boot or test timeout.
- If the sign-in gate times out with no other run starting, check for another
  application listening on `127.0.0.1:31981`. Move that application to a
  different port before retrying.
- `--coverage` works and matches Open Cloud's report semantics.
- `timeout` starts once the play server is ready for tests, so a slow launch or
  a slow play server does not eat the test budget. Both have their own limits,
  raised with `JEST_ROBLOX_STUDIO_BOOT_TIMEOUT` (ms).
- `--headed` shows the Studio window to watch a hang. CLI-only.
- When Studio loads local plugins from a folder other than the per-OS default,
  set `pluginsDirectory` or `JEST_ROBLOX_PLUGINS_DIR` to its absolute path.
- On macOS, set `JEST_ROBLOX_STUDIO_HOME` to an absolute folder to give test
  runs a Studio login apart from your own Studio. Studio keeps your settings and
  plugins folder, so the CLI installs its plugin there. Log in once: start
  Studio with `CFFIXED_USER_HOME` set to the same folder. Other platforms reject
  the variable. Roblox can give two logins different Studio versions, and each
  login updates the app that it starts. To keep yours unchanged, copy
  `RobloxStudio.app` into `Applications` in that home: test runs use that copy
  when it exists.
- On a CI machine with Studio installed, `auto` picks this backend or
  `studio-mcp`; pass `--backend open-cloud` to keep CI remote.

## studio-mcp

Runs the tests in a **Headless Studio** place on this machine, through Studio's
MCP server (`StudioMCP`, which ships beside the Studio executable). No API key,
no upload and no plugin. Studio windows already open, and other Headless
Studios, stay untouched.

Requirements:

- Windows or macOS, as Headless Studio supports.
- A Studio build from Roblox's Headless Studio channel, `0.752.400.7521754` or
  later. The CLI finds it as `studio-cli` does: `studioPath`, `--studioPath`,
  `JEST_ROBLOX_STUDIO_PATH`, then discovery.
- The account enrolled in the Headless Studio Early Access program.
- Studio signed in as the same user.

The run copies the built place into `.jest-roblox/studio-mcp/`, starts one
Headless Studio on the copy, and closes it when the tests finish. The Studio
process log sits beside the copy. A passing run deletes the copy and the log; a
failing run deletes the copy and keeps the log.

- **Boot window**: each Headless Studio has 45 s to register with StudioMCP and
  answer, outside the test `timeout`. Set `JEST_ROBLOX_STUDIO_BOOT_TIMEOUT` (ms)
  on a slow machine. A Studio that exits first, that StudioMCP does not list as
  headless (a build that ignores `--headless`), or that misses the boot window
  fails the run with the requirements above and the log path.
- **Timeout**: the root `timeout` bounds each place's tests. StudioMCP's
  `execute_luau` accepts at most 900 s, so a longer `timeout` is capped to 900
  s.
- **Teardown**: on a failure, a timeout or an interrupt, the run kills every
  Studio it started and StudioMCP.

`--parallel` shards the run across places as it shards Open Cloud sessions:
`--parallel n` starts `n` places, at most one for each project, and
`--parallel auto` starts `min(projects, 3)`. Each place gets its own copy and
log, boots at the same time as the others, and runs its share of the projects.
Without `--parallel` the run uses one place. Each place takes a few GB of memory
under test load, so size `n` to the machine.

- `auto` picks this backend where
  [Headless Studio is available](#headless-studio-check).
- Tests run in the **Edit DataModel**, not in a play session. The place's own
  scripts do not start, `RunService:IsRunning()` is `false`, and
  `StudioTestService` does not work. A test that needs a running game or
  `PlayerGui` fails here and passes on `studio-cli` or `open-cloud`.
- Results, failures, the exit code, snapshot writes, game output and coverage
  match Open Cloud for the same outputs. With `--coverage`, each place is a copy
  of the coverage-instrumented place.
- Workspace runs and `--experimental-vm-parallel` are refused. For workspace
  runs, select `open-cloud` or `studio-cli`.

## Open Cloud

Uploads the place file and runs it as a Luau execution task. Prefix any of the
three env vars with `JEST_` (e.g. `JEST_ROBLOX_PLACE_ID`) to override the
unprefixed value when other tooling claims the generic names. `--apiKey`,
`--universeId`, and `--placeId` also work, but leak into process listings.

- **Upload cache**: the upload is skipped when the place bytes are unchanged
  (`.jest-roblox/upload-cache.json`). `--no-upload-cache` forces it.
- **Boot probe**: a boot probe proves each new version before any test task. A
  version that cannot boot exits 2 rather than failing tests. Raise
  `bootProbeTimeout` for a slow boot.

### API key scopes

A missing scope surfaces as a `PermissionError` naming it.

| Scope                                              | When                                                     |
| -------------------------------------------------- | -------------------------------------------------------- |
| `universe-places:write`                            | Always                                                   |
| `universe.place.luau-execution-session:write`      | Always                                                   |
| `memory-store.queue:add` / `:dequeue` / `:discard` | Sharded `--workspace` run (`--parallel auto` or above 1) |
| `memory-store.sorted-map:read` / `:write`          | Live result streaming (default; see below)               |

Without the queue scopes a sharded run warns and falls back to static buckets.
Streaming is off for `--silent`, `--formatters json`, and `--formatters agent`
(unless `--verbose`); `--formatters github-actions` streams.

Each `--parallel` session costs one task create against Roblox's create limit.

The root `timeout` also bounds each task. A task that stays `PROCESSING` past it
fails. The CLI never starts a replacement task, because a create refused by the
limit locks every key and place the account owns.

A task that reaches its deadline with no result, or a create refused with a 429,
exits with code 3 and prints a `Roblox Infrastructure Error` banner. The banner
holds the evidence to report to Roblox, without the API key.

## r-engine

Runs a built place locally with
[r-engine](https://github.com/Anime-Vanguards/r-engine). Set `rEnginePath` when
the executable is outside `PATH`. The backend runs server tests and supports
coverage, snapshots and workspace runs. In a workspace run, r-engine does not
stream results and ignores `--bail`.

By default the worker count uses the available physical cores. Set `workers.max`
or pass `--workers` to choose a count or a percentage. Test files run in groups
within each project. Each group shares one engine and one Jest call. Set
`workers.isolate` or pass `--isolate` to give each test file its own group.

When r-engine can measure elapsed time on the host, all groups count
`test.projectTimeout` from the same starting point near the start of the
r-engine process. Time spent waiting for a worker counts toward the limit. Each
group also has a wall-clock cap of `test.projectTimeout`, or 60 seconds when no
positive timeout is set. A group can also stop at the first script timeout or at
the simulated time limit. The run keeps results and snapshot writes from
completed files. Coverage requires the group's final result.

A test that reaches a member r-engine cannot emulate is Blocked, and the run
exits 1. If the test passes on `open-cloud` and fails on `r-engine`, use the
[parity report form](https://github.com/Anime-Vanguards/r-engine/issues/new/choose).

## Studio

Attaches to an open Studio over WebSocket (`port`, default `3001`) through the
jest-roblox plugin. Studio exposes no open-place identity, so run one repo at a
time.

Get the plugin as `JestRobloxRunner.rbxm` from the
[latest release](https://github.com/christopher-buss/jest-roblox-cli/releases)
and put it in your Studio plugins folder, or install it with
[Drillbit](https://github.com/jacktabscode/drillbit). With another `port`, set a
number attribute `JEST_ROBLOX_PORT` on `ReplicatedStorage` in the open place.

Only the copy that the CLI attaches to runs the tests, also when `studio-cli`
has put its own copies in the plugins folder. A `JestRobloxRunner.rbxm` older
than this rule does not name itself: with it, every installed copy runs the
tests, and the run fails with `Structural collision`. Update it.

Every installed copy of the plugin opens its own connection; the CLI dispatches
to the one announcing a matching protocol version. When none matches, the run
stops and names every connection, even with Open Cloud credentials set. Remove
the stale `JestRobloxRunner.rbxm` copies from the Studio plugins folder.

`timeout` starts once the play server is ready for tests, so a slow plugin
connection or a slow play server does not eat the test budget. Both have their
own limits; `JEST_ROBLOX_STUDIO_BOOT_TIMEOUT` (ms) raises the limit of the play
server. An older plugin does not report that the play server is ready: its run
ends only at that limit plus `timeout`.

## Experimental VM parallelism

`--experimental-vm-parallel [n]` runs a multi-project suite across `n` Luau VMs
(`Actor` hosts) inside one Studio session. Bare, it uses one VM per project. The
plugin ships four hosts; an explicit `n` above four is rejected. Both Studio
backends support it; Open Cloud rejects it (use `--parallel` there).

In workspace mode packages still run in turn; a package's projects split across
the VMs. Single-project packages gain nothing.

- **Shared DataModel.** Projects that mutate `Workspace`, `ReplicatedStorage`,
  `Players`, or a DataStore mock conflict when they overlap. Enable it only for
  DataModel-disjoint suites.
- **Batch-scoped game output.** Overlapping projects cannot be told apart in
  `LogService`, so `--gameOutput` writes one group labelled
  `"project": "(all projects)"`, `"scope": "batch"`.
- Projects whose mounts nest (`ReplicatedStorage` and `ReplicatedStorage/Foo`)
  share a host and run in turn.
