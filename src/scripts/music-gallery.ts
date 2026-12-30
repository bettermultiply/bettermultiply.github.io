interface PlacedRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

interface PackCandidate {
	card: HTMLElement;
	ar: number;
	featured: boolean;
}

interface RawSubCard {
	rx: number;
	ry: number;
	rw: number;
	rh: number;
	item: PackCandidate;
}

interface CompoundColumn {
	kind: 'solo' | 'stack2';
	items: PackCandidate[];
}

function createSeededRng(seed: number) {
	let state = seed >>> 0 || 1;
	return () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 4294967296;
	};
}

function shuffleInPlace<T>(arr: T[], rng: () => number) {
	for (let i = arr.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[arr[i], arr[j]] = [arr[j], arr[i]];
	}
}

/**
 * Builds a single tightly-connected horizontal compound band (0px interior gaps).
 * - Wide items (16:9 / 16:10) are preferentially stacked in 2-high columns so every
 *   card stays crisp, natural-aspect, and well-proportioned without giant wide strips.
 * - Featured / square / portrait items shine as full-height solo anchors.
 * - Middle bands have flat top & bottom seams (0px flush with neighboring bands).
 * - Top and bottom bands gently step along their outer edge while staying 100% flush
 *   along their inner seam, concentrating all whitespace cleanly around the 4 outer sides.
 */
function buildCompoundBand(
	bandItems: readonly PackCandidate[],
	nominalH: number,
	rng: () => number,
	isTop: boolean,
	isBottom: boolean,
	isMobile: boolean,
): {
	placed: RawSubCard[];
	totalW: number;
	maxH: number;
} {
	const featuredItems = bandItems.filter((c) => c.featured);
	const wideItems = bandItems.filter((c) => !c.featured && c.ar >= 1.32);
	const regularItems = bandItems.filter((c) => !c.featured && c.ar < 1.32);
	shuffleInPlace(wideItems, rng);
	shuffleInPlace(regularItems, rng);

	const cols: CompoundColumn[] = [];

	for (const f of featuredItems) {
		cols.push({ kind: 'solo', items: [f] });
	}

	while (wideItems.length >= 2) {
		const a = wideItems.pop();
		const b = wideItems.pop();
		if (a && b) cols.push({ kind: 'stack2', items: [a, b] });
	}

	if (wideItems.length === 1) {
		const wItem = wideItems.pop();
		if (wItem) {
			if (regularItems.length >= 1 && !isMobile) {
				const rItem = regularItems.pop();
				if (rItem) {
					cols.push({
						kind: 'stack2',
						items: rng() < 0.5 ? [wItem, rItem] : [rItem, wItem],
					});
				}
			} else {
				cols.push({ kind: 'solo', items: [wItem] });
			}
		}
	}

	const stackRate = isMobile ? 0.35 : isTop || isBottom ? 0.42 : 0.54;
	while (regularItems.length > 0) {
		if (regularItems.length >= 2 && rng() < stackRate) {
			const a = regularItems.pop();
			const b = regularItems.pop();
			if (a && b) cols.push({ kind: 'stack2', items: [a, b] });
		} else {
			const a = regularItems.pop();
			if (a) cols.push({ kind: 'solo', items: [a] });
		}
	}

	shuffleInPlace(cols, rng);

	if (cols.length >= 3) {
		const featColIdx = cols.findIndex((c) => c.items.some((it) => it.featured));
		if (featColIdx === 0 || featColIdx === cols.length - 1) {
			const targetIdx = Math.floor(cols.length / 2);
			[cols[featColIdx], cols[targetIdx]] = [cols[targetIdx], cols[featColIdx]];
		}
	}

	const geoms: Array<{
		cw: number;
		ch: number;
		sub: RawSubCard[];
	}> = [];
	let maxH = 0;

	for (const col of cols) {
		let ch = nominalH;
		if (isTop || isBottom) {
			if (col.items.some((it) => it.featured)) {
				ch = nominalH * (1.06 + rng() * 0.1);
			} else if (col.kind === 'solo' && col.items[0].ar >= 1.32) {
				ch = nominalH * (0.76 + rng() * 0.1);
			} else if (col.kind === 'solo') {
				ch = nominalH * (0.82 + rng() * 0.24);
			} else {
				ch = nominalH * (0.88 + rng() * 0.16);
			}
		}

		if (col.kind === 'solo') {
			const it = col.items[0];
			const cw = ch * it.ar;
			geoms.push({
				cw,
				ch,
				sub: [{ rx: 0, ry: 0, rw: cw, rh: ch, item: it }],
			});
		} else {
			const a = col.items[0];
			const b = col.items[1];
			const cw = ch / (1 / a.ar + 1 / b.ar);
			const h1 = cw / a.ar;
			const h2 = ch - h1;
			geoms.push({
				cw,
				ch,
				sub: [
					{ rx: 0, ry: 0, rw: cw, rh: h1, item: a },
					{ rx: 0, ry: h1, rw: cw, rh: h2, item: b },
				],
			});
		}
		if (ch > maxH) maxH = ch;
	}

	const placed: RawSubCard[] = [];
	let curX = 0;

	for (const g of geoms) {
		const yOff = isTop ? maxH - g.ch : 0;
		for (const s of g.sub) {
			placed.push({
				rx: curX + s.rx,
				ry: yOff + s.ry,
				rw: s.rw,
				rh: s.rh,
				item: s.item,
			});
		}
		curX += g.cw;
	}

	return { placed, totalW: curX, maxH };
}

/**
 * Tight-Core Perimeter-Whitespace Cluster:
 * - Zero interior gaps or holes: every interior edge touches flush at exact integer pixels.
 * - All whitespace is concentrated cleanly around the 4 outer sides (top, bottom, left, right),
 *   blending seamlessly with the page background color.
 * - Preserves every card's natural aspect ratio (1:1, 16:9, 0.78) with zero extreme cropping.
 */
function packTightCoreCluster(
	containerWidth: number,
	items: readonly PackCandidate[],
	rng: () => number,
): { height: number; rects: Map<HTMLElement, PlacedRect> } {
	const rects = new Map<HTMLElement, PlacedRect>();
	const n = items.length;
	if (n === 0) return { height: 0, rects };

	const isMobile = containerWidth <= 580;
	const isTablet = containerWidth > 580 && containerWidth <= 920;

	if (n === 1) {
		const it = items[0];
		const w = Math.round(containerWidth * (isMobile ? 0.84 : 0.56));
		const h = Math.round(w / it.ar);
		const x = Math.round((containerWidth - w) / 2);
		const padY = isMobile ? 12 : 20;
		rects.set(it.card, { x, y: padY, w, h });
		return { height: h + padY * 2, rects };
	}

	const pool = [...items];
	shuffleInPlace(pool, rng);
	const featured = pool.filter((c) => c.featured);
	const others = pool.filter((c) => !c.featured);

	let numBands: number;
	if (isMobile) {
		numBands = n >= 24 ? 6 : n >= 14 ? 4 : n >= 6 ? 3 : 2;
	} else if (isTablet) {
		numBands = n >= 26 ? 5 : n >= 14 ? 4 : n >= 6 ? 3 : 2;
	} else {
		numBands = n >= 26 ? 4 : n >= 13 ? 3 : 2;
	}

	const targetFracs: number[] = [];
	for (let b = 0; b < numBands; b++) {
		if (numBands === 2) {
			targetFracs.push(isMobile ? 0.84 + rng() * 0.08 : 0.74 + rng() * 0.1);
		} else if (b === 0) {
			targetFracs.push(isMobile ? 0.78 + rng() * 0.08 : 0.68 + rng() * 0.09);
		} else if (b === numBands - 1) {
			targetFracs.push(isMobile ? 0.76 + rng() * 0.08 : 0.66 + rng() * 0.1);
		} else {
			targetFracs.push(isMobile ? 0.88 + rng() * 0.07 : 0.84 + rng() * 0.09);
		}
	}

	const fracSum = targetFracs.reduce((s, f) => s + f, 0);
	const counts = targetFracs.map((f) =>
		Math.max(2, Math.round((n * f) / fracSum)),
	);
	let diff = n - counts.reduce((s, c) => s + c, 0);
	const midBand = Math.min(numBands - 1, Math.floor(numBands / 2));
	while (diff !== 0) {
		if (diff > 0) {
			counts[midBand]++;
			diff--;
		} else {
			const widestIdx = counts.indexOf(Math.max(...counts));
			if (counts[widestIdx] > 1) {
				counts[widestIdx]--;
				diff++;
			} else {
				break;
			}
		}
	}

	const heroBandIdx = numBands >= 3 ? 1 : 0;
	const bandBuckets: PackCandidate[][] = [];
	let cursor = 0;
	for (let b = 0; b < numBands; b++) {
		let need = counts[b];
		const bucket: PackCandidate[] = [];
		if (b === heroBandIdx && featured.length > 0) {
			for (const f of featured) {
				if (need > 0) {
					bucket.push(f);
					need--;
				}
			}
		}
		while (need > 0 && cursor < others.length) {
			bucket.push(others[cursor++]);
			need--;
		}
		bandBuckets.push(bucket);
	}
	while (cursor < others.length) {
		bandBuckets[midBand].push(others[cursor++]);
	}

	const padY = isMobile ? 12 : 20;
	let curY = padY;

	for (let b = 0; b < numBands; b++) {
		const bucket = bandBuckets[b];
		if (bucket.length === 0) continue;
		const isTop = b === 0;
		const isBottom = b === numBands - 1;
		const { placed, totalW, maxH } = buildCompoundBand(
			bucket,
			200,
			rng,
			isTop,
			isBottom,
			isMobile,
		);
		if (totalW <= 0 || maxH <= 0) continue;

		const targetW = Math.round(containerWidth * targetFracs[b]);
		const scale = targetW / totalW;
		const bandPixelH = Math.round(maxH * scale);
		const maxJitter = Math.min(
			containerWidth * 0.03,
			Math.max(0, (containerWidth - targetW) * 0.3),
		);
		const xOff = Math.round(
			(containerWidth - targetW) / 2 + (rng() * 2 - 1) * maxJitter,
		);

		for (const s of placed) {
			const x0 = xOff + Math.round(s.rx * scale);
			const x1 = xOff + Math.round((s.rx + s.rw) * scale);
			const y0 = curY + Math.round(s.ry * scale);
			const y1 = curY + Math.round((s.ry + s.rh) * scale);
			rects.set(s.item.card, {
				x: x0,
				y: y0,
				w: Math.max(1, x1 - x0),
				h: Math.max(1, y1 - y0),
			});
		}

		curY += bandPixelH;
	}

	return { height: curY + padY, rects };
}

class MusicGallery extends HTMLElement {
	private abort?: AbortController;
	private observer?: ResizeObserver;
	private cards: HTMLElement[] = [];
	private panel?: HTMLElement;
	private active?: HTMLElement;
	private filter = 'all';
	private frame = 0;
	private detailCache = new Map<string, string>();
	private openToken = 0;
	private wallOrder = new Map<string, number>();
	private cardRects = new Map<HTMLElement, PlacedRect>();
	private wallHeight = 0;
	private lastLayoutSignature = '';
	private layoutSeed = 1;

	connectedCallback() {
		this.abort = new AbortController();
		const { signal } = this.abort;
		this.cards = Array.from(
			this.querySelectorAll<HTMLElement>('[data-music-card]'),
		);

		this.querySelector<HTMLElement>('[data-music-controls]')?.removeAttribute(
			'hidden',
		);
		for (const card of this.cards) {
			const link = card.querySelector<HTMLAnchorElement>('[data-music-open]');
			link?.setAttribute('aria-expanded', 'false');
			link?.setAttribute('aria-controls', `music-expanded-${card.dataset.key}`);
		}
		const params = new URLSearchParams(location.search);
		if (
			['playlist', 'album', 'artist', 'track'].includes(
				params.get('type') ?? '',
			)
		)
			this.filter = params.get('type') ?? 'all';
		const search = this.querySelector<HTMLInputElement>('[data-music-search]');
		if (search) search.value = params.get('q') ?? '';

		// Fresh random arrangement automatically on every page load/refresh
		this.randomizeWallOrder();
		this.applyFilters(false);
		document.fonts?.ready.then(() => this.scheduleLayout());
		window.addEventListener('load', () => this.scheduleLayout(), { signal });
		this.addEventListener(
			'error',
			(event) => {
				if (event.target instanceof HTMLImageElement) {
					event.target.hidden = true;
				}
			},
			{ capture: true, signal },
		);
		for (const img of this.querySelectorAll('img')) {
			if (img.complete && img.naturalWidth === 0) img.hidden = true;
		}
		this.addEventListener(
			'click',
			(event) => {
				if (!(event.target instanceof Element)) return;
				const filter = event.target.closest<HTMLButtonElement>('[data-filter]');
				if (filter) {
					this.filter = filter.dataset.filter ?? 'all';
					this.applyFilters();
					return;
				}
				if (event.target.closest('[data-music-close]')) {
					this.close(true);
					return;
				}
				const link =
					event.target.closest<HTMLAnchorElement>('[data-music-open]');
				if (
					!link ||
					event.button !== 0 ||
					event.metaKey ||
					event.ctrlKey ||
					event.altKey ||
					event.shiftKey
				)
					return;
				const card = link.closest<HTMLElement>('[data-music-card]');
				if (!card) return;
				event.preventDefault();
				if (this.active === card) this.close(true);
				else void this.open(card);
			},
			{ signal },
		);
		this.addEventListener(
			'keydown',
			(event) => {
				if (event.key === 'Escape' && this.active) this.close(true);
			},
			{ signal },
		);
		search?.addEventListener('input', () => this.applyFilters(), { signal });
		this.querySelector('[data-music-sort]')?.addEventListener(
			'change',
			() => this.applyFilters(),
			{ signal },
		);
		let width = this.clientWidth;
		this.observer = new ResizeObserver(() => {
			if (width === this.clientWidth) return;
			width = this.clientWidth;
			this.lastLayoutSignature = '';
			this.scheduleLayout(true);
		});
		this.observer.observe(this);
		window.addEventListener('hashchange', () => this.openFromHash(), {
			signal,
		});
		this.openFromHash();
	}

	disconnectedCallback() {
		this.abort?.abort();
		this.observer?.disconnect();
		cancelAnimationFrame(this.frame);
	}

	private readTrueAspect(card: HTMLElement): number {
		const img = card.querySelector('img');
		if (img?.complete && img.naturalWidth > 32 && img.naturalHeight > 32) {
			const nat = img.naturalWidth / img.naturalHeight;
			if (nat >= 0.55 && nat <= 2.2) return nat;
		}
		const attr = Number.parseFloat(card.dataset.aspect ?? '');
		if (Number.isFinite(attr) && attr > 0.4) return attr;
		if (card.dataset.media === 'video') return 16 / 9;
		if (card.dataset.kind === 'artist') return 0.78;
		return 1;
	}

	private packAllVisibleCards(
		visibleCards: HTMLElement[],
		containerWidth: number,
	) {
		this.cardRects.clear();
		const n = visibleCards.length;
		if (n === 0) {
			this.wallHeight = 0;
			return;
		}

		const candidates: PackCandidate[] = visibleCards.map((card) => ({
			card,
			ar: this.readTrueAspect(card),
			featured:
				card.dataset.featured === 'true' ||
				(card.dataset.name ?? '').includes('桃花'),
		}));

		const rng = createSeededRng(this.layoutSeed);
		const res = packTightCoreCluster(containerWidth, candidates, rng);
		this.cardRects = res.rects;
		this.wallHeight = res.height;
	}

	private randomizeWallOrder() {
		const wallPool = this.cards.filter((card) => card.dataset.wall === 'true');
		if (wallPool.length === 0) return;

		const weighted = wallPool
			.map((card) => {
				const featured = card.dataset.featured === 'true';
				const score = Math.random() ** (featured ? 0.55 : 1);
				return { card, score };
			})
			.sort((a, b) => b.score - a.score)
			.map((entry) => entry.card);

		this.wallOrder.clear();
		weighted.forEach((card, index) => {
			this.wallOrder.set(card.dataset.key ?? '', index);
		});

		this.layoutSeed = Math.floor(Math.random() * 2147483646) + 1;
		this.lastLayoutSignature = '';
	}

	private scheduleLayout(reposition = false) {
		cancelAnimationFrame(this.frame);
		this.frame = requestAnimationFrame(() => {
			if (reposition && this.panel) this.placePanel();
			this.layoutGrid();
		});
	}

	private applyFilters(updateUrl = true) {
		this.close(false, false);
		const query = (
			this.querySelector<HTMLInputElement>('[data-music-search]')?.value ?? ''
		)
			.trim()
			.toLocaleLowerCase();
		const sort =
			this.querySelector<HTMLSelectElement>('[data-music-sort]')?.value ??
			'random';
		const wallMode = this.filter === 'all';
		const previousOrder = this.cards.slice();

		this.cards.sort((left, right) => {
			if (sort === 'name')
				return (left.dataset.name ?? '').localeCompare(
					right.dataset.name ?? '',
					'zh-CN',
				);
			if (sort === 'updated')
				return Number(right.dataset.updated) - Number(left.dataset.updated);
			if (sort === 'random' && wallMode) {
				const leftOrder =
					this.wallOrder.get(left.dataset.key ?? '') ??
					Number(left.dataset.rank);
				const rightOrder =
					this.wallOrder.get(right.dataset.key ?? '') ??
					Number(right.dataset.rank);
				return leftOrder - rightOrder;
			}
			return Number(left.dataset.rank) - Number(right.dataset.rank);
		});

		const orderChanged = this.cards.some(
			(card, index) => card !== previousOrder[index],
		);
		const grid = this.querySelector<HTMLElement>('[data-music-grid]');
		if (grid) grid.dataset.layout = wallMode ? 'wall' : 'grid';

		let count = 0;
		const fragment = orderChanged ? document.createDocumentFragment() : null;
		for (const card of this.cards) {
			const inMode = wallMode
				? card.dataset.wall === 'true'
				: card.dataset.grid === 'true';
			card.hidden =
				!inMode ||
				(!wallMode && card.dataset.kind !== this.filter) ||
				!query
					.split(/\s+/)
					.every((term) => card.dataset.search?.includes(term));
			const subtitle = card.querySelector<HTMLElement>(
				'[data-music-card-subtitle]',
			);
			if (subtitle) {
				const nextText =
					(wallMode ? card.dataset.wallSubtitle : card.dataset.gridSubtitle) ??
					'';
				if (subtitle.textContent !== nextText) subtitle.textContent = nextText;
			}
			if (!card.hidden) count++;
			if (fragment) fragment.append(card);
		}
		if (fragment && grid) grid.append(fragment);

		for (const button of this.querySelectorAll<HTMLButtonElement>(
			'[data-filter]',
		))
			button.setAttribute(
				'aria-pressed',
				String(button.dataset.filter === this.filter),
			);
		for (const element of this.querySelectorAll<HTMLElement>(
			'[data-music-count-kind]',
		))
			element.textContent = element.dataset.gridCount ?? '0';

		const countLabel = this.querySelector('[data-music-count]');
		if (countLabel) countLabel.textContent = `${count} 件收藏`;

		const empty = this.querySelector<HTMLElement>('[data-music-empty]');
		if (empty) empty.hidden = count !== 0;
		if (updateUrl) {
			const url = new URL(location.href);
			if (this.filter === 'all') url.searchParams.delete('type');
			else url.searchParams.set('type', this.filter);
			if (query) url.searchParams.set('q', query);
			else url.searchParams.delete('q');
			url.hash = '';
			history.replaceState(history.state, '', url);
		}
		this.lastLayoutSignature = '';
		this.scheduleLayout();
	}

	private openFromHash() {
		const hashKey = location.hash ? location.hash.slice(1) : '';
		if (!hashKey) {
			this.close(false, false);
			return;
		}
		const card = this.cards.find(
			(item) => item.dataset.key === hashKey && !item.hidden,
		);
		if (card && this.active !== card) void this.open(card, false);
	}

	private async fetchDetailHtml(href: string): Promise<string | null> {
		const cached = this.detailCache.get(href);
		if (cached) return cached;
		const res = await fetch(href, { credentials: 'same-origin' });
		if (!res.ok) return null;
		const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
		const detail = doc.querySelector<HTMLElement>('.music-detail');
		if (!detail) return null;
		detail.classList.add('music-detail-inline');
		const heading = detail.querySelector('h1.music-detail-heading');
		if (heading) {
			const h2 = document.createElement('h2');
			h2.className = heading.className;
			h2.innerHTML = heading.innerHTML;
			heading.replaceWith(h2);
		}
		const topline = detail.querySelector('.music-detail-topline');
		if (topline && !topline.querySelector('[data-music-close]')) {
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'music-close';
			btn.setAttribute('data-music-close', '');
			btn.setAttribute('aria-label', '收起详情');
			btn.textContent = '×';
			topline.append(btn);
		}
		const footerLinks = detail.querySelector('.music-detail-footer > div');
		if (footerLinks && !footerLinks.querySelector(`a[href="${href}"]`)) {
			const standalone = document.createElement('a');
			standalone.href = href;
			standalone.textContent = '独立页面 ↗';
			footerLinks.prepend(standalone);
		}
		const html = detail.outerHTML;
		this.detailCache.set(href, html);
		return html;
	}

	private async open(card: HTMLElement, focus = true) {
		this.close(false, false);
		const link = card.querySelector<HTMLAnchorElement>('[data-music-open]');
		const href = link?.getAttribute('href');
		if (!href) return;
		const token = ++this.openToken;
		this.active = card;
		this.panel = document.createElement('section');
		this.panel.className = 'music-expanded';
		this.panel.id = `music-expanded-${card.dataset.key}`;
		this.panel.tabIndex = -1;
		this.panel.setAttribute('role', 'region');
		this.panel.setAttribute('aria-label', `${card.dataset.name}详情`);
		this.panel.innerHTML =
			'<div class="music-detail music-detail-inline"><p class="music-fineprint">正在加载详情…</p></div>';
		card.classList.add('is-open');
		link?.setAttribute('aria-expanded', 'true');
		this.placePanel();
		this.layoutGrid();
		const url = new URL(location.href);
		url.hash = card.dataset.key ?? '';
		history.replaceState(history.state, '', url);
		if (focus) {
			this.panel.focus({ preventScroll: true });
			this.panel.scrollIntoView({
				block: 'nearest',
				behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
					? 'instant'
					: 'smooth',
			});
		}
		try {
			const html = await this.fetchDetailHtml(href);
			if (token !== this.openToken || !this.panel) return;
			if (!html) {
				location.href = href;
				return;
			}
			this.panel.innerHTML = html;
			this.scheduleLayout();
		} catch {
			if (token === this.openToken) location.href = href;
		}
	}

	private clearWallInlineStyles(grid: HTMLElement) {
		delete grid.dataset.packed;
		grid.classList.remove('has-open-panel');
		grid.style.removeProperty('height');
		for (const card of this.cards) {
			card.style.removeProperty('left');
			card.style.removeProperty('top');
			card.style.removeProperty('width');
			card.style.removeProperty('height');
			delete card.dataset.tier;
		}
		if (this.panel) {
			this.panel.style.removeProperty('top');
		}
	}

	private layoutGrid() {
		const grid = this.querySelector<HTMLElement>('[data-music-grid]');
		if (!grid) return;
		if (grid.dataset.layout === 'grid') {
			this.clearWallInlineStyles(grid);
			return;
		}

		const visible = this.cards.filter((card) => !card.hidden);
		if (visible.length === 0) {
			this.clearWallInlineStyles(grid);
			return;
		}

		const containerWidth = Math.max(
			280,
			Math.round(grid.clientWidth || this.clientWidth || 1024),
		);
		const signature = `${containerWidth}:${this.layoutSeed}:${visible.map((c) => c.dataset.key).join(',')}`;
		if (signature !== this.lastLayoutSignature) {
			this.packAllVisibleCards(visible, containerWidth);
			this.lastLayoutSignature = signature;
		}

		grid.dataset.packed = 'true';
		for (const card of visible) {
			const rect = this.cardRects.get(card);
			if (!rect) continue;
			card.hidden = false;
			card.style.left = `${rect.x}px`;
			card.style.top = `${rect.y}px`;
			card.style.width = `${rect.w}px`;
			card.style.height = `${rect.h}px`;

			if (rect.w < 115 || rect.h < 92) {
				card.dataset.tier = 'tiny';
			} else if (rect.w < 185 || rect.h < 145) {
				card.dataset.tier = 'mini';
			} else if (rect.w >= 260 && rect.h >= 210) {
				card.dataset.tier = 'hero';
			} else {
				card.dataset.tier = 'medium';
			}
		}

		const activeRect =
			this.active && this.panel ? this.cardRects.get(this.active) : undefined;
		if (activeRect && this.panel) {
			grid.classList.add('has-open-panel');
			const panelTop = activeRect.y + activeRect.h;
			this.panel.style.top = `${panelTop}px`;
			const panelHeight = this.panel.getBoundingClientRect().height;
			grid.style.height = `${Math.max(this.wallHeight, Math.ceil(panelTop + panelHeight + 16))}px`;
		} else {
			grid.classList.remove('has-open-panel');
			grid.style.height = `${this.wallHeight}px`;
		}
	}

	private placePanel() {
		if (!this.active || !this.panel) return;
		const grid = this.querySelector<HTMLElement>('[data-music-grid]');
		if (grid?.dataset.layout === 'grid') {
			const top = this.active.offsetTop;
			const row = this.cards.filter(
				(card) => !card.hidden && Math.abs(card.offsetTop - top) < 2,
			);
			(row.at(-1) ?? this.active).after(this.panel);
			return;
		}
		this.active.after(this.panel);
	}

	private close(focus = false, updateUrl = true) {
		this.openToken++;
		const active = this.active;
		const hadPanel = Boolean(this.panel);
		active?.classList.remove('is-open');
		const link = active?.querySelector<HTMLAnchorElement>('[data-music-open]');
		link?.setAttribute('aria-expanded', 'false');
		this.panel?.remove();
		this.panel = undefined;
		this.active = undefined;
		if (hadPanel) this.scheduleLayout();
		if (focus) link?.focus({ preventScroll: true });
		if (updateUrl && location.hash) {
			const url = new URL(location.href);
			url.hash = '';
			history.replaceState(history.state, '', url);
		}
	}
}

if (!customElements.get('music-gallery'))
	customElements.define('music-gallery', MusicGallery);
