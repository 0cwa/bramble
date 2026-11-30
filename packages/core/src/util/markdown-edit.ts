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
const WRAP = { bold: "**", italic: "_", code: "`" } as const;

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

function wrap(value: string, s: number, e: number, mark: string): Edit {
	const sel = value.slice(s, e);
	const m = mark.length;
	if (s >= m && value.slice(s - m, s) === mark && value.slice(e, e + m) === mark) {
		return { start: s - m, end: e + m, text: sel, selStart: s - m, selEnd: e - m };
	}
	if (sel.length >= 2 * m && sel.startsWith(mark) && sel.endsWith(mark)) {
		return { start: s, end: e, text: sel.slice(m, -m), selStart: s, selEnd: e - 2 * m };
	}
	const core = sel.trim();
	const lead = core ? sel.indexOf(core) : sel.length;
	const from = s + lead + m;
	const text = sel.slice(0, lead) + mark + core + mark + sel.slice(lead + core.length);
	return { start: s, end: e, text, selStart: from, selEnd: from + core.length };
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
	if (!sel) return { start: s, end: e, text: "[](url)", selStart: s + 1, selEnd: s + 1 };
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

export function formatEdit(value: string, s: number, e: number, format: Format): Edit {
	if (format === "link") return link(value, s, e);
	if (format === "code" && value.slice(s, e).includes("\n")) return fence(value, s, e);
	if (format === "bold" || format === "italic" || format === "code") {
		return wrap(value, s, e, WRAP[format]);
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
