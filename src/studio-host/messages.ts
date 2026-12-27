import { type } from "arktype";
import type { WritableDeep } from "type-fest";

import type { SignInEvent } from "../studio-sign-in/sign-in.ts";

export const STUDIO_HOST_PROTOCOL = 1;

export const PLACE_EXTENSIONS = [".rbxl", ".rbxlx"] as const;

export type StudioHostClientMessage =
	| { readonly graceCapMs: number; readonly type: "release" }
	| {
			readonly headed: boolean;
			readonly hidden: boolean;
			readonly place: string;
			readonly placeExtension: PlaceExtension;
			readonly runScript: string;
			readonly runScriptLabel: string;
			readonly type: "launch";
	  }
	| {
			readonly protocol: number;
			readonly token: string;
			readonly type: "hello";
			readonly version: string;
	  }
	| { readonly type: "kill" }
	| { readonly type: "prepare" }
	| { readonly type: "sign-in" };

export type StudioHostMessage =
	| SignInEvent
	| { readonly data: string; readonly type: "output" }
	| {
			readonly manualPlugins: ReadonlyArray<string>;
			readonly pluginKey?: string;
			readonly type: "prepared";
	  }
	| { readonly message: string; readonly type: "error" }
	| { readonly name: string; readonly text: string; readonly type: "log" }
	| { readonly step?: string; readonly type: "started" }
	| { readonly type: "exit" }
	| { readonly type: "ready" }
	| { readonly type: "studio-exit" };

export type LaunchMessage = Extract<StudioHostClientMessage, { type: "launch" }>;

type PlaceExtension = (typeof PLACE_EXTENSIONS)[number];

interface MessageSchema<Message> {
	(value: JSONValue): Message | type.errors;
	readonly expression: string;
}

export const clientMessageSchema: MessageSchema<StudioHostClientMessage> = type
	.declare<StudioHostClientMessage, { side: "out" }>()
	.type(
		type({
			protocol: "number.integer = 1",
			token: "string",
			type: "'hello'",
			version: "string",
		})
			.or({ type: "'prepare'" })
			.or({ type: "'sign-in'" })
			.or({
				headed: "boolean",
				hidden: "boolean",
				place: "string.base64",
				placeExtension: type.enumerated(...PLACE_EXTENSIONS),
				runScript: "string",
				runScriptLabel: "string",
				type: "'launch'",
			})
			.or({ type: "'kill'" })
			.or({ graceCapMs: "number.integer >= 0", type: "'release'" }),
	);

export const hostMessageSchema: MessageSchema<StudioHostMessage> = type
	.declare<WritableDeep<StudioHostMessage>, { side: "out" }>()
	.type(
		type({ type: "'ready'" })
			.or({ message: "string", type: "'error'" })
			.or({ "manualPlugins": "string[]", "pluginKey?": "string", "type": "'prepared'" })
			.or({ "step?": "string", "type": "'started'" })
			.or({ data: "string", type: "'output'" })
			.or({ name: "string", text: "string", type: "'log'" })
			.or({ type: "'studio-exit'" })
			.or({ type: "'exit'" })
			.or({ code: "string", expiresAt: "number", type: "'sign-in-code'" })
			.or({ type: "'signed-in' | 'expired' | 'timed-out'" }),
	);
