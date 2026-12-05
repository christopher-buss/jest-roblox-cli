import type { PlacesClient, PublishParameters } from "@bedrock-rbx/ocale/places";

import type buffer from "node:buffer";

import { createPlacePayload } from "./file-system.ts";
import { describeUploadFailure } from "./poll-diagnosis.ts";
import type { RunnerCredentials, UploadPlaceOptions, UploadPlaceResult } from "./runner-types.ts";

interface UploadAdapters {
	credentials: RunnerCredentials;
	places: PlacesClient;
	readFile: (filePath: string) => buffer.Buffer;
}
const UPLOAD_RETRYABLE_STATUSES = [429, 500, 502, 503, 504];

export class CloudUploads {
	private readonly options: UploadAdapters;

	constructor(options: UploadAdapters) {
		this.options = options;
	}

	public async uploadPlaceAsync(options: UploadPlaceOptions): Promise<UploadPlaceResult> {
		const uploadStart = Date.now();
		const { parameters, placeFilePath } = this.createPlaceParameters(options.placeFilePath);
		const result =
			options.publish === true
				? await this.options.places.publish(parameters, {
						retryableStatuses: UPLOAD_RETRYABLE_STATUSES,
					})
				: await this.options.places.save(parameters, {
						retryableStatuses: UPLOAD_RETRYABLE_STATUSES,
					});
		if (!result.success) {
			throw new Error(
				`Failed to upload place ${placeFilePath}: ${describeUploadFailure(result.err)}`,
				{ cause: result.err },
			);
		}

		return {
			uploadMs: Date.now() - uploadStart,
			versionNumber: result.data.versionNumber,
		};
	}

	private createPlaceParameters(placeFilePath: string): {
		parameters: PublishParameters;
		placeFilePath: string;
	} {
		const { body, filePath, format } = createPlacePayload({
			placeFilePath,
			readFile: this.options.readFile,
		});
		return {
			parameters: {
				body,
				format,
				placeId: this.options.credentials.placeId,
				universeId: this.options.credentials.universeId,
			},
			placeFilePath: filePath,
		};
	}
}
