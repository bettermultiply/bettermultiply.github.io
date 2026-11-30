import type { APIRoute } from 'astro';
import { getMusicLibrary } from '~/lib/music/library';

export const prerender = true;

export const GET: APIRoute = async () => {
	const { library } = await getMusicLibrary();
	return new Response(
		JSON.stringify({ generatedAt: new Date().toISOString(), library }),
		{
			headers: {
				'content-type': 'application/json; charset=utf-8',
				'cache-control': 'no-cache',
			},
		},
	);
};
