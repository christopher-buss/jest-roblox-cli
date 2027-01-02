import picomatch from "picomatch";

const compiled = new Map<string, picomatch.Matcher>();

export function compileGlobs(
	patterns: ReadonlyArray<string>,
	options: picomatch.PicomatchOptions = {},
): picomatch.Matcher {
	const key = JSON.stringify([patterns, options]);
	let matcher = compiled.get(key);
	if (matcher === undefined) {
		matcher = picomatch([...patterns], options);
		compiled.set(key, matcher);
	}

	return matcher;
}
