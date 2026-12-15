import { loadRenderers } from "astro:container";
import { render } from "astro:content";
import { getContainerRenderer } from "@astrojs/mdx/container-renderer";
import { BLOG, SITE } from "@site/consts";
import type { APIRoute } from "astro";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { getPosts } from "@/posts";

function escapeXml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

/**
 * Feed readers don't resolve relative URLs, so each link and image points at the site. Inline
 * styles go: a reader that keeps a code block's text colours but not its background shows dark
 * text on a dark page.
 */
function forFeed(html: string, page: URL): string {
	return html.replace(/<[a-z][^>]*>/gi, (tag) =>
		tag
			.replace(/\sstyle="[^"]*"/g, "")
			.replace(
				/\s(href|src)="([^"]*)"/g,
				(_, attr, url) => ` ${attr}="${new URL(url, page).href}"`,
			),
	);
}

/** The whole of every published post, for feed readers. */
export const GET: APIRoute = async () => {
	const container = await AstroContainer.create({
		renderers: await loadRenderers([getContainerRenderer()]),
	});
	const items = [];
	for (const post of await getPosts()) {
		const link = new URL(`/blog/${post.id}`, SITE.url);
		const { Content } = await render(post);
		const html = forFeed(await container.renderToString(Content), link);
		items.push(`<item>
<title>${escapeXml(post.data.title)}</title>
<link>${link.href}</link>
<guid>${link.href}</guid>
<pubDate>${post.data.pubDate.toUTCString()}</pubDate>
<description>${escapeXml(post.data.description)}</description>
<content:encoded>${escapeXml(html)}</content:encoded>
</item>`);
	}
	const xml = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
<title>${escapeXml(BLOG.title)}</title>
<link>${new URL("/blog", SITE.url).href}</link>
<description>${escapeXml(BLOG.description)}</description>
<language>en</language>
<atom:link href="${new URL(BLOG.feed, SITE.url).href}" rel="self" type="application/rss+xml"/>
${items.join("\n")}
</channel>
</rss>
`;
	return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
};
