return {
	luau = {
		languagemode = "strict",
		linterrors = false,
		lint = {
			["*"] = true,
		},
		typeerrors = true,
		aliases = {
			lute = "~/.lute/typedefs/1.0.1/lute",
			std = "~/.lute/typedefs/1.0.1/std",
		},
	},
	lute = {
		lint = {
			ignores = {
				"test/fixtures/**",
				"test/e2e/fixtures/**",
				"test/luau/plugin-session-ownership.harness.luau",
			},
			ruleconfigs = {
				unused_variable = { ignores = { "test/luau/*.harness.luau" } },
			},
		},
	},
}
