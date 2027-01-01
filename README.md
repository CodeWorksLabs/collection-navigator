# Collection Navigator

Make large sets of Discourse topics easier to browse. Collection Navigator lets
you organize existing topics into clear, ordered collections, with nested sections
and topics from any category. Topics stay where they are, with their discussions
and permissions unchanged.

[Install](#installation) · [Administrator guide](ADMIN_GUIDE.md) ·
[Releases](https://github.com/CodeWorksLabs/collection-navigator/releases) ·
[Support](#support)

## What Collection Navigator does

- **Organize topics your way.** Create nested sections, choose their order and use
  navigation labels without renaming the topics. Replies do not reorder the menu.
- **Work across categories.** A collection can contain topics from several
  categories. Choose where its navigation appears independently.
- **Build collections in batches.** Browse topics by category, filter by title
  and add selected topics together instead of one at a time.
- **Keep unfinished work.** Private autosave and **Save draft** retain collection
  edits and unfinished item panels. Resume later or explicitly discard them.
  **Save collection** applies the navigation changes separately; publish when ready.
- **Help readers find their place.** Offer an overview, search within the
  collection, expansion controls and the active topic's path.
- **Keep control of your configuration.** Export collections, import into a
  draft and restore saved versions without erasing history.
- **Respect existing access.** Readers see only topics they are allowed to view.

Collection Navigator is independently maintained by CodeWorksLabs. It does not
require the Discourse Documentation plugin.

## Installation

For a standard self-hosted Discourse installation, add this line to the existing
plugin commands under `hooks` → `after_code` in your `app.yml`:

```yaml
- git clone --branch v0.1.0-rc.2 --depth 1 https://github.com/CodeWorksLabs/collection-navigator.git
```

Match the format of your other plugin entries, including any
`sudo -E -u discourse` prefix. Keep a current backup, then rebuild using the
standard procedure:

```sh
cd /var/discourse
./launcher rebuild app
```

See Discourse's
[plugin installation guide](https://meta.discourse.org/t/install-plugins-on-a-self-hosted-site/19157)
for the full procedure.

Installation automatically creates the plugin's database tables. It does not
move or change existing topics, categories or permissions.

## Create your first collection

1. Enable the `collection_navigator_enabled` site setting.
2. Open **Admin → Plugins → Collection Navigator → Collections**.
3. Name the collection, choose an existing topic as its overview and select where
   its navigation should appear.
4. Add sections and topics. Use **Browse and add topics** for batch additions.
5. Preview and **Save collection**. Leave **Published** unchecked until ready,
   then check it and save to make the navigation available to readers.

Follow the [administrator guide](ADMIN_GUIDE.md) for destinations, nested sections,
Cancel and Undo, expansion choices, imports and saved-version recovery.

## Compatibility and prerelease status

**0.1.0-rc.2 is a prerelease candidate for evaluation and feedback**, not a stable
release. Confirm that the intended tag is published before installing it.

Our compatibility goal follows Discourse's supported monthly releases and active
ESR lines. RC1 passed the existing native request and schema tests, plus focused
editor, Cancel and reader-navigation checks, on **v2026.11.1** (Ruby 4.0.7) and
**v2026.7.8 ESR** (Ruby 3.4.10). Earlier recorded checks also cover
**v2026.12.0**, with the candidate differences described in the testing record.

These are scoped development-lab results, not a guarantee for every release,
feature or production installation.

RC2 adds private working drafts and a corrected browser timer binding. Its new
draft path has native backend and focused browser evidence on v2026.12.0 only;
the RC1 monthly/ESR results do not qualify that changed path. Recovery across a
real GitHub update is still pending. See the testing record for exact candidates.

See the [testing and compatibility record](TESTING.md) for exact tested builds,
later changes and remaining limits. Ruby version alone is not a Discourse
compatibility claim.

## Versions and updates

Use a versioned release when you want a repeatable installation. Keep the
`v0.1.0-rc.2` pin above selects RC2 once published. Use `v0.1.0-rc.1` to remain on
the immutable RC1 release, which does not contain private working drafts;
`main` contains ongoing changes.
Read the [changelog](CHANGELOG.md) and back up both Discourse and your collection
exports before updating.

Disabling the plugin keeps its saved collections and restores ordinary forum
navigation. See [recovery and updates](ADMIN_GUIDE.md#import-recovery-and-update)
before returning to an older plugin version.

## Documentation

- [Administrator guide](ADMIN_GUIDE.md): setup, batch editing, reader controls,
  import/export and saved-version recovery.
- [Technical reference](TECHNICAL_REFERENCE.md): stored format and safety limits.
- [Testing and compatibility](TESTING.md): recorded checks, release coverage and
  development commands.

The interface is currently English.

## Support

Ask questions and share configurations on the
[CodeWorksLabs Forum](https://forum.codeworkslabs.dev/).
Use [GitHub Issues](https://github.com/CodeWorksLabs/collection-navigator/issues)
for bugs, feature requests and documentation corrections. Include your Discourse
and plugin versions, browser and steps to reproduce the issue. Do not post
credentials or private forum content.

## License

Copyright CodeWorksLabs. Licensed under
[GPL-2.0-or-later](LICENSE).
