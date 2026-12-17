import assert from "node:assert/strict";
import test from "node:test";
import {
  addNode,
  changeSummary,
  freshDocument,
  moveBranch,
  outline,
  removeBranches,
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
test("reorder and remove normalize sibling order and never alter topics", () => {
  const d = sample();
  const moved = moveBranch(d, [id(2)], null, id(1));
  assert.equal(outline(moved)[0].id, id(2));
  const removed = removeBranches(moved, [id(1)]);
  assert.equal(removed.nodes.length, 1);
  assert.equal(removed.nodes[0].position, 0);
  assert.equal(d.nodes.length, 3);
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
