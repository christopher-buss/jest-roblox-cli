---
patch: expect@3.21.0-ts.2.patch
files:
  - src/init.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/issues/43
  - https://github.com/Roblox/jest-roblox/pull/44
---

# expect() builds every matcher on every call

## Problem

Each `expect(value)` call costs time in proportion to the number of registered
matchers, not to the matchers the test uses. Suites with many assertions, or
with `expect.extend` matchers, spend most of their assertion time there.

## Cause

`expect_` in `src/init.lua` loops over all matchers and builds six wrappers for
each: the plain matcher, `never`, and the `resolves` and `rejects` forms.

## Change

Each of the six namespaces gets a metatable whose `__index` builds the wrapper
for a matcher name on first access and caches it with `rawset`. Unknown names
still return `nil`.

## Removal

Drop this change when a jest-roblox release builds matchers on access. Before
dropping it, confirm the release builds no matcher before its first access.
