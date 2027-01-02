# Testing and compatibility

[Back to the README](README.md)

## RC2 candidate working-draft checks

The RC2 candidate adds automatic private drafts, Save draft and recovery.
These changes are not in tag `v0.1.0-rc.1`. The existing Node runner currently has
127 passing test cases, including 61 working-draft coordinator/snapshot cases
(43 top-level tests and 18 nested cases).
The owner also ran the existing JavaScript, template, stylesheet and formatting
checks. These local results do not establish browser recovery.

The three-finding correction batch adds deferred-response regressions for a newer
oversized snapshot's retained error, an older failed request, and recovery after a
corrected valid edit. The production Cancel-confirmation helper is exercised for
picker-only and label-only work on new and existing collections before the first
acknowledgement, including declining confirmation without losing the work. These
are coordinator/helper tests, not live GJS/browser execution of the corrections.

One additional native request example seeds 1,000
retained tombstones and checks active-only deserialization, the real 20-draft
quota, owner isolation, update/discard/replacement at the quota and delayed-write
rejection. It also preserves all pre-existing tombstone values and saved records.
On January 2, 2027, the nine-example working-draft request file passed on exact
`c05b980`/Core `91846bed`, seed 39525. The actual PluginStore text/JSON contract
was verified before staging. Bounded Ruby materialization is not a claim that
database scan cost is independent of retained history. Later client corrections
below do not change that backend or its native specs; the native file was not
replayed for them.

The follow-up Cancel/exit corrections use shared production coordinators invoked
by the actual GJS Cancel, before-unload and route-change actions. Existing Node
tests exercise those orchestrators, not just a confirmation predicate or a direct
session discard. Cases include a deferred first save plus newer oversized work;
revision-aware cleanup before reset/success; lost acknowledgements and cleanup
failures/conflicts; declining Cancel; no deletion of another tab's newer work;
new/existing label-only and picker-only rejected work; reload warnings and failed
navigation preservation; and a newer rejection while an older navigation save
finishes. The original guards carried into these production helpers failed the
new assertions before correction. These synthetic-response checks do not claim
new live GJS/browser execution, race reproduction or GitHub upgrade proof.

The replacement correction wires Resume, collection Load and saved-version
Restore to one production coordinator. It preserves unsafe current work or stops;
it never treats Restore confirmation as permission to discard that work. Tests
cover rejected new/existing label/picker state for Resume/Load and existing-state
Restore (a new form has no saved version to restore), successful/private/pristine
paths, failed saves/requests, declined or stale confirmation, and state/session/
record changes while saving or fetching. No replacement occurs after a stale
response. A completed Restore can be reported without replacing newer unfinished
editor state or silently changing its base revision. These are synthetic-response
production-flow regressions, not live browser or backend Restore execution.

Eight new native request examples cover admin/owner isolation, incomplete form
recovery, saved-collection/history preservation, base revisions, competing writes,
discard tombstones, request limits and quota. On January 1, 2027, the complete
23-example native suite passed on Core `91846bed`, candidate `ef51993`, seed 35071. An earlier run had one test-helper setup error, corrected before that
passing run. These backend results are separate from browser acceptance.

The first browser check on `ef51993` failed at **Save draft**, with no persisted
working draft or save request observed in the inspected log window. Source
inspection identified a native timer receiver defect; the original caught
browser exception was not captured. Correction `b0f8460` calls the global timer
methods through wrappers. Its new regression fails against the old code and
passes with the correction, modeling the browser receiver requirement in the
existing Node runner. The native backend and storage format are unchanged.

On January 1, 2027, direct browser checks on corrected `b0f8460` verified:

- Manual **Save draft** from an untouched new-collection form, separately from
  autosave, with a server-acknowledged saved status.
- Autosave and reload/Resume for new and existing collection edits, including
  an applied group, unfinished item-panel text and the existing saved base revision.
  The new draft also remained listed after closing and reopening its tab.
- Recovery after the pinned lab-source update `b0f8460` → `cdb032f` and one normal
  app restart. Only testing/changelog documentation changed; the other 46 source
  files and compiled assets were identical. Both stored draft identities,
  revisions, complete payload/state/document fingerprints and row values remained
  unchanged. Fresh browser recovery restored both drafts and unfinished panels.
- Confirmed list **Discard draft** removed only the inactive new draft; confirmed
  active **Cancel** restored the existing collection's original name/revision and
  removed its private unfinished work. Reload kept both drafts absent.

No **Save collection** or saved-version Restore was used. Independent final
checks retained the two saved collections, all five historical versions and
original settings unchanged. The two discarded private drafts retained only
content-free revision tombstones; storage was not reset to manufacture a result.

Browser-control and lab-tunnel interruptions were recovered during these checks;
they were not established as CN defects. These results cover the recorded
v2026.12.0 lab and this documentation-only source update/restart. They do not
establish public GitHub/RC2 upgrade transport, changed-runtime/schema upgrades,
other Discourse versions or production qualification. The native suite was not
replayed for the client-only timer correction; its unchanged-backend result above
remains separately attributed. Earlier RC1 results below do not prove execution
of this new draft path.

### Working-draft browser procedure

Use an isolated test forum and record the source identities, saved collection
documents/revisions/history and original settings before starting. Do not use
**Save collection** during these checks.

1. Open a fresh new-collection editor and click **Save draft** before editing.
   Confirm a private draft appears and the status says **Draft saved. Collection
   not changed.** This proves the manual path separately from autosave.
2. Edit a distinctive collection name and an unfinished item-panel label. Wait
   for the same acknowledgement without clicking Save draft, then reload and
   Resume that draft. Compare the fields, tree and unfinished panel.
3. Repeat reload/Resume with an existing collection edit, retaining its original
   base revision. Close/reopen the editor and check the saved drafts remain listed.
4. Keep acknowledged new/existing drafts for the update check. Stop editor actions,
   record their identities and exact payload fingerprints privately, update between the pinned
   draft-capable sources, then reload and Resume. Compare the recovered state and
   saved collection/history/settings baselines without forcing data back to match.
5. Exercise confirmed **Discard draft** and active-editor **Cancel** on only the
   disposable test drafts. Reload to confirm they do not return. Retain revision
   tombstones; do not erase storage to manufacture a clean result.

Record failures and unperformed steps explicitly. A native-suite pass or a
successful asset response is not a substitute for these browser observations.

## Compatibility follows Discourse releases

Our compatibility goal follows Discourse's supported monthly releases and active
Extended Support Releases (ESR). This is the intended coverage, not a claim that
every supported line has already passed. See
[Discourse's release-channel guidance](https://meta.discourse.org/t/understanding-discourse-release-channels/264400)
for the upstream support policy.

The released RC1 source is `a8aeb0c`. On December 29, 2026, that exact released
source passed the existing native suites and focused browser checks on the
older monthly release and ESR listed below. Earlier v2026.12.0 results remain
separate because they preceded the final import-lifetime correction.

| Discourse target                           | Recorded coverage                                                                                                                   | RC1 compatibility status                                           |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| v2026.12.0, Core `91846bed`, Ruby 4.0.7    | 15 native request examples; later clean installation, update/recovery and focused browser checks before the final import correction | Recorded checks available; final client correction covered locally |
| v2026.11.1, Core `fc776d6`, Ruby 4.0.7     | Exact RC1: 15 native request examples; 9 schema tests / 19 assertions; 3 focused browser procedures                                 | All recorded checks passed                                         |
| v2026.7.8 ESR, Core `4c22554`, Ruby 3.4.10 | Exact RC1: 15 native request examples; 9 schema tests / 19 assertions; 3 focused browser procedures                                 | All recorded checks passed                                         |
| Development `main`                         | No RC1 verification on a current development commit                                                                                 | Not yet verified                                                   |

There were earlier development results on Core `acf8e701`
(2026.10.0-latest, Ruby 3.4.10), using plugin candidate `fa1b673`.
Those results are historical; they do not establish RC1 compatibility with an
older monthly release or ESR.

Discourse release and Ruby version are separate parts of the test target.
Testing on a newer Ruby does not establish older-Discourse compatibility, and
an older Discourse release should not be assumed to use an older Ruby.
The two new results establish only the exact targets and checks recorded here,
not every patch or release in those lines.

## RC1 monthly and ESR checks — December 29, 2026

Both targets used the unchanged published `v0.1.0-rc.1` source, commit
`a8aeb0c3e9fe61d2cad83d9e22fd72571fe87194`. All 41 installed source files
matched the release artifact. Each target used its own source checkout,
application/test databases and native dependencies in the existing development
lab. Node 22.23.2 was used for both targets.

| Check                      | v2026.11.1 / Ruby 4.0.7                        | v2026.7.8 ESR / Ruby 3.4.10                    |
| -------------------------- | ---------------------------------------------- | ---------------------------------------------- |
| Native request suite       | 15 examples, 0 failures                        | 15 examples, 0 failures                        |
| Schema suite               | 9 runs, 19 assertions, 0 failures/errors/skips | 9 runs, 19 assertions, 0 failures/errors/skips |
| Focused browser procedures | All 3 passed                                   | All 3 passed                                   |

The three browser procedures used normal sign-in and direct Chrome tab controls:

1. Load the native plugin listing and actual collection editor; confirm RC1 is
   enabled and the test collection loads.
2. Change only the test collection's draft name, then Cancel and confirm discard.
   The original name and revision returned without saving.
3. Open collection navigation from its display category, follow Collection
   overview to a topic with collection context retained, and use Go to forum.
   The forum's Latest page appeared with the collection hidden and a return link
   available.

No test collection edits were saved. Afterward, each collection's document,
revision, saved history and settings were confirmed unchanged. No plugin code
changes were needed for these results. Native asset builds and normal
certificate-validated HTTPS readiness also succeeded on both targets.

These checks did **not** repeat the full lifecycle or historical browser suite,
or exercise delayed file-import races in the live component. They are native
development-lab checks, not production installation or upgrade qualification.
The published RC1 tag and release artifact were not changed by this verification.

## Remaining compatibility limits

- Other patches/releases and current development `main` have not been verified
  by these runs.
- Standard production installation, broader feature/browser coverage, native
  phone/touch, assistive technology, full RTL, fault injection and maximum-bound
  performance are not established by these focused checks.
- Future compatibility adjustments require their own verification; no separate
  older-version compatibility branch is currently published.

## Detailed testing record

**0.1.0-rc.1 is a prerelease candidate**, intended for controlled evaluation and
feedback, not a stable release. Keep a current Discourse backup and collection
exports before installation or updates.

The earlier recorded release target was **Discourse v2026.12.0** (`91846bed`).
The exact-RC1 monthly and ESR results above supplement, rather than replace,
that historical evidence.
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
coordinator in the existing Node runner, not the live browser component. The
earlier native/browser/lifecycle observations predate that correction. The later
monthly and ESR runs used the corrected RC1 source but did not specifically
exercise asynchronous import ordering in the browser.

The historical observations do not establish compatibility with other Core
versions or production readiness. Native phone/touch, assistive technology and live browser
storage-failure injection remain unverified; unavailable storage is covered by the
local unit checks only. Historical checks do not establish execution of subsequent
source changes. Reader controls and expansion defaults have been checked in the
category-5 pilot. Later focused checks verified the outlined admin icon and move
feedback, Undo preserving other unsaved edits, and whole-draft Cancel for both
existing and new collections. The Add/Edit item panel was cleared as part of the
new-collection cancellation check; this is not a claim of complete item-editor
coverage. No test collection changes were saved during these cancellation checks.

The [administrator guide](ADMIN_GUIDE.md) contains the configuration, backup and
recovery instructions.

## Running the existing checks

From the plugin repository:

```text
npm test
ruby test/schema_test.rb
```

From a Discourse checkout with the plugin installed:

```text
LOAD_PLUGINS=1 bundle exec rspec plugins/collection-navigator/spec
```

The native request suite covers authorization, permission changes,
unlisted/deleted destinations, atomic invalid saves, stale edits,
cross-category content and version restoration.

Browser coverage includes the admin editor, keyboard and narrow-screen
navigation, long labels, saved-version history, browser storage handling,
ordinary forum navigation and disabling the plugin. Recorded observations and
remaining limits are distinguished above; a narrow viewport is not a
native-phone test.

In a source-based Discourse development checkout, building Core's Rolldown
frontend alone does not build plugin JavaScript. The existing plugin-asset task
is:

```text
bundle exec rake assets:precompile:build_plugins
```

This is a development instruction, not an extra installation step for an
administrator following the standard `app.yml` installation procedure.
