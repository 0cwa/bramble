// Bramble's popover colours (packages/theme/theme.css; keep the values in sync with it) as the
// --tp-* tokens the UI drawn over pages paints with: light on `box`, dark under `.tp-dark`, which
// paintColors sets from Settings > Appearance and lays a vault's palette over (content/theme-colors.ts).
// The menu and the save card share them. The iframe menu (autofill-ui.ts) and the card's username box
// (corner-field.html) can't import, so they carry this block verbatim; template-parity.test.ts checks.
export const themeTokens = (box: string): string => `
			${box} {
				color-scheme: light;
				--tp-surface: #ffffff; /* --popover */
				--tp-foreground: oklch(20.5% 0 0); /* --popover-foreground */
				--tp-muted: oklch(52% 0 0); /* --muted-foreground */
				--tp-border: oklch(87% 0 0); /* --border */
				--tp-primary: oklch(20.5% 0 0); /* --primary */
				--tp-on-primary: #ffffff; /* --primary-foreground */
			}
			${box}.tp-dark {
				color-scheme: dark;
				--tp-surface: oklch(26.9% 0 0);
				--tp-foreground: oklch(97% 0 0);
				--tp-muted: oklch(70.8% 0 0);
				--tp-border: oklch(37.1% 0 0);
				--tp-primary: oklch(97% 0 0);
				--tp-on-primary: oklch(20.5% 0 0);
			}
`;
