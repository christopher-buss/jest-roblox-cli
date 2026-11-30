/// <reference path="./vitest.d.ts" />
/// <reference path="./esnext.d.ts" />

/** Types the global fetch `json()` bodies as `JSONValue`. */
declare global {
	/** Fetch response with a typed `json()`. */
	interface Response {
		/** Parse the body as JSON, typed as `JSONValue` instead of `any`. */
		json(): Promise<JSONValue>;
	}

	/** Fetch request with a typed `json()`. */
	interface Request {
		/** Parse the body as JSON, typed as `JSONValue` instead of `any`. */
		json(): Promise<JSONValue>;
	}
}

/** Types the undici fetch `json()` bodies as `JSONValue`. */
declare module "undici-types/fetch" {
	/** Fetch response with a typed `json()`. */
	interface Response {
		/** Parse the body as JSON, typed as `JSONValue` instead of `any`. */
		json(): Promise<JSONValue>;
	}

	/** Fetch request with a typed `json()`. */
	interface Request {
		/** Parse the body as JSON, typed as `JSONValue` instead of `any`. */
		json(): Promise<JSONValue>;
	}
}

export {};
