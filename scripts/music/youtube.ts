import { z } from 'astro/zod';
import { type Fetcher, resolvePlatformUrl } from './platform-url';

export const youtubeHosts = new Set([
	'www.youtube.com',
	'youtube.com',
	'm.youtube.com',
	'music.youtube.com',
	'youtu.be',
	'www.youtu.be',
]);
const videoId = /^[A-Za-z0-9_-]{11}$/;
const oembedUrl = 'https://www.youtube.com/oembed';
const apiRoot = 'https://www.googleapis.com/youtube/v3/videos';

export interface YouTubeLink {
	id: string;
	url: string;
}
export const youtubeUrl = (id: string) =>
	`https://www.youtube.com/watch?v=${id}`;

export async function parseYouTubeLink(
	input: string,
	fetcher: Fetcher = fetch,
): Promise<YouTubeLink> {
	const url = await resolvePlatformUrl(input, youtubeHosts, new Set(), fetcher);
	let id: string | null | undefined;
	if (url.hostname === 'youtu.be' || url.hostname === 'www.youtu.be')
		id = url.pathname.split('/').filter(Boolean)[0];
	else if (url.pathname === '/watch') id = url.searchParams.get('v');
	else
		id = url.pathname.match(
			/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})(?:\/|$)/,
		)?.[1];
	if (!id || !videoId.test(id))
		throw new Error(
			'请使用 YouTube 视频链接，例如 https://www.youtube.com/watch?v=... 或 https://youtu.be/... 。',
		);
	return { id, url: youtubeUrl(id) };
}

const oembedSchema = z
	.object({
		title: z.string().min(1),
		author_name: z.string().optional(),
		author_url: z.string().optional(),
		thumbnail_url: z.string().optional(),
	})
	.passthrough();
const apiSchema = z.object({
	items: z.array(
		z
			.object({
				snippet: z.object({
					title: z.string().min(1),
					description: z.string().optional(),
					channelId: z.string().optional(),
					channelTitle: z.string().optional(),
					publishedAt: z.string().optional(),
					thumbnails: z
						.object({
							maxres: z.object({ url: z.string() }).optional(),
							standard: z.object({ url: z.string() }).optional(),
							high: z.object({ url: z.string() }).optional(),
							medium: z.object({ url: z.string() }).optional(),
							default: z.object({ url: z.string() }).optional(),
						})
						.optional(),
				}),
				contentDetails: z
					.object({ duration: z.string().optional() })
					.optional(),
			})
			.passthrough(),
	),
});

export interface YouTubeVideo {
	id: string;
	title: string;
	description: string;
	durationMs?: number;
	cover?: string;
	channel?: { id?: string; name: string };
	publishedAt?: string;
	complete: boolean;
}

const httpsImage = (value?: string) => {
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
		return url.href;
	} catch {
		return undefined;
	}
};

export const parseIsoDuration = (value: string) => {
	const match = value.match(
		/^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/,
	);
	if (!match) return undefined;
	const [, days, hours, minutes, seconds] = match;
	return (
		(Number(days ?? 0) * 86400 +
			Number(hours ?? 0) * 3600 +
			Number(minutes ?? 0) * 60 +
			Number(seconds ?? 0)) *
		1000
	);
};

const channelId = (value?: string) =>
	value?.match(/\/(?:channel|c|user)\/([A-Za-z0-9._-]+)/)?.[1];

export class YouTubeClient {
	private readonly apiKey?: string;
	constructor(
		apiKey = process.env.YOUTUBE_API_KEY?.trim(),
		private readonly fetcher: Fetcher = fetch,
		private readonly wait = (ms: number) =>
			new Promise<void>((resolve) => setTimeout(resolve, ms)),
	) {
		this.apiKey = apiKey;
	}

	private async request(url: string) {
		let failure: unknown;
		for (let attempt = 0; attempt < 3; attempt++) {
			try {
				const response = await this.fetcher(url, {
					redirect: 'error',
					signal: AbortSignal.timeout(20000),
				});
				if (response.status >= 500 && attempt < 2) {
					await response.body?.cancel();
					await this.wait(500 * (attempt + 1));
					continue;
				}
				return response;
			} catch (error) {
				failure = error;
				if (attempt < 2) await this.wait(500 * (attempt + 1));
			}
		}
		throw new Error(
			`无法连接 YouTube：${failure instanceof Error ? failure.message : String(failure)}`,
		);
	}

	async video(id: string): Promise<YouTubeVideo> {
		if (!this.apiKey) return this.oembed(id);
		const url = `${apiRoot}?${new URLSearchParams({
			part: 'snippet,contentDetails',
			id,
			key: this.apiKey,
		})}`;
		const response = await this.request(url);
		if (!response.ok) {
			const detail = await response.text().catch(() => '');
			throw new Error(
				`YouTube Data API 返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 200)}` : ''}。请确认 YOUTUBE_API_KEY 有效并已启用 YouTube Data API v3。`,
			);
		}
		const data = apiSchema.parse(await response.json());
		const item = data.items[0];
		if (!item)
			throw new Error('YouTube 没有返回这个视频，可能已删除或不可公开访问。');
		const snippet = item.snippet;
		const thumbnail = [
			snippet.thumbnails?.maxres,
			snippet.thumbnails?.standard,
			snippet.thumbnails?.high,
			snippet.thumbnails?.medium,
			snippet.thumbnails?.default,
		].find(Boolean);
		return {
			id,
			title: snippet.title,
			description: (snippet.description ?? '').slice(0, 10000),
			durationMs: item.contentDetails?.duration
				? parseIsoDuration(item.contentDetails.duration)
				: undefined,
			cover: httpsImage(thumbnail?.url),
			channel:
				snippet.channelTitle !== undefined
					? { id: snippet.channelId, name: snippet.channelTitle }
					: undefined,
			publishedAt: snippet.publishedAt,
			complete: true,
		};
	}

	private async oembed(id: string): Promise<YouTubeVideo> {
		const url = `${oembedUrl}?${new URLSearchParams({
			url: youtubeUrl(id),
			format: 'json',
		})}`;
		const response = await this.request(url);
		if (response.status === 401 || response.status === 404) {
			await response.body?.cancel();
			throw new Error(
				'YouTube 视频不可公开访问（可能是私有、已删除或受地区限制）。',
			);
		}
		if (!response.ok) {
			const detail = await response.text().catch(() => '');
			throw new Error(
				`YouTube 返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 200)}` : ''}`,
			);
		}
		const data = oembedSchema.parse(await response.json());
		return {
			id,
			title: data.title,
			description: '',
			cover: httpsImage(data.thumbnail_url),
			channel: data.author_name
				? { id: channelId(data.author_url), name: data.author_name }
				: undefined,
			complete: false,
		};
	}
}
