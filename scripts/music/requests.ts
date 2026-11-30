import { createHash } from 'node:crypto';
import { z } from 'astro/zod';
import {
	artistAccountIdFromUrl,
	artistAccounts,
	artistPlatformLabels,
	findArtistMergeCandidate,
	normalizeArtistName,
} from '../../src/lib/music/artists';
import {
	type MusicEntity,
	type MusicKind,
	type MusicLibrary,
	musicArtistPlatforms,
	musicId,
	musicKinds,
	musicLinkPlatforms,
	validateLibrary,
} from '../../src/lib/music/schema';
import { linkArtistTracks, mergeArtistRecords } from './artists';

export const requestSchema = z
	.object({
		operation: z.enum([
			'import',
			'import-batch',
			'create-playlist',
			'update-playlist',
			'create-artist',
			'assign-artists',
			'merge-artists',
			'edit',
			'delete',
			'add-tracks',
			'remove-tracks',
			'move-track',
			'collect',
			'uncollect',
			'preview-import',
		]),
		url: z.string().max(5000).optional(),
		target: z
			.string()
			.regex(/^(playlist|album|artist|track):[a-z0-9][a-z0-9-]{0,99}$/)
			.optional(),
		targetPlaylist: musicId.optional(),
		relatedTrackId: musicId.nullable().optional(),
		trackIds: z.array(musicId).max(5000).optional(),
		position: z.number().int().positive().max(5000).optional(),
		name: z.string().trim().min(1).max(300).optional(),
		description: z.string().max(10000).optional(),
		note: z.string().max(5000).optional(),
		tags: z.array(z.string().trim().min(1).max(50)).max(30).optional(),
		cover: z.string().max(2000).optional(),
		featured: z.boolean().optional(),
		collected: z.boolean().optional(),
		artistIds: z.array(musicId).max(100).optional(),
		mergeArtistIds: z.array(musicId).min(1).max(20).optional(),
		aliases: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
		accounts: z
			.array(
				z.object({
					platform: z.enum(musicArtistPlatforms),
					id: z.string().regex(/^[A-Za-z0-9:_.@-]{1,100}$/),
					url: z
						.string()
						.url()
						.refine((value) => new URL(value).protocol === 'https:'),
					name: z.string().trim().min(1).max(300).optional(),
					importedAt: z.string().datetime().optional(),
				}),
			)
			.max(20)
			.optional(),
		links: z
			.record(
				z.enum(musicLinkPlatforms),
				z
					.string()
					.url()
					.refine((value) => new URL(value).protocol === 'https:')
					.nullable(),
			)
			.optional(),
	})
	.strict();
export type MusicRequest = z.infer<typeof requestSchema>;

export function parseIssueBody(body: string): MusicRequest {
	const fields = new Map<string, string>();
	const sections = /^### (.+)\r?\n([\s\S]*?)(?=^### |$(?![\s\S]))/gm;
	for (const match of body.matchAll(sections)) {
		const value = match[2].trim();
		fields.set(match[1].trim(), value === '_No response_' ? '' : value);
	}
	const get = (name: string) => fields.get(name) || undefined;
	const control = get('控制请求');
	if (control) {
		const json = control
			.replace(/^```(?:json)?\s*/i, '')
			.replace(/\s*```$/, '')
			.trim();
		return requestSchema.parse(JSON.parse(json));
	}
	const tags = get('标签');
	const request: Record<string, unknown> = {
		operation:
			get('平台链接') || get('网易云链接')
				? ((get('平台链接') || get('网易云链接') || '').match(/https?:\/\//g)
						?.length ?? 0) > 1
					? 'import-batch'
					: 'import'
				: get('操作')?.split(' · ')[0],
		url: get('平台链接') || get('网易云链接'),
		target: get('条目标识'),
		targetPlaylist: get('目标歌单 ID'),
		name: get('名称'),
		description: get('说明'),
		note: get('我的备注'),
		cover: get('封面链接'),
		relatedTrackId: get('关联曲目 ID') === '!clear' ? null : get('关联曲目 ID'),
	};
	for (const key of ['description', 'note', 'cover'])
		if (request[key] === '!clear') request[key] = '';
	if (tags)
		request.tags =
			tags === '!clear'
				? []
				: [
						...new Set(
							tags
								.split(/[,，\n]/)
								.map((tag) => tag.trim())
								.filter(Boolean),
						),
					];
	if (get('曲目 ID'))
		request.trackIds =
			get('曲目 ID') === '!clear'
				? []
				: get('曲目 ID')
						?.split(/[,，\s]+/)
						.filter(Boolean);
	if (get('目标位置')) request.position = Number(get('目标位置'));
	if (get('置顶') === '是') request.featured = true;
	if (get('置顶') === '否') request.featured = false;
	if (get('封面墙') === '显示') request.collected = true;
	if (get('封面墙') === '隐藏') request.collected = false;
	if (get('别名'))
		request.aliases =
			get('别名') === '!clear'
				? []
				: get('别名')
						?.split(/[,，\n]/)
						.map((alias) => alias.trim())
						.filter(Boolean);
	if (get('音乐人 ID'))
		request.artistIds =
			get('音乐人 ID') === '!clear'
				? []
				: get('音乐人 ID')
						?.split(/[,，\s]+/)
						.filter(Boolean);
	if (get('合并音乐人 ID'))
		request.mergeArtistIds = get('合并音乐人 ID')
			?.split(/[,，\s]+/)
			.filter(Boolean);
	if (get('平台链接 JSON'))
		request.links = JSON.parse(get('平台链接 JSON') as string);
	if (get('音乐人平台账号 JSON'))
		request.accounts = JSON.parse(get('音乐人平台账号 JSON') as string);
	return requestSchema.parse(request);
}

export function findEntity(
	library: MusicLibrary,
	target?: string,
): { kind: MusicKind; entity: MusicEntity } {
	if (!target)
		throw new Error('请填写条目标识，例如 playlist:local-playlist-xxxx。');
	const [kind, id] = target.split(':') as [MusicKind, string];
	if (!musicKinds.includes(kind)) throw new Error('条目类型不正确。');
	const group = {
		artist: library.artists,
		track: library.tracks,
		album: library.albums,
		playlist: library.playlists,
	}[kind];
	const entity = group.find((entry) => entry.id === id);
	if (!entity) throw new Error(`找不到条目 ${target}`);
	return { kind, entity };
}

function applyEditable(
	entity: MusicEntity,
	kind: MusicKind,
	request: MusicRequest,
	now: string,
) {
	for (const key of [
		'name',
		'description',
		'note',
		'tags',
		'featured',
		'collected',
	] as const) {
		if (request[key] !== undefined)
			Object.assign(entity, { [key]: request[key] });
	}
	if (request.cover !== undefined) entity.cover = request.cover || undefined;
	if (request.aliases !== undefined) {
		if (kind !== 'artist' || !('aliases' in entity))
			throw new Error('只有音乐人可以修改别名。');
		entity.aliases = request.aliases;
	}
	if (request.accounts !== undefined) {
		if (kind !== 'artist' || !('aliases' in entity))
			throw new Error('只有音乐人可以修改平台链接。');
		const previous = new Map(
			artistAccounts(entity).map((account) => [
				`${account.platform}:${account.id}`,
				account,
			]),
		);
		const seen = new Set<string>();
		const accounts = request.accounts.flatMap((account) => {
			const parsedId = artistAccountIdFromUrl(account.platform, account.url);
			if (!parsedId)
				throw new Error(
					`无法从${artistPlatformLabels[account.platform]}主页链接识别音乐人 ID。`,
				);
			if (parsedId !== account.id)
				throw new Error(`平台主页链接与音乐人 ID 不一致：${account.url}`);
			const key = `${account.platform}:${parsedId}`;
			if (seen.has(key)) throw new Error(`平台账号重复：${key}`);
			seen.add(key);
			if (
				entity.source?.platform === account.platform &&
				entity.source.id === parsedId
			)
				return [];
			return [
				{
					platform: account.platform,
					id: parsedId,
					url: account.url,
					name: account.name?.trim() || entity.name,
					importedAt:
						previous.get(key)?.importedAt ?? account.importedAt ?? now,
				},
			];
		});
		entity.accounts = accounts.length ? accounts : undefined;
	}
	if (request.relatedTrackId !== undefined) {
		if (!('links' in entity) || entity.mediaType !== 'video')
			throw new Error('只有视频收藏可以设置关联曲目。');
		entity.relatedTrackId = request.relatedTrackId ?? undefined;
	}
	if (request.artistIds !== undefined) {
		if (!('artistIds' in entity))
			throw new Error('只有曲目和专辑可以修改音乐人关联。');
		entity.artistIds = request.artistIds;
	}
	if (request.links !== undefined) {
		if (!('links' in entity)) throw new Error('只有曲目可以修改平台链接。');
		for (const [platform, url] of Object.entries(request.links)) {
			const key = platform as keyof typeof entity.links;
			if (url === null) delete entity.links[key];
			else entity.links[key] = { url, origin: 'manual' };
		}
	}
}

function requireTracks(library: MusicLibrary, ids: string[]) {
	return ids.map((id) => {
		const track = library.tracks.find((entry) => entry.id === id);
		if (!track) throw new Error(`找不到曲目 ${id}，请先导入。`);
		return track;
	});
}

export function manageLibrary(
	input: MusicLibrary,
	request: MusicRequest,
	requestId: string,
	now = new Date().toISOString(),
) {
	const library = structuredClone(input);
	const before = JSON.stringify(library);
	let entity: MusicEntity;
	let kind: MusicKind;
	if (request.operation === 'create-playlist') {
		if (!request.name) throw new Error('新建歌单需要名称。');
		const id = `local-playlist-${createHash('sha256').update(requestId).digest('hex').slice(0, 12)}`;
		const existing = library.playlists.find((entry) => entry.id === id);
		if (existing)
			return {
				library,
				kind: 'playlist' as const,
				entityId: id,
				summary: `《${existing.name}》已经由本次请求创建，没有重复添加。`,
				changed: false,
				warnings: [],
			};
		entity = {
			id,
			name: request.name,
			description: request.description ?? '',
			note: request.note ?? '',
			tags: request.tags ?? [],
			cover: request.cover || undefined,
			accent: '#747b68',
			collected: request.collected ?? true,
			featured: request.featured ?? false,
			addedAt: now,
			updatedAt: now,
			entries: request.trackIds
				? requireTracks(library, request.trackIds).map((track) => ({
						trackId: track.id,
						note: '',
					}))
				: [],
		};
		library.playlists.push(entity);
		kind = 'playlist';
	} else if (request.operation === 'create-artist') {
		if (!request.name) throw new Error('新建音乐人需要名称。');
		const id = `local-artist-${createHash('sha256').update(requestId).digest('hex').slice(0, 12)}`;
		const existing = library.artists.find((entry) => entry.id === id);
		if (existing)
			return {
				library,
				kind: 'artist' as const,
				entityId: id,
				summary: `《${existing.name}》已经由本次请求创建，没有重复添加。`,
				changed: false,
				warnings: [],
			};
		const duplicate = findArtistMergeCandidate(library, request.name);
		if (duplicate) {
			const aliases = new Map(
				duplicate.aliases.map((alias) => [normalizeArtistName(alias), alias]),
			);
			for (const alias of request.aliases ?? []) {
				const key = normalizeArtistName(alias);
				if (key && !aliases.has(key)) aliases.set(key, alias.trim());
			}
			const canonical = normalizeArtistName(duplicate.name);
			duplicate.aliases = [...aliases.entries()]
				.filter(([key]) => key !== canonical)
				.map(([, alias]) => alias);
			duplicate.tags = [
				...new Set([...duplicate.tags, ...(request.tags ?? [])]),
			];
			if (!duplicate.description && request.description)
				duplicate.description = request.description;
			if (!duplicate.note && request.note) duplicate.note = request.note;
			if (!duplicate.cover && request.cover) duplicate.cover = request.cover;
			linkArtistTracks(library, duplicate, now);
			duplicate.updatedAt = now;
			return {
				library: validateLibrary(library),
				kind: 'artist' as const,
				entityId: duplicate.id,
				summary: `已有同名音乐人《${duplicate.name}》，已合并资料并回填关联曲目。`,
				changed: before !== JSON.stringify(library),
				warnings: [],
			};
		}
		entity = {
			id,
			name: request.name,
			description: request.description ?? '',
			note: request.note ?? '',
			tags: request.tags ?? [],
			cover: request.cover || undefined,
			accent: '#747b68',
			collected: request.collected ?? true,
			featured: request.featured ?? false,
			addedAt: now,
			updatedAt: now,
			aliases: request.aliases ?? [],
		};
		library.artists.push(entity);
		linkArtistTracks(library, entity, now);
		kind = 'artist';
	} else if (request.operation === 'merge-artists') {
		if (!request.target) throw new Error('请选择要保留的音乐人。');
		const found = findEntity(library, request.target);
		if (found.kind !== 'artist')
			throw new Error('合并音乐人时 target 必须是 artist:ID。');
		if (!request.mergeArtistIds?.length)
			throw new Error('请选择至少一个要合并进来的音乐人。');
		const merged = mergeArtistRecords(
			library,
			found.entity.id,
			request.mergeArtistIds,
			now,
		);
		return {
			library: validateLibrary(library),
			kind: 'artist' as const,
			entityId: merged.artist.id,
			summary: `已把 ${merged.sources.length} 个音乐人合并到《${merged.artist.name}》，曲目和专辑关联已重新指向保留条目。`,
			changed: before !== JSON.stringify(library),
			warnings: [],
		};
	} else if (request.operation === 'assign-artists') {
		if (!request.trackIds?.length) throw new Error('请选择要关联的曲目。');
		if (!request.artistIds?.length) throw new Error('请选择要关联的音乐人。');
		for (const id of request.artistIds)
			if (!library.artists.some((artist) => artist.id === id))
				throw new Error(`找不到音乐人 ${id}，请先添加。`);
		const tracks = requireTracks(library, [...new Set(request.trackIds)]);
		for (const track of tracks) {
			const next = [...new Set([...track.artistIds, ...request.artistIds])];
			if (next.length === track.artistIds.length) continue;
			track.artistIds = next;
			track.updatedAt = now;
		}
		return {
			library: validateLibrary(library),
			kind: 'track' as const,
			entityId: tracks[0].id,
			summary: `已为 ${tracks.length} 首曲目补充音乐人关联。`,
			changed: before !== JSON.stringify(library),
			warnings: [],
		};
	} else {
		({ kind, entity } = findEntity(library, request.target));
		if (request.operation === 'delete') {
			if (kind === 'artist') {
				for (const track of library.tracks) {
					if (!track.artistIds.includes(entity.id)) continue;
					track.artistIds = track.artistIds.filter((id) => id !== entity.id);
					track.updatedAt = now;
				}
				for (const album of library.albums) {
					if (!album.artistIds.includes(entity.id)) continue;
					album.artistIds = album.artistIds.filter((id) => id !== entity.id);
					album.updatedAt = now;
				}
				library.artists = library.artists.filter(
					(artist) => artist.id !== entity.id,
				);
			} else if (kind === 'track') {
				for (const playlist of library.playlists) {
					const next = playlist.entries.filter(
						(entry) => entry.trackId !== entity.id,
					);
					if (next.length === playlist.entries.length) continue;
					playlist.entries = next;
					playlist.updatedAt = now;
				}
				for (const album of library.albums) {
					if (!album.trackIds.includes(entity.id)) continue;
					album.trackIds = album.trackIds.filter((id) => id !== entity.id);
					album.updatedAt = now;
				}
				for (const track of library.tracks) {
					if (track.relatedTrackId !== entity.id) continue;
					track.relatedTrackId = undefined;
					track.updatedAt = now;
				}
				library.tracks = library.tracks.filter(
					(track) => track.id !== entity.id,
				);
			} else {
				throw new Error('目前只能删除音乐人或曲目。');
			}
			return {
				library: validateLibrary(library),
				kind,
				entityId: entity.id,
				warnings: [],
				summary:
					kind === 'artist'
						? `已删除音乐人《${entity.name}》，并移除其曲目和专辑关联。`
						: `已删除曲目《${entity.name}》，并从歌单、专辑和视频关联中移除。`,
				changed: before !== JSON.stringify(library),
			};
		}
		const original = JSON.stringify(entity);
		if (request.operation === 'edit') {
			applyEditable(entity, kind, request, now);
		} else if (request.operation === 'update-playlist') {
			if (kind !== 'playlist' || !('entries' in entity))
				throw new Error('只有歌单可以保存编排。');
			applyEditable(entity, kind, request, now);
			if (request.trackIds !== undefined) {
				const tracks = requireTracks(library, request.trackIds);
				const notes = new Map(
					entity.entries.map((entry) => [entry.trackId, entry.note]),
				);
				entity.entries = tracks.map((track) => ({
					trackId: track.id,
					note: notes.get(track.id) ?? '',
				}));
			}
		} else if (
			request.operation === 'collect' ||
			request.operation === 'uncollect'
		) {
			entity.collected = request.operation === 'collect';
		} else if (
			['add-tracks', 'remove-tracks', 'move-track'].includes(request.operation)
		) {
			if (kind !== 'playlist' || !('entries' in entity))
				throw new Error('只有歌单支持增删和移动曲目。');
			if (!request.trackIds?.length) throw new Error('请填写要操作的曲目 ID。');
			for (const id of request.trackIds)
				if (!library.tracks.some((track) => track.id === id))
					throw new Error(`找不到曲目 ${id}，请先导入。`);
			if (request.operation === 'add-tracks') {
				for (const id of request.trackIds)
					if (!entity.entries.some((entry) => entry.trackId === id))
						entity.entries.push({ trackId: id, note: '' });
			} else if (request.operation === 'remove-tracks') {
				entity.entries = entity.entries.filter(
					(entry) => !request.trackIds?.includes(entry.trackId),
				);
			} else {
				if (
					request.trackIds.length !== 1 ||
					!request.position ||
					request.position > entity.entries.length
				)
					throw new Error(
						'移动时请提供一首曲目，以及歌单范围内从 1 开始的目标位置。',
					);
				const index = entity.entries.findIndex(
					(entry) => entry.trackId === request.trackIds?.[0],
				);
				if (index === -1) throw new Error('这首曲目不在目标歌单中。');
				const [entry] = entity.entries.splice(index, 1);
				entity.entries.splice(request.position - 1, 0, entry);
			}
		} else throw new Error('此操作不能用于资料维护。');
		if (original !== JSON.stringify(entity)) entity.updatedAt = now;
	}
	return {
		library: validateLibrary(library),
		kind,
		entityId: entity.id,
		warnings: [],
		summary: `已处理《${entity.name}》。移出歌单或隐藏条目不会删除曲目资料。`,
		changed: before !== JSON.stringify(library),
	};
}
