import type { PageServerLoad } from './$types';

export const prerender = false;

async function linuxRelease(bucket: R2Bucket) {
	const feed = await bucket.get('latest-linux.yml');
	if (!feed || feed.size > 256 * 1024) return null;
	const metadata = await feed.text();
	const version = /^version: (\d+\.\d+\.\d+)\r?$/m.exec(metadata)?.[1];
	if (!version) return null;

	const files = new Set(Array.from(metadata.matchAll(/^  - url: (\S+)\r?$/gm), match => match[1]));
	async function asset(filename: string) {
		if (!files.has(filename)) return null;
		const file = await bucket.head(filename);
		if (!file?.size) return null;
		return { url: `https://releases.solus.sh/${filename}`, size: Math.ceil(file.size / 1_000_000) };
	}
	const [deb, appImage] = await Promise.all([
		asset(`Solus-${version}-amd64.deb`),
		asset(`Solus-${version}-x86_64.AppImage`),
	]);
	return deb || appImage ? { version, deb, appImage } : null;
}

export const load: PageServerLoad = async ({ platform }) => {
	const bucket = platform?.env?.RELEASES_BUCKET;
	return { release: bucket ? await linuxRelease(bucket).catch(() => null) : null };
};
