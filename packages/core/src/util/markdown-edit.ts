/** The text edits behind the notes toolbar. Each replaces `start..end` and says what to select after. */
export interface Edit {
	start: number;
	end: number;
	text: string;
	selStart: number;
	selEnd: number;
}

export type Format = "heading" | "bold" | "italic" | "bullet" | "number" | "task" | "code" | "link";
type LineFormat = "heading" | "bullet" | "number" | "task";

// Italic is `_` so it can't be read as one half of a bold `**`.
const WRAP = { bold: "**", italic: "_" } as const;

const PREFIX: Record<LineFormat, RegExp> = {
	heading: /^#{1,6} /,
	bullet: /^[-*+] (?!\[[ xX]\] )/,
	number: /^\d{1,9}[.)] /,
	task: /^[-*+] \[[ xX]\] /,
};
const ANY_PREFIX = /^(?:#{1,6} |[-*+] \[[ xX]\] |[-*+] |\d{1,9}[.)] )/;
const ITEM = /^([ \t]*)(?:([-*+]) \[[ xX]\] |([-*+]) |(\d{1,9})([.)]) )/;

const lineStart = (v: string, i: number) => v.lastIndexOf("\n", i - 1) + 1;
const lineEnd = (v: string, i: number) => {
	const n = v.indexOf("\n", i);
	return n === -1 ? v.length : n;
};

const isWord = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

/** Bold and italic markers inside a word don't format, so a selection or caret in one takes the word. */
function toWord(value: string, s: number, e: number): [number, number] {
	while (isWord(value[s - 1]) && isWord(value[s])) s--;
	while (isWord(value[e - 1]) && isWord(value[e])) e++;
	return [s, e];
}

function wrap(value: string, s: number, e: number, mark: string, pad = ""): Edit {
	const open = mark + pad;
	const close = pad + mark;
	const m = open.length;
	const sel = value.slice(s, e);
	if (s >= m && value.slice(s - m, s) === open && value.slice(e, e + m) === close) {
		return { start: s - m, end: e + m, text: sel, selStart: s - m, selEnd: e - m };
	}
	// The caret right before a closing marker (pressed again after typing): step past it.
	if (
		s === e &&
		/\S/.test(value[s - 1] ?? " ") &&
		value.startsWith(close, s) &&
		!isWord(value[s + m])
	) {
		return { start: s, end: s, text: "", selStart: s + m, selEnd: s + m };
	}
	if (sel.length >= 2 * m && sel.startsWith(open) && sel.endsWith(close)) {
		return { start: s, end: e, text: sel.slice(m, -m), selStart: s, selEnd: e - 2 * m };
	}
	const core = sel.trim();
	const lead = core ? sel.indexOf(core) : sel.length;
	const from = s + lead + m;
	const text = sel.slice(0, lead) + open + core + close + sel.slice(lead + core.length);
	return { start: s, end: e, text, selStart: from, selEnd: from + core.length };
}

/** Formatting can't span lines, so each line of a longer selection gets its own pair. */
function wrapLines(value: string, s: number, e: number, mark: string): Edit {
	const m = mark.length;
	const parts = value.slice(s, e).split("\n");
	const on = (c: string) => c.length >= 2 * m && c.startsWith(mark) && c.endsWith(mark);
	const filled = parts.map((p) => p.trim()).filter(Boolean);
	const off = filled.length > 0 && filled.every(on);
	const text = parts
		.map((p) => {
			const core = p.trim();
			if (!core) return p;
			const lead = p.indexOf(core);
			const inner = off ? core.slice(m, -m) : mark + core + mark;
			return p.slice(0, lead) + inner + p.slice(lead + core.length);
		})
		.join("\n");
	return { start: s, end: e, text, selStart: s, selEnd: s + text.length };
}

function fence(value: string, s: number, e: number): Edit {
	const ls = lineStart(value, s);
	const body = value.slice(ls, lineEnd(value, e));
	return {
		start: ls,
		end: ls + body.length,
		text: `\`\`\`\n${body}\n\`\`\``,
		selStart: ls + 4,
		selEnd: ls + 4 + body.length,
	};
}

function link(value: string, s: number, e: number): Edit {
	const sel = value.slice(s, e);
	// Link text can't hold `]` or a line break; leave the selection and add an empty link after it.
	if (!sel || /[\]\n]/.test(sel)) {
		return { start: e, end: e, text: "[](url)", selStart: e + 1, selEnd: e + 1 };
	}
	const at = s + sel.length + 3;
	return { start: s, end: e, text: `[${sel}](url)`, selStart: at, selEnd: at + 3 };
}

function prefix(value: string, s: number, e: number, format: LineFormat): Edit {
	const ls = lineStart(value, s);
	const le = lineEnd(value, e);
	const parts = value
		.slice(ls, le)
		.split("\n")
		.map((line) => {
			const indent = (line.match(/^[ \t]*/) as RegExpMatchArray)[0];
			const rest = line.slice(indent.length);
			const content = rest.slice((rest.match(ANY_PREFIX)?.[0] ?? "").length);
			return { line, indent, content, has: PREFIX[format].test(rest) };
		});
	const filled = parts.filter((p) => p.line.trim());
	const remove = filled.length > 0 && filled.every((p) => p.has);
	let n = 0;
	const lines = parts.map((p) => {
		if (parts.length > 1 && !p.line.trim()) return p.line;
		if (remove) return p.indent + p.content;
		const mark = { heading: "# ", bullet: "- ", number: `${++n}. `, task: "- [ ] " }[format];
		return p.indent + mark + p.content;
	});
	const text = lines.join("\n");
	const only = parts[0] as (typeof parts)[number];
	if (parts.length > 1) return { start: ls, end: le, text, selStart: ls, selEnd: ls + text.length };
	const delta = text.length - only.line.length;
	const selStart = Math.max(ls + text.length - only.content.length, s + delta);
	return { start: ls, end: le, text, selStart, selEnd: Math.max(selStart, e + delta) };
}

export function formatEdit(value: string, s: number, end: number, format: Format): Edit {
	// A selection that ends at a line start (Shift+Down, triple-click) doesn't take in that line.
	const e = end > s && value[end - 1] === "\n" ? end - 1 : end;
	const sel = value.slice(s, e);
	if (format === "link") return link(value, s, e);
	if (format === "code") {
		if (sel.includes("\n")) return fence(value, s, e);
		const longest = (sel.match(/`+/g) ?? []).reduce((n, run) => Math.max(n, run.length), 0);
		return wrap(value, s, e, "`".repeat(longest + 1), /^`|`$/.test(sel) ? " " : "");
	}
	if (format === "bold" || format === "italic") {
		if (sel.includes("\n")) return wrapLines(value, s, e, WRAP[format]);
		return wrap(value, ...toWord(value, s, e), WRAP[format]);
	}
	return prefix(value, s, e, format);
}

/** Enter in a list item starts the next one; on an empty item it ends the list. */
export function enterEdit(value: string, caret: number): Edit | null {
	const ls = lineStart(value, caret);
	const le = lineEnd(value, caret);
	const line = value.slice(ls, le);
	const m = line.match(ITEM);
	if (!m || caret < ls + m[0].length) return null;
	if (!line.slice(m[0].length).trim())
		return { start: ls, end: le, text: "", selStart: ls, selEnd: ls };
	const [, indent, task, bullet, num, delim] = m;
	const mark = task ? `${task} [ ] ` : bullet ? `${bullet} ` : `${Number(num) + 1}${delim} `;
	const next = `\n${indent}${mark}`;
	return {
		start: caret,
		end: caret,
		text: next,
		selStart: caret + next.length,
		selEnd: caret + next.length,
	};
}
