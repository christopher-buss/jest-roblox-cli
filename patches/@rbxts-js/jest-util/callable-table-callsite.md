---
patch: jest-util@3.21.0-ts.2.patch
files:
  - src/ErrorWithStack.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/pull/13
---

# Stack trim fails for callable-table callsites

## Problem

An `ErrorWithStack` made with `test`, `describe`, or one of their `.only` and
`.skip` variants as its callsite keeps the Jest frames above the test file. The
jest-circus test-location port reads a fixed frame from this stack, so it cannot
find the test's line.

## Cause

`test`, `describe`, and their variants are callable tables. `captureStackTrace`
trims only the frames above a function, and the frame that the VM pushes for a
callable table is its `__call` metamethod.

## Change

When the callsite is a table, `ErrorWithStack.new` passes the table's `__call`
metamethod to `captureStackTrace`. A table without a metatable passes `nil`. The
jest-circus patch's `test-location-in-results` record holds the rest of the
port.

## Removal

The upstream PR is closed without a merge. Drop this change when a release
reports test locations in results on its own. Before dropping it, confirm a
coverage run of `jest-roblox-cli` still records the `it(` line of a bare test, a
nested test, and an `each` row.
