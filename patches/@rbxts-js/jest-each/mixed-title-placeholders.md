---
patch: jest-each@3.21.0-ts.2.patch
files:
  - src/table/format.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/issues/38
  - https://github.com/Roblox/jest-roblox/pull/39
---

# Mixed `each` title placeholders fill out of order

## Problem

An `each` title that mixes `%i`, `%f`, `%o` or `%O` with `%s`, `%d` or `%j` puts
the values in the wrong placeholders. `"signs %i as %s"` with the row
`[-1, "negative"]` renders as `signs %i as -1`.

## Cause

`formatTitle` gives each row value to `format` one at a time. `format`
substitutes only `%s`, `%d`, `%j` and `%%`, so a value meant for another
placeholder goes into the next `%s`, `%d` or `%j`, and the placeholder stays in
the title.

## Change

`format` also substitutes `%i`, `%f`, `%o` and `%O`, as Node's `util.format`
does. `%i` and `%f` read the value like `parseInt` and `parseFloat`, so `"42px"`
gives `42` for `%i` and a value with no leading number gives `nan`. `%o` and
`%O` print the value with the polyfill `inspect`. `%c` stays unsupported.

## Removal

Drop this change when a jest-roblox release includes the upstream PR. Before
dropping it, confirm that the `r-engine` e2e records the fixture test
`shared example signs -1 as negative`.
