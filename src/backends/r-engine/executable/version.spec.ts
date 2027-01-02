import { describe, it } from "vitest";

import { readRengineVersion } from "./version.ts";

describe(readRengineVersion, () => {
	it("should return the version of a release at the minimum", ({ expect }) => {
		expect.assertions(1);

		expect(readRengineVersion({ printed: "r-engine 0.30.0\n", rEnginePath: "r-engine" })).toBe(
			"0.30.0",
		);
	});

	it("should refuse a release below the minimum that the caller names", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			readRengineVersion({
				minimumVersion: "0.41.0",
				printed: "r-engine 0.40.9",
				rEnginePath: "r-engine",
			});
		}).toThrow("needs r-engine 0.41.0 or newer");
	});

	it("should accept a newer minor release with a lower patch", ({ expect }) => {
		expect.assertions(1);

		expect(readRengineVersion({ printed: "r-engine 0.31.0", rEnginePath: "r-engine" })).toBe(
			"0.31.0",
		);
	});

	it("should accept a pre-release or build suffix", ({ expect }) => {
		expect.assertions(2);

		expect(
			readRengineVersion({ printed: "r-engine 0.31.0-canary", rEnginePath: "r-engine" }),
		).toBe("0.31.0-canary");
		expect(
			readRengineVersion({ printed: "r-engine 0.30.0+abc", rEnginePath: "r-engine" }),
		).toBe("0.30.0+abc");
	});

	it("should refuse an older release with a suffix", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			readRengineVersion({ printed: "r-engine 0.26.0-canary", rEnginePath: "r-engine" });
		}).toThrow('printed "r-engine 0.26.0-canary"');
	});

	it("should name the path and the printed text when the release is older", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			readRengineVersion({ printed: "r-engine 0.29.9", rEnginePath: "bin/r-engine" });
		}).toThrow(
			'The r-engine backend needs r-engine 0.30.0 or newer, but "bin/r-engine --version" printed "r-engine 0.29.9".',
		);
	});

	it("should accept parts of more than one digit", ({ expect }) => {
		expect.assertions(2);

		expect(readRengineVersion({ printed: "r-engine 10.0.0", rEnginePath: "r-engine" })).toBe(
			"10.0.0",
		);
		expect(readRengineVersion({ printed: "r-engine 0.30.10", rEnginePath: "r-engine" })).toBe(
			"0.30.10",
		);
	});

	it("should refuse text before or after the version", ({ expect }) => {
		expect.assertions(2);

		expect(() => {
			readRengineVersion({ printed: "r-engine v0.30.0", rEnginePath: "r-engine" });
		}).toThrow('printed "r-engine v0.30.0"');
		expect(() => {
			readRengineVersion({ printed: "r-engine 0.30.0 beta", rEnginePath: "r-engine" });
		}).toThrow('printed "r-engine 0.30.0 beta"');
	});

	it("should refuse text that names no version", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			readRengineVersion({ printed: "lute 1.0.0", rEnginePath: "r-engine" });
		}).toThrow('printed "lute 1.0.0"');
	});
});
