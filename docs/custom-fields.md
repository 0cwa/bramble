# Custom fields

Extra named fields on any entry. This covers their types, their order, recovery codes, links and the
Login ID (#352, #265). Status: built (2026-12-15), behind the `customFieldTypes` flag, **off**
(`packages/core/src/flags.json`).

## The flag

Off, the editor's Type menu offers **Visible** and **Hidden** as before, and fields have no handle to
move them. What stays the same either way: a field that already has a type (made where the flag is
on) shows as that type in the details and in the editor, fills, syncs and combines as one, and
survives an edit; the desktop opens the same link schemes; the combine rules stay at version 3.

A development build has it on (CONTRIBUTING.md). To try it in another build, switch
`customFieldTypes` on in the flags panel (Ctrl+Shift+Alt+F, Cmd+Shift+Option+F on a Mac). The e2e spec turns it on with `enableCustomFieldTypes`.

Turning it on for a release, in the same commit or right after it:

- `"customFieldTypes": true`, then drop the flag: its read in `custom-fields.tsx`, the Visible and
  Hidden labels, the tests' `setOverride` calls and `enableCustomFieldTypes`.
- Put back the help text that came out with the flag: b133e868f (the new `custom-fields.mdx` and
  gated lines in `what-you-can-store.mdx`, `identities.mdx`, `autofill-in-the-browser.mdx` and
  `save-passwords-iphone.mdx`). Gate it on the commit that turns the flag on, not on 5c26fbaa.
- Add it to that release's notes.

## Types

| Type | Stored | Shows | Fills by name |
|------|--------|-------|---------------|
| Text | no `type`, no `hidden` | as typed | yes |
| Password | `hidden: true` | masked, Show, large type | yes |
| Link | `type: "link"` | a link that opens in the app the device uses for its scheme | yes |
| Recovery codes | `type: "codes"`, `hidden: true`, `used` | one row per code, masked, Copy next | no |
| Login ID | `type: "login-id"`, logins only | as typed, tagged "Login ID" | no: it fills the username box |

`value` is always a string, so everything that reads custom fields without knowing the types (older
builds, KeePass and CSV exports, search) still sees the content.

## Order

The array's order is the field order everywhere: details, the vault list's copy menu, exports. The
editor reorders by dragging a handle, or from the keyboard: Space picks a field up, the arrow keys
move it, Space drops it and Escape puts it back.

## Recovery codes

`value` holds the codes one per line. `used` holds the codes marked used, by their text, so it stays
right whatever order the lines are in.

A paste is read one code per line. A line splits further only at commas, semicolons, tabs or runs
of two or more spaces, so a code with one space in it (`8471 2290`) stays whole. Leading numbering
(`1.`, `2)`, `#3`) and bullets come off. A service's codes all look alike (same length, letters and
digits in the same places), so a piece whose look no other piece shares (`Your backup codes`, `Keep
these somewhere safe.`) is left out and named under the box before saving, so a bad paste shows. With
no shared look at all (one code, or a few of different lengths), a piece is a code when it has a digit
or no space; when nothing reads as a code, every line is kept. A code that repeats is kept once. The
box stays editable, and what it shows is what saves.

Marking a code used saves the entry straight away, from the details. Copying never marks a code used:
copying doesn't mean the site took it. Replacing the codes clears `used`.

## Links

The address is kept as typed. What opens:

- `name@host` opens as `mailto:`.
- A number starting with `+` opens as `tel:`.
- A bare host (`www.example.net`) opens as `https://`.
- Anything with its own scheme is kept.

Only these schemes open: http, https, mailto, tel, sms, ssh, sftp, ftp, gopher, geo, matrix, xmpp,
irc, ircs. Anything else (`file:`, `javascript:`, `data:`, `smb:`, Windows `ms-` handlers, a
browser's internal pages) is saved and copied like text and never opened: `smb:` hands a Windows
login hash to whoever runs the server, and several `ms-` handlers have run code. `core/util/url.ts`
owns the list; the desktop's `open_link` holds the same list, since the vault window must not be able
to open anything else.

A Link field never changes which sites a login matches. That stays with the login's own websites.

## Login ID

At most one per login. Autofill puts its value where the username goes: the browser menu (its second
line shows it), iOS and Android autofill and the desktop's Quick Access. The Username stays, shows and
copies as before; only filling changes. A login whose Login ID matches what a page submitted counts as
the same login when Bramble offers to save or update one.

Choosing Login ID on a second field turns the first back to Text.

## Sync

`customFields` is one part (sync-conflicts.md): two devices that both change it conflict. One case
combines: when the two versions differ only in which recovery codes are marked used, the result marks
every code either side marked. A code unmarked on one device while another marks a different code
comes back marked; a used mark is never lost, and marking one used that wasn't hides it under "used"
without losing it. This is combine rules version 3.

## Exports

A `.bramble` file keeps every property. KeePass and the Credential Exchange format carry name, value
and whether it is hidden: recovery codes go as one hidden field, one code per line, without their
used marks.

## Older builds

An older build shows a Link or Login ID as text and recovery codes as a Password field holding every
code. Editing the entry there drops `type` and `used`: the codes stay, as a Password field, and the
marks go. The editor here carries every field property it doesn't know through an edit, so a later
build's additions survive this one.
