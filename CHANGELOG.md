# Changelog

## 0.1.0-rc.2 — private working drafts

- Bound application-side active-draft materialization and use a database-only
  quota lookup instead of deserializing retained discard history. Keep tombstones
  and reject delayed writes to discarded drafts. The focused nine-example native
  file passed on `c05b980`; this is not a database-scan performance claim.
- Keep a newer rejected draft's actionable error visible when an older write
  finishes; cancel obsolete timers and allow a corrected valid edit to save.
- Confirm Cancel for pending picker-only or label-only work before its first
  acknowledgement; declining leaves that unfinished work intact. Focused local
  regressions pass; these corrections have not received a new browser run.
- Wait for unresolved saves and revision-checked private-draft cleanup before
  Cancel clears the editor or reports success. Failed or ambiguous cleanup keeps
  the unfinished editor and a visible unresolved status, without deleting a
  newer draft from another tab.
- Warn on reload and prevent ordinary navigation for rejected working-state-only
  edits. Recheck the current state after an older save finishes before retrying
  navigation. Production Cancel and exit coordinators are tested with synthetic
  deferred responses; this is not a new live browser race-reproduction claim.
- Preserve unsafe current work before Resume, collection Load or saved-version
  Restore; stop the replacement if preservation fails. Recheck the originating
  session and working state after confirmation, saving and requests. A stale
  response never replaces newer unfinished work; a completed Restore is reported
  separately if its returned document can no longer be safely accepted.

- Add autosaved administrator working drafts plus **Save draft**, **Resume draft**
  and confirmed **Discard draft**, separate from applying collection navigation.
- Preserve incomplete item panels, picker selections and Undo state; retain the
  base collection revision and reject stale draft writes across tabs.
- Use Discourse's existing PluginStore for private per-account recovery without
  new tables. Explicit discard removes draft content and retains only a revision
  tombstone to reject delayed writes.
- Keep failure/pending status distinct from acknowledged saves; flush before
  route changes and warn before reload if work is not yet acknowledged.
- Call native browser timers with their global receiver, so autosave and manual
  Save draft do not fail before sending the save request. Add a regression for
  scheduling, manual flush, discard and disposal using receiver-checking timers.
- Add local coordinator regressions and native owner-isolation/preservation
  request examples. The 23-example native suite passed on the recorded
  v2026.12.0 lab. Corrected manual/autosave, recovery and Discard/Cancel browser
  checks passed, including preservation across a pinned documentation-only source
  update and app restart. Public GitHub/RC2 and changed-runtime upgrades remain
  unverified. These changes are not part of the immutable published RC1 tag.
  See [TESTING.md](TESTING.md) for candidate identities and exact coverage limits.

## 0.1.0-rc.1

First release candidate for controlled evaluation and feedback; not a stable
release. Back up the forum and export collections before installing or updating.

### Release-candidate preparation corrections

- Bind file imports to the current collection, draft and latest file selection.
  Discard stale reads/confirmations after Cancel, replacement, collection changes
  or leaving the editor; retain import validation and identity semantics.
- Add nine asynchronous import regressions in the existing Node runner; all66
  local tests pass. No new native or browser campaign was run for this correction.

- Keep imported entries visible when a root parent is omitted, including draft
  preview, moves and Undo, without adding fields to the imported document.
- Preserve sparse sibling order when adding items or batches; align the server
  position range with JavaScript safe integers.
- Discard delayed saved-version responses after changing collection or leaving
  the editor, and bind Restore to the displayed version's collection.
- Update collection names/revisions directly from successful Save and Restore
  responses. Remove the secondary catalog request that could obscure a saved
  result with an unrelated error.
- Show batch-addition feedback beside Add selected to draft, with a visible
  status treatment and the existing destination/count/unsaved-state wording.
- Add focused regressions in the existing runners. December28 results: 57 Node tests
  and 9 Ruby schema tests (19 assertions), all passing. The existing 15 native
  request examples also passed on Discourse v2026.12.0 (`91846bed`) on December 28,
  2026, with no failures or rerun. Browser/lifecycle and other-version coverage
  remain separate.

### Category-5 pilot follow-up

- Add an administrator category-based topic picker with title filtering, 50-topic
  pages, category/ID labels, cross-page selection review and batch addition to
  a chosen destination. Skip existing entries, keep changes draft-only, preserve
  an available Undo move, and clear picker state on whole-draft Cancel/load/save.
  Keep individual-topic lookup available as an advanced path.
- Add a whole-draft Cancel button beside Save collection, including new collection
  cancellation. Give Undo and Cancel a visible resting background and border,
  and show the page heading only once.
- Add Undo move beside the destination-move confirmation. Restore only that
  move's placement, keeping other unsaved draft edits. State clearly that only
  the navigation order changes.
- Add Apply to draft and Cancel controls to item editing and group/topic addition.
  Pending item changes no longer modify the collection draft until applied.
- Use an outlined compass icon for the Collection Navigator admin sidebar entry.
- Show moved navigation items and their destination beside the move controls,
  explicitly marking the change as not saved yet and leaving topics unchanged.
  Top-level destinations use the collection's actual name.
- Restore default view now reloads the current saved collection before resetting
  reader choices, rather than applying a possibly outdated tab snapshot.
- Show an explicit Open button when the collection is closed and use the simpler
  Collapse label for closing its branches.
- Replace the nonfunctional Show collection navigation toggle with a reader-bound
  Return to [collection] link that opens its configured overview. Go to forum
  continues to open Latest, preserving saved navigation choices.
- Collapse leaves the collection heading and controls visible; Restore default
  view clears saved open/closed preferences and restores the configured defaults.
- Clarify collection-overview and publication labels/help, constrain editor fields
  by control type, and align publication/category/selection checkboxes inline.
- Use native button styling for reader actions and separate the footer links.

The pilot build received focused live checks of reader controls, move feedback,
Undo preserving other draft edits, whole-draft Cancel for existing/new collections,
button visibility and the single page heading. These do not constitute a new
native-suite run or wider compatibility qualification for the final candidate.

### Initial implementation

- Initial independent collection editor and permission-aware topic navigation.
- Multi-category content, stable item identities and manual branch organization.
- Reader preferences with temporary active/filter reveal and normal-forum escape.
- Draft import/export, optimistic edits and saved-version recovery.
- Load plugin libraries before Rails eager loading and use a saved-revision model
  name that does not collide with Core's inflections.
- Serve the editor's direct HTML route and cover it in the native request suite.
- Expose explicit open/closed accessibility states on reader and preview controls.
- Ignore already-aborted transitions in the unsaved-editor navigation guard.
- Retain collection URL context through ordinary page navigation for links and
  selector changes, without a Core routing override.

The original ten-example native suite later grew to fifteen with the bulk picker;
all fifteen passed on the recorded lab Core for candidate `fa1b673`. Bounded live browser
checks cover editor persistence/history/concurrency/import and large-collection
navigation, including a narrow viewport. Follow-up checks confirm Back/Forward
context, anonymous/signed-in preference separation, a valid real export artifact,
and native disable/fallback/restore. Remaining verification limits are listed in
the README. This build is not released or qualified for production.
