import { z } from 'astro/zod';
import { type Fetcher, resolvePlatformUrl } from './platform-url';

export const appleHosts = new Set(['music.apple.com', 'geo.music.apple.com']);
const apiRoot = 'https://itunes.apple.com/lookup';

export type AppleKind = 'track' | 'album' | 'artist';
export interface AppleLink {
	kind: AppleKind;
	id: string;
	country: string;
	url: string;
}

export const appleUrl = (kind: AppleKind, id: string, country = 'us'): string =>
	`https://music.apple.com/${country}/${kind === 'track' ? 'song' : kind}/${id}`;

export async function parseAppleLink(
	input: string,
	fetcher: Fetcher = fetch,
): Promise<AppleLink> {
	const url = await resolvePlatformUrl(input, appleHosts, new Set(), fetcher);
	const parts = url.pathname.split('/').filter(Boolean);
	const country = /^[a-z]{2}$/.test(parts[0] ?? '') ? parts[0] : 'us';
	if (/^[a-z]{2}$/.test(parts[0] ?? '')) parts.shift();
	const kind = parts[0];
	if (kind === 'playlist')
		throw new Error(
			'Apple Music 公开 API 不提供歌单曲目列表，请改为导入单曲、专辑或音乐人链接。',
		);
	const id = parts.at(-1);
	if (
		(kind !== 'album' && kind !== 'song' && kind !== 'artist') ||
		!id ||
		!/^\d+$/.test(id)
	)
		throw new Error(
			'请使用 Apple Music 的歌曲、专辑或音乐人链接，例如 https://music.apple.com/us/album/... 。',
		);
	if (kind === 'album') {
		const trackId = url.searchParams.get('i');
		if (trackId && /^\d+$/.test(trackId))
			return {
				kind: 'track',
				id: trackId,
				country,
				url: appleUrl('track', trackId, country),
			};
		return {
			kind: 'album',
			id,
			country,
			url: appleUrl('album', id, country),
		};
	}
	const resolved = kind === 'song' ? 'track' : 'artist';
	return {
		kind: resolved,
		id,
		country,
		url: appleUrl(resolved, id, country),
	};
}

const rawResult = z
	.object({
		wrapperType: z.string(),
		kind: z.string().optional(),
		artistId: z.number().optional(),
		artistName: z.string().optional(),
		artistLinkUrl: z.string().optional(),
		collectionId: z.number().optional(),
		collectionName: z.string().optional(),
		collectionViewUrl: z.string().optional(),
		trackId: z.number().optional(),
		trackName: z.string().optional(),
		trackViewUrl: z.string().optional(),
		trackTimeMillis: z.number().optional(),
		trackNumber: z.number().optional(),
		discNumber: z.number().optional(),
		trackCount: z.number().optional(),
		releaseDate: z.string().optional(),
		artworkUrl100: z.string().optional(),
	})
	.passthrough();
const lookupResponse = z.object({
	resultCount: z.number().int().nonnegative(),
	results: z.array(rawResult),
});

export interface AppleTrack {
	id: string;
	name: string;
	url?: string;
	durationMs?: number;
	number?: number;
	disc?: number;
	artists: { id: string; name: string }[];
	album?: {
		id: string;
		name: string;
		url?: string;
		releaseDate?: string;
		cover?: string;
	};
}
export interface AppleAlbum {
	id: string;
	name: string;
	url?: string;
	releaseDate?: string;
	cover?: string;
	artists: { id: string; name: string }[];
	tracks: AppleTrack[];
}
export interface AppleArtist {
	id: string;
	name: string;
	cover?: string;
}

export const appleCover = (value?: string) => {
	if (!value) return undefined;
	try {
		const url = new URL(value);
		if (
			!['http:', 'https:'].includes(url.protocol) ||
			url.username ||
			url.password
		)
			return undefined;
		url.protocol = 'https:';
		url.pathname = url.pathname.replace(
			/\/\d+x\d+bb\.(?:jpe?g|png)$/i,
			'/1000x1000bb.jpg',
		);
		return url.href;
	} catch {
		return undefined;
	}
};

const cleanUrl = (value: string | undefined, fallback: string) => {
	if (!value) return fallback;
	try {
		const url = new URL(value);
		if (url.protocol !== 'https:') return fallback;
		url.searchParams.delete('uo');
		return url.href;
	} catch {
		return fallback;
	}
};

const releaseDate = (value?: string) => {
	const date = value?.slice(0, 10);
	return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
};

const artistOf = (raw: z.infer<typeof rawResult>) =>
	raw.artistId && raw.artistName
		? { id: String(raw.artistId), name: raw.artistName }
		: undefined;

const albumOf = (raw: z.infer<typeof rawResult>) =>
	raw.collectionId && raw.collectionName
		? {
				id: String(raw.collectionId),
				name: raw.collectionName,
				url: cleanUrl(
					raw.collectionViewUrl,
					appleUrl('album', String(raw.collectionId)),
				),
				releaseDate: releaseDate(raw.releaseDate),
				cover: appleCover(raw.artworkUrl100),
			}
		: undefined;

const toTrack = (
	raw: z.infer<typeof rawResult>,
	fallback?: AppleTrack['album'],
): AppleTrack => {
	if (!raw.trackId || !raw.trackName)
		throw new Error('Apple Music 返回了不完整的歌曲资料。');
	const artist = artistOf(raw);
	return {
		id: String(raw.trackId),
		name: raw.trackName,
		url: cleanUrl(raw.trackViewUrl, appleUrl('track', String(raw.trackId))),
		durationMs: raw.trackTimeMillis,
		number:
			raw.trackNumber && raw.trackNumber > 0 ? raw.trackNumber : undefined,
		disc: raw.discNumber && raw.discNumber > 0 ? raw.discNumber : undefined,
		artists: artist ? [artist] : [],
		album: albumOf(raw) ?? fallback,
	};
};

export class AppleClient {
	constructor(
		private readonly fetcher: Fetcher = fetch,
		private readonly wait = (ms: number) =>
			new Promise<void>((resolve) => setTimeout(resolve, ms)),
	) {}

	private async lookup(
		id: string,
		entity: 'song' | 'album',
		country: string,
		limit = 200,
	) {
		const url = `${apiRoot}?${new URLSearchParams({
			id,
			entity,
			country,
			limit: String(limit),
		})}`;
		let failure: unknown;
		for (let attempt = 0; attempt < 3; attempt++) {
			let response: Response;
			try {
				response = await this.fetcher(url, {
					redirect: 'error',
					headers: { 'User-Agent': 'Mozilla/5.0' },
					signal: AbortSignal.timeout(20000),
				});
			} catch (error) {
				failure = error;
				if (attempt < 2) {
					await this.wait(1000 * (attempt + 1));
					continue;
				}
				throw error;
			}
			if (
				response.status === 403 ||
				response.status === 429 ||
				response.status >= 500
			) {
				await response.body?.cancel();
				failure = new Error(
					`Apple Music 请求暂时不可用（HTTP ${response.status}），请稍后重试。`,
				);
				if (attempt < 2) {
					await this.wait(1000 * (attempt + 1));
					continue;
				}
				throw failure;
			}
			if (!response.ok) {
				const detail = await response.text().catch(() => '');
				throw new Error(
					`Apple Music 返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 200)}` : ''}`,
				);
			}
			const data = lookupResponse.parse(await response.json());
			if (!data.resultCount || !data.results.length)
				throw new Error(
					'未找到对应的 Apple Music 资料，可能已下架或不在该地区提供。',
				);
			return data.results;
		}
		throw failure;
	}

	async track(id: string, country = 'us'): Promise<AppleTrack> {
		const results = await this.lookup(id, 'song', country);
		const raw = results.find(
			(entry) => entry.trackId === Number(id) && entry.wrapperType === 'track',
		);
		if (!raw)
			throw new Error('Apple Music 返回了不匹配的歌曲 ID，可能已下架。');
		return toTrack(raw);
	}

	async album(id: string, country = 'us'): Promise<AppleAlbum> {
		const results = await this.lookup(id, 'song', country);
		const collection = results.find(
			(entry) =>
				entry.wrapperType === 'collection' && entry.collectionId === Number(id),
		);
		if (!collection)
			throw new Error('Apple Music 返回了不匹配的专辑 ID，可能已下架。');
		const info = {
			id: String(collection.collectionId),
			name: collection.collectionName ?? '专辑待补充',
			url: cleanUrl(
				collection.collectionViewUrl,
				appleUrl('album', id, country),
			),
			releaseDate: releaseDate(collection.releaseDate),
			cover: appleCover(collection.artworkUrl100),
		};
		const tracks = results
			.filter(
				(entry) =>
					entry.wrapperType === 'track' &&
					entry.kind === 'song' &&
					entry.collectionId === Number(id),
			)
			.map((entry) => toTrack(entry, info))
			.sort(
				(left, right) =>
					(left.disc ?? 1) - (right.disc ?? 1) ||
					(left.number ?? 0) - (right.number ?? 0),
			);
		if (!tracks.length)
			throw new Error('Apple Music 没有返回这张专辑的曲目列表。');
		if (collection.trackCount && tracks.length !== collection.trackCount)
			throw new Error(
				`专辑曲目列表不完整：声明 ${collection.trackCount} 首，取得 ${tracks.length} 首，没有保存不完整快照。`,
			);
		const artist = artistOf(collection);
		return {
			...info,
			artists: artist ? [artist] : [],
			tracks,
		};
	}

	async artist(id: string, country = 'us'): Promise<AppleArtist> {
		const results = await this.lookup(id, 'album', country);
		const raw = results.find(
			(entry) =>
				entry.wrapperType === 'artist' && entry.artistId === Number(id),
		);
		if (!raw)
			throw new Error('Apple Music 返回了不匹配的音乐人 ID，可能已下架。');
		const cover = results
			.filter((entry) => entry.wrapperType === 'collection')
			.map((entry) => appleCover(entry.artworkUrl100))
			.find(Boolean);
		return {
			id: String(raw.artistId),
			name: raw.artistName ?? '音乐人待补充',
			cover,
		};
	}
}
