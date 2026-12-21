---
patch: timers@1.2.5-ts.1.patch
files:
  - src/makeTimerImpl.lua
kind: upstream-fix
upstream: []
---

# Cleared timeouts keep their callback alive

## Problem

When many test files run in one process, the memory of each finished test file
is not freed. A run of 16 spec files in one Luau process reached a peak working
set of 8,199 MB.

## Cause

`clearTimeout` only marks the timeout cancelled. The `task.delay` thread stays
scheduled and holds the callback until its wake time. jest-circus starts a
timeout for each test and hook, and that callback reaches the test, its thread,
and its upvalues. Under a virtual clock that moves about 0.3 s over 16 spec
files, the 5 s test timeouts never fire and never release their callbacks.

## Change

`setTimeout` stores the thread that `delayImpl` returns, and `clearTimeout`
cancels it with `task.cancel`. The callback forgets the thread when it runs. A
`delayImpl` that returns no thread keeps the old behavior.

This change frees memory only together with the `@rbxts-js/jest-runtime` patch
that resets cached module function environments on teardown. With both, the peak
working set of that run drops from 8,199 MB to 2,085 MB.

## Removal

No upstream issue or PR exists. Drop this change when a release of
`@rbxts-js/timers` cancels the thread on `clearTimeout`, or when the Jest
version in use no longer depends on this package. Before dropping it, confirm
the peak working set of a run of many spec files in one process does not grow
with the number of spec files.
