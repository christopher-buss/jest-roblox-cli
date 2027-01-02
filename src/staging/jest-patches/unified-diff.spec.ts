import { describe, it } from "vitest";

import { applyFileDiff, parseGitDiff } from "./unified-diff.ts";

const DIFF = [
	"diff --git a/src/init.lua b/src/init.lua",
	"index 1111111..2222222 100644",
	"--- a/src/init.lua",
	"+++ b/src/init.lua",
	"@@ -2,3 +2,3 @@ local A = 1",
	" local B = 2",
	"-local C = 3",
	"+local C = 30",
	" local D = 4",
	"@@ -6,2 +6,3 @@ local D = 4",
	" local F = 6",
	"+local G = 7",
	" return A",
	"diff --git a/src/other.lua b/src/other.lua",
	"--- a/src/other.lua",
	"+++ b/src/other.lua",
	"@@ -1,1 +1,1 @@",
	"-return 1",
	"+return 2",
	"",
].join("\n");

const SOURCE = [
	"local A = 1",
	"local B = 2",
	"local C = 3",
	"local D = 4",
	"local E = 5",
	"local F = 6",
	"return A",
	"",
].join("\n");

const PATCHED = [
	"local A = 1",
	"local B = 2",
	"local C = 30",
	"local D = 4",
	"local E = 5",
	"local F = 6",
	"local G = 7",
	"return A",
	"",
].join("\n");

function initDiff(): ReturnType<typeof parseGitDiff>[number] {
	return parseGitDiff(DIFF)[0]!;
}

function fileDiff(...lines: Array<string>): ReturnType<typeof parseGitDiff>[number] {
	return parseGitDiff(["diff --git a/f.lua b/f.lua", ...lines].join("\n"))[0]!;
}

describe("unified-diff", () => {
	describe(parseGitDiff, () => {
		it("should read each file with its path inside the package", ({ expect }) => {
			expect.assertions(1);

			expect(parseGitDiff(DIFF).map((file) => file.path)).toStrictEqual([
				"src/init.lua",
				"src/other.lua",
			]);
		});

		it("should split each hunk into old and new lines", ({ expect }) => {
			expect.assertions(1);

			expect(initDiff().hunks[0]).toStrictEqual({
				after: ["local B = 2", "local C = 30", "local D = 4"],
				before: ["local B = 2", "local C = 3", "local D = 4"],
				header: "@@ -2,3 +2,3 @@ local A = 1",
				start: 2,
			});
		});

		it("should read a removed line that reads as a new-file header", ({ expect }) => {
			expect.assertions(1);

			expect(fileDiff("--- a/f.lua", "@@ -1,1 +0,0 @@", "--- /dev/null")).toStrictEqual({
				hunks: [
					{ after: [], before: ["-- /dev/null"], header: "@@ -1,1 +0,0 @@", start: 1 },
				],
				isNew: false,
				path: "f.lua",
			});
		});
	});

	describe(applyFileDiff, () => {
		it("should apply every hunk at its line", ({ expect }) => {
			expect.assertions(1);

			expect(applyFileDiff(SOURCE, initDiff())).toStrictEqual({ text: PATCHED });
		});

		it("should apply hunks whose context moved to other lines", ({ expect }) => {
			expect.assertions(1);

			expect(applyFileDiff(`-- header\n-- more\n${SOURCE}`, initDiff())).toStrictEqual({
				text: `-- header\n-- more\n${PATCHED}`,
			});
		});

		it("should keep CRLF line endings", ({ expect }) => {
			expect.assertions(1);

			expect(applyFileDiff(SOURCE.replaceAll("\n", "\r\n"), initDiff())).toStrictEqual({
				text: PATCHED.replaceAll("\n", "\r\n"),
			});
		});

		it("should keep a file without a final newline that way", ({ expect }) => {
			expect.assertions(1);

			expect(applyFileDiff(SOURCE.trimEnd(), initDiff())).toStrictEqual({
				text: PATCHED.trimEnd(),
			});
		});

		it("should name the first hunk whose context does not match exactly", ({ expect }) => {
			expect.assertions(1);

			expect(
				applyFileDiff(SOURCE.replace("local F = 6", "local F = 6 "), initDiff()),
			).toStrictEqual({ failedHunk: "@@ -6,2 +6,3 @@ local D = 4" });
		});

		it("should not match a hunk above the hunk before it", ({ expect }) => {
			expect.assertions(1);

			const diff = parseGitDiff(
				[
					"diff --git a/f.lua b/f.lua",
					"@@ -3,1 +3,1 @@",
					"-x",
					"+y",
					"@@ -4,1 +4,1 @@",
					"-a",
					"+b",
				].join("\n"),
			)[0]!;

			expect(applyFileDiff("a\nq\nx\nq\n", diff)).toStrictEqual({
				failedHunk: "@@ -4,1 +4,1 @@",
			});
		});

		it("should keep a file that starts with a blank line and has no final newline", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(applyFileDiff("\nx", fileDiff("@@ -2,1 +2,1 @@", "-x", "+y"))).toStrictEqual({
				text: "\ny",
			});
		});

		it("should place a later hunk by the lines the earlier hunks added", ({ expect }) => {
			expect.assertions(1);

			const diff = fileDiff(
				"@@ -1,1 +1,3 @@",
				"-a",
				"+a",
				"+b",
				"+c",
				"@@ -6,1 +8,1 @@",
				"-z",
				"+Y",
			);

			expect(applyFileDiff(`a\n${"z\n".repeat(8)}`, diff)).toStrictEqual({
				text: `a\nb\nc\n${"z\n".repeat(4)}Y\n${"z\n".repeat(3)}`,
			});
		});

		it("should not match a hunk inside the lines the hunk before it added", ({ expect }) => {
			expect.assertions(1);

			const diff = fileDiff(
				"@@ -2,1 +2,2 @@",
				"-x",
				"+y",
				"+y2",
				"@@ -4,1 +5,1 @@",
				"-a",
				"+b",
			);

			expect(applyFileDiff("a\nx\nq\nq\n", diff)).toStrictEqual({
				failedHunk: "@@ -4,1 +5,1 @@",
			});
		});

		it("should find context above a hunk that starts past the end", ({ expect }) => {
			expect.assertions(1);

			expect(applyFileDiff("x\n", fileDiff("@@ -2,1 +2,1 @@", "-x", "+y"))).toStrictEqual({
				text: "y\n",
			});
		});

		it("should insert lines at the end of the file", ({ expect }) => {
			expect.assertions(1);

			expect(applyFileDiff("a\n", fileDiff("@@ -2,0 +2,1 @@", "+b"))).toStrictEqual({
				text: "a\nb\n",
			});
		});

		it("should refuse to insert lines past the end of the file", ({ expect }) => {
			expect.assertions(1);

			expect(applyFileDiff("a\n", fileDiff("@@ -10,0 +10,1 @@", "+b"))).toStrictEqual({
				failedHunk: "@@ -10,0 +10,1 @@",
			});
		});
	});
});
