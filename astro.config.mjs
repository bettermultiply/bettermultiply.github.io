import { rehypeHeadingIds } from '@astrojs/markdown-remark';
import sitemap from '@astrojs/sitemap';
import tailwind from '@astrojs/tailwind';
import toc from '@jsdevtools/rehype-toc';
import compress from '@playform/compress';
import {
	transformerMetaHighlight,
	transformerMetaWordHighlight,
	transformerNotationDiff,
	transformerNotationErrorLevel,
	transformerNotationFocus,
	transformerNotationHighlight,
	transformerNotationWordHighlight,
} from '@shikijs/transformers';
import icon from 'astro-icon';
import pagefind from 'astro-pagefind';
import { defineConfig } from 'astro/config';
import { rehypeAccessibleEmojis } from 'rehype-accessible-emojis';
import rehypeExternalLinks from 'rehype-external-links';
import rehypeKatax from 'rehype-katex';
import emoji from 'remark-emoji';
import remarkMath from 'remark-math';
import { Site } from './src/config';
import { getMarkdownEntries } from './src/utils/post';
import { remarkPostTime, remarkReadingTime } from './src/utils/remark';
import { transformerEnhanser } from './src/utils/shiki';

const excludeSitemapFiles = (await getMarkdownEntries()).filter(
	(entry) => entry.file.data.hidden,
);

// Dev-only write endpoint used by /music/manage when running `bun run dev`.
// It is intentionally absent from production builds and Pages.
function localErrorMessage(error) {
	const issues = error?.issues;
	if (Array.isArray(issues))
		return issues
			.map((issue) => {
				const path =
					Array.isArray(issue.path) && issue.path.length
						? issue.path.join('.')
						: 'request';
				return `${path}: ${issue.message}`;
			})
			.join('；');
	return error instanceof Error ? error.message : String(error);
}

function localMusicWriter() {
	return {
		name: 'local-music-writer',
		apply: 'serve',
		configureServer(server) {
			if (server.config.command !== 'serve') return;
			const limit = 2_000_000;
			server.middlewares.use('/music/local-apply', async (req, res) => {
				const send = (status, payload) => {
					if (res.writableEnded) return;
					res.statusCode = status;
					res.setHeader('content-type', 'application/json; charset=utf-8');
					res.setHeader('cache-control', 'no-store');
					res.end(JSON.stringify(payload));
				};
				if (req.method !== 'POST')
					return send(405, { ok: false, error: '仅支持 POST。' });
				if (req.headers['x-music-local'] !== '1')
					return send(403, { ok: false, error: '本地写入请求缺少标记。' });
				const origin = req.headers.origin;
				const host = req.headers.host;
				if (
					origin &&
					host &&
					origin !== `http://${host}` &&
					origin !== `https://${host}`
				)
					return send(403, { ok: false, error: '本地写入请求来源不匹配。' });
				const chunks = [];
				let size = 0;
				try {
					for await (const chunk of req) {
						const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
						size += buffer.length;
						if (size > limit) {
							send(413, { ok: false, error: '本地写入请求过大。' });
							req.destroy();
							return;
						}
						chunks.push(buffer);
					}
				} catch {
					return send(400, { ok: false, error: '无法读取本地写入请求。' });
				}
				try {
					const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
					if (
						!body ||
						typeof body !== 'object' ||
						!body.request ||
						typeof body.request !== 'object'
					)
						throw new Error('本地写入请求格式不正确。');
					const { runRequest } = await server.ssrLoadModule(
						'/scripts/music/cli.ts',
					);
					const result = await runRequest(process.cwd(), body.request, {
						requestId:
							typeof body.requestId === 'string'
								? body.requestId.slice(0, 200)
								: undefined,
					});
					send(200, {
						ok: true,
						result: {
							library: result.library,
							kind: result.kind,
							entityId: result.entityId,
							summary: result.summary,
							warnings: result.warnings,
							changed: result.changed,
						},
					});
				} catch (error) {
					send(400, { ok: false, error: localErrorMessage(error) });
				}
			});
		},
	};
}

// https://astro.build/config
export default defineConfig({
	site: Site,
	build: {
		format: 'file',
	},
	integrations: [
		tailwind({
			applyBaseStyles: false,
		}),
		icon({
			iconDir: 'src/assets',
		}),
		pagefind(),
		sitemap({
			filter: (page) =>
				!excludeSitemapFiles.some((entry) => entry.url.href === page),
		}),
		compress({
			CSS: {
				csso: false,
				lightningcss: {
					minify: true,
				},
			},
			HTML: true,
			Image: true,
			JavaScript: true,
			SVG: true,
			Parser: {
				CSS: 'lightningcss',
			},
		}),
	],
	prefetch: {
		prefetchAll: true,
		defaultStrategy: 'hover',
	},
	vite: {
		plugins: [localMusicWriter()],
	},
	markdown: {
		shikiConfig: {
			themes: {
				light: 'vitesse-light',
				dark: 'vitesse-dark',
			},
			// disable word wrap for horizontal scrolling
			wrap: false,
			// Add custom transformers: https://shiki.style/guide/transformers
			// Find common transformers: https://shiki.style/packages/transformers
			transformers: [
				transformerMetaHighlight(),
				transformerMetaWordHighlight(),
				transformerNotationDiff(),
				transformerNotationErrorLevel(),
				transformerNotationFocus(),
				transformerNotationHighlight(),
				transformerNotationWordHighlight(),
				transformerEnhanser(),
			],
		},
		remarkPlugins: [emoji, remarkMath, remarkPostTime, remarkReadingTime],
		rehypePlugins: [
			rehypeAccessibleEmojis,
			[rehypeExternalLinks, { target: '_blank' }],
			rehypeHeadingIds,
			toc,
			rehypeKatax,
		],
	},
});
