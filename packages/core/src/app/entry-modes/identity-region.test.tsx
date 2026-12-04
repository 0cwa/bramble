/** @vitest-environment happy-dom */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type FieldValues, FormProvider, type UseFormReturn, useForm } from "react-hook-form";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { IdentityEntryData } from "../../hooks/useVault";
import { identityMode } from "./identity";

// The editor's province or state: a list to choose from where the country has one, since a
// browser's suggestion list (a datalist) shows nothing in an extension's popup.

afterEach(cleanup);

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

let form: UseFormReturn<FieldValues>;

function Host({ entry }: { entry: IdentityEntryData }) {
	form = useForm<FieldValues>({ defaultValues: identityMode.toForm(entry) });
	const Fields = identityMode.Fields;
	return (
		<FormProvider {...form}>
			<Fields />
		</FormProvider>
	);
}

const identity = (address: IdentityEntryData["address"]): IdentityEntryData => ({
	type: "identity",
	name: "Home",
	address,
});

function mount(entry: IdentityEntryData) {
	render(
		<I18nProvider i18n={i18n}>
			<Host entry={entry} />
		</I18nProvider>,
	);
}

const saved = () => (identityMode.toEntry(form.getValues()) as IdentityEntryData).address?.region;

describe("the identity editor's province or state", () => {
	it("lists a country's provinces to choose from, and keeps the choice", () => {
		mount(identity({ country: "CA" }));
		const province = screen.getByLabelText("Province") as HTMLSelectElement;
		expect(province.tagName).toBe("SELECT");
		expect([...province.options].map((o) => o.text)).toEqual(
			expect.arrayContaining(["None", "Ontario", "British Columbia", "Quebec", "Yukon"]),
		);
		expect(province.options).toHaveLength(14);
		fireEvent.change(province, { target: { value: "British Columbia" } });
		expect(saved()).toBe("British Columbia");
		expect(document.querySelector("datalist")).toBeNull();
	});

	it("shows a stored code by its name, and leaves it as stored", () => {
		mount(identity({ country: "CA", region: "ON" }));
		const province = screen.getByLabelText("Province") as HTMLSelectElement;
		expect(province.selectedOptions[0]?.text).toBe("Ontario");
		expect(saved()).toBe("ON");
	});

	it("keeps a region the list doesn't have as a choice of its own", () => {
		mount(identity({ country: "US", region: "Puerto Rico" }));
		const state = screen.getByLabelText("State") as HTMLSelectElement;
		expect(state.selectedOptions[0]?.text).toBe("Puerto Rico");
		expect(saved()).toBe("Puerto Rico");
	});

	it("stays a text box for a country without a list", () => {
		mount(identity({ country: "DE", region: "Bayern" }));
		const region = screen.getByLabelText("Region") as HTMLInputElement;
		expect(region.tagName).toBe("INPUT");
		expect(region.value).toBe("Bayern");
	});
});
