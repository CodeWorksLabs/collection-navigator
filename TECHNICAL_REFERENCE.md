# Technical reference

## RC2 candidate working-draft storage

The RC2 candidate stores private working drafts in Discourse's existing
`plugin_store_rows` table, namespace `collection-navigator-working-drafts`.
Owner-scoped admin endpoints never read another account's draft, and all use
private/no-store responses. Creation, revision-checked writes and discard are
serialized with a transaction/owner-row lock. Discard removes the payload and
keeps a content-free revision tombstone so delayed writes cannot resurrect it.
No new plugin table or migration is added. Incomplete form data can be retained;
the existing schema, reference checks and optimistic saved-collection revision
still gate the separate Save collection operation. Draft format is independently
versioned. This path is not present in released RC1. Native backend checks and
focused browser recovery checks were recorded on v2026.12.0; real GitHub update
recovery remains pending. See TESTING.md for exact source identities and limits.

[Back to the README](README.md) · [Administrator guide](ADMIN_GUIDE.md) ·
[Testing and compatibility](TESTING.md)

## Safeguards and format

The format has a collection name, enabled state, display category/topic IDs,
landing topic, initial expansion and flat item list. Items have stable UUIDs,
parent UUID, sibling position, kind, optional label, topic/overview ID and optional
group expansion default. Only internal integer topic references are accepted;
labels are text, never executable HTML.

A missing root parent is treated like an explicit null parent without rewriting
the imported payload. Sparse sibling positions preserve their visible order;
adding an item or batch makes positions contiguous before appending. Position
values must be nonnegative safe integers on both client and server.

Initial safety bounds are 4 MiB per document, 10,000 items, 64 levels and 500
Unicode characters per label. These are explicit payload/tree-processing guards,
not benchmarked performance claims or inherited Documentation plugin limits.
Oversized/unsupported input is rejected, never silently truncated. The documented
Repeal OBBBA baseline (307 sections, approximately 75 groups) fits these bounds and was
exercised in the installed lab, including a narrow viewport. The safety maxima and
other datasets have not been performance-qualified; a narrow viewport is not a
native-phone test.
