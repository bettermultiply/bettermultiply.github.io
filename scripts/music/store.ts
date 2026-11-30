import {
	mkdir,
	readFile,
	readdir,
	rename,
	unlink,
	writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import {
	type MusicLibrary,
	emptyLibrary,
	musicCollections,
	validateLibrary,
} from '../../src/lib/music/schema';

const groups = {
	artist: 'artists',
	track: 'tracks',
	playlist: 'playlists',
	album: 'albums',
} as const;
export async function readLibrary(root: string): Promise<MusicLibrary> {
	const result = emptyLibrary();
	for (const [kind, group] of Object.entries(groups)) {
		const directory = path.join(
			root,
			'src/content',
			musicCollections[kind as keyof typeof groups],
		);
		let files: string[];
		try {
			files = await readdir(directory);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
			throw error;
		}
		for (const file of files.filter((name) => name.endsWith('.json')).sort()) {
			const data = JSON.parse(
				await readFile(path.join(directory, file), 'utf8'),
			);
			if (file !== `${data.id}.json`)
				throw new Error(`${file}: 文件名必须和条目 ID 一致。`);
			result[group].push(data);
		}
	}
	return validateLibrary(result);
}

export async function writeLibrary(root: string, input: MusicLibrary) {
	const library = validateLibrary(input);
	// Validate the entire graph before touching disk. GitHub commits all changes together.
	for (const [kind, group] of Object.entries(groups)) {
		const directory = path.join(
			root,
			'src/content',
			musicCollections[kind as keyof typeof groups],
		);
		await mkdir(directory, { recursive: true });
		const keep = new Set(library[group].map((entry) => `${entry.id}.json`));
		for (const entry of library[group]) {
			const filename = path.join(directory, `${entry.id}.json`);
			const contents = `${JSON.stringify(entry, null, '\t')}\n`;
			try {
				if ((await readFile(filename, 'utf8')) === contents) continue;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
			}
			const temporary = `${filename}.tmp`;
			await writeFile(temporary, contents, 'utf8');
			await rename(temporary, filename);
		}
		// Deleting an entity removes it from the library, so remove its JSON file
		// as well; otherwise the next read would resurrect the deleted entry.
		for (const file of await readdir(directory, { withFileTypes: true })) {
			if (!file.isFile() || !file.name.endsWith('.json')) continue;
			if (keep.has(file.name)) continue;
			await unlink(path.join(directory, file.name));
		}
	}
}
