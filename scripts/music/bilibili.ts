import { z } from 'astro/zod';
import { type Fetcher, platformJson, resolvePlatformUrl } from './platform-url';

export const bilibiliHosts = new Set([
	'www.bilibili.com',
	'bilibili.com',
	'm.bilibili.com',
	'b23.tv',
]);
export const bilibiliSpaceHosts = new Set(['space.bilibili.com']);
export async function parseBilibiliLink(
	input: string,
	fetcher: Fetcher = fetch,
) {
	const url = await resolvePlatformUrl(
		input,
		bilibiliHosts,
		new Set(['b23.tv']),
		fetcher,
	);
	const match = url.pathname.match(
		/^\/video\/(BV[A-Za-z0-9]{10}|av[1-9]\d*)\/?$/,
	);
	const page = Number(url.searchParams.get('p') ?? '1');
	if (
		!match ||
		!Number.isSafeInteger(page) ||
		page < 1 ||
		!/^\d+$/.test(url.searchParams.get('p') ?? '1')
	)
		throw new Error('请使用有效的 Bilibili 视频链接，p 必须是正整数。');
	return { id: match[1], page };
}

export async function parseBilibiliSpaceLink(
	input: string,
	fetcher: Fetcher = fetch,
) {
	const url = await resolvePlatformUrl(
		input,
		bilibiliSpaceHosts,
		new Set(),
		fetcher,
	);
	const match = url.pathname.match(/^\/(\d{1,20})\/?$/);
	if (!match)
		throw new Error(
			'请使用有效的 Bilibili 空间链接，例如 https://space.bilibili.com/617459493。',
		);
	return { mid: match[1] };
}

const videoSchema = z.object({
	bvid: z.string().regex(/^BV[A-Za-z0-9]{10}$/),
	aid: z.number().int().positive(),
	title: z.string().min(1),
	pic: z.string().url(),
	desc: z.string(),
	owner: z.object({ mid: z.number().int().positive(), name: z.string() }),
	pages: z
		.array(
			z.object({
				cid: z.number().int().positive(),
				page: z.number().int().positive(),
				part: z.string(),
				duration: z.number().int().nonnegative(),
			}),
		)
		.min(1),
});

const uploaderSchema = z.object({
	mid: z.string().regex(/^\d+$/),
	name: z.string().min(1),
	face: z.string().optional(),
	sign: z.string().optional(),
	official_verify: z.object({ desc: z.string().optional() }).optional(),
	Official: z.object({ title: z.string().optional() }).optional(),
});
const uploaderResponseSchema = z.object({
	code: z.number(),
	data: z.object({ card: uploaderSchema }).optional(),
});

export class BilibiliClient {
	constructor(private readonly fetcher: Fetcher = fetch) {}
	async uploader(mid: string) {
		const result = uploaderResponseSchema.parse(
			await platformJson(
				`https://api.bilibili.com/x/web-interface/card?mid=${encodeURIComponent(mid)}`,
				`https://space.bilibili.com/${mid}`,
				this.fetcher,
			),
		);
		if (result.code !== 0 || !result.data)
			throw new Error(
				`Bilibili 返回 ${result.code}，空间资料可能不可见或受到风控限制。`,
			);
		if (result.data.card.mid !== mid)
			throw new Error('Bilibili 返回的 UP 主 ID 不匹配。');
		return result.data.card;
	}
	async video(id: string) {
		const key = id.startsWith('av') ? `aid=${id.slice(2)}` : `bvid=${id}`;
		const result = z
			.object({ code: z.number(), data: z.unknown().optional() })
			.parse(
				await platformJson(
					`https://api.bilibili.com/x/web-interface/view?${key}`,
					'https://www.bilibili.com/',
					this.fetcher,
				),
			);
		if (result.code !== 0)
			throw new Error(
				`Bilibili 返回 ${result.code}，视频可能失效、需要登录或受到风控限制。`,
			);
		const video = videoSchema.parse(result.data);
		if (
			id.startsWith('av')
				? String(video.aid) !== id.slice(2)
				: video.bvid !== id
		)
			throw new Error('Bilibili 返回的视频 ID 不匹配。');
		return video;
	}
}
