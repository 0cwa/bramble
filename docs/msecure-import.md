# mSecure import: the CSV format

What `import/msecure.ts` has to cope with, and the evidence for each rule. mSecure publishes no
specification.

Fixture: `clients/extension/src/fixtures/imports/msecure.csv`.

## Where it comes from

Only the desktop apps export: on a Mac, **File → Export → CSV**; on Windows, **Settings →
Backups**, which exports the current view or selection rather than asking. The iOS and Android apps
can't export at all (mSecure support, "Export to a CSV file", and its forum). The provider card
says "from the Mac or Windows app" for that reason.

One converter's instructions say to leave the export's "Only export field data" option off. What
it writes instead hasn't been seen.

mSecure 5 and earlier wrote a different CSV (`Group,Type,Description,Notes,…`, line breaks as the
0x0B character). It isn't read: its first cell has no record id, so it fails the check below with
"doesn't look like an export from mSecure".

## Layout

```
mSecure6 CSV export file,,,,,,,,
Title|1261564368,Login,"Work,Personal",notes,Website|2|https://…,Username|7|jdoe,Password|8|abc|123,,
```

- **Banner.** The Mac app's first line is `mSecure6 CSV export file`, padded with commas. The
  Windows app is reported to leave it out, so it is optional. There's no header row.
- **Padding.** Every row is padded with empty cells to the widest row's width. Empty cells are
  ignored.
- **Columns.** Title and mSecure's numeric record id joined by a pipe; the record type (the
  template); tags; notes; then one cell per field. A secure note's row can end at the notes.
- **Title.** The id is split off at the last `|digits`, so a title holding a pipe survives. Ids
  are not always long (three digits seen).
- **Tags.** Comma-separated inside one cell, quoted when there are several. Each becomes a Bramble
  tag, normalized as every importer's are.
- **Quoting.** RFC 4180: a cell holding a comma or a quote is quoted, quotes doubled. That
  applies to a whole `Label|type|value` cell.
- **Fields.** `Label|type|value`, split on the first two pipes only: values like `AB1|6|cd2` are
  real passwords. A template writes a cell for each of its fields, empty or not, so empty fields
  are dropped from the entry but still count when deciding its kind. A cell that isn't
  `Label|type|value` is kept verbatim as a `Field`; so is an unlabelled one.

## Field types

Record types and labels are written in the app's language (`Anmelden`, `Kennwort`,
`Kreditkarte` in a German export). The type numbers aren't, so fields are read by type.

| Type | Meaning | Hidden |
| --- | --- | --- |
| 0, 1 | Text (1: without autocorrect) | |
| 2 | URL | |
| 3 | Alphanumeric | |
| 4 | Phone | |
| 5 | Email | |
| 6 | Number | |
| 7 | Username | |
| 8 | Password | yes |
| 9 | Sensitive number (PIN, security code) | yes |
| 10 | Date (`MM/DD/YYYY`, even in a German export) | |
| 11 | Month/year (card expiry) | |
| 12 | Card number | yes |
| 13 | One-time password | yes |

Any other number is kept as a text field.

## Which entry a record becomes

| Record has | Becomes |
| --- | --- |
| A card number field | Card |
| A username or one-time password field, or the template is Login (`Login`, `Anmelden`) | Login |
| The Identity template's field types in its order (0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 3, 4, 4, 4, 5), with identities on | Identity |
| Anything else (bank account, ID, Wi-Fi, licence, custom templates) | Note with every field |

- **Identity.** The template's name and labels are in the app's language, its field types aren't,
  so it is read by position: first and last name, birth date (MM/DD/YYYY), company, the two address
  lines, city, state, country, zip, the first of the three phones, the first email. Nickname,
  title (a job title), the other phones, the second email, Skype and website stay fields under their
  own labels. A template laid out any other way stays a note.
- **Login.** Every URL field is a URL. The first username, password and one-time password fill
  the login; the rest are fields. A one-time password value is passed through, base32 or
  `otpauth://`.
- **Not a login on a website and a password alone.** A software licence has a website field and
  its key typed as a password; as a login it would offer the key on the vendor's site. The cost:
  a Router Settings or Wi-Fi item arrives as a note with its password hidden.
- **Card.** Number from type 12, expiry from the first type 11 that reads, brand from the number.
  The security code and cardholder are found by label (`Security Code`, `CVV`, `SicherheitsCode`;
  `Name on Card`, `Name`, `Karteninhaber`), because the type can't separate them: a security code
  and a PIN are both type 9, and the cardholder has been seen as both 0 and 9. The rest are fields.
- **Expiry.** `05/2026`, `12/28`, `06.2028` (German), `01-2037` and an old card's `04/0029`
  (read as `29`). One that doesn't read stays a field, so nothing is lost. `01-2037` is what
  crashes Bitwarden's importer (bitwarden/clients#24469).
- **Empty record.** No title, no notes, no filled field: skipped and counted.

## Line breaks

mSecure doesn't quote a cell for a line break, and writes one in three ways:

1. `\n` (backslash, n) on the same line: the real export below, and Bitwarden's tests.
2. A real line break followed by `\n` at the start of the next line (wqtorres/msecure-to-bitwarden,
   from their export).
3. A bare line break, unescaped and unquoted; in notes a bare CR (rbharris-generis/msecure6-to-
   bitwarden, counted on a full real export).

So a record can span several physical lines. With record ids, a line that doesn't start
`Title|digits,` continues the record before it. A line starting with `\n` continues it with no
extra break. A blank line counts only if the value goes on after it. A cell with an open quote
continues as RFC 4180 says.

Every `\n` then becomes a line break. A backslash isn't itself escaped, so a value really holding
the text `\n` can't be told from a line break, and becomes one.

## The wrong file

`MSECURE_CSV` in `csv-format.ts` recognises the banner or a first row starting `Title|digits`
with at least four cells, so an mSecure file given to another CSV card is named. Given another
manager's CSV, the mSecure card names that manager.

## Not seen yet

- Whether a non-English Windows export uses `;` (one converter takes a separator option, likely
  for files re-saved in a spreadsheet). Not read.
- A real type 13 value. Converters accept base32 or `otpauth://`; both pass through.
- What the Mac export option dialog changes, beyond "Only export field data".
- Passkeys. mSecure 7 stores them since July 2026 (not on Windows), but neither its passkey nor
  its export article mentions exporting them, no field type is a passkey, and no converter has
  met one. If a passkey record does appear, its fields come in as text, not as a usable passkey.

## Provenance

The fixture is written from scratch with invented data. The rules were checked against:

- `owfischer/mSecureToBitwarden`, `mSecure_pass_anon.csv`: a real mSecure 7 export from a German
  app, anonymized, 17 records across 13 templates. Every record maps as described above. Not
  copied here: the repository has no licence.
- `rbharris-generis/msecure6-to-bitwarden`: its parser's notes on a real 1,100-item mSecure 6
  export (banner, padding, CR breaks, three-digit ids), and its synthetic sample.
- `wqtorres/msecure-to-bitwarden`: the type table and the leading-`\n` breaks.
- `danbrice/msecure2bitwarden`, `test.csv`: an mSecure 6 test item's row, with doubled quotes and
  pipes in its values.
- `bitwarden/clients` `libs/importer/src/importers/msecure-csv-importer.ts` and its spec, and
  issues #12075, #13325 and #24469 for the expiry and card variants that break it.
- mSecure support, "Export to a CSV file", for where the export lives on each platform.
