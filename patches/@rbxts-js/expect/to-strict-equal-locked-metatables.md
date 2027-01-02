---
patch: expect@3.21.0-ts.2.patch
files:
  - src/utils.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/issues/2
  - https://github.com/Roblox/jest-roblox/pull/42
---

# toStrictEqual rejects equal values with locked metatables

## Problem

`expect("a").toStrictEqual("a")` fails, and so does `toStrictEqual` on equal
Roblox datatypes such as `Vector3`, on the same Instance, on LuauPolyfill
symbols, on `Object.None`, and on tables whose metatable has no `__index` or
sets `__metatable`.

## Cause

`typeEquality` in `src/utils.lua` calls `getmetatable` on every value and
compares the `__index` of both metatables. For strings and datatypes,
`getmetatable` returns the string "The metatable is locked", and a metatable
without `__index` has nothing to compare.

## Change

Values of the same `typeof` that are not tables pass. Tables pass when
`getmetatable` returns the same value for both, or when both metatables hold the
same `__index`. `rawequal` and `rawget` keep metamethods from running.

## Removal

Drop this change when a jest-roblox release accepts these values in
`toStrictEqual`. Before dropping it, confirm `expect("a").toStrictEqual("a")`
and `toStrictEqual` on two equal `Vector3` values pass.
