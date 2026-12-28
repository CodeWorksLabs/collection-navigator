import assert from "node:assert/strict";
import test from "node:test";
import {
  addNode,
  addTopicBatch,
  beginItemEdit,
  draftFromSaved,
  freshDocument,
  moveWithFeedback,
  ordered,
  undoMove,
} from "../../assets/javascripts/discourse/lib/collection-editor.js";
import {
  LIMITS,
  validateDocument,
} from "../../assets/javascripts/discourse/lib/collection-validation.js";

const id = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
function sample() {
  let document = {
    ...freshDocument(),
    name: "Law as Amended",
    category_ids: [17],
    landing_topic_id: 432,
  };
  document = addNode(document, { kind: "group", label: "Title I" }, () =>
    id(1)
  );
  document = addNode(document, { kind: "group", label: "Title II" }, () =>
    id(2)
  );
  return addNode(document, { kind: "topic", topicId: 433, parent: id(1) }, () =>
    id(3)
  );
}

test("batch adds selected topic links to the chosen section in selection order, without mutating the draft", () => {
  const document = sample();
  const before = JSON.stringify(document);
  let next = 10;
  const result = addTopicBatch(
    document,
    [{ id: 435 }, { id: 434 }],
    id(1),
    () => id(next++)
  );
  assert.deepEqual(
    ordered(result.document.nodes, id(1)).map((n) => n.topic_id),
    [433, 435, 434]
  );
  assert.deepEqual(
    result.added.map((t) => t.id),
    [435, 434]
  );
  assert.equal(result.skipped.length, 0);
  assert.equal(JSON.stringify(document), before);
  assert.equal(validateDocument(result.document), result.document);
});

test("batch skips existing entries and deduplicates selection without changing existing labels", () => {
  const document = sample();
  document.nodes[2].label = "Keep this custom label";
  const result = addTopicBatch(
    document,
    [{ id: 433 }, { id: 434 }, { id: 434 }],
    id(2),
    () => id(4)
  );
  assert.deepEqual(
    result.added.map((t) => t.id),
    [434]
  );
  assert.deepEqual(
    result.skipped.map((t) => t.id),
    [433]
  );
  assert.equal(result.document.nodes[2].label, "Keep this custom label");
  assert.equal(result.document.nodes[2].parent_id, id(1));
  assert.equal(result.document.nodes.length, document.nodes.length + 1);
});

test("batch source categories and topic metadata never change display contexts or topic fields", () => {
  const document = sample();
  const result = addTopicBatch(
    document,
    [
      {
        id: 434,
        title: "External category title",
        category_id: 18,
        visible: true,
        html: "not navigation",
      },
    ],
    null,
    () => id(4)
  );
  assert.deepEqual(result.document.category_ids, [17]);
  assert.deepEqual(result.document.topic_ids, []);
  assert.deepEqual(result.document.nodes.at(-1), {
    id: id(4),
    parent_id: null,
    position: 2,
    kind: "topic",
    topic_id: 434,
    label: null,
  });
  assert.equal(result.document.enabled, false);
});

test("all-duplicate batch leaves the same draft and does not allocate identities", () => {
  const document = sample();
  const result = addTopicBatch(document, [{ id: 433 }], id(2), () => {
    throw new Error("should not allocate");
  });
  assert.equal(result.document, document);
  assert.equal(result.added.length, 0);
  assert.equal(result.skipped.length, 1);
});

test("invalid IDs, empty selection, missing destination and identity collisions are atomic", () => {
  const document = sample();
  const before = JSON.stringify(document);
  for (const topics of [
    [],
    [{ id: 0 }],
    [{ id: "434" }],
    [{ id: 434 }, { id: -1 }],
  ]) {
    assert.throws(() => addTopicBatch(document, topics, id(1)));
    assert.equal(JSON.stringify(document), before);
  }
  assert.throws(
    () => addTopicBatch(document, [{ id: 434 }], id(99)),
    /existing destination/
  );
  assert.throws(
    () => addTopicBatch(document, [{ id: 434 }], id(3)),
    /existing destination/
  );
  assert.throws(
    () => addTopicBatch(document, [{ id: 434 }], null, () => id(1)),
    /identity conflicts/
  );
  assert.throws(
    () =>
      addTopicBatch(document, [{ id: 434 }, { id: 435 }], null, () => id(4)),
    /identity conflicts/
  );
  assert.equal(JSON.stringify(document), before);
});

test("oversized batch fails before generating any entries rather than partially adding", () => {
  const document = {
    ...freshDocument(),
    nodes: Array.from({ length: LIMITS.nodes - 1 }, (_, i) => ({
      id: id(i + 1),
      parent_id: null,
      position: i,
      kind: "group",
      label: `Section ${i}`,
    })),
  };
  const before = JSON.stringify(document);
  let generated = false;
  assert.throws(
    () =>
      addTopicBatch(document, [{ id: 1 }, { id: 2 }], null, () => {
        generated = true;
        return id(10001);
      }),
    /Nothing was added/
  );
  assert.equal(generated, false);
  assert.equal(JSON.stringify(document), before);
});

test("Undo move keeps later batch additions, collection edits and unfinished item edits", () => {
  const document = sample();
  const move = moveWithFeedback(document, [id(1)], id(2));
  const pending = beginItemEdit(move.document, id(3));
  pending.node.label = "Unfinished panel";
  const result = addTopicBatch(
    move.document,
    [{ id: 434 }, { id: 435 }],
    id(1),
    (() => {
      let next = 4;
      return () => id(next++);
    })()
  );
  result.document.name = "Other unsaved edit";
  const restored = undoMove(result.document, move.undo);
  assert.equal(restored.nodes.find((n) => n.id === id(1)).parent_id, null);
  assert.deepEqual(
    ordered(restored.nodes, id(1)).map((n) => n.topic_id),
    [433, 434, 435]
  );
  assert.equal(restored.name, "Other unsaved edit");
  assert.equal(pending.node.label, "Unfinished panel");
  assert.equal(validateDocument(restored), restored);
});

test("whole-draft Cancel drops batch additions and restores saved data independently", () => {
  const saved = sample();
  const result = addTopicBatch(draftFromSaved(saved), [{ id: 434 }], null, () =>
    id(4)
  );
  result.document.name = "Unsaved name";
  const cancelled = draftFromSaved(saved);
  assert.deepEqual(cancelled, saved);
  assert.equal(
    cancelled.nodes.some((n) => n.topic_id === 434),
    false
  );
  cancelled.nodes[0].label = "Later edit";
  assert.equal(saved.nodes[0].label, "Title I");
});

test("batch additions append after sparse nested order and preserve Cancel and Undo", () => {
  const saved = sample();
  saved.nodes[2].position = 100;
  const before = JSON.stringify(saved);
  const move = moveWithFeedback(saved, [id(1)], id(2));
  move.document.nodes.find((n) => n.id === id(3)).position = 100;
  let next = 4;
  const result = addTopicBatch(
    move.document,
    [{ id: 434 }, { id: 435 }],
    id(1),
    () => id(next++)
  );
  assert.equal(validateDocument(result.document), result.document);
  assert.deepEqual(
    ordered(result.document.nodes, id(1)).map((n) => n.topic_id),
    [433, 434, 435]
  );
  const restored = undoMove(result.document, move.undo);
  assert.deepEqual(
    ordered(restored.nodes, id(1)).map((n) => n.topic_id),
    [433, 434, 435]
  );
  assert.equal(JSON.stringify(saved), before);
  assert.deepEqual(draftFromSaved(saved), saved);
});
