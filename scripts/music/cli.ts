import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { MusicLibrary } from '../../src/lib/music/schema';
import { AppleClient, appleHosts, parseAppleLink } from './apple';
import {
	BilibiliClient,
	bilibiliHosts,
	bilibiliSpaceHosts,
	parseBilibiliLink,
	parseBilibiliSpaceLink,
} from './bilibili';
import { importNetease } from './import';
import {
	importApple,
	importBilibili,
	importBilibiliArtist,
	importQQ,
	importSpotify,
	importYouTube,
} from './import-platforms';
import { NeteaseClient, parseNeteaseLink } from './netease';
import { QQClient, parseQQLink, qqHosts } from './qq';
import {
	type MusicRequest,
	findEntity,
	manageLibrary,
	requestSchema,
} from './requests';
import { SpotifyClient, parseSpotifyLink, spotifyHosts } from './spotify';
import { readLibrary, writeLibrary } from './store';
import { YouTubeClient, parseYouTubeLink, youtubeHosts } from './youtube';

export async function runRequest(
	root: string,
	input: MusicRequest,
	options: {
		requestId?: string;
		dryRun?: boolean;
		client?: NeteaseClient;
		qqClient?: QQClient;
		bilibiliClient?: BilibiliClient;
		spotifyClient?: SpotifyClient;
		appleClient?: AppleClient;
		youtubeClient?: YouTubeClient;
		library?: MusicLibrary;
	} = {},
) {
	const request = requestSchema.parse(input);
	const library = options.library ?? (await readLibrary(root));
	if (request.operation === 'import-batch') {
		const urls = request.url?.match(/https?:\/\/[^\s<>"'，。]+/g) ?? [];
		if (!urls.length || urls.length > 50)
			throw new Error('批量导入需要 1–50 个链接。');
		let next = structuredClone(library);
		let playlistId = request.targetPlaylist;
		if (!playlistId && request.name) {
			const created = manageLibrary(
				next,
				{
					operation: 'create-playlist',
					name: request.name,
					note: request.note,
					tags: request.tags,
				},
				options.requestId ?? randomUUID(),
			);
			next = created.library;
			playlistId = created.entityId;
		}
		const imported: string[] = [];
		const warnings: string[] = [];
		for (const url of urls) {
			const result = await runRequest(
				root,
				{
					operation: 'import',
					url,
					targetPlaylist: playlistId,
					relatedTrackId: request.relatedTrackId,
					tags: request.tags,
				},
				{ ...options, library: next, dryRun: true },
			);
			if (result.kind !== 'track')
				throw new Error('批量导入只支持歌曲或视频链接。');
			next = result.library;
			imported.push(result.entityId);
			warnings.push(...result.warnings);
		}
		if (
			playlistId &&
			!library.playlists.some((entry) => entry.id === playlistId)
		) {
			const playlist = next.playlists.find((entry) => entry.id === playlistId);
			if (playlist)
				playlist.cover = next.tracks.find(
					(entry) => entry.id === imported[0],
				)?.cover;
		}
		const changed = JSON.stringify(library) !== JSON.stringify(next);
		if (changed && !options.dryRun) await writeLibrary(root, next);
		return {
			library: next,
			kind: playlistId ? ('playlist' as const) : ('track' as const),
			entityId: playlistId ?? imported[0],
			changed,
			warnings,
			dryRun: Boolean(options.dryRun),
			summary: `${options.dryRun ? '试运行（未保存）' : '已保存'}：按链接顺序处理 ${urls.length} 个歌曲或视频，复用相同来源条目。`,
		};
	}
	let result: Awaited<ReturnType<typeof importNetease>>;
	if (
		request.operation === 'import' ||
		request.operation === 'preview-import'
	) {
		const preview = request.operation === 'preview-import';
		const entity = preview
			? findEntity(library, request.target).entity
			: undefined;
		if (preview && entity && !('entries' in entity) && !('trackIds' in entity))
			throw new Error('来源变化预览仅支持歌单和专辑。');
		const url = entity?.source?.url ?? request.url;
		if (!url)
			throw new Error('请填写平台链接；重新导入预览要求条目具有平台来源。');
		const hosts = (url.match(/https?:\/\/[^\s<>"'，。]+/g) ?? []).flatMap(
			(text) => {
				try {
					return [new URL(text).hostname];
				} catch {
					return [];
				}
			},
		);
		const importOptions = {
			targetPlaylist: request.targetPlaylist,
			note: request.note,
			tags: request.tags,
			refresh: preview,
		};
		if (
			request.relatedTrackId &&
			!hosts.some((host) => bilibiliHosts.has(host) || youtubeHosts.has(host))
		)
			throw new Error('关联曲目 ID 仅适用于 Bilibili 或 YouTube 视频。');
		if (hosts.some((host) => bilibiliSpaceHosts.has(host))) {
			result = await importBilibiliArtist(
				library,
				await parseBilibiliSpaceLink(url),
				options.bilibiliClient ?? new BilibiliClient(),
				importOptions,
			);
		} else if (hosts.some((host) => bilibiliHosts.has(host))) {
			result = await importBilibili(
				library,
				await parseBilibiliLink(url),
				options.bilibiliClient ?? new BilibiliClient(),
				{
					...importOptions,
					relatedTrackId: request.relatedTrackId ?? undefined,
				},
			);
		} else if (hosts.some((host) => qqHosts.has(host))) {
			result = await importQQ(
				library,
				await parseQQLink(url),
				options.qqClient ?? new QQClient(),
				importOptions,
			);
		} else if (hosts.some((host) => spotifyHosts.has(host))) {
			result = await importSpotify(
				library,
				await parseSpotifyLink(url),
				options.spotifyClient ?? new SpotifyClient(),
				importOptions,
			);
		} else if (hosts.some((host) => appleHosts.has(host))) {
			result = await importApple(
				library,
				await parseAppleLink(url),
				options.appleClient ?? new AppleClient(),
				importOptions,
			);
		} else if (hosts.some((host) => youtubeHosts.has(host))) {
			result = await importYouTube(
				library,
				await parseYouTubeLink(url),
				options.youtubeClient ?? new YouTubeClient(),
				{
					...importOptions,
					relatedTrackId: request.relatedTrackId ?? undefined,
				},
			);
		} else
			result = await importNetease(
				library,
				await parseNeteaseLink(url),
				options.client ?? new NeteaseClient(),
				{
					targetPlaylist: request.targetPlaylist,
					note: request.note,
					tags: request.tags,
					refresh: preview,
				},
			);
		if (preview) {
			const oldEntity = entity;
			const nextEntity = findEntity(
				result.library,
				`${result.kind}:${result.entityId}`,
			).entity;
			const ids = (entry: typeof nextEntity | undefined) =>
				(entry &&
					('entries' in entry
						? entry.entries.map((item) => item.trackId)
						: 'trackIds' in entry
							? entry.trackIds
							: [])) ||
				[];
			const oldIds = ids(oldEntity);
			const nextIds = ids(nextEntity);
			const added = nextIds.filter((id) => !oldIds.includes(id));
			const removed = oldIds.filter((id) => !nextIds.includes(id));
			result.summary = `来源快照预览（未保存）：新增 ${added.length} 首，移出 ${removed.length} 首；曲序${JSON.stringify(oldIds) === JSON.stringify(nextIds) ? '未变化' : '有变化'}。\n新增 ID：${added.join(', ') || '无'}\n移出 ID：${removed.join(', ') || '无'}\n来源曲序：${nextIds.join(', ') || '无'}\n如需采纳变化，请使用歌单增删、移动操作。不会自动覆盖本地编排。`;
		}
		if (!preview && !options.dryRun && result.changed)
			await writeLibrary(root, result.library);
		if (!preview && options.dryRun)
			result.summary = `试运行（未保存）：${result.summary.replace(/^已保存/, '将保存')}`;
		return { ...result, dryRun: preview || Boolean(options.dryRun) };
	}
	result = manageLibrary(library, request, options.requestId ?? randomUUID());
	if (!options.dryRun && result.changed)
		await writeLibrary(root, result.library);
	return { ...result, dryRun: Boolean(options.dryRun) };
}

if (import.meta.main) {
	try {
		const args = process.argv.slice(2);
		const value = (flag: string) =>
			args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
		const root = path.resolve(value('--root') ?? process.cwd());
		if (args.includes('--validate')) {
			const library = await readLibrary(root);
			console.log(
				`音乐数据校验通过：${library.playlists.length} 个歌单，${library.albums.length} 张专辑，${library.artists.length} 位音乐人，${library.tracks.length} 首曲目。`,
			);
		} else {
			const requestFile = value('--request');
			const request = requestFile
				? JSON.parse(await readFile(requestFile, 'utf8'))
				: {
						operation: 'import',
						url: args[0],
						targetPlaylist: value('--playlist'),
					};
			const result = await runRequest(root, request, {
				dryRun: args.includes('--dry-run'),
				requestId: value('--request-id'),
			});
			const report = {
				summary: result.summary,
				warnings: result.warnings,
				target: `${result.kind}:${result.entityId}`,
				changed: result.changed,
				dryRun: result.dryRun,
			};
			if (value('--output'))
				await writeFile(
					value('--output') as string,
					JSON.stringify(report, null, 2),
				);
			console.log(JSON.stringify(report, null, 2));
		}
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}
