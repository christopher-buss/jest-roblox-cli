import type buffer from "node:buffer";
import fs from "node:fs";
import path from "node:path";

export const readPlaceFile: typeof fs.readFileSync = fs.readFileSync;

interface PlacePayloadInput {
	placeFilePath: string;
	readFile: (filePath: string) => buffer.Buffer;
}
interface PlacePayload {
	body: Uint8Array<ArrayBuffer>;
	filePath: string;
	format: "rbxl" | "rbxlx";
}

export function createPlacePayload({ placeFilePath, readFile }: PlacePayloadInput): PlacePayload {
	const filePath = path.resolve(placeFilePath);
	const data = readFile(filePath);
	const body = new Uint8Array(data.byteLength);
	body.set(data);
	return {
		body,
		filePath,
		format: path.extname(filePath).toLowerCase() === ".rbxlx" ? "rbxlx" : "rbxl",
	};
}
