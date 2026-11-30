import {
	artistAccounts,
	artistKnownNames,
	ensureArtistAccount,
	normalizeArtistName,
} from '../../src/lib/music/artists';
import type {
	MusicArtist,
	MusicLibrary,
} from '../../src/lib/music/schema';

function uniqueNames(values: string[]) {
	const names = new Map<string, string>();
	for (const value of values) {
		const trimmed = value.trim();
		if (!trimmed) continue;
		const key = normalizeArtistName(trimmed);
		if (!names.has(key)) names.set(key, trimmed);
	}
	return [...names.values()];
}

/**
 * Link Bilibili videos that already belong to this artist. A platform account
 * match is authoritative; exact uploader names only fill tracks with no artist
 * so a common name cannot silently attach unrelated collaborations.
 */
export function linkArtistTracks(
	library: MusicLibrary,
	artist: MusicArtist,
	now: string,
) {
	const bilibiliIds = new Set(
		artistAccounts(artist)
			.filter((account) => account.platform === 'bilibili')
			.map((account) => account.id),
	);
	const names = new Set(
		artistKnownNames(artist).map((name) => normalizeArtistName(name)),
	);
	let changed = false;
	for (const track of library.tracks) {
		if (!track.video) continue;
		const accountMatch = bilibiliIds.has(track.video.uploader.id);
		const nameMatch =
			!track.artistIds.length &&
			names.has(normalizeArtistName(track.video.uploader.name));
		if (
			(accountMatch || nameMatch) &&
			!track.artistIds.includes(artist.id)
		) {
			track.artistIds.push(artist.id);
			track.updatedAt = now;
			changed = true;
		}
	}
	return changed;
}

export function mergeArtistRecords(
	library: MusicLibrary,
	targetId: string,
	sourceIds: string[],
	now: string,
) {
	const target = library.artists.find((artist) => artist.id === targetId);
	if (!target) throw new Error(`找不到要保留的音乐人 ${targetId}。`);
	const sources = [...new Set(sourceIds)]
		.filter((id) => id !== targetId)
		.map((id) => {
			const artist = library.artists.find((entry) => entry.id === id);
			if (!artist) throw new Error(`找不到要合并的音乐人 ${id}。`);
			return artist;
		});
	if (!sources.length) throw new Error('请选择至少一个要合并进来的音乐人。');
	const before = JSON.stringify(target);
	let linksChanged = false;
	for (const source of sources) {
		for (const track of library.tracks) {
			if (!track.artistIds.includes(source.id)) continue;
			track.artistIds = [
				...new Set(
					track.artistIds.map((id) => (id === source.id ? target.id : id)),
				),
			];
			track.updatedAt = now;
			linksChanged = true;
		}
		for (const album of library.albums) {
			if (!album.artistIds.includes(source.id)) continue;
			album.artistIds = [
				...new Set(
					album.artistIds.map((id) => (id === source.id ? target.id : id)),
				),
			];
			album.updatedAt = now;
			linksChanged = true;
		}
		target.aliases = uniqueNames([
			...target.aliases,
			source.name,
			...source.aliases,
		]);
		target.tags = [...new Set([...target.tags, ...source.tags])];
		if (!target.description) target.description = source.description;
		if (!target.note) target.note = source.note;
		if (!target.cover) target.cover = source.cover;
		target.collected = target.collected || source.collected;
		target.featured = target.featured || source.featured;
		for (const account of artistAccounts(source))
			ensureArtistAccount(target, account);
		if (!target.source && source.source) {
			target.source = source.source;
			ensureArtistAccount(target, {
				...source.source,
				name: source.name,
			});
		}
	}
	if (target.source)
		ensureArtistAccount(target, {
			...target.source,
			name:
				artistAccounts(target).find(
					(account) =>
						account.platform === target.source?.platform &&
						account.id === target.source.id,
				)?.name ?? target.name,
		});
	for (const source of sources) {
		const index = library.artists.findIndex(
			(artist) => artist.id === source.id,
		);
		if (index >= 0) library.artists.splice(index, 1);
	}
	const linked = linkArtistTracks(library, target, now);
	if (before !== JSON.stringify(target) || linksChanged || linked)
		target.updatedAt = now;
	return { artist: target, sources };
}
