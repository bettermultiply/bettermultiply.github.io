import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { emptyLibrary } from '../../src/lib/music/schema';
import { runRequest } from './cli';
import { importSpotify } from './import-platforms';
import { SpotifyClient, parseSpotifyLink, spotifyUrl } from './spotify';
import { readLibrary } from './store';

const api = 'https://api.spotify.com/v1';
const trackId = '4cOdK2wGLETKBW3PvgPWqT';
const albumId = '6eUW0wxWtzkFdaEFsTJto6';
const artistId = '0gxyHStUsqpMadRV0Di1Qt';
const playlistId = '37i9dQZF1DXcBWIGoYBM5M';
const cover = 'https://i.scdn.co/image/cover.jpg';
const credentials = { clientId: 'client-id', clientSecret: 'client-secret' };

const track = (id = trackId, number = 1, name = '曲目') => ({
	id,
	name,
	duration_ms: 213000,
	track_number: number,
	disc_number: 1,
	artists: [{ id: artistId, name: '音乐人' }],
	album: {
		id: albumId,
		name: '专辑',
		release_date: '2020-01-01',
		images: [
			{ url: cover.replace('https:', 'http:'), width: 640, height: 640 },
		],
	},
});

const router = (
	routes: Record<string, unknown>,
	tokenCalls = { count: 0 },
	onToken?: () => Response,
) =>
	(async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url === 'https://accounts.spotify.com/api/token') {
			tokenCalls.count++;
			expect(init?.method).toBe('POST');
			expect(new Headers(init?.headers).get('authorization')).toStartWith(
				'Basic ',
			);
			return (
				onToken?.() ??
				Response.json({ access_token: 'token', expires_in: 3600 })
			);
		}
		expect(new Headers(init?.headers).get('authorization')).toBe(
			'Bearer token',
		);
		const route = url.startsWith(api) ? url.slice(api.length) : url;
		if (!(route in routes)) return new Response('not found', { status: 404 });
		return Response.json(routes[route]);
	}) as typeof fetch;

test('解析完整、intl、embed 与短链，拒绝伪造域名', async () => {
	expect(
		await parseSpotifyLink(`https://open.spotify.com/track/${trackId}`),
	).toEqual({ kind: 'track', id: trackId, url: spotifyUrl('track', trackId) });
	expect(
		await parseSpotifyLink(
			`https://open.spotify.com/intl-zh/album/${albumId}?si=abc`,
		),
	).toMatchObject({ kind: 'album', id: albumId });
	expect(
		await parseSpotifyLink(
			`https://open.spotify.com/embed/playlist/${playlistId}`,
		),
	).toMatchObject({ kind: 'playlist', id: playlistId });
	const short = (async () =>
		new Response(null, {
			status: 302,
			headers: { location: `https://open.spotify.com/artist/${artistId}` },
		})) as typeof fetch;
	expect(
		await parseSpotifyLink('https://spotify.link/abc', short),
	).toMatchObject({
		kind: 'artist',
		id: artistId,
	});
	const evil = (async () =>
		new Response(null, {
			status: 302,
			headers: { location: 'https://open.spotify.com.evil.test/track/x' },
		})) as typeof fetch;
	let failure: unknown;
	try {
		await parseSpotifyLink('https://spotify.link/abc', evil);
	} catch (error) {
		failure = error;
	}
	expect(failure).toBeInstanceOf(Error);
	for (const url of [
		`https://open.spotify.com.evil.test/track/${trackId}`,
		'https://open.spotify.com/track/short',
		'https://user@open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
	]) {
		let error: unknown;
		try {
			await parseSpotifyLink(url);
		} catch (caught) {
			error = caught;
		}
		expect(error).toBeInstanceOf(Error);
	}
});

test('导入歌曲复用平台音乐人和专辑，封面只保存 CDN 地址', async () => {
	const tokenCalls = { count: 0 };
	const client = new SpotifyClient(
		credentials,
		router({ [`/tracks/${trackId}`]: track() }, tokenCalls),
	);
	const result = await importSpotify(
		emptyLibrary(),
		{ kind: 'track', id: trackId, url: spotifyUrl('track', trackId) },
		client,
		{ now: '2026-11-30T00:00:00.000Z' },
	);
	expect(result.library.tracks[0]).toMatchObject({
		name: '曲目',
		durationMs: 213000,
		number: 1,
		cover,
		metadataStatus: 'complete',
		source: { platform: 'spotify', id: trackId },
		links: { spotify: { origin: 'source' } },
	});
	expect(result.library.artists[0]).toMatchObject({
		name: '音乐人',
		collected: false,
		accounts: [{ platform: 'spotify', id: artistId }],
	});
	expect(result.library.albums[0]).toMatchObject({
		name: '专辑',
		collected: false,
		complete: false,
		releaseDate: '2020-01-01',
	});
	expect(tokenCalls.count).toBe(1);

	const repeated = await importSpotify(
		result.library,
		{ kind: 'track', id: trackId, url: spotifyUrl('track', trackId) },
		client,
	);
	expect(repeated.changed).toBe(false);
});

test('导入专辑时跟随翻页并按曲序保存完整快照', async () => {
	const second = { ...track('5cOdK2wGLETKBW3PvgPWqU', 2, '第二首') };
	const client = new SpotifyClient(
		credentials,
		router({
			[`/albums/${albumId}`]: {
				...track().album,
				artists: [{ id: artistId, name: '音乐人' }],
				tracks: {
					items: [track()],
					total: 2,
					next: `${api}/albums/${albumId}/tracks?offset=1&limit=50`,
				},
			},
			[`/albums/${albumId}/tracks?offset=1&limit=50`]: {
				items: [second],
				total: 2,
				next: null,
			},
		}),
	);
	const result = await importSpotify(
		emptyLibrary(),
		{ kind: 'album', id: albumId, url: spotifyUrl('album', albumId) },
		client,
	);
	const album = result.library.albums[0];
	expect(album.complete).toBe(true);
	expect(album.collected).toBe(true);
	expect(album.trackIds).toHaveLength(2);
	expect(
		album.trackIds.map(
			(id) => result.library.tracks.find((entry) => entry.id === id)?.name,
		),
	).toEqual(['曲目', '第二首']);
});

test('歌单翻页、备注保留与不完整快照拒绝', async () => {
	const item = (value: unknown) => ({ track: value });
	const client = new SpotifyClient(
		credentials,
		router({
			[`/playlists/${playlistId}`]: {
				id: playlistId,
				name: '公开歌单',
				description: '说明',
				images: [{ url: cover }],
				tracks: {
					items: [item(track())],
					total: 2,
					next: `${api}/playlists/${playlistId}/tracks?offset=100&limit=100`,
				},
			},
			[`/playlists/${playlistId}/tracks?offset=100&limit=100`]: {
				items: [item(track('5cOdK2wGLETKBW3PvgPWqU', 2, '第二首'))],
				total: 2,
				next: null,
			},
		}),
	);
	const result = await importSpotify(
		emptyLibrary(),
		{
			kind: 'playlist',
			id: playlistId,
			url: spotifyUrl('playlist', playlistId),
		},
		client,
	);
	expect(result.library.playlists[0]).toMatchObject({
		name: '公开歌单',
		description: '说明',
		cover,
	});
	expect(result.library.playlists[0].entries).toHaveLength(2);
	result.library.playlists[0].entries[0].note = '保留';
	const refreshed = await importSpotify(
		result.library,
		{
			kind: 'playlist',
			id: playlistId,
			url: spotifyUrl('playlist', playlistId),
		},
		client,
		{ refresh: true },
	);
	expect(refreshed.library.playlists[0].entries[0].note).toBe('保留');

	const broken = new SpotifyClient(
		credentials,
		router({
			[`/playlists/${playlistId}`]: {
				id: playlistId,
				name: '不完整',
				tracks: { items: [item(track())], total: 2, next: null },
			},
		}),
	);
	let failure: unknown;
	try {
		await importSpotify(
			emptyLibrary(),
			{
				kind: 'playlist',
				id: playlistId,
				url: spotifyUrl('playlist', playlistId),
			},
			broken,
		);
	} catch (error) {
		failure = error;
	}
	expect(failure).toBeInstanceOf(Error);
	expect((failure as Error).message).toContain('不完整');

	const unavailable = new SpotifyClient(
		credentials,
		router({
			[`/playlists/${playlistId}`]: {
				id: playlistId,
				name: '含本地文件',
				tracks: { items: [item(null)], total: 1, next: null },
			},
		}),
	);
	let missing: unknown;
	try {
		await importSpotify(
			emptyLibrary(),
			{
				kind: 'playlist',
				id: playlistId,
				url: spotifyUrl('playlist', playlistId),
			},
			unavailable,
		);
	} catch (error) {
		missing = error;
	}
	expect((missing as Error).message).toContain('第 1 项');
});

test('兼容 2026 年歌单 items 字段，公开歌单无曲目时明确失败', async () => {
	const client = new SpotifyClient(
		credentials,
		router({
			[`/playlists/${playlistId}`]: {
				id: playlistId,
				name: '新版歌单',
				items: {
					items: [{ item: track() }],
					total: 1,
					next: null,
				},
			},
		}),
	);
	const result = await importSpotify(
		emptyLibrary(),
		{
			kind: 'playlist',
			id: playlistId,
			url: spotifyUrl('playlist', playlistId),
		},
		client,
	);
	expect(result.library.playlists[0].entries).toHaveLength(1);

	const metadataOnly = new SpotifyClient(
		credentials,
		router({
			[`/playlists/${playlistId}`]: {
				id: playlistId,
				name: '只有元数据',
				images: [{ url: cover }],
			},
		}),
	);
	let failure: unknown;
	try {
		await importSpotify(
			emptyLibrary(),
			{
				kind: 'playlist',
				id: playlistId,
				url: spotifyUrl('playlist', playlistId),
			},
			metadataOnly,
		);
	} catch (error) {
		failure = error;
	}
	expect((failure as Error).message).toContain('Development Mode');
});

test('凭据错误与限流给出明确错误，限流后重试', async () => {
	const denied = new SpotifyClient(
		credentials,
		router({}, { count: 0 }, () => new Response('denied', { status: 401 })),
	);
	let failure: unknown;
	try {
		await denied.track(trackId);
	} catch (error) {
		failure = error;
	}
	expect((failure as Error).message).toContain('凭据无效');

	let calls = 0;
	const waits: number[] = [];
	const limited = new SpotifyClient(
		credentials,
		(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url === 'https://accounts.spotify.com/api/token')
				return Response.json({ access_token: 'token', expires_in: 3600 });
			calls++;
			if (calls === 1)
				return new Response('limited', {
					status: 429,
					headers: { 'retry-after': '1' },
				});
			return Response.json(track());
		}) as typeof fetch,
		async (ms) => {
			waits.push(ms);
		},
	);
	expect((await limited.track(trackId)).name).toBe('曲目');
	expect(waits).toEqual([1000]);
});

test('统一入口识别 Spotify 并保持 dry-run 不写入', async () => {
	const root = await mkdtemp(join(tmpdir(), 'music-spotify-test-'));
	try {
		const client = new SpotifyClient(
			credentials,
			router({ [`/tracks/${trackId}`]: track() }),
		);
		const result = await runRequest(
			root,
			{ operation: 'import', url: `https://open.spotify.com/track/${trackId}` },
			{ spotifyClient: client, dryRun: true },
		);
		expect(result).toMatchObject({ kind: 'track', dryRun: true });
		expect(result.library.tracks[0].source).toMatchObject({
			platform: 'spotify',
			id: trackId,
		});
		expect((await readLibrary(root)).tracks).toHaveLength(0);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
