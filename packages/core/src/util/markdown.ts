import { launchableUrl } from "./url";

/** A small markdown dialect for notes. See docs/notes-markdown.md for what it reads and why. */

export type Inline =
	| { t: "text"; v: string }
	| { t: "code"; v: string }
	| { t: "strong" | "em" | "del"; c: Inline[] }
	| { t: "link"; href: string; c: Inline[] };

export type ListItem = { indent: number; marker: string; checked?: boolean; c: Inline[] };

export type Block =
	| { t: "p"; lines: Inline[][] }
	| { t: "h"; level: number; c: Inline[] }
	| { t: "quote"; lines: Inline[][] }
	| { t: "code"; v: string }
	| { t: "hr" }
	| { t: "list"; items: ListItem[] }
	// Blank lines between blocks, counted, so a plain note keeps its spacing.
	| { t: "gap"; n: number };

const MAX_DEPTH = 4;
const DELIMS = ["**", "__", "~~", "*", "_"] as const;
type Delim = (typeof DELIMS)[number];
const KIND: Record<Delim, "strong" | "em" | "del"> = {
	"**": "strong",
	__: "strong",
	"~~": "del",
	"*": "em",
	_: "em",
};

const isWord = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch);

// Word edges are judged outside the whole run of marker characters, so `my__key__x` and base64
// stay as typed. A single `*` or `_` never pairs from inside a longer run, and a backslash before
// a marker keeps it as typed (the backslash stays visible too).
const opens = ({ s, runStart }: Scan, i: number, d: Delim) => {
	const before = s[(runStart[i] as number) - 1];
	return (
		s.startsWith(d, i) &&
		before !== "\\" &&
		!isWord(before) &&
		!isSpace(s[i + d.length]) &&
		(d.length === 2 || s[i + 1] !== d)
	);
};
const closes = ({ s, runEnd }: Scan, j: number, d: Delim) =>
	j > 0 &&
	s.startsWith(d, j) &&
	s[j - 1] !== "\\" &&
	!isSpace(s[j - 1]) &&
	!isWord(s[runEnd[j] as number]) &&
	(d.length === 2 || s[j - 1] !== d);

/** One line plus "next X at or after i" tables, so every lookup is O(1) and a parse is linear. */
interface Scan {
	s: string;
	closer: Record<Delim, Int32Array>;
	bracket: Int32Array;
	paren: Int32Array;
	openParen: Int32Array;
	space: Int32Array;
	// Where the run of identical characters holding i starts, and where it ends (exclusive).
	runStart: Int32Array;
	runEnd: Int32Array;
	// Backtick run start -> its length and the next run of the same length.
	ticks: Map<number, { len: number; next: number }>;
	// Memos that keep repeated `[` and `http` from re-reading the same address.
	links: Map<number, { href: string | null; end: number }>;
	autolinkFailed: Set<number>;
}

function scan(s: string): Scan {
	const n = s.length;
	const table = () => new Int32Array(n + 2).fill(-1);
	const closer = Object.fromEntries(DELIMS.map((d) => [d, table()])) as Record<Delim, Int32Array>;
	const [bracket, paren, openParen, space] = [table(), table(), table(), table()];
	const [runStart, runEnd] = [table(), table()];
	const sc: Scan = {
		s,
		closer,
		bracket,
		paren,
		openParen,
		space,
		runStart,
		runEnd,
		ticks: new Map(),
		links: new Map(),
		autolinkFailed: new Set(),
	};
	for (let i = 0; i < n; i++)
		runStart[i] = i > 0 && s[i - 1] === s[i] ? (runStart[i - 1] as number) : i;
	for (let i = n - 1; i >= 0; i--) {
		const ch = s[i];
		runEnd[i] = s[i + 1] === ch ? (runEnd[i + 1] as number) : i + 1;
		for (const d of DELIMS) closer[d][i] = closes(sc, i, d) ? i : (closer[d][i + 1] as number);
		bracket[i] = ch === "]" ? i : (bracket[i + 1] as number);
		paren[i] = ch === ")" ? i : (paren[i + 1] as number);
		openParen[i] = ch === "(" ? i : (openParen[i + 1] as number);
		space[i] = isSpace(ch) ? i : (space[i + 1] as number);
	}
	const runs: [number, number][] = [];
	for (let i = 0; i < n; i++) {
		if (s[i] !== "`") continue;
		let j = i;
		while (s[j] === "`") j++;
		runs.push([i, j - i]);
		i = j - 1;
	}
	const lastByLen = new Map<number, number>();
	for (let r = runs.length - 1; r >= 0; r--) {
		const [start, len] = runs[r] as [number, number];
		sc.ticks.set(start, { len, next: lastByLen.get(len) ?? -1 });
		lastByLen.set(len, start);
	}
	return sc;
}

const safeHref = (raw: string) => (/^https?:\/\//i.test(raw) ? launchableUrl(raw) : null);

/** The address after `](`, read once per `]` however many `[` share it. */
function destination(sc: Scan, close: number) {
	const start = close + 2;
	let end = sc.paren[start] as number;
	const open = sc.openParen[start] as number;
	// One level of parentheses inside an address, as in wiki links.
	if (end !== -1 && open !== -1 && open < end) end = sc.paren[end + 1] as number;
	const space = sc.space[start] as number;
	if (end === -1 || (space !== -1 && space < end)) return { href: null, end: -1 };
	return { href: safeHref(sc.s.slice(start, end)), end };
}

function link(sc: Scan, i: number, to: number) {
	const close = sc.bracket[i + 1] as number;
	if (close <= i + 1 || sc.s[close + 1] !== "(") return null;
	let dest = sc.links.get(close);
	if (!dest) {
		dest = destination(sc, close);
		sc.links.set(close, dest);
	}
	return dest.href && dest.end < to ? { href: dest.href, textEnd: close, end: dest.end + 1 } : null;
}

function autolink(sc: Scan, i: number, to: number) {
	const { s } = sc;
	if (isWord(s[i - 1]) || !/^https?:\/\//i.test(s.slice(i, i + 8))) return null;
	const space = sc.space[i] as number;
	const tokenEnd = space === -1 || space > to ? to : space;
	// An address that failed runs to the same end as any later `http` in it: don't read it again.
	if (sc.autolinkFailed.has(tokenEnd)) return null;
	let end = tokenEnd;
	const url = s.slice(i, end);
	let unclosed = url.split(")").length - url.split("(").length;
	while (end > i) {
		const last = s[end - 1] as string;
		if (last === ")" && unclosed > 0) unclosed--;
		else if (!/[.,:;!?'"*_~]/.test(last)) break;
		end--;
	}
	const href = launchableUrl(s.slice(i, end));
	if (href && end - i > "https://".length) return { href, end };
	sc.autolinkFailed.add(tokenEnd);
	return null;
}

function parseInline(sc: Scan, from: number, to: number, depth = 0, inLink = false): Inline[] {
	const { s } = sc;
	if (depth >= MAX_DEPTH) return from < to ? [{ t: "text", v: s.slice(from, to) }] : [];
	const out: Inline[] = [];
	let buf = "";
	const push = (node: Inline) => {
		if (buf) out.push({ t: "text", v: buf });
		buf = "";
		out.push(node);
	};
	let i = from;
	outer: while (i < to) {
		const ch = s[i] as string;
		const run = ch === "`" ? sc.ticks.get(i) : undefined;
		if (run) {
			if (run.next !== -1 && run.next + run.len <= to) {
				const v = s.slice(i + run.len, run.next);
				push({ t: "code", v: /^ .*[^ ].* $/.test(v) ? v.slice(1, -1) : v });
				i = run.next + run.len;
			} else {
				buf += s.slice(i, i + run.len);
				i += run.len;
			}
			continue;
		}
		if (ch === "[" && !inLink) {
			const l = link(sc, i, to);
			if (l) {
				push({ t: "link", href: l.href, c: parseInline(sc, i + 1, l.textEnd, depth + 1, true) });
				i = l.end;
				continue;
			}
		}
		if ((ch === "h" || ch === "H") && !inLink) {
			const a = autolink(sc, i, to);
			if (a) {
				push({ t: "link", href: a.href, c: [{ t: "text", v: s.slice(i, a.end) }] });
				i = a.end;
				continue;
			}
		}
		for (const d of DELIMS) {
			if (d[0] !== ch || !opens(sc, i, d)) continue;
			let j = sc.closer[d][i + d.length + 1] as number;
			if (j === -1) continue;
			// A closer inside a longer run ends at the run's end: `***x***` is bold italic.
			while (s[j + d.length] === ch && j + 1 + d.length <= to && closes(sc, j + 1, d)) j++;
			if (j + d.length > to) continue;
			push({ t: KIND[d], c: parseInline(sc, i + d.length, j, depth + 1, inLink) });
			i = j + d.length;
			continue outer;
		}
		buf += ch;
		i++;
	}
	if (buf) out.push({ t: "text", v: buf });
	return out;
}

const inline = (line: string) => parseInline(scan(line), 0, line.length);

// A fence's opening line is bare or names a language; other text on it would vanish.
const FENCE = /^ {0,3}```+[\w+.#-]*\s*$/;
const FENCE_END = /^ {0,3}```+\s*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*\S)/;
const QUOTE = /^ {0,3}>(?: (.*))?$/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const TASK = /^\[([ xX])\](?:[ \t]+(.*))?$/;

export function parseMarkdown(src: string): Block[] {
	const lines = src.split(/\r?\n/);
	const blocks: Block[] = [];
	let i = 0;
	const take = (re: RegExp) => {
		const taken: RegExpMatchArray[] = [];
		for (let m = lines[i]?.match(re); m; m = lines[i]?.match(re)) {
			taken.push(m);
			i++;
		}
		return taken;
	};
	while (i < lines.length) {
		const line = lines[i] as string;
		if (!line.trim()) {
			const from = i;
			while (i < lines.length && !lines[i]?.trim()) i++;
			if (blocks.length && i < lines.length) blocks.push({ t: "gap", n: i - from });
		} else if (FENCE.test(line)) {
			let end = i + 1;
			while (end < lines.length && !FENCE_END.test(lines[end] as string)) end++;
			blocks.push({ t: "code", v: lines.slice(i + 1, end).join("\n") });
			i = end + 1;
		} else if (HR.test(line)) {
			blocks.push({ t: "hr" });
			i++;
		} else if (HEADING.test(line)) {
			const [, hashes, body] = line.match(HEADING) as RegExpMatchArray;
			blocks.push({ t: "h", level: (hashes as string).length, c: inline(body as string) });
			i++;
		} else if (QUOTE.test(line)) {
			blocks.push({ t: "quote", lines: take(QUOTE).map((m) => inline(m[1] ?? "")) });
		} else if (ITEM.test(line)) {
			const items = take(ITEM).map(([, lead, marker, body]): ListItem => {
				const width = (lead as string).replace(/\t/g, "  ").length;
				const task = (body as string).match(TASK);
				return {
					indent: Math.min(6, Math.floor(width / 2)),
					marker: /\d/.test(marker as string) ? (marker as string) : "-",
					...(task && { checked: task[1] !== " " }),
					c: inline(task ? (task[2] ?? "") : (body as string)),
				};
			});
			blocks.push({ t: "list", items });
		} else {
			const para: Inline[][] = [];
			while (i < lines.length) {
				const l = lines[i] as string;
				if (!l.trim() || [FENCE, HR, HEADING, QUOTE, ITEM].some((re) => re.test(l))) break;
				para.push(inline(l));
				i++;
			}
			blocks.push({ t: "p", lines: para });
		}
	}
	return blocks;
}

const plain = (nodes: Inline[]): string => nodes.map((n) => ("v" in n ? n.v : plain(n.c))).join("");

function blockLines(b: Block): string[] {
	if (b.t === "p" || b.t === "quote") return b.lines.map(plain);
	if (b.t === "h") return [plain(b.c)];
	if (b.t === "code") return b.v.split("\n");
	if (b.t === "list") return b.items.map((item) => plain(item.c));
	return [];
}

/** The first line of text in a note, without markdown markers, for the vault list. */
export function markdownPreview(src: string): string {
	const head = src.split("\n", 40).join("\n");
	for (const block of parseMarkdown(head)) {
		const line = blockLines(block).find((l) => l.trim());
		if (line) return line.trim();
	}
	return "";
}
