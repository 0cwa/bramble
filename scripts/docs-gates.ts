// node scripts/docs-gates.ts [--fix | --pre-push [--site <dir>]]
//
// Help-article, page and blog text that waits for a release (website/README.md, "Text that waits
// for a release"). The marketing pages and the blog are built from another repository,
// bramble-sh/website; when it's checked out next to this one as ../bramble-website, the status and
// --fix cover its gates too (docs/website-split.md).
//
// - No flag: where each gate stands. Still waiting, out on some targets, or out everywhere, which
//   means the gate can go: keep the Since text and delete the Until and Rollout. The deploy prints
//   this in its job summary.
// - --fix: after a rebase, point gates at the commits it rewrote. A rebase gives every unpushed
//   commit a new hash but keeps its subject and author date, which is how the new one is found.
// - --pre-push: the .githooks/pre-push check. Refuses a push whose articles name a commit the
//   pushed history doesn't contain, because the website deploy would fail on it.
// - --pre-push --site <dir>: the same check for the marketing pages' repository at <dir>, run by
//   its own pre-push hook. Its gates name this repository's commits, so each has to be on
//   origin/main here, which its deploy checks out.
//
// Exits 1 on a gate the website build would refuse.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	articleGate,
	type GateStatus,
	gateStatus,
	parseGates,
	type StatusLookup,
} from "../packages/site/src/doc-gates.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = "website/src/content/docs";
/**
 * Everywhere text can wait for a release: help articles, blog posts about a change, the site's
 * components (the download box offers an install only once a release has it), and its pages (the
 * privacy policy describes a feature once a release has it).
 */
const GATED = [DOCS, "website/src/components", "website/src/pages", "packages/site/src/components"];
/** The marketing pages' repository, next to this one, and where text in it can wait. */
const SITE = resolve(ROOT, "../bramble-website");
const SITE_GATED = ["src/content/blog", "src/components", "src/pages"];
const SITE_NAME = "bramble-website";
/** A file's name in what this prints: help articles keep their bare name, the rest say where. */
const label = (dir: string, name: string) => {
	const where = /(?:^|\/)(blog|components|pages)$/.exec(dir)?.[1];
	return where ? `${where}/${name}` : name;
};

type Article = { name: string; mdx: string };

export interface Unreachable {
	file: string;
	commit: string;
	/** The commit a rebase rewrote it as, when one in the history matches. */
	rewrittenAs?: string;
}

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	}).trim();
}

function standing(s: GateStatus, done: string): string {
	const shipped = s.shipped.map((r) => `${r.target} ${r.version}`).join(", ");
	const waiting = `waiting for ${s.pending.join(", ")}`;
	if (s.state === "none") return waiting;
	if (s.state === "partial") return `in ${shipped}; ${waiting}`;
	return `shipped everywhere (${shipped}): ${done}`;
}

/** One line per gated commit and target list in each article, and per article that waits. */
export function describeGates(files: Article[], status: StatusLookup): string[] {
	const lines: string[] = [];
	for (const { name, mdx } of files) {
		const seen = new Set<string>();
		for (const g of parseGates(mdx, name)) {
			const key = `${g.commit} ${g.on.join(",")}`;
			if (seen.has(key)) continue;
			seen.add(key);
			const done = "keep the Since text, delete the Until and Rollout";
			lines.push(`${name}  ${g.commit}  ${standing(status(g.commit, g.on), done)}`);
		}
		const article = articleGate(mdx);
		if (article) {
			const s = status(article.commit, article.on);
			const done = "delete since and sinceOn from the frontmatter";
			lines.push(`${name}  ${article.commit}  whole article, ${standing(s, done)}`);
		}
	}
	return lines;
}

/** The articles in `dir` that carry a gate, as of commit `tip`. */
export function filesAt(tip: string, dir: string, cwd = ROOT): Article[] {
	let found: string;
	try {
		found = git(
			cwd,
			"grep",
			"-l",
			"-E",
			"-e",
			"<(Since|Until|Rollout)[ >]",
			"-e",
			"^since:",
			tip,
			"--",
			dir,
		);
	} catch {
		return []; // git grep exits 1 when nothing matches
	}
	return found
		.split("\n")
		.filter(Boolean)
		.map((line) => line.slice(tip.length + 1))
		.sort()
		.map((path) => ({ name: path.slice(dir.length + 1), mdx: git(cwd, "show", `${tip}:${path}`) }));
}

function gatedCommits({ name, mdx }: Article): string[] {
	const commits = parseGates(mdx, name).map((g) => g.commit);
	const article = articleGate(mdx);
	if (article) commits.push(article.commit);
	return [...new Set(commits)];
}

function contains(tip: string, commit: string, cwd: string): boolean {
	try {
		git(cwd, "merge-base", "--is-ancestor", commit, tip);
		return true;
	} catch {
		return false;
	}
}

/** The commit in `tip`'s history with `commit`'s subject and author date, abbreviated alike. */
function rewrittenAs(commit: string, tip: string, cwd: string): string | undefined {
	let original: string;
	try {
		original = git(cwd, "log", "-1", "--format=%at%x09%s", commit);
	} catch {
		return undefined; // not even in this clone, so nothing to match it by
	}
	const [authored] = original.split("\t");
	const candidates = git(cwd, "log", tip, `--since=@${authored}`, "--format=%H%x09%at%x09%s");
	const match = candidates
		.split("\n")
		.find((line) => line.slice(line.indexOf("\t") + 1) === original);
	return (
		match && git(cwd, "rev-parse", `--short=${commit.length}`, match.slice(0, match.indexOf("\t")))
	);
}

/** Gates naming a commit outside `tip`'s history, which the deploy of `tip` would fail on. */
export function unreachableGates(files: Article[], tip: string, cwd = ROOT): Unreachable[] {
	const out: Unreachable[] = [];
	for (const file of files) {
		for (const commit of gatedCommits(file)) {
			if (contains(tip, commit, cwd)) continue;
			const rewritten = rewrittenAs(commit, tip, cwd);
			out.push({ file: file.name, commit, ...(rewritten ? { rewrittenAs: rewritten } : {}) });
		}
	}
	return out;
}

/** The working tree's articles in `dir`, as `label` names them. */
function filesIn(dir: string, cwd: string): Article[] {
	return readdirSync(join(cwd, dir))
		.filter((f) => /\.(mdx?|astro)$/.test(f))
		.sort()
		.map((name) => ({ name: label(dir, name), mdx: readFileSync(join(cwd, dir, name), "utf8") }));
}

/**
 * Point the working tree's gates at the commits a rebase rewrote theirs as. The files are read from
 * `files` (the marketing pages' checkout), the history from `cwd`.
 */
export function fixGates(
	dirs: string | string[] = GATED,
	cwd = ROOT,
	files = cwd,
): { fixed: Unreachable[]; left: Unreachable[] } {
	const found: Unreachable[] = [];
	for (const dir of [dirs].flat()) {
		const inDir = unreachableGates(filesIn(dir, files), "HEAD", cwd);
		for (const { file, commit, rewrittenAs: next } of inDir) {
			if (!next) continue;
			const path = join(files, dir, file.slice(file.lastIndexOf("/") + 1));
			const text = readFileSync(path, "utf8")
				.replaceAll(`commit="${commit}"`, `commit="${next}"`)
				.replace(new RegExp(`^(since:\\s*["']?)${commit}(["']?\\s*)$`, "m"), `$1${next}$2`);
			writeFileSync(path, text);
		}
		found.push(...inDir);
	}
	return { fixed: found.filter((g) => g.rewrittenAs), left: found.filter((g) => !g.rewrittenAs) };
}

function describeUnreachable({ file, commit, rewrittenAs: next }: Unreachable): string {
	return next
		? `  ${file}  ${commit} is now ${next} (a rebase rewrote it)`
		: `  ${file}  ${commit} isn't in this history`;
}

/**
 * The pre-push check, over git's protocol on stdin: one `<local ref> <local sha> <remote ref>
 * <remote sha>` line per ref. Returns the exit code: 1 to refuse the push.
 */
export function prePush(stdin: string, dirs: string | string[] = GATED, cwd = ROOT): number {
	const blocked: Unreachable[] = [];
	for (const line of stdin.split("\n").filter(Boolean)) {
		const [localRef = "", localSha = ""] = line.split(" ");
		if (!localRef.startsWith("refs/heads/") || /^0+$/.test(localSha)) continue;
		for (const dir of [dirs].flat()) {
			const files = filesAt(localSha, dir, cwd).map((f) => ({ ...f, name: label(dir, f.name) }));
			blocked.push(...unreachableGates(files, localSha, cwd));
		}
	}
	if (blocked.length === 0) return 0;
	console.error(
		[
			"Push blocked: help articles wait for commits this push doesn't contain, so the website deploy would fail.",
			...blocked.map(describeUnreachable),
			"Run `pnpm docs:gates --fix`, commit, and push again.",
		].join("\n"),
	);
	return 1;
}

/**
 * The marketing pages' pre-push check: a pushed branch's gates, read from `site`'s history, must
 * name commits on `published` here, the branch its deploy checks out. Returns the exit code.
 */
export function sitePrePush(
	stdin: string,
	site: string,
	dirs: string | string[] = SITE_GATED,
	cwd = ROOT,
	published = "origin/main",
): number {
	const blocked: Unreachable[] = [];
	for (const line of stdin.split("\n").filter(Boolean)) {
		const [localRef = "", localSha = ""] = line.split(" ");
		if (!localRef.startsWith("refs/heads/") || /^0+$/.test(localSha)) continue;
		for (const dir of [dirs].flat()) {
			const files = filesAt(localSha, dir, site).map((f) => ({ ...f, name: label(dir, f.name) }));
			blocked.push(...unreachableGates(files, published, cwd));
		}
	}
	if (blocked.length === 0) return 0;
	console.error(
		[
			`Push blocked: text here waits for commits that bramble-sh/bramble's ${published} doesn't have, so the deploy would fail.`,
			...blocked.map(describeUnreachable),
			"Push bramble-sh/bramble first (and fetch it), or after a rebase there run its `pnpm docs:gates --fix`.",
		].join("\n"),
	);
	return 1;
}

/** The marketing pages' checkout next to this one, if there is one. */
const siteHere = () => existsSync(join(SITE, ".git"));
const siteFiles = (dir: string) =>
	filesIn(dir, SITE).map((f) => ({ ...f, name: `${SITE_NAME}/${f.name}` }));

function main(): number {
	const site = process.argv.indexOf("--site");
	if (process.argv.includes("--pre-push")) {
		const stdin = readFileSync(0, "utf8");
		return site === -1
			? prePush(stdin)
			: sitePrePush(stdin, resolve(process.argv[site + 1] ?? "."));
	}
	if (process.argv.includes("--fix")) {
		const here = fixGates();
		const there = siteHere() ? fixGates(SITE_GATED, ROOT, SITE) : { fixed: [], left: [] };
		const fixed = [
			...here.fixed,
			...there.fixed.map((g) => ({ ...g, file: `${SITE_NAME}/${g.file}` })),
		];
		const left = [
			...here.left,
			...there.left.map((g) => ({ ...g, file: `${SITE_NAME}/${g.file}` })),
		];
		for (const g of fixed) console.log(`${g.file}  ${g.commit} -> ${g.rewrittenAs}`);
		for (const g of left) console.error(describeUnreachable(g).trim());
		if (!fixed.length && !left.length) console.log("Every gate names a commit in this history.");
		return left.length ? 1 : 0;
	}
	const files = [
		...GATED.flatMap((dir) => filesIn(dir, ROOT)),
		...(siteHere() ? SITE_GATED.flatMap(siteFiles) : []),
	];
	const lines = describeGates(files, gateStatus);
	console.log(lines.length ? lines.join("\n") : "No help article waits for a release.");
	return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		process.exit(main());
	} catch (e) {
		console.error((e as Error).message);
		process.exit(1);
	}
}
