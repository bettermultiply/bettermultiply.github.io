import { z } from 'astro/zod';

export const musicKinds = ['playlist', 'album', 'artist', 'track'] as const;
export type MusicKind = (typeof musicKinds)[number];
export const musicLabels: Record<MusicKind, string> = {
	playlist: '歌单',
	album: '专辑',
	artist: '音乐人',
	track: '曲目',
};
export const musicCollections = {
	artist: 'music-artists',
	track: 'music-tracks',
	playlist: 'music-playlists',
	album: 'music-albums',
} as const;

export const musicId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/);
const httpsUrl = z
	.string()
	.url()
	.refine((value) => new URL(value).protocol === 'https:', '只允许 HTTPS 链接');
export const musicSourcePlatforms = [
	'netease',
	'qq',
	'bilibili',
	'spotify',
	'apple',
	'youtube',
] as const;
export type MusicSourcePlatform = (typeof musicSourcePlatforms)[number];
export const musicArtistPlatforms = [
	'netease',
	'qq',
	'kugou',
	'spotify',
	'bilibili',
	'apple',
	'youtube',
] as const;
export type MusicArtistPlatform = (typeof musicArtistPlatforms)[number];
export const musicLinkPlatforms = [
	'netease',
	'qq',
	'kugou',
	'spotify',
	'apple',
	'youtube',
	'bilibili',
] as const;
export type MusicLinkPlatform = (typeof musicLinkPlatforms)[number];
const source = z.object({
	platform: z.enum(musicSourcePlatforms),
	id: z.string().regex(/^[A-Za-z0-9:_.@-]{1,100}$/),
	url: httpsUrl,
	importedAt: z.string().datetime(),
});
export const artistAccountSchema = source.extend({
	platform: z.enum(musicArtistPlatforms),
	name: z.string().trim().min(1).max(300),
});
const common = z.object({
	id: musicId,
	name: z.string().trim().min(1).max(300),
	description: z.string().max(10000).default(''),
	note: z.string().max(5000).default(''),
	tags: z.array(z.string().trim().min(1).max(50)).max(30).default([]),
	cover: z
		.string()
		.refine((value) => {
			if (/^\/music\/[a-zA-Z0-9/_.-]+$/.test(value))
				return !value.split('/').some((part) => part === '..' || part === '.');
			try {
				const url = new URL(value);
				return url.protocol === 'https:' && !url.username && !url.password;
			} catch {
				return false;
			}
		}, '封面必须是本地音乐资源或 HTTPS URL')
		.optional(),
	accent: z
		.string()
		.regex(/^#[\da-fA-F]{6}$/)
		.default('#926b58'),
	collected: z.boolean().default(true),
	featured: z.boolean().default(false),
	addedAt: z.string().datetime(),
	updatedAt: z.string().datetime(),
	source: source.optional(),
});

export const artistSchema = common.extend({
	aliases: z.array(z.string()).default([]),
	accounts: z.array(artistAccountSchema).max(20).optional(),
});
const platformLink = z.object({
	url: httpsUrl,
	origin: z.enum(['source', 'manual', 'matched']).default('manual'),
});
export const trackSchema = common.extend({
	mediaType: z.enum(['song', 'video']).optional(),
	relatedTrackId: musicId.optional(),
	video: z
		.object({
			bvid: z.string().regex(/^BV[A-Za-z0-9]{10}$/),
			cid: z.number().int().positive(),
			page: z.number().int().positive(),
			pageCount: z.number().int().positive(),
			videoTitle: z.string(),
			partTitle: z.string(),
			uploader: z.object({ id: z.string().regex(/^\d+$/), name: z.string() }),
		})
		.optional(),
	artistIds: z.array(musicId),
	albumId: musicId.optional(),
	durationMs: z.number().int().nonnegative().optional(),
	disc: z.number().int().positive().optional(),
	number: z.number().int().positive().optional(),
	metadataStatus: z.enum(['complete', 'incomplete']).default('complete'),
	links: z
		.object({
			netease: platformLink.optional(),
			qq: platformLink.optional(),
			kugou: platformLink.optional(),
			spotify: platformLink.optional(),
			apple: platformLink.optional(),
			youtube: platformLink.optional(),
			bilibili: platformLink.optional(),
		})
		.default({}),
});
export const playlistSchema = common.extend({
	entries: z.array(
		z.object({ trackId: musicId, note: z.string().max(2000).default('') }),
	),
});
export const albumSchema = common.extend({
	artistIds: z.array(musicId),
	releaseDate: z
		.string()
		.regex(/^\d{4}-\d{2}-\d{2}$/)
		.optional(),
	trackIds: z.array(musicId).default([]),
	complete: z.boolean().default(false),
});
export const librarySchema = z.object({
	artists: z.array(artistSchema),
	tracks: z.array(trackSchema),
	playlists: z.array(playlistSchema),
	albums: z.array(albumSchema),
});
export type MusicArtist = z.infer<typeof artistSchema>;
export type MusicArtistAccount = z.infer<typeof artistAccountSchema>;
export type MusicTrack = z.infer<typeof trackSchema>;
export type MusicPlaylist = z.infer<typeof playlistSchema>;
export type MusicAlbum = z.infer<typeof albumSchema>;
export type MusicLibrary = z.infer<typeof librarySchema>;
export type MusicEntity = MusicArtist | MusicTrack | MusicPlaylist | MusicAlbum;

export const emptyLibrary = (): MusicLibrary => ({
	artists: [],
	tracks: [],
	playlists: [],
	albums: [],
});

export function validateLibrary(input: unknown): MusicLibrary {
	const library = librarySchema.parse(input);
	for (const [kind, entries] of Object.entries(library)) {
		const ids = new Set<string>();
		const sources = new Set<string>();
		for (const entry of entries) {
			if (ids.has(entry.id)) throw new Error(`${kind}: 重复 ID ${entry.id}`);
			ids.add(entry.id);
			if (entry.source) {
				const key = `${entry.source.platform}:${entry.source.id}`;
				if (sources.has(key)) throw new Error(`${kind}: 重复来源 ${key}`);
				sources.add(key);
			}
		}
	}
	const artistIdentities = new Map<string, string>();
	for (const artist of library.artists) {
		const identities = new Set<string>();
		if (artist.source)
			identities.add(`${artist.source.platform}:${artist.source.id}`);
		for (const account of artist.accounts ?? [])
			identities.add(`${account.platform}:${account.id}`);
		for (const identity of identities) {
			const owner = artistIdentities.get(identity);
			if (owner && owner !== artist.id)
				throw new Error(
					`music-artists: 平台账号 ${identity} 同时属于 ${owner} 和 ${artist.id}`,
				);
			artistIdentities.set(identity, artist.id);
		}
	}
	const artists = new Set(library.artists.map((entry) => entry.id));
	const tracks = new Set(library.tracks.map((entry) => entry.id));
	const albums = new Set(library.albums.map((entry) => entry.id));
	const requireRef = (set: Set<string>, id: string, context: string) => {
		if (!set.has(id)) throw new Error(`${context}: 找不到关联条目 ${id}`);
	};
	for (const track of library.tracks) {
		if (track.relatedTrackId) {
			requireRef(tracks, track.relatedTrackId, track.id);
			if (track.relatedTrackId === track.id)
				throw new Error(`${track.id}: 不能关联自身`);
			if (
				track.mediaType !== 'video' ||
				library.tracks.find((entry) => entry.id === track.relatedTrackId)
					?.mediaType === 'video'
			)
				throw new Error(`${track.id}: 视频只能关联到歌曲条目`);
		}
		for (const id of track.artistIds) requireRef(artists, id, track.id);
		if (track.albumId) requireRef(albums, track.albumId, track.id);
	}
	for (const album of library.albums) {
		for (const id of album.artistIds) requireRef(artists, id, album.id);
		for (const id of album.trackIds) requireRef(tracks, id, album.id);
	}
	for (const playlist of library.playlists) {
		const ids = playlist.entries.map((entry) => entry.trackId);
		if (new Set(ids).size !== ids.length)
			throw new Error(`${playlist.id}: 歌单中有重复曲目`);
		for (const id of ids) requireRef(tracks, id, playlist.id);
	}
	return library;
}
