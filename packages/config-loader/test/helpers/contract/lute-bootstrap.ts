interface BootstrapCase {
	readonly base?: { readonly roots: Array<string> };
	readonly call?: string;
	readonly evaluate: string;
	readonly files: Record<string, string>;
	readonly list?: true;
	readonly title: string;
}

const VALUE = "<<config-loader:luau-config-value>>";
const FUNCTIONS = "<<config-loader:luau-config-functions>>";

export const luteBootstrapCases = {
	array: {
		call: `\n${VALUE}[{"value":["b"]}]\n`,
		evaluate: `\n${FUNCTIONS}[[2,"roots"]]\n\n${VALUE}[{"name":"a"},{"name":"b"}]\n`,
		files: {
			"widget.config.luau":
				'return { { name = "a" }, { name = "b", roots = function() return { "b" } end } }',
		},
		list: true,
		title: "functions in array elements",
	},
	computed: {
		evaluate: `\n${VALUE}{"threshold":2}\n`,
		files: { "widget.config.luau": "return { threshold = 1 + 1 }" },
		title: "a computed config without functions",
	},
	extended: {
		base: { roots: ["default"] },
		call: `\n${VALUE}[{"value":["base"]}]\n`,
		evaluate: `\n${FUNCTIONS}[["roots"]]\n\n${VALUE}{"extends":"./base.luau"}\n`,
		files: {
			"base.luau": 'return { roots = { "base", "drop" } }',
			"widget.config.luau":
				'return { extends = "./base.luau", roots = function(below) return { below[1] } end }',
		},
		title: "a function called with an extended layer",
	},
	single: {
		call: `\n${VALUE}[{"value":["own"]}]\n`,
		evaluate: `\n${FUNCTIONS}[["roots"]]\n\n${VALUE}{}\n`,
		files: {
			"widget.config.luau": 'return { roots = function() return { "own" } end }',
		},
		list: true,
		title: "a single config loaded as a list",
	},
} satisfies Record<string, BootstrapCase>;

export const luteBootstrapContract: ReadonlyArray<BootstrapCase> = [
	luteBootstrapCases.array,
	luteBootstrapCases.computed,
	luteBootstrapCases.extended,
	luteBootstrapCases.single,
];
