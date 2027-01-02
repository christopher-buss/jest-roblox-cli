# Config loader

`@isentinel/config-loader` is a package used to load a Luau tool's config file:
it finds the file, resolves `extends`, merges the layers and reads `.luau`
configs. It runs in Node.

## Use

The package is not published to npm. A tool lists it as a workspace dev
dependency, and its bundle includes it.

Give `loadConfigAsync` the config's name, an arktype schema and the variable
that names the tool's lute binary:

```ts
import { loadConfigAsync, mergeLayers } from "@isentinel/config-loader";

import { type } from "arktype";

const schema = type({ "roots?": "string[]", "threshold?": "number" }).onUndeclaredKey("reject");

const loaded = await loadConfigAsync(
	{ name: "widget", luteVariable: "WIDGET_LUTE_PATH", schema },
	{ base: defaults, cwd: process.cwd() },
);
const config = mergeLayers(defaults, loaded?.config ?? {}, flags);
```

## Behavior

- It finds `<name>.config.<extension>`, `.config/<name>.<extension>` or
  `.config/<name>.config.<extension>` in `cwd`, as c12 does, and refuses a
  folder that holds two. The extensions are c12's (`js`, `ts`, `mjs`, `cjs`,
  `mts`, `cts`, `json`, `jsonc`, `json5`, `yaml`, `yml`, `toml`) and `luau`.
- `extends` takes a path or a list of paths, relative to the file, or a package
  specifier. A path may leave out its extension or name a folder, whose config
  file is found as in `cwd`; an explicit config file resolves the same way. The
  first entry wins over later ones, and the extending file wins over all of
  them. A cycle is refused.
- Between files, records merge key by key, the upper scalar wins and lists join,
  the upper file's items first. A file's list replaces the `base` list, except
  at the key paths in the source's `joinsBase`, where the `base` items come
  last. The loaded config holds only the key paths a file sets.
- A function value `(below) => merged` receives the merged value of the layers
  below it, `base` included, and its result replaces that value. It is the way
  to remove a list item.
- `mergeLayers` merges the tool's own layers: records key by key, and a list or
  scalar replaces the one below.
- The schema validates each file after its function values resolve. Where it
  takes a list and refuses a record, an empty Luau table `{}` becomes `[]`.
- A `.luau` file that holds only literals is read without running it. Otherwise
  it runs in lute, found through the tool's variable, then `LUTE_PATH`, then
  `lute` on `PATH`. A function value may sit at any record key, not in a list;
  lute calls it with the value below in one more run.
- A file exports one config. `loadConfigListAsync` also accepts an array export:
  each element resolves its own `extends`, two or more elements each need a
  unique `name`, an element's error names its index, and `extends` cannot name
  an array export.

## Luau config types

`renderLuauConfigTypes` writes a Luau module from the tool's schema: a `Config`
type, the named types the tool lists, and a pass-through `defineConfig`. A value
a Luau config cannot hold, such as a function, is left out. A tool commits the
module and checks in a spec that it is current. `writeLuauConfigTypes` and
`ensureLuauConfigTypes` put a module in `~/<tool folder>/typedefs/<version>/`.

See the exported types for the rest of the API.
