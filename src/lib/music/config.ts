import { type MusicKind, musicLabels } from './schema';

export const musicRepository = 'bettermultiply/bettermultiply.github.io';
export const musicPaths: Record<MusicKind, string> = {
	playlist: 'playlists',
	album: 'albums',
	artist: 'artists',
	track: 'tracks',
};
export const musicHref = (kind: MusicKind, id: string) =>
	`/music/${musicPaths[kind]}/${id}`;
export function musicIssueUrl(
	template: 'music-import.yml' | 'music-manage.yml',
	kind?: MusicKind,
	id?: string,
) {
	const query = new URLSearchParams({ template });
	if (kind && id)
		query.set('title', `[Music] ${kind}:${id} · ${musicLabels[kind]}`);
	return `https://github.com/${musicRepository}/issues/new?${query}`;
}

export function musicCoverUrl(cover: string, size = 480): string {
	try {
		const url = new URL(cover);
		const host = url.hostname.toLowerCase();
		if (host.endsWith('.music.126.net')) {
			if (!url.searchParams.has('param')) {
				url.searchParams.set('param', `${size}y${size}`);
			}
			return url.toString();
		}
		if (host.endsWith('.hdslb.com')) {
			if (/\.(jpe?g|png)$/i.test(url.pathname) && !url.pathname.includes('@')) {
				url.pathname = `${url.pathname}@${size}w.webp`;
			}
			return url.toString();
		}
		if (host.endsWith('.mzstatic.com')) {
			url.pathname = url.pathname.replace(
				/\/\d+x\d+bb\.(jpe?g|png|webp)$/i,
				`/${size}x${size}bb.jpg`,
			);
			return url.toString();
		}
	} catch {
		// Fall back to the original URL if parsing fails.
	}
	return cover;
}
