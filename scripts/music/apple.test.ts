import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { emptyLibrary } from '../../src/lib/music/schema';
import { AppleClient, parseAppleLink } from './apple';
import { runRequest } from './cli';
import { importApple } from './import-platforms';
import { readLibrary } from './store';

const artistId = 669771;
const albumId = '1559885420';
const trackId = '1559885421';
const cover100 =
	'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/ce/6d/5b/cover.jpg/100x100bb.jpg';
const cover600 = cover100.replace('100x100bb', '1000x1000bb');
const albumView = `https://music.apple.com/us/album/whenever-you-need-somebody/${albumId}`;

const trackResult = (
	id = trackId,
	number = 1,
	name = 'Never Gonna Give You Up',
) => ({
	wrapperType: 'track',
	kind: 'song',
	artistId,
	artistName: 'Rick Astley',
	collectionId: Number(albumId),
	collectionName: 'Whenever You Need Somebody',
	collectionViewUrl: `${albumView}?uo=4`,
	trackId: Number(id),
	trackName: name,
	trackViewUrl: `https://music.apple.com/us/song/${name}/${id}?uo=4`,
	trackTimeMillis: 213573,
	trackNumber: number,
	discNumber: 1,
	trackCount: 2,
	releaseDate: '1987-07-27T07:00:00Z',
	artworkUrl100: cover100,
});
const collectionResult = {
	wrapperType: 'collection',
	artistId,
	artistName: 'Rick Astley',
	collectionId: Number(albumId),
	collectionName: 'Whenever You Need Somebody',
	collectionViewUrl: `${albumView}?uo=4`,
	trackCount: 2,
	releaseDate: '1987-07-27T07:00:00Z',
	artworkUrl100: cover100,
};
const artistResult = {
	wrapperType: 'artist',
	artistId,
	artistName: 'Rick Astley',
	artistLinkUrl: 'https://music.apple.com/us/artist/rick-astley/669771?uo=4',
};

const router = (
	handler: (params: URLSearchParams) => unknown,
	calls = { count: 0 },
) =>
	(async (input: RequestInfo | URL) => {
		const url = new URL(String(input));
		expect(url.origin).toBe('https://itunes.apple.com');
		calls.count++;
		const value = handler(url.searchParams);
		const payload = Array.isArray(value)
			? { resultCount: value.length, results: value }
			: value;
		return Response.json(payload);
	}) as typeof fetch;

test('解析 Apple Music 歌曲、专辑、单曲与音乐人链接', async () => {
	expect(
		await parseAppleLink(
			`https://music.apple.com/us/album/whenever-you-need-somebody/${albumId}?i=${trackId}`,
		),
	).toEqual({
		kind: 'track',
		id: trackId,
		country: 'us',
		url: `https://music.apple.com/us/song/${trackId}`,
	});
	expect(
		await parseAppleLink(`https://music.apple.com/jp/album/${albumId}`),
	).toEqual({
		kind: 'album',
		id: albumId,
		country: 'jp',
		url: `https://music.apple.com/jp/album/${albumId}`,
	});
	expect(
		await parseAppleLink(`https://geo.music.apple.com/us/song/name/${trackId}`),
	).toMatchObject({ kind: 'track', id: trackId });
	expect(
		await parseAppleLink(
			`https://music.apple.com/us/artist/rick-astley/${artistId}`,
		),
	).toMatchObject({ kind: 'artist', id: String(artistId) });

	for (const url of [
		'https://music.apple.com/us/playlist/pl.abc',
		'https://music.apple.com.evil.test/us/album/1559885420',
		'https://music.apple.com/us/album/short',
	]) {
		let failure: unknown;
		try {
			await parseAppleLink(url);
		} catch (error) {
			failure = error;
		}
		expect(failure).toBeInstanceOf(Error);
	}
});

test('导入单曲复用音乐人和不完整专辑，封面改为 1000 尺寸', async () => {
	const calls = { count: 0 };
	const client = new AppleClient(
		router(() => [trackResult()], calls),
		async () => {},
	);
	const result = await importApple(
		emptyLibrary(),
		{
			kind: 'track',
			id: trackId,
			country: 'us',
			url: `https://music.apple.com/us/track/${trackId}`,
		},
		client,
		{ now: '2026-11-30T00:00:00.000Z' },
	);
	expect(result.library.tracks[0]).toMatchObject({
		name: 'Never Gonna Give You Up',
		durationMs: 213573,
		number: 1,
		cover: cover600,
		metadataStatus: 'complete',
		source: { platform: 'apple', id: trackId },
		links: { apple: { origin: 'source' } },
	});
	expect(result.library.artists[0]).toMatchObject({
		name: 'Rick Astley',
		collected: false,
		accounts: [{ platform: 'apple', id: String(artistId) }],
	});
	expect(result.library.albums[0]).toMatchObject({
		name: 'Whenever You Need Somebody',
		collected: false,
		complete: false,
		releaseDate: '1987-07-27',
	});
	expect(result.library.albums[0].trackIds).toHaveLength(1);
	expect(calls.count).toBe(1);

	const repeated = await importApple(
		result.library,
		{
			kind: 'track',
			id: trackId,
			country: 'us',
			url: `https://music.apple.com/us/track/${trackId}`,
		},
		client,
	);
	expect(repeated.changed).toBe(false);
	expect(calls.count).toBe(1);
});

test('导入专辑按碟号和曲序保存完整快照', async () => {
	const second = trackResult('1559885422', 2, '第二首');
	const client = new AppleClient(
		router(() => [collectionResult, second, trackResult()]),
		async () => {},
	);
	const result = await importApple(
		emptyLibrary(),
		{
			kind: 'album',
			id: albumId,
			country: 'us',
			url: `https://music.apple.com/us/album/${albumId}`,
		},
		client,
	);
	const album = result.library.albums[0];
	expect(album).toMatchObject({ complete: true, collected: true });
	expect(
		album.trackIds.map(
			(id) => result.library.tracks.find((entry) => entry.id === id)?.name,
		),
	).toEqual(['Never Gonna Give You Up', '第二首']);
});

test('导入音乐人并复用首张专辑封面', async () => {
	const client = new AppleClient(
		router(() => [artistResult, collectionResult]),
		async () => {},
	);
	const result = await importApple(
		emptyLibrary(),
		{
			kind: 'artist',
			id: String(artistId),
			country: 'us',
			url: `https://music.apple.com/us/artist/${artistId}`,
		},
		client,
	);
	expect(result.library.artists[0]).toMatchObject({
		name: 'Rick Astley',
		collected: true,
		cover: cover600,
		accounts: [{ platform: 'apple', id: String(artistId) }],
	});
});

test('空结果与不完整专辑明确失败，不写入快照', async () => {
	const empty = new AppleClient(
		router(() => []),
		async () => {},
	);
	let failure: unknown;
	try {
		await importApple(
			emptyLibrary(),
			{
				kind: 'track',
				id: trackId,
				country: 'us',
				url: `https://music.apple.com/us/track/${trackId}`,
			},
			empty,
		);
	} catch (error) {
		failure = error;
	}
	expect((failure as Error).message).toContain('未找到');

	const incomplete = new AppleClient(
		router(() => [{ ...collectionResult, trackCount: 3 }, trackResult()]),
		async () => {},
	);
	try {
		await importApple(
			emptyLibrary(),
			{
				kind: 'album',
				id: albumId,
				country: 'us',
				url: `https://music.apple.com/us/album/${albumId}`,
			},
			incomplete,
		);
	} catch (error) {
		failure = error;
	}
	expect((failure as Error).message).toContain('不完整');
});

test('统一入口识别 Apple Music 并保持 dry-run 不写入', async () => {
	const root = await mkdtemp(join(tmpdir(), 'music-apple-test-'));
	try {
		const client = new AppleClient(
			router(() => [trackResult()]),
			async () => {},
		);
		const result = await runRequest(
			root,
			{
				operation: 'import',
				url: `https://music.apple.com/us/album/${albumId}?i=${trackId}`,
			},
			{ appleClient: client, dryRun: true },
		);
		expect(result).toMatchObject({ kind: 'track', dryRun: true });
		expect(result.library.tracks[0].source).toMatchObject({
			platform: 'apple',
			id: trackId,
		});
		expect((await readLibrary(root)).tracks).toHaveLength(0);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
