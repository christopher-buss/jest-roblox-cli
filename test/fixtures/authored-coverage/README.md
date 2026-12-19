# Authored coverage fixtures

`src/` holds TypeScript sources. `sloptor/` and `roblox-ts/` hold the Luau and
source maps each compiler builds from them, unedited. Tests compare the authored
items and counts against these outputs, so rebuild them only with the versions
below. The two compilers lower `switch` and some call wrapping differently, and
`@isentinel/roblox-ts` drops the cases after the middle `default` of
`rejected.ts`. Their source maps differ.

| Folder       | Compiler                       |
| ------------ | ------------------------------ |
| `sloptor/`   | Sloptor `3.0.0-beta.5`         |
| `roblox-ts/` | `@isentinel/roblox-ts` `4.0.12` |

To rebuild, copy `src/` into a roblox-ts project with source maps enabled,
compile it with each compiler, and copy each `*.luau` and `*.luau.map` here with
LF line endings. Keep `sourcesContent` in the maps: the unit fixtures read the
TypeScript source from it.
