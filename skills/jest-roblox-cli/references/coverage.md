# Coverage

Enable with `--coverage`. The pipeline: instruments compiled Luau into a shadow
copy (`.jest-roblox/coverage/`) → rewrites the Rojo project to point at it →
builds the place with `rojo build` → runs tests → collects hit counts → maps
Luau spans back to source via source maps → generates reports and checks
thresholds.

## Prerequisites

[rojo](https://rojo.space) on PATH, typically installed via `mise` or `rokit`.

Run on `studio-cli` or `open-cloud`. The attached `studio` backend builds the
coverage place to `.jest-roblox/place/`, which is not the place Studio serves.

## CLI Flags

| Flag                  | Purpose                                                                                                                      | Default        |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `--coverage`          | Enable coverage collection                                                                                                   | `false`        |
| `--no-coverage`       | Disable coverage for this run, overriding `collectCoverage` in config (skips instrumentation, so it runs at plain-run speed) | -              |
| `--coverageDirectory` | Output directory                                                                                                             | `"coverage"`   |
| `--coverageReporters` | Reporter list                                                                                                                | `text`, `lcov` |

Supported reporters: `clover`, `cobertura`, `html`, `html-spa`, `json`,
`json-summary`, `lcov`, `lcovonly`, `none`, `teamcity`, `text`, `text-lcov`,
`text-summary`.

Config fields live under `test:` (see [configuration](configuration.md));
`luauRoots` stays at config root and must be a relative path.

## Agent mode

With the `agent` formatter (the default inside an AI agent, detected via
`std-env`) the terminal text reporters trim to minimize tokens:

- `skipFull` hides fully-covered files, so the table lists only what still needs
  tests, with their uncovered line numbers.
- The `flat` summarizer disambiguates same-named files by path suffix
  (`...nt/ui/index.ts`) instead of repeating `index.ts`.
- Fully covered → one line: `Coverage: 100% (N files)`.
- Partially covered → the trimmed table plus a totals line with raw counts:
  `Coverage: 84% stmts (16/19) | 100% branch (4/4) | …`.
- A filtered run (files, `--testPathPattern`, `--project`) narrows the table to
  the source files of the matched specs or the selected projects; workspace mode
  keeps the full table. The totals line and the thresholds keep every file. When
  a threshold fails, a `Not shown: N files below 100% outside this filter.` line
  counts the files that the narrowed table hides.

File reporters (`lcov`, `json`, …) are unaffected. `--verbose` opts out.

## Thresholds

Configure in `jest.config.ts`; the run exits non-zero if any metric falls below
its configured value:

```typescript
const config = {
	test: {
		coverageThreshold: {
			branches: 70,
			functions: 80,
			statements: 80,
		},
	},
};
```

The thresholds judge every file in the coverage report, also on a filtered run
(files, `--testPathPattern`, `-t`, `--project`). With a `collectCoverageFrom`
list, that is every matching file, so give a filtered run `--no-coverage`.
Without a list, a filtered run judges only the files it loaded.

## The coverage universe

The universe is the set of files that the report lists and the threshold judges.
`collectCoverageFrom` and `coveragePathIgnorePatterns` narrow it.

With no `collectCoverageFrom` (or an empty list), the universe is the files the
run loaded, minus `*.client.*` / `*.server.*` scripts and
`coveragePathIgnorePatterns`. A file that no test loads is not in the report and
does not count against `coverageThreshold`. This matches Jest and Vitest.

With a non-empty `collectCoverageFrom`, the universe is every file that matches
it, minus `coveragePathIgnorePatterns`. A matching file that no test loads shows
0% and counts against `coverageThreshold`. The globs apply as given, with no
implicit exclusion: to leave out `*.client.*` / `*.server.*` scripts, which
Roblox cannot require, add `"!**/*.client.*"` and `"!**/*.server.*"`. A list of
only `!` patterns selects every file except those.

`coveragePathIgnorePatterns` matches the **TypeScript source path** with
substring semantics (Jest-style), so a file-level glob like `**/index.ts`
excludes barrel files at any depth, even when no test requires them.

The universe also decides which files get probes at all. A file outside it is
mirrored into the shadow directory verbatim instead of instrumented, so the
place stays loadable but the run never carries hit counts the report would
discard. That matters on Open Cloud, which rejects a task returning more than 4
MiB with `OUTPUT_SIZE_LIMIT_EXCEEDED`: a place probed across its whole source
tree can spend most of that budget on files no report asks about. Narrowing
`collectCoverageFrom` is the lever; `luauRoots` and `coveragePathIgnorePatterns`
cut whole roots the same way.

Paths anchor on `rootDir`. Workspace mode applies the same rule per package; see
[workspace](workspace.md#coverage).

<!-- prettier-ignore -->
> [!WARNING]
> A universe that matches no file yields an empty report, and an empty report
> passes `coverageThreshold` vacuously: there is no file to fall short. Check
> the report lists the files you expect before trusting a threshold.

Changing either set of globs, or the `rootDir` they anchor to, instruments the
files that enter the universe and copies the files that leave it verbatim; the
other files keep their cached copies. `--no-coverage-cache` forces a clean
re-instrumentation.

## File ownership

Without `coverageOwnership`, a Luau file with a `.luau.map` beside it is
reported at the locations of its source, and every other file is reported as
Luau. A project that mixes hand-written Luau and compiled output can declare the
origin of each file instead:

```typescript
const config = {
	test: {
		coverageOwnership: {
			complete: true,
			files: [
				{ origin: "native", path: "out/vendor/switch.luau" },
				{
					origin: "generated",
					path: "out/math.luau",
					sha256: "<sha256 of out/math.luau>",
					source: { path: "src/math.ts", sha256: "<sha256 of src/math.ts>" },
					sourceMap: { path: "out/math.luau.map", sha256: "<sha256 of the map>" },
				},
			],
		},
	},
};
```

Paths are relative to `rootDir`. Each `sha256` is the hex SHA-256 of the file
when the build wrote it.

- A `native` file keeps all its Luau statements, functions and branches, even
  when a map sits beside it.
- A `generated` file is reported at its source locations, through the declared
  map. Its statements and functions are those of the TypeScript source: a
  statement counts once each time it starts, even when its first operation
  throws, and a function counts once per call. Code the compiler adds, such as a
  synthetic constructor, is not counted. The source decides whether
  `collectCoverageFrom` selects the file.
- The branches of a `generated` file are the decisions of its TypeScript source:
  `if`, `?:`, each operand of `&&`, `||` and `??`, `?.`, `&&=`, `||=` and `??=`
  on a local, a field or an index by a local key, a default parameter, and each
  `case` and `default` of a `switch`. An arm counts once each time it runs. A
  check the compiler adds has no arm.
- In a `generated` file, `// cov ignore next`, `// cov ignore if` and
  `// cov ignore else` in the TypeScript remove the decision or the arm at its
  source position.
- With `complete: true`, every Luau file that `files` does not list is native.
  With `complete: false`, an unlisted file is covered as without the option, and
  the run prints a warning that names each unlisted file with a map beside it.

Before it builds the place, the run checks each selected `generated` file. It
fails, and names the file and the reason, when a path is not normalized, a file
is listed twice, a file is missing, its bytes differ from its `sha256`, or the
map is not a version 3 map that names exactly the declared source. It also fails
with each `{ path, reason }` in the declaration's optional `issues`, which a
build reader sets when it cannot trust a build record; a run without coverage
ignores them. From `runJestRobloxAsync`, the failure is a
`CoverageOwnershipError` whose `issues` list each file and reason. Change a
declaration and the run instruments again only the files whose entry changed.

The run also fails before upload when the compiled Luau gives no single place to
count a TypeScript statement, function or branch arm. The message names each
item as `file:line:column Construct: reason`, with the file relative to
`rootDir`. From `runJestRobloxAsync`, the failure is an `AuthoredCoverageError`
whose `issues` list each item. Change the code, or put `// cov ignore next`
above the item.

These sources fail on both Sloptor and `@isentinel/roblox-ts`, unless noted:

| Source                                                                             | Why                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `const [] = [];`                                                                   | The compiler erases it.                                                                                                                                                                                                                                                                            |
| `h.f &&= g();`, `h.f \|\|= g();`, `h[k] &&= g();`, `h[k] \|\|= g();`               | Only when the Luau reads the target twice and stores on both paths, as `@isentinel/roblox-ts` and Sloptor before `3.0.1` do. A getter that returns `7` and then `false` makes `&&=` keep `7` without calling `g`, and `\|\|=` call `g`. TypeScript reads once: `&&=` calls `g`, `\|\|=` keeps `7`. |
| `switch (v) { case "a": return 10; default: return 30; case label(): return 20; }` | Only `@isentinel/roblox-ts`: it drops the cases after `default`, so `v = "c"` with `label()` returning `"c"` returns `30` and never calls `label`.                                                                                                                                                 |

## Ignoring code inline

A comment in the compiled Luau removes code from instrumentation without
excluding the whole file:

| Directive            | Removes                                                                                        |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `-- cov ignore next` | The next statement or function expression, with every statement, function and branch inside it |
| `-- cov ignore if`   | The `then` arm of the next `if` and everything in its body                                     |
| `-- cov ignore else` | The final `else` arm of the next `if` chain, or its implicit `else` when it has none           |

Removed code is not in the coverage map: it shows no uncovered span and does not
count toward `coverageThreshold`. The block form (`--[[ cov ignore next ]]`)
works too, and text after the hint is free, so `-- cov ignore next: unreachable`
records a reason.

A directive applies to the node that starts right after it, with only whitespace
and other comments between, and a directive with no such node does nothing,
without a warning. So a trailing `local a = 1 -- cov ignore next` removes the
statement on the next line, and `ignore if`/`ignore else` work only above the
head of an `if` chain: before an `elseif`, an `else`, or a statement that is not
an `if`, they do nothing.

A directive cannot remove one operand of `and`/`or` or one arm of an `if`
expression (`if a then b else c`). Put `-- cov ignore next` above the statement
that holds it to remove that whole statement.

```lua
local function parse(value)
	-- cov ignore if
	if typeof(value) ~= "string" then
		error("expected a string")
	end
	return value
end
```

From roblox-ts, write `// cov ignore next` on the line above a TypeScript
statement. roblox-ts carries a statement's leading comments into the Luau
(unless `removeComments` is on), but not comments before `else` or a `case`
clause, so put `ignore if`/`ignore else` above the `if` itself. roblox-ts
compiles `switch` to `repeat … until true` and a `default` body to plain
statements, not an `else` arm, so put `// cov ignore next` above each statement
of a dead `default`. A TypeScript statement that compiles to several Luau
statements gets the directive above the first one only. When roblox-ts puts
setup statements (such as `local _condition = ...`) before an `if`,
`// cov ignore if` lands on the setup statement and does nothing; read the
compiled Luau to see where a directive landed.

## Generated Files

The `.jest-roblox/coverage/` directory holds instrumented Luau files and
manifests. Add the umbrella to `.gitignore`:

```gitignore
.jest-roblox/
```
