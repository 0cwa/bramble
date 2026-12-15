// @ts-check
import mdx from "@astrojs/mdx";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

// https://astro.build
export default defineConfig({
	site: "https://bramble.sh",
	// Emit flat files (/privacy.html, /support.html) rather than directories.
	// Cloudflare Pages serves these at the clean /privacy and /support paths (the
	// canonical URLs; see the page `path` props and Footer links) and redirects the
	// legacy .html URLs to them, so both keep working.
	// "_app", not "_astro": the router tells this half's files from the marketing half's by
	// folder (docs/website-split.md).
	build: { format: "file", assets: "_app" },
	// Astro 7's default ("jsx") drops the space where a line of text wraps onto a tag.
	compressHTML: true,
	integrations: [mdx()],
	markdown: {
		shikiConfig: { themes: { light: "github-light", dark: "github-dark" }, wrap: true },
	},
	vite: {
		plugins: [tailwindcss()],
	},
});
