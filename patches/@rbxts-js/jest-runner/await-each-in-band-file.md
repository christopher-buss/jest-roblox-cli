---
patch: jest-runner@3.21.0-ts.2.patch
files:
  - src/init.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/issues/45
  - https://github.com/Roblox/jest-roblox/pull/46
---

# The in-band runner overflows the C stack

## Problem

When many test files fail before they run, for example because a setup file
errors, the in-band runner overflows the C stack and `runCLI` never settles.

## Cause

`_createInBandTestRun` in `src/init.lua` chains each file onto the promise of
the file before it, through `throat(1)`. The Promise library runs the handlers
of a settled promise synchronously, so files that fail before they yield resolve
inside each other.

## Change

The loop drops `throat` and awaits each file's promise before it starts the next
file. The stack depth no longer grows with the number of files. Each file still
runs the interrupt check, `onStart`, `runTest`, then `onResult` or `onFailure`.

The change does not remove `Throat` from `package.json`: jest-circus still
installs it.

## Removal

Drop this change when a jest-roblox release awaits each in-band file. Before
dropping it, confirm the live-place pipeline e2e passes.
