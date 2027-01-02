---
patch: jest-diff@3.21.0-ts.3.patch
files:
  - src/init.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/issues/53
  - https://github.com/Roblox/jest-roblox/pull/54
---

# A failing `toEqual` on large tables is slow

## Problem

When `toEqual` or `toStrictEqual` fails on tables that print as many lines, the
matcher takes most of its time to make the diff. On Open Cloud a failure with
1,002 lines takes about 330 ms, and one with 4,002 lines about 4.5 s.

## Cause

`getObjectsDifference` in `src/init.lua` splits the four printed texts into
lines with `String.split` of LuauPolyfill. For each line, that function counts
the UTF-8 characters of the text again, so the cost is the number of lines times
the number of characters.

## Change

The four calls use the native `string.split`, as the other calls in the file do.
The same failures take about 52 ms and 330 ms.

The polyfill gives an error for text that is not valid UTF-8, and the native
function does not. The diff then holds the invalid bytes, and
`separateMessageFromStack` in `jest-message-util` cannot read them: the full
test file fails, where before only the test failed. `toBe` on two such strings
has the same result with and without this change.

## Removal

Drop this change when a jest-roblox release includes PR #54. Before dropping it,
confirm `getObjectsDifference` does not call `String.split`.
