# Authored coverage fixtures

`src/` holds TypeScript sources. `sloptor/` and `roblox-ts/` hold the Luau and
source maps each compiler builds from them, unedited. Tests compare the authored
items and counts against these outputs, so rebuild them only with the versions
below. The two compilers lower `switch` and some call wrapping differently, and
their source maps differ. `roblox-ts/` is the output of the original fork and
stays as a regression fixture. `rejected.ts`, `getter.ts` and
`nullish-getter.ts` hold the sources that the
[coverage reference](../../../skills/jest-roblox-cli/references/coverage.md#file-ownership)
lists as refused, and the indexed `??=` that both compilers accept. Sloptor reads
a logical assignment target once, so it accepts the member and indexed `&&=` and
`||=` in them; the fork does not.

| Folder       | Compiler                        |
| ------------ | ------------------------------- |
| `sloptor/`   | Sloptor `3.0.1`                 |
| `roblox-ts/` | `@isentinel/roblox-ts` `4.0.12` |

To rebuild, copy `src/` into a roblox-ts project with source maps enabled,
compile it with each compiler, and copy each `*.luau` and `*.luau.map` here with
LF line endings. Keep `sourcesContent` in the maps: the unit fixtures read the
TypeScript source from it.
