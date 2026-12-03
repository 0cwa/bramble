import { describe, expect, it } from "vitest";
import { type Edit, enterEdit, type Format, formatEdit } from "./markdown-edit";

const apply = (value: string, e: Edit) => value.slice(0, e.start) + e.text + value.slice(e.end);

/** Runs a format on `value` with the selection marked by `[` and `]` (or `|` for a caret). */
function run(marked: string, format: Format) {
	let start = marked.indexOf("|");
	let end = start;
	let value = marked.slice(0, start) + marked.slice(start + 1);
	if (start === -1) {
		start = marked.indexOf("[");
		end = marked.indexOf("]", start) - 1;
		value = marked.slice(0, start) + marked.slice(start + 1, end + 1) + marked.slice(end + 2);
	}
	const edit = formatEdit(value, start, end, format);
	const out = apply(value, edit);
	return (
		out.slice(0, edit.selStart) +
		(edit.selStart === edit.selEnd ? "|" : `[${out.slice(edit.selStart, edit.selEnd)}]`) +
		out.slice(edit.selEnd)
	);
}

describe("formatEdit wraps", () => {
	it("bolds and unbolds a selection", () => {
		expect(run("a [b] c", "bold")).toBe("a **[b]** c");
		expect(run("a **[b]** c", "bold")).toBe("a [b] c");
		expect(run("a [**b**] c", "bold")).toBe("a [b] c");
	});

	it("puts the caret between an empty pair", () => {
		expect(run("a |", "bold")).toBe("a **|**");
		expect(run("|", "italic")).toBe("_|_");
	});

	it("italicises with underscores, so bold text isn't half-unwrapped", () => {
		expect(run("**[b]**", "italic")).toBe("**_[b]_**");
		expect(run("_[b]_", "italic")).toBe("[b]");
	});

	it("leaves the selection's outer spaces outside the markers", () => {
		expect(run("a[ b ]c", "bold")).toBe("a **[b]** c");
	});

	it("codes one line in backticks and several in a fence", () => {
		expect(run("run [ls] now", "code")).toBe("run `[ls]` now");
		expect(run("x\n[a\nb]\ny", "code")).toBe("x\n```\n[a\nb]\n```\ny");
		expect(run("x [a\nb] y", "code")).toBe("```\n[x a\nb y]\n```");
	});

	it("bolds a whole word when the selection or caret is inside it", () => {
		expect(run("hel[lo]", "bold")).toBe("**[hello]**");
		expect(run("he|llo", "italic")).toBe("_[hello]_");
		expect(run("hello|", "bold")).toBe("hello**|**");
	});

	it("steps out of a marker it just closed", () => {
		expect(run("**bold|**", "bold")).toBe("**bold**|");
		expect(run("say _it|_ now", "italic")).toBe("say _it_| now");
	});

	it("wraps each line of a selection over several", () => {
		expect(run("[a\n\nb]", "bold")).toBe("[**a**\n\n**b**]");
		expect(run("[**a**\n**b**]", "bold")).toBe("[a\nb]");
	});

	it("codes text with a backtick in a longer run", () => {
		expect(run("[a`b]", "code")).toBe("``[a`b]``");
		expect(run("[`a`]", "code")).toBe("`` [`a`] ``");
	});

	it("ignores a selection's closing line break", () => {
		expect(run("[a\n]b", "bullet")).toBe("- [a]\nb");
		expect(run("[a\n]b", "code")).toBe("`[a]`\nb");
	});

	it("links the selection and selects the address", () => {
		expect(run("see [bank] now", "link")).toBe("see [bank]([url]) now");
		expect(run("see |", "link")).toBe("see [|](url)");
		expect(run("[x\ny]", "link")).toBe("x\ny[|](url)");
	});
});

describe("formatEdit prefixes", () => {
	it("toggles a heading", () => {
		expect(run("Wi|fi", "heading")).toBe("# Wi|fi");
		expect(run("# Wi|fi", "heading")).toBe("Wi|fi");
		expect(run("## Wi|fi", "heading")).toBe("Wi|fi");
	});

	it("toggles bullets on every selected line", () => {
		expect(run("[a\nb]", "bullet")).toBe("[- a\n- b]");
		expect(run("[- a\n- b]", "bullet")).toBe("[a\nb]");
		expect(run("[- a\nb]", "bullet")).toBe("[- a\n- b]");
	});

	it("numbers selected lines from one, skipping blank ones", () => {
		expect(run("[a\n\nb]", "number")).toBe("[1. a\n\n2. b]");
		expect(run("[1. a\n2. b]", "number")).toBe("[a\nb]");
	});

	it("switches one kind of list to another, keeping indent", () => {
		expect(run("[- a\n  - b]", "task")).toBe("[- [ ] a\n  - [ ] b]");
		expect(run("- [x] |a", "bullet")).toBe("- |a");
		expect(run("3. |a", "task")).toBe("- [ ] |a");
	});

	it("adds a prefix on an empty line", () => {
		expect(run("|", "task")).toBe("- [ ] |");
		expect(run("a\n|", "bullet")).toBe("a\n- |");
	});
});

describe("enterEdit", () => {
	const enter = (marked: string) => {
		const caret = marked.indexOf("|");
		const value = marked.slice(0, caret) + marked.slice(caret + 1);
		const edit = enterEdit(value, caret);
		if (!edit) return null;
		const out = apply(value, edit);
		return `${out.slice(0, edit.selStart)}|${out.slice(edit.selEnd)}`;
	};

	it("continues a list", () => {
		expect(enter("- milk|")).toBe("- milk\n- |");
		expect(enter("* milk|")).toBe("* milk\n* |");
		expect(enter("  3. c|")).toBe("  3. c\n  4. |");
		expect(enter("9) i|")).toBe("9) i\n10) |");
		expect(enter("- [x] done|")).toBe("- [x] done\n- [ ] |");
	});

	it("splits an item at the caret", () => {
		expect(enter("- mi|lk")).toBe("- mi\n- |lk");
	});

	it("ends the list on an empty item", () => {
		expect(enter("- a\n- |")).toBe("- a\n|");
		expect(enter("- a\n- [ ] |")).toBe("- a\n|");
	});

	it("leaves Enter alone outside a list or inside a marker", () => {
		expect(enter("plain|")).toBeNull();
		expect(enter("-| a")).toBeNull();
		expect(enter("# Head|")).toBeNull();
	});
});
