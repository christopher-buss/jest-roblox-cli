import process from "node:process";
import { assert, type TestContext } from "vitest";

export function stubPlatform(
	platform: NodeJS.Platform,
	onTestFinished: TestContext["onTestFinished"],
): void {
	const original = Object.getOwnPropertyDescriptor(process, "platform");
	assert(original);

	Object.defineProperty(process, "platform", { value: platform });
	onTestFinished(() => {
		Object.defineProperty(process, "platform", original);
	});
}
