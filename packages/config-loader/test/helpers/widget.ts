import { type } from "arktype";

const schema = type({
	"label?": "string",
	"name?": "string",
	"options?": { "depth?": "number", "tags?": "string[]" },
	"projects?": type({ "name": "string", "options?": { "depth?": "number" } }).array(),
	"roots?": "string[]",
	"threshold?": "number",
}).onUndeclaredKey("reject");

export const source = {
	name: "widget",
	luteVariable: "WIDGET_LUTE_PATH",
	schema,
};
