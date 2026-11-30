export type Fetcher = typeof fetch;

// Never fetch a user-supplied host outside this allowlist, including redirect hops.
export async function resolvePlatformUrl(
	input: string,
	hosts: Set<string>,
	shortHosts: Set<string>,
	fetcher: Fetcher = fetch,
) {
	const safe = (value: string) => {
		const url = new URL(value);
		if (
			!hosts.has(url.hostname) ||
			!['http:', 'https:'].includes(url.protocol) ||
			url.port ||
			url.username ||
			url.password
		)
			throw new Error('不支持的链接地址。');
		url.protocol = 'https:';
		return url;
	};
	let url: URL | undefined;
	for (const match of input.match(/https?:\/\/[^\s<>"'，。]+/g) ?? []) {
		try {
			url = safe(match.replace(/[)）\]】]+$/, ''));
			break;
		} catch {
			/* Other links in share text. */
		}
	}
	if (!url) throw new Error('未找到受支持的平台链接。');
	for (let hop = 0; shortHosts.has(url.hostname) && hop < 5; hop++) {
		const response = await fetcher(url, {
			redirect: 'manual',
			signal: AbortSignal.timeout(15000),
		});
		const location = response.headers.get('location');
		await response.body?.cancel();
		if (response.status < 300 || response.status >= 400 || !location)
			throw new Error('短链接无法展开，请使用完整链接。');
		url = safe(new URL(location, url).href);
	}
	if (shortHosts.has(url.hostname)) throw new Error('短链接重定向次数过多。');
	return url;
}

export async function platformJson(
	url: string,
	referer: string,
	fetcher: Fetcher = fetch,
	encoding = 'utf-8',
): Promise<unknown> {
	let failure: unknown;
	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			const response = await fetcher(url, {
				redirect: 'error',
				headers: { Referer: referer, 'User-Agent': 'Mozilla/5.0' },
				signal: AbortSignal.timeout(20000),
			});
			if (!response.ok) throw new Error(`平台返回 HTTP ${response.status}`);
			return JSON.parse(
				new TextDecoder(encoding).decode(await response.arrayBuffer()),
			);
		} catch (error) {
			failure = error;
		}
	}
	throw new Error(
		`无法读取公开元数据：${failure instanceof Error ? failure.message : String(failure)}`,
	);
}
