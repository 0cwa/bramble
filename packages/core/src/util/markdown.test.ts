import { describe, expect, it } from "vitest";
import { type Block, type Inline, markdownPreview, parseMarkdown } from "./markdown";

const text = (inlines: Inline[]): string =>
	inlines.map((n) => ("v" in n ? n.v : text(n.c))).join("");

const blockText = (b: Block): string => {
	switch (b.t) {
		case "p":
		case "quote":
			return b.lines.map(text).join("\n");
		case "h":
			return text(b.c);
		case "code":
			return b.v;
		case "hr":
		case "gap":
			return "";
		case "list":
			return b.items.map((i) => text(i.c)).join("\n");
	}
};

const inline = (src: string): Inline[] => {
	const [b] = parseMarkdown(src);
	if (b?.t !== "p" || b.lines.length !== 1) throw new Error(`not one line: ${src}`);
	return b.lines[0] as Inline[];
};

describe("blocks", () => {
	it("reads headings one to six", () => {
		expect(parseMarkdown("# One\n###### Six")).toEqual([
			{ t: "h", level: 1, c: [{ t: "text", v: "One" }] },
			{ t: "h", level: 6, c: [{ t: "text", v: "Six" }] },
		]);
	});

	it("needs a space after the hashes", () => {
		expect(parseMarkdown("#tag")).toEqual([{ t: "p", lines: [[{ t: "text", v: "#tag" }]] }]);
		expect(parseMarkdown("####### seven")[0]?.t).toBe("p");
	});

	it("keeps a fence's text exactly", () => {
		expect(parseMarkdown("```sh\n  ssh *root*@host \\\n\n```\nafter")).toEqual([
			{ t: "code", v: "  ssh *root*@host \\\n" },
			{ t: "p", lines: [[{ t: "text", v: "after" }]] },
		]);
	});

	it("runs an unclosed fence to the end", () => {
		expect(parseMarkdown("```\na\nb")).toEqual([{ t: "code", v: "a\nb" }]);
	});

	it("reads bullets, numbers as written, tasks and indent", () => {
		const [list] = parseMarkdown("- a\n* b\n+ c\n3. d\n2) e\n- [ ] f\n  - [x] g\n    - [X] h");
		expect(list).toEqual({
			t: "list",
			items: [
				{ indent: 0, marker: "-", c: [{ t: "text", v: "a" }] },
				{ indent: 0, marker: "-", c: [{ t: "text", v: "b" }] },
				{ indent: 0, marker: "-", c: [{ t: "text", v: "c" }] },
				{ indent: 0, marker: "3.", c: [{ t: "text", v: "d" }] },
				{ indent: 0, marker: "2)", c: [{ t: "text", v: "e" }] },
				{ indent: 0, marker: "-", checked: false, c: [{ t: "text", v: "f" }] },
				{ indent: 1, marker: "-", checked: true, c: [{ t: "text", v: "g" }] },
				{ indent: 2, marker: "-", checked: true, c: [{ t: "text", v: "h" }] },
			],
		});
	});

	it("starts a list straight after a line of text", () => {
		expect(parseMarkdown("Shopping:\n- milk").map((b) => b.t)).toEqual(["p", "list"]);
	});

	it("reads quotes and dividers", () => {
		expect(parseMarkdown("> one\n>\n---\n***\n___")).toEqual([
			{ t: "quote", lines: [[{ t: "text", v: "one" }], []] },
			{ t: "hr" },
			{ t: "hr" },
			{ t: "hr" },
		]);
	});

	it("splits paragraphs at blank lines, keeping how many", () => {
		expect(parseMarkdown("\n\na\nb\n\n\nc\n\n")).toEqual([
			{ t: "p", lines: [[{ t: "text", v: "a" }], [{ t: "text", v: "b" }]] },
			{ t: "gap", n: 2 },
			{ t: "p", lines: [[{ t: "text", v: "c" }]] },
		]);
	});

	it("needs a space after a quote's marker", () => {
		expect(parseMarkdown(">bNhLVv{|5J2")).toEqual([
			{ t: "p", lines: [[{ t: "text", v: ">bNhLVv{|5J2" }]] },
		]);
	});

	it("opens a fence only on a bare or language-tagged line", () => {
		expect(parseMarkdown("```abc```")).toEqual([{ t: "p", lines: [[{ t: "code", v: "abc" }]] }]);
		expect(parseMarkdown("``` my secret\nx\n```")[0]).toEqual({
			t: "p",
			lines: [[{ t: "text", v: "``` my secret" }], [{ t: "text", v: "x" }]],
		});
		expect(parseMarkdown("```c++\nx\n```")).toEqual([{ t: "code", v: "x" }]);
	});

	it("keeps plain notes as typed", () => {
		for (const note of [
			"Door code 4512\n  Ask for Sam ",
			"user: snake_case_name",
			"2*3*4 and a*b",
			"C:\\path\\*\\file_",
			"pin 12_34_56",
			"key: AbC+/x_y-z==",
			"<script>alert(1)</script>",
			"a ** b ** c",
			"my__secret__key",
			"x**y**",
			"hel**lo**",
			"KH4yQ_EDC__uc0kP1I_x",
			">not a quote",
			"* not closed",
			"~~ no",
		]) {
			expect(parseMarkdown(note).map(blockText).join("\n")).toBe(
				note.startsWith("* ") ? "not closed" : note,
			);
		}
	});
});

describe("inline", () => {
	it("reads bold, italic and strikethrough", () => {
		expect(inline("**b** __b__ *i* _i_ ~~d~~")).toEqual([
			{ t: "strong", c: [{ t: "text", v: "b" }] },
			{ t: "text", v: " " },
			{ t: "strong", c: [{ t: "text", v: "b" }] },
			{ t: "text", v: " " },
			{ t: "em", c: [{ t: "text", v: "i" }] },
			{ t: "text", v: " " },
			{ t: "em", c: [{ t: "text", v: "i" }] },
			{ t: "text", v: " " },
			{ t: "del", c: [{ t: "text", v: "d" }] },
		]);
	});

	it("nests", () => {
		expect(inline("**a *b* c**")).toEqual([
			{
				t: "strong",
				c: [
					{ t: "text", v: "a " },
					{ t: "em", c: [{ t: "text", v: "b" }] },
					{ t: "text", v: " c" },
				],
			},
		]);
		expect(inline("***x***")).toEqual([
			{ t: "strong", c: [{ t: "em", c: [{ t: "text", v: "x" }] }] },
		]);
	});

	it("keeps code spans literal", () => {
		expect(inline("run `rm *a* \\n` now")).toEqual([
			{ t: "text", v: "run " },
			{ t: "code", v: "rm *a* \\n" },
			{ t: "text", v: " now" },
		]);
		expect(inline("``a ` b``")).toEqual([{ t: "code", v: "a ` b" }]);
		expect(text(inline("`open"))).toBe("`open");
	});

	it("never formats across lines", () => {
		const [p] = parseMarkdown("*a\nb*");
		expect(p).toEqual({ t: "p", lines: [[{ t: "text", v: "*a" }], [{ t: "text", v: "b*" }]] });
	});

	it("keeps a backslash", () => {
		expect(text(inline("\\*not\\* \\\\"))).toBe("\\*not\\* \\\\");
	});

	it("trims one space inside code that starts or ends with a backtick", () => {
		expect(inline("`` `a` ``")).toEqual([{ t: "code", v: "`a`" }]);
	});

	it("reads links", () => {
		expect(inline("see [the **bank**](https://bank.example/a_(b)) now")).toEqual([
			{ t: "text", v: "see " },
			{
				t: "link",
				href: "https://bank.example/a_(b)",
				c: [
					{ t: "text", v: "the " },
					{ t: "strong", c: [{ t: "text", v: "bank" }] },
				],
			},
			{ t: "text", v: " now" },
		]);
		expect(inline("[mail](mailto:me@example.com)")).toEqual([
			{ t: "text", v: "[mail](mailto:me@example.com)" },
		]);
	});

	it("links a bare web address without its trailing punctuation", () => {
		expect(inline("Go to https://a.example/x_y_z. Then (https://b.example)")).toEqual([
			{ t: "text", v: "Go to " },
			{
				t: "link",
				href: "https://a.example/x_y_z",
				c: [{ t: "text", v: "https://a.example/x_y_z" }],
			},
			{ t: "text", v: ". Then (" },
			{ t: "link", href: "https://b.example/", c: [{ t: "text", v: "https://b.example" }] },
			{ t: "text", v: ")" },
		]);
	});

	it("never links an unsafe address", () => {
		for (const src of [
			"[x](javascript:alert(1))",
			"[x](JaVaScRiPt:alert(1))",
			"[x](data:text/html,hi)",
			"[x](vbscript:msgbox)",
			"[x](file:///etc/passwd)",
			"javascript:alert(1)",
		]) {
			const nodes = inline(src);
			expect(
				nodes.some((n) => n.t === "link"),
				src,
			).toBe(false);
			expect(text(nodes)).toBe(src);
		}
	});

	it("shows an image as a link, never an image", () => {
		expect(inline("![pixel](https://t.example/p.png)")).toEqual([
			{ t: "text", v: "!" },
			{ t: "link", href: "https://t.example/p.png", c: [{ t: "text", v: "pixel" }] },
		]);
	});

	it("keeps every character past the nesting cap", () => {
		const src = "*a _b **c __d ~~e *f* e~~ d__ c** b_ a*";
		expect(text(inline(src)).replace(/[*_~]/g, "")).toBe(src.replace(/[*_~]/g, ""));
	});

	it("stays fast on hostile lines", () => {
		for (const src of [
			"*".repeat(200_000),
			"_a ".repeat(70_000),
			"[".repeat(200_000),
			"[a](".repeat(50_000),
			"`".repeat(200_000),
			"` ``".repeat(50_000),
			"**a ".repeat(50_000),
			"https://a.example/".repeat(10_000),
			`${"[".repeat(100_000)}](https://${"a".repeat(100_000)}^)`,
			"http://^".repeat(25_000),
			"(http://^".repeat(25_000),
		]) {
			const start = performance.now();
			parseMarkdown(src);
			// Linear runs take well under this even on a busy machine; the quadratic ones took seconds.
			expect(performance.now() - start, src.slice(0, 8)).toBeLessThan(1000);
		}
	});
});

describe("markdownPreview", () => {
	it("is the first line of text without markers", () => {
		expect(markdownPreview("# Wifi\n- [ ] x")).toBe("Wifi");
		expect(markdownPreview("\n\n**Bank** pin")).toBe("Bank pin");
		expect(markdownPreview("- [x] call [Sam](https://s.example)")).toBe("call Sam");
		expect(markdownPreview("---\n```\ncode line\n```")).toBe("code line");
		expect(markdownPreview("  plain  ")).toBe("plain");
		expect(markdownPreview("")).toBe("");
	});
});
