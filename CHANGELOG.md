# @isentinel/jest-roblox

## 0.5.2

### Patch Changes

- perf(roblox-runner): make the precompile plugin only for unit tests

- fix: let a studio host serve runs of another version

  `jest-roblox studio-host` refused each run whose jest-roblox version was not its
  own. It now compares the version of the messages between the two, so a run and a
  host of different versions work together while those messages stay the same.

- fix: read a studio log again until its command line

  Studio writes its log header in pieces. A poll that read only the first line
  marked the log as read, so a run could report that Studio did not start while
  its log grew. A log is now read again until its command line is complete.

  When a run finds no Studio log, the error names the last launch step and no
  longer says that Studio is not logged in.

- fix: skip hidden rojo project files in the project search

  When a config names no Rojo project, the search no longer takes a file whose name starts with a dot.
  Before, a layout project from an earlier run came before the package's own project file.

- perf: call external modules directly in tests

  By default Vitest puts a Proxy around each external module that has a default export, and each
  call of an import reads through it. The shared Vitest config now turns this off, so a test gets
  the module that Node gives.

- perf: read only the package's own files in the boundaries check

  The shared dependency-cruiser config no longer follows an import out of the
  package that it checks. Each import is still resolved and judged. The check does
  not parse the files of the other workspace packages any more.

- perf(deps): start stryker mutant runs with the likely killer test

  The checkers start beside the dry run, and a late worker starts only when it
  pays off.

- perf: read only the core count of the windows processor

  Without a fixed worker count, each `r-engine` run on Windows waited about 1.3 s
  for the PowerShell call that counts the physical cores. The call read every
  property of `Win32_Processor`, and `LoadPercentage` alone takes more than one
  second. The CLI now asks for `NumberOfCores` only, so the call takes about
  0.3 s. The count, the timeout and the fallback do not change.

- fix: correct the package files, fixture paths and check configs

  - Leave the loader test files out of the npm package.
  - Mount the live fixture's Jest packages from its own `node_modules`, and
    correct its rebuild steps.
  - Make `knip` and `boundaries` pass at the root and in every package.
  - Add the end-to-end specs of `packages/vitest-utils`.
  - Correct the licence link and the setup steps, and remove the broken `dev` task.

- perf: keep coverage maps out of the coverage place

  Each coverage map was a `.json` file in the folder that Rojo mounts, so Rojo built it into the
  place as a ModuleScript. The maps are now `<module>.cov-map` files, which Rojo skips. The coverage
  place of a project with 1,016 Luau files goes from 1.21 MB to 0.76 MB, and `rojo build` has less to
  do on each coverage run that changes the place. Coverage reports are the same.

  A coverage run also left a JSON module of your own out of the place when its name ended in
  `.cov-map.json`. Such a module now stays in.

  The first coverage run after the update instruments all files again. A tool that opens the maps
  must read their path from `coverageMapPath` in the coverage manifest.

- fix: build places when a link leads to the project folder

  The staged Rojo project holds each `$path` relative to its own folder. The CLI
  counted the `..` segments from the path as given, but macOS and Linux count them
  from the real folder. When a symbolic link changed the folder depth, a mount
  outside the linked tree resolved to a folder that does not exist, and
  `rojo build` failed. The CLI now uses the real project folder for the relative
  paths and for the project file that it gives to Rojo.
