---
patch: jest-runner@3.21.0-ts.2.patch
files:
  - src/runTest.lua
kind: upstream-fix
upstream:
  - https://github.com/Roblox/jest-roblox/issues/48
---

# The in-band runner waits a frame after every test file

## Problem

A run of many small test files spends most of its time waiting. On Open Cloud,
251 files with one empty test each took 4.90 s and 251 frames; without the wait
they took 3.65 s and 3 frames.

## Cause

`runTestInternal` in `src/runTest.lua` resolves each file's result through
`task.delay(0)`. This ports Node's `setImmediate`, which costs microseconds. In
Roblox, `task.delay(0)` resumes on the next frame, about 16.7 ms at 60 Hz.

## Change

`runTestInternal` returns the result directly. Console output is still buffered
in each result, so the reporters print all of it.

A run no longer gets a frame between files. A deferred callback that a test
leaves pending can run during the next file.

The change needs the awaited in-band loop in
[`await-each-in-band-file.md`](await-each-in-band-file.md): without the frame,
the chained loop overflows the C stack.

## Removal

The upstream issue has no PR. Drop this change when a jest-roblox release
resolves each file's result without a frame. Before dropping it, confirm the
live-place pipeline e2e passes.
