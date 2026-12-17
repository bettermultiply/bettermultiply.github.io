import { tmpdir } from 'node:os';
import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { emptyLibrary, validateLibrary } from '../../src/lib/music/schema';
import { runRequest } from './cli';
import { importNetease } from './import';
import { NeteaseClient, parseNeteaseLink } from './netease';
import { manageLibrary, parseIssueBody } from './requests';
import { readLibrary, writeLibrary } from './store';

const roots: string[] = [];
afterEach(async () => {
	for (const root of roots.splice(0))
		await rm(root, { recursive: true, force: true });
});
const song = (id: number) => ({
	id,
	name: `曲目 ${id}`,
	ar: [{ id: 10, name: '音乐人' }],
	al: { id: 20, name: '专辑' },
	dt: 120000,
	no: id,
});
const link = {
	kind: 'playlist' as const,
	id: '30',
	url: 'https://music.163.com/playlist?id=30',
};
const client = (ids = [1, 2], missing = false) =>
	new NeteaseClient(
		(async (url: string | URL | Request) => {
			const data = String(url).includes('playlist')
				? {
						playlist: {
							id: 30,
							name: '歌单',
							trackCount: ids.length,
							trackIds: ids.map((id) => ({ id })),
							tracks: missing ? [] : ids.map(song),
						},
					}
				: { songs: missing ? [] : ids.map(song) };
			return Response.json({ code: 200, ...data });
		}) as typeof fetch,
		async () => {},
	);
const fixture = async () =>
	(await importNetease(emptyLibrary(), link, client())).library;

// Bun 1.2 types declare rejects matchers as void although the runtime is async.
const rejects = async (promise: Promise<unknown>, message?: string) => {
	let failure: unknown;
	try {
		await promise;
	} catch (error) {
		failure = error;
	}
	expect(failure).toBeInstanceOf(Error);
	if (message) expect((failure as Error).message).toContain(message);
};

test('解析分享文案、hash 和移动端链接', async () => {
	expect(
		await parseNeteaseLink('分享歌曲：https://music.163.com/#/song?id=1'),
	).toMatchObject({ kind: 'track', id: '1' });
	expect(
		await parseNeteaseLink('https://y.music.163.com/m/playlist?id=30'),
	).toMatchObject({ kind: 'playlist', id: '30' });
});

test('拒绝伪造域名、凭据、端口和无效 ID', async () => {
	for (const url of [
		'https://music.163.com.evil.test/song?id=1',
		'https://user@music.163.com/song?id=1',
		'https://music.163.com:999/song?id=1',
		'https://music.163.com/song?id=-1',
	])
		await rejects(parseNeteaseLink(url));
});

test('短链只跟随白名单，不访问外部重定向', async () => {
	let calls = 0;
	const fetcher = (async () => {
		calls++;
		return new Response(null, {
			status: 302,
			headers: { location: 'https://evil.test/' },
		});
	}) as typeof fetch;
	await rejects(parseNeteaseLink('https://163cn.tv/abc', fetcher));
	expect(calls).toBe(1);
	const safe = (async () =>
		new Response(null, {
			status: 302,
			headers: { location: 'https://music.163.com/song?id=1' },
		})) as typeof fetch;
	expect(await parseNeteaseLink('https://163cn.tv/abc', safe)).toMatchObject({
		id: '1',
	});
});

test('拒绝不完整快照、错误 ID 和接口风控', async () => {
	for (const playlist of [
		{ id: 30, name: 'x', trackCount: 2, trackIds: [{ id: 1 }] },
		{ id: 31, name: 'x', trackCount: 0, trackIds: [] },
	]) {
		const api = new NeteaseClient(
			(async () => Response.json({ code: 200, playlist })) as typeof fetch,
			async () => {},
		);
		await rejects(api.playlist('30'));
	}
	let calls = 0;
	const api = new NeteaseClient(
		(async () => {
			calls++;
			return Response.json({ code: -462 });
		}) as typeof fetch,
		async () => {},
	);
	await rejects(api.songs(['1']), '-462');
	expect(calls).toBe(3);
});

test('导入复用曲目，关联音乐人与专辑默认隐藏', async () => {
	const library = await fixture();
	expect(library.tracks).toHaveLength(2);
	expect(library.artists[0].collected).toBe(false);
	expect(library.albums[0].trackIds).toEqual([
		'netease-track-1',
		'netease-track-2',
	]);
	expect(library.albums[0].collected).toBe(false);
	const result = await importNetease(
		library,
		{ kind: 'track', id: '1', url: '' },
		client(),
	);
	expect(result.changed).toBe(false);
	expect(result.library.tracks).toHaveLength(2);
});

test('隐藏后的歌单重复导入也不能覆盖本地编排', async () => {
	const library = await fixture();
	library.playlists[0].entries.reverse();
	library.playlists[0].note = '我的编排';
	library.playlists[0].collected = false;
	const result = await importNetease(library, link, client([3, 4]));
	expect(result.changed).toBe(false);
	expect(result.library).toEqual(library);
});

test('缺失曲目保留位置，后续补全关联专辑且保留备注', async () => {
	const first = await importNetease(emptyLibrary(), link, client([1], true));
	expect(first.warnings).toHaveLength(1);
	first.library.tracks[0].note = '保留';
	const next = await importNetease(
		first.library,
		{ kind: 'track', id: '1', url: '' },
		client([1]),
	);
	expect(next.library.tracks[0].metadataStatus).toBe('complete');
	expect(next.library.tracks[0].note).toBe('保留');
	expect(next.library.albums[0].trackIds).toEqual(['netease-track-1']);
});

test('Issue 表单解析、空值与清空语义', () => {
	const request = parseIssueBody(
		'### 操作\n\nedit · 修改展示资料\n\n### 条目标识\n\ntrack:netease-track-1\n\n### 我的备注\n\n!clear\n\n### 标签\n\na, b，a\n\n### 封面链接\n\n_No response_\n\n### 平台链接 JSON\n\n{"qq":null}\n\n### 音乐人平台账号 JSON\n\n[{"platform":"bilibili","id":"745493","url":"https://space.bilibili.com/745493","name":"咩栗"}]',
	);
	expect(request).toMatchObject({
		operation: 'edit',
		note: '',
		tags: ['a', 'b'],
		links: { qq: null },
		accounts: [
			{
				platform: 'bilibili',
				id: '745493',
				name: '咩栗',
			},
		],
	});
	expect(request.cover).toBeUndefined();
});

test('增删移动幂等，移出歌单不删除资料', async () => {
	const library = await fixture();
	const target = 'playlist:netease-playlist-30';
	const moved = manageLibrary(
		library,
		{
			operation: 'move-track',
			target,
			trackIds: ['netease-track-2'],
			position: 1,
		},
		'a',
	);
	expect(moved.library.playlists[0].entries[0].trackId).toBe('netease-track-2');
	expect(
		manageLibrary(
			moved.library,
			{
				operation: 'move-track',
				target,
				trackIds: ['netease-track-2'],
				position: 1,
			},
			'a',
		).changed,
	).toBe(false);
	const removed = manageLibrary(
		moved.library,
		{ operation: 'remove-tracks', target, trackIds: ['netease-track-1'] },
		'b',
	);
	expect(removed.library.tracks).toHaveLength(2);
	expect(removed.library.playlists[0].entries).toHaveLength(1);
	const added = manageLibrary(
		removed.library,
		{
			operation: 'add-tracks',
			target,
			trackIds: ['netease-track-1', 'netease-track-1'],
		},
		'c',
	);
	expect(added.library.playlists[0].entries).toHaveLength(2);
});

test('新建请求幂等，编辑支持平台链接与关联校验', async () => {
	const created = manageLibrary(
		await fixture(),
		{ operation: 'create-playlist', name: '自己编排' },
		'issue:1',
	);
	expect(
		manageLibrary(
			created.library,
			{ operation: 'create-playlist', name: '自己编排' },
			'issue:1',
		).changed,
	).toBe(false);
	const edited = manageLibrary(
		created.library,
		{
			operation: 'edit',
			target: 'track:netease-track-1',
			links: { spotify: 'https://open.spotify.com/track/1', netease: null },
		},
		'edit',
	);
	expect(edited.library.tracks[0].links.spotify?.origin).toBe('manual');
	expect(edited.library.tracks[0].links.netease).toBeUndefined();
	expect(() =>
		manageLibrary(
			created.library,
			{
				operation: 'edit',
				target: 'track:netease-track-1',
				artistIds: ['missing'],
			},
			'bad',
		),
	).toThrow();
});

test('平台链接与音乐人账号接受 Apple Music、YouTube', async () => {
	const request = parseIssueBody(
		'### 操作\n\nedit · 修改展示资料\n\n### 条目标识\n\ntrack:netease-track-1\n\n### 平台链接 JSON\n\n{"youtube":"https://www.youtube.com/watch?v=dQw4w9WgXcQ","apple":"https://music.apple.com/us/song/6827473836"}',
	);
	expect(request.links).toEqual({
		youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
		apple: 'https://music.apple.com/us/song/6827473836',
	});
	const accounts = parseIssueBody(
		'### 操作\n\nedit · 修改展示资料\n\n### 条目标识\n\nartist:netease-artist-10\n\n### 音乐人平台账号 JSON\n\n[{"platform":"youtube","id":"@chanmina","url":"https://www.youtube.com/@CHANMINA"}]',
	);
	expect(accounts.accounts?.[0]).toMatchObject({
		platform: 'youtube',
		id: '@chanmina',
	});
	const edited = manageLibrary(await fixture(), request, 'extra-links');
	expect(edited.library.tracks[0].links.youtube?.origin).toBe('manual');
	expect(edited.library.tracks[0].links.apple?.origin).toBe('manual');
});

test('控制台可一次建歌单、保存完整曲序并批量关联音乐人', async () => {
	const library = await fixture();
	const created = manageLibrary(
		library,
		{
			operation: 'create-playlist',
			name: '控制台歌单',
			trackIds: ['netease-track-2', 'netease-track-1'],
		},
		'console:1',
	);
	const playlist = created.library.playlists.find(
		(entry) => entry.id === created.entityId,
	);
	expect(playlist?.entries.map((entry) => entry.trackId)).toEqual([
		'netease-track-2',
		'netease-track-1',
	]);
	if (!playlist) throw new Error('歌单没有创建');
	playlist.entries[0].note = '保留这条备注';
	const updated = manageLibrary(
		created.library,
		{
			operation: 'update-playlist',
			target: `playlist:${created.entityId}`,
			name: '控制台歌单（改）',
			description: '新说明',
			trackIds: ['netease-track-1', 'netease-track-2'],
		},
		'console:2',
	);
	const next = updated.library.playlists.find(
		(entry) => entry.id === created.entityId,
	);
	expect(next?.name).toBe('控制台歌单（改）');
	expect(next?.description).toBe('新说明');
	expect(next?.entries.map((entry) => entry.trackId)).toEqual([
		'netease-track-1',
		'netease-track-2',
	]);
	expect(
		next?.entries.find((entry) => entry.trackId === 'netease-track-2')?.note,
	).toBe('保留这条备注');
	const cleared = manageLibrary(
		updated.library,
		{
			operation: 'update-playlist',
			target: `playlist:${created.entityId}`,
			trackIds: [],
		},
		'console:3',
	);
	expect(
		cleared.library.playlists.find((entry) => entry.id === created.entityId)
			?.entries,
	).toEqual([]);

	const artist = manageLibrary(
		cleared.library,
		{ operation: 'create-artist', name: '手动音乐人', aliases: ['别名'] },
		'console:artist',
	);
	const createdArtist = artist.library.artists.find(
		(entry) => entry.id === artist.entityId,
	);
	expect(createdArtist).toMatchObject({
		name: '手动音乐人',
		aliases: ['别名'],
		collected: true,
	});
	const assigned = manageLibrary(
		artist.library,
		{
			operation: 'assign-artists',
			trackIds: ['netease-track-1'],
			artistIds: [artist.entityId],
		},
		'console:assign',
	);
	expect(
		assigned.library.tracks.find((track) => track.id === 'netease-track-1')
			?.artistIds,
	).toContain(artist.entityId);
	expect(
		manageLibrary(
			assigned.library,
			{
				operation: 'assign-artists',
				trackIds: ['netease-track-1'],
				artistIds: [artist.entityId],
			},
			'console:assign',
		).changed,
	).toBe(false);
});

test('音乐人可以添加、保留和清空额外平台链接', async () => {
	const library = await fixture();
	const artist = library.artists[0];
	const added = manageLibrary(
		library,
		{
			operation: 'edit',
			target: `artist:${artist.id}`,
			accounts: [
				{
					platform: 'bilibili',
					id: '745493',
					url: 'https://space.bilibili.com/745493',
					name: '咩栗',
				},
			],
		},
		'artist-account:add',
	);
	const account = added.library.artists.find((entry) => entry.id === artist.id)
		?.accounts?.[0];
	expect(account).toMatchObject({
		platform: 'bilibili',
		id: '745493',
		name: '咩栗',
	});
	expect(account?.importedAt).toBeTruthy();
	const importedAt = account?.importedAt ?? '';

	const preserved = manageLibrary(
		added.library,
		{
			operation: 'edit',
			target: `artist:${artist.id}`,
			description: '只改说明',
			accounts: [
				{
					platform: 'bilibili',
					id: '745493',
					url: 'https://space.bilibili.com/745493',
					name: '咩栗',
					importedAt,
				},
			],
		},
		'artist-account:preserve',
	);
	expect(
		preserved.library.artists.find((entry) => entry.id === artist.id)
			?.accounts?.[0]?.importedAt,
	).toBe(importedAt);
	expect(() =>
		manageLibrary(
			added.library,
			{
				operation: 'edit',
				target: `artist:${artist.id}`,
				accounts: [
					{
						platform: 'bilibili',
						id: '1',
						url: 'https://space.bilibili.com/745493',
					},
				],
			},
			'artist-account:mismatch',
		),
	).toThrow('不一致');
	const cleared = manageLibrary(
		added.library,
		{
			operation: 'edit',
			target: `artist:${artist.id}`,
			accounts: [],
		},
		'artist-account:clear',
	);
	expect(
		cleared.library.artists.find((entry) => entry.id === artist.id)?.accounts,
	).toBeUndefined();
});

test('可以删除音乐人和曲目并清理关联', async () => {
	const library = await fixture();
	const artist = library.artists[0];
	const track = library.tracks.find((entry) =>
		entry.artistIds.includes(artist.id),
	);
	expect(track).toBeTruthy();
	if (!track) return;
	const deletedArtist = manageLibrary(
		library,
		{
			operation: 'delete',
			target: `artist:${artist.id}`,
		},
		'delete-artist',
	);
	expect(
		deletedArtist.library.artists.some((entry) => entry.id === artist.id),
	).toBe(false);
	expect(
		deletedArtist.library.tracks.some((entry) =>
			entry.artistIds.includes(artist.id),
		),
	).toBe(false);

	const deletedTrack = manageLibrary(
		library,
		{
			operation: 'delete',
			target: `track:${track.id}`,
		},
		'delete-track',
	);
	expect(
		deletedTrack.library.tracks.some((entry) => entry.id === track.id),
	).toBe(false);
	expect(
		deletedTrack.library.playlists.some((playlist) =>
			playlist.entries.some((entry) => entry.trackId === track.id),
		),
	).toBe(false);
	expect(
		deletedTrack.library.albums.some((album) =>
			album.trackIds.includes(track.id),
		),
	).toBe(false);
});

test('删除条目后写入会移除对应文件', async () => {
	const root = await mkdtemp(path.join(tmpdir(), 'music-delete-test-'));
	roots.push(root);
	const library = await fixture();
	await writeLibrary(root, library);
	const artist = library.artists[0];
	const deleted = manageLibrary(
		library,
		{
			operation: 'delete',
			target: `artist:${artist.id}`,
		},
		'delete-write',
	);
	await writeLibrary(root, deleted.library);
	expect(await readLibrary(root)).toEqual(deleted.library);
	expect(
		await readdir(path.join(root, 'src/content/music-artists')),
	).not.toContain(`${artist.id}.json`);
});

test('音乐人和歌单可以修改、清空封面', async () => {
	const library = await fixture();
	const artist = library.artists[0];
	const playlist = library.playlists[0];
	const cover = 'https://p1.music.126.net/example-cover.jpg';
	const editedArtist = manageLibrary(
		library,
		{ operation: 'edit', target: `artist:${artist.id}`, cover },
		'cover:artist',
	);
	expect(
		editedArtist.library.artists.find((entry) => entry.id === artist.id)?.cover,
	).toBe(cover);
	const clearedArtist = manageLibrary(
		editedArtist.library,
		{ operation: 'edit', target: `artist:${artist.id}`, cover: '' },
		'cover:artist-clear',
	);
	expect(
		clearedArtist.library.artists.find((entry) => entry.id === artist.id)
			?.cover,
	).toBeUndefined();
	const editedPlaylist = manageLibrary(
		library,
		{ operation: 'update-playlist', target: `playlist:${playlist.id}`, cover },
		'cover:playlist',
	);
	expect(
		editedPlaylist.library.playlists.find((entry) => entry.id === playlist.id)
			?.cover,
	).toBe(cover);
});

test('控制台 JSON 与新增表单字段解析', () => {
	expect(
		parseIssueBody(
			'### 控制请求\n\n{"operation":"update-playlist","target":"playlist:list","trackIds":["track-one"]}',
		),
	).toMatchObject({
		operation: 'update-playlist',
		target: 'playlist:list',
		trackIds: ['track-one'],
	});
	expect(
		parseIssueBody(
			'### 操作\n\nassign-artists · 批量补充曲目音乐人\n\n### 曲目 ID\n\ntrack-one\n\n### 音乐人 ID\n\nartist-one',
		),
	).toMatchObject({
		operation: 'assign-artists',
		trackIds: ['track-one'],
		artistIds: ['artist-one'],
	});
	expect(
		parseIssueBody(
			'### 操作\n\nedit · 修改展示资料\n\n### 条目标识\n\ntrack:track-one\n\n### 封面墙\n\n显示\n\n### 别名\n\n别名一, 别名二',
		),
	).toMatchObject({
		operation: 'edit',
		collected: true,
		aliases: ['别名一', '别名二'],
	});
	expect(
		parseIssueBody(
			'### 操作\n\nupdate-playlist · 保存歌单名称与完整曲序\n\n### 条目标识\n\nplaylist:list-one\n\n### 曲目 ID\n\n!clear',
		),
	).toMatchObject({
		operation: 'update-playlist',
		target: 'playlist:list-one',
		trackIds: [],
	});
});

test('数据校验拒绝悬空引用和重复来源', async () => {
	const library = await fixture();
	library.tracks.push(structuredClone(library.tracks[0]));
	expect(() => validateLibrary(library)).toThrow();
});

test('存储往返、dry-run 和重新导入预览都不覆盖数据', async () => {
	const root = await mkdtemp(path.join(tmpdir(), 'music-test-'));
	roots.push(root);
	const library = await fixture();
	await writeLibrary(root, library);
	expect(await readLibrary(root)).toEqual(library);
	const file = path.join(
		root,
		'src/content/music-playlists/netease-playlist-30.json',
	);
	const before = await readFile(file, 'utf8');
	await runRequest(
		root,
		{
			operation: 'edit',
			target: 'playlist:netease-playlist-30',
			name: '不写入',
		},
		{ dryRun: true },
	);
	const preview = await runRequest(
		root,
		{ operation: 'preview-import', target: 'playlist:netease-playlist-30' },
		{ client: client([2, 3]) },
	);
	expect(preview.dryRun).toBe(true);
	expect(preview.summary).toContain('新增 1 首');
	expect(await readFile(file, 'utf8')).toBe(before);
	await writeFile(
		path.join(root, 'src/content/music-tracks/wrong.json'),
		JSON.stringify(library.tracks[0]),
	);
	await rejects(readLibrary(root), '文件名');
});

test('完整专辑导入保留源曲序，之后重复导入不访问接口', async () => {
	const api = new NeteaseClient(
		(async () =>
			Response.json({
				code: 200,
				album: {
					id: 20,
					name: '完整专辑',
					size: 2,
					artists: [{ id: 10, name: '音乐人' }],
					songs: [song(2), song(1)],
				},
			})) as typeof fetch,
		async () => {},
	);
	const albumLink = {
		kind: 'album' as const,
		id: '20',
		url: 'https://music.163.com/album?id=20',
	};
	const result = await importNetease(await fixture(), albumLink, api);
	expect(result.library.albums[0].trackIds).toEqual([
		'netease-track-2',
		'netease-track-1',
	]);
	expect(result.library.albums[0].complete).toBe(true);
	const fail = new NeteaseClient(
		(async () => {
			throw new Error('不应请求');
		}) as typeof fetch,
		async () => {},
	);
	expect((await importNetease(result.library, albumLink, fail)).changed).toBe(
		false,
	);
});

test('封面必须是有效 HTTPS URL 或音乐目录内的资源', async () => {
	const library = await fixture();
	for (const cover of [
		'https://',
		'javascript:alert(1)',
		'/music/../secret.png',
		'https://user:pass@example.com/cover.jpg',
	]) {
		library.tracks[0].cover = cover;
		expect(() => validateLibrary(library)).toThrow();
	}
});
