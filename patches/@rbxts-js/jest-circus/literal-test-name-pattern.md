---
patch: jest-circus@3.21.0-ts.2.patch
files:
  - src/circus/combined.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/pull/19
---

# Test name patterns with many names run slowly

## Problem

A run narrowed by a `testNamePattern` that lists many test names is slow. A
397-test suite narrowed by 300 test names took 211 s.

## Cause

The pattern compiles to a luau-regexp `RegExp`, which backtracks through every
alternative at every start position. The cost of one match grows with the number
of names, and jest-circus matches each test name more than once.

## Change

When the pattern is exactly one group of `|`-separated literals with every
metacharacter (`$()*+.?[]^{|}\`) escaped, jest-circus matches each test name
with a plain substring find for each literal. Any other pattern still builds the
`RegExp`. A tool that builds the pattern by escaping each test name with that
set and joining the names into one group takes the fast path.

The match ignores ASCII case, like the `RegExp` it replaces, which jest-circus
builds with the `i` flag. A case-sensitive fast path would select fewer tests
than the `RegExp` does.

## Removal

The upstream PR is closed without a merge. Drop this change when a release
matches escaped literal groups without backtracking. Before dropping it, confirm
a 397-test suite narrowed by 300 escaped test names runs no slower than with it.
