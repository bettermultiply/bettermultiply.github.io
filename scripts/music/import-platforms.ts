import { createHash } from 'node:crypto';
import {
	artistAccounts,
	artistKnownNames,
	ensureArtistAccount,
	findArtistByIdentity,
	findArtistMergeCandidate,
	normalizeArtistName,
} from '../../src/lib/music/artists';
import {
	type MusicAlbum,
	type MusicArtist,
	type MusicArtistAccount,
	type MusicLibrary,
	type MusicTrack,
	validateLibrary,
} from '../../src/lib/music/schema';
import {
	type AppleClient,
	type AppleLink,
	type AppleTrack,
	appleUrl,
} from './apple';
import { linkArtistTracks } from './artists';
import { BilibiliClient, type parseBilibiliLink } from './bilibili';
import type { ImportOptions, MusicResult } from './import';
import { QQClient, type QQLink, type QQSong, qqCover, qqUrl } from './qq';
import {
	type SpotifyClient,
	type SpotifyLink,
	type SpotifyTrack,
	spotifyUrl,
} from './spotify';
import type { YouTubeClient, YouTubeLink } from './youtube';

const internalId = (platform: string, kind: string, id: string) =>
	`${platform}-${kind}-${createHash('sha256').update(id).digest('hex').slice(0, 20)}`;
const image = (value: string) => {
	const url = new URL(value);
	if (
		!['http:', 'https:'].includes(url.protocol) ||
		url.username ||
		url.password
	)
		throw new Error('平台返回了无效封面地址。');
	url.protocol = 'https:';
	return url.href;
};
function base(
	platform: 'qq' | 'bilibili' | 'spotify' | 'apple' | 'youtube',
	kind: 'track' | 'album' | 'artist' | 'playlist',
	id: string,
	name: string,
	url: string,
	now: string,
	collected = true,
) {
	return {
		id: internalId(platform, kind, id),
		name,
		description: '',
		note: '',
		tags: [] as string[],
		collected,
		featured: false,
		accent: '#747b68',
		addedAt: now,
		updatedAt: now,
		source: { platform, id, url, importedAt: now },
	};
}
function finish(
	input: MusicLibrary,
	library: MusicLibrary,
	entity: {
		id: string;
		name: string;
		tags: string[];
		note: string;
		updatedAt: string;
	},
	kind: MusicResult['kind'],
	options: ImportOptions,
): MusicResult {
	const before =
		input.tracks.find((entry) => entry.id === entity.id) ??
		input.albums.find((entry) => entry.id === entity.id) ??
		input.artists.find((entry) => entry.id === entity.id) ??
		input.playlists.find((entry) => entry.id === entity.id);
	if (options.tags?.length)
		entity.tags = [...new Set([...entity.tags, ...options.tags])];
	if (options.note) entity.note = options.note;
	if (before && JSON.stringify(before) !== JSON.stringify(entity))
		entity.updatedAt = options.now ?? new Date().toISOString();
	if (options.targetPlaylist) {
		if (kind !== 'track') throw new Error('目标歌单仅适用于单曲或视频导入。');
		const playlist = library.playlists.find(
			(entry) => entry.id === options.targetPlaylist,
		);
		if (!playlist) throw new Error(`找不到目标歌单 ${options.targetPlaylist}`);
		if (!playlist.entries.some((entry) => entry.trackId === entity.id)) {
			playlist.entries.push({ trackId: entity.id, note: '' });
			playlist.updatedAt = options.now ?? new Date().toISOString();
		}
	}
	const validated = validateLibrary(library);
	return {
		library: validated,
		entityId: entity.id,
		kind,
		summary: `已保存《${entity.name}》，保留独立来源，不自动合并不同平台版本。`,
		warnings: [],
		changed: JSON.stringify(input) !== JSON.stringify(validated),
	};
}

export async function importQQ(
	input: MusicLibrary,
	link: QQLink,
	client = new QQClient(),
	options: ImportOptions = {},
): Promise<MusicResult> {
	const library = structuredClone(input);
	const now = options.now ?? new Date().toISOString();
	const artist = (mid: string, name: string): MusicArtist => {
		const normalized = (name || '音乐人待补充').slice(0, 300);
		const account: MusicArtistAccount = {
			platform: 'qq',
			id: mid,
			url: qqUrl('artist', mid),
			importedAt: now,
			name: normalized,
		};
		let entry =
			findArtistByIdentity(library, 'qq', mid) ??
			findArtistMergeCandidate(library, normalized, {
				platform: 'qq',
				id: mid,
			});
		if (entry) {
			let changed = false;
			const cover = qqCover('artist', mid);
			if (!entry.cover && cover) {
				entry.cover = cover;
				changed = true;
			}
			if (entry.name === '音乐人待补充') {
				entry.name = normalized;
				changed = true;
			}
			if (ensureArtistAccount(entry, account)) changed = true;
			if (changed) entry.updatedAt = now;
			return entry;
		}
		entry = {
			...base(
				'qq',
				'artist',
				mid,
				normalized,
				qqUrl('artist', mid),
				now,
				false,
			),
			aliases: [],
			cover: qqCover('artist', mid),
			accounts: [account],
		};
		library.artists.push(entry);
		return entry;
	};
	const album = (
		mid: string,
		name: string,
		artistIds: string[],
	): MusicAlbum => {
		let entry = library.albums.find(
			(item) => item.source?.platform === 'qq' && item.source.id === mid,
		);
		if (!entry) {
			entry = {
				...base('qq', 'album', mid, name, qqUrl('album', mid), now, false),
				artistIds,
				complete: false,
				trackIds: [],
				cover: qqCover('album', mid),
			};
			library.albums.push(entry);
		}
		return entry;
	};
	const song = (raw: QQSong): MusicTrack => {
		const existing = library.tracks.find(
			(item) => item.source?.platform === 'qq' && item.source.id === raw.mid,
		);
		if (existing) return existing;
		const artistIds = raw.singer.map((item) => artist(item.mid, item.name).id);
		const record = /^[A-Za-z0-9]{14}$/.test(raw.album.mid)
			? album(raw.album.mid, raw.album.name || '专辑资料待补充', artistIds)
			: undefined;
		const entry: MusicTrack = {
			...base('qq', 'track', raw.mid, raw.name, qqUrl('track', raw.mid), now),
			artistIds,
			albumId: record?.id,
			cover: record?.cover,
			durationMs: raw.interval * 1000,
			number:
				raw.index_album && raw.index_album > 0 ? raw.index_album : undefined,
			metadataStatus: 'complete',
			links: { qq: { url: qqUrl('track', raw.mid), origin: 'source' } },
		};
		library.tracks.push(entry);
		if (record && !record.complete) {
			record.trackIds.push(entry.id);
			record.trackIds.sort(
				(a, b) =>
					(library.tracks.find((item) => item.id === a)?.number ?? 0) -
					(library.tracks.find((item) => item.id === b)?.number ?? 0),
			);
		}
		return entry;
	};
	const existing = {
		track: library.tracks,
		playlist: library.playlists,
		album: library.albums,
		artist: library.artists,
	}[link.kind].find(
		(entry) => entry.source?.platform === 'qq' && entry.source.id === link.id,
	);
	if (
		existing &&
		!options.refresh &&
		link.kind !== 'artist' &&
		(link.kind !== 'album' || ('complete' in existing && existing.complete))
	)
		return finish(input, library, existing, link.kind, options);
	if (link.kind === 'track')
		return finish(
			input,
			library,
			song(await client.song(link.id)),
			'track',
			options,
		);
	if (link.kind === 'artist') {
		const raw = await client.artist(link.id);
		const entry = artist(raw.mid, raw.name);
		entry.collected = true;
		entry.description ||= raw.description.slice(0, 10000);
		return finish(input, library, entry, 'artist', options);
	}
	if (link.kind === 'album') {
		const raw = await client.album(link.id);
		const entry = album(raw.mid, raw.name, [
			artist(raw.singermid, raw.singername).id,
		]);
		entry.trackIds = raw.songs.map(song).map((item) => item.id);
		entry.complete = true;
		entry.collected = true;
		entry.description ||= raw.desc.slice(0, 10000);
		entry.releaseDate = /^\d{4}-\d{2}-\d{2}$/.test(raw.aDate)
			? raw.aDate
			: undefined;
		return finish(input, library, entry, 'album', options);
	}
	const raw = await client.playlist(link.id);
	const entries = raw.songs
		.map(song)
		.map((item) => ({ trackId: item.id, note: '' }));
	const playlist = library.playlists.find(
		(entry) => entry.source?.platform === 'qq' && entry.source.id === link.id,
	);
	if (playlist) {
		const notes = new Map(
			playlist.entries.map((item) => [item.trackId, item.note]),
		);
		playlist.entries = entries.map((item) => ({
			...item,
			note: notes.get(item.trackId) ?? '',
		}));
		return finish(input, library, playlist, 'playlist', options);
	}
	const entry = {
		...base('qq', 'playlist', link.id, raw.name, link.url, now),
		cover: image(raw.cover),
		description: raw.description.slice(0, 10000),
		entries,
	};
	library.playlists.push(entry);
	return finish(input, library, entry, 'playlist', options);
}

export async function importBilibili(
	input: MusicLibrary,
	link: Awaited<ReturnType<typeof parseBilibiliLink>>,
	client = new BilibiliClient(),
	options: ImportOptions & { relatedTrackId?: string } = {},
): Promise<MusicResult> {
	const library = structuredClone(input);
	const raw = await client.video(link.id);
	const part = raw.pages.find((entry) => entry.page === link.page);
	if (!part) throw new Error(`视频没有第 ${link.page} P，没有退回其他分 P。`);
	const sourceId = `${raw.bvid}:${part.cid}`;
	const url = `https://www.bilibili.com/video/${raw.bvid}/?p=${part.page}`;
	let entry = library.tracks.find(
		(item) =>
			item.source?.platform === 'bilibili' && item.source.id === sourceId,
	);
	if (!entry) {
		entry = {
			...base(
				'bilibili',
				'track',
				sourceId,
				(raw.pages.length > 1 ? part.part || raw.title : raw.title).slice(
					0,
					300,
				),
				url,
				options.now ?? new Date().toISOString(),
			),
			mediaType: 'video',
			artistIds: [],
			durationMs: part.duration * 1000,
			cover: image(raw.pic),
			description: raw.desc.slice(0, 10000),
			metadataStatus: 'complete',
			links: { bilibili: { url, origin: 'source' } },
			video: {
				bvid: raw.bvid,
				cid: part.cid,
				page: part.page,
				pageCount: raw.pages.length,
				videoTitle: raw.title,
				partTitle: part.part,
				uploader: { id: String(raw.owner.mid), name: raw.owner.name },
			},
		};
		library.tracks.push(entry);
	}
	const uploaderId = String(raw.owner.mid);
	const uploaderName = normalizeArtistName(raw.owner.name);
	const knownArtists = library.artists.filter((artist) => {
		const accounts = artistAccounts(artist);
		if (
			accounts.some(
				(account) =>
					account.platform === 'bilibili' && account.id === uploaderId,
			)
		)
			return true;
		return (
			!accounts.some((account) => account.platform === 'bilibili') &&
			artistKnownNames(artist).some(
				(name) => normalizeArtistName(name) === uploaderName,
			)
		);
	});
	for (const knownArtist of knownArtists) {
		if (entry.artistIds.includes(knownArtist.id)) continue;
		entry.artistIds.push(knownArtist.id);
		entry.updatedAt = options.now ?? new Date().toISOString();
	}
	if (options.relatedTrackId) entry.relatedTrackId = options.relatedTrackId;
	return finish(input, library, entry, 'track', options);
}

export async function importBilibiliArtist(
	input: MusicLibrary,
	link: { mid: string },
	client = new BilibiliClient(),
	options: ImportOptions = {},
): Promise<MusicResult> {
	const library = structuredClone(input);
	const raw = await client.uploader(link.mid);
	const now = options.now ?? new Date().toISOString();
	const sourceUrl = `https://space.bilibili.com/${link.mid}`;
	const description = [
		...new Set(
			[raw.sign, raw.official_verify?.desc, raw.Official?.title].filter(
				(value): value is string => Boolean(value),
			),
		),
	]
		.join('\n')
		.slice(0, 10000);
	const cover = (() => {
		if (!raw.face) return undefined;
		try {
			return image(raw.face);
		} catch {
			return undefined;
		}
	})();
	const name = raw.name.slice(0, 300);
	const account: MusicArtistAccount = {
		platform: 'bilibili',
		id: link.mid,
		url: sourceUrl,
		importedAt: now,
		name,
	};
	let artist =
		findArtistByIdentity(library, 'bilibili', link.mid) ??
		findArtistMergeCandidate(library, name, {
			platform: 'bilibili',
			id: link.mid,
		});
	if (artist) {
		let changed = false;
		if (!artist.cover && cover) {
			artist.cover = cover;
			changed = true;
		}
		if (!artist.description && description) {
			artist.description = description;
			changed = true;
		}
		if (artist.name === '音乐人待补充') {
			artist.name = name;
			changed = true;
		}
		if (!artist.collected) {
			artist.collected = true;
			changed = true;
		}
		if (ensureArtistAccount(artist, account)) changed = true;
		if (changed) artist.updatedAt = now;
		linkArtistTracks(library, artist, now);
		return finish(input, library, artist, 'artist', options);
	}
	artist = {
		...base('bilibili', 'artist', link.mid, name, sourceUrl, now, true),
		aliases: [],
		cover,
		description,
		accounts: [account],
	};
	library.artists.push(artist);
	linkArtistTracks(library, artist, now);
	return finish(input, library, artist, 'artist', options);
}

export async function importSpotify(
	input: MusicLibrary,
	link: SpotifyLink,
	client: SpotifyClient,
	options: ImportOptions = {},
): Promise<MusicResult> {
	const library = structuredClone(input);
	const now = options.now ?? new Date().toISOString();
	const artist = (raw: {
		id: string;
		name: string;
		cover?: string;
	}): MusicArtist => {
		const normalized = (raw.name || '音乐人待补充').slice(0, 300);
		const account: MusicArtistAccount = {
			platform: 'spotify',
			id: raw.id,
			url: spotifyUrl('artist', raw.id),
			importedAt: now,
			name: normalized,
		};
		let entry =
			findArtistByIdentity(library, 'spotify', raw.id) ??
			findArtistMergeCandidate(library, normalized, {
				platform: 'spotify',
				id: raw.id,
			});
		if (entry) {
			let changed = false;
			if (!entry.cover && raw.cover) {
				entry.cover = raw.cover;
				changed = true;
			}
			if (entry.name === '音乐人待补充') {
				entry.name = normalized;
				changed = true;
			}
			if (ensureArtistAccount(entry, account)) changed = true;
			if (changed) entry.updatedAt = now;
			return entry;
		}
		entry = {
			...base(
				'spotify',
				'artist',
				raw.id,
				normalized,
				spotifyUrl('artist', raw.id),
				now,
				false,
			),
			aliases: [],
			cover: raw.cover,
			accounts: [account],
		};
		library.artists.push(entry);
		return entry;
	};
	const album = (
		raw: {
			id: string;
			name: string;
			cover?: string;
			releaseDate?: string;
		},
		artistIds: string[],
	): MusicAlbum => {
		let entry = library.albums.find(
			(item) =>
				item.source?.platform === 'spotify' && item.source.id === raw.id,
		);
		if (!entry) {
			entry = {
				...base(
					'spotify',
					'album',
					raw.id,
					raw.name,
					spotifyUrl('album', raw.id),
					now,
					false,
				),
				artistIds,
				complete: false,
				trackIds: [],
				cover: raw.cover,
				releaseDate: raw.releaseDate,
			};
			library.albums.push(entry);
		}
		return entry;
	};
	const song = (raw: SpotifyTrack): MusicTrack => {
		const existing = library.tracks.find(
			(item) =>
				item.source?.platform === 'spotify' && item.source.id === raw.id,
		);
		if (existing) return existing;
		const artistIds = raw.artists.map((item) => artist(item).id);
		const record = raw.album ? album(raw.album, artistIds) : undefined;
		const entry: MusicTrack = {
			...base(
				'spotify',
				'track',
				raw.id,
				raw.name,
				spotifyUrl('track', raw.id),
				now,
			),
			artistIds,
			albumId: record?.id,
			cover: raw.album?.cover ?? record?.cover,
			durationMs: raw.durationMs,
			number:
				raw.trackNumber && raw.trackNumber > 0 ? raw.trackNumber : undefined,
			disc: raw.discNumber && raw.discNumber > 0 ? raw.discNumber : undefined,
			metadataStatus: 'complete',
			links: {
				spotify: { url: spotifyUrl('track', raw.id), origin: 'source' },
			},
		};
		library.tracks.push(entry);
		if (record && !record.complete && !record.trackIds.includes(entry.id)) {
			record.trackIds.push(entry.id);
			record.trackIds.sort(
				(left, right) =>
					(library.tracks.find((item) => item.id === left)?.number ?? 0) -
					(library.tracks.find((item) => item.id === right)?.number ?? 0),
			);
		}
		return entry;
	};
	const existing = {
		track: library.tracks,
		playlist: library.playlists,
		album: library.albums,
		artist: library.artists,
	}[link.kind].find(
		(entry) =>
			entry.source?.platform === 'spotify' && entry.source.id === link.id,
	);
	if (
		existing &&
		!options.refresh &&
		link.kind !== 'artist' &&
		(link.kind !== 'album' || ('complete' in existing && existing.complete))
	)
		return finish(input, library, existing, link.kind, options);
	if (link.kind === 'track')
		return finish(
			input,
			library,
			song(await client.track(link.id)),
			'track',
			options,
		);
	if (link.kind === 'artist') {
		const raw = await client.artist(link.id);
		const entry = artist(raw);
		entry.collected = true;
		return finish(input, library, entry, 'artist', options);
	}
	if (link.kind === 'album') {
		const raw = await client.album(link.id);
		const entry = album(
			raw,
			raw.artists.map((item) => artist(item).id),
		);
		entry.trackIds = raw.tracks.map(song).map((item) => item.id);
		entry.complete = true;
		entry.collected = true;
		entry.releaseDate ??= raw.releaseDate;
		return finish(input, library, entry, 'album', options);
	}
	const raw = await client.playlist(link.id);
	const entries = raw.tracks
		.map(song)
		.map((item) => ({ trackId: item.id, note: '' }));
	const playlist = library.playlists.find(
		(entry) =>
			entry.source?.platform === 'spotify' && entry.source.id === link.id,
	);
	if (playlist) {
		const notes = new Map(
			playlist.entries.map((item) => [item.trackId, item.note]),
		);
		playlist.entries = entries.map((item) => ({
			...item,
			note: notes.get(item.trackId) ?? '',
		}));
		playlist.cover ??= raw.cover;
		return finish(input, library, playlist, 'playlist', options);
	}
	const entry = {
		...base('spotify', 'playlist', link.id, raw.name, link.url, now),
		cover: raw.cover,
		description: raw.description,
		entries,
	};
	library.playlists.push(entry);
	return finish(input, library, entry, 'playlist', options);
}

export async function importApple(
	input: MusicLibrary,
	link: AppleLink,
	client: AppleClient,
	options: ImportOptions = {},
): Promise<MusicResult> {
	const library = structuredClone(input);
	const now = options.now ?? new Date().toISOString();
	const artist = (raw: {
		id: string;
		name: string;
		cover?: string;
	}): MusicArtist => {
		const normalized = (raw.name || '音乐人待补充').slice(0, 300);
		const account: MusicArtistAccount = {
			platform: 'apple',
			id: raw.id,
			url: appleUrl('artist', raw.id, link.country),
			importedAt: now,
			name: normalized,
		};
		let entry =
			findArtistByIdentity(library, 'apple', raw.id) ??
			findArtistMergeCandidate(library, normalized, {
				platform: 'apple',
				id: raw.id,
			});
		if (entry) {
			let changed = false;
			if (!entry.cover && raw.cover) {
				entry.cover = raw.cover;
				changed = true;
			}
			if (entry.name === '音乐人待补充') {
				entry.name = normalized;
				changed = true;
			}
			if (ensureArtistAccount(entry, account)) changed = true;
			if (changed) entry.updatedAt = now;
			return entry;
		}
		entry = {
			...base(
				'apple',
				'artist',
				raw.id,
				normalized,
				appleUrl('artist', raw.id, link.country),
				now,
				false,
			),
			aliases: [],
			cover: raw.cover,
			accounts: [account],
		};
		library.artists.push(entry);
		return entry;
	};
	const album = (
		raw: {
			id: string;
			name: string;
			url?: string;
			cover?: string;
			releaseDate?: string;
		},
		artistIds: string[],
	): MusicAlbum => {
		let entry = library.albums.find(
			(item) => item.source?.platform === 'apple' && item.source.id === raw.id,
		);
		if (!entry) {
			entry = {
				...base(
					'apple',
					'album',
					raw.id,
					raw.name,
					raw.url ?? appleUrl('album', raw.id, link.country),
					now,
					false,
				),
				artistIds,
				complete: false,
				trackIds: [],
				cover: raw.cover,
				releaseDate: raw.releaseDate,
			};
			library.albums.push(entry);
			return entry;
		}
		let changed = false;
		if (!entry.artistIds.length && artistIds.length) {
			entry.artistIds = artistIds;
			changed = true;
		}
		if (!entry.cover && raw.cover) {
			entry.cover = raw.cover;
			changed = true;
		}
		if (!entry.releaseDate && raw.releaseDate) {
			entry.releaseDate = raw.releaseDate;
			changed = true;
		}
		if (changed) entry.updatedAt = now;
		return entry;
	};
	const song = (raw: AppleTrack): MusicTrack => {
		const existing = library.tracks.find(
			(item) => item.source?.platform === 'apple' && item.source.id === raw.id,
		);
		if (existing) return existing;
		const artistIds = raw.artists.map((item) => artist(item).id);
		const record = raw.album ? album(raw.album, artistIds) : undefined;
		const url = raw.url ?? appleUrl('track', raw.id, link.country);
		const entry: MusicTrack = {
			...base('apple', 'track', raw.id, raw.name, url, now),
			artistIds,
			albumId: record?.id,
			cover: raw.album?.cover ?? record?.cover,
			durationMs: raw.durationMs,
			number: raw.number,
			disc: raw.disc,
			metadataStatus: 'complete',
			links: { apple: { url, origin: 'source' } },
		};
		library.tracks.push(entry);
		if (record && !record.complete && !record.trackIds.includes(entry.id)) {
			record.trackIds.push(entry.id);
			record.trackIds.sort(
				(left, right) =>
					(library.tracks.find((item) => item.id === left)?.number ?? 0) -
					(library.tracks.find((item) => item.id === right)?.number ?? 0),
			);
		}
		return entry;
	};
	const existing = {
		track: library.tracks,
		album: library.albums,
		artist: library.artists,
	}[link.kind].find(
		(entry) =>
			entry.source?.platform === 'apple' && entry.source.id === link.id,
	);
	if (
		existing &&
		!options.refresh &&
		link.kind !== 'artist' &&
		(link.kind !== 'album' || ('complete' in existing && existing.complete))
	)
		return finish(input, library, existing, link.kind, options);
	if (link.kind === 'track')
		return finish(
			input,
			library,
			song(await client.track(link.id, link.country)),
			'track',
			options,
		);
	if (link.kind === 'artist') {
		const raw = await client.artist(link.id, link.country);
		const entry = artist(raw);
		entry.collected = true;
		return finish(input, library, entry, 'artist', options);
	}
	const raw = await client.album(link.id, link.country);
	const artistIds = raw.artists.length
		? raw.artists.map((item) => artist(item).id)
		: [
				...new Set(
					raw.tracks.flatMap((track) =>
						track.artists.map((item) => artist(item).id),
					),
				),
			];
	const entry = album(raw, artistIds);
	entry.trackIds = raw.tracks.map(song).map((item) => item.id);
	entry.complete = true;
	entry.collected = true;
	entry.releaseDate ??= raw.releaseDate;
	return finish(input, library, entry, 'album', options);
}

export async function importYouTube(
	input: MusicLibrary,
	link: YouTubeLink,
	client: YouTubeClient,
	options: ImportOptions & { relatedTrackId?: string } = {},
): Promise<MusicResult> {
	const library = structuredClone(input);
	const now = options.now ?? new Date().toISOString();
	let entry = library.tracks.find(
		(item) => item.source?.platform === 'youtube' && item.source.id === link.id,
	);
	if (entry && !options.refresh) {
		if (options.relatedTrackId) entry.relatedTrackId = options.relatedTrackId;
		return finish(input, library, entry, 'track', options);
	}
	const raw = await client.video(link.id);
	if (entry) {
		Object.assign(entry, {
			name: raw.title.slice(0, 300),
			cover: raw.cover ?? entry.cover,
			durationMs: raw.durationMs ?? entry.durationMs,
			description: entry.description || raw.description,
			metadataStatus: raw.complete ? 'complete' : entry.metadataStatus,
			links: {
				...entry.links,
				youtube: { url: link.url, origin: 'source' },
			},
			updatedAt: now,
		});
	} else {
		entry = {
			...base(
				'youtube',
				'track',
				link.id,
				raw.title.slice(0, 300),
				link.url,
				now,
			),
			mediaType: 'video',
			artistIds: [],
			cover: raw.cover,
			durationMs: raw.durationMs,
			description: raw.description,
			metadataStatus: raw.complete ? 'complete' : 'incomplete',
			links: { youtube: { url: link.url, origin: 'source' } },
		};
		library.tracks.push(entry);
	}
	if (options.relatedTrackId) entry.relatedTrackId = options.relatedTrackId;
	return finish(input, library, entry, 'track', options);
}
