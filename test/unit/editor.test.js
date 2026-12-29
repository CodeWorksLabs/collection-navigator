import assert from "node:assert/strict";
import test from "node:test";
import {
  addNode,
  applyItemEdit,
  beginItemAdd,
  beginItemEdit,
  catalogWithRecord,
  changeSummary,
  draftFromSaved,
  DraftImporter,
  freshDocument,
  itemEditChanged,
  loadSavedVersions,
  moveBranch,
  moveWithFeedback,
  outline,
  previewCollection,
  removeBranches,
  savedVersionMatches,
  undoMove,
} from "../../assets/javascripts/discourse/lib/collection-editor.js";
import {
  importDocument,
  validateDocument,
} from "../../assets/javascripts/discourse/lib/collection-validation.js";

const id = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
function sample() {
  let d = { ...freshDocument(), landing_topic_id: 12, category_ids: [5, 17] };
  d = addNode(d, { kind: "group", label: "A" }, () => id(1));
  d = addNode(d, { kind: "group", label: "B" }, () => id(2));
  d = addNode(d, { kind: "topic", topicId: 40, parent: id(1) }, () => id(3));
  return d;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function importFixture() {
  const editor = { record: { id: "same" }, draft: sample() };
  const importer = new DraftImporter(editor);
  const prompts = [];
  const applied = [];
  const errors = [];
  const callbacks = {
    confirm: (summary) => {
      prompts.push(summary);
      return true;
    },
    apply: (document) => {
      applied.push(document);
      editor.draft = document;
    },
    onError: (error) => errors.push(error.message),
  };
  const text = (name = "Imported") =>
    JSON.stringify({
      collection_id: "same",
      document: { ...sample(), name },
    });
  const file = (name) => ({ size: 1, text: async () => text(name) });
  return { editor, importer, callbacks, prompts, applied, errors, text, file };
}

test("pending imports are ignored after Cancel, replacement, collection change or disposal", async () => {
  const changes = [
    (f) => f.importer.invalidate(),
    (f) => (f.editor.draft = draftFromSaved(f.editor.draft)),
    (f) => (f.editor.record = { id: "other" }),
    (f) => (f.editor.record = { id: "same" }),
    (f) => (f.editor.isDestroying = true),
    (f) => (f.editor.isDestroyed = true),
    (f) => f.importer.dispose(),
  ];
  for (const change of changes) {
    const f = importFixture();
    const read = deferred();
    const result = f.importer.run(
      { size: 1, text: () => read.promise },
      f.callbacks
    );
    change(f);
    const before = JSON.stringify(f.editor.draft);
    read.resolve(f.text());
    assert.equal(await result, false);
    assert.equal(JSON.stringify(f.editor.draft), before);
    assert.deepEqual([f.prompts, f.applied, f.errors], [[], [], []]);
  }
});

test("only the latest selected import can complete regardless of read order", async () => {
  for (const oldFirst of [true, false]) {
    const f = importFixture();
    const oldRead = deferred();
    const newRead = deferred();
    const older = f.importer.run(
      { size: 1, text: () => oldRead.promise },
      f.callbacks
    );
    const newer = f.importer.run(
      { size: 1, text: () => newRead.promise },
      f.callbacks
    );
    if (oldFirst) {
      oldRead.resolve(f.text("Old import"));
      assert.equal(await older, false);
      assert.equal(f.prompts.length, 0);
    }
    newRead.resolve(f.text("Newest import"));
    assert.equal(await newer, true);
    if (!oldFirst) {
      oldRead.resolve(f.text("Old import"));
      assert.equal(await older, false);
    }
    assert.equal(f.prompts.length, 1);
    assert.equal(f.applied.length, 1);
    assert.equal(f.editor.draft.name, "Newest import");
  }
});

test("imports recheck their binding after asynchronous replacement confirmation", async () => {
  const changes = [
    (f) => f.importer.invalidate(),
    (f) => (f.editor.draft = { ...f.editor.draft, name: "Later edit" }),
    (f) => (f.editor.record = { id: "other" }),
    (f) => (f.editor.record = null),
    (f) => (f.editor.busy = true),
    (f) => f.importer.dispose(),
  ];
  for (const change of changes) {
    const f = importFixture();
    const entered = deferred();
    const confirmation = deferred();
    const result = f.importer.run(f.file(), {
      ...f.callbacks,
      confirm: () => {
        entered.resolve();
        return confirmation.promise;
      },
    });
    await entered.promise;
    change(f);
    const before = JSON.stringify(f.editor.draft);
    confirmation.resolve(true);
    assert.equal(await result, false);
    assert.equal(JSON.stringify(f.editor.draft), before);
    assert.deepEqual([f.applied, f.errors], [[], []]);
  }
});

test("a newer import supersedes an older pending confirmation", async () => {
  const f = importFixture();
  const entered = deferred();
  const confirmation = deferred();
  const older = f.importer.run(f.file("Old import"), {
    ...f.callbacks,
    confirm: () => {
      entered.resolve();
      return confirmation.promise;
    },
  });
  await entered.promise;
  assert.equal(await f.importer.run(f.file("New import"), f.callbacks), true);
  confirmation.resolve(true);
  assert.equal(await older, false);
  assert.equal(f.applied.length, 1);
  assert.equal(f.editor.draft.name, "New import");
});

test("current imports preserve same-collection identities and regenerate other/new identities", async () => {
  for (const record of [{ id: "same" }, { id: "other" }, null]) {
    const f = importFixture();
    f.editor.record = record;
    assert.equal(await f.importer.run(f.file(), f.callbacks), true);
    const nodes = f.editor.draft.nodes;
    assert.equal(validateDocument(f.editor.draft), f.editor.draft);
    assert.equal(nodes[0].id === id(1), record?.id === "same");
    assert.equal(nodes[2].parent_id, nodes[0].id);
    assert.equal(f.prompts.length, 1);
    assert.deepEqual(f.errors, []);
  }
});

test("invalid, oversized or failed current import reads leave the draft atomic", async () => {
  const invalidFiles = [
    { size: 1, text: async () => "not JSON" },
    { size: 1, text: async () => '{"document":{"format":99}}' },
    {
      size: Number.MAX_SAFE_INTEGER,
      text: () => assert.fail("oversized import must not be read"),
    },
    { size: 1, text: async () => Promise.reject(new Error("Read failed")) },
  ];
  for (const file of invalidFiles) {
    const f = importFixture();
    const before = JSON.stringify(f.editor.draft);
    assert.equal(await f.importer.run(file, f.callbacks), false);
    assert.equal(JSON.stringify(f.editor.draft), before);
    assert.equal(f.errors.length, 1);
    assert.deepEqual([f.prompts, f.applied], [[], []]);
  }
});

test("a stale rejected import cannot show an error in the later editor state", async () => {
  const f = importFixture();
  const read = deferred();
  const result = f.importer.run(
    { size: 1, text: () => read.promise },
    f.callbacks
  );
  f.importer.invalidate();
  read.reject(new Error("Old read failed"));
  assert.equal(await result, false);
  assert.deepEqual([f.prompts, f.applied, f.errors], [[], [], []]);
});

test("an empty latest file selection invalidates earlier import intent", async () => {
  const f = importFixture();
  const read = deferred();
  const older = f.importer.run(
    { size: 1, text: () => read.promise },
    f.callbacks
  );
  assert.equal(await f.importer.run(undefined, f.callbacks), false);
  read.resolve(f.text());
  assert.equal(await older, false);
  assert.deepEqual([f.prompts, f.applied, f.errors], [[], [], []]);
});

test("declined imports and imports while the editor is busy do not replace drafts", async () => {
  const f = importFixture();
  const before = JSON.stringify(f.editor.draft);
  assert.equal(
    await f.importer.run(f.file(), {
      ...f.callbacks,
      confirm: async () => false,
    }),
    false
  );
  f.editor.busy = true;
  assert.equal(await f.importer.run(f.file(), f.callbacks), false);
  assert.equal(JSON.stringify(f.editor.draft), before);
  assert.deepEqual([f.applied, f.errors], [[], []]);
});

test("omitted root parents remain visible through import, load, preview and move Undo", () => {
  const saved = sample();
  delete saved.nodes[0].parent_id;
  const before = JSON.stringify(saved);
  const imported = importDocument(
    JSON.stringify({ collection_id: "same", document: saved }),
    "same"
  );
  const loaded = draftFromSaved(imported);
  assert.deepEqual(
    outline(loaded).map((n) => n.id),
    [id(1), id(3), id(2)]
  );
  assert.equal(previewCollection(loaded).nodes[0].children[0].topic_id, 40);
  const move = moveWithFeedback(loaded, [id(1)], id(2));
  const restored = undoMove(move.document, move.undo);
  assert.deepEqual(
    outline(restored).map((n) => n.id),
    [id(1), id(3), id(2)]
  );
  assert.equal(JSON.stringify(saved), before);
  assert.equal(Object.hasOwn(imported.nodes[0], "parent_id"), false);
  const copied = importDocument(
    JSON.stringify({ collection_id: "same", document: saved }),
    "other",
    (() => {
      let next = 10;
      return () => id(next++);
    })()
  );
  assert.equal(copied.nodes[0].parent_id, null);
  assert.equal(copied.nodes[2].parent_id, copied.nodes[0].id);
});

test("single additions append after sparse root order without mutating imported data", () => {
  for (const position of [2, Number.MAX_SAFE_INTEGER]) {
    const document = sample();
    document.nodes[0].position = position;
    document.nodes[1].position = 0;
    const before = JSON.stringify(document);
    validateDocument(document);
    const next = addNode(document, { kind: "group", label: "Last" }, () =>
      id(4)
    );
    assert.equal(validateDocument(next), next);
    assert.deepEqual(
      outline(next).map((n) => n.id),
      [id(2), id(1), id(3), id(4)]
    );
    assert.equal(JSON.stringify(document), before);
  }
});

test("a delayed saved-version response cannot populate another collection", async () => {
  const a = { id: "a" };
  let current = a;
  let resolve;
  const result = loadSavedVersions(
    a,
    (requestedId) => {
      assert.equal(requestedId, "a");
      return new Promise((done) => {
        resolve = done;
      });
    },
    () => current === a
  );
  current = { id: "b" };
  resolve({ versions: [{ revision: 1 }] });
  assert.equal(await result, null);
});

test("saved versions are bound to their originating collection and positive revision", async () => {
  const record = { id: "a" };
  const versions = await loadSavedVersions(
    record,
    async () => ({ versions: [{ revision: 2, created_at: "retained" }] }),
    () => true
  );
  assert.deepEqual(versions, [
    { collection_id: "a", revision: 2, created_at: "retained" },
  ]);
  assert.equal(savedVersionMatches(record, versions[0]), true);
  assert.equal(savedVersionMatches({ id: "b" }, versions[0]), false);
  assert.equal(
    savedVersionMatches(record, { collection_id: "a", revision: 0 }),
    false
  );
  assert.equal(savedVersionMatches(record, { revision: 2 }), false);
});

test("invalidated same-collection or destroyed-editor history is discarded", async () => {
  let live = true;
  let resolve;
  const result = loadSavedVersions(
    { id: "a" },
    () =>
      new Promise((done) => {
        resolve = done;
      }),
    () => live
  );
  live = false;
  resolve({ versions: [{ revision: 1 }] });
  assert.equal(await result, null);
});

test("saved and restored catalog identity updates directly from the durable response", () => {
  const existing = [
    { id: "a", name: "Old name", enabled: false, revision: 1 },
    { id: "b", name: "Other collection", enabled: true, revision: 4 },
  ];
  const before = JSON.stringify(existing);
  const response = {
    id: "a",
    revision: 3,
    document: { name: "Restored name", enabled: true },
  };
  const catalog = catalogWithRecord(existing, response);
  assert.deepEqual(catalog[0], {
    id: "a",
    name: "Restored name",
    enabled: true,
    revision: 3,
  });
  assert.deepEqual(catalog[1], existing[1]);
  assert.equal(JSON.stringify(existing), before);
  const created = catalogWithRecord(catalog, {
    ...response,
    id: "new",
    revision: 1,
  });
  assert.equal(created.length, 3);
  assert.equal(created.at(-1).id, "new");
  assert.equal(created.at(-1).revision, 1);
});

test("collection Cancel restores an independent saved draft without changing saved data", () => {
  const saved = sample();
  const original = JSON.stringify(saved);
  let draft = moveWithFeedback(draftFromSaved(saved), [id(3)], id(2)).document;
  draft.name = "Unsaved collection name";
  draft.nodes[0].label = "Unsaved label";
  draft = removeBranches(draft, [id(1)]);
  const restored = draftFromSaved(saved);
  assert.deepEqual(restored, saved);
  restored.nodes[0].label = "A later edit";
  restored.category_ids.push(18);
  assert.equal(JSON.stringify(saved), original);
  assert.notDeepEqual(draft, saved);
});

test("cancelling new collection data resets to an independent unpublished empty draft", () => {
  const first = draftFromSaved();
  first.name = "Uncreated collection";
  first.nodes.push({ id: id(9), kind: "group", label: "Uncreated item" });
  const cancelled = draftFromSaved();
  assert.deepEqual(cancelled, freshDocument());
  assert.equal(cancelled.enabled, false);
  assert.equal(cancelled.nodes.length, 0);
  assert.equal(cancelled.category_ids.length, 0);
  assert.equal(first.name, "Uncreated collection");
});
test("bulk moves preserve whole branches, IDs, and outline order", () => {
  const d = sample();
  const moved = moveBranch(d, [id(1), id(3)], id(2));
  assert.equal(moved.nodes.find((n) => n.id === id(1)).parent_id, id(2));
  assert.equal(moved.nodes.find((n) => n.id === id(3)).parent_id, id(1));
  assert.equal(validateDocument(moved), moved);
  assert.equal(d.nodes[0].parent_id, null);
});
test("self/descendant moves fail without modifying draft", () => {
  const d = sample();
  const before = JSON.stringify(d);
  assert.throws(() => moveBranch(d, [id(1)], id(1)), /itself/);
  assert.equal(JSON.stringify(d), before);
});
test("move feedback identifies selected branch roots, destination and unsaved state", () => {
  const document = sample();
  const before = JSON.stringify(document);
  const result = moveWithFeedback(document, [id(1), id(3)], id(2));
  assert.match(result.message, /Moved “A” → B/);
  assert.match(result.message, /including any nested items/);
  assert.match(result.message, /Not saved yet/);
  assert.match(result.message, /Save collection/);
  assert.match(result.message, /Only the navigation order changes/);
  assert.doesNotMatch(result.message, /topics themselves have not moved/);
  assert.doesNotMatch(result.message, /“A \/ Topic 40”/);
  assert.equal(
    result.document.nodes.find((n) => n.id === id(1)).parent_id,
    id(2)
  );
  assert.equal(JSON.stringify(document), before);
});

test("move feedback resolves topic titles, multiple items and nested destinations", () => {
  let document = sample();
  document.name = "Enrolled bill";
  document = addNode(
    document,
    { kind: "group", label: "Child", parent: id(2) },
    () => id(4)
  );
  const result = moveWithFeedback(document, [id(3), id(1)], id(4), {
    40: { title: "Section 40" },
  });
  assert.match(result.message, /Moved “A” → B \/ Child/);
  const topics = moveWithFeedback(document, [id(3), id(4)], null, {
    40: { title: "Section 40" },
  });
  assert.match(
    topics.message,
    /“A \/ Section 40”, “B \/ Child” → Enrolled bill \(top level\)/
  );
});

test("move feedback does not claim success for empty, unchanged or invalid moves", () => {
  const document = sample();
  document.name = "Current collection name";
  assert.equal(moveWithFeedback(document, [], null).document, document);
  assert.match(
    moveWithFeedback(document, [id(99)], null).message,
    /Nothing changed/
  );
  const unchanged = moveWithFeedback(document, [id(3)], id(1));
  assert.equal(unchanged.document, document);
  assert.match(unchanged.message, /Nothing moved/);
  assert.match(
    moveWithFeedback(document, [id(2)], null).message,
    /already at the end of Current collection name \(top level\)/
  );
  assert.throws(() => moveWithFeedback(document, [id(1)], id(1)), /itself/);
  assert.throws(
    () => moveWithFeedback(document, [id(1)], id(99)),
    /Choose a group/
  );
});
test("reorder and remove normalize sibling order and never alter topics", () => {
  const d = sample();
  const moved = moveBranch(d, [id(2)], null, id(1));
  assert.equal(outline(moved)[0].id, id(2));
  const removed = removeBranches(moved, [id(1)]);
  assert.equal(removed.nodes.length, 1);
  assert.equal(removed.nodes[0].position, 0);
  assert.equal(d.nodes.length, 3);
});

test("Undo move restores only placement and preserves edits made before and after it", () => {
  const document = sample();
  document.name = "Earlier unsaved name";
  document.nodes[1].label = "Earlier unsaved label";
  const result = moveWithFeedback(document, [id(1), id(3)], id(2));
  const movedBefore = JSON.stringify(result.document);
  assert.deepEqual(undoMove(result.document, result.undo), document);
  assert.equal(JSON.stringify(result.document), movedBefore);
  let current = {
    ...result.document,
    name: "Later unsaved name",
    landing_topic_id: 99,
  };
  const edit = beginItemEdit(current, id(1));
  edit.node.label = "Later label";
  current = applyItemEdit(current, edit);
  current = addNode(current, { kind: "group", label: "Added later" }, () =>
    id(4)
  );
  current = addNode(
    current,
    { kind: "topic", topicId: 41, parent: id(1) },
    () => id(5)
  );
  const pending = beginItemEdit(current, id(2));
  pending.node.label = "Still in edit panel";
  const before = JSON.stringify(current);
  const restored = undoMove(current, result.undo);
  assert.equal(JSON.stringify(current), before);
  assert.equal(restored.name, "Later unsaved name");
  assert.equal(restored.landing_topic_id, 99);
  assert.equal(restored.nodes.find((n) => n.id === id(1)).label, "Later label");
  assert.equal(
    restored.nodes.find((n) => n.id === id(2)).label,
    "Earlier unsaved label"
  );
  assert.equal(restored.nodes.find((n) => n.id === id(5)).parent_id, id(1));
  assert.equal(restored.nodes.find((n) => n.id === id(4)).label, "Added later");
  assert.equal(pending.node.label, "Still in edit panel");
  assert.equal(validateDocument(restored), restored);
});

test("Undo move restores multiple branches from different sections and keeps descendants", () => {
  let document = sample();
  document = addNode(document, { kind: "group", label: "C" }, () => id(4));
  document = addNode(
    document,
    { kind: "group", label: "Nested", parent: id(1) },
    () => id(5)
  );
  document = addNode(
    document,
    { kind: "topic", topicId: 42, parent: id(4) },
    () => id(6)
  );
  document = addNode(
    document,
    { kind: "topic", topicId: 43, parent: id(5) },
    () => id(7)
  );
  const result = moveWithFeedback(document, [id(7), id(6), id(5)], id(2));
  assert.deepEqual(result.undo.ids, [id(5), id(6)]);
  assert.deepEqual(undoMove(result.document, result.undo), document);
});

test("Undo move restores exact sibling order for moves within the same section", () => {
  let document = sample();
  document = addNode(document, { kind: "group", label: "C" }, () => id(4));
  document = addNode(document, { kind: "group", label: "D" }, () => id(5));
  for (const ids of [[id(1), id(4)], [id(1)], [id(2), id(4)]]) {
    const result = moveWithFeedback(document, ids, null);
    assert.ok(result.undo);
    assert.deepEqual(undoMove(result.document, result.undo), document);
  }
});

test("Undo move preserves later removal, additions and unrelated sibling reordering", () => {
  let document = sample();
  document = addNode(document, { kind: "group", label: "C" }, () => id(4));
  document = addNode(document, { kind: "group", label: "D" }, () => id(5));
  document = addNode(document, { kind: "group", label: "E" }, () => id(6));
  const result = moveWithFeedback(document, [id(2), id(5)], id(1));
  let current = removeBranches(result.document, [id(4)]);
  current = addNode(current, { kind: "group", label: "New" }, () => id(7));
  current = moveBranch(current, [id(6)], null, id(1));
  const restored = undoMove(current, result.undo);
  assert.equal(
    restored.nodes.some((n) => n.id === id(4)),
    false
  );
  assert.deepEqual(
    outline(restored)
      .filter((n) => n.depth === 0 && ![id(2), id(5)].includes(n.id))
      .map((n) => n.id),
    [id(6), id(1), id(7)]
  );
  assert.equal(restored.nodes.find((n) => n.id === id(2)).parent_id, null);
  assert.equal(restored.nodes.find((n) => n.id === id(5)).parent_id, null);
  assert.equal(validateDocument(restored), restored);
});

test("Undo move restores an emptied source without removing newly added entries", () => {
  const document = sample();
  const result = moveWithFeedback(document, [id(3)], id(2));
  const current = addNode(
    result.document,
    { kind: "topic", topicId: 41, parent: id(1) },
    () => id(4)
  );
  const restored = undoMove(current, result.undo);
  assert.deepEqual(
    outline(restored)
      .filter((n) => n.parent_id === id(1))
      .map((n) => n.id),
    [id(3), id(4)]
  );
  assert.equal(validateDocument(restored), restored);
});

test("Undo move refuses missing or conflicting placements without discarding changes", () => {
  const result = moveWithFeedback(sample(), [id(3)], id(2));
  const invalid = [
    removeBranches(result.document, [id(3)]),
    removeBranches(result.document, [id(1)]),
    moveBranch(result.document, [id(3)], null),
  ];
  for (const current of invalid) {
    const before = JSON.stringify(current);
    assert.throws(
      () => undoMove(current, result.undo),
      /No draft changes were discarded/
    );
    assert.equal(JSON.stringify(current), before);
  }
  const groupMove = moveWithFeedback(sample(), [id(3)], id(2));
  let nested = addNode(
    groupMove.document,
    { kind: "group", label: "Inner", parent: id(2) },
    () => id(4)
  );
  const moved = moveWithFeedback(nested, [id(4)], id(1));
  nested = moveBranch(moved.document, [id(2)], id(4));
  assert.throws(() => undoMove(nested, moved.undo), /inside a moved branch/);
  assert.throws(() => undoMove(sample(), null), /no move to undo/);
});

test("Undo is for the last destination move and does not undo an earlier move", () => {
  let document = sample();
  document = addNode(document, { kind: "group", label: "C" }, () => id(4));
  const first = moveWithFeedback(document, [id(3)], id(2));
  const second = moveWithFeedback(first.document, [id(4)], id(1));
  assert.deepEqual(undoMove(second.document, second.undo), first.document);
  assert.equal(moveWithFeedback(second.document, [], null).undo, undefined);
  assert.equal(
    moveWithFeedback(second.document, [id(4)], id(1)).undo,
    undefined
  );
});
test("duplicate topic placement reports a locate/move path", () => {
  assert.throws(
    () => addNode(sample(), { kind: "topic", topicId: 40 }),
    /locate and move/
  );
});
test("same-collection import preserves IDs; new/other collection import regenerates", () => {
  const doc = sample();
  const text = JSON.stringify({ collection_id: "same", document: doc });
  assert.equal(importDocument(text, "same").nodes[0].id, id(1));
  let next = 100;
  const copied = importDocument(text, "other", () => id(next++));
  assert.notEqual(copied.nodes[0].id, id(1));
  assert.equal(copied.nodes[2].parent_id, copied.nodes[0].id);
});
test("invalid import never mutates active draft", () => {
  const doc = sample();
  const before = JSON.stringify(doc);
  assert.throws(() => importDocument('{"document": {"format": 99}}', "same"));
  assert.equal(JSON.stringify(doc), before);
});
test("validator rejects cycles, missing parents, duplicate IDs/order, invalid references and formats", () => {
  const invalid = [
    (d) => {
      d.nodes[0].parent_id = id(1);
    },
    (d) => {
      d.nodes[0].parent_id = id(99);
    },
    (d) => {
      d.nodes[1].id = id(1);
    },
    (d) => {
      d.nodes[1].position = 0;
    },
    (d) => {
      d.nodes[2].topic_id = "https://evil.invalid";
    },
    (d) => {
      d.nodes[0].html = "<script>";
    },
    (d) => {
      d.format = 2;
    },
  ];
  for (const change of invalid) {
    const doc = sample();
    change(doc);
    assert.throws(() => validateDocument(doc));
  }
});
test("labels remain plain strings; custom labels don't replace source titles", () => {
  const d = sample();
  d.nodes[2].label = "<b>not markup</b>";
  validateDocument(d);
  assert.equal(
    outline(d, { 40: { title: "Current title" } })[1].title,
    "<b>not markup</b>"
  );
  d.nodes[2].label = null;
  assert.equal(
    outline(d, { 40: { title: "Renamed title" } })[1].title,
    "Renamed title"
  );
});
test("change summary reports draft mutation instead of publishing it", () => {
  const d = sample();
  const next = removeBranches(d, [id(1)]);
  assert.deepEqual(changeSummary(d, next), {
    added: 0,
    removed: 2,
    changed: 1,
    settings: false,
  });
});

test("pending item edits can be cancelled without changing earlier collection draft work", () => {
  const document = sample();
  document.name = "Earlier unsaved collection name";
  document.nodes[0].label = "Earlier unsaved item label";
  const before = JSON.stringify(document);
  let edit = beginItemEdit(document, id(1));
  assert.equal(itemEditChanged(edit), false);
  edit.node.label = "Pending replacement";
  edit.node.expanded = true;
  assert.equal(itemEditChanged(edit), true);
  assert.equal(JSON.stringify(document), before);
  edit = null;
  assert.equal(itemEditChanged(edit), false);
  assert.equal(JSON.stringify(document), before);
});

test("applying an item edit preserves identity, current structure and unrelated draft changes", () => {
  const original = sample();
  const edit = beginItemEdit(original, id(1));
  edit.node.label = "Edited label";
  edit.node.overview_topic_id = 12;
  let current = moveBranch(original, [id(1)], id(2));
  current = { ...current, name: "Unrelated rename" };
  current = addNode(
    current,
    { kind: "group", label: "Unrelated addition" },
    () => id(4)
  );
  const applied = applyItemEdit(current, edit);
  const node = applied.nodes.find((n) => n.id === id(1));
  assert.equal(node.label, "Edited label");
  assert.equal(node.overview_topic_id, 12);
  assert.equal(node.parent_id, id(2));
  assert.equal(applied.name, "Unrelated rename");
  assert.equal(
    applied.nodes.find((n) => n.id === id(4)).label,
    "Unrelated addition"
  );
  assert.equal(current.nodes.find((n) => n.id === id(1)).label, "A");
  assert.equal(validateDocument(applied), applied);
});

test("new group stays outside the draft until Apply and cancellation leaves no entry", () => {
  const document = sample();
  const before = JSON.stringify(document);
  let edit = beginItemAdd(
    document,
    { kind: "group", label: "Pending group" },
    () => id(4)
  );
  assert.equal(itemEditChanged(edit), true);
  assert.equal(
    document.nodes.some((n) => n.id === id(4)),
    false
  );
  edit = null;
  assert.equal(JSON.stringify(document), before);
  edit = beginItemAdd(document, { kind: "group", label: "Kept group" }, () =>
    id(4)
  );
  const current = addNode(
    document,
    { kind: "group", label: "Another change" },
    () => id(5)
  );
  const applied = applyItemEdit(current, edit);
  assert.equal(applied.nodes.find((n) => n.id === id(4)).position, 3);
  assert.equal(
    applied.nodes.find((n) => n.id === id(5)).label,
    "Another change"
  );
  assert.equal(validateDocument(applied), applied);
});

test("new topic is cancellable and Apply rechecks duplicates without partial changes", () => {
  const document = sample();
  const before = JSON.stringify(document);
  const edit = beginItemAdd(
    document,
    { kind: "topic", topicId: 41, parent: id(2) },
    () => id(4)
  );
  assert.equal(JSON.stringify(document), before);
  const applied = applyItemEdit(document, edit);
  assert.equal(applied.nodes.find((n) => n.id === id(4)).topic_id, 41);
  const duplicate = addNode(document, { kind: "topic", topicId: 41 }, () =>
    id(5)
  );
  const duplicateBefore = JSON.stringify(duplicate);
  assert.throws(
    () => applyItemEdit(duplicate, edit),
    /already in the collection/
  );
  assert.equal(JSON.stringify(duplicate), duplicateBefore);
  assert.equal(JSON.stringify(document), before);
});

test("item Apply keeps explicit collapsed choices and blank topic labels", () => {
  const document = sample();
  document.nodes[0].expanded = true;
  document.nodes[2].label = "Custom topic label";
  const group = beginItemEdit(document, id(1));
  group.node.expanded = false;
  const changedGroup = applyItemEdit(document, group);
  assert.equal(changedGroup.nodes[0].expanded, false);
  const topic = beginItemEdit(changedGroup, id(3));
  topic.node.label = null;
  const changedTopic = applyItemEdit(changedGroup, topic);
  assert.equal(changedTopic.nodes[2].label, null);
  assert.equal(changedTopic.nodes[2].topic_id, 40);
  assert.equal(
    outline(changedTopic, { 40: { title: "Current title" } })[1].title,
    "Current title"
  );
  assert.equal(validateDocument(changedTopic), changedTopic);
});

test("item Apply refuses removed targets or destinations and keeps other draft work", () => {
  const document = sample();
  const edit = beginItemEdit(document, id(1));
  edit.node.label = "Pending";
  const removed = removeBranches(document, [id(1)]);
  assert.throws(() => applyItemEdit(removed, edit), /no longer in the draft/);
  const add = beginItemAdd(
    document,
    { kind: "group", label: "Pending child", parent: id(1) },
    () => id(4)
  );
  assert.throws(() => applyItemEdit(removed, add), /existing group/);
  assert.deepEqual(
    removed.nodes.map((n) => n.id),
    [id(2)]
  );
});
