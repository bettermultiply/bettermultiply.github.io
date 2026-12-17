import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { emptyLibrary } from '../../src/lib/music/schema';
import { runRequest } from './cli';
import { importYouTube } from './import-platforms';
import { readLibrary } from './store';
import { YouTubeClient, parseIsoDuration, parseYouTubeLink } from './youtube';

const videoId = 'dQw4w9WgXcQ';
const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
const thumbnail = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
const oembed = {
	title: 'Rick Astley - Never Gonna Give You Up (Official Video)',
	author_name: 'Rick Astley',
	author_url: 'https://www.youtube.com/@RickAstleyYT',
	thumbnail_url: thumbnail,
};

const oembedClient = (calls = { count: 0 }, response = oembed) =>
	(async (input: RequestInfo | URL) => {
		const url = new URL(String(input));
		expect(url.origin).toBe('https://www.youtube.com');
		expect(url.pathname).toBe('/oembed');
		expect(url.searchParams.get('url')).toMatch(/youtube\.com\/watch\?v=/);
		calls.count++;
		return Response.json(response);
	}) as typeof fetch;

test('解析 watch、短链、shorts 与 music 链接', async () => {
	expect(await parseYouTubeLink(watchUrl)).toEqual({
		id: videoId,
		url: watchUrl,
	});
	expect(await parseYouTubeLink(`https://youtu.be/${videoId}?t=10`)).toEqual({
		id: videoId,
		url: watchUrl,
	});
	expect(
		await parseYouTubeLink(`https://www.youtube.com/shorts/${videoId}`),
	).toMatchObject({ id: videoId });
	expect(
		await parseYouTubeLink(`https://music.youtube.com/watch?v=${videoId}`),
	).toMatchObject({ id: videoId });
	for (const url of [
		'https://www.youtube.com/playlist?list=PL123',
		'https://www.youtube.com/watch?v=short',
		'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ',
	]) {
		let failure: unknown;
		try {
			await parseYouTubeLink(url);
		} catch (error) {
			failure = error;
		}
		expect(failure).toBeInstanceOf(Error);
	}
});

test('无 API Key 时用 oEmbed 保存标题、频道和缩略图，标记资料待补充', async () => {
	const calls = { count: 0 };
	const client = new YouTubeClient(undefined, oembedClient(calls));
	const result = await importYouTube(
		emptyLibrary(),
		{ id: videoId, url: watchUrl },
		client,
		{ now: '2026-11-30T00:00:00.000Z' },
	);
	expect(result.library.tracks[0]).toMatchObject({
		name: oembed.title,
		mediaType: 'video',
		artistIds: [],
		cover: thumbnail,
		metadataStatus: 'incomplete',
		source: { platform: 'youtube', id: videoId },
		links: { youtube: { origin: 'source' } },
	});
	expect(result.library.tracks[0].durationMs).toBeUndefined();
	expect(calls.count).toBe(1);

	const repeated = await importYouTube(
		result.library,
		{ id: videoId, url: watchUrl },
		client,
	);
	expect(repeated.changed).toBe(false);
	expect(calls.count).toBe(1);
});

test('配置 API Key 后读取时长、简介与频道，标记资料完整', async () => {
	const client = new YouTubeClient('key', (async (input: RequestInfo | URL) => {
		const url = new URL(String(input));
		expect(url.origin).toBe('https://www.googleapis.com');
		expect(url.pathname).toBe('/youtube/v3/videos');
		expect(url.searchParams.get('key')).toBe('key');
		return Response.json({
			items: [
				{
					snippet: {
						title: oembed.title,
						description: '简介',
						channelId: 'UCuAXFkgsw1L7xaCfnd5JJOw',
						channelTitle: 'Rick Astley',
						publishedAt: '2009-10-25T06:57:33Z',
						thumbnails: { maxres: { url: thumbnail } },
					},
					contentDetails: { duration: 'PT3M33S' },
				},
			],
		});
	}) as typeof fetch);
	const result = await importYouTube(
		emptyLibrary(),
		{ id: videoId, url: watchUrl },
		client,
	);
	expect(result.library.tracks[0]).toMatchObject({
		durationMs: 213000,
		description: '简介',
		metadataStatus: 'complete',
	});
	expect(parseIsoDuration('PT1H2M3S')).toBe(3723000);
});

test('不可公开访问的视频给出明确错误', async () => {
	const client = new YouTubeClient(
		undefined,
		(async () => new Response('unauthorized', { status: 401 })) as typeof fetch,
	);
	let failure: unknown;
	try {
		await importYouTube(emptyLibrary(), { id: videoId, url: watchUrl }, client);
	} catch (error) {
		failure = error;
	}
	expect((failure as Error).message).toContain('不可公开访问');
});

test('统一入口识别 YouTube 并保持 dry-run 不写入', async () => {
	const root = await mkdtemp(join(tmpdir(), 'music-youtube-test-'));
	try {
		const client = new YouTubeClient(undefined, oembedClient());
		const result = await runRequest(
			root,
			{ operation: 'import', url: watchUrl },
			{ youtubeClient: client, dryRun: true },
		);
		expect(result).toMatchObject({ kind: 'track', dryRun: true });
		expect(result.library.tracks[0].source).toMatchObject({
			platform: 'youtube',
			id: videoId,
		});
		expect((await readLibrary(root)).tracks).toHaveLength(0);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
