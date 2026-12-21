---
patch: jest-circus@3.21.0-ts.2.patch
files:
  - src/circus/legacy-code-todo-rewrite/jestAdapterInit.lua
  - src/circus/legacy-code-todo-rewrite/yieldToEngineIfNeeded.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/issues/49
  - https://github.com/Roblox/jest-roblox/pull/50
---

# Long synchronous test files hit the script timeout

## Problem

A test file with many synchronous tests fails with
`Script timeout: exhausted allowed execution time`, although every test passes.
On Open Cloud, a file of 7,000 tests of 1.5 ms each failed this way.

## Cause

The engine stops a script after about 10 s without a yield. Jest Roblox runs a
whole file in one resumption unless a test yields.

## Change

The new module `yieldToEngineIfNeeded.lua` returns a circus event handler. After
a test ends, is skipped or is a todo, or after a `beforeAll` or `afterAll` hook,
the handler returns a promise that resolves after `task.delay(0)` when one
second has passed since its last yield. `dispatch` awaits that promise, so the
file continues on the next frame. The handler never yields inside a test or
between a `beforeEach` and its test.

`jestAdapterInit.lua` registers the handler for each file, after the other
handlers.

## Removal

Drop this change when a jest-roblox release yields during long files. Before
dropping it, confirm the live-place pipeline e2e passes.
