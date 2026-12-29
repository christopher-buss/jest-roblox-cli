---
patch: expect@3.21.0-ts.2.patch
files:
  - src/jestMatchersObject.lua
  - src/jestMatchersObject_extracted.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/issues/51
  - https://github.com/Roblox/jest-roblox/pull/52
---

# `expect` state and custom matchers leak into the next test file

## Problem

All test files of a run share one `expect` state and one matcher table. An
assertion in an `afterAll` counts in the first test of the next file, so its
`expect.assertions(n)` fails, or its `expect.hasAssertions()` passes without an
assertion. A matcher that one file adds with `expect.extend` works in every
later file, and keeps the modules of its file in memory: a run of 200 files that
each add a new matcher name grew to 120 MB, and stays at 5 MB with the change.

## Cause

`src/jestMatchersObject.lua` keeps both in one object in `_G` and creates it
only when it does not exist. In Jest, each test file has its own global object.
In Roblox, `_G` is the same table for the whole run.

## Change

`src/jestMatchersObject_extracted.lua` holds the object in a local variable. A
file that uses a matcher from an earlier file must now add it itself, or in
`setupFilesAfterEnv`.

The change needs
[`matchers-object-registry.md`](../jest-runtime/matchers-object-registry.md) in
the runtime: without it, two copies of `expect` in one test file do not share
their matchers.

## Removal

The upstream PR is open. Drop this change together with the runtime change when
a jest-roblox release gives each test file its own `expect` state. Before
dropping it, confirm an `expect` call in `afterAll` does not count in the next
file.
