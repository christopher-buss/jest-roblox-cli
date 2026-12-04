# config-loader

The loader that finds, merges and validates a Luau tool's config files.

## Language

**Layer**: the settings one source declares: a config file, the tool's defaults,
its environment or its flags.

**Base**: the layer under every config file, given by the tool. A function value
in the lowest file receives its value; the loaded config holds it only at key
paths a file sets.

**Function value**: a setting written as `(below) => merged`, which receives the
merged value of the layers below it.

**Array export**: a config file that exports a list of configs. Only a tool that
opts in reads one.
