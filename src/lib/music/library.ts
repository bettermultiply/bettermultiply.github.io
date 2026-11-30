import { getCollection } from 'astro:content';
import { musicHref } from './config';
import {
	type MusicEntity,
	type MusicKind,
	type MusicLibrary,
	type MusicTrack,
	validateLibrary,
} from './schema';

export interface MusicCard {
	kind: MusicKind;
	entity: MusicEntity;
	href: string;
	subtitle: string;
}
export type MusicCardSize = 'standard' | 'wide' | 'tall' | 'feature';
export interface MusicWallCard extends MusicCard {
	size: MusicCardSize;
	span: 1 | 2;
	searchTerms: string[];
	sortUpdatedAt: number;
	cover?: string;
}
export interface MusicGalleryCard extends MusicWallCard {
	inWall: boolean;
	inGrid: boolean;
	gridSubtitle: string;
}
export interface TrackRow {
	track: MusicTrack;
	note?: string;
}

export async function getMusicLibrary() {
	const [artists, tracks, playlists, albums] = await Promise.all([
		getCollection('music-artists'),
		getCollection('music-tracks'),
		getCollection('music-playlists'),
		getCollection('music-albums'),
	]);
	const library = validateLibrary({
		artists: artists.map((entry) => entry.data),
		tracks: tracks.map((entry) => entry.data),
		playlists: playlists.map((entry) => entry.data),
		albums: albums.map((entry) => entry.data),
	});
	return { library };
}

export const artistNames = (library: MusicLibrary, ids: string[]) =>
	ids
		.map((id) => library.artists.find((artist) => artist.id === id)?.name)
		.filter(Boolean)
		.join(' / ');

export function relatedTracks(
	library: MusicLibrary,
	kind: MusicKind,
	entity: MusicEntity,
): TrackRow[] {
	if (kind === 'playlist' && 'entries' in entity) {
		return entity.entries.flatMap((entry) => {
			const track = library.tracks.find((track) => track.id === entry.trackId);
			return track ? [{ track, note: entry.note }] : [];
		});
	}
	if (kind === 'album' && 'trackIds' in entity) {
		return entity.trackIds.flatMap((id) => {
			const track = library.tracks.find((track) => track.id === id);
			return track ? [{ track }] : [];
		});
	}
	if (kind === 'artist')
		return library.tracks
			.filter((track) => track.collected && track.artistIds.includes(entity.id))
			.map((track) => ({ track }));
	return [];
}

export function allMusicCards(library: MusicLibrary): MusicCard[] {
	return [
		...library.playlists.map((entity) => ({
			kind: 'playlist' as const,
			entity,
			subtitle: `${entity.entries.length} 首 · 自选歌单`,
		})),
		...library.albums.map((entity) => ({
			kind: 'album' as const,
			entity,
			subtitle: `${artistNames(library, entity.artistIds) || '专辑'}${entity.releaseDate ? ` · ${entity.releaseDate.slice(0, 4)}` : ''}`,
		})),
		...library.artists.map((entity) => ({
			kind: 'artist' as const,
			entity,
			subtitle: `收藏 ${library.tracks.filter((track) => track.collected && track.artistIds.includes(entity.id)).length} 首曲目`,
		})),
		...library.tracks.map((entity) => ({
			kind: 'track' as const,
			entity,
			subtitle:
				entity.mediaType === 'video'
					? `视频 · P${entity.video?.page ?? 1} · ${entity.video?.uploader.name ?? 'Bilibili'}`
					: artistNames(library, entity.artistIds) || '音乐人资料待补充',
		})),
	].map((card) => ({ ...card, href: musicHref(card.kind, card.entity.id) }));
}

const looseHash = (value: string) => {
	let hash = 2166136261;
	for (let index = 0; index < value.length; index++)
		hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
	return hash >>> 0;
};

const wallSize = (
	kind: MusicKind,
	index: number,
	entity: MusicEntity,
): MusicCardSize => {
	if (kind === 'artist') return 'tall';
	if (kind === 'playlist') return index % 2 === 0 ? 'wide' : 'standard';
	if (kind === 'album') {
		if (index % 7 === 4) return 'feature';
		if (index % 4 === 0) return 'wide';
		return 'standard';
	}
	if ('mediaType' in entity && entity.mediaType === 'video') return 'wide';
	return index % 5 === 3 ? 'tall' : 'standard';
};

/**
 * The collection wall only groups tracks under fully imported albums. Albums
 * auto-created from individual tracks are partial and stay represented by
 * their track cards, so importing one song does not add a whole album.
 */
export function wallMusicCards(library: MusicLibrary): MusicWallCard[] {
	const trackById = new Map(library.tracks.map((track) => [track.id, track]));
	const cards: MusicWallCard[] = [];
	const indexes: Record<MusicKind, number> = {
		playlist: 0,
		album: 0,
		artist: 0,
		track: 0,
	};
	const push = (
		kind: MusicKind,
		entity: MusicEntity,
		subtitle: string,
		searchTerms: string[],
		sortUpdatedAt: number,
		cover?: string,
	) => {
		const index = indexes[kind]++;
		const size = wallSize(kind, index, entity);
		cards.push({
			kind,
			entity,
			href: musicHref(kind, entity.id),
			subtitle,
			size,
			span:
				size === 'wide' &&
				(looseHash(`${kind}:${entity.id}`) >>> 16) % 2 === 0
					? 2
					: 1,
			searchTerms: [entity.name, subtitle, ...entity.tags, ...searchTerms],
			sortUpdatedAt,
			cover: cover ?? entity.cover,
		});
	};

	for (const playlist of library.playlists.filter((entry) => entry.collected)) {
		const tracks = playlist.entries.flatMap((entry) => {
			const track = trackById.get(entry.trackId);
			return track ? [track] : [];
		});
		push(
			'playlist',
			playlist,
			`${playlist.entries.length} 首 · 自选歌单`,
			tracks
				.flatMap((track) => [
					track.name,
					...track.artistIds.map(
						(id) => library.artists.find((artist) => artist.id === id)?.name,
					),
					...track.tags,
				])
				.filter((term): term is string => Boolean(term)),
			Date.parse(playlist.updatedAt),
		);
	}

	const completeAlbumIds = new Set(
		library.albums
			.filter((album) => album.complete)
			.map((album) => album.id),
	);

	for (const album of library.albums) {
		// Albums created automatically from individual tracks are partial.
		// Keep their songs as track cards until the whole album is imported.
		if (!album.complete) continue;
		const tracks = album.trackIds.flatMap((id) => {
			const track = trackById.get(id);
			return track ? [track] : [];
		});
		const hasCollectedTrack = tracks.some((track) => track.collected);
		if (!album.collected && !hasCollectedTrack) continue;
		const names = artistNames(library, album.artistIds);
		push(
			'album',
			album,
			`${names || '专辑'}${tracks.length ? ` · ${tracks.length} 首` : ''}`,
			tracks
				.flatMap((track) => [
					track.name,
					...track.artistIds.map(
						(id) => library.artists.find((artist) => artist.id === id)?.name,
					),
					...track.tags,
				])
				.filter((term): term is string => Boolean(term)),
			Math.max(
				Date.parse(album.updatedAt),
				...tracks.map((track) => Date.parse(track.updatedAt)),
			),
			album.cover ?? tracks.find((track) => track.cover)?.cover,
		);
	}

	for (const artist of library.artists.filter((entry) => entry.collected)) {
		const tracks = library.tracks.filter(
			(track) => track.collected && track.artistIds.includes(artist.id),
		);
		push(
			'artist',
			artist,
			`收藏 ${tracks.length} 首曲目`,
			[
				...artist.aliases,
				...tracks.flatMap((track) => [track.name, ...track.tags]),
			],
			Date.parse(artist.updatedAt),
		);
	}

	for (const track of library.tracks.filter(
		(entry) =>
			entry.collected &&
			(entry.mediaType === 'video' ||
				!entry.albumId ||
				!completeAlbumIds.has(entry.albumId)),
	)) {
		push(
			'track',
			track,
			track.mediaType === 'video'
				? `视频 · P${track.video?.page ?? 1} · ${track.video?.uploader.name ?? 'Bilibili'}`
				: artistNames(library, track.artistIds) || '音乐人资料待补充',
			[
				...track.artistIds.map(
					(id) => library.artists.find((artist) => artist.id === id)?.name,
				),
				track.video?.uploader.name,
				track.video?.videoTitle,
			].filter((term): term is string => Boolean(term)),
			Date.parse(track.updatedAt),
		);
	}

	return cards;
}

/**
 * The wall and the filtered views have different membership: the wall folds
 * album tracks into their covers, while the original filtered grids still
 * list every collected entry. Keep both states on one card so switching tabs
 * does not need a second copy of the markup.
 */
export function sortedMusicCards(library: MusicLibrary): MusicGalleryCard[] {
	const cards = new Map<string, MusicGalleryCard>();
	const collectedAlbumIds = new Set(
		library.tracks.flatMap((track) =>
			track.collected && track.albumId ? [track.albumId] : [],
		),
	);
	const completeAlbumIds = new Set(
		library.albums
			.filter((album) => album.complete)
			.map((album) => album.id),
	);
	const belongsToCollection = (card: MusicCard) =>
		card.kind === 'album'
			? completeAlbumIds.has(card.entity.id) &&
				(card.entity.collected || collectedAlbumIds.has(card.entity.id))
			: card.entity.collected;
	for (const card of allMusicCards(library).filter(belongsToCollection)) {
		cards.set(`${card.kind}:${card.entity.id}`, {
			...card,
			size: 'standard',
			span: 1,
			searchTerms: [card.entity.name, card.subtitle, ...card.entity.tags],
			sortUpdatedAt: Date.parse(card.entity.updatedAt),
			cover: card.entity.cover,
			inWall: false,
			inGrid: true,
			gridSubtitle: card.subtitle,
		});
	}
	for (const card of wallMusicCards(library)) {
		const key = `${card.kind}:${card.entity.id}`;
		const existing = cards.get(key);
		if (!existing) {
			cards.set(key, {
				...card,
				inWall: true,
				inGrid: false,
				gridSubtitle: card.subtitle,
			});
			continue;
		}
		existing.inWall = true;
		existing.size = card.size;
		existing.span = card.span;
		existing.subtitle = card.subtitle;
		existing.searchTerms = card.searchTerms;
		existing.sortUpdatedAt = card.sortUpdatedAt;
		existing.cover = card.cover ?? existing.cover;
	}
	return [...cards.values()].sort(
		(left, right) =>
			Number(right.entity.featured) - Number(left.entity.featured) ||
			right.sortUpdatedAt - left.sortUpdatedAt,
	);
}

export function formatDuration(milliseconds?: number) {
	if (milliseconds === undefined) return '—';
	const seconds = Math.floor(milliseconds / 1000);
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export const formatMusicDate = (date: string) =>
	new Intl.DateTimeFormat('zh-CN', {
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		timeZone: 'Asia/Shanghai',
	}).format(new Date(date));
