import { expect, it } from "@rbxts/jest-globals";

it("creates a snapshot", () => {
	expect("new value").toMatchSnapshot();
});
