/** @vitest-environment happy-dom */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AttachmentsSection } from "./AttachmentsSection";

const h = vi.hoisted(() => ({
	scrub: true,
	canAttachFiles: true,
	canAdd: true,
	update: vi.fn(async (_key: string, _value: unknown) => {}),
}));

vi.mock("../../../../hooks/usePrefs", () => ({
	usePrefs: () => ({ prefs: { scrubFileMetadata: h.scrub }, loaded: true, update: h.update }),
}));
vi.mock("../../../../hooks/useVault", () => ({
	useVaultState: () => ({ canAttachFiles: h.canAttachFiles }),
}));
vi.mock("../../../hooks/useCanAddFiles", () => ({ useCanAddFiles: () => h.canAdd }));

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});
afterEach(() => {
	cleanup();
	h.scrub = true;
	h.canAttachFiles = true;
	h.canAdd = true;
	h.update.mockClear();
});

const mount = () =>
	render(
		<I18nProvider i18n={i18n}>
			<AttachmentsSection />
		</I18nProvider>,
	);

describe("Security > Attachments", () => {
	it("shows the switch where files can be added", () => {
		mount();
		expect(screen.getByText("Attachments")).toBeTruthy();
		expect(screen.getByText("Scrub metadata")).toBeTruthy();
		expect(
			screen.getByText("Removes location, device and author details from files you attach."),
		).toBeTruthy();
		const toggle = screen.getByRole("button", { name: "Toggle scrub metadata" });
		expect(toggle.getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(toggle);
		expect(h.update).toHaveBeenCalledWith("scrubFileMetadata", false);
	});

	it("renders nothing where files can't be added", () => {
		h.canAttachFiles = false;
		const a = mount();
		expect(a.container.textContent).toBe("");
		cleanup();
		h.canAttachFiles = true;
		h.canAdd = false;
		const b = mount();
		expect(b.container.textContent).toBe("");
	});
});
