---
patch: jest-circus@3.21.0-ts.2.patch
files:
  - src/circus/init.lua
  - src/circus/utils.lua
kind: feature-port
upstream:
  - https://github.com/Roblox/jest-roblox/pull/13
---

# Test results carry no location

## Problem

With `testLocationInResults` on, a test result has no `location`. Without it,
`jest-roblox-cli` cannot record where each covering test is declared, and a tool
that selects tests by the lines an edit touches must select every test in the
spec.

## Cause

The port leaves the location body of `makeSingleTestResult` commented out, as a
TODO waiting on `stack-utils`. Upstream's code also does not fit Luau as is: it
finds jest-each frames by a directory on disk, reads a fixed frame for `.each`
tests, and expects a column.

## Change

`makeSingleTestResult` reads the test's callsite from its captured stack, as
upstream Jest does, with these deviations:

- A local `parseLine` stands in for `stack-utils`. A Luau frame is
  `source:line function name` or `source:line`, and carries no column, so the
  column is always 0.
- jest-each frames are found by the chunk name of jest-each's `bind`.
- For an `.each` test, the frame after `eachBind` is the test file's frame,
  because the depth through `Array.forEach` and `pcall` is not fixed.

`test.todo` is declared with `function test.todo`, so it has a debug name for
`captureStackTrace` to trim through. The trim through `test` and `describe`
needs the `@rbxts-js/jest-util` patch, which handles callable-table callsites.

## Removal

The upstream PR is closed without a merge. Drop this change when a release
reports test locations in results on its own. Before dropping it, confirm a
coverage run of `jest-roblox-cli` still records the `it(` line of a bare test, a
nested test, and an `each` row.
