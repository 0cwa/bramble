import { useLingui } from "@lingui/react/macro";
import { ALargeSmall, Languages, Palette } from "lucide-react";
import { useState } from "react";
import {
	activateLocale,
	chosenLanguage,
	type Locale,
	locales,
	resolveLocale,
	setChosenLanguage,
	systemLocaleTag,
} from "../../../../i18n";
import { SelectField } from "../../../components/ui/select-field";
import { useTextSize } from "../../../hooks/useTextSize";
import { type ThemeMode, useTheme } from "../../../hooks/useTheme";
import { TEXT_SIZE_STEPS } from "../../../text-size";
import { Row, Section } from "./primitives";

/** Appearance (theme, text size and language). Shown under the General tab. */
export function AppearanceSection() {
	const { themeMode, setThemeMode } = useTheme();
	const { textSize, setTextSize, systemScale } = useTextSize();
	const { t, i18n } = useLingui();
	const percent = (scale: number) =>
		new Intl.NumberFormat(i18n.locale, { style: "percent" }).format(scale);
	const systemPercent = percent(systemScale);
	const [language, setLanguage] = useState<Locale | "system">(() => chosenLanguage() ?? "system");

	// Applied at once: the catalog swaps and every rendered string follows (#163).
	const chooseLanguage = (value: Locale | "system") => {
		setLanguage(value);
		setChosenLanguage(value === "system" ? null : value);
		void activateLocale(value === "system" ? resolveLocale(systemLocaleTag()) : value);
	};

	return (
		<Section icon={<Palette className="w-4 h-4 text-primary" />} title={t`Appearance`}>
			<Row
				icon={<Palette className="w-4 h-4 text-primary" />}
				title={t`Theme`}
				subtitle={t`Use light, dark, or match your system`}
			>
				<div className="w-44">
					<SelectField
						label={t`Mode`}
						value={themeMode}
						onChange={(e) => setThemeMode(e.target.value as ThemeMode)}
					>
						<option value="light">{t`Light`}</option>
						<option value="dark">{t`Dark`}</option>
						<option value="system">{t`System`}</option>
					</SelectField>
				</div>
			</Row>
			<Row
				icon={<ALargeSmall className="w-4 h-4 text-primary" />}
				title={t`Text size`}
				subtitle={t`Make text larger or smaller than your system's`}
			>
				<div className="w-44">
					<SelectField
						label={t`Size`}
						value={String(textSize)}
						onChange={(e) =>
							setTextSize(e.target.value === "system" ? "system" : Number(e.target.value))
						}
					>
						<option value="system">{t`System (${systemPercent})`}</option>
						{TEXT_SIZE_STEPS.map((step) => (
							<option key={step} value={String(step)}>
								{percent(step)}
							</option>
						))}
					</SelectField>
				</div>
			</Row>
			<Row
				icon={<Languages className="w-4 h-4 text-primary" />}
				title={t`Language`}
				subtitle={t`Use a different language from your system`}
			>
				<div className="w-44">
					<SelectField
						label={t`Language`}
						value={language}
						onChange={(e) => chooseLanguage(e.target.value as Locale | "system")}
					>
						<option value="system">{t`System`}</option>
						{/* Each in its own language, so someone can find theirs whatever is showing. */}
						{(Object.entries(locales) as [Locale, string][]).map(([code, name]) => (
							<option key={code} value={code} lang={code}>
								{name}
							</option>
						))}
					</SelectField>
				</div>
			</Row>
		</Section>
	);
}
