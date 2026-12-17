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
		this.applyFilters(false);
		document.fonts?.ready.then(() => this.scheduleLayout());
		window.addEventListener('load', () => this.scheduleLayout(), { signal });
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
			this.querySelector<HTMLSelectElement>('[data-music-sort]')?.value;
		const previousOrder = this.cards.slice();
		this.cards.sort((left, right) => {
			if (sort === 'name')
				return (left.dataset.name ?? '').localeCompare(
					right.dataset.name ?? '',
					'zh-CN',
				);
			if (sort === 'updated')
				return Number(right.dataset.updated) - Number(left.dataset.updated);
			return Number(left.dataset.rank) - Number(right.dataset.rank);
		});
		const orderChanged = this.cards.some(
			(card, index) => card !== previousOrder[index],
		);
		const wallMode = this.filter === 'all';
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
		this.scheduleLayout();
	}

	private openFromHash() {
		const card = this.cards.find(
			(card) => `#${card.dataset.key}` === location.hash && !card.hidden,
		);
		if (card && this.active !== card) void this.open(card, false);
		else if (!location.hash) this.close(false, false);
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

	private layoutGrid() {
		const grid = this.querySelector<HTMLElement>('[data-music-grid]');
		if (!grid) return;
		if (grid.dataset.layout === 'grid') {
			grid.style.removeProperty('grid-auto-rows');
			for (const card of this.cards)
				card.style.removeProperty('grid-row-end');
			this.panel?.style.removeProperty('grid-row-end');
			return;
		}
		const rowHeight = 8;
		grid.style.gridAutoRows = `${rowHeight}px`;
		const items = [
			...this.cards.filter((card) => !card.hidden),
			...(this.panel ? [this.panel] : []),
		];
		for (const item of items) item.style.gridRowEnd = 'auto';
		const gap = Number.parseFloat(getComputedStyle(grid).rowGap) || 0;
		const spans = items.map((item) => {
			const target =
				item === this.panel
					? item
					: (item.querySelector<HTMLElement>('.music-card-art') ?? item);
			const height = target.getBoundingClientRect().height;
			return Math.max(1, Math.ceil((height + gap) / (rowHeight + gap)));
		});
		items.forEach((item, index) => {
			item.style.gridRowEnd = `span ${spans[index]}`;
		});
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
