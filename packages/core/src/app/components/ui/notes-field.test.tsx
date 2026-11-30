/** @vitest-environment happy-dom */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type UseFormReturn, useForm } from "react-hook-form";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { NotesField } from "./notes-field";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});
afterEach(cleanup);

type Values = { notes: string };

function renderNotes(notes = "") {
	const form: { current?: UseFormReturn<Values> } = {};
	function Notes() {
		const methods = useForm<Values>({ defaultValues: { notes } });
		form.current = methods;
		return <NotesField label="Notes" rows={3} autoGrow {...methods.register("notes")} />;
	}
	render(
		<I18nProvider i18n={i18n}>
			<Notes />
		</I18nProvider>,
	);
	return { textarea: screen.getByLabelText("Notes") as HTMLTextAreaElement, form: form.current! };
}

describe("NotesField", () => {
	it("names every tool", () => {
		renderNotes();
		const names = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"));
		expect(names).toEqual([
			"Heading",
			"Bold",
			"Italic",
			"Bulleted list",
			"Numbered list",
			"Checklist",
			"Code",
			"Link",
			"Preview",
		]);
	});

	it("formats the selection into the form value", () => {
		const { textarea, form } = renderNotes("pin 1234");
		textarea.setSelectionRange(4, 8);
		fireEvent.click(screen.getByRole("button", { name: "Bold" }));
		expect(form.getValues("notes")).toBe("pin **1234**");
		expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([6, 10]);
	});

	it("continues a list on Enter", () => {
		const { textarea, form } = renderNotes("- milk");
		textarea.setSelectionRange(6, 6);
		fireEvent.keyDown(textarea, { key: "Enter" });
		expect(form.getValues("notes")).toBe("- milk\n- ");
	});

	it("leaves Shift+Enter and IME Enter alone", () => {
		const { textarea, form } = renderNotes("- milk");
		textarea.setSelectionRange(6, 6);
		fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
		fireEvent.keyDown(textarea, { key: "Enter", isComposing: true });
		// WebKit ends composition before the Enter that confirms it, and reports keyCode 229.
		fireEvent.keyDown(textarea, { key: "Enter", keyCode: 229 });
		expect(form.getValues("notes")).toBe("- milk");
	});

	it("bolds with the shortcut", () => {
		const { textarea, form } = renderNotes("pin");
		textarea.setSelectionRange(0, 3);
		fireEvent.keyDown(textarea, { key: "b", ctrlKey: true });
		expect(form.getValues("notes")).toBe("**pin**");
	});

	it("previews the note in place of the text", () => {
		const { textarea } = renderNotes("# Wifi");
		const preview = screen.getByRole("button", { name: "Preview" });
		fireEvent.click(preview);
		expect(preview.getAttribute("aria-pressed")).toBe("true");
		expect(screen.getByRole("heading", { name: "Wifi" })).toBeTruthy();
		expect(textarea.classList.contains("hidden")).toBe(true);
		expect(screen.getByRole("button", { name: "Bold" }).hasAttribute("disabled")).toBe(true);
		fireEvent.click(preview);
		expect(screen.queryByRole("heading")).toBeNull();
		expect(textarea.classList.contains("hidden")).toBe(false);
	});

	it("is one tab stop, with arrow keys between tools", () => {
		renderNotes();
		const buttons = screen.getAllByRole("button");
		expect(buttons.filter((b) => b.tabIndex === 0)).toEqual([buttons[0]]);
		buttons[0]?.focus();
		fireEvent.keyDown(buttons[0] as HTMLElement, { key: "ArrowRight" });
		expect(document.activeElement).toBe(buttons[1]);
		fireEvent.keyDown(buttons[1] as HTMLElement, { key: "End" });
		expect(document.activeElement).toBe(buttons[8]);
		fireEvent.keyDown(buttons[8] as HTMLElement, { key: "ArrowRight" });
		expect(document.activeElement).toBe(buttons[0]);
		expect(buttons[0]?.tabIndex).toBe(0);
	});

	it("keeps focus in the text", () => {
		renderNotes();
		const bold = screen.getByRole("button", { name: "Bold" });
		expect(fireEvent.mouseDown(bold)).toBe(false);
	});
});
