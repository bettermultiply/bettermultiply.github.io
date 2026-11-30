import { z } from 'astro/zod';
import { type Fetcher, platformJson, resolvePlatformUrl } from './platform-url';

export const qqHosts = new Set([
	'y.qq.com',
	'www.y.qq.com',
	'i.y.qq.com',
	'c.y.qq.com',
	'c6.y.qq.com',
]);
export type QQKind = 'track' | 'playlist' | 'album' | 'artist';
export interface QQLink {
	kind: QQKind;
	id: string;
	url: string;
}
export const qqUrl = (kind: QQKind, id: string) =>
	`https://y.qq.com/n/ryqq/${{ track: 'songDetail', playlist: 'playlist', album: 'albumDetail', artist: 'singer' }[kind]}/${id}`;
export async function parseQQLink(
	input: string,
	fetcher: Fetcher = fetch,
): Promise<QQLink> {
	const url = await resolvePlatformUrl(
		input,
		qqHosts,
		new Set(['c.y.qq.com', 'c6.y.qq.com']),
		fetcher,
	);
	const route =
		url.pathname.match(
			/^\/n\/ryqq\/(songDetail|playlist|albumDetail|singer)\/([A-Za-z0-9]+)\/?$/,
		) ??
		url.pathname.match(
			/^\/n\/yqq\/(song|playlist|album|singer)\/([A-Za-z0-9]+)\.html$/,
		);
	let kind: QQKind | undefined;
	let id: string | null | undefined;
	if (route) {
		const kinds: Record<string, QQKind> = {
			songDetail: 'track',
			song: 'track',
			playlist: 'playlist',
			albumDetail: 'album',
			album: 'album',
			singer: 'artist',
		};
		kind = kinds[route[1]];
		id = route[2];
	} else if (url.pathname === '/n/ryqq/playsquare') {
		kind = 'playlist';
		id = url.searchParams.get('id');
	} else if (
		url.pathname.endsWith('/song.html') ||
		url.pathname.endsWith('/playsong.html')
	) {
		kind = 'track';
		id = url.searchParams.get('songmid');
	} else if (url.pathname.endsWith('/taoge.html')) {
		kind = 'playlist';
		id = url.searchParams.get('id');
	}
	if (
		!kind ||
		!id ||
		!(kind === 'playlist' ? /^[1-9]\d{0,15}$/ : /^[A-Za-z0-9]{14}$/).test(id)
	)
		throw new Error(
			'请使用 QQ 音乐歌曲、歌单、专辑或歌手的完整链接（歌曲/专辑/歌手需 MID）。',
		);
	return { kind, id, url: qqUrl(kind, id) };
}

const singerSchema = z.object({
	mid: z.string().regex(/^[A-Za-z0-9]{14}$/),
	name: z.string().min(1),
});
const modernSong = z.object({
	mid: z.string().regex(/^[A-Za-z0-9]{14}$/),
	name: z.string().min(1),
	singer: z.array(singerSchema),
	album: z.object({ mid: z.string(), name: z.string() }),
	interval: z.number().int().nonnegative(),
	index_album: z.number().optional(),
});
const legacySong = z.object({
	songmid: z.string().regex(/^[A-Za-z0-9]{14}$/),
	songname: z.string().min(1),
	singer: z.array(singerSchema),
	albummid: z.string(),
	albumname: z.string(),
	interval: z.number().int().nonnegative(),
	belongCD: z.number().optional(),
});
export type QQSong = z.infer<typeof modernSong>;
const normalizeSong = (raw: unknown): QQSong => {
	const modern = modernSong.safeParse(raw);
	if (modern.success) return modern.data;
	const song = legacySong.parse(raw);
	return {
		mid: song.songmid,
		name: song.songname,
		singer: song.singer,
		album: { mid: song.albummid, name: song.albumname },
		interval: song.interval,
		index_album: song.belongCD,
	};
};
export const qqCover = (kind: 'album' | 'artist', mid: string) =>
	`https://y.gtimg.cn/music/photo_new/T00${kind === 'album' ? '2' : '1'}R500x500M000${mid}.jpg`;

export class QQClient {
	constructor(private readonly fetcher: Fetcher = fetch) {}
	private async rpc(module: string, method: string, param: unknown) {
		const payload = { req: { module, method, param } };
		const result = z
			.object({
				code: z.number(),
				req: z.object({ code: z.number(), data: z.unknown() }).optional(),
			})
			.parse(
				await platformJson(
					`https://u.y.qq.com/cgi-bin/musicu.fcg?data=${encodeURIComponent(JSON.stringify(payload))}`,
					'https://y.qq.com/',
					this.fetcher,
				),
			);
		if (result.code !== 0 || result.req?.code !== 0)
			throw new Error(
				`QQ 音乐返回错误 ${result.req?.code ?? result.code}，可能需要登录或受到风控限制。`,
			);
		return result.req.data;
	}
	async song(mid: string) {
		const data = z.object({ track_info: z.unknown() }).parse(
			await this.rpc('music.pf_song_detail_svr', 'get_song_detail_yqq', {
				song_mid: mid,
			}),
		);
		const song = normalizeSong(data.track_info);
		if (song.mid !== mid) throw new Error('QQ 音乐返回的歌曲 MID 不匹配。');
		return song;
	}
	async artist(mid: string) {
		const data = z
			.object({
				singer_list: z
					.array(
						z.object({
							basic_info: z.object({
								singer_mid: z.string(),
								name: z.string().min(1),
							}),
							ex_info: z.object({ desc: z.string().optional() }).optional(),
						}),
					)
					.min(1),
			})
			.parse(
				await this.rpc(
					'music.musichallSinger.SingerInfoInter',
					'GetSingerDetail',
					{
						singer_mids: [mid],
						ex_singer: 1,
						wiki_singer: 0,
						group_singer: 0,
						similar_singer: 0,
					},
				),
			);
		const artist = data.singer_list.find(
			(entry) => entry.basic_info.singer_mid === mid,
		);
		if (!artist) throw new Error('QQ 音乐返回的歌手 MID 不匹配。');
		return {
			mid,
			name: artist.basic_info.name,
			description: artist.ex_info?.desc ?? '',
		};
	}
	async playlist(id: string) {
		const data = z
			.object({
				code: z.number(),
				cdlist: z
					.array(
						z.object({
							disstid: z.union([z.string(), z.number()]),
							dissname: z.string().min(1),
							logo: z.string(),
							desc: z.string(),
							total_song_num: z.number().int().nonnegative(),
							songlist: z.array(z.unknown()),
						}),
					)
					.optional(),
			})
			.parse(
				await platformJson(
					`https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?disstid=${id}&format=json&utf8=1&type=1&onlysong=0&song_begin=0&song_num=5000`,
					'https://y.qq.com/',
					this.fetcher,
				),
			);
		const playlist = data.cdlist?.find((entry) => String(entry.disstid) === id);
		if (data.code !== 0 || !playlist)
			throw new Error('QQ 音乐歌单无法公开读取。');
		const songs = playlist.songlist.map(normalizeSong);
		this.checkComplete(songs, playlist.total_song_num);
		return {
			id,
			name: playlist.dissname,
			cover: playlist.logo,
			description: playlist.desc,
			songs,
		};
	}
	async album(mid: string) {
		const result = z
			.object({ code: z.number(), data: z.unknown().optional() })
			.parse(
				await platformJson(
					`https://c.y.qq.com/v8/fcg-bin/fcg_v8_album_info_cp.fcg?albummid=${mid}&format=json`,
					'https://y.qq.com/',
					this.fetcher,
				),
			);
		if (result.code !== 0)
			throw new Error(`QQ 音乐专辑返回错误 ${result.code}。`);
		const album = z
			.object({
				mid: z.string(),
				name: z.string().min(1),
				desc: z.string(),
				aDate: z.string(),
				singermid: z.string(),
				singername: z.string(),
				total: z.number().int().nonnegative(),
				list: z.array(z.unknown()),
			})
			.parse(result.data);
		if (album.mid !== mid) throw new Error('QQ 音乐返回的专辑 MID 不匹配。');
		const songs = album.list.map(normalizeSong);
		this.checkComplete(songs, album.total);
		return { ...album, songs };
	}
	private checkComplete(songs: QQSong[], count: number) {
		if (
			count > 5000 ||
			count !== songs.length ||
			new Set(songs.map((song) => song.mid)).size !== count
		)
			throw new Error(
				`QQ 音乐返回的曲目列表不完整或重复（声明 ${count} 首，返回 ${songs.length} 首），未保存快照。`,
			);
	}
}
