# Changelog

## 0.1.0 — Unreleased

### Category-5 pilot follow-up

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

These source changes await the updated installed build and live confirmation;
the prior installed-browser results below belong to the earlier candidate.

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

Ten native request examples pass on the recorded lab Core. Bounded live browser
checks cover editor persistence/history/concurrency/import and large-collection
navigation, including a narrow viewport. Follow-up checks confirm Back/Forward
context, anonymous/signed-in preference separation, a valid real export artifact,
and native disable/fallback/restore. Remaining verification limits are listed in
the README. This build is not released or qualified for production.
