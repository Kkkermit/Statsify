/** The files in a drop, those in its folders included: Safari unpacks a downloaded zip into one. */
import { LIMITS } from "./importLimits";

/** How deep to look: Spotify's own zip has one folder. */
const DEPTH = 8;

const readable = (name: string) => /\.(zip|json)$/i.test(name);

/** Its next entries, none once all have been given, or if the folder can't be read. */
const nextEntries = (reader: FileSystemDirectoryReader) =>
	new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));

/** Named with its folders, which can say that a file is private. */
const fileOf = (entry: FileSystemFileEntry) =>
	new Promise<File | null>((resolve) =>
		entry.file(
			(file) => resolve(new File([file], entry.fullPath.replace(/^\//, ""), { lastModified: file.lastModified })),
			() => resolve(null),
		),
	);

/** Must be called as the drop happens: afterwards the browser says nothing about it. */
export function droppedFiles(data: DataTransfer): Promise<File[]> {
	const folders: FileSystemDirectoryEntry[] = [];
	const files: File[] = [];
	for (const item of data.items) {
		const entry = item.kind === "file" ? item.webkitGetAsEntry() : null;
		if (entry?.isDirectory) folders.push(entry as FileSystemDirectoryEntry);
		else {
			const file = item.getAsFile();
			if (file) files.push(file);
		}
	}
	return withFolders(files, folders);
}

async function withFolders(files: File[], folders: FileSystemDirectoryEntry[]): Promise<File[]> {
	let seen = 0;
	let level = folders;
	for (let depth = 0; depth < DEPTH && level.length; depth++) {
		const inside: FileSystemDirectoryEntry[] = [];
		for (const folder of level) {
			const reader = folder.createReader();
			for (let some = await nextEntries(reader); some.length; some = await nextEntries(reader))
				for (const entry of some) {
					if (++seen > LIMITS.zipEntries) return files;
					if (entry.isDirectory) inside.push(entry as FileSystemDirectoryEntry);
					else if (readable(entry.name)) {
						const file = await fileOf(entry as FileSystemFileEntry);
						if (file) files.push(file);
					}
				}
		}
		level = inside;
	}
	return files;
}
