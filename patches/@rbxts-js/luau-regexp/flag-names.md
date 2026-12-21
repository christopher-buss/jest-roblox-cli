---
patch: luau-regexp@0.3.0-ts.1.patch
files:
  - src/RegEx/init.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/luau-regexp/issues/4
---

# The i and s flags do nothing, and tostring breaks on a slash

## Problem

`RegExp("abc", "i")` does not match `"ABC"`, and `RegExp("a.b", "s")` does not
match `"a\nb"`. `tostring(RegExp("a/b"))` gives `/a\.b/`, not `/a\/b/`.

## Cause

`src/RegEx/init.lua` stores the `i` and `s` flags as `caseless` and `dotall`,
but the matcher reads `ignoreCase` and `dotAll`, which are never set.
`escape_fslash` appends `.` where it means `/`.

## Change

The matcher reads `caseless` and `dotall`. With `caseless`, a lowercase ASCII
letter in the pattern also matches its uppercase form, and the tokenizer no
longer uppercases letters inside a character set. `escape_fslash` appends `/`.

## Removal

The upstream repository is a read-only mirror, so no PR exists. Drop this change
when a luau-regexp release honors the `i` and `s` flags. Before dropping it,
confirm `RegExp("abc", "i"):test("ABC")` is true.
