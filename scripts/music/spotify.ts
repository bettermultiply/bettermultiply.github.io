import { z } from 'astro/zod';
import { type Fetcher, resolvePlatformUrl } from './platform-url';

export const spotifyHosts = new Set(['open.spotify.com', 'spotify.link']);
const shortHosts = new Set(['spotify.link']);
const apiRoot = 'https://api.spotify.com/v1';
const tokenUrl = 'https://accounts.spotify.com/api/token';
const maxTracks = 5000;

export type SpotifyKind = 'track' | 'album' | 'playlist' | 'artist';
export interface SpotifyLink {
	kind: SpotifyKind;
	id: string;
	url: string;
}

export const spotifyUrl = (kind: SpotifyKind, id: string) =>
	`https://open.spotify.com/${kind}/${id}`;

export async function parseSpotifyLink(
	input: string,
	fetcher: Fetcher = fetch,
): Promise<SpotifyLink> {
	const url = await resolvePlatformUrl(
		input,
		spotifyHosts,
		shortHosts,
		fetcher,
	);
	const route = url.pathname.match(
		/^\/(?:intl-[^/]+\/)?(?:embed\/)?(track|album|playlist|artist)\/([A-Za-z0-9]{22})\/?$/,
	);
	if (!route)
		throw new Error('请使用 Spotify 歌曲、专辑、歌单或音乐人的完整链接。');
	const kind = route[1] as SpotifyKind;
	const id = route[2];
	return { kind, id, url: spotifyUrl(kind, id) };
}

const image = z.object({ url: z.string() }).passthrough();
const artistRef = z
	.object({ id: z.string().min(1), name: z.string().min(1) })
	.passthrough();
const albumRef = z
	.object({
		id: z.string().min(1),
		name: z.string().min(1),
		release_date: z.string().nullish(),
		images: z.array(image).optional(),
	})
	.passthrough();
const rawTrack = z
	.object({
		id: z.string().min(1),
		name: z.string().min(1),
		duration_ms: z.number().nonnegative(),
		track_number: z.number().int().positive().optional(),
		disc_number: z.number().int().positive().optional(),
		artists: z.array(artistRef),
		album: albumRef.optional(),
		is_local: z.boolean().optional(),
	})
	.passthrough();
const rawArtist = z
	.object({
		id: z.string().min(1),
		name: z.string().min(1),
		images: z.array(image).optional(),
	})
	.passthrough();
const rawAlbum = albumRef
	.extend({
		artists: z.array(artistRef).optional(),
		tracks: z.object({
			items: z.array(rawTrack),
			total: z.number().int().nonnegative(),
			next: z.string().nullish(),
		}),
	})
	.passthrough();
const playlistItems = z
	.object({
		items: z.array(
			z
				.object({
					track: rawTrack.nullable().optional(),
					item: rawTrack.nullable().optional(),
				})
				.passthrough()
				.nullable(),
		),
		total: z.number().int().nonnegative(),
		next: z.string().nullish(),
	})
	.passthrough();
// Spotify renamed `tracks` to `items` in February 2026, and now only returns
// playlist contents for playlists the authenticated user owns or collaborates on.
const rawPlaylist = z
	.object({
		id: z.string().min(1),
		name: z.string().min(1),
		description: z.string().nullish(),
		images: z.array(image).optional(),
		tracks: playlistItems.optional(),
		items: playlistItems.optional(),
	})
	.passthrough();

export interface SpotifyTrack {
	id: string;
	name: string;
	durationMs: number;
	trackNumber?: number;
	discNumber?: number;
	artists: { id: string; name: string }[];
	album?: {
		id: string;
		name: string;
		releaseDate?: string;
		cover?: string;
	};
}
export interface SpotifyAlbum {
	id: string;
	name: string;
	releaseDate?: string;
	cover?: string;
	artists: { id: string; name: string }[];
	tracks: SpotifyTrack[];
}
export interface SpotifyPlaylist {
	id: string;
	name: string;
	description: string;
	cover?: string;
	tracks: SpotifyTrack[];
}
export interface SpotifyArtist {
	id: string;
	name: string;
	cover?: string;
}
export interface SpotifyCredentials {
	clientId: string;
	clientSecret: string;
}

const credentialsFromEnv = (): SpotifyCredentials => {
	const clientId = process.env.SPOTIFY_CLIENT_ID?.trim();
	const clientSecret = process.env.SPOTIFY_CLIENT_SECRET?.trim();
	if (!clientId || !clientSecret)
		throw new Error(
			'Spotify 导入需要设置 SPOTIFY_CLIENT_ID 和 SPOTIFY_CLIENT_SECRET 环境变量（本地 .env 或 GitHub Actions Secrets）。',
		);
	return { clientId, clientSecret };
};

export const spotifyCover = (images?: { url: string }[]) => {
	for (const item of images ?? []) {
		try {
			const url = new URL(item.url);
			if (!['http:', 'https:'].includes(url.protocol)) continue;
			if (url.username || url.password) continue;
			url.protocol = 'https:';
			return url.href;
		} catch {
			/* Skip malformed image URLs. */
		}
	}
	return undefined;
};

const albumInfo = (
	raw: z.infer<typeof albumRef> | undefined,
): SpotifyTrack['album'] => {
	if (!raw) return undefined;
	return {
		id: raw.id,
		name: raw.name,
		releaseDate: raw.release_date ?? undefined,
		cover: spotifyCover(raw.images),
	};
};
const toTrack = (
	raw: z.infer<typeof rawTrack>,
	fallback?: SpotifyTrack['album'],
): SpotifyTrack => ({
	id: raw.id,
	name: raw.name,
	durationMs: raw.duration_ms,
	trackNumber: raw.track_number,
	discNumber: raw.disc_number,
	artists: raw.artists.map((artist) => ({
		id: artist.id,
		name: artist.name,
	})),
	album: albumInfo(raw.album) ?? fallback,
});

export class SpotifyClient {
	private token?: { value: string; expiresAt: number };
	constructor(
		private readonly credentials: SpotifyCredentials = credentialsFromEnv(),
		private readonly fetcher: Fetcher = fetch,
		private readonly wait = (ms: number) =>
			new Promise<void>((resolve) => setTimeout(resolve, ms)),
	) {}

	private async accessToken() {
		if (this.token && Date.now() < this.token.expiresAt)
			return this.token.value;
		const auth = Buffer.from(
			`${this.credentials.clientId}:${this.credentials.clientSecret}`,
		).toString('base64');
		const response = await this.fetcher(tokenUrl, {
			method: 'POST',
			headers: {
				Authorization: `Basic ${auth}`,
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({ grant_type: 'client_credentials' }),
			signal: AbortSignal.timeout(20000),
		});
		if (response.status === 401 || response.status === 403) {
			await response.body?.cancel();
			throw new Error('Spotify 凭据无效，请检查 Client ID 和 Client Secret。');
		}
		if (!response.ok) {
			const detail = await response.text().catch(() => '');
			throw new Error(
				`Spotify 授权失败 HTTP ${response.status}${detail ? `：${detail.slice(0, 200)}` : ''}`,
			);
		}
		const data = z
			.object({
				access_token: z.string().min(1),
				expires_in: z.number().int().positive(),
			})
			.parse(await response.json());
		this.token = {
			value: data.access_token,
			expiresAt: Date.now() + Math.max(60, data.expires_in - 60) * 1000,
		};
		return this.token.value;
	}

	private async request(pathOrUrl: string, attempt = 0): Promise<unknown> {
		const url = pathOrUrl.startsWith('https://')
			? pathOrUrl
			: `${apiRoot}${pathOrUrl}`;
		if (url !== apiRoot && !url.startsWith(`${apiRoot}/`))
			throw new Error('Spotify 返回了不受支持的翻页地址。');
		const token = await this.accessToken();
		const response = await this.fetcher(url, {
			headers: { Authorization: `Bearer ${token}` },
			signal: AbortSignal.timeout(20000),
		});
		if (response.status === 401 && attempt < 1) {
			this.token = undefined;
			await response.body?.cancel();
			return this.request(pathOrUrl, attempt + 1);
		}
		if (response.status === 429) {
			const retry = Number(response.headers.get('retry-after'));
			await response.body?.cancel();
			if (attempt < 2) {
				await this.wait(
					Math.min(
						30000,
						(Number.isFinite(retry) && retry > 0 ? retry : 2) * 1000,
					),
				);
				return this.request(pathOrUrl, attempt + 1);
			}
			throw new Error('Spotify 请求过于频繁，请稍后重试。');
		}
		if (!response.ok) {
			const detail = await response.text().catch(() => '');
			throw new Error(
				`Spotify 返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 200)}` : ''}`,
			);
		}
		return response.json();
	}

	async track(id: string): Promise<SpotifyTrack> {
		const raw = rawTrack.parse(await this.request(`/tracks/${id}`));
		if (raw.id !== id) throw new Error('Spotify 返回了不匹配的歌曲 ID。');
		return toTrack(raw);
	}

	async artist(id: string): Promise<SpotifyArtist> {
		const raw = rawArtist.parse(await this.request(`/artists/${id}`));
		if (raw.id !== id) throw new Error('Spotify 返回了不匹配的音乐人 ID。');
		return {
			id: raw.id,
			name: raw.name,
			cover: spotifyCover(raw.images),
		};
	}

	async album(id: string): Promise<SpotifyAlbum> {
		const raw = rawAlbum.parse(await this.request(`/albums/${id}`));
		if (raw.id !== id) throw new Error('Spotify 返回了不匹配的专辑 ID。');
		const info = {
			id: raw.id,
			name: raw.name,
			releaseDate: raw.release_date ?? undefined,
			cover: spotifyCover(raw.images),
		};
		const tracks = await this.paginate(raw.tracks, '专辑', (entry) =>
			toTrack(entry, info),
		);
		return {
			...info,
			artists: (raw.artists ?? []).map((artist) => ({
				id: artist.id,
				name: artist.name,
			})),
			tracks,
		};
	}

	async playlist(id: string): Promise<SpotifyPlaylist> {
		const parsed = rawPlaylist.safeParse(
			await this.request(`/playlists/${id}`),
		);
		if (!parsed.success)
			throw new Error(
				'Spotify 歌单包含暂不支持的条目（例如播客或本地文件），没有保存不完整快照。',
			);
		const raw = parsed.data;
		if (raw.id !== id) throw new Error('Spotify 返回了不匹配的歌单 ID。');
		const collection = raw.items ?? raw.tracks;
		if (!collection)
			throw new Error(
				'Spotify Development Mode 只返回自己拥有或协作歌单的曲目；公开歌单现在只能读取名称和封面，无法导入曲目列表。请改为导入单曲或专辑，或使用用户授权流程。',
			);
		const tracks = await this.paginate(collection, '歌单', (entry, index) => {
			const value = entry?.item ?? entry?.track;
			if (!value || value.is_local || !value.id)
				throw new Error(
					`Spotify 歌单第 ${index + 1} 项没有公开曲目资料（可能是本地文件或已下架），没有保存不完整快照。`,
				);
			return toTrack(value);
		});
		return {
			id: raw.id,
			name: raw.name,
			description: (raw.description ?? '').slice(0, 10000),
			cover: spotifyCover(raw.images),
			tracks,
		};
	}

	private async paginate<T, R>(
		first: { items: T[]; total: number; next?: string | null },
		label: string,
		map: (item: T, index: number) => R,
	) {
		if (first.total > maxTracks)
			throw new Error(
				`单次导入最多支持 ${maxTracks} 首曲目，请拆分大${label}。`,
			);
		const items = [...first.items];
		let next = first.next ?? undefined;
		while (next) {
			const page = z
				.object({
					items: z.array(z.unknown()),
					total: z.number().int().nonnegative(),
					next: z.string().nullish(),
				})
				.parse(await this.request(next));
			items.push(...(page.items as T[]));
			if (items.length > maxTracks)
				throw new Error(
					`单次导入最多支持 ${maxTracks} 首曲目，请拆分大${label}。`,
				);
			next = page.next ?? undefined;
		}
		if (items.length !== first.total)
			throw new Error(
				`${label}曲目列表不完整：声明 ${first.total} 首，取得 ${items.length} 首，没有保存不完整快照。`,
			);
		return items.map(map);
	}
}
