# Themes

Discussion #48 asked for a themable UI, with themes as JSON or YAML that people can share. This
is the first step: a palette format, one built-in palette (Catppuccin), and a Colors choice under
Settings > Appearance > Theme, beside the light/dark Mode.

**Status (2026-12-02):** preliminary. Built-in palettes only; nothing reads a palette from a file
or a paste yet.

## The format

A palette is a JSON file in `packages/theme/palettes/`:

```json
{
  "name": "Catppuccin",
  "light": { "background": "#eff1f5", "foreground": "#4c4f69", "...": "..." },
  "dark": { "background": "#1e1e2e", "foreground": "#cdd6f4", "...": "..." }
}
```

- `light` and `dark` are each optional. A token a palette leaves out keeps Bramble's color for
  that mode, so a palette can change only the accent, or only dark mode.
- Keys are theme.css tokens, without the `--`. Only the 17 the UI draws with are accepted
  (`PALETTE_TOKENS` in `packages/core/src/app/palettes.ts`); an unknown key is an error, so a typo
  is caught rather than ignored.
- Values are `#rgb` or `#rrggbb`. Nothing else: no `url()`, `var()` or other CSS, so a palette
  someone shares can't make the app fetch anything or reach past the color it names.
- `paletteSchema` (zod) is the format's definition.

## How it applies

`ThemeProvider` calls `applyPalette`, which sets the current mode's colors as inline custom
properties on `<html>` and removes the rest, so they beat `:root` and `.dark` in theme.css. The
choice is a device setting in localStorage (`vault-palette`), like the Mode, and is never synced.

Increase contrast wins over a palette: its token overrides in `packages/core/src/styles/theme.css`
are `!important`, which beats an inline value.

## Accessibility

Every built-in palette must define every token in both modes and pass WCAG AA: 4.5:1 for text on
the surfaces it sits on, 3:1 for field edges and the focus ring (`palettes.test.ts`, which lists
the pairs). This held Catppuccin to a few choices:

| Token | Latte (light) | Mocha (dark) | Why |
|-------|---------------|--------------|-----|
| background, card | Base, Base | Base, Surface 0 | Mauve and Red on Latte's Mantle are 4.45 and 4.46:1 |
| muted, muted-foreground | Mantle, Subtext 1 | Surface 0, Subtext 0 | Latte's Subtext 0 is 4.06:1 on Mantle |
| primary, accent | Mauve | Mauve | |
| ring | Blue | Lavender | Latte's Lavender is 2.81:1 |
| input-border | Overlay 2 | Overlay 1 | |
| warning | Yellow, darkened to `#9f5200` | Yellow | Latte's Yellow is 2.31:1 |
| success | Green, darkened to `#0c7900` | Green | Latte's Green is 2.96:1 |

The darkened colors keep the original's OKLCH hue and lower its lightness until both Base and
Mantle clear 4.6:1.

## Not yet

- Importing a palette (a file or a paste), so community palettes don't need a release.
- A palette per vault (the discussion's other idea).
- Catppuccin's Frappé and Macchiato flavors.
- Surfaces outside the React UI: the extension's in-page save card and picker, the native AutoFill
  sheets and the desktop's Quick Access window. None follows the Mode either.
- About 90 hard-coded Tailwind colors in `packages/core` (vault colors, password strength, badges)
  stay as they are.
- The pre-mount paint in theme.css is Bramble's, so until the app mounts, a dark palette shows
  Bramble's dark background.

The Catppuccin colors are from [catppuccin/palette](https://github.com/catppuccin/palette) (MIT).
