/* oxlint-disable typescript/no-unnecessary-type-parameters -- constraints accept inherited asymmetric matchers without unsafe contextual arguments */

import type { DeeplyAllowMatchers, MockInstance } from "vitest";

/**
 * Two subjects carry no information to check an expectation against, so both
 * widen to `unknown` and every matcher below stays permissive for them:
 *
 * - A direct assertion on a promise. `.resolves` supplies the awaited value as
 *   `T`; `.rejects` deliberately supplies `unknown`.
 * - `JSONValue`, what `JSON.parse` returns. It says only "some JSON", and a
 *   plain record is never assignable to `JSONObject` for want of an index
 *   signature, so every expectation against one would be a false positive.
 * @template T - Type of the value under assertion.
 */
type Subject<T> = [T] extends [Promise<unknown>] ? unknown : [JSONValue] extends [T] ? unknown : T;

/** `AsymmetricMatcher` itself is not exported; recover it from one that is. */
type AnyMatcher = Exclude<DeeplyAllowMatchers<symbol>, symbol>;

/**
 * `toBe` compares by identity, so only the whole value can be a matcher.
 * @template T - Type of the value under assertion.
 */
type Identical<T> = AnyMatcher | Subject<T>;

/**
 * Vitest's own `DeeplyAllowMatchers`, except that an array position also takes
 * a `ReadonlyArray`. Deep equality ignores `readonly`, so refusing one is
 * noise.
 * @template T - Type to accept matchers within.
 */
type Deep<T> =
	T extends ReadonlyArray<infer E>
		? AnyMatcher | ReadonlyArray<Deep<E>> | T
		: T extends object
			? AnyMatcher | T | { [K in keyof T]: Deep<T[K]> }
			: AnyMatcher | T;

/**
 * What a deep-equality matcher accepts for a subject.
 * @template T - Type of the value under assertion.
 */
type Expected<T> = Deep<Subject<T>>;

/**
 * Element type of an array subject, else `unknown`.
 * @template T - Type of the value under assertion.
 */
type ArrayElement<T> = Subject<T> extends ReadonlyArray<infer E> ? E : unknown;

/**
 * `toContain` walks a string by substring and any other iterable by element.
 * @template T - Type of the value under assertion.
 */
type Contained<T> =
	Subject<T> extends string
		? string
		: Subject<T> extends ReadonlyArray<infer E>
			? E
			: Subject<T> extends Iterable<infer E>
				? E
				: unknown;

/**
 * The function a mock or function subject stands for.
 * @template T - Type of the value under assertion.
 */
type Callable<T> =
	Subject<T> extends MockInstance<infer P>
		? P
		: Subject<T> extends (...args: Array<any>) => any
			? Subject<T>
			: never;

/**
 * Arguments a call matcher accepts for the subject.
 * @template T - Type of the value under assertion.
 */
type CallArgs<T> =
	Callable<T> extends (...args: infer A) => any
		? { [I in keyof A]: Deep<A[I]> }
		: Callable<T> extends new (...args: infer A) => any
			? { [I in keyof A]: Deep<A[I]> }
			: Array<unknown>;

/**
 * Return type of the subject's function.
 * @template T - Type of the value under assertion.
 */
type CallReturn<T> = Callable<T> extends (...args: Array<any>) => infer R ? R : unknown;

/**
 * Recursion stops at the built-ins whose shape is methods rather than data:
 * mapping over one drops those methods and would reject a valid argument.
 * @template T - Type to make partial.
 */
type DeepPartial<T> =
	T extends ReadonlyArray<infer E>
		? Array<DeepPartial<E>>
		: T extends ((...args: Array<any>) => any) | Date | Map<any, any> | RegExp | Set<any>
			? T
			: T extends object
				? { [K in keyof T]?: DeepPartial<T[K]> }
				: T;

/**
 * The property name stays unconstrained: `.not.toHaveProperty(name)` asserts
 * that the name is absent, so rejecting a name the type does not declare would
 * outlaw the matcher's main use. Only the value narrows, and only when the name
 * does resolve to a declared property.
 * @template T - Type of the value under assertion.
 * @template K - Property name or path.
 */
type PropertyValue<T, K> =
	NonNullable<Subject<T>> extends infer S ? (K extends keyof S ? S[K] : unknown) : unknown;

/** What `toThrow` accepts to match the thrown error. */
type Thrown =
	| (abstract new (...args: Array<any>) => Error)
	| AnyMatcher
	| Error
	| RegExp
	| string
	| {
			/** Pattern or text the thrown error's message must match. */
			message: RegExp | string;
	  };

/** Narrows Vitest matchers to the subject's type. */
declare module "vitest" {
	/**
	 * Vitest assertions with arguments checked against the subject.
	 * @template R - Return type of each matcher.
	 * @template T - Type of the value under assertion.
	 */
	// @ts-expect-error -- TS2430: inherited matchers are narrowed on purpose
	interface Assertion<R, T> {
		/**
		 * Check identity with `Object.is`; `expected` must fit the subject's
		 * type.
		 */
		toBe: <E extends Identical<T>>(expected: E) => R;
		/**
		 * Check the subject is an instance of a class, abstract classes too.
		 */
		toBeInstanceOf: (expected: abstract new (...args: Array<any>) => any) => R;
		/** Check the subject deeply equals one entry of `sample`. */
		toBeOneOf: <E extends ReadonlyArray<Expected<T>> | ReadonlySet<Expected<T>>>(
			sample: E,
		) => R;
		/** Check a string, array or iterable subject holds `item`. */
		toContain: <E extends Contained<T>>(item: E) => R;
		/** Check an array subject holds an element deeply equal to `item`. */
		toContainEqual: <E extends Deep<ArrayElement<T>>>(item: E) => R;
		/** Check deep equality; `expected` must fit the subject's type. */
		toEqual: <E extends Expected<T>>(expected: E) => R;
		/** Check a mock was called with arguments that fit its parameters. */
		toHaveBeenCalledWith: <E extends CallArgs<T>>(...args: E) => R;
		/** Check a mock's last call had arguments that fit its parameters. */
		toHaveBeenLastCalledWith: <E extends CallArgs<T>>(...args: E) => R;
		/**
		 * Check a mock's `nthCall`-th call had arguments that fit its
		 * parameters.
		 */
		toHaveBeenNthCalledWith: <E extends CallArgs<T>>(nthCall: number, ...args: E) => R;
		/** Check a mock last returned `value`, typed as its return type. */
		toHaveLastReturnedWith: <E extends Deep<CallReturn<T>>>(value: E) => R;
		/** Check a mock's `nthCall`-th call returned `value`. */
		toHaveNthReturnedWith: <E extends Deep<CallReturn<T>>>(nthCall: number, value: E) => R;
		/** Check the subject has `property`, typed as that property's value. */
		toHaveProperty<K extends number | string, E extends Deep<PropertyValue<T, K>>>(
			property: K,
			value?: E,
		): R;
		/** Check the subject has the property at a key path. */
		toHaveProperty(property: Array<number | string>, value?: unknown): R;
		/** Check a mock returned `value` at least once. */
		toHaveReturnedWith: <E extends Deep<CallReturn<T>>>(value: E) => R;
		/** Check the subject holds a deep subset that fits its type. */
		toMatchObject: <E extends Deep<DeepPartial<Subject<T>>>>(expected: E) => R;
		/** Check `matcher` returns true for the subject. */
		toSatisfy: (matcher: (value: Subject<T>) => boolean, message?: string) => R;
		/**
		 * Check strict deep equality; `expected` must fit the subject's type.
		 */
		toStrictEqual: <E extends Expected<T>>(expected: E) => R;
		/**
		 * Check a function throws, matching a class, message, pattern or
		 * error.
		 */
		toThrow: <E extends Thrown>(expected?: E) => R;
	}

	/** Asymmetric matcher factories with typed arguments. */
	// @ts-expect-error -- deliberate narrowing of inherited matcher factories
	interface ExpectStatic {
		/** Match an array that holds every element of `expected`. */
		arrayContaining: <E = unknown>(expected: ReadonlyArray<Deep<E>>) => AnyMatcher;
		/** Match a number within `precision` decimal digits of `expected`. */
		closeTo: (expected: number, precision?: number) => AnyMatcher;
		/** Match an object that holds every property of `expected`. */
		objectContaining: <E = any>(expected: Deep<E>) => AnyMatcher;
		/** Match a value that a Standard Schema accepts. */
		schemaMatching: (schema: unknown) => AnyMatcher;
		/** Match a string that holds `expected`. */
		stringContaining: (expected: string) => AnyMatcher;
		/** Match a string that matches a pattern or holds a substring. */
		stringMatching: (expected: RegExp | string) => AnyMatcher;
		/** Match a value deeply equal to one entry of `sample`. */
		toBeOneOf: <E>(sample: ReadonlyArray<E> | ReadonlySet<E>) => AnyMatcher;
		/** Match a value for which `matcher` returns true. */
		toSatisfy: (matcher: (value: any) => boolean, message?: string) => AnyMatcher;
	}
}
