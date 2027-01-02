/// <reference lib="esnext.temporal" />
/// <reference lib="esnext.typedarrays" />

/** ESNext built-in methods the bundled TypeScript lib does not declare yet. */
declare global {
	/**
	 * Upsert methods from the ESNext proposal.
	 * @template K - Key type.
	 * @template V - Value type.
	 */
	interface Map<K, V> {
		/**
		 * Return the value at `key`, first storing `defaultValue` if absent.
		 */
		getOrInsert(key: K, defaultValue: V): V;
		/**
		 * Return the value at `key`, first storing `callback(key)` if absent.
		 */
		getOrInsertComputed(key: K, callback: (key: K) => V): V;
	}

	/**
	 * Upsert methods from the ESNext proposal.
	 * @template K - Key type.
	 * @template V - Value type.
	 */
	interface WeakMap<K extends WeakKey, V> {
		/**
		 * Return the value at `key`, first storing `defaultValue` if absent.
		 */
		getOrInsert(key: K, defaultValue: V): V;
		/**
		 * Return the value at `key`, first storing `callback(key)` if absent.
		 */
		getOrInsertComputed(key: K, callback: (key: K) => V): V;
	}
}

export {};
