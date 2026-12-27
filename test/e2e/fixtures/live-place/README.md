# live-place fixture

Pre-built Roblox place file for the live Open Cloud tests in
[`test/e2e/live/`](../../live/).

## What is pre-built

The committed [`game.rbxl`](game.rbxl) is consumed **only** by the contract test
(`test/e2e/live/contract.spec.ts`), which uploads it directly as a sealed binary
to verify Open Cloud's response shape. No CLI subprocess, no Rojo at test time.

The pipeline tests (`test/e2e/live/pipeline.spec.ts`) run the full CLI pipeline
against the fixture. The CLI's project layout writes per-project stubs
into the rojo source tree and rebuilds the rbxl. That rebuild needs `out/`
(compiled Luau and its `.luau.map` source maps) and `include/` (rbxts
runtime). Both are committed, so no test run compiles TypeScript.

Source files (`src/`, [`default.project.json`](default.project.json), `tsconfig.*.json`, `package.json`)
live alongside the compiled output so both can be rebuilt out-of-band.

## Layout

- Two Rojo mounts so `workspace/`-level multi-root assertions have something to
  merge:
  - `ReplicatedStorage.PkgShared` <- [`out/shared/`](out/shared/)
  - `ServerScriptService.PkgServer` <- [`out/server/`](out/server/)
- One passing `.spec.ts` on the shared mount and four on the server mount
  (`server-thing` plus three same-basename `index.spec` files), so:
  - The both-mounts run asserts "8 passed".
- No spec holds the CPU for long. An Open Cloud server kept near-saturated for
  about 14.5 s stops without ever failing the task, so the run stalls as
  `PROCESSING`.
  - The namesake run narrows to "1 passed" out of the three that share a
    basename.

## Versions baked into the committed `game.rbxl`

- Rojo: `7.7.0`
- `@rbxts/jest` runtime: the version in [`package.json`](package.json)

## How to rebuild

Run from this directory:

```sh
pnpm install
node -e 'import("../../../helpers/e2e/rbxts-js-project.ts").then((helper) => helper.writeRbxtsJsProject("."))'
sloptor build -p tsconfig.lib.json --rojo r-engine.project.json --type game
rojo build default.project.json -o game.rbxl
```

The `node` command writes `node_modules/@rbxts-js.project.json`, which mounts
the installed Jest packages. The tests write their own copy.


[sloptor](https://github.com/howmanyslop/sloptor) compiles the sources; any
roblox-ts compiler that writes `.luau.map` source maps works. Commit `out/`,
`include/`, and [`game.rbxl`](game.rbxl); `.gitignore` drops the compiler metadata. Run
the compile after any change to the fixture sources, and the `rojo build` when
the runtime or Rojo changes too.

## Notes for future contributors

- CI does not build this fixture. Commit the output of a rebuild.
- [`default.project.json`](default.project.json) mounts this folder's own `node_modules/@rbxts`, so
  the compiler's Rojo resolver matches the symlinked layout. A mount of the
  repository root's `node_modules` gives a "Could not find Rojo data"
  diagnostic.
