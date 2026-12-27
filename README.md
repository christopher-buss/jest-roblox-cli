<h1 align="center">jest-roblox-cli</h1>

<div align="center">

[![npm](https://raw.githubusercontent.com/maneetoo/Roblox-OSS-Badges/5959dc76990e4dc70d697f8b39db48da5a282837/Badges/Community/Package/link-npm.svg)](https://npmx.dev/package/@isentinel/jest-roblox)
[![Roblox OSS Discord](https://raw.githubusercontent.com/maneetoo/Roblox-OSS-Badges/5f7377f6de78a403fb2d49a34fc67d685f8eda3d/Badges/Community/Discord/link-discord-roblox-oss.svg)](https://discord.com/channels/385151591524597761/1508303470627651694)
[![Sponsor me](https://raw.githubusercontent.com/maneetoo/Roblox-OSS-Badges/b880ff3b8ca27e95914b12adcb784e29ef5c7222/Badges/Roblox-Styled/Original/sponsor-me-var2.svg)](https://github.com/sponsors/christopher-buss)
[![Rokit](https://raw.githubusercontent.com/maneetoo/Roblox-OSS-Badges/5959dc76990e4dc70d697f8b39db48da5a282837/Badges/Community/Package/rokit.svg)](#standalone-binary)

[![CI](https://github.com/christopher-buss/jest-roblox-cli/actions/workflows/ci.yaml/badge.svg)](https://github.com/christopher-buss/jest-roblox-cli/actions/workflows/ci.yaml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/christopher-buss/jest-roblox-cli/blob/main/LICENSE.md)

</div>

`@isentinel/jest-roblox` is a package used to run roblox-ts and Luau tests
inside Roblox and get the results in your terminal.

<p align="center">
  <img src="assets/cli-example.png" alt="jest-roblox-cli output" width="700">
</p>

## Features

- Runs roblox-ts and pure Luau tests.
- Maps Luau errors back to the lines of your `.ts` files.
- Collects code coverage, with thresholds and Istanbul reporters.
- Runs in a hidden Studio it starts itself, in Open Cloud, or in a Studio you
  have open.
- Runs every package of a monorepo in one command.
- Runs only the tests that reach the files you changed.
- Runs TypeScript and Luau type tests on your machine.
- Prints results for people, for AI agents, as JSON, or as GitHub Actions
  annotations.
- Shows each step of a run as it happens, so a slow upload does not look stuck.
- Can apply fixes and speed-ups for Jest that wait for an upstream release, with
  `jestPatches: true`. They are off by default; see
  [Jest Patches](skills/jest-roblox-cli/references/configuration.md#jest-patches).

<!-- prettier-ignore -->
> [!NOTE]
> Source maps and coverage for roblox-ts projects need a compiler that writes
> `.luau.map` files:
> [sloptor](https://github.com/howmanyslop/sloptor) or
> [@isentinel/roblox-ts](https://npmx.dev/package/@isentinel/roblox-ts).

## Install

The npm package needs Node.js 26 or later.

```bash
npm install -D @isentinel/jest-roblox
```

A run also needs these tools:

- **Backend**: install Roblox Studio and log in, get Open Cloud credentials, or
  install r-engine 0.30.0 or later (see [Backends](#backends)).
- **[rojo](https://rojo.space)** on your `PATH`: `studio-cli`, `open-cloud`, and
  `r-engine` use it to build the place. Coverage uses it on every backend.
- **Jest Roblox** in your place: install `@rbxts/jest` (roblox-ts) or
  [`roblox/jest`](https://wally.run/package/roblox/jest) (Wally), and put it in
  your Rojo tree. The CLI finds it in `ReplicatedStorage`. Set `jestPath` when
  it is somewhere else.
- **[lute](https://github.com/luau-lang/lute)** 1.x on your `PATH`, only for
  Luau type tests and for a `jest.config.luau` that holds code.

### Type tests

Type tests need TypeScript 5.6 or later. It is an optional peer dependency.
Install it only if you turn on type tests (`--typecheck`, `--typecheckOnly` or
`test.typecheck.enabled`):

```bash
npm install -D typescript@5
```

TypeScript 6 and 7 reject tsconfig options that standard roblox-ts needs, such
as `moduleResolution: node`. TypeScript 7 is optional. To use it for type tests
while your project keeps an older `typescript`, install it as
`@typescript/native`:

```bash
npm install -D @typescript/native@npm:typescript@7
```

If several checkers are installed, type tests use the first of these:
[`tsrs`](https://github.com/oxc-project/tsrs), `@typescript/native`,
`typescript`.

### Standalone binary

You can run the CLI without Node.js. Each
[GitHub release](https://github.com/christopher-buss/jest-roblox-cli/releases)
has binaries for Linux x64, macOS on Apple silicon and Windows x64. Install one
with mise or rokit:

```bash
mise use github:christopher-buss/jest-roblox-cli
rokit add christopher-buss/jest-roblox-cli
```

The binary has these limits:

- TypeScript type tests (`.spec-d.ts`) do not run.
- It cannot load a `.ts` config. Use `jest.config.luau`, `.json`, `.js` or
  `.mjs`.
- rojo must still be on your `PATH`.

## Quick start

Add a `jest.config.ts` to your project root:

```typescript
import { defineConfig } from "@isentinel/jest-roblox";

export default defineConfig({
	placeFile: "./game.rbxl",
	test: {
		projects: ["packages/shared"],
	},
});
```

Then run:

```bash
npx jest-roblox
```

`projects` is optional. Without it, the CLI makes one project from the folders
your Rojo project mounts (or from tsconfig `outDir`). Set `projects` when you
need a separate `displayName`, `setupFiles` or `include` for each project. Each
string is a folder that holds `jest.config.luau`, or a project config file,
relative to `rootDir` (the package folder in workspace mode).

## Usage

```bash
# Run all tests
jest-roblox

# Run some files (TypeScript or Luau)
jest-roblox src/player.spec.ts src/player.spec.luau

# Filter by test name or by file path
jest-roblox -t "should spawn"
jest-roblox --testPathPattern player

# Run only the tests that reach these source files
jest-roblox related src/util.luau

# Run only the tests that reach a file changed in git
jest-roblox --changed
jest-roblox --changed main

# Pick a backend
jest-roblox --backend open-cloud

# Collect coverage
jest-roblox --coverage

# Save print, warn and error output from the game to a file
jest-roblox --gameOutput game-logs.txt
```

Run `jest-roblox --help` for every flag.

Before a build, the CLI creates missing Rojo `$path` folders and checks the Rojo
project. If the project is not valid, the CLI prints
`Pre-flight validation failed:` and exits with code 2.

Each run writes what it printed to `.jest-roblox/last-run.log`. If you lose part
of the output, read that file instead of running the tests again.

`related` and `--changed` have rules for when they run every test. See
[partial runs](skills/jest-roblox-cli/references/partial-runs.md).

### Exit codes

| Code | Meaning                                                                        |
| ---- | ------------------------------------------------------------------------------ |
| `0`  | All tests passed                                                               |
| `1`  | A test failed, a project timed out, or coverage is below threshold             |
| `2`  | The run stopped on an error: the configuration, the place, or a backend failed |
| `3`  | Roblox failed to run the task; the report shows what to send Roblox            |

When a signal interrupts `studio-cli`, the exit code is `129` for `SIGHUP`,
`130` for `SIGINT`, or `143` for `SIGTERM`.

## Configuration

The CLI finds `jest.config.*` or `.config/jest.*` in the working folder, in any
format that [c12](https://github.com/unjs/c12) loads (`.ts`, `.js`, `.mjs`,
`.cjs`, `.json`, `.yaml`, `.toml`), and `jest.config.luau`. A folder that holds
two config files is refused.

A config can extend a shared config:

```typescript
export default defineConfig({
	extends: "../../jest.shared.ts",
	test: {
		projects: ["packages/shared"],
	},
});
```

CLI flags win over the config file and replace its arrays. The config file wins
over the config it extends, and the first `extends` entry wins over a later one.
Arrays join between config files, the upper file's items first. A config array
replaces the default, except at the keys the
[configuration](skills/jest-roblox-cli/references/configuration.md) reference
marks to join it. A function value `(below) => value` receives the value below
it and replaces it; use one to remove an item. A `jest.config.luau` file can
hold a function value too, at any table key but not inside an array. A config
file exports one config, not an array of them.

To merge configs inside one file, use `mergeConfig(defaults, overrides)`. It
merges the way `mergeConfig` from `vitest/config` does.

```typescript
import { defineConfig, mergeConfig } from "@isentinel/jest-roblox";

import base from "../../jest.shared.ts";

export default defineConfig(
	mergeConfig(base, {
		test: {
			projects: ["packages/shared"],
		},
	}),
);
```

Root fields control the run: `backend`, `placeFile`, `timeout`, `formatters`.
Jest fields go under `test`: `testMatch`, `setupFiles`, `collectCoverage`. Each
field has a doc comment that your editor shows. For the list of fields, see
[configuration](skills/jest-roblox-cli/references/configuration.md).

jest-roblox runs the compiled Luau module of each `setupFiles` and
`setupFilesAfterEnv` entry, so your Rojo project must hold that module.

A project in `projects` can be a path or an object made with `defineProject`. A
path is relative to `rootDir` (the package folder in workspace mode) and names a
folder that holds `jest.config.luau` or a project config file, such as
`"./client.config.ts"`:

```typescript
import { defineConfig, defineProject } from "@isentinel/jest-roblox";

export default defineConfig({
	test: {
		projects: [
			defineProject({
				test: {
					displayName: { name: "client", color: "magenta" },
					include: ["**/*.spec.ts"],
					outDir: "out/src/client",
				},
			}),
		],
	},
});
```

Default test files are `*.spec` and `*.test` files with a `.ts`, `.tsx`, `.lua`
or `.luau` extension. Type tests are `*.spec-d` and `*.test-d` files with a
`.ts` or `.luau` extension. Type tests run only on your machine, never in
Roblox.

## Backends

The default backend, `auto`, uses the first of these that your machine has:

1. `studio-mcp`, where Headless Studio is available.
2. `studio-cli`, where Roblox Studio is installed.
3. `open-cloud`.

The choice is made once: if the run fails, the CLI does not try another backend.
On `studio-mcp`, tests run in the Edit DataModel, not in a running game. If your
tests need a running game, set `backend` to `"studio-cli"`. For the checks that
`auto` makes, see
[backends](skills/jest-roblox-cli/references/backends.md#headless-studio-check).

Concurrent `studio-cli` runs on the same machine take turns launching Studio to
avoid losing the saved login. Once a run starts, the next Studio can launch
while the first runs its tests.

| Backend      | How it runs                                                 | Coverage |
| ------------ | ----------------------------------------------------------- | -------- |
| `studio-cli` | Starts a hidden Studio, runs the tests, and closes it       | yes      |
| `studio-mcp` | Runs the tests in a Headless Studio place that it starts    | yes      |
| `open-cloud` | Uploads the place to Roblox and runs it as a Luau task      | yes      |
| `r-engine`   | Runs the built place locally with r-engine 0.30.0 or later  | yes      |
| `studio`     | Connects to a Studio you have open, through a Studio plugin | no       |

`open-cloud` reads these environment variables:

| Variable                    | Value                        |
| --------------------------- | ---------------------------- |
| `ROBLOX_OPEN_CLOUD_API_KEY` | Your Open Cloud API key      |
| `ROBLOX_UNIVERSE_ID`        | The universe to run tests in |
| `ROBLOX_PLACE_ID`           | The place to run tests in    |

Add `JEST_` to the start of a name (for example `JEST_ROBLOX_PLACE_ID`) to
override the value without the prefix.

When Roblox refuses a task create for its quota, the CLI remembers the refusal
until its unlock time. Until then, a run with the same API key fails at once
with exit code `3` and creates no task. Set `JEST_ROBLOX_QUOTA_STATE_DIR` to
keep the record in another folder.

`studio` needs the `JestRobloxRunner.rbxm` plugin in Studio.

For the API key scopes, CI setup, timeouts, plugin install and the experimental
VM parallelism, see [backends](skills/jest-roblox-cli/references/backends.md).

### Windows service runners

A Windows service, such as a self-hosted GitHub Actions runner, runs in session
0, where Studio cannot draw. Run `jest-roblox studio-host` in the desktop user's
session, and `studio-cli` runs from the service start Studio through it. The
host starts only Studio: it runs no command that a run sends.

1. Install the CLI from a fixed folder, not from a project checkout, so a CI job
   cannot change the code the host runs. Use the same version as your projects.
   Another version works only while the messages between the two stay the same;
   if they changed, the run fails.
2. Start `jest-roblox studio-host` at logon of the desktop user, for example
   with a Task Scheduler task. Rojo must be on that user's `PATH`.
3. On its first start the host writes a token to
   `%ProgramData%\jest-roblox\studio-host.token`. Restrict that file's ACL to
   the CI account and the desktop user.

`--pipe <name>` and `--token-file <path>` (or `JEST_ROBLOX_STUDIO_HOST_PIPE` and
`JEST_ROBLOX_STUDIO_HOST_TOKEN_FILE`) change the defaults; set the same
environment variables for the CI account. With `studioHost: "auto"`, the
default, a run uses the host only when it runs in session 0, and fails there
when no host listens on the pipe. Set `studioHost` to `"off"` (or
`--studioHost off`, or `JEST_ROBLOX_STUDIO_HOST=off`) to never use it.

To sign Studio in on a machine that you reach only over SSH, run
`jest-roblox studio-sign-in`. It starts Studio and prints Studio's Quick Sign-In
code. In session 0 it starts Studio through the host, and fails when no host
listens on the pipe. Approve the code from a Roblox app or browser that is
signed in to the account Studio should use. The command exits 0 when Studio is
signed in, and 1 when the code expires or `--timeout <ms>` passes.

Every local user can open the pipe, and can take its name while the host is
down, and a server on that name can act as each client that connects. So do not
connect to the host from an account with more rights than the CI account, such
as the desktop user: run `studio-sign-in` in the desktop session with
`JEST_ROBLOX_STUDIO_HOST=off` instead. The host serves at most 8 connections at
a time, and closes one that sends no hello within 10 seconds.

### studio-mcp

`studio-mcp` runs the tests in Headless Studio, a Roblox Early Access program,
through Studio's own MCP server. It needs no API key and no upload. It needs:

- Windows or macOS.
- A Studio build from Roblox's Headless Studio channel, version
  `0.752.400.7521754` or later.
- Your account enrolled in the Headless Studio Early Access program.
- Studio signed in as the same user.

```bash
npx jest-roblox --backend studio-mcp
```

The tests run in the Edit DataModel, not in a play session. In a test,
`RunService:IsRunning()` is `false`, and `StudioTestService` does not work.
Tests that need a running game need another backend, such as `studio-cli`. The
backend does not support workspace runs.

### r-engine

Install r-engine in your project and run the tests locally:

```bash
mise use github:Anime-Vanguards/r-engine
mise exec -- npx jest-roblox --backend r-engine
```

See the
[backend reference](skills/jest-roblox-cli/references/backends.md#r-engine) for
setup, worker settings, timeouts, and parity reports.

## Coverage

Turn on coverage with `--coverage` or `test.collectCoverage`. The CLI adds
probes to a copy of your compiled Luau, builds a separate place from it, and
maps the hit counts back to your source files.

With no `collectCoverageFrom` (or an empty list), the report holds only the
files your tests loaded, minus `.client` and `.server` scripts. Set
`collectCoverageFrom` to report every matching file, with no implicit exclusion:
a matching file that no test loads shows 0% and fails `coverageThreshold`. This
holds on a filtered run too, so with a `collectCoverageFrom` list, pass
`--no-coverage` when you run a subset of tests. To leave out part of a file, put
`-- cov ignore next` (`// cov ignore next` in TypeScript) above a statement.

By default, a Luau file with a `.luau.map` beside it is reported at its source
locations. When a project mixes hand-written Luau with compiled output, set
`test.coverageOwnership` to say which files a compiler generated. A file it
marks native keeps all its Luau branches. A file it marks generated counts each
TypeScript statement, function and branch of its source. The run fails when the
evidence for a generated file is stale or missing, or when the compiled Luau
gives no place to count one of them.

For the `coverageOwnership` format, `OUTPUT_SIZE_LIMIT_EXCEEDED` on Open Cloud
and other details, see
[coverage](skills/jest-roblox-cli/references/coverage.md).

## Workspace mode

`--workspace` runs the tests of every package in a monorepo in one command. A
package joins the run when it has a `jest.config.*`. The CLI finds packages from
the pnpm workspace, or from a `workspace` block in a shared config.

```bash
jest-roblox --workspace
jest-roblox --workspace --packages @scope/pkg-a,@scope/pkg-b
jest-roblox --workspace --affected-since main
jest-roblox --workspace --bail
```

Each package reads most fields from its own config, and gets its own coverage
report and threshold. See
[workspace](skills/jest-roblox-cli/references/workspace.md).

## Luau

A Luau-only project can write `jest.config.luau`. A config that holds only
literal values is read without running it. A config that holds code runs with
[lute](https://github.com/luau-lang/lute). Run `jest-roblox setup` to get the
`Config` type for luau-lsp.

Luau type tests (`*.spec-d.luau`) run with `lute check`. The package also has a
Luau module of type assertions.

See [Luau](skills/jest-roblox-cli/references/luau.md).

## Programmatic API

The `@isentinel/jest-roblox/api` entry exports the function that the CLI uses to
run tests. `loadConfig` reads the same config files, and `runJestRobloxAsync`
takes the CLI options as an object:

```typescript
import { loadConfig, runJestRobloxAsync } from "@isentinel/jest-roblox/api";

const config = await loadConfig();
const result = await runJestRobloxAsync({
	cli: { collectCoverage: true },
	config,
});
```

It prints no report. Pass the result to `formatResult` or `formatJson` to render
it.

## Agent skill

The package ships an agent skill in
[`skills/jest-roblox-cli`](skills/jest-roblox-cli/SKILL.md). Inside an AI agent,
the default formatter is `agent`, which prints less text.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
