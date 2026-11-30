import type {
	MusicArtist,
	MusicArtistAccount,
	MusicArtistPlatform,
	MusicLibrary,
	MusicSourcePlatform,
} from './schema';

export const artistPlatformLabels: Record<MusicArtistPlatform, string> = {
	netease: '网易云音乐',
	qq: 'QQ 音乐',
	kugou: '酷狗音乐',
	spotify: 'Spotify',
	bilibili: 'Bilibili',
	apple: 'Apple Music',
	youtube: 'YouTube',
};

export function artistAccountIdFromUrl(
	platform: MusicArtistPlatform,
	value: string,
): string | undefined {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return undefined;
	}
	if (url.protocol !== 'https:' || url.username || url.password || url.port)
		return undefined;
	if (platform === 'netease') {
		if (!/(^|\.)music\.163\.com$/.test(url.hostname)) return undefined;
		const query = new URLSearchParams(url.search);
		const hashQuery = url.hash.includes('?')
			? new URLSearchParams(url.hash.slice(url.hash.indexOf('?') + 1))
			: undefined;
		const id = query.get('id') ?? hashQuery?.get('id');
		return id && /^\d+$/.test(id) ? id : undefined;
	}
	if (platform === 'qq') {
		if (!/(^|\.)y\.qq\.com$/.test(url.hostname)) return undefined;
		return url.pathname.match(/\/singer\/([A-Za-z0-9]+)/)?.[1];
	}
	if (platform === 'kugou') {
		if (!/(^|\.)kugou\.com$/.test(url.hostname)) return undefined;
		return url.pathname.match(
			/\/singer\/(?:home\/)?([^/?#]+?)(?:\.html)?\/?$/,
		)?.[1];
	}
	if (platform === 'spotify') {
		if (url.hostname !== 'open.spotify.com') return undefined;
		return url.pathname.match(
			/^\/(?:intl-[^/]+\/)?artist\/([A-Za-z0-9]+)\/?$/,
		)?.[1];
	}
	if (platform === 'apple') {
		if (!/(^|\.)music\.apple\.com$/.test(url.hostname)) return undefined;
		const parts = url.pathname.split('/').filter(Boolean);
		if (/^[a-z]{2}$/.test(parts[0] ?? '')) parts.shift();
		if (parts[0] !== 'artist') return undefined;
		const id = parts.at(-1);
		return id && /^\d+$/.test(id) ? id : undefined;
	}
	if (platform === 'youtube') {
		if (!/(^|\.)youtube\.com$/.test(url.hostname)) return undefined;
		const channel = url.pathname.match(
			/^\/channel\/([A-Za-z0-9_-]{10,})\/?$/,
		)?.[1];
		if (channel) return channel;
		const handle = url.pathname.match(/^\/@([A-Za-z0-9._-]{1,100})\/?$/)?.[1];
		if (handle) return `@${handle.toLowerCase()}`;
		const legacy = url.pathname.match(
			/^\/(c|user)\/([A-Za-z0-9._-]{1,100})\/?$/,
		);
		return legacy ? `${legacy[1]}:${legacy[2]}` : undefined;
	}
	if (!/(^|\.)bilibili\.com$/.test(url.hostname)) return undefined;
	return (
		url.pathname.match(/^\/(\d+)\/?$/)?.[1] ??
		url.pathname.match(/^\/space\/(\d+)\/?$/)?.[1]
	);
}

export const normalizeArtistName = (value: string) =>
	value
		.normalize('NFKC')
		.replace(/[\u200b-\u200d\ufeff]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.toLocaleLowerCase();

export function artistAccounts(artist: MusicArtist): MusicArtistAccount[] {
	const explicit = new Map<string, MusicArtistAccount>();
	for (const account of artist.accounts ?? [])
		explicit.set(`${account.platform}:${account.id}`, account);
	const accounts: MusicArtistAccount[] = [];
	if (artist.source) {
		const key = `${artist.source.platform}:${artist.source.id}`;
		const account = explicit.get(key);
		accounts.push(account ?? { ...artist.source, name: artist.name });
		explicit.delete(key);
	}
	accounts.push(...explicit.values());
	return accounts;
}

export function artistKnownNames(artist: MusicArtist) {
	const names = new Map<string, string>();
	for (const name of [
		artist.name,
		...artist.aliases,
		...artistAccounts(artist).map((account) => account.name),
	]) {
		const trimmed = name.trim();
		if (!trimmed) continue;
		const key = normalizeArtistName(trimmed);
		if (!names.has(key)) names.set(key, trimmed);
	}
	return [...names.values()];
}

export function artistMatchesName(artist: MusicArtist, name: string) {
	const key = normalizeArtistName(name);
	return (
		Boolean(key) &&
		artistKnownNames(artist).some(
			(candidate) => normalizeArtistName(candidate) === key,
		)
	);
}

export function findArtistByIdentity(
	library: MusicLibrary,
	platform: MusicSourcePlatform,
	id: string,
) {
	return library.artists.find((artist) =>
		artistAccounts(artist).some(
			(account) => account.platform === platform && account.id === id,
		),
	);
}

export function findArtistMergeCandidate(
	library: MusicLibrary,
	name: string,
	identity?: { platform: MusicSourcePlatform; id: string },
) {
	if (!normalizeArtistName(name)) return undefined;
	return library.artists.find(
		(artist) =>
			artistMatchesName(artist, name) &&
			(!identity ||
				!artistAccounts(artist).some(
					(account) =>
						account.platform === identity.platform &&
						account.id !== identity.id,
				)),
	);
}

export function ensureArtistAccount(
	artist: MusicArtist,
	account: MusicArtistAccount,
) {
	const accounts = [...(artist.accounts ?? [])];
	const index = accounts.findIndex(
		(entry) => entry.platform === account.platform && entry.id === account.id,
	);
	let changed = false;
	if (index >= 0) {
		const previous = accounts[index];
		if (
			previous.name !== account.name ||
			previous.url !== account.url ||
			previous.importedAt !== account.importedAt
		) {
			accounts[index] = {
				...previous,
				name: account.name,
				url: account.url,
				importedAt: previous.importedAt,
			};
			changed = true;
		}
	} else {
		accounts.push(account);
		changed = true;
	}
	if (changed) artist.accounts = accounts;
	return changed;
}
