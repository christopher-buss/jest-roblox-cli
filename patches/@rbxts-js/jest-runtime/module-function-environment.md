---
patch: jest-runtime@3.21.0-ts.2.patch
files:
  - src/init.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/pull/21
---

# Cached module functions keep finished test files alive

## Problem

When many test files run in one process, the memory of each finished test file
is not freed. In a run of 16 spec files in one Luau process, each spec holds
100-240 MB, so the peak working set reached 8,199 MB.

## Cause

The runner keeps one cache of module functions (`_loadedModuleFns`) for the
whole run and shares it with the `Runtime` of each test file. A require sets the
module function's environment to the sandbox of the requiring file, and nothing
sets it back. Each cached function keeps the sandbox of the last file that
required it, and that sandbox reaches the file's `Runtime`, its module registry,
and its test callbacks.

## Change

`Runtime:teardown` sets each cached module function back to the default
environment that the cache stored when it first loaded the function. Each
require sets a new sandbox before the function runs, so the reset environment
never runs module code.

This change frees memory only together with the `@rbxts-js/timers` patch, which
cancels the thread of a cleared timeout. With either patch alone the settled Lua
heap still grows from 40 MB to about 690 MB over 8 spec files; with both it
stays at 40-81 MB.

## Removal

Drop this change when a release includes the upstream PR. Before dropping it,
confirm the peak working set of a run of many spec files in one process does not
grow with the number of spec files.
