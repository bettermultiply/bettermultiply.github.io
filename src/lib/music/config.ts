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
