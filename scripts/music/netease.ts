import { z } from 'astro/zod';

const hosts = new Set(['music.163.com', 'y.music.163.com', '163cn.tv']);
const shortHosts = new Set(['163cn.tv']);
export type NeteaseKind = 'track' | 'playlist' | 'album' | 'artist';
export interface NeteaseLink {
	kind: NeteaseKind;
	id: string;
	url: string;
}
type Fetcher = typeof fetch;

export function neteaseUrl(kind: NeteaseKind, id: string) {
	return `https://music.163.com/${kind === 'track' ? 'song' : kind}?id=${id}`;
}

function safeUrl(input: string) {
	const url = new URL(input);
	if (
		!hosts.has(url.hostname) ||
		!['https:', 'http:'].includes(url.protocol) ||
		url.port ||
		url.username ||
		url.password
	)
		throw new Error('只支持网易云音乐的公开链接。');
	url.protocol = 'https:';
	return url;
}

export async function parseNeteaseLink(
	input: string,
	fetcher: Fetcher = fetch,
): Promise<NeteaseLink> {
	const matches = input.match(/https?:\/\/[^\s<>"'，。]+/g) ?? [];
	let url: URL | undefined;
	for (const match of matches) {
		try {
			url = safeUrl(match.replace(/[)）\]】]+$/, ''));
			break;
		} catch {
			/* Ignore unrelated URLs in share text. */
		}
	}
	if (!url)
		throw new Error(
			'没有找到可用的网易云链接，请粘贴歌曲、歌单、专辑或音乐人的公开链接。',
		);
	for (let hop = 0; shortHosts.has(url.hostname) && hop < 5; hop++) {
		const response = await fetcher(url, {
			redirect: 'manual',
			signal: AbortSignal.timeout(15000),
		});
		const location = response.headers.get('location');
		await response.body?.cancel();
		if (!location || response.status < 300 || response.status >= 400)
			throw new Error(
				'网易云短链接无法展开，请使用 music.163.com 的完整链接。',
			);
		url = safeUrl(new URL(location, url).href);
	}
	if (shortHosts.has(url.hostname)) throw new Error('短链接重定向次数过多。');
	if (url.hash.startsWith('#/')) url = new URL(url.hash.slice(1), url.origin);
	const match = url.pathname.match(
		/^\/(?:m\/)?(song|playlist|album|artist)\/?$/,
	);
	const id = url.searchParams.get('id');
	if (
		!match ||
		!id ||
		!/^[1-9]\d{0,15}$/.test(id) ||
		!Number.isSafeInteger(Number(id))
	)
		throw new Error('链接中缺少受支持的内容类型或有效 ID。');
	const kind = match[1] === 'song' ? 'track' : (match[1] as NeteaseKind);
	return { kind, id, url: neteaseUrl(kind, id) };
}

const rawArtist = z
	.object({
		id: z.number().int().nonnegative(),
		name: z.string(),
		alias: z.array(z.string()).optional(),
		picUrl: z.string().nullish(),
		img1v1Url: z.string().nullish(),
		briefDesc: z.string().nullish(),
	})
	.passthrough();
const rawAlbumInfo = z
	.object({
		id: z.number().int().nonnegative(),
		name: z.string(),
		picUrl: z.string().nullish(),
		artists: z.array(rawArtist).optional(),
		artist: rawArtist.optional(),
		publishTime: z.number().optional(),
	})
	.passthrough();
const rawSong = z
	.object({
		id: z.number().int().positive(),
		name: z.string().min(1),
		ar: z.array(rawArtist).optional(),
		artists: z.array(rawArtist).optional(),
		al: rawAlbumInfo.optional(),
		album: rawAlbumInfo.optional(),
		dt: z.number().nonnegative().optional(),
		duration: z.number().nonnegative().optional(),
		no: z.number().optional(),
		cd: z.string().optional(),
		disc: z.string().optional(),
	})
	.passthrough();
const rawPlaylist = z
	.object({
		id: z.number().int().positive(),
		name: z.string().min(1),
		coverImgUrl: z.string().optional(),
		description: z.string().nullish(),
		trackCount: z.number().int().nonnegative(),
		trackIds: z.array(z.object({ id: z.number().int().positive() })),
		tracks: z.array(rawSong).optional(),
	})
	.passthrough();
const rawAlbum = rawAlbumInfo
	.extend({
		size: z.number().int().nonnegative(),
		description: z.string().nullish(),
		songs: z.array(rawSong).optional(),
	})
	.passthrough();
export type RawArtist = z.infer<typeof rawArtist>;
export type RawAlbum = z.infer<typeof rawAlbum>;
export type RawAlbumInfo = z.infer<typeof rawAlbumInfo>;
export type RawSong = z.infer<typeof rawSong>;
export type RawPlaylist = z.infer<typeof rawPlaylist>;

export class NeteaseClient {
	constructor(
		private readonly fetcher: Fetcher = fetch,
		private readonly wait = (ms: number) =>
			new Promise<void>((resolve) => setTimeout(resolve, ms)),
	) {}

	private async request(path: string, params?: Record<string, string>) {
		let failure = new Error('网易云请求失败。');
		for (let attempt = 0; attempt < 3; attempt++) {
			try {
				const response = await this.fetcher(`https://music.163.com${path}`, {
					method: params ? 'POST' : 'GET',
					redirect: 'error',
					headers: {
						Referer: 'https://music.163.com/',
						'User-Agent': 'Mozilla/5.0',
						'Content-Type': 'application/x-www-form-urlencoded',
					},
					body: params ? new URLSearchParams(params) : undefined,
					signal: AbortSignal.timeout(20000),
				});
				if (!response.ok)
					throw new Error(`网易云返回 HTTP ${response.status}。`);
				const data: unknown = await response.json();
				const result = z.object({ code: z.number() }).passthrough().parse(data);
				if (result.code !== 200)
					throw new Error(
						`网易云返回错误码 ${result.code}，可能需要登录、遇到风控，或内容不可公开访问。`,
					);
				return result;
			} catch (error) {
				failure = error instanceof Error ? error : new Error(String(error));
				if (attempt < 2) await this.wait(700 * (attempt + 1));
			}
		}
		throw failure;
	}

	async songs(ids: string[]): Promise<RawSong[]> {
		const result: RawSong[] = [];
		for (let start = 0; start < ids.length; start += 100) {
			const batch = ids.slice(start, start + 100);
			const data = await this.request('/api/v3/song/detail', {
				c: JSON.stringify(batch.map((id) => ({ id: Number(id) }))),
			});
			result.push(...z.array(rawSong).parse(data.songs));
			if (start + 100 < ids.length) await this.wait(250);
		}
		return result;
	}

	async playlist(id: string) {
		const data = await this.request('/api/v6/playlist/detail', {
			id,
			n: '100000',
			s: '0',
		});
		const playlist = rawPlaylist.parse(data.playlist);
		if (String(playlist.id) !== id)
			throw new Error('网易云返回了不匹配的歌单 ID。');
		if (playlist.trackIds.length !== playlist.trackCount)
			throw new Error(
				`歌单列表不完整：声明 ${playlist.trackCount} 首，只取得 ${playlist.trackIds.length} 个 ID。没有保存不完整快照。`,
			);
		if (playlist.trackCount > 5000)
			throw new Error('单次导入最多支持 5000 首曲目，请拆分大歌单。');
		if (
			new Set(playlist.trackIds.map((track) => track.id)).size !==
			playlist.trackIds.length
		)
			throw new Error('来源歌单包含重复曲目 ID，需要人工确认。');
		return playlist;
	}

	async album(id: string) {
		const data = await this.request(`/api/album/${id}`);
		const album = rawAlbum.parse(data.album);
		if (String(album.id) !== id)
			throw new Error('网易云返回了不匹配的专辑 ID。');
		const songs = album.songs ?? z.array(rawSong).parse(data.songs);
		if (new Set(songs.map((song) => song.id)).size !== songs.length)
			throw new Error('专辑包含重复曲目 ID。');
		if (songs.length !== album.size)
			throw new Error(
				`专辑曲序不完整：声明 ${album.size} 首，取得 ${songs.length} 首。`,
			);
		return { album, songs };
	}

	async artist(id: string) {
		const data = await this.request(`/api/artist/${id}`);
		const artist = rawArtist.parse(data.artist);
		if (String(artist.id) !== id)
			throw new Error('网易云返回了不匹配的音乐人 ID。');
		return artist;
	}
}
