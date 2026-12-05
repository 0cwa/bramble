/** @vitest-environment happy-dom */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SecurityKeyPromptAdapter, SecurityKeyStatus } from "../../adapters/security-key";
import { type Platform, PlatformProvider } from "../../context/PlatformContext";
import { SecurityKeyPrompt } from "./SecurityKeyPrompt";

// The desktop app talks to a security key itself, so Bramble, not the OS, asks for the touch and
// the PIN. The PIN is typed here and nowhere else. See docs/security-keys-desktop-firefox.md.

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});
afterEach(cleanup);

function fakeKey() {
	let listener: ((s: SecurityKeyStatus) => void) | null = null;
	const adapter = {
		onStatus: vi.fn((cb: (s: SecurityKeyStatus) => void) => {
			listener = cb;
			return () => {
				listener = null;
			};
		}),
		submitPin: vi.fn(async (_pin: string) => {}),
		createPin: vi.fn(async (_pin: string) => {}),
		cancel: vi.fn(async () => {}),
	} satisfies SecurityKeyPromptAdapter;
	const send = (s: SecurityKeyStatus) =>
		act(() => {
			listener?.(s);
		});
	return { adapter, send };
}

function mount(adapter?: SecurityKeyPromptAdapter) {
	render(
		<I18nProvider i18n={i18n}>
			<PlatformProvider
				platform={{ target: "desktop", securityKeyPrompt: adapter } as unknown as Platform}
			>
				<SecurityKeyPrompt />
			</PlatformProvider>
		</I18nProvider>,
	);
}

const typeInto = (label: string, value: string) =>
	fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("SecurityKeyPrompt", () => {
	it("shows nothing until the key has something to say", () => {
		const { adapter } = fakeKey();
		mount(adapter);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("shows nothing where the platform brings its own prompt", () => {
		mount(undefined);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("says what the key needs next", async () => {
		const { adapter, send } = fakeKey();
		mount(adapter);
		await send({ state: "insert" });
		expect(screen.getByText("Insert your security key")).toBeTruthy();
		await send({ state: "touch" });
		expect(screen.getByText("Touch your security key")).toBeTruthy();
		await send({ state: "choose" });
		expect(screen.getByText("Touch the key you want to use")).toBeTruthy();
		// Unplugged mid-ceremony: back to asking for it.
		await send({ state: "insert" });
		expect(screen.getByText("Insert your security key")).toBeTruthy();
	});

	it("asks for the PIN, and sends it once", async () => {
		const { adapter, send } = fakeKey();
		mount(adapter);
		await send({ state: "pin", attemptsLeft: 8 });
		expect(screen.getByText("8 tries left")).toBeTruthy();
		typeInto("PIN", "1234");
		fireEvent.click(screen.getByRole("button", { name: "Continue" }));
		fireEvent.click(screen.getByRole("button", { name: "Continue" }));
		expect(adapter.submitPin).toHaveBeenCalledTimes(1);
		expect(adapter.submitPin).toHaveBeenCalledWith("1234");
	});

	it("says a PIN was wrong without sending it again", async () => {
		const { adapter, send } = fakeKey();
		mount(adapter);
		await send({ state: "pin" });
		typeInto("PIN", "0000");
		fireEvent.click(screen.getByRole("button", { name: "Continue" }));
		await send({ state: "pin-wrong", attemptsLeft: 7 });

		expect(screen.getByText("Wrong PIN")).toBeTruthy();
		expect(screen.getByText("7 tries left")).toBeTruthy();
		expect((screen.getByLabelText("PIN") as HTMLInputElement).value).toBe("");
		expect(adapter.submitPin).toHaveBeenCalledTimes(1);
	});

	it("stops at a blocked PIN, with only a way out", async () => {
		const { adapter, send } = fakeKey();
		mount(adapter);
		await send({ state: "pin-blocked" });
		await send({ state: "done" });

		expect(
			screen.getByText("This key's PIN is blocked. Reset the key to use it again."),
		).toBeTruthy();
		const dialog = within(screen.getByRole("dialog"));
		expect(dialog.queryByRole("button", { name: "Cancel" })).toBeNull();
		// The backdrop is a Close button too; this is the dialog's own.
		fireEvent.click(dialog.getByRole("button", { name: "Close" }));
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("asks for a replug after too many wrong PINs in a row", async () => {
		const { adapter, send } = fakeKey();
		mount(adapter);
		await send({ state: "pin-auth-blocked" });
		expect(screen.getByText("Unplug your key, plug it back in, and try again.")).toBeTruthy();
	});

	it("creates a PIN only once it is long enough and confirmed", async () => {
		const { adapter, send } = fakeKey();
		mount(adapter);
		await send({ state: "pin-create" });
		const setPin = () => fireEvent.click(screen.getByRole("button", { name: "Set PIN" }));

		typeInto("New PIN", "123");
		typeInto("Confirm PIN", "123");
		setPin();
		expect(screen.getByText("Use at least 4 characters.")).toBeTruthy();

		typeInto("New PIN", "1234");
		typeInto("Confirm PIN", "1235");
		setPin();
		expect(screen.getByText("The PINs don't match.")).toBeTruthy();
		expect(adapter.createPin).not.toHaveBeenCalled();

		typeInto("Confirm PIN", "1234");
		setPin();
		expect(adapter.createPin).toHaveBeenCalledWith("1234");
	});

	it("points a user who cannot open the key at the fix", async () => {
		const { adapter, send } = fakeKey();
		mount(adapter);
		await send({ state: "no-access" });
		expect(screen.getByText("Bramble can't open your security key.")).toBeTruthy();
		const link = screen.getByRole("link", { name: "How to fix this" }) as HTMLAnchorElement;
		expect(link.href).toContain("/docs/unlock-methods#security-keys-on-linux");
	});

	it("cancels the ceremony", async () => {
		const { adapter, send } = fakeKey();
		mount(adapter);
		await send({ state: "touch" });
		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		expect(adapter.cancel).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("closes when the key is done", async () => {
		const { adapter, send } = fakeKey();
		mount(adapter);
		await send({ state: "touch" });
		await send({ state: "done" });
		expect(screen.queryByRole("dialog")).toBeNull();
	});
});
