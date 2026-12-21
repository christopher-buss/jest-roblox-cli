---
patch: jest-console@3.21.0-ts.2.patch
files:
  - src/helpers.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/issues/40
  - https://github.com/Roblox/jest-roblox/pull/41
---

# console methods throw on placeholders that Node formats

## Problem

`console.log("%i", 5)` throws, and so do `%f`, `%o`, `%O`, `%j` and `%c`. `%d`
with an argument that is not a string or number throws. An argument after `%%`
is lost.

## Cause

The formatter in `src/helpers.lua` counts `%s`, `%d` and `%j` placeholders and
passes the string to Luau `string.format`, which does not know the Node
placeholders.

## Change

The formatter is a port of Node v16.15.0 `formatWithOptionsInternal`. Each
placeholder consumes its own argument; a placeholder without an argument and an
unknown placeholder stay in the output; the remaining arguments are appended.
`%d` converts strings like JS `Number`. `%j` encodes through `RobloxShared`
`JSON.stringify`.

## Removal

Drop this patch when a jest-roblox release formats console placeholders like
Node `util.format`. Before dropping it, confirm `console.log("%i", 5)` prints
`5`.
