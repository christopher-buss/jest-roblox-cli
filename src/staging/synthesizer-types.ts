import type { Except } from "type-fest";

import type { PathRedirect } from "./path-redirect.ts";

/** A generated `jest.config` stub and where it mounts. */
export interface StubMount {
	/** Absolute path of the stub file. */
	absStubPath: string;
	/** Slash-joined DataModel path of the node that receives the stub. */
	dataModelPath: string;
}

export interface PackageDescriptor {
	name: string;
	redirects?: ReadonlyArray<PathRedirect> | undefined;
	rojoProjectPath: string;
	spine?: ReadonlyArray<PathRedirect> | undefined;
	stubMounts?: Array<StubMount> | undefined;
}

export type UnwrappedPackageDescriptor = Except<PackageDescriptor, "name">;

export interface UnwrappedPackageSynthesisInput {
	packages: Array<UnwrappedPackageDescriptor>;
	wrap: false;
}

export type PackageSynthesisInput = UnwrappedPackageSynthesisInput | WrappedPackageSynthesisInput;

interface WrappedPackageSynthesisInput {
	packages: Array<PackageDescriptor>;
	wrap?: true | undefined;
}
