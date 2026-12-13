/// <reference path="./vitest.d.ts" />
/// <reference path="./esnext.d.ts" />
/// <reference path="./raw-content.d.ts" />

/**
 * Types the global fetch `json()` bodies as `JSONValue`, and lets
 * `Array.isArray` narrow readonly arrays.
 */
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

	/** Array constructor whose `isArray` also narrows readonly arrays. */
	interface ArrayConstructor {
		/**
		 * Whether `value` is an array. A union keeps its array members, readonly
		 * or not; any other type narrows to a readonly array.
		 * @see https://github.com/microsoft/TypeScript/issues/17002
		 */
		isArray(value: unknown): value is ReadonlyArray<unknown>;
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
