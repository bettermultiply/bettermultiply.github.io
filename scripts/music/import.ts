import {
	ensureArtistAccount,
	findArtistByIdentity,
	findArtistMergeCandidate,
} from '../../src/lib/music/artists';
import {
	type MusicAlbum,
	type MusicArtist,
	type MusicArtistAccount,
	type MusicLibrary,
	type MusicPlaylist,
	type MusicTrack,
	validateLibrary,
} from '../../src/lib/music/schema';
import {
	type NeteaseClient,
	type NeteaseLink,
	type RawAlbumInfo,
	type RawArtist,
	type RawSong,
	neteaseUrl,
} from './netease';

export interface ImportOptions {
	targetPlaylist?: string;
	tags?: string[];
	note?: string;
	refresh?: boolean;
	now?: string;
}
export interface MusicResult {
	library: MusicLibrary;
	summary: string;
	warnings: string[];
	entityId: string;
	kind: NeteaseLink['kind'];
	changed: boolean;
}
const idFor = (kind: NeteaseLink['kind'], id: number | string) =>
	`netease-${kind}-${id}`;
const httpsImage = (value?: string | null) => {
	if (!value) return undefined;
	try {
		const url = new URL(value);
		if (!['http:', 'https:'].includes(url.protocol)) return undefined;
		url.protocol = 'https:';
		return url.href;
	} catch {
		return undefined;
	}
};

export async function importNetease(
	input: MusicLibrary,
	link: NeteaseLink,
	client: NeteaseClient,
	options: ImportOptions = {},
): Promise<MusicResult> {
	const library = structuredClone(input);
	const before = JSON.stringify(library);
	const warnings: string[] = [];
	const now = options.now ?? new Date().toISOString();
	const base = (
		kind: NeteaseLink['kind'],
		id: number | string,
		name: string,
		collected = false,
	) => ({
		id: idFor(kind, id),
		name,
		description: '',
		note: '',
		tags: [],
		accent: '#747b68',
		collected,
		featured: false,
		addedAt: now,
		updatedAt: now,
		source: {
			platform: 'netease' as const,
			id: String(id),
			url: neteaseUrl(kind, String(id)),
			importedAt: now,
		},
	});
	const addArtist = (raw: RawArtist, collected = false) => {
		const sourceId = String(raw.id);
		const name = (raw.name || '音乐人待补充').slice(0, 300);
		const account: MusicArtistAccount = {
			platform: 'netease',
			id: sourceId,
			url: neteaseUrl('artist', sourceId),
			importedAt: now,
			name,
		};
		let artist =
			findArtistByIdentity(library, 'netease', sourceId) ??
			findArtistMergeCandidate(library, name, {
				platform: 'netease',
				id: sourceId,
			});
		if (artist) {
			let changed = false;
			if (collected && !artist.collected) {
				artist.collected = true;
				changed = true;
			}
			if (!artist.cover) {
				const cover = httpsImage(raw.img1v1Url ?? raw.picUrl);
				if (cover) {
					artist.cover = cover;
					changed = true;
				}
			}
			if (!artist.description && raw.briefDesc) {
				artist.description = raw.briefDesc.slice(0, 10000);
				changed = true;
			}
			if (artist.name === '音乐人待补充' && raw.name) {
				artist.name = name;
				changed = true;
			}
			const aliases = [...new Set([...artist.aliases, ...(raw.alias ?? [])])];
			if (aliases.length !== artist.aliases.length) {
				artist.aliases = aliases;
				changed = true;
			}
			if (ensureArtistAccount(artist, account)) changed = true;
			if (changed) artist.updatedAt = now;
			return artist;
		}
		artist = {
			...base('artist', raw.id, name, collected),
			aliases: raw.alias ?? [],
			cover: httpsImage(raw.img1v1Url ?? raw.picUrl),
			description: (raw.briefDesc ?? '').slice(0, 10000),
			accounts: [account],
		};
		library.artists.push(artist);
		return artist;
	};
	const addAlbum = (raw: RawAlbumInfo, collected = false) => {
		const existing = library.albums.find(
			(entry) =>
				entry.source?.platform === 'netease' &&
				entry.source.id === String(raw.id),
		);
		const artistIds = (raw.artists ?? (raw.artist?.id ? [raw.artist] : []))
			.filter((artist) => artist.id > 0)
			.map((artist) => addArtist(artist).id);
		if (existing) {
			if (collected && !existing.collected) {
				existing.collected = true;
				existing.updatedAt = now;
			}
			if (!existing.artistIds.length) existing.artistIds = artistIds;
			if (!existing.cover) existing.cover = httpsImage(raw.picUrl);
			return existing;
		}
		const album: MusicAlbum = {
			...base('album', raw.id, raw.name || '专辑待补充', collected),
			artistIds,
			cover: httpsImage(raw.picUrl),
			complete: false,
			trackIds: [],
			releaseDate:
				raw.publishTime && raw.publishTime > 0
					? new Date(raw.publishTime).toISOString().slice(0, 10)
					: undefined,
		};
		library.albums.push(album);
		return album;
	};
	const addSong = (raw: RawSong) => {
		const existing = library.tracks.find(
			(entry) =>
				entry.source?.platform === 'netease' &&
				entry.source.id === String(raw.id),
		);
		if (existing?.metadataStatus === 'complete') return existing;
		const artistIds = (raw.ar ?? raw.artists ?? [])
			.filter((artist) => artist.id > 0)
			.map((artist) => addArtist(artist).id);
		const rawAlbum = raw.al ?? raw.album;
		const album = rawAlbum?.id ? addAlbum(rawAlbum) : undefined;
		if (album && !album.artistIds.length) album.artistIds = artistIds;
		const track: MusicTrack = {
			...base('track', raw.id, raw.name, true),
			artistIds,
			albumId: album?.id,
			cover: httpsImage(rawAlbum?.picUrl),
			durationMs: raw.dt ?? raw.duration,
			number: raw.no && raw.no > 0 ? raw.no : undefined,
			disc:
				/^\d+$/.test(raw.cd ?? raw.disc ?? '') && Number(raw.cd ?? raw.disc) > 0
					? Number(raw.cd ?? raw.disc)
					: undefined,
			metadataStatus: 'complete',
			links: {
				netease: { url: neteaseUrl('track', String(raw.id)), origin: 'source' },
			},
		};
		if (existing) {
			// Fill a missing record without overwriting notes, tags or manually added links.
			Object.assign(existing, track, {
				note: existing.note,
				tags: existing.tags,
				featured: existing.featured,
				collected: existing.collected,
				addedAt: existing.addedAt,
				links: { ...track.links, ...existing.links },
			});
		} else library.tracks.push(track);
		if (album && !album.complete && !album.trackIds.includes(track.id)) {
			album.trackIds.push(track.id);
			album.trackIds.sort(
				(left, right) =>
					(library.tracks.find((item) => item.id === left)?.number ?? 0) -
					(library.tracks.find((item) => item.id === right)?.number ?? 0),
			);
		}
		return existing ?? track;
	};
	const findCollection = () => {
		if (link.kind === 'playlist')
			return library.playlists.find(
				(entry) =>
					entry.source?.platform === 'netease' && entry.source.id === link.id,
			);
		if (link.kind === 'album')
			return library.albums.find(
				(entry) =>
					entry.source?.platform === 'netease' && entry.source.id === link.id,
			);
		return undefined;
	};
	const existingCollection = findCollection();
	if (
		existingCollection &&
		(link.kind === 'playlist' ||
			('complete' in existingCollection && existingCollection.complete)) &&
		!options.refresh
	) {
		return {
			library,
			summary: `《${existingCollection.name}》已存在，保留本地曲序与编辑。需要对比来源变化时请使用重新导入预览。`,
			warnings,
			entityId: existingCollection.id,
			kind: link.kind,
			changed: false,
		};
	}
	let entity: MusicArtist | MusicTrack | MusicPlaylist | MusicAlbum;
	if (link.kind === 'artist') {
		entity = addArtist(await client.artist(link.id), true);
	} else if (link.kind === 'track') {
		const existing = library.tracks.find(
			(entry) =>
				entry.source?.platform === 'netease' && entry.source.id === link.id,
		);
		if (existing?.metadataStatus === 'complete') entity = existing;
		else {
			const song = (await client.songs([link.id])).find(
				(song) => String(song.id) === link.id,
			);
			if (!song)
				throw new Error(
					'未取得这首曲目的资料。没有写入收藏，请保留 Issue 后补充。',
				);
			entity = addSong(song);
		}
		if (options.targetPlaylist) {
			const playlist = library.playlists.find(
				(entry) => entry.id === options.targetPlaylist,
			);
			if (!playlist)
				throw new Error(`找不到目标歌单 ${options.targetPlaylist}`);
			if (!playlist.entries.some((entry) => entry.trackId === entity.id)) {
				playlist.entries.push({ trackId: entity.id, note: '' });
				playlist.updatedAt = now;
			}
		}
	} else if (link.kind === 'album') {
		const result = await client.album(link.id);
		const album = addAlbum(result.album, true);
		album.trackIds = result.songs.map(addSong).map((track) => track.id);
		album.complete = true;
		if (!album.description)
			album.description = (result.album.description ?? '').slice(0, 10000);
		if (!album.releaseDate && result.album.publishTime)
			album.releaseDate = new Date(result.album.publishTime)
				.toISOString()
				.slice(0, 10);
		album.updatedAt = now;
		entity = album;
	} else {
		const raw = await client.playlist(link.id);
		const rawById = new Map(
			(raw.tracks ?? []).map((song) => [String(song.id), song]),
		);
		const ids = raw.trackIds.map((entry) => String(entry.id));
		const missing = ids.filter(
			(id) =>
				!rawById.has(id) &&
				!library.tracks.some(
					(entry) =>
						entry.source?.platform === 'netease' &&
						entry.source.id === id &&
						entry.metadataStatus === 'complete',
				),
		);
		if (missing.length)
			for (const song of await client.songs(missing))
				rawById.set(String(song.id), song);
		const entries = ids.map((id) => {
			const existing = library.tracks.find(
				(entry) =>
					entry.source?.platform === 'netease' && entry.source.id === id,
			);
			const song = rawById.get(id);
			let track = song ? addSong(song) : existing;
			if (!track) {
				track = {
					...base('track', id, `待补充曲目 · ${id}`, true),
					artistIds: [],
					metadataStatus: 'incomplete',
					links: {
						netease: { url: neteaseUrl('track', id), origin: 'source' },
					},
				};
				library.tracks.push(track);
			}
			if (track.metadataStatus === 'incomplete')
				warnings.push(
					`曲目 ${id} 没有返回元数据，已保留原位置和网易云链接，等待补充。`,
				);
			return { trackId: track.id, note: '' };
		});
		if (existingCollection && 'entries' in existingCollection) {
			// Refresh is a preview-only operation at the CLI boundary. Retain per-entry annotations in that preview.
			const notes = new Map(
				existingCollection.entries.map((entry) => [entry.trackId, entry.note]),
			);
			existingCollection.entries = entries.map((entry) => ({
				...entry,
				note: notes.get(entry.trackId) ?? '',
			}));
			existingCollection.updatedAt = now;
			entity = existingCollection;
		} else {
			entity = {
				...base('playlist', raw.id, raw.name, true),
				cover: httpsImage(raw.coverImgUrl),
				description: (raw.description ?? '').slice(0, 10000),
				entries,
			};
			library.playlists.push(entity);
		}
	}
	const tags = options.tags?.length
		? [...new Set([...entity.tags, ...options.tags])]
		: entity.tags;
	if (JSON.stringify(entity.tags) !== JSON.stringify(tags)) {
		entity.tags = tags;
		entity.updatedAt = now;
	}
	if (options.note && entity.note !== options.note) {
		entity.note = options.note;
		entity.updatedAt = now;
	}
	return {
		library: validateLibrary(library),
		entityId: entity.id,
		kind: link.kind,
		summary: `已保存《${entity.name}》。本次新增 ${library.tracks.length - input.tracks.length} 首曲目；已有曲目复用，不复制。`,
		warnings,
		changed: before !== JSON.stringify(library),
	};
}
