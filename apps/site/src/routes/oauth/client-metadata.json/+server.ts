import type { RequestHandler } from './$types';

import document from '../../../../../../packages/contracts/src/integrations/solus-client-metadata.json';



export const prerender = false;

export const GET: RequestHandler = () =>
	new Response(JSON.stringify(document, null, 2), {
		headers: {
			'Content-Type': 'application/json',
			'Cache-Control': 'public, max-age=3600'
		}
	});
