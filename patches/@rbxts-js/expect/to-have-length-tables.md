---
patch: expect@3.21.0-ts.2.patch
files:
  - src/matchers.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/pull/30
---

# toHaveLength rejects tables that have a length

## Problem

`expect(t).toHaveLength(n)` throws a matcher error ("received value must have a
length property whose value must be a number") for a table with holes, such as
`{ 1, nil, 3 }`, or with a key that is not a positive integer, such as
`{ 1, 2, a = 3 }`. `#t` has a value for both tables, so `expect(#t).toBe(n)`
passes where `toHaveLength` throws. A table whose metatable `__index` holds a
`length` method, such as a class instance, fails with the method as its received
length.

## Cause

`toHaveLength` in `src/matchers.lua` accepts a table only when `Array.isArray`
returns true or when its `length` value is a number. Its length read then tests
`received.length ~= nil`, not that the value is a number, so a `length` function
found through `__index` replaces `#received`.

## Change

`toHaveLength` reads a table's `length` value once. A number gives the length;
else the length operator `#` does, which obeys `__len`. Only a value that is not
a table or a string throws the matcher error. `{ a = 9 }` now fails with length
0, not a matcher error.

## Removal

Drop this change when a jest-roblox release accepts every table in
`toHaveLength`. Before dropping it, confirm `toHaveLength` passes for
`{ 1, nil, 3 }` and for a table with a `length` method in its `__index`.
