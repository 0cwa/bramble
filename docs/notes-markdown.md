# Markdown in notes

Every notes field (a secure note's content, and the notes on a login, card and SSH key) can be
written in markdown: a small toolbar in the editor, and the detail view shows the formatting. The
stored text doesn't change: a note is still the plain string the user typed, so sync, export,
search and older app versions see exactly what they saw before.

Code: `packages/core/src/util/markdown.ts` (parser), `app/components/ui/markdown.tsx` (renderer),
`app/components/ui/notes-field.tsx` (editor). `DetailNotes` and each mode's `Fields` use them.

## Goals and limits

- One shared editor and renderer for all four notes fields, in `@core`, so the extension, desktop
  and mobile get it together.
- No new dependency. The parser is ours: notes hold secrets, and a general markdown library
  carries features (raw HTML, images, reference links) this view must never have. The toolbar
  icons come from `lucide-react`, which core already ships.
- Small: the parser, renderer and editor together stay a few hundred lines.
- Not a markdown implementation: no tables, footnotes, reference links, setext headings,
  indented code blocks, nested blocks inside quotes, or raw HTML. Those show as typed.

## Approaches

1. **Textarea plus a toolbar and a preview toggle (chosen).** The toolbar inserts markdown
   around the selection with the browser's own text insertion, so undo, spellcheck, IME,
   autocorrect and screen readers all keep working on every platform. The detail view renders.
2. Textarea with a highlighted mirror behind it, colouring the syntax as you type. Nicer to look
   at, but the overlay drifts from the text with IME, mobile zoom and font fallback, and it
   doubles the editor's size.
3. A rich-text (`contenteditable`) editor. Large, buggy across WebKit, Gecko and Android WebView,
   and it would need to turn HTML back into markdown: the opposite of small and safe.

## What renders

| Written | Shows |
|---------|-------|
| `# ` to `###### ` | Heading (three sizes; 4 to 6 share the smallest) |
| `**bold**`, `__bold__` | Bold |
| `*italic*`, `_italic_` | Italic |
| `~~gone~~` | Strikethrough |
| `` `code` `` | Inline code |
| ```` ``` ```` fences (the opening line bare or naming a language) | Code block, text kept exactly |
| `- `, `* `, `+ ` | Bulleted item |
| `1. `, `1) ` | Numbered item, with the number as written |
| `- [ ] `, `- [x] ` | Checklist item (read-only in the detail view) |
| `> ` | Quote |
| `---`, `***`, `___` alone on a line | Divider |
| `[text](https://…)`, bare `https://…` | Link (http and https only) |

Indented list items (two spaces a level) show indented. A single newline is a line break, not a
space, and blank lines keep their height: notes were plain text, and must look the same after
this change. The vault list's second line for a secure note is its first line of text without
the markers.

## Safety

- The parser produces a tree and the renderer turns it into React elements. No HTML string is
  built and nothing is set with `dangerouslySetInnerHTML`, so `<script>`, `<img onerror>` and the
  like show as typed text.
- A link is clickable only when it starts with `http://` or `https://` and `launchableUrl`
  (`util/url.ts`) accepts it. Anything else, `javascript:`, `data:` and `mailto:` included, shows
  as the text written. (`mailto:` is left out because the desktop shell only opens web links.)
  Links open with `rel="noreferrer noopener"` in a new tab, which is the system browser on
  desktop and mobile, as for a login's website.
- Images never load. `![alt](url)` shows a `!` and a link, so a note can't fetch a tracking pixel.
- The parser does linear work per line: each delimiter finds its closer from a table built in
  one pass, a link's address is read once per `]`, a failed bare address isn't re-read for each
  `http` inside it, and nesting stops at four levels, so a pasted key or a line of asterisks can't
  hang the view.

## Keeping secrets intact

Notes hold recovery codes, keys and passwords, so the rendered view must not change what a
reader copies by eye:

- A backslash is always shown. Markdown's `\*` escape would hide it, and a secret may contain one.
  To show markers literally, put the text in backticks.
- `*` and `_` only format at a word's edge, judged outside the whole run of markers, so
  `snake_case`, `my__key__x`, `2*3*4` and base64 stay as typed.
- A quote needs a space after `>`, and a fence's opening line holds nothing but an optional
  language, so a password starting with `>` or text after three backticks isn't hidden.
- Code spans and fences keep every character.
- Formatting can't run across lines, so a stray `*` can't swallow the rest of the note.
- The copy button copies the saved text, markers and all.

## Editor

The toolbar sits inside the field's outline, under the text: heading, bold, italic, bulleted
list, numbered list, checklist, code, link, and a preview toggle at the end. It is the same on
every notes field. Buttons keep focus in the text so the keyboard stays up on mobile.

- Bold, italic and code wrap the selection, or unwrap it when it is already wrapped. With no
  selection they insert the pair and put the caret between them; pressed again right before the
  closing marker, they step past it. Italic writes `_`, so it can't be read as half of a bold
  `**`. Bold or italic on part of a word, or with the caret inside one, takes the whole word,
  since markers inside a word don't format. Over several lines, each line gets its own pair.
- Code on one line uses a backtick run longer than any inside the selection; on several lines it
  makes a fence.
- Heading and the three list buttons toggle a prefix on every selected line.
- Link makes `[selection](url)` and selects `url` to type over. With nothing selected, or a
  selection holding `]` or a line break, it adds `[](url)` after it with the caret in the brackets.
- A selection ending at the start of a line (Shift+Down, triple-click) leaves that line out.
- Enter on a list item starts the next one (numbered items count up, checklist items start
  unticked); Enter on an empty item ends the list.
- Ctrl/Cmd+B and Ctrl/Cmd+I bold and italicise. Enter while an IME is composing is left alone
  (WebKit reports it as keyCode 229 after composition ends).
- The toolbar is one tab stop; arrow keys, Home and End move between its buttons.
- Preview swaps the text for the rendered note in the same box.
- Edits go through `document.execCommand("insertText")`, so each one is a single native undo
  step. Where that is missing the value is set directly and undo loses the step.

## Later

- Ticking a checklist item from the detail view. It needs a save path from the detail view,
  which today only reads.
