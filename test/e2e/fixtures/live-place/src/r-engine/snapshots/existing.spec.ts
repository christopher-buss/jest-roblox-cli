import { expect, it } from "@rbxts/jest-globals";

it("matches its stored snapshot", () => {
	expect("stored value").toMatchSnapshot();
});
