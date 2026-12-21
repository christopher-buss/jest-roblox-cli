---
patch: timers@1.2.5-ts.1.patch
files:
  - src/makeIntervalImpl.lua
kind: upstream-fix
upstream: []
---

# Cleared intervals keep their callback alive

## Problem

After `clearInterval`, the interval's callback stays in memory until the next
tick's wake time.

## Cause

`clearInterval` only marks the interval cancelled. The `task.delay` thread of
the next tick stays scheduled and holds the callback. This is the same leak as
`clearTimeout`, in the interval implementation.

## Change

Each tick stores the thread that `delayImpl` returns, and `clearInterval`
cancels it with `task.cancel`. The callback forgets the thread when it runs, and
schedules the next tick only if the interval is still scheduled after the
callback, so a callback that clears its own interval schedules nothing. A
`delayImpl` that returns no thread keeps the old behavior.

Jest uses `setTimeout`, not `setInterval`, for test timeouts, so this change
affects only code under test that calls `setInterval`.

## Removal

No upstream issue or PR exists. Drop this change when a release of
`@rbxts-js/timers` cancels the thread on `clearInterval`. Before dropping it,
confirm that `clearInterval` cancels the scheduled thread, and that a callback
that clears its own interval schedules no next tick.
