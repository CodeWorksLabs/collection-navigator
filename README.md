# Collection Navigator

A CodeWorksLabs Discourse plugin for organizing substantial topic collections.
Collections can span categories without moving topics, copying their contents or
changing access permissions. The operator's editor manages one curated hierarchy;
readers receive only the destinations they can access.

## Release status and verification

**0.1.0-rc.1 is a prerelease candidate**, intended for controlled evaluation and
feedback, not a stable release. Keep a current Discourse backup and collection
exports before installation or updates.

The verified release target is **Discourse v2026.12.0** (`91846bed`). Other
Discourse release lines are not qualified by the current results.
The native request suite contains **15 examples**. All 15 passed for candidate
`fa1b673` on the recorded Discourse 2026.10.0-latest lab build (`acf8e701`).
The December 28 correction snapshot passed **57 local Node tests** and **9 Ruby
schema tests** (19 assertions). On December 28, 2026, all **15 native request examples** also
passed on Discourse **v2026.12.0** (`91846bed`), with no failures or rerun. That
request-suite result does not establish complete browser, lifecycle or other-
version compatibility. Historical live browser
checks covered editor saving, version restore, stale-edit refusal, draft import,
reader preferences and a synthetic 307-topic/75-group collection, including a
390-pixel-wide navigation menu. Follow-up checks confirmed browser Back/Forward
collection context, separate anonymous and signed-in choices across reload/login,
and ordinary topic/sidebar fallback while disabled, followed by restoration of the
original enabled setting. A real browser-exported JSON file was saved and validated;
the browser download-event API did not provide a completion receipt.

The December 29 import-lifetime correction passed **66 local Node tests**, including
nine new asynchronous import regression cases. Those checks cover Cancel,
collection/draft changes, disposal, competing reads and delayed confirmation while
preserving validation and import identities. They exercise the production import
coordinator in the existing Node runner, not a new live-browser or native test run.
The earlier native/browser/lifecycle observations predate that correction.

These observations do not establish compatibility with other Core versions or
production readiness. Native phone/touch, assistive technology and live browser
storage-failure injection remain unverified; unavailable storage is covered by the
local unit checks only. Historical checks do not establish execution of subsequent
source changes. Reader controls and expansion defaults have been checked in the
category-5 pilot. Later focused checks verified the outlined admin icon and move
feedback, Undo preserving other unsaved edits, and whole-draft Cancel for both
existing and new collections. The Add/Edit item panel was cleared as part of the
new-collection cancellation check; this is not a claim of complete item-editor
coverage. No test collection changes were saved during these cancellation checks.

Full public guides are being prepared for CodeWorksLabs Docs. The configuration,
backup and recovery instructions below remain available in this repository.

## Features

- Collection and group editor, category-based bulk topic picker, independent navigation labels.
- Multi-category browsing, title filtering and paging, selected-topic review and
  atomic batch additions to the draft; already-present topics are skipped.
- Whole-branch and bulk moves, keyboard-accessible move/up/down controls.
- Display categories and additional topic contexts separate from contained topics.
- Manual fixed order; replies and topic activity do not reorder navigation.
- Expansion defaults, reader-local stable-ID choices, temporary active/filter reveal.
- Distinct disclosure and Overview links, collection selector and normal forum escape.
- Import/export with validation, draft preview/change summary, saved-version restore.
- Administrator-only writes and revision checks to refuse stale edits.
- Batched server-side topic authorization before exposing navigation metadata.

## Installation and configuration

Install as `plugins/collection-navigator` using the forum's normal plugin process.
For the release candidate, pin the Git clone to `v0.1.0-rc.1` in the existing
plugin clone list of your web-container configuration:

```text
git clone --branch v0.1.0-rc.1 --depth 1 https://github.com/CodeWorksLabs/collection-navigator.git
```

Rebuild the web container using your installation's normal procedure. Installation
automatically creates the plugin's database tables for collections and their saved
versions. It does not move or change existing topics, categories or permissions.
You do not need to rebuild a separate data container. Verify the installation and
retain a recovery backup before publishing navigation to readers.

Once an installed build is qualified:

1. Enable the `collection_navigator_enabled` site setting. New collections are
   unpublished until their Published checkbox is saved.
2. Open Admin → Plugins → Collection Navigator → Collections.
3. Give the collection a name and a **Collection overview topic ID**. This existing
   topic opens through Collection overview and Return to this collection; its
   content is not created or edited by the plugin. Choose display categories and,
   optionally, additional display topic IDs. Contained topics may be from other
   categories; subcategories are not implicitly included.
4. Add groups and existing topics. Use **Browse and add topics** to choose source
   categories, optionally search titles, and browse results in 50-topic pages.
   Select topics or **Select this page**, review the count across pages/filters,
   choose Destination group and **Add selected to draft**. Category names and IDs
   distinguish similar topics. Source filters do not change display locations;
   their initial choices mirror display categories when a collection is loaded.
   Existing entries are skipped rather than moved or duplicated. The result shows
   added/skipped counts; nothing is saved. Selection is cleared on whole-draft
   Cancel, collection load/save or replacement import, and is not part of exports.
   **Add one topic by ID or title** retains the individual-item path.
   Item changes stay in the Add/Edit item panel
   until **Apply to draft**; **Cancel** closes it without changing the collection
   draft or earlier unsaved work. Apply or cancel unfinished item changes before
   saving the collection. Choose a destination group before adding or
   moving entries. Use checkboxes for bulk moves; Up/Down orders siblings. Moving
   a selected group also moves its descendants, without changing their IDs.
   The confirmation beside the move controls names the moved entries and their
   destination. It is a draft-only change, **not saved yet**; choose **Save
   collection** to keep it. **Undo move**, beside the confirmation, restores the
   last destination move while retaining other unsaved edits, including later
   label, settings and item changes. Undo is draft-only and clears after saving,
   loading another collection or importing a replacement draft.
   If a moved entry or its original section has since been removed, Undo reports
   the conflict without discarding any draft work.
   Batch addition keeps an existing Undo move available. An unfinished item edit
   must be applied or cancelled before adding a batch; it is never discarded
   silently. A batch that exceeds the entry limit is rejected without a partial add.
5. Leave a topic's navigation label blank to follow its current topic title. A
   custom label stays independent. Groups may have optional Overview topic links.
6. Choose initial expansion. Top-level only keeps the heading available and
   groups closed; Collapsed also closes the collection heading. Per-group defaults
   are optional. Existing reader preferences are not reset by default changes.
7. Preview the draft and change summary. The preview is a structure preview, not
   impersonation of a reader's permissions, and never writes reader preferences.
8. Save. If another administrator saved first, export the draft and reload/merge;
   stale edits are not silently accepted.
   **Cancel**, beside Save collection, discards the whole unsaved draft after
   confirmation and restores the loaded saved revision, including closing any
   unfinished item panel. For a new collection it clears the draft without
   creating a collection. Use **Undo move** instead to reverse only a move.
9. Publish only after the structure is ready and any old sidebar provider has
   been explicitly disabled for those contexts. No automatic provider migration
   or dual synchronization is performed.

## Reader behavior

Preferences are browser-local and separated by collection and signed-in user;
anonymous choices are separate. Storage failure falls back to in-memory choices.
An active topic temporarily opens its ancestors, but an explicit close remains
closed for that view. Another topic reveals its own path without overwriting
saved choices. Filtering also reveals paths temporarily. Reset clears only the
current reader's current collection preferences. **Expand all** and **Collapse**
are saved actions; both keep the heading and controls available. The
heading can still be closed separately. **Restore default view** reloads the latest
saved collection before clearing your choices and restoring its defaults;
the current topic and filter may still reveal their paths temporarily.

Topic links carry the collection identity as a query parameter for direct links
and browser history. Underlying topic IDs, not slugs or labels, identify topics.
Collection links and selector changes use ordinary page navigation to retain that
parameter, without overriding Core routing. Use canonical topic URLs: Core's short
numeric topic redirects were observed dropping the collection parameter.
**Go to forum** opens Latest with collection navigation suppressed. **Return to
[collection name]** is an ordinary link to that collection's configured overview,
carrying its collection identity, rather than a toggle on the Latest page. The
return destination belongs only to the current reader's in-memory session and is
cleared when the reader changes. Destinations are checked again on arrival.
Admin, profiles and chat retain Core's navigation. The ordinary Core sidebar
remains available alongside the collection.
No private Core method is overridden and no Documentation plugin is required.

## Import, recovery and update

Export saves a format-1 envelope containing collection identity, revision and the
document. Import is into a draft only: inspect the summary and preview, then Save.
An invalid import does not replace the draft or active saved collection. Importing
into the same collection preserves item identities; importing into a new/different
collection creates fresh identities. A topic has one topic-item placement within
each collection; duplicate additions offer locating/moving the existing entry.

Each successful save records an immutable version. Restoring a saved version
creates a new revision; it does not erase history. Version lists and Restore
actions are bound to their originating collection, so changing collections
discards a late response. Save and Restore update the collection selector from
the saved response, without a second catalog request obscuring the result.
Deleted/unlisted targets are
reported in administration and omitted from reader navigation. A collection whose
landing topic is inaccessible is not exposed. Empty groups with no accessible
destinations are pruned. Linking a topic never grants access to it.

Before updates, keep a Discourse backup and collection exports. The plugin does
not drop data on disable. Disabling restores ordinary forum navigation, but does
not recreate another plugin's old sidebar: keep that provider's saved configuration
separately. If a future update changes the stored format, restoring only the old
web image is not a full rollback; preserve the matching database/export as well.

Use one sidebar provider per display context. Preserve any previous provider's
configuration before changing it. Existing topic contents, URLs and discussions
stay put.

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
Repeal baseline (307 sections, approximately 75 groups) fits these bounds and was
exercised in the installed lab, including a narrow viewport. The safety maxima and
other datasets have not been performance-qualified; a narrow viewport is not a
native-phone test.

## Development checks

```text
npm test
ruby test/schema_test.rb
```

From the approved native Discourse checkout with the plugin installed:

```text
LOAD_PLUGINS=1 bundle exec rspec plugins/collection-navigator/spec
```

The native suite covers authorization, permission changes, unlisted/deleted
destinations, atomic invalid saves, stale edits, cross-category content and
version restoration. Do not call these tests executed until actual results exist.
Browser acceptance additionally covers the native admin route/editor, keyboard
and mobile disclosure/link behavior, long labels, history, storage failure,
normal-navigation fallback and plugin disable. Reuse the approved environment;
do not create a replacement runtime to bypass an unavailable lab.

For a native development fixture, building Core's Rolldown frontend is not enough
to load a plugin's JavaScript. The existing Core plugin-asset task is
`bundle exec rake assets:precompile:build_plugins`; it must run in the assigned
fixture profile/database, without changing Core or relaxing compiler timeouts.
Check actual plugin bundle readiness before interpreting missing client controls
as a product behavior result.

License: GPL-2.0-or-later. Copyright CodeWorksLabs.
