---
patch: jest-runtime@3.21.0-ts.2.patch
files:
  - src/init.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/issues/51
  - https://github.com/Roblox/jest-roblox/pull/52
---

# Copies of `expect` in one test file must share their matchers

## Problem

With
[`matchers-object-per-test-file.md`](../expect/matchers-object-per-test-file.md),
`expect` keeps its state and matchers in a module and not in `_G`. One test file
can load more than one copy of `expect`: for `setupFiles`, after
`jest.resetModules()`, and in `jest.isolateModules()`. Each copy would load its
own module, so a matcher from `setupFiles` would not exist in the tests.

## Cause

`Runtime:requireModule` in `src/init.lua` picks the module registry by who
requires the module, and `jest.resetModules()` clears the registry of the test
code.

## Change

`requireModule` always loads `jestMatchersObject_extracted` from the internal
registry, which lives until the runtime of the test file is torn down. It finds
the module by name, because a Wally install holds only a link to `expect`.

## Removal

Drop this change together with the `expect` change.
