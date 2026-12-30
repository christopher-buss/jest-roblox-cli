import type { PlacesClient, PublishParameters } from "@bedrock-rbx/ocale/places";

import type buffer from "node:buffer";

import { describeUploadFailure } from "../poll/diagnosis.ts";
import type { RunnerCredentials, UploadPlaceOptions, UploadPlaceResult } from "../runner-types.ts";
import { createPlacePayload } from "./file-system.ts";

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

	public async uploadPlaceAsync({
		deadlineMs,
		onAdmissionWait,
		placeFilePath: requestedPath,
		publish: shouldPublish,
		signal,
	}: UploadPlaceOptions): Promise<UploadPlaceResult> {
		const uploadStart = Date.now();
		const { parameters, placeFilePath } = this.createPlaceParameters(requestedPath);
		const requestOptions = {
			...(deadlineMs === undefined ? {} : { deadlineMs }),
			...(onAdmissionWait === undefined ? {} : { onAdmissionWait }),
			retryableStatuses: UPLOAD_RETRYABLE_STATUSES,
			...(signal === undefined ? {} : { signal }),
		};
		const result =
			shouldPublish === true
				? await this.options.places.publish(parameters, requestOptions)
				: await this.options.places.save(parameters, requestOptions);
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
