# Administrator guide

[Back to the README](README.md) · [Install](README.md#installation) ·
[Technical reference](TECHNICAL_REFERENCE.md)

This guide covers creating collections, reader navigation and recovering saved
configuration. Collection changes organize links; they do not move or edit the
topics themselves.

## Working drafts — next candidate, not included in RC1

The next candidate adds automatic private working-draft saving and a **Save
draft** button. This is separate from **Save collection**: a working draft does
not change reader navigation, publish a collection or create a saved revision.

Working drafts include collection fields/structure, unfinished item-panel edits,
topic-picker selections and the current Undo move. They are stored on this forum
for your administrator account, not just in the tab. Check the status: **Draft
saved** means the server acknowledged the current snapshot; a pending or failed
save is not a guarantee. Keep the tab open if a save fails, and try **Save draft**
again after resolving the connection or conflict. Leaving through normal forum
navigation attempts to finish saving first; a reload warns if current work is
not yet acknowledged.

After returning, use **Working drafts → Resume draft**. An existing collection
edit and a new collection draft have separate identities; different tabs do not
silently overwrite the same resumed draft. If the saved collection changed after
the draft began, its original revision is retained and **Save collection** refuses
a stale overwrite. Export the navigation and reload/merge rather than forcing it.

If another tab changed the working draft itself, **Save draft as copy** preserves
this tab's full unfinished state as a separate draft after confirmation, without
overwriting the other tab's draft. This option appears with a draft-save error.

**Discard draft** asks for confirmation and removes only that private working
draft. The bottom **Cancel** also discards the current working draft, including
its saved draft copy and unfinished item panel, without changing the saved
collection. A successful **Save collection** clears its corresponding working
draft; if cleanup fails, the collection-save success and cleanup warning are
reported separately. Other working drafts are kept. Restoring a saved collection
version preserves unfinished work as a separate working draft.

There is a limit of 20 active working drafts per administrator and a bounded
payload size. Discard unwanted drafts manually. Server backups must include the
forum database to retain working drafts. These drafts are not included in the
navigation JSON export, which remains a portable collection document only.

RC1 has no automatic working-draft store: before the first upgrade from RC1,
export unfinished navigation and separately retain unfinished panel text before
reloading. A later version cannot recover RC1 tab memory that was already lost.
The update/reload acceptance test for this new feature is still pending.

## Set up your first collection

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
separately. If a future update changes the stored format, restoring only the older
plugin version is not a full recovery; preserve the matching database/export as well.

Use one sidebar provider per display context. Preserve any previous provider's
configuration before changing it. Existing topic contents, URLs and discussions
stay put.
