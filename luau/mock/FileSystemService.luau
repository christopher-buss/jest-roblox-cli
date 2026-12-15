--!strict
const function normalizeSnapPath(path: string): string
	return (string.gsub(path, "%.snap%.lua$", ".snap.luau"))
end

export type Capture = {
	writes: { [string]: string },
}

const function create(capture: Capture)
	const snapshotWrites = capture.writes
	const FileSystemService = {}

	function FileSystemService:WriteFile(path: string, contents: string)
		const normalized = normalizeSnapPath(path)
		snapshotWrites[normalized] = contents
	end

	function FileSystemService:CreateDirectories(_path: string) end

	function FileSystemService:Exists(path: string): boolean
		return snapshotWrites[normalizeSnapPath(path)] ~= nil
	end

	function FileSystemService:Remove(path: string)
		const normalized = normalizeSnapPath(path)
		snapshotWrites[normalized] = nil
	end

	function FileSystemService:IsRegularFile(path: string): boolean
		return snapshotWrites[normalizeSnapPath(path)] ~= nil
	end

	return FileSystemService
end

return create
