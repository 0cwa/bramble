# Chromium's autofill heuristics corpus

Real forms, each with the field type and section Chromium's autofill expects for every field.
Bramble scores its identity detection against them (`../heuristics.dom.test.ts`). Vendored from
`components/test/data/autofill/heuristics` at Chromium commit `1bfb420efe2ebdcc2b21ca59997224973d658022` by `scripts/vendor-heuristics-corpus.ts`, under
Chromium's BSD licence (`LICENSE`). Test data only: never shipped, never executed.
