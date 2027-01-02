---
patch: jest-mock@3.21.0-ts.2.patch
files:
  - src/init.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/pull/12
---

# Mock functions lack mockResolvedValue and mockRejectedValue

## Problem

`mock.mockResolvedValue(1)` throws "attempt to call a nil value". The same holds
for `mockResolvedValueOnce`, `mockRejectedValue` and `mockRejectedValueOnce`.
The `@rbxts/jest-globals` types declare all four, so the call type-checks and
fails at runtime.

## Cause

`_makeComponent` in `src/init.lua` does not define the four methods.

## Change

`src/init.lua` requires `Packages.Promise` and defines the four methods in Jest
order. Each one calls `mockImplementation` or `mockImplementationOnce` with a
function that returns `Promise.resolve(value)` or `Promise.reject(value)`.

The published `package.json` does not list the Promise package. The change does
not add it: the `@rbxts-js` Rojo mount puts every package in one folder, and
other jest packages already install Promise there.

## Removal

Drop this change when a jest-roblox release defines these methods. Before
dropping it, confirm `mockResolvedValue` works in the live-place fixture.
