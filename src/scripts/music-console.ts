import { artistAccountIdFromUrl } from '~/lib/music/artists';

type Platform =
	| 'netease'
	| 'qq'
	| 'kugou'
	| 'spotify'
	| 'bilibili'
	| 'apple'
	| 'youtube';
type ArtistPlatform =
	| 'netease'
	| 'qq'
	| 'kugou'
	| 'spotify'
	| 'bilibili'
	| 'apple'
	| 'youtube';
type Tab = 'playlists' | 'tracks' | 'artists' | 'import';
type TrackFilter = 'all' | 'unlinked' | 'video';

interface Source {
	platform: string;
	id: string;
	url: string;
	importedAt: string;
}
interface BaseEntity {
	id: string;
	name: string;
	description: string;
	note: string;
	tags: string[];
	cover?: string;
	accent: string;
	collected: boolean;
	featured: boolean;
	addedAt: string;
	updatedAt: string;
	source?: Source;
}
interface ArtistAccount {
	platform: ArtistPlatform;
	id: string;
	url: string;
	importedAt: string;
	name: string;
}
interface Artist extends BaseEntity {
	aliases: string[];
	accounts?: ArtistAccount[];
}
interface Track extends BaseEntity {
	mediaType?: 'song' | 'video';
	relatedTrackId?: string;
	video?: {
		bvid: string;
		cid: number;
		page: number;
		pageCount: number;
		videoTitle: string;
		partTitle: string;
		uploader: { id: string; name: string };
	};
	artistIds: string[];
	albumId?: string;
	durationMs?: number;
	metadataStatus: 'complete' | 'incomplete';
	links: Partial<Record<Platform, { url: string; origin: string }>>;
}
interface Playlist extends BaseEntity {
	entries: { trackId: string; note: string }[];
}
interface Album extends BaseEntity {
	artistIds: string[];
	trackIds: string[];
	complete: boolean;
}
interface Library {
	artists: Artist[];
	tracks: Track[];
	playlists: Playlist[];
	albums: Album[];
}

interface PlaylistDraft {
	id?: string;
	name: string;
	description: string;
	tags: string;
	cover: string;
	coverPickerOpen: boolean;
	coverSearch: string;
	entries: string[];
	search: string;
	localRequestId?: string;
}
interface ArtistAccountDraft {
	platform: ArtistPlatform;
	url: string;
	name: string;
	importedAt?: string;
}
interface ArtistDraft {
	id: string;
	name: string;
	aliases: string;
	description: string;
	tags: string;
	cover: string;
	collected: boolean;
	accounts: ArtistAccountDraft[];
}
interface TrackDraft {
	id: string;
	name: string;
	note: string;
	tags: string;
	artistIds: Set<string>;
	collected: boolean;
	links: Record<Platform, string>;
}
interface RequestMeta {
	json: string;
	url: string;
	tooLong: boolean;
}
interface DeleteDraft {
	kind: 'artist' | 'track';
	id: string;
	name: string;
	warning: string;
}

const platforms: { key: Platform; label: string }[] = [
	{ key: 'netease', label: '网易云音乐' },
	{ key: 'qq', label: 'QQ 音乐' },
	{ key: 'bilibili', label: 'Bilibili' },
	{ key: 'kugou', label: '酷狗音乐' },
	{ key: 'spotify', label: 'Spotify' },
	{ key: 'apple', label: 'Apple Music' },
	{ key: 'youtube', label: 'YouTube' },
];
const artistPlatforms: { key: ArtistPlatform; label: string }[] = [
	{ key: 'netease', label: '网易云音乐' },
	{ key: 'qq', label: 'QQ 音乐' },
	{ key: 'kugou', label: '酷狗音乐' },
	{ key: 'spotify', label: 'Spotify' },
	{ key: 'bilibili', label: 'Bilibili' },
	{ key: 'apple', label: 'Apple Music' },
	{ key: 'youtube', label: 'YouTube' },
];

class MusicConsole {
	private root: HTMLElement;
	private repository: string;
	private local: boolean;
	private body: HTMLElement;
	private dialog: HTMLDialogElement;
	private requestPanel: HTMLElement;
	private toast: HTMLElement;
	private library?: Library;
	private applying = false;
	private artistRequestId?: string;
	private tab: Tab = 'playlists';
	private playlistSearch = '';
	private trackSearch = '';
	private trackFilter: TrackFilter = 'all';
	private artistSearch = '';
	private selectedTracks = new Set<string>();
	private playlistDraft?: PlaylistDraft;
	private artistDraft?: ArtistDraft;
	private trackDraft?: TrackDraft;
	private deleteDraft?: DeleteDraft;
	private pendingTracks: string[] = [];
	private requestMeta?: RequestMeta;
	private toastTimer?: number;

	constructor(root: HTMLElement) {
		this.root = root;
		this.repository = root.dataset.repository ?? '';
		this.local = root.dataset.local === 'true';
		try {
			const saved = sessionStorage.getItem('music-console-tab');
			if (
				saved === 'playlists' ||
				saved === 'tracks' ||
				saved === 'artists' ||
				saved === 'import'
			)
				this.tab = saved;
		} catch {
			// Session storage can be unavailable in strict privacy modes.
		}
		this.body = this.find<HTMLElement>('[data-console-body]');
		this.dialog = this.find<HTMLDialogElement>('[data-console-dialog]');
		this.requestPanel = this.find<HTMLElement>('[data-console-request]');
		this.toast = this.find<HTMLElement>('[data-console-toast]');
		this.bind();
		this.load();
	}

	private find<T extends Element>(selector: string) {
		const element = this.root.querySelector<T>(selector);
		if (!element) throw new Error(`缺少控制台元素：${selector}`);
		return element;
	}

	private bind() {
		this.root.addEventListener('click', (event) => this.onClick(event));
		this.root.addEventListener('change', (event) => this.onChange(event));
		this.root.addEventListener('input', (event) => this.onInput(event));
		this.root.addEventListener('submit', (event) => this.onSubmit(event));
		this.dialog.addEventListener('click', (event) => {
			if (event.target === this.dialog) this.dialog.close();
		});
		this.dialog.addEventListener('close', () => {
			this.playlistDraft = undefined;
			this.artistDraft = undefined;
			this.trackDraft = undefined;
			this.deleteDraft = undefined;
			this.pendingTracks = [];
			this.artistRequestId = undefined;
		});
	}

	private async load() {
		this.body.replaceChildren(
			h('p', { class: 'console-loading', text: '正在读取收藏…' }),
		);
		try {
			const response = await fetch(`/music/library.json?v=${Date.now()}`, {
				cache: 'no-store',
			});
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const data = (await response.json()) as { library: Library };
			if (!data.library || !Array.isArray(data.library.tracks))
				throw new Error('收藏数据格式不正确。');
			this.library = data.library;
			this.render();
		} catch (error) {
			this.body.replaceChildren(
				h(
					'div',
					{ class: 'console-error' },
					h('h2', { text: '没有读到收藏数据' }),
					h('p', {
						text: `请刷新重试，或使用页面底部的 GitHub 表单。${
							error instanceof Error ? `（${error.message}）` : ''
						}`,
					}),
					h(
						'button',
						{
							type: 'button',
							class: 'console-primary',
							'data-action': 'retry-load',
						},
						'重新读取',
					),
				),
			);
		}
	}

	private render() {
		for (const button of this.root.querySelectorAll<HTMLElement>('[data-tab]'))
			button.setAttribute(
				'aria-selected',
				String(button.dataset.tab === this.tab),
			);
		if (!this.library) return;
		const content = {
			playlists: () => this.renderPlaylists(),
			tracks: () => this.renderTracks(),
			artists: () => this.renderArtists(),
			import: () => this.renderImport(),
		}[this.tab]();
		this.body.replaceChildren(content);
		if (this.tab === 'tracks') this.applyTrackFilters();
		if (this.tab === 'playlists' && this.playlistSearch)
			filterCards(this.body, 'playlists', this.playlistSearch, '.console-card');
		if (this.tab === 'artists' && this.artistSearch)
			filterCards(this.body, 'artists', this.artistSearch, '.console-artist');
	}

	private renderPlaylists() {
		const library = this.library as Library;
		const section = h('section', { class: 'console-section' });
		section.append(
			h(
				'div',
				{ class: 'console-section-head' },
				h(
					'div',
					{},
					h('p', { class: 'music-eyebrow', text: 'PLAYLISTS' }),
					h('h2', { text: `你的歌单 · ${library.playlists.length}` }),
					h('p', {
						class: 'console-section-copy',
						text: this.local
							? '新建歌单、调整顺序，或把已有曲目加进来。保存会直接写入本地 content 文件。'
							: '新建歌单、调整顺序，或把已有曲目加进来。保存后一次请求即可完成。',
					}),
				),
				h(
					'button',
					{
						type: 'button',
						class: 'console-primary',
						'data-action': 'new-playlist',
					},
					'＋ 新建歌单',
				),
			),
		);
		const search = h('input', {
			type: 'search',
			class: 'console-search',
			placeholder: '搜索歌单名称、说明或标签…',
			'aria-label': '搜索歌单',
			'data-role': 'playlist-search',
			value: this.playlistSearch,
		});
		section.append(search);
		const grid = h('div', { class: 'console-grid' });
		if (!library.playlists.length)
			grid.append(
				h('p', {
					class: 'console-empty',
					text: '还没有歌单。新建一个，然后从曲目库里挑歌吧。',
				}),
			);
		for (const playlist of library.playlists) {
			const searchable = [
				playlist.name,
				playlist.description,
				playlist.tags.join(' '),
			]
				.join(' ')
				.toLowerCase();
			const card = h('article', {
				class: 'console-card',
				'data-search': searchable,
			});
			card.append(
				h(
					'a',
					{
						href: `/music/playlists/${playlist.id}`,
						class: 'console-card-main',
						'data-action': 'edit-playlist',
						'data-id': playlist.id,
					},
					h('span', {
						class: 'console-kicker',
						text: `PLAYLIST · ${playlist.entries.length} 首`,
					}),
					h('h3', { text: playlist.name }),
					h('p', {
						text:
							playlist.description ||
							playlist.tags.join(' · ') ||
							'还没有说明。',
					}),
				),
			);
			const foot = h('div', { class: 'console-card-foot' });
			foot.append(
				h('span', {
					text: playlist.collected ? '封面墙显示' : '已从封面墙隐藏',
				}),
				h(
					'a',
					{
						href: `/music/playlists/${playlist.id}`,
						target: '_blank',
						rel: 'noopener noreferrer',
					},
					'查看 ↗',
				),
			);
			card.append(foot);
			grid.append(card);
		}
		grid.append(
			h('p', {
				class: 'console-empty',
				'data-filter-empty': 'playlists',
				hidden: true,
				text: '没有匹配的歌单。',
			}),
		);
		section.append(grid);
		return section;
	}

	private renderTracks() {
		const library = this.library as Library;
		const artists = new Map(
			library.artists.map((artist) => [artist.id, artist]),
		);
		const section = h('section', { class: 'console-section' });
		section.append(
			h(
				'div',
				{ class: 'console-section-head' },
				h(
					'div',
					{},
					h('p', { class: 'music-eyebrow', text: 'TRACKS' }),
					h('h2', { text: `曲目库 · ${library.tracks.length}` }),
					h('p', {
						class: 'console-section-copy',
						text: this.local
							? '勾选多首曲目可以批量加入歌单或补充音乐人；编辑后会直接写入本地文件。'
							: '勾选多首曲目可以批量加入歌单或补充音乐人；点“编辑”可以修改资料和平台链接。',
					}),
				),
				h(
					'button',
					{
						type: 'button',
						class: 'console-secondary',
						'data-action': 'show-unlinked',
					},
					`未关联音乐人 · ${
						library.tracks.filter((track) => !track.artistIds.length).length
					}`,
				),
			),
		);
		const tools = h('div', { class: 'console-tools' });
		tools.append(
			h('input', {
				type: 'search',
				class: 'console-search',
				placeholder: '搜索曲目、音乐人、标签或 ID…',
				'aria-label': '搜索曲目',
				'data-role': 'track-search',
				value: this.trackSearch,
			}),
			h(
				'select',
				{ class: 'console-select', 'data-role': 'track-filter' },
				option('all', '全部曲目', this.trackFilter === 'all'),
				option('unlinked', '只看未关联音乐人', this.trackFilter === 'unlinked'),
				option('video', '只看视频', this.trackFilter === 'video'),
			),
		);
		section.append(tools);
		const bulk = this.renderBulkBar();
		if (bulk) section.append(bulk);
		const list = h('div', { class: 'console-track-list' });
		if (!library.tracks.length)
			list.append(
				h('p', {
					class: 'console-empty',
					text: '曲目库还是空的。先到“导入”粘贴歌曲或视频链接。',
				}),
			);
		for (const track of library.tracks) {
			const names = track.artistIds
				.map((id) => artists.get(id)?.name)
				.filter(Boolean)
				.join('、');
			const playlistCount = library.playlists.filter((playlist) =>
				playlist.entries.some((entry) => entry.trackId === track.id),
			).length;
			const subtitle =
				track.mediaType === 'video'
					? `${videoSubtitle(track)}${names ? ` · 音乐人：${names}` : ''}`
					: names || '未关联音乐人';
			const row = h('article', {
				class: 'console-track',
				'data-track-row': track.id,
				'data-search': [
					track.name,
					names,
					track.tags.join(' '),
					track.id,
					track.source?.platform ?? '',
					sourceLabel(track.source),
					track.video?.uploader.name ?? '',
				]
					.join(' ')
					.toLowerCase(),
				'data-unlinked': String(!track.artistIds.length),
				'data-video': String(track.mediaType === 'video'),
			});
			const checkbox = h('input', {
				type: 'checkbox',
				'data-track-select': track.id,
				'aria-label': `选择《${track.name}》`,
				checked: this.selectedTracks.has(track.id),
			});
			row.append(
				h('label', { class: 'console-check' }, checkbox),
				h(
					'div',
					{ class: 'console-track-main' },
					h(
						'div',
						{ class: 'console-track-title' },
						h('a', { href: `/music/tracks/${track.id}` }, track.name),
						track.mediaType === 'video'
							? h('span', { class: 'console-badge', text: '视频' })
							: null,
						track.metadataStatus === 'incomplete'
							? h('span', {
									class: 'console-badge is-warn',
									text: '资料待补充',
								})
							: null,
					),
					h('p', {
						class: names || track.mediaType === 'video' ? '' : 'is-warn',
						text: subtitle,
					}),
					h('p', {
						class: 'console-muted',
						text: [
							formatDuration(track.durationMs),
							`${playlistCount} 个歌单`,
							sourceLabel(track.source),
						]
							.filter(Boolean)
							.join(' · '),
					}),
				),
			);
			const actions = h('div', { class: 'console-row-actions' });
			actions.append(
				h(
					'button',
					{
						type: 'button',
						'data-action': 'edit-track',
						'data-id': track.id,
					},
					'编辑',
				),
				h(
					'button',
					{
						type: 'button',
						class: 'console-danger',
						'data-action': 'delete-track',
						'data-id': track.id,
					},
					'删除',
				),
				h(
					'button',
					{
						type: 'button',
						'data-action': 'add-to-playlist',
						'data-id': track.id,
					},
					'＋ 歌单',
				),
			);
			row.append(actions);
			list.append(row);
		}
		list.append(
			h('p', {
				class: 'console-empty',
				'data-filter-empty': 'tracks',
				hidden: true,
				text: '没有匹配的曲目。',
			}),
		);
		section.append(list);
		return section;
	}

	private renderBulkBar() {
		if (!this.selectedTracks.size) return null;
		const library = this.library as Library;
		const bar = h(
			'div',
			{ class: 'console-bulk' },
			h('strong', { text: `已选 ${this.selectedTracks.size} 首` }),
		);
		if (library.artists.length) {
			const select = h(
				'select',
				{ class: 'console-select', 'data-role': 'bulk-artist' },
				h('option', { value: '', text: '选择音乐人…' }),
				...library.artists
					.slice()
					.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
					.map((artist) =>
						h('option', { value: artist.id, text: artist.name }),
					),
			);
			bar.append(
				select,
				h(
					'button',
					{
						type: 'button',
						class: 'console-secondary',
						'data-action': 'bulk-assign',
					},
					'关联音乐人',
				),
			);
		} else {
			bar.append(
				h('button', {
					type: 'button',
					class: 'console-secondary',
					'data-action': 'show-artists',
					text: '先添加音乐人',
				}),
			);
		}
		if (library.playlists.length) {
			const select = h(
				'select',
				{ class: 'console-select', 'data-role': 'bulk-playlist' },
				h('option', { value: '', text: '选择歌单…' }),
				...library.playlists.map((playlist) =>
					h('option', { value: playlist.id, text: playlist.name }),
				),
			);
			bar.append(
				select,
				h(
					'button',
					{
						type: 'button',
						class: 'console-secondary',
						'data-action': 'bulk-add-playlist',
					},
					'加入歌单',
				),
			);
		}
		bar.append(
			h(
				'button',
				{
					type: 'button',
					class: 'console-link-button',
					'data-action': 'clear-selection',
				},
				'取消选择',
			),
		);
		return bar;
	}

	private renderArtists() {
		const library = this.library as Library;
		const counts = new Map<string, number>();
		for (const track of library.tracks)
			for (const id of track.artistIds)
				counts.set(id, (counts.get(id) ?? 0) + 1);
		const section = h('section', { class: 'console-section' });
		section.append(
			h(
				'div',
				{ class: 'console-section-head' },
				h(
					'div',
					{},
					h('p', { class: 'music-eyebrow', text: 'ARTISTS' }),
					h('h2', { text: `音乐人 · ${library.artists.length}` }),
					h('p', {
						class: 'console-section-copy',
						text: this.local
							? '导入或手动创建音乐人都会直接写入本地文件；导入歌曲时平台返回的音乐人仍会自动关联。'
							: '导入歌曲时平台返回的音乐人会自动建立并关联，但默认不占用封面墙。这里可以补充资料，或手动创建。',
					}),
				),
				h(
					'button',
					{
						type: 'button',
						class: 'console-primary',
						'data-action': 'new-artist',
					},
					'＋ 添加音乐人',
				),
			),
		);
		section.append(
			h('input', {
				type: 'search',
				class: 'console-search',
				placeholder: '搜索音乐人、别名或标签…',
				'aria-label': '搜索音乐人',
				'data-role': 'artist-search',
				value: this.artistSearch,
			}),
		);
		const list = h('div', { class: 'console-artist-list' });
		if (!library.artists.length)
			list.append(
				h('p', {
					class: 'console-empty',
					text: '还没有音乐人。导入歌手链接，或手动创建一个。',
				}),
			);
		for (const artist of library.artists
			.slice()
			.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))) {
			const row = h('article', {
				class: 'console-artist',
				'data-search': [
					artist.name,
					artist.aliases.join(' '),
					artist.tags.join(' '),
				]
					.join(' ')
					.toLowerCase(),
			});
			row.append(
				h(
					'div',
					{},
					h(
						'h3',
						{},
						h('a', { href: `/music/artists/${artist.id}` }, artist.name),
					),
					h('p', {
						class: 'console-muted',
						text:
							artist.aliases.length > 0
								? `别名：${artist.aliases.join('、')}`
								: artist.tags.join(' · ') || '还没有别名或标签。',
					}),
				),
				h(
					'div',
					{ class: 'console-artist-meta' },
					h('span', { text: `${counts.get(artist.id) ?? 0} 首关联曲目` }),
					h('span', {
						text: artist.collected ? '封面墙显示' : '资料页隐藏',
					}),
					h(
						'div',
						{ class: 'console-artist-actions' },
						h(
							'button',
							{
								type: 'button',
								class: 'console-small',
								'data-action': 'edit-artist',
								'data-id': artist.id,
							},
							'编辑资料',
						),
						h(
							'button',
							{
								type: 'button',
								class: 'console-small console-danger',
								'data-action': 'delete-artist',
								'data-id': artist.id,
							},
							'删除',
						),
					),
				),
			);
			list.append(row);
		}
		list.append(
			h('p', {
				class: 'console-empty',
				'data-filter-empty': 'artists',
				hidden: true,
				text: '没有匹配的音乐人。',
			}),
		);
		section.append(list);
		return section;
	}

	private renderImport() {
		const library = this.library as Library;
		const section = h('section', { class: 'console-section' });
		section.append(
			h(
				'div',
				{ class: 'console-section-head' },
				h(
					'div',
					{},
					h('p', { class: 'music-eyebrow', text: 'IMPORT' }),
					h('h2', { text: '把声音带进来。' }),
					h('p', {
						class: 'console-section-copy',
						text: this.local
							? '公开链接会由本机读取平台资料并直接写入；导入歌曲时会自动关联平台返回的音乐人；视频投稿者不会被自动当成音乐人。Apple Music 支持单曲、专辑和音乐人；YouTube 支持单个视频，配置 YOUTUBE_API_KEY 后可获得时长与完整资料。Spotify 需要在本机环境变量配置 SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET；2026 年后新建 App 无法读取公开歌单的曲目列表。'
							: '公开链接会由 Actions 读取平台资料。导入歌曲时会自动关联平台返回的音乐人；视频投稿者不会被自动当成音乐人。Apple Music 支持单曲、专辑和音乐人；YouTube 支持单个视频，配置 YOUTUBE_API_KEY 后可获得时长与完整资料。Spotify 需要仓库 Secrets 配置 SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET；2026 年后新建 App 无法读取公开歌单的曲目列表。',
					}),
				),
			),
		);
		const tracksForm = h('form', {
			class: 'console-panel',
			'data-form': 'import-tracks',
		});
		const newNameField = field(
			'新歌单名称',
			h('input', {
				type: 'text',
				'data-field': 'newName',
				placeholder: '例如：夜路',
			}),
		);
		newNameField.hidden = true;
		tracksForm.append(
			h('h3', { text: '歌曲 / 视频' }),
			h('p', {
				class: 'console-muted',
				text: '一行一个链接，也可以直接粘贴分享文案。最多 50 条；任意一条失败，整批都不会写入。',
			}),
			field(
				'平台链接',
				h('textarea', {
					rows: '5',
					'data-field': 'links',
					placeholder:
						'https://music.163.com/song?id=...\nhttps://open.spotify.com/track/...\nhttps://music.apple.com/us/album/...?i=...\nhttps://www.youtube.com/watch?v=...\nhttps://www.bilibili.com/video/BV...',
				}),
			),
			field(
				'放到哪里',
				h(
					'select',
					{ class: 'console-select', 'data-field': 'target' },
					h('option', { value: '', text: '只收藏，不加入歌单' }),
					...library.playlists.map((playlist) =>
						h('option', {
							value: playlist.id,
							text: `加入：${playlist.name}`,
						}),
					),
					h('option', { value: '__new', text: '新建一个歌单' }),
				),
			),
			newNameField,
			field(
				'标签',
				h('input', {
					type: 'text',
					'data-field': 'tags',
					placeholder: '可选，逗号分隔',
				}),
			),
			h(
				'button',
				{ type: 'submit', class: 'console-primary' },
				this.local ? '写入本地' : '生成导入请求',
			),
		);
		const singleForm = h('form', {
			class: 'console-panel',
			'data-form': 'import-single',
		});
		singleForm.append(
			h('h3', { text: '音乐人 / 专辑 / 歌单' }),
			h('p', {
				class: 'console-muted',
				text: '一次一个链接。导入音乐人时会保存资料；Bilibili 空间链接会按 UP 主保存；导入专辑或歌单时会保留当时的完整曲序。',
			}),
			field(
				'平台链接',
				h('input', {
					type: 'url',
					'data-field': 'url',
					placeholder: 'https://music.163.com/artist?id=...',
				}),
			),
			field(
				'标签',
				h('input', {
					type: 'text',
					'data-field': 'tags',
					placeholder: '可选，逗号分隔',
				}),
			),
			h(
				'button',
				{ type: 'submit', class: 'console-secondary' },
				this.local ? '写入本地' : '生成导入请求',
			),
		);
		section.append(tracksForm, singleForm);
		return section;
	}

	private onClick(event: MouseEvent) {
		const target = (event.target as Element).closest<HTMLElement>(
			'[data-action], [data-tab]',
		);
		if (!target) return;
		if (target.dataset.tab) {
			this.tab = target.dataset.tab as Tab;
			try {
				sessionStorage.setItem('music-console-tab', this.tab);
			} catch {
				// Ignore unavailable session storage.
			}
			this.render();
			return;
		}
		const action = target.dataset.action;
		const id = target.dataset.id;
		switch (action) {
			case 'retry-load':
				void this.load();
				break;
			case 'new-playlist':
				this.openPlaylistEditor();
				break;
			case 'edit-playlist':
				event.preventDefault();
				if (id) this.openPlaylistEditor(id);
				break;
			case 'close-dialog':
				this.dialog.close();
				break;
			case 'entry-up':
			case 'entry-down':
			case 'entry-remove': {
				if (!this.playlistDraft) break;
				const index = Number(target.dataset.index);
				const entries = this.playlistDraft.entries;
				if (!Number.isInteger(index) || index < 0 || index >= entries.length)
					break;
				if (action === 'entry-remove') entries.splice(index, 1);
				else {
					const next = action === 'entry-up' ? index - 1 : index + 1;
					if (next < 0 || next >= entries.length) break;
					[entries[index], entries[next]] = [entries[next], entries[index]];
				}
				this.renderPlaylistDialog();
				break;
			}
			case 'cover-picker-toggle':
				if (this.playlistDraft) {
					this.playlistDraft.coverPickerOpen =
						!this.playlistDraft.coverPickerOpen;
					this.renderPlaylistDialog();
				}
				break;
			case 'cover-picker-select': {
				const track = this.library?.tracks.find((entry) => entry.id === id);
				if (this.playlistDraft && track?.cover) {
					this.playlistDraft.cover = track.cover;
					this.playlistDraft.coverPickerOpen = false;
					this.playlistDraft.coverSearch = '';
					this.renderPlaylistDialog();
				}
				break;
			}
			case 'editor-add':
				if (this.playlistDraft && id) {
					this.playlistDraft.entries.push(id);
					this.renderPlaylistDialog();
				}
				break;
			case 'edit-track':
				if (id) this.openTrackEditor(id);
				break;
			case 'delete-track':
				if (id) this.openDeleteDialog('track', id);
				break;
			case 'edit-artist':
				if (id) this.openArtistEditor(id);
				break;
			case 'delete-artist':
				if (id) this.openDeleteDialog('artist', id);
				break;
			case 'add-artist-account': {
				const list = this.dialog.querySelector<HTMLElement>(
					'[data-role="artist-accounts"]',
				);
				if (!list) break;
				const row = artistAccountRow();
				list.append(row);
				row.querySelector<HTMLInputElement>('[data-account-url]')?.focus();
				break;
			}
			case 'remove-artist-account':
				target.closest('[data-artist-account]')?.remove();
				break;
			case 'add-to-playlist':
				if (id) this.openAddToPlaylist([id]);
				break;
			case 'confirm-add':
				if (id && this.pendingTracks.length) void this.confirmAdd(id);
				break;
			case 'show-unlinked':
				this.tab = 'tracks';
				this.trackFilter = 'unlinked';
				this.trackSearch = '';
				this.render();
				break;
			case 'show-artists':
				this.tab = 'artists';
				this.render();
				break;
			case 'clear-selection':
				this.selectedTracks.clear();
				this.render();
				break;
			case 'bulk-assign':
				void this.bulkAssign();
				break;
			case 'bulk-add-playlist':
				void this.bulkAddPlaylist();
				break;
			case 'new-artist':
				this.openArtistDialog();
				break;
			case 'close-request':
				this.requestPanel.hidden = true;
				break;
			case 'copy-request':
				void this.copyRequest();
				break;
		}
	}

	private onChange(event: Event) {
		const target = event.target;
		if (
			!(
				target instanceof HTMLInputElement ||
				target instanceof HTMLSelectElement
			)
		)
			return;
		if (
			target instanceof HTMLInputElement &&
			target.matches('[data-track-select]')
		) {
			const id = target.dataset.trackSelect;
			if (!id) return;
			if (target.checked) this.selectedTracks.add(id);
			else this.selectedTracks.delete(id);
			this.render();
			return;
		}
		if (target.matches('[data-role="track-filter"]')) {
			this.trackFilter = target.value as TrackFilter;
			this.applyTrackFilters();
			return;
		}
		if (target.matches('[data-field="target"]')) {
			const name = target
				.closest('form')
				?.querySelector<HTMLInputElement>('[data-field="newName"]');
			const wrap = name?.closest<HTMLElement>('.console-field');
			if (wrap) wrap.hidden = target.value !== '__new';
		}
	}

	private onInput(event: Event) {
		const target = event.target;
		if (
			!(
				target instanceof HTMLInputElement ||
				target instanceof HTMLTextAreaElement
			)
		)
			return;
		const field = target.dataset.field;
		if (
			this.playlistDraft &&
			this.dialog.open &&
			(field === 'name' ||
				field === 'description' ||
				field === 'tags' ||
				field === 'cover')
		)
			this.playlistDraft[field] = target.value;
		if (field === 'cover') {
			const preview = target
				.closest('form')
				?.querySelector<HTMLImageElement>('[data-cover-preview]');
			const cover = target.value.trim();
			if (preview) {
				preview.hidden = !cover;
				if (cover) preview.src = cover;
			}
		}
		const role = target.dataset.role;
		if (role === 'playlist-search') {
			this.playlistSearch = target.value;
			filterCards(this.body, 'playlists', target.value, '.console-card');
		} else if (role === 'track-search') {
			this.trackSearch = target.value;
			this.applyTrackFilters();
		} else if (role === 'artist-search') {
			this.artistSearch = target.value;
			filterCards(this.body, 'artists', target.value, '.console-artist');
		} else if (role === 'editor-search' && this.playlistDraft) {
			this.playlistDraft.search = target.value;
			filterRows(
				this.dialog,
				target.value,
				'[data-editor-track]',
				'[data-editor-empty]',
			);
		} else if (role === 'cover-picker-search' && this.playlistDraft) {
			this.playlistDraft.coverSearch = target.value;
			filterRows(
				this.dialog,
				target.value,
				'[data-cover-option]',
				'[data-cover-empty]',
			);
		} else if (role === 'artist-picker-search') {
			filterRows(
				this.dialog,
				target.value,
				'[data-artist-option]',
				'[data-artist-empty]',
			);
		}
	}

	private onSubmit(event: SubmitEvent) {
		const form = event.target;
		if (!(form instanceof HTMLFormElement)) return;
		event.preventDefault();
		switch (form.dataset.form) {
			case 'playlist-save':
				void this.savePlaylist(form);
				break;
			case 'track-save':
				void this.saveTrack(form);
				break;
			case 'import-tracks':
				void this.importTracks(form);
				break;
			case 'import-single':
				void this.importSingle(form);
				break;
			case 'artist-import':
				void this.importArtist(form);
				break;
			case 'artist-create':
				void this.createArtist(form);
				break;
			case 'artist-save':
				void this.saveArtist(form);
				break;
			case 'delete-confirm':
				void this.confirmDelete();
				break;
		}
	}

	private openPlaylistEditor(id?: string) {
		const playlist = id
			? this.library?.playlists.find((entry) => entry.id === id)
			: undefined;
		if (id && !playlist) {
			this.showToast('找不到这个歌单，请刷新页面。');
			return;
		}
		this.playlistDraft = {
			id: playlist?.id,
			name: playlist?.name ?? '',
			description: playlist?.description ?? '',
			tags: playlist?.tags.join(', ') ?? '',
			cover: playlist?.cover ?? '',
			coverPickerOpen: false,
			coverSearch: '',
			entries: playlist?.entries.map((entry) => entry.trackId) ?? [],
			search: '',
			localRequestId: playlist ? undefined : newRequestId(),
		};
		this.renderPlaylistDialog();
		if (!this.dialog.open) this.dialog.showModal();
	}

	private renderPlaylistDialog() {
		const draft = this.playlistDraft;
		const library = this.library;
		if (!draft || !library) return;
		const scrollTop = this.dialog.open
			? (this.dialog.querySelector<HTMLElement>('.console-dialog-form')
					?.scrollTop ?? 0)
			: 0;
		const tracks = new Map(library.tracks.map((track) => [track.id, track]));
		const artistNames = new Map(
			library.artists.map((artist) => [artist.id, artist.name]),
		);
		const form = h('form', {
			class: 'console-dialog-form',
			'data-form': 'playlist-save',
		});
		form.append(
			this.dialogHead(
				draft.id ? 'EDIT PLAYLIST' : 'NEW PLAYLIST',
				draft.id ? '编辑歌单' : '新建歌单',
			),
			h(
				'div',
				{ class: 'console-form-grid' },
				field(
					'名称',
					h('input', {
						type: 'text',
						'data-field': 'name',
						value: draft.name,
						required: true,
						maxlength: '300',
					}),
				),
				field(
					'标签',
					h('input', {
						type: 'text',
						'data-field': 'tags',
						value: draft.tags,
						placeholder: '逗号分隔',
					}),
				),
				field(
					'说明',
					h('textarea', {
						rows: '3',
						'data-field': 'description',
						value: draft.description,
						placeholder: '这组歌想留下什么？',
					}),
					'wide',
				),
				coverField(draft.cover),
				this.renderPlaylistCoverPicker(draft, library),
			),
		);
		const builder = h('div', { class: 'console-builder' });
		const current = h('section', { class: 'console-builder-column' });
		current.append(
			h(
				'h3',
				{},
				'当前曲序 ',
				h('span', {
					class: 'console-count',
					text: String(draft.entries.length),
				}),
			),
		);
		const order = h('ol', { class: 'console-order' });
		if (!draft.entries.length)
			order.append(
				h('li', {
					class: 'console-empty',
					text: '还没有曲目。从下面的曲目库挑几首加进来。',
				}),
			);
		draft.entries.forEach((trackId, index) => {
			const track = tracks.get(trackId);
			const names = track?.artistIds
				.map((artistId) => artistNames.get(artistId))
				.filter(Boolean)
				.join('、');
			const row = h('li', { class: 'console-order-row' });
			row.append(
				h('span', {
					class: 'console-order-number',
					text: String(index + 1).padStart(2, '0'),
				}),
				h(
					'div',
					{ class: 'console-order-main' },
					h('strong', { text: track?.name ?? `未知曲目 ${trackId}` }),
					h('small', {
						text:
							names || (track?.mediaType === 'video' ? '视频' : '未关联音乐人'),
					}),
				),
				h(
					'div',
					{ class: 'console-order-actions' },
					h(
						'button',
						{
							type: 'button',
							'data-action': 'entry-up',
							'data-index': String(index),
							'aria-label': '上移',
							disabled: index === 0,
						},
						'↑',
					),
					h(
						'button',
						{
							type: 'button',
							'data-action': 'entry-down',
							'data-index': String(index),
							'aria-label': '下移',
							disabled: index === draft.entries.length - 1,
						},
						'↓',
					),
					h(
						'button',
						{
							type: 'button',
							'data-action': 'entry-remove',
							'data-index': String(index),
							'aria-label': '移出歌单',
						},
						'×',
					),
				),
			);
			order.append(row);
		});
		current.append(order);
		const available = h('section', { class: 'console-builder-column' });
		available.append(
			h('h3', { text: '添加曲目' }),
			h('input', {
				type: 'search',
				class: 'console-search',
				placeholder: '搜索曲目或音乐人…',
				'aria-label': '搜索可添加的曲目',
				'data-role': 'editor-search',
				value: draft.search,
			}),
		);
		const picker = h('div', { class: 'console-picker' });
		const candidates = library.tracks
			.filter((track) => !draft.entries.includes(track.id))
			.slice()
			.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
		for (const track of candidates) {
			const names = track.artistIds
				.map((artistId) => artistNames.get(artistId))
				.filter(Boolean)
				.join('、');
			picker.append(
				h(
					'div',
					{
						class: 'console-picker-row',
						'data-editor-track': track.id,
						'data-search': [
							track.name,
							names,
							track.tags.join(' '),
							track.video?.uploader.name ?? '',
						]
							.join(' ')
							.toLowerCase(),
					},
					h(
						'div',
						{},
						h('strong', { text: track.name }),
						h('small', {
							text:
								track.mediaType === 'video'
									? `视频 · ${track.video?.uploader.name ?? ''}`
									: names || '未关联音乐人',
						}),
					),
					h(
						'button',
						{
							type: 'button',
							class: 'console-small',
							'data-action': 'editor-add',
							'data-id': track.id,
						},
						'加入',
					),
				),
			);
		}
		picker.append(
			h('p', {
				class: 'console-empty',
				'data-editor-empty': 'true',
				hidden: candidates.length > 0,
				text: candidates.length ? '没有匹配的曲目。' : '没有可添加的曲目。',
			}),
		);
		available.append(picker);
		builder.append(current, available);
		form.append(
			builder,
			h(
				'div',
				{ class: 'console-dialog-actions' },
				h(
					'button',
					{
						type: 'button',
						class: 'console-secondary',
						'data-action': 'close-dialog',
					},
					'取消',
				),
				h(
					'button',
					{ type: 'submit', class: 'console-primary' },
					this.local
						? draft.id
							? '保存到本地'
							: '创建到本地'
						: draft.id
							? '生成保存请求'
							: '生成新建请求',
				),
			),
		);
		this.dialog.replaceChildren(form);
		this.dialog.className = 'console-dialog console-dialog-wide';
		if (!this.dialog.open) this.dialog.showModal();
		if (draft.search)
			filterRows(
				this.dialog,
				draft.search,
				'[data-editor-track]',
				'[data-editor-empty]',
			);
		if (draft.coverPickerOpen && draft.coverSearch)
			filterRows(
				this.dialog,
				draft.coverSearch,
				'[data-cover-option]',
				'[data-cover-empty]',
			);
		form.scrollTop = scrollTop;
	}

	private renderPlaylistCoverPicker(draft: PlaylistDraft, library: Library) {
		const picker = h('div', {
			class: 'console-cover-picker wide',
		});
		const toggle = h(
			'button',
			{
				type: 'button',
				class: 'console-secondary',
				'data-action': 'cover-picker-toggle',
			},
			draft.coverPickerOpen ? '收起歌曲封面' : '从歌曲封面选择',
		);
		picker.append(toggle);
		if (!draft.coverPickerOpen) return picker;

		const artistNames = new Map(
			library.artists.map((artist) => [artist.id, artist.name]),
		);
		const currentIds = new Set(draft.entries);
		const candidates = library.tracks
			.filter((track): track is Track & { cover: string } =>
				Boolean(track.cover),
			)
			.slice()
			.sort((a, b) => {
				const currentSort =
					Number(currentIds.has(b.id)) - Number(currentIds.has(a.id));
				return currentSort || a.name.localeCompare(b.name, 'zh-CN');
			});
		const intro = h('p', {
			class: 'console-muted',
			text: '优先显示当前歌单的歌曲，也可以从其他已有封面的曲目中选择。',
		});
		const search = h('input', {
			type: 'search',
			class: 'console-search',
			placeholder: '搜索歌曲或音乐人…',
			'aria-label': '搜索歌曲封面',
			'data-role': 'cover-picker-search',
			value: draft.coverSearch,
		});
		const list = h('div', { class: 'console-cover-picker-list' });
		for (const track of candidates) {
			const names = track.artistIds
				.map((artistId) => artistNames.get(artistId))
				.filter(Boolean)
				.join('、');
			const row = h('div', {
				class: `console-cover-option${track.cover === draft.cover ? ' is-selected' : ''}`,
				'data-cover-option': track.id,
				'data-search': [track.name, names, track.video?.uploader.name ?? '']
					.join(' ')
					.toLowerCase(),
			});
			row.append(
				h('img', {
					class: 'console-cover-option-image',
					src: track.cover,
					alt: '',
					loading: 'lazy',
					referrerpolicy: 'no-referrer',
				}),
				h(
					'div',
					{ class: 'console-cover-option-main' },
					h('strong', { text: track.name }),
					h('small', {
						text: `${currentIds.has(track.id) ? '歌单曲目' : '曲库曲目'} · ${names || (track.mediaType === 'video' ? '视频' : '未关联音乐人')}`,
					}),
				),
				h(
					'button',
					{
						type: 'button',
						class: 'console-small',
						'data-action': 'cover-picker-select',
						'data-id': track.id,
					},
					track.cover === draft.cover ? '已选择' : '使用',
				),
			);
			list.append(row);
		}
		list.append(
			h('p', {
				class: 'console-empty',
				'data-cover-empty': 'true',
				hidden: candidates.length > 0,
				text: candidates.length
					? '没有匹配的歌曲封面。'
					: '曲库里还没有可用的歌曲封面。',
			}),
		);
		picker.append(intro, search, list);
		return picker;
	}

	private dialogHead(kicker: string, title: string) {
		return h(
			'header',
			{ class: 'console-dialog-head' },
			h(
				'div',
				{},
				h('p', { class: 'music-eyebrow', text: kicker }),
				h('h2', { text: title }),
			),
			h(
				'button',
				{
					type: 'button',
					class: 'console-dialog-close',
					'data-action': 'close-dialog',
					'aria-label': '关闭',
				},
				'×',
			),
		);
	}

	private openTrackEditor(id: string) {
		const track = this.library?.tracks.find((entry) => entry.id === id);
		if (!track) return;
		this.trackDraft = {
			id,
			name: track.name,
			note: track.note,
			tags: track.tags.join(', '),
			artistIds: new Set(track.artistIds),
			collected: track.collected,
			links: Object.fromEntries(
				platforms.map((platform) => [
					platform.key,
					track.links[platform.key]?.url ?? '',
				]),
			) as Record<Platform, string>,
		};
		this.renderTrackDialog();
	}

	private renderTrackDialog() {
		const draft = this.trackDraft;
		const library = this.library;
		if (!draft || !library) return;
		const track = library.tracks.find((entry) => entry.id === draft.id);
		const form = h('form', {
			class: 'console-dialog-form',
			'data-form': 'track-save',
		});
		form.append(this.dialogHead('EDIT TRACK', track?.name ?? '编辑曲目'));
		const grid = h('div', { class: 'console-form-grid' });
		grid.append(
			field(
				'名称',
				h('input', {
					type: 'text',
					'data-field': 'name',
					value: draft.name,
					required: true,
					maxlength: '300',
				}),
			),
			field(
				'标签',
				h('input', {
					type: 'text',
					'data-field': 'tags',
					value: draft.tags,
					placeholder: '逗号分隔',
				}),
			),
			field(
				'备注',
				h('textarea', {
					rows: '3',
					'data-field': 'note',
					value: draft.note,
					placeholder: '只属于你的说明，会公开展示。',
				}),
				'wide',
			),
		);
		form.append(grid);
		form.append(
			h(
				'label',
				{ class: 'console-check-line' },
				h('input', {
					type: 'checkbox',
					'data-field': 'collected',
					checked: draft.collected,
				}),
				'在收藏封面墙显示',
			),
		);
		form.append(
			h('h3', { class: 'console-form-title', text: '关联音乐人' }),
			h('p', {
				class: 'console-muted',
				text:
					track?.mediaType === 'video'
						? '视频可以手动关联到已有音乐人；Bilibili 投稿者不会被自动视为音乐人。'
						: '导入时已自动关联平台音乐人。这里可以补充、移除或修正。',
			}),
		);
		const artistPicker = h('div', { class: 'console-artist-picker' });
		const search = h('input', {
			type: 'search',
			class: 'console-search',
			placeholder: '搜索音乐人…',
			'aria-label': '搜索要关联的音乐人',
			'data-role': 'artist-picker-search',
		});
		form.append(search);
		for (const artist of library.artists
			.slice()
			.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))) {
			const label = h('label', {
				class: 'console-check-line console-artist-option',
				'data-artist-option': artist.id,
				'data-search': [artist.name, ...artist.aliases].join(' ').toLowerCase(),
			});
			const checkbox = h('input', {
				type: 'checkbox',
				'data-artist-id': artist.id,
				checked: draft.artistIds.has(artist.id),
			});
			checkbox.addEventListener('change', () => {
				if (checkbox.checked) draft.artistIds.add(artist.id);
				else draft.artistIds.delete(artist.id);
			});
			label.append(checkbox, artist.name);
			artistPicker.append(label);
		}
		artistPicker.append(
			h('p', {
				class: 'console-empty',
				'data-artist-empty': 'true',
				hidden: library.artists.length > 0,
				text:
					library.artists.length > 0
						? '没有匹配的音乐人。'
						: '还没有音乐人，请先到“音乐人”页添加。',
			}),
		);
		form.append(artistPicker);
		form.append(
			h('h3', { class: 'console-form-title', text: '平台入口' }),
			h('p', {
				class: 'console-muted',
				text: '只保存跳转链接，不下载音视频。留空会移除对应入口。',
			}),
		);
		const linkGrid = h('div', { class: 'console-form-grid' });
		for (const platform of platforms) {
			linkGrid.append(
				field(
					platform.label,
					h('input', {
						type: 'url',
						'data-link': platform.key,
						value: draft.links[platform.key],
						placeholder: 'https://…',
					}),
				),
			);
		}
		form.append(
			linkGrid,
			h(
				'div',
				{ class: 'console-dialog-actions' },
				h(
					'button',
					{
						type: 'button',
						class: 'console-secondary',
						'data-action': 'close-dialog',
					},
					'取消',
				),
				h(
					'button',
					{ type: 'submit', class: 'console-primary' },
					this.local ? '保存到本地' : '生成保存请求',
				),
			),
		);
		this.dialog.replaceChildren(form);
		this.dialog.className = 'console-dialog console-dialog-wide';
		if (!this.dialog.open) this.dialog.showModal();
	}

	private openAddToPlaylist(trackIds: string[]) {
		const library = this.library;
		if (!library) return;
		this.pendingTracks = trackIds;
		const form = h('div', { class: 'console-dialog-form' });
		form.append(
			this.dialogHead('ADD TO PLAYLIST', '加入歌单'),
			h('p', {
				class: 'console-muted',
				text: `将 ${trackIds.length} 首曲目加入：`,
			}),
		);
		const list = h('div', { class: 'console-picker' });
		for (const playlist of library.playlists) {
			list.append(
				h(
					'div',
					{ class: 'console-picker-row' },
					h(
						'div',
						{},
						h('strong', { text: playlist.name }),
						h('small', { text: `${playlist.entries.length} 首` }),
					),
					h(
						'button',
						{
							type: 'button',
							class: 'console-small',
							'data-action': 'confirm-add',
							'data-id': playlist.id,
						},
						'加入',
					),
				),
			);
		}
		if (!library.playlists.length)
			list.append(
				h('p', {
					class: 'console-empty',
					text: '还没有歌单。先到“歌单”页新建一个。',
				}),
			);
		form.append(
			list,
			h(
				'div',
				{ class: 'console-dialog-actions' },
				h(
					'button',
					{
						type: 'button',
						class: 'console-secondary',
						'data-action': 'close-dialog',
					},
					'取消',
				),
			),
		);
		this.dialog.replaceChildren(form);
		this.dialog.className = 'console-dialog';
		if (!this.dialog.open) this.dialog.showModal();
	}

	private openArtistDialog() {
		this.artistRequestId = newRequestId();
		const form = h('div', { class: 'console-dialog-form' });
		form.append(
			this.dialogHead('ADD ARTIST', '添加音乐人'),
			h('h3', { class: 'console-form-title', text: '从平台导入' }),
			h('p', {
				class: 'console-muted',
				text: '支持网易云、QQ 音乐的歌手链接、Bilibili 空间链接，以及 Apple Music 音乐人和 YouTube 频道链接。平台资料会自动读取。',
			}),
		);
		const importForm = h('form', {
			class: 'console-inline-form',
			'data-form': 'artist-import',
		});
		importForm.append(
			field(
				'歌手链接',
				h('input', {
					type: 'url',
					'data-field': 'url',
					placeholder: 'https://music.163.com/artist?id=...',
				}),
			),
			field(
				'标签',
				h('input', {
					type: 'text',
					'data-field': 'tags',
					placeholder: '可选，逗号分隔',
				}),
			),
			h(
				'button',
				{ type: 'submit', class: 'console-primary' },
				this.local ? '写入本地' : '生成导入请求',
			),
		);
		const createForm = h('form', {
			class: 'console-inline-form',
			'data-form': 'artist-create',
		});
		createForm.append(
			h('h3', { class: 'console-form-title', text: '手动创建' }),
			h('p', {
				class: 'console-muted',
				text: '用于平台没有、或你只想保留名字的音乐人。之后可以在曲目编辑里关联。',
			}),
			field(
				'名称',
				h('input', {
					type: 'text',
					'data-field': 'name',
					placeholder: '音乐人名称',
					required: true,
					maxlength: '300',
				}),
			),
			field(
				'别名',
				h('input', {
					type: 'text',
					'data-field': 'aliases',
					placeholder: '可选，逗号分隔',
				}),
			),
			field(
				'说明',
				h('textarea', {
					rows: '2',
					'data-field': 'description',
					placeholder: '可选',
				}),
			),
			field(
				'标签',
				h('input', {
					type: 'text',
					'data-field': 'tags',
					placeholder: '可选，逗号分隔',
				}),
			),
			h(
				'button',
				{ type: 'submit', class: 'console-secondary' },
				this.local ? '创建到本地' : '生成创建请求',
			),
		);
		form.append(
			importForm,
			h('hr', { class: 'console-divider' }),
			createForm,
			h(
				'div',
				{ class: 'console-dialog-actions' },
				h(
					'button',
					{
						type: 'button',
						class: 'console-secondary',
						'data-action': 'close-dialog',
					},
					'取消',
				),
			),
		);
		this.dialog.replaceChildren(form);
		this.dialog.className = 'console-dialog';
		if (!this.dialog.open) this.dialog.showModal();
	}

	private openArtistEditor(id: string) {
		const artist = this.library?.artists.find((entry) => entry.id === id);
		if (!artist) {
			this.showToast('找不到这个音乐人，请刷新页面。');
			return;
		}
		this.artistDraft = {
			id,
			name: artist.name,
			aliases: artist.aliases.join(', '),
			description: artist.description,
			tags: artist.tags.join(', '),
			cover: artist.cover ?? '',
			collected: artist.collected,
			accounts: (artist.accounts ?? [])
				.filter(
					(account) =>
						!artist.source ||
						account.platform !== artist.source.platform ||
						account.id !== artist.source.id,
				)
				.map((account) => ({
					platform: account.platform,
					url: account.url,
					name: account.name,
					importedAt: account.importedAt,
				})),
		};
		this.renderArtistDialog();
	}

	private renderArtistDialog() {
		const draft = this.artistDraft;
		if (!draft) return;
		const form = h('form', {
			class: 'console-dialog-form',
			'data-form': 'artist-save',
		});
		form.append(this.dialogHead('EDIT ARTIST', '编辑音乐人'));
		const grid = h('div', { class: 'console-form-grid' });
		grid.append(
			field(
				'名称',
				h('input', {
					type: 'text',
					'data-field': 'name',
					value: draft.name,
					required: true,
					maxlength: '300',
				}),
			),
			field(
				'别名',
				h('input', {
					type: 'text',
					'data-field': 'aliases',
					value: draft.aliases,
					placeholder: '逗号分隔',
				}),
			),
			field(
				'说明',
				h('textarea', {
					rows: '3',
					'data-field': 'description',
					value: draft.description,
					placeholder: '可选',
				}),
				'wide',
			),
			field(
				'标签',
				h('input', {
					type: 'text',
					'data-field': 'tags',
					value: draft.tags,
					placeholder: '逗号分隔',
				}),
			),
			coverField(draft.cover),
		);
		const artist = this.library?.artists.find((entry) => entry.id === draft.id);
		const accountList = h(
			'div',
			{ class: 'console-account-list', 'data-role': 'artist-accounts' },
			...draft.accounts.map((account) => artistAccountRow(account)),
		);
		const accounts = h(
			'section',
			{ class: 'console-accounts' },
			h(
				'div',
				{ class: 'console-accounts-head' },
				h('span', { text: '平台主页' }),
				h(
					'button',
					{
						type: 'button',
						class: 'console-small',
						'data-action': 'add-artist-account',
					},
					'＋ 添加平台链接',
				),
			),
			artist?.source
				? h(
						'p',
						{ class: 'console-account-source' },
						'来源平台：',
						h(
							'a',
							{
								href: artist.source.url,
								target: '_blank',
								rel: 'noopener noreferrer',
							},
							`${sourceLabel(artist.source)} ↗`,
						),
					)
				: null,
			h('p', {
				class: 'console-account-note',
				text: '来源平台会自动显示。这里可以补充网易云、QQ 音乐、酷狗、Spotify 或 Bilibili 的额外主页链接。',
			}),
			accountList,
		);
		form.append(
			grid,
			accounts,
			h(
				'label',
				{ class: 'console-check-line' },
				h('input', {
					type: 'checkbox',
					'data-field': 'collected',
					checked: draft.collected,
				}),
				'在收藏封面墙显示',
			),
			h(
				'div',
				{ class: 'console-dialog-actions' },
				h(
					'button',
					{
						type: 'button',
						class: 'console-secondary',
						'data-action': 'close-dialog',
					},
					'取消',
				),
				h(
					'button',
					{ type: 'submit', class: 'console-primary' },
					this.local ? '保存到本地' : '生成保存请求',
				),
			),
		);
		this.dialog.replaceChildren(form);
		this.dialog.className = 'console-dialog';
		if (!this.dialog.open) this.dialog.showModal();
	}

	private async saveArtist(form: HTMLFormElement) {
		const draft = this.artistDraft;
		if (!draft) return;
		const value = (name: string) =>
			form
				.querySelector<HTMLInputElement | HTMLTextAreaElement>(
					`[data-field="${name}"]`,
				)
				?.value.trim() ?? '';
		const name = value('name');
		if (!name) {
			this.showToast('请填写音乐人名称。');
			return;
		}
		const accounts: Record<string, unknown>[] = [];
		const seen = new Set<string>();
		for (const row of form.querySelectorAll<HTMLElement>(
			'[data-artist-account]',
		)) {
			const platform = row.querySelector<HTMLSelectElement>(
				'[data-account-platform]',
			)?.value as ArtistPlatform;
			const url =
				row
					.querySelector<HTMLInputElement>('[data-account-url]')
					?.value.trim() ?? '';
			if (!url) {
				this.showToast('请填写平台主页链接，或移除空白平台。');
				return;
			}
			const label =
				artistPlatforms.find((entry) => entry.key === platform)?.label ??
				platform;
			const id = artistAccountIdFromUrl(platform, url);
			if (!id) {
				this.showToast(`无法识别${label}主页链接，请检查 URL。`, 5000);
				return;
			}
			const key = `${platform}:${id}`;
			if (seen.has(key)) {
				this.showToast('同一个平台链接不能重复添加。');
				return;
			}
			seen.add(key);
			const accountName =
				row
					.querySelector<HTMLInputElement>('[data-account-name]')
					?.value.trim() ?? '';
			const importedAt = row.dataset.importedAt;
			accounts.push({
				platform,
				id,
				url,
				...(accountName ? { name: accountName } : {}),
				...(importedAt ? { importedAt } : {}),
			});
		}
		const saved = await this.finishRequest(
			{
				operation: 'edit',
				target: `artist:${draft.id}`,
				name,
				aliases: parseTags(value('aliases')),
				description: value('description'),
				tags: parseTags(value('tags')),
				cover: value('cover'),
				collected:
					form.querySelector<HTMLInputElement>('[data-field="collected"]')
						?.checked ?? draft.collected,
				accounts,
			},
			`[Music] 编辑音乐人 · ${name}`,
			`保存音乐人《${name}》的照片、平台链接和资料。`,
		);
		if (saved) this.dialog.close();
	}

	private async savePlaylist(form: HTMLFormElement) {
		const draft = this.playlistDraft;
		if (!draft) return;
		const value = (name: string) =>
			form
				.querySelector<HTMLInputElement | HTMLTextAreaElement>(
					`[data-field="${name}"]`,
				)
				?.value.trim() ?? '';
		const name = value('name');
		if (!name) {
			this.showToast('请填写歌单名称。');
			return;
		}
		const request = draft.id
			? {
					operation: 'update-playlist',
					target: `playlist:${draft.id}`,
					name,
					description: value('description'),
					tags: parseTags(value('tags')),
					cover: value('cover'),
					trackIds: draft.entries,
				}
			: {
					operation: 'create-playlist',
					name,
					description: value('description'),
					tags: parseTags(value('tags')),
					cover: value('cover'),
					trackIds: draft.entries,
				};
		const saved = await this.finishRequest(
			request,
			`[Music] ${draft.id ? '更新歌单' : '新建歌单'} · ${name}`,
			`${draft.id ? '保存' : '创建'}《${name}》，共 ${draft.entries.length} 首曲目。`,
			draft.id ? undefined : draft.localRequestId,
		);
		if (saved) this.dialog.close();
	}

	private async saveTrack(form: HTMLFormElement) {
		const draft = this.trackDraft;
		if (!draft) return;
		const value = (name: string) =>
			form
				.querySelector<HTMLInputElement | HTMLTextAreaElement>(
					`[data-field="${name}"]`,
				)
				?.value.trim() ?? '';
		const name = value('name');
		if (!name) {
			this.showToast('请填写曲目名称。');
			return;
		}
		const links: Record<string, string | null> = {};
		for (const platform of platforms) {
			const input = form.querySelector<HTMLInputElement>(
				`[data-link="${platform.key}"]`,
			);
			if (!input) continue;
			const next = input.value.trim();
			const previous = draft.links[platform.key];
			if (next === previous) continue;
			links[platform.key] = next || null;
		}
		const request: Record<string, unknown> = {
			operation: 'edit',
			target: `track:${draft.id}`,
			name,
			note: value('note'),
			tags: parseTags(value('tags')),
			artistIds: [...draft.artistIds],
			collected:
				form.querySelector<HTMLInputElement>('[data-field="collected"]')
					?.checked ?? draft.collected,
		};
		if (Object.keys(links).length) request.links = links;
		const saved = await this.finishRequest(
			request,
			`[Music] 编辑曲目 · ${name}`,
			`保存《${name}》的资料、音乐人关联和平台入口。`,
		);
		if (saved) this.dialog.close();
	}

	private async importTracks(form: HTMLFormElement) {
		const links =
			form
				.querySelector<HTMLTextAreaElement>('[data-field="links"]')
				?.value.trim() ?? '';
		if (!links) {
			this.showToast('请先粘贴至少一个链接。');
			return;
		}
		const linkCount = links.match(/https?:\/\//g)?.length ?? 0;
		if (!linkCount) {
			this.showToast('没有识别到链接，请粘贴完整的 https:// 地址。');
			return;
		}
		if (linkCount > 50) {
			this.showToast('一次最多导入 50 个链接。');
			return;
		}
		const target =
			form.querySelector<HTMLSelectElement>('[data-field="target"]')?.value ??
			'';
		const newName =
			form
				.querySelector<HTMLInputElement>('[data-field="newName"]')
				?.value.trim() ?? '';
		if (target === '__new' && !newName) {
			this.showToast('请填写新歌单名称。');
			return;
		}
		const tags = parseTags(
			form.querySelector<HTMLInputElement>('[data-field="tags"]')?.value ?? '',
		);
		const request: Record<string, unknown> = {
			operation: 'import-batch',
			url: links,
		};
		if (target === '__new') request.name = newName;
		else if (target) request.targetPlaylist = target;
		if (tags.length) request.tags = tags;
		let requestId: string | undefined;
		if (target === '__new') {
			requestId = form.dataset.localRequestId;
			if (!requestId) {
				requestId = newRequestId();
				form.dataset.localRequestId = requestId;
			}
		}
		await this.finishRequest(
			request,
			'[Music] 导入歌曲或视频',
			target === '__new'
				? `导入链接，并新建《${newName}》。`
				: target
					? '导入链接并加入所选歌单。'
					: '导入链接，只收藏到曲目库。',
			requestId,
		);
	}

	private async importSingle(form: HTMLFormElement) {
		const url =
			form
				.querySelector<HTMLInputElement>('[data-field="url"]')
				?.value.trim() ?? '';
		if (!url) {
			this.showToast('请粘贴平台链接。');
			return;
		}
		const tags = parseTags(
			form.querySelector<HTMLInputElement>('[data-field="tags"]')?.value ?? '',
		);
		await this.finishRequest(
			{ operation: 'import', url, ...(tags.length ? { tags } : {}) },
			'[Music] 导入音乐人、专辑或歌单',
			'读取平台公开资料，并保存为独立收藏。',
		);
	}

	private async importArtist(form: HTMLFormElement) {
		const url =
			form
				.querySelector<HTMLInputElement>('[data-field="url"]')
				?.value.trim() ?? '';
		if (!url) {
			this.showToast('请粘贴歌手链接。');
			return;
		}
		const tags = parseTags(
			form.querySelector<HTMLInputElement>('[data-field="tags"]')?.value ?? '',
		);
		const saved = await this.finishRequest(
			{ operation: 'import', url, ...(tags.length ? { tags } : {}) },
			'[Music] 导入音乐人',
			'读取平台公开资料，并保存音乐人。',
		);
		if (saved) this.dialog.close();
	}

	private async createArtist(form: HTMLFormElement) {
		const name =
			form
				.querySelector<HTMLInputElement>('[data-field="name"]')
				?.value.trim() ?? '';
		if (!name) {
			this.showToast('请填写音乐人名称。');
			return;
		}
		const description =
			form
				.querySelector<HTMLTextAreaElement>('[data-field="description"]')
				?.value.trim() ?? '';
		const tags = parseTags(
			form.querySelector<HTMLInputElement>('[data-field="tags"]')?.value ?? '',
		);
		const aliases = parseTags(
			form.querySelector<HTMLInputElement>('[data-field="aliases"]')?.value ??
				'',
		);
		const request: Record<string, unknown> = {
			operation: 'create-artist',
			name,
		};
		if (description) request.description = description;
		if (tags.length) request.tags = tags;
		if (aliases.length) request.aliases = aliases;
		const saved = await this.finishRequest(
			request,
			`[Music] 新建音乐人 · ${name}`,
			`手动创建音乐人资料《${name}》。`,
			this.artistRequestId,
		);
		if (saved) this.dialog.close();
	}

	private async confirmAdd(id: string) {
		const playlist = this.library?.playlists.find((entry) => entry.id === id);
		const saved = await this.finishRequest(
			{
				operation: 'add-tracks',
				target: `playlist:${id}`,
				trackIds: this.pendingTracks,
			},
			`[Music] 加入歌单 · ${playlist?.name ?? '歌单'}`,
			`把 ${this.pendingTracks.length} 首曲目加入《${playlist?.name ?? '歌单'}》。`,
		);
		if (saved) this.dialog.close();
	}

	private async bulkAssign() {
		const artistId =
			this.body.querySelector<HTMLSelectElement>('[data-role="bulk-artist"]')
				?.value ?? '';
		if (!artistId) {
			this.showToast('请先选择音乐人。');
			return;
		}
		const artist = this.library?.artists.find((entry) => entry.id === artistId);
		await this.finishRequest(
			{
				operation: 'assign-artists',
				trackIds: [...this.selectedTracks],
				artistIds: [artistId],
			},
			`[Music] 关联音乐人 · ${artist?.name ?? artistId}`,
			`为 ${this.selectedTracks.size} 首曲目补充音乐人《${artist?.name ?? artistId}》。`,
		);
	}

	private async bulkAddPlaylist() {
		const playlistId =
			this.body.querySelector<HTMLSelectElement>('[data-role="bulk-playlist"]')
				?.value ?? '';
		if (!playlistId) {
			this.showToast('请先选择歌单。');
			return;
		}
		const playlist = this.library?.playlists.find(
			(entry) => entry.id === playlistId,
		);
		await this.finishRequest(
			{
				operation: 'add-tracks',
				target: `playlist:${playlistId}`,
				trackIds: [...this.selectedTracks],
			},
			`[Music] 加入歌单 · ${playlist?.name ?? '歌单'}`,
			`把 ${this.selectedTracks.size} 首曲目加入《${playlist?.name ?? '歌单'}》。`,
		);
	}

	private openDeleteDialog(kind: 'artist' | 'track', id: string) {
		const entity =
			kind === 'artist'
				? this.library?.artists.find((entry) => entry.id === id)
				: this.library?.tracks.find((entry) => entry.id === id);
		if (!entity) return;
		const label = kind === 'artist' ? '音乐人' : '曲目';
		const warning =
			kind === 'artist'
				? `《${entity.name}》会从曲目和专辑的关联中移除，但曲目和专辑本身会保留。`
				: `《${entity.name}》会从歌单、专辑和视频关联中移除，曲目本身会永久删除。`;
		const form = h('form', {
			class: 'console-dialog-form',
			'data-form': 'delete-confirm',
		});
		form.append(
			this.dialogHead('CONFIRM DELETE', `删除${label}`),
			h(
				'div',
				{ class: 'console-confirm' },
				h('p', {
					class: 'console-confirm-lead',
					text: `确定要删除${label}《${entity.name}》吗？`,
				}),
				h('p', { class: 'console-confirm-warning', text: warning }),
				h('p', {
					class: 'console-confirm-note',
					text: '此操作无法撤销。',
				}),
			),
			h(
				'div',
				{ class: 'console-dialog-actions' },
				h(
					'button',
					{
						type: 'button',
						class: 'console-secondary',
						'data-action': 'close-dialog',
					},
					'取消',
				),
				h(
					'button',
					{ type: 'submit', class: 'console-confirm-delete' },
					'确认删除',
				),
			),
		);
		this.deleteDraft = { kind, id, name: entity.name, warning };
		this.dialog.replaceChildren(form);
		this.dialog.className = 'console-dialog';
		if (!this.dialog.open) this.dialog.showModal();
	}

	private async confirmDelete() {
		const draft = this.deleteDraft;
		if (!draft) return;
		const label = draft.kind === 'artist' ? '音乐人' : '曲目';
		const saved = await this.finishRequest(
			{
				operation: 'delete',
				target: `${draft.kind}:${draft.id}`,
			},
			`[Music] 删除${label} · ${draft.name}`,
			draft.warning,
		);
		if (saved) this.dialog.close();
	}

	private async finishRequest(
		request: Record<string, unknown>,
		title: string,
		summary: string,
		requestId?: string,
	): Promise<boolean> {
		if (this.local) return this.applyLocal(request, requestId);
		if (!this.repository) {
			this.showToast('仓库配置缺失，无法生成 GitHub 请求。');
			return false;
		}
		const json = JSON.stringify(request);
		const issueTitle = shorten(title, 220);
		const base = `https://github.com/${this.repository}/issues/new?template=music-console.yml&title=${encodeURIComponent(issueTitle)}`;
		const url = `${base}&request=${encodeURIComponent(json)}`;
		const tooLong = url.length > 7000;
		this.requestMeta = { json, url: tooLong ? base : url, tooLong };
		const panel = this.requestPanel;
		panel.hidden = false;
		const titleNode = panel.querySelector<HTMLElement>('[data-request-title]');
		if (titleNode)
			titleNode.textContent = shorten(title.replace(/^\[Music\]\s*/, ''), 90);
		const summaryNode = panel.querySelector<HTMLElement>(
			'[data-request-summary]',
		);
		if (summaryNode) summaryNode.textContent = summary;
		const jsonNode = panel.querySelector<HTMLElement>('[data-request-json]');
		if (jsonNode) jsonNode.textContent = JSON.stringify(request, null, 2);
		const open = panel.querySelector<HTMLAnchorElement>('[data-request-open]');
		if (open) open.href = this.requestMeta.url;
		const warning = panel.querySelector<HTMLElement>('[data-request-warning]');
		if (warning) warning.hidden = !tooLong;
		this.selectedTracks.clear();
		if (this.tab === 'tracks') this.render();
		panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
		return true;
	}

	private async applyLocal(
		request: Record<string, unknown>,
		requestId?: string,
	): Promise<boolean> {
		if (this.applying) {
			this.showToast('上一条本地写入还在进行，请稍候。');
			return false;
		}
		this.applying = true;
		this.showToast('正在写入本地收藏…', 60_000);
		try {
			const response = await fetch('/music/local-apply', {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					'x-music-local': '1',
				},
				body: JSON.stringify({ request, requestId }),
			});
			const data = (await response.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				result?: {
					library?: Library;
					summary?: string;
					warnings?: string[];
					changed?: boolean;
				};
			};
			if (!response.ok || !data.ok)
				throw new Error(data.error || `HTTP ${response.status}`);
			const result = data.result;
			if (result?.library) this.library = result.library;
			this.selectedTracks.clear();
			const warnings = result?.warnings?.length ?? 0;
			if (result?.changed === false)
				this.showToast('没有需要写入的变化。', 3000);
			else if (warnings)
				this.showToast(`已写入本地，但有 ${warnings} 条资料警告。`, 5000);
			else this.showToast('已写入本地文件。', 3000);
			this.render();
			return true;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.showToast(`本地写入失败：${shorten(message, 140)}`, 8000);
			console.error('[music-console] local write failed', error);
			return false;
		} finally {
			this.applying = false;
		}
	}

	private async copyRequest() {
		if (!this.requestMeta) return;
		try {
			await navigator.clipboard.writeText(this.requestMeta.json);
			this.showToast('请求 JSON 已复制。');
		} catch {
			const area = document.createElement('textarea');
			area.value = this.requestMeta.json;
			area.setAttribute('readonly', '');
			area.style.position = 'fixed';
			area.style.top = '0';
			area.style.left = '0';
			area.style.opacity = '0';
			document.body.append(area);
			area.select();
			const copied = document.execCommand('copy');
			area.remove();
			this.showToast(
				copied ? '请求 JSON 已复制。' : '复制失败，请展开请求内容手动复制。',
			);
		}
	}

	private applyTrackFilters() {
		const query = this.trackSearch.trim().toLowerCase();
		let visible = 0;
		for (const row of this.body.querySelectorAll<HTMLElement>(
			'[data-track-row]',
		)) {
			const matchesFilter =
				this.trackFilter === 'all' ||
				(this.trackFilter === 'unlinked' && row.dataset.unlinked === 'true') ||
				(this.trackFilter === 'video' && row.dataset.video === 'true');
			const matchesSearch =
				!query || (row.dataset.search ?? '').includes(query);
			row.hidden = !(matchesFilter && matchesSearch);
			if (!row.hidden) visible++;
		}
		const empty = this.body.querySelector<HTMLElement>(
			'[data-filter-empty="tracks"]',
		);
		if (empty) empty.hidden = visible > 0;
	}

	private showToast(message: string, duration = 2600) {
		this.toast.textContent = message;
		this.toast.hidden = false;
		if (this.toastTimer) window.clearTimeout(this.toastTimer);
		this.toastTimer = window.setTimeout(() => {
			this.toast.hidden = true;
		}, duration);
	}
}

function h<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	attrs: Record<
		string,
		string | number | boolean | null | undefined | Record<string, string>
	> = {},
	...children: (Node | string | null | undefined)[]
) {
	const element = document.createElement(tag);
	for (const [key, value] of Object.entries(attrs)) {
		if (value === undefined || value === null || value === false) continue;
		if (key === 'class') element.className = String(value);
		else if (key === 'text') element.textContent = String(value);
		else if (key === 'dataset') {
			for (const [dataKey, dataValue] of Object.entries(
				value as Record<string, string>,
			))
				element.dataset[dataKey] = dataValue;
		} else if (
			[
				'value',
				'checked',
				'selected',
				'disabled',
				'hidden',
				'required',
			].includes(key)
		)
			(element as unknown as Record<string, unknown>)[key] = value;
		else element.setAttribute(key, value === true ? '' : String(value));
	}
	for (const child of children)
		if (child !== null && child !== undefined) element.append(child);
	return element;
}

function option(value: string, label: string, selected = false) {
	return h('option', { value, selected }, label);
}

function field(label: string, control: HTMLElement, className = '') {
	return h(
		'label',
		{ class: `console-field ${className}`.trim() },
		h('span', { text: label }),
		control,
	);
}

function artistAccountRow(account?: ArtistAccountDraft) {
	const row = h('div', {
		class: 'console-account-row',
		'data-artist-account': 'true',
	});
	if (account?.importedAt) row.dataset.importedAt = account.importedAt;
	row.append(
		h(
			'select',
			{ 'data-account-platform': 'true', 'aria-label': '平台' },
			...artistPlatforms.map((platform) =>
				option(
					platform.key,
					platform.label,
					account?.platform === platform.key,
				),
			),
		),
		h('input', {
			type: 'url',
			'data-account-url': 'true',
			value: account?.url ?? '',
			placeholder: 'https://…',
			'aria-label': '平台主页链接',
			maxlength: '2000',
			required: true,
		}),
		h('input', {
			type: 'text',
			'data-account-name': 'true',
			value: account?.name ?? '',
			placeholder: '平台显示名（可选）',
			'aria-label': '平台显示名',
			maxlength: '300',
		}),
		h(
			'button',
			{
				type: 'button',
				class: 'console-small',
				'data-action': 'remove-artist-account',
			},
			'移除',
		),
	);
	return row;
}

function coverField(value: string) {
	const input = h('input', {
		type: 'text',
		'data-field': 'cover',
		value,
		placeholder: 'https://… 或 /music/…',
		maxlength: '2000',
	});
	const preview = h('img', {
		class: 'console-cover-preview',
		'data-cover-preview': 'true',
		alt: '封面预览',
		referrerpolicy: 'no-referrer',
		hidden: !value,
	});
	if (value) preview.src = value;
	return field(
		'封面',
		h('div', { class: 'console-cover-control' }, input, preview),
		'wide',
	);
}

function newRequestId() {
	try {
		const id = globalThis.crypto?.randomUUID?.();
		if (id) return id;
	} catch {
		// Insecure contexts may expose randomUUID but refuse to run it.
	}
	return `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function shorten(value: string, max: number) {
	const characters = Array.from(value);
	return characters.length > max
		? `${characters.slice(0, max - 1).join('')}…`
		: value;
}

function parseTags(value: string) {
	return [
		...new Set(
			value
				.split(/[,，\n]/)
				.map((tag) => tag.trim())
				.filter(Boolean),
		),
	];
}

function videoSubtitle(track: Track) {
	if (track.source?.platform === 'youtube') return 'YouTube 视频';
	return `视频 · UP：${track.video?.uploader.name ?? '未知'}`;
}

function formatDuration(durationMs?: number) {
	if (!durationMs) return '';
	const minutes = Math.floor(durationMs / 60000);
	const seconds = Math.floor((durationMs % 60000) / 1000);
	return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function sourceLabel(source?: Source) {
	if (!source) return '';
	return (
		{
			netease: '网易云',
			qq: 'QQ 音乐',
			kugou: '酷狗音乐',
			spotify: 'Spotify',
			bilibili: 'Bilibili',
			apple: 'Apple Music',
			youtube: 'YouTube',
		}[source.platform] ?? source.platform
	);
}

function filterCards(
	root: HTMLElement,
	kind: string,
	query: string,
	selector: string,
) {
	const normalized = query.trim().toLowerCase();
	let visible = 0;
	for (const card of root.querySelectorAll<HTMLElement>(selector)) {
		const matches =
			!normalized || (card.dataset.search ?? '').includes(normalized);
		card.hidden = !matches;
		if (matches) visible++;
	}
	const empty = root.querySelector<HTMLElement>(
		`[data-filter-empty="${kind}"]`,
	);
	if (empty) empty.hidden = visible > 0;
}

function filterRows(
	root: HTMLElement,
	query: string,
	rowSelector: string,
	emptySelector: string,
) {
	const normalized = query.trim().toLowerCase();
	let visible = 0;
	for (const row of root.querySelectorAll<HTMLElement>(rowSelector)) {
		const matches =
			!normalized || (row.dataset.search ?? '').includes(normalized);
		row.hidden = !matches;
		if (matches) visible++;
	}
	const empty = root.querySelector<HTMLElement>(emptySelector);
	if (empty) empty.hidden = visible > 0;
}

function initMusicConsole() {
	const root = document.querySelector<HTMLElement>('[data-music-console]');
	if (root && root.dataset.consoleReady !== 'true') {
		root.dataset.consoleReady = 'true';
		new MusicConsole(root);
	}
}

initMusicConsole();
document.addEventListener('astro:page-load', initMusicConsole);
