/** @vitest-environment happy-dom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Markdown } from "./markdown";

afterEach(cleanup);

describe("Markdown", () => {
	it("never makes unsafe links or html", () => {
		const { container } = render(
			<Markdown
				source={[
					"<script>alert(1)</script>",
					'<img src=x onerror="alert(1)">',
					"<iframe src=https://evil.example></iframe>",
					"![pixel](https://t.example/p.png)",
					"[a](javascript:alert(1)) [b](data:text/html,hi) [c](mailto:me@example.com)",
					"[ok](https://ok.example)",
				].join("\n")}
			/>,
		);
		expect(container.querySelector("script, img, iframe")).toBeNull();
		const links = [...container.querySelectorAll("a")];
		expect(links.map((a) => a.getAttribute("href"))).toEqual([
			"https://t.example/p.png",
			"https://ok.example/",
		]);
		for (const a of links) {
			expect(a.getAttribute("rel")).toBe("noreferrer noopener");
			expect(a.getAttribute("target")).toBe("_blank");
		}
		expect(container.textContent).toContain("<script>alert(1)</script>");
	});

	it("draws headings, emphasis, code and quotes", () => {
		const { container } = render(
			<Markdown source={"# Wifi\n**bold** *it* ~~old~~ `pw`\n```\nraw *x*\n```\n> quoted\n---"} />,
		);
		expect(screen.getByRole("heading", { name: "Wifi" })).toBeTruthy();
		expect(container.querySelector("strong")?.textContent).toBe("bold");
		expect(container.querySelector("em")?.textContent).toBe("it");
		expect(container.querySelector("del")?.textContent).toBe("old");
		expect(container.querySelector("p code")?.textContent).toBe("pw");
		expect(container.querySelector("pre")?.textContent).toBe("raw *x*");
		expect(container.querySelector("blockquote")?.textContent).toBe("quoted");
		expect(container.querySelector("hr")).toBeTruthy();
	});

	it("names each checkbox by its item", () => {
		render(<Markdown source={"- [x] Reboot the router"} />);
		expect(screen.getByRole("checkbox", { name: "Reboot the router" })).toBeTruthy();
	});

	it("keeps runs of spaces in list items and headings", () => {
		const { container } = render(<Markdown source={"# A  B\n- Code:  1234  5678"} />);
		for (const el of [
			container.querySelector("h3"),
			container.querySelector("li > span:last-child"),
		]) {
			expect(el?.className).toContain("whitespace-pre-wrap");
		}
	});

	it("keeps a plain note's blank lines", () => {
		const { container } = render(<Markdown source={"a\n\n\nb"} />);
		const gap = container.querySelector("p + div") as HTMLElement;
		expect(gap.style.height).toBe("2.5rem");
	});

	it("shows checklist state and numbers as written", () => {
		render(<Markdown source={"- [x] done\n- [ ] todo\n7. seventh"} />);
		const boxes = screen.getAllByRole("checkbox");
		expect(boxes.map((b) => b.getAttribute("aria-checked"))).toEqual(["true", "false"]);
		expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
			"done",
			"todo",
			"7.seventh",
		]);
	});

	it("keeps line breaks and spacing in plain text", () => {
		const { container } = render(<Markdown source={"Door code 4512\n  Ask for Sam "} />);
		expect(container.querySelector("p")?.textContent).toBe("Door code 4512\n  Ask for Sam ");
	});

	it("opts its text into selection", () => {
		const { container } = render(<Markdown source="x" />);
		expect(container.firstElementChild?.hasAttribute("data-selectable")).toBe(true);
	});
});
