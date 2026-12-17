export type WorkStatus = 'active' | 'done' | 'paused';

export type WorkMedium =
	| 'anime'
	| 'manga'
	| 'novel'
	| 'film'
	| 'series'
	| 'game';

export interface WorkEntry {
	title: string;
	medium: WorkMedium;
	status: WorkStatus;
	progress: string;
	updatedAt: string;
	year?: number;
	note?: string;
	cover?: string;
	shortTitle?: string;
	coverPosition?: string;
	accent: {
		from: string;
		to: string;
		glow: string;
	};
}

export const mediumLabel: Record<WorkMedium, string> = {
	anime: '动画',
	manga: '漫画',
	novel: '小说',
	film: '电影',
	series: '剧集',
	game: '游戏',
};

export const statusLabel: Record<WorkStatus, string> = {
	active: '最近在追',
	done: '已体验完',
	paused: '暂时搁置',
};

export const worksEntries: WorkEntry[] = [
	{
		title: 'PEAK',
		shortTitle: 'PEAK',
		medium: 'game',
		status: 'active',
		progress: '最近在玩',
		updatedAt: '2026-12-17',
		year: 2025,
		note: '需要细致合作的登山探险游戏，单人或联机攀登神秘岛屿高峰。',
		cover: '/covers/game-3527290.jpg',
		coverPosition: '50% 50%',
		accent: {
			from: '#d2e2ec',
			to: '#5e8aa3',
			glow: 'rgba(94, 138, 163, 0.17)',
		},
	},
	{
		title: '酒鬼女神的酒诡',
		shortTitle: '酒鬼女神',
		medium: 'game',
		status: 'active',
		progress: '最近在玩',
		updatedAt: '2026-12-17',
		year: 2026,
		note: '与恶魔展开的俄罗斯轮盘赌式豪饮生存战。',
		cover: '/covers/game-4150720.jpg',
		coverPosition: '50% 50%',
		accent: {
			from: '#e8cfd7',
			to: '#9a546b',
			glow: 'rgba(154, 84, 107, 0.18)',
		},
	},
	{
		title: '山剧',
		shortTitle: '山剧',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '峰浪了创作的悬疑恐怖漫画（《山劇》 / Haunted Peak）。',
		cover: '/covers/manga-637663.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#cfd4cd',
			to: '#596b62',
			glow: 'rgba(89, 107, 98, 0.18)',
		},
	},
	{
		title: '放学后归宅日常',
		shortTitle: '归宅日常',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '松田舞创作的校园日常漫画（《放課後帰宅びより》）。',
		cover: '/covers/manga-446185.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#f2dccb',
			to: '#c4866b',
			glow: 'rgba(196, 134, 107, 0.16)',
		},
	},
	{
		title: '谢了你啊异世界',
		shortTitle: '异世界',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '荒井小豆原作、ジアナズ作画的魔幻搞笑漫画（《異世界ありがとう》）。',
		cover: '/covers/manga-362650.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#e3e4be',
			to: '#8d9b58',
			glow: 'rgba(141, 155, 88, 0.16)',
		},
	},
	{
		title: '百濑玲的初恋破裂中。',
		shortTitle: '百濑玲',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '晴川心太创作的校园恋爱喜剧（《百瀬アキラの初恋破綻中。》）。',
		cover: '/covers/manga-506840.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#e4d6ee',
			to: '#8e73a8',
			glow: 'rgba(142, 115, 168, 0.16)',
		},
	},
	{
		title: '我喜欢的人所喜欢的人',
		shortTitle: '喜欢的人',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '葵せきな原作、つづら涼作画的青春恋爱漫画（《ぼくの好きな人が好きな人》）。',
		cover: '/covers/manga-407623.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#f4d5df',
			to: '#c2748f',
			glow: 'rgba(194, 116, 143, 0.16)',
		},
	},
	{
		title: '香格里拉·开拓异境',
		shortTitle: '香格里拉',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '奇幻网游冒险漫画（《シャングリラ・フロンティア》）。',
		cover: '/covers/manga-311289.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#d0e2ee',
			to: '#5b83a3',
			glow: 'rgba(91, 131, 163, 0.16)',
		},
	},
	{
		title: '青之芦苇',
		shortTitle: '青之芦苇',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '小林有吾创作的青训足球题材运动漫画（《アオアシ》）。',
		cover: '/covers/manga-212189.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#cde0f0',
			to: '#4c7ba6',
			glow: 'rgba(76, 123, 166, 0.16)',
		},
	},
	{
		title: '二人巴士',
		shortTitle: '二人巴士',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '青春日常漫画（《ふたりバス》）。',
		cover: '/covers/manga-599997.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#d7e3d8',
			to: '#71917a',
			glow: 'rgba(113, 145, 122, 0.16)',
		},
	},
	{
		title: '花薰凛然',
		shortTitle: '花薰凛然',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '校园纯爱漫画（《薫る花は凛と咲く》）。',
		cover: '/covers/manga-355555.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#efe2e7',
			to: '#a97f90',
			glow: 'rgba(169, 127, 144, 0.16)',
		},
	},
	{
		title: '渣女没渣报',
		shortTitle: '渣女',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '恋爱喜剧漫画（《クソ女に幸あれ》）。',
		cover: '/covers/manga-457692.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#efe5c8',
			to: '#b4985a',
			glow: 'rgba(180, 152, 90, 0.16)',
		},
	},
	{
		title: '邻座的黑川同学',
		shortTitle: '黑川同学',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '伊藤京介创作的校园喜剧漫画（《となりの黒川さん》）。',
		cover: '/covers/manga-506124.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#dfd9d6',
			to: '#7c716c',
			glow: 'rgba(124, 113, 108, 0.16)',
		},
	},
	{
		title: '碧蓝之海',
		shortTitle: '碧蓝之海',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '井上坚二原作、吉冈公威作画的校园搞笑漫画（《ぐらんぶる》）。',
		cover: '/covers/manga-118165.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#c8e4ef',
			to: '#4d92b0',
			glow: 'rgba(77, 146, 176, 0.16)',
		},
	},
	{
		title: '庙不可言',
		shortTitle: '庙不可言',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '吉冈公威创作的恋爱喜剧漫画（《てんぷる》）。',
		cover: '/covers/manga-262157.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#eedcc6',
			to: '#b58356',
			glow: 'rgba(181, 131, 86, 0.16)',
		},
	},
	{
		title: '望爱前辈是朋友',
		shortTitle: '望爱前辈',
		medium: 'manga',
		status: 'active',
		progress: '最近在追',
		updatedAt: '2026-12-17',
		note: '职场日常恋爱喜剧（《のあ先輩はともだち。》）。',
		cover: '/covers/manga-443107.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#f0d8cf',
			to: '#ba7e6c',
			glow: 'rgba(186, 126, 108, 0.16)',
		},
	},
	{
		title: '请听我的声音',
		shortTitle: '请听',
		medium: 'manga',
		status: 'active',
		coverPosition: '50% 30%',
		progress: '读到最新话',
		updatedAt: '2026-03-29',
		note: '台湾漫画，青春期的情感描写细腻。',
		cover: '/covers/manga-395193.jpg',
		accent: {
			from: '#e8d4c8',
			to: '#a67c6d',
			glow: 'rgba(166, 124, 109, 0.15)',
		},
	},
	{
		title: '今朝恋心也随车摇曳',
		shortTitle: '今朝',
		medium: 'manga',
		status: 'active',
		coverPosition: '50% 12%',
		progress: '读到最新话',
		updatedAt: '2026-03-29',
		note: '通勤电车上的恋爱喜剧，轻松有趣。',
		cover: '/covers/manga-469840.jpg',
		accent: {
			from: '#f5e6d3',
			to: '#c89b7e',
			glow: 'rgba(200, 155, 126, 0.16)',
		},
	},
	{
		title: '药屋少女的呢喃',
		medium: 'anime',
		status: 'active',
		coverPosition: '100% 60%',
		progress: '看到第 18 / 24 集',
		updatedAt: '2026-03-25',
		note: '猫猫的观察和吐槽太有趣了。',
		cover: '/covers/Kusuriya.png',
		accent: {
			from: '#d8d1bf',
			to: '#89806f',
			glow: 'rgba(143, 125, 99, 0.16)',
		},
	},
	{
		title: '葬送的芙莉莲',
		medium: 'anime',
		status: 'active',
		progress: '看到第 22 / 28 集',
		updatedAt: '2026-03-23',
		note: '慢节奏、长余韵，适合反复回想。',
		cover: '/covers/anime-400602.jpg',
		coverPosition: '50% 20%',
		accent: {
			from: '#d7d8cf',
			to: '#7f8b83',
			glow: 'rgba(120, 138, 131, 0.17)',
		},
	},
	{
		title: '迷宫饭',
		medium: 'anime',
		status: 'done',
		progress: '24 / 24 集',
		updatedAt: '2026-03-16',
		note: '设定和食物脑洞都很完整。',
		cover: '/covers/anime-395378.jpg',
		coverPosition: '50% 25%',
		accent: {
			from: '#e0cfb6',
			to: '#8f6d4a',
			glow: 'rgba(143, 109, 74, 0.18)',
		},
	},
];
