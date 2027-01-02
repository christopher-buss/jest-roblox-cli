---
patch: jest-util@3.21.0-ts.2.patch
files:
  - src/globsToMatcher.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/issues/34
  - https://github.com/Roblox/jest-roblox/pull/35
---

# Discover tests faster when selecting files by path

## Problem

Selecting a list of test files can spend more time finding the files than
running their tests. The cost grows with both the number of requested paths and
the number of candidate files.

## Cause

`SearchSource` appends `?(.lua|.luau)` to each `testMatch` pattern.
`globsToMatcher` runs every compiled Picomatch matcher against every candidate,
even when a literal filename is absent from the path.

## Change

For a positive pattern such as `**/tests/alpha.test?(.lua|.luau)`, skip
Picomatch when the candidate does not contain `alpha.test`. Picomatch still
checks the directory and extension for possible matches. Exclusions and
wildcards still run in their original order.

## Removal

Drop the `globsToMatcher.lua` change when the installed Jest version skips these
unnecessary matches. Keep the separate `ErrorWithStack.lua` change until its own
removal condition is met.
