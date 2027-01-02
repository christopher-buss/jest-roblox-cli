import ts from "typescript";

/** Where the doc text of each Luau config type lives in a tool's TypeScript. */
export interface TypeDocumentationSource {
	/** The TypeScript file that declares or imports each type. */
	readonly file: string;
	/**
	 * Each Luau type name with the TypeScript type that documents it: a type
	 * name in `file`, or `Type.key` for the type of a property.
	 */
	readonly types: ReadonlyMap<string, string>;
}

/** Supplies the TypeScript compiler host used to read the documented source. */
export type CreateCompilerHost = (options: ts.CompilerOptions) => ts.CompilerHost;

interface Compiled {
	readonly checker: ts.TypeChecker;
	readonly sourceFile: ts.SourceFile;
}

interface Documented {
	readonly symbol: ts.Symbol;
	readonly type: ts.Type;
}

/**
 * Reads the JSDoc of each TypeScript type a tool's Luau config types mirror,
 * keyed as `renderLuauConfigTypes` takes its `docs`: the Luau type name, and
 * `Type.key` for each property. A member with no JSDoc has no entry. A
 * `{@link}` becomes its text in code format.
 *
 * @param source - The TypeScript file and the type each Luau type mirrors.
 * @param createHost - The compiler host factory. Defaults to the TypeScript disk host.
 * @returns The doc text of each documented member.
 */
export function readTypeDocumentation(
	{ file, types }: TypeDocumentationSource,
	createHost: CreateCompilerHost = ts.createCompilerHost,
): Map<string, string> {
	const { checker, sourceFile } = compile(file, createHost);
	const documentation = new Map<string, string>();
	for (const [luauName, reference] of types) {
		const { symbol, type } = resolve(checker, sourceFile, reference);
		add(documentation, luauName, documentationText(checker, symbol));
		if ((type.flags & ts.TypeFlags.Object) !== 0) {
			for (const property of checker.getPropertiesOfType(type)) {
				add(
					documentation,
					`${luauName}.${property.name}`,
					documentationText(checker, property),
				);
			}
		}
	}

	return documentation;
}

function compile(file: string, createHost: CreateCompilerHost): Compiled {
	const options: ts.CompilerOptions = {
		allowImportingTsExtensions: true,
		module: ts.ModuleKind.NodeNext,
		moduleResolution: ts.ModuleResolutionKind.NodeNext,
		noEmit: true,
		skipLibCheck: true,
		target: ts.ScriptTarget.ESNext,
		types: [],
	};
	const program = ts.createProgram([file], options, createHost(options));
	const sourceFile = program.getSourceFile(file);
	if (sourceFile === undefined) {
		throw new Error(`Cannot read ${file}`);
	}

	return { checker: program.getTypeChecker(), sourceFile };
}

function add(documentation: Map<string, string>, path: string, text: string): void {
	if (text !== "") {
		documentation.set(path, text);
	}
}

function documentationText(checker: ts.TypeChecker, symbol: ts.Symbol): string {
	return symbol
		.getDocumentationComment(checker)
		.map((part) => {
			if (part.kind === "link") {
				return "";
			}

			return part.kind === "linkName" ? `\`${part.text}\`` : part.text;
		})
		.join("")
		.trim();
}

function findDeclaredName(node: ts.Node, name: string): ts.Identifier | undefined {
	if (
		(ts.isInterfaceDeclaration(node) ||
			ts.isTypeAliasDeclaration(node) ||
			ts.isImportSpecifier(node)) &&
		node.name.text === name
	) {
		return node.name;
	}

	return ts.forEachChild(node, (child) => findDeclaredName(child, name));
}

function resolve(
	checker: ts.TypeChecker,
	sourceFile: ts.SourceFile,
	reference: string,
): Documented {
	const [typeName = "", ...keys] = reference.split(".");
	const name = findDeclaredName(sourceFile, typeName);
	let symbol = name === undefined ? undefined : checker.getSymbolAtLocation(name);
	if (symbol === undefined) {
		throw new Error(`No type ${typeName} in ${sourceFile.fileName}`);
	}

	if ((symbol.flags & ts.SymbolFlags.Alias) !== 0) {
		symbol = checker.getAliasedSymbol(symbol);
	}

	let type = checker.getDeclaredTypeOfSymbol(symbol);
	for (const key of keys) {
		const property = checker.getPropertyOfType(type, key);
		if (property === undefined) {
			throw new Error(`No property ${key} in ${reference}`);
		}

		symbol = property;
		type = checker.getNonNullableType(checker.getTypeOfSymbol(property));
	}

	return { symbol, type };
}
