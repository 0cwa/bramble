/** @vitest-environment happy-dom */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { VaultColorPicker } from "./VaultColorPicker";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});
afterEach(cleanup);

const mount = (value: Parameters<typeof VaultColorPicker>[0]["value"], onChange = vi.fn()) => {
	render(
		<I18nProvider i18n={i18n}>
			<VaultColorPicker value={value} onChange={onChange} />
		</I18nProvider>,
	);
	return onChange;
};

it("offers the eight colours by name, with the vault's own checked", () => {
	mount("honey");
	const radios = screen.getAllByRole("radio");
	expect(radios.map((r) => r.getAttribute("aria-label"))).toEqual([
		"Berry",
		"Leaf",
		"Sky",
		"Honey",
		"Rust",
		"Teal",
		"Rose",
		"Slate",
	]);
	expect(screen.getByRole("radio", { name: "Honey" }).getAttribute("aria-checked")).toBe("true");
	expect(screen.getByRole("radio", { name: "Sky" }).getAttribute("aria-checked")).toBe("false");
});

it("has none checked for a vault with no colour", () => {
	mount(undefined);
	expect(
		screen.getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true"),
	).toHaveLength(0);
});

it("hands back the colour picked", () => {
	const onChange = mount("berry");
	fireEvent.click(screen.getByRole("radio", { name: "Sky" }));
	expect(onChange).toHaveBeenCalledWith("sky");
});

it("is one stop for Tab, on the colour picked", () => {
	mount("sky");
	const tabbable = screen.getAllByRole("radio").filter((r) => r.getAttribute("tabindex") === "0");
	expect(tabbable.map((r) => r.getAttribute("aria-label"))).toEqual(["Sky"]);
});

it("moves between colours with the arrow keys, wrapping at the ends", () => {
	const onChange = mount("sky");
	fireEvent.keyDown(screen.getByRole("radio", { name: "Sky" }), { key: "ArrowRight" });
	expect(onChange).toHaveBeenLastCalledWith("honey");
	expect(document.activeElement?.getAttribute("aria-label")).toBe("Honey");
	fireEvent.keyDown(screen.getByRole("radio", { name: "Berry" }), { key: "ArrowLeft" });
	expect(onChange).toHaveBeenLastCalledWith("slate");
});
