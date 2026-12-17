import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { emptyLibrary, validateLibrary } from '../../src/lib/music/schema';
import {
	BilibiliClient,
	parseBilibiliLink,
	parseBilibiliSpaceLink,
} from './bilibili';
import { runRequest } from './cli';
import {
	importBilibili,
	importBilibiliArtist,
	importQQ,
} from './import-platforms';
import { QQClient, parseQQLink } from './qq';
import { manageLibrary, parseIssueBody } from './requests';
import { readLibrary, writeLibrary } from './store';

const mock = (data: unknown) =>
	(async () => Response.json(data)) as typeof fetch;
const rejected = async (work: Promise<unknown>) => {
	let error: unknown;
	try {
		await work;
	} catch (failure) {
		error = failure;
	}
	expect(error).toBeInstanceOf(Error);
};
const bvid = 'BV1xx411c7mD';
const video = {
	bvid,
	aid: 2,
	title: '音乐现场',
	pic: 'http://i0.hdslb.com/cover.jpg',
	desc: '视频简介',
	owner: { mid: 123, name: '投稿者' },
	pages: [
		{ page: 1, cid: 10, part: '第一首', duration: 100 },
		{ page: 2, cid: 20, part: '第二首', duration: 200 },
	],
};
const bili = () => new BilibiliClient(mock({ code: 0, data: video }));
const song = {
	mid: '0039MnYb0qxYhV',
	name: '晴天',
	interval: 269,
	singer: [{ mid: '0025NhlN2yWrP4', name: '周杰伦' }],
	album: { mid: '000MkMni19ClKG', name: '叶惠美' },
	index_album: 3,
};
const qq = () =>
	new QQClient(mock({ code: 0, req: { code: 0, data: { track_info: song } } }));

test('QQ 新旧桌面和手机链接保留大小写 MID', async () => {
	for (const url of [
		'https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV',
		'https://y.qq.com/n/yqq/song/0039MnYb0qxYhV.html',
		'https://i.y.qq.com/v8/playsong.html?songmid=0039MnYb0qxYhV',
	])
		expect(await parseQQLink(url)).toMatchObject({
			kind: 'track',
			id: song.mid,
		});
	expect(
		await parseQQLink('https://y.qq.com/n/ryqq/playsquare?id=123'),
	).toMatchObject({ kind: 'playlist', id: '123' });
	await rejected(
		parseQQLink('https://y.qq.com.evil.test/n/ryqq/songDetail/0039MnYb0qxYhV'),
	);
});

test('Bilibili 默认第一 P，指定 P 和 av 链接正确解析', async () => {
	expect(
		await parseBilibiliLink(`https://www.bilibili.com/video/${bvid}`),
	).toEqual({ id: bvid, page: 1 });
	expect(
		await parseBilibiliLink(`https://www.bilibili.com/video/${bvid}/?p=2`),
	).toEqual({ id: bvid, page: 2 });
	expect(
		await parseBilibiliLink('https://m.bilibili.com/video/av2?p=2'),
	).toEqual({ id: 'av2', page: 2 });
	for (const p of ['0', '-1', '1.5', 'NaN'])
		await rejected(
			parseBilibiliLink(`https://www.bilibili.com/video/${bvid}?p=${p}`),
		);
});

test('两平台短链拒绝越界重定向与凭据，允许白名单完整链接', async () => {
	const redirect = mock(null);
	const evil = (async () =>
		new Response(null, {
			status: 302,
			headers: { location: 'https://evil.test' },
		})) as typeof fetch;
	await rejected(parseBilibiliLink('https://b23.tv/example', evil));
	await rejected(parseQQLink('https://c6.y.qq.com/example', evil));
	await rejected(
		parseBilibiliLink(`https://user@www.bilibili.com/video/${bvid}`, redirect),
	);
	const safe = (async () =>
		new Response(null, {
			status: 302,
			headers: { location: `https://www.bilibili.com/video/${bvid}?p=2` },
		})) as typeof fetch;
	expect((await parseBilibiliLink('https://b23.tv/example', safe)).page).toBe(
		2,
	);
});

test('Bilibili 空间可导入 UP 主资料，并关联该 UP 主的后续视频', async () => {
	const card = {
		code: 0,
		data: {
			card: {
				mid: '617459493',
				name: '呜米',
				face: 'http://i0.hdslb.com/bfs/face/avatar.jpg',
				sign: '一起留下这个夏天属于我们的回忆吧',
				official_verify: { desc: 'bilibili 知名UP主' },
			},
		},
	};
	const link = await parseBilibiliSpaceLink(
		'https://space.bilibili.com/617459493?spm_id_from=333.1007.0.0',
	);
	const imported = await importBilibiliArtist(
		emptyLibrary(),
		link,
		new BilibiliClient(mock(card)),
		{ now: '2026-10-23T00:00:00.000Z' },
	);
	const artist = imported.library.artists[0];
	expect(imported.kind).toBe('artist');
	expect(artist).toMatchObject({
		name: '呜米',
		collected: true,
		source: {
			platform: 'bilibili',
			id: '617459493',
			url: 'https://space.bilibili.com/617459493',
		},
	});
	expect(artist.cover).toBe('https://i0.hdslb.com/bfs/face/avatar.jpg');
	expect(artist.description).toContain('一起留下这个夏天');
	expect(artist.aliases).toEqual([]);

	const uploaderVideo = { ...video, owner: { mid: 617459493, name: '呜米' } };
	const videoResult = await importBilibili(
		imported.library,
		{ id: bvid, page: 1 },
		new BilibiliClient(mock({ code: 0, data: uploaderVideo })),
		{ now: '2026-10-23T00:01:00.000Z' },
	);
	const track = videoResult.library.tracks.find(
		(entry) => entry.id === videoResult.entityId,
	);
	expect(track?.artistIds).toContain(imported.entityId);
});

test('视频按 BV+CID 去重，不将投稿者当成音乐人', async () => {
	const first = await importBilibili(
		emptyLibrary(),
		{ id: bvid, page: 2 },
		bili(),
	);
	expect(first.library.artists).toHaveLength(0);
	expect(first.library.tracks[0]).toMatchObject({
		name: '第二首',
		mediaType: 'video',
		durationMs: 200000,
		source: { id: `${bvid}:20` },
		video: { uploader: { name: '投稿者' }, page: 2 },
	});
	expect(first.library.tracks[0].links.bilibili?.url).toContain('p=2');
	expect(
		(await importBilibili(first.library, { id: 'av2', page: 2 }, bili()))
			.changed,
	).toBe(false);
	const second = await importBilibili(
		first.library,
		{ id: bvid, page: 1 },
		bili(),
	);
	expect(second.library.tracks).toHaveLength(2);
	await rejected(importBilibili(first.library, { id: bvid, page: 3 }, bili()));
});

test('QQ 和 Bilibili 可混排、关联，重复导入保留本地修改', async () => {
	const first = await importQQ(
		emptyLibrary(),
		await parseQQLink('https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV'),
		qq(),
	);
	expect(first.library.artists[0].collected).toBe(false);
	expect(first.library.albums[0].collected).toBe(false);
	const created = manageLibrary(
		first.library,
		{ operation: 'create-playlist', name: '混排' },
		'test',
	);
	const result = await importBilibili(
		created.library,
		{ id: bvid, page: 1 },
		bili(),
		{ relatedTrackId: first.entityId, targetPlaylist: created.entityId },
	);
	expect(result.library.tracks[1].relatedTrackId).toBe(first.entityId);
	expect(result.library.playlists[0].entries[0].trackId).toBe(result.entityId);
	result.library.tracks[1].name = '我的现场版本';
	result.library.tracks[1].collected = false;
	const repeated = await importBilibili(
		result.library,
		{ id: bvid, page: 1 },
		bili(),
	);
	expect(repeated.changed).toBe(false);
	const cleared = manageLibrary(
		repeated.library,
		{
			operation: 'edit',
			target: `track:${result.entityId}`,
			relatedTrackId: null,
		},
		'clear',
	);
	expect(cleared.library.tracks[1].relatedTrackId).toBeUndefined();
	await rejected(
		importBilibili(first.library, { id: bvid, page: 1 }, bili(), {
			relatedTrackId: 'missing',
		}),
	);
});

test('QQ 歌单完整性检查和独立快照保护', async () => {
	const legacy = {
		songmid: song.mid,
		songname: song.name,
		albummid: song.album.mid,
		albumname: song.album.name,
		singer: song.singer,
		interval: song.interval,
	};
	const data = {
		code: 0,
		cdlist: [
			{
				disstid: '123',
				dissname: '示例歌单',
				logo: 'https://y.gtimg.cn/cover.jpg',
				desc: '',
				total_song_num: 1,
				songlist: [legacy],
			},
		],
	};
	const client = new QQClient(mock(data));
	const link = await parseQQLink('https://y.qq.com/n/ryqq/playlist/123');
	const result = await importQQ(emptyLibrary(), link, client);
	expect(result.library.playlists[0].entries).toHaveLength(1);
	result.library.playlists[0].entries = [];
	result.library.playlists[0].collected = false;
	expect((await importQQ(result.library, link, client)).changed).toBe(false);
	expect(
		(await importQQ(result.library, link, client, { refresh: true })).library
			.playlists[0].entries,
	).toHaveLength(1);
	data.cdlist[0].total_song_num = 2;
	await rejected(new QQClient(mock(data)).playlist('123'));
});

test('平台错误、视频 ID 不匹配和关联自身均拒绝', async () => {
	await rejected(new BilibiliClient(mock({ code: -404 })).video(bvid));
	await rejected(
		new BilibiliClient(mock({ code: 0, data: video })).video('BV1234567890'),
	);
	await rejected(
		new QQClient(mock({ code: 0, req: { code: -1, data: {} } })).song(song.mid),
	);
	const result = await importBilibili(
		emptyLibrary(),
		{ id: bvid, page: 1 },
		bili(),
	);
	result.library.tracks[0].relatedTrackId = result.entityId;
	expect(() => validateLibrary(result.library)).toThrow();
});

test('新导入表单与旧网易云表单兼容', () => {
	expect(
		parseIssueBody(
			`### 平台链接\n\nhttps://www.bilibili.com/video/${bvid}\n\n### 关联曲目 ID\n\nexisting-track`,
		),
	).toMatchObject({ operation: 'import', relatedTrackId: 'existing-track' });
	expect(
		parseIssueBody('### 网易云链接\n\nhttps://music.163.com/song?id=1'),
	).toMatchObject({ operation: 'import' });
});

test('统一入口 QQ/Bilibili dry-run 不写入，QQ 预览不覆盖快照', async () => {
	const root = await mkdtemp(join(tmpdir(), 'music-platform-test-'));
	try {
		await runRequest(
			root,
			{
				operation: 'import',
				url: `https://y.qq.com/n/ryqq/songDetail/${song.mid}`,
			},
			{ qqClient: qq(), dryRun: true },
		);
		await runRequest(
			root,
			{
				operation: 'import',
				url: `https://www.bilibili.com/video/${bvid}?p=2`,
			},
			{ bilibiliClient: bili(), dryRun: true },
		);
		expect((await readLibrary(root)).tracks).toHaveLength(0);
		const data = {
			code: 0,
			cdlist: [
				{
					disstid: '123',
					dissname: '歌单',
					logo: 'https://y.gtimg.cn/cover.jpg',
					desc: '',
					total_song_num: 1,
					songlist: [song],
				},
			],
		};
		const client = new QQClient(mock(data));
		const saved = await importQQ(
			emptyLibrary(),
			await parseQQLink('https://y.qq.com/n/ryqq/playlist/123'),
			client,
		);
		saved.library.playlists[0].entries = [];
		await writeLibrary(root, saved.library);
		const result = await runRequest(
			root,
			{ operation: 'preview-import', target: `playlist:${saved.entityId}` },
			{ qqClient: client },
		);
		expect(result.dryRun).toBe(true);
		expect(result.summary).toContain('新增 1 首');
		expect((await readLibrary(root)).playlists[0].entries).toHaveLength(0);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test('批量链接自动建歌单、保留输入顺序，重复请求不复制条目', async () => {
	const root = await mkdtemp(join(tmpdir(), 'music-batch-test-'));
	try {
		const request = {
			operation: 'import-batch' as const,
			name: '自动歌单',
			tags: ['批量'],
			url: `https://www.bilibili.com/video/${bvid}?p=2\nhttps://www.bilibili.com/video/${bvid}?p=1`,
		};
		const options = { bilibiliClient: bili(), requestId: 'batch:1' };
		const result = await runRequest(root, request, options);
		expect(
			result.library.playlists[0].entries.map(
				(entry) =>
					result.library.tracks.find((track) => track.id === entry.trackId)
						?.video?.page,
			),
		).toEqual([2, 1]);
		expect(result.library.tracks).toHaveLength(2);
		expect(
			result.library.tracks.every((track) => track.tags.includes('批量')),
		).toBe(true);
		expect(result.library.playlists[0].tags).toContain('批量');
		expect((await runRequest(root, request, options)).changed).toBe(false);
		expect(
			parseIssueBody(`### 平台链接\n\n${request.url}\n\n### 名称\n\n自动歌单`)
				.operation,
		).toBe('import-batch');
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test('批量中途失败不保存前面的成功条目或新建歌单', async () => {
	const root = await mkdtemp(join(tmpdir(), 'music-batch-fail-'));
	try {
		await rejected(
			runRequest(
				root,
				{
					operation: 'import-batch',
					name: '失败不能落盘',
					url: `https://www.bilibili.com/video/${bvid}?p=1\nhttps://www.bilibili.com/video/${bvid}?p=99`,
				},
				{ bilibiliClient: bili(), requestId: 'fail' },
			),
		);
		expect(await readLibrary(root)).toEqual(emptyLibrary());
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
