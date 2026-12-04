// Pure pieces of the DNF publisher (scripts/publish-dnf.ts), split out so they can be tested
// without createrepo_c, gpg or a network. They read the two files the refill walks: the signed
// repomd.xml, and the primary index it vouches for. createrepo_c writes both in a fixed shape, so a
// pattern is enough and an XML parser would be one more dependency in a job that holds a key.

type Entry = { path: string; sha256: string };

const sha256Of = (block: string): string | undefined =>
	block.match(/<checksum\b(?=[^>]*\btype="sha256")[^>]*>([0-9a-f]{64})<\/checksum>/)?.[1];

const hrefOf = (block: string): string | undefined =>
	block.match(/<location\b[^>]*\bhref="([^"]+)"/)?.[1];

/** One `<data>` entry of repomd.xml: where that index is, and the SHA-256 of the file as served. */
export function repomdData(repomd: string, type: string): Entry {
	const block = repomd.match(new RegExp(`<data type="${type}">([\\s\\S]*?)</data>`))?.[1];
	const path = block && hrefOf(block);
	if (!block || !path) throw new Error(`repomd.xml names no ${type} index`);
	const sha256 = sha256Of(block);
	if (!sha256) throw new Error(`${type} has no SHA-256 in repomd.xml`);
	return { path, sha256 };
}

/** Each package the primary index names: its path in the repository and its SHA-256. */
export function primaryPackages(primary: string): Entry[] {
	return [...primary.matchAll(/<package\b[^>]*>([\s\S]*?)<\/package>/g)].map(([, block = ""]) => {
		const path = hrefOf(block);
		if (!path) throw new Error("a package in the primary index has no location");
		const sha256 = sha256Of(block);
		if (!sha256) throw new Error(`${path} has no SHA-256 in the primary index`);
		return { path, sha256 };
	});
}
