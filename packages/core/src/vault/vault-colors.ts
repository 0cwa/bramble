// A vault's colour: a key, not a hex value, so the theme can tune the shades. Synced like the
// name and cached on the registry record. See docs/multiple-vaults.md "Vault colours".

export const VAULT_COLORS = [
	"berry",
	"leaf",
	"sky",
	"honey",
	"rust",
	"teal",
	"rose",
	"slate",
] as const;

export type VaultColor = (typeof VAULT_COLORS)[number];

const isVaultColor = (raw: unknown): raw is VaultColor =>
	typeof raw === "string" && (VAULT_COLORS as readonly string[]).includes(raw);

/** A stored or synced colour, or undefined for anything that isn't one. */
export function parseVaultColor(raw: unknown): VaultColor | undefined {
	return isVaultColor(raw) ? raw : undefined;
}

/** The first colour none of `used` has, starting over once all are taken. */
export function nextFreeColor(used: readonly (string | undefined)[]): VaultColor {
	const taken = new Set(used.filter(isVaultColor));
	return VAULT_COLORS.find((c) => !taken.has(c)) ?? VAULT_COLORS[0];
}

interface VaultColorClass {
	/** The ring and initials. */
	text: string;
	/** The avatar's background. */
	soft: string;
	/** A solid swatch. */
	swatch: string;
}

// Written out in full: Tailwind only generates classes it finds as whole strings.
const CLASSES: Record<VaultColor, VaultColorClass> = {
	berry: {
		text: "text-purple-700 dark:text-purple-300",
		soft: "bg-purple-500/15",
		swatch: "bg-purple-600",
	},
	leaf: {
		text: "text-green-700 dark:text-green-400",
		soft: "bg-green-500/15",
		swatch: "bg-green-600",
	},
	sky: { text: "text-sky-700 dark:text-sky-300", soft: "bg-sky-500/15", swatch: "bg-sky-600" },
	honey: {
		text: "text-amber-700 dark:text-amber-300",
		soft: "bg-amber-500/15",
		swatch: "bg-amber-500",
	},
	rust: {
		text: "text-orange-700 dark:text-orange-400",
		soft: "bg-orange-500/15",
		swatch: "bg-orange-700",
	},
	teal: { text: "text-teal-700 dark:text-teal-300", soft: "bg-teal-500/15", swatch: "bg-teal-600" },
	rose: { text: "text-rose-700 dark:text-rose-300", soft: "bg-rose-500/15", swatch: "bg-rose-600" },
	slate: {
		text: "text-slate-600 dark:text-slate-300",
		soft: "bg-slate-500/15",
		swatch: "bg-slate-500",
	},
};

const PLAIN: VaultColorClass = {
	text: "text-foreground",
	soft: "bg-primary/10",
	swatch: "bg-muted",
};

/** Classes for a vault's colour; the app's plain look when it has none. */
export function vaultColorClass(color: string | undefined): VaultColorClass {
	const c = parseVaultColor(color);
	return c ? CLASSES[c] : PLAIN;
}
