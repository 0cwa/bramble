import { useLingui } from "@lingui/react/macro";
import { VAULT_COLORS, type VaultColor, vaultColorClass } from "../../vault/vault-colors";
import { Button } from "./ui/button";
import { cn } from "./ui/utils";

/** The eight vault colours as a row of swatches. */
export function VaultColorPicker({
	value,
	onChange,
}: {
	value: VaultColor | undefined;
	onChange: (color: VaultColor) => void;
}) {
	const { t } = useLingui();
	const names: Record<VaultColor, string> = {
		berry: t`Berry`,
		leaf: t`Leaf`,
		sky: t`Sky`,
		honey: t`Honey`,
		rust: t`Rust`,
		teal: t`Teal`,
		rose: t`Rose`,
		slate: t`Slate`,
	};
	return (
		<div role="radiogroup" aria-label={t`Vault color`} className="flex flex-wrap gap-2.5">
			{VAULT_COLORS.map((c) => (
				<Button
					key={c}
					variant="link"
					size="none"
					role="radio"
					aria-checked={value === c}
					aria-label={names[c]}
					title={names[c]}
					onClick={() => onChange(c)}
					className={cn(
						"w-7 h-7 rounded-full ring-offset-2 ring-offset-background transition-shadow",
						vaultColorClass(c).swatch,
						value === c ? "ring-2 ring-foreground" : "hover:ring-2 hover:ring-border",
					)}
				/>
			))}
		</div>
	);
}
