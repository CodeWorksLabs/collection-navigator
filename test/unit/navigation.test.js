import assert from "node:assert/strict";
import test from "node:test";
import {
  collectionReturnTarget,
  collectionUrl,
  CollectionView,
  pageContext,
  restoreCollectionDefaults,
} from "../../assets/javascripts/discourse/lib/collection-navigation.js";

function collection(mode = "top_level") {
  return {
    id: "a",
    initial_expansion: mode,
    nodes: [
      {
        id: "title",
        kind: "group",
        label: "Title I",
        children: [
          {
            id: "part",
            kind: "group",
            label: "Part A",
            children: [
              {
                id: "topic",
                kind: "topic",
                label: "Long topic",
                topic_id: 42,
                url: "/t/topic/42",
              },
            ],
          },
        ],
      },
      {
        id: "other",
        kind: "group",
        label: "Other branch",
        children: [
          {
            id: "other-topic",
            kind: "topic",
            label: "Another topic",
            topic_id: 43,
            url: "/t/43",
          },
        ],
      },
    ],
  };
}
function storage() {
  const values = new Map();
  return {
    values,
    getItem: (k) => values.get(k),
    setItem: (k, v) => values.set(k, v),
    removeItem: (k) => values.delete(k),
  };
}
test("top-level defaults leave groups closed; expanded opens all; collapsed closes heading", () => {
  assert.deepEqual(
    new CollectionView(collection()).rows().map((r) => r.id),
    ["title", "other"]
  );
  assert.equal(new CollectionView(collection("expanded")).rows().length, 5);
  assert.equal(new CollectionView(collection("collapsed")).rootOpen(), false);
});
test("active reveal never writes choices, explicit close lasts for the current topic only", () => {
  const saved = storage();
  const view = new CollectionView(collection(), { storage: saved });
  view.setTopic(42);
  assert.equal(
    view.rows().some((r) => r.active && r.id === "topic"),
    true
  );
  assert.equal(saved.values.size, 0);
  view.toggle("title", true);
  assert.equal(
    view.rows().some((r) => r.id === "topic"),
    false
  );
  view.setTopic(43);
  view.setTopic(42);
  assert.equal(
    view.rows().some((r) => r.id === "topic"),
    true
  );
  assert.equal(view.choices.title, false);
  view.setTopic(null);
  assert.equal(
    view.rows().some((r) => r.id === "topic"),
    false
  );
});
test("filter reveal preserves saved/default/active states and ancestor context", () => {
  const view = new CollectionView(collection());
  view.setTopic(42);
  view.toggle("title", true);
  const before = JSON.stringify(view.choices);
  assert.deepEqual(
    view.rows("Long topic").map((r) => r.id),
    ["title", "part", "topic"]
  );
  assert.equal(JSON.stringify(view.choices), before);
  assert.deepEqual(
    view.rows("").map((r) => r.id),
    ["title", "other"]
  );
});
test("manual choices survive rename, move, operator default changes, and reader isolation", () => {
  const saved = storage();
  const first = new CollectionView(collection(), { storage: saved, reader: 1 });
  first.toggle("title", false);
  const changed = collection("collapsed");
  changed.nodes[0].label = "Renamed";
  changed.nodes[0].children.reverse();
  const again = new CollectionView(changed, { storage: saved, reader: 1 });
  assert.equal(again.choices.title, true);
  assert.equal(
    new CollectionView(changed, { storage: saved, reader: 2 }).choices.title,
    undefined
  );
  assert.equal(
    new CollectionView({ ...changed, id: "b" }, { storage: saved, reader: 1 })
      .choices.title,
    undefined
  );
});
test("reset only deletes current collection preference; all are explicit saved actions", () => {
  const saved = storage();
  saved.setItem("unrelated", "keep");
  const view = new CollectionView(collection(), { storage: saved });
  view.all(false);
  assert.equal(view.rootOpen(), true);
  assert.equal(view.rows().length, 2);
  view.all(true);
  assert.equal(view.rows().length, 5);
  view.reset();
  assert.equal(saved.getItem("unrelated"), "keep");
  assert.equal(view.rows().length, 2);
});

test("restore defaults uses the current saved definition, not the old tab snapshot", async () => {
  const saved = storage();
  const stale = new CollectionView(collection("top_level"), { storage: saved });
  stale.all(false);
  // An administrator has since saved Expanded; the open tab still has Top-level.
  let loads = 0;
  const current = await restoreCollectionDefaults(stale, async () => {
    loads++;
    return new CollectionView(collection("expanded"), { storage: saved });
  });
  assert.equal(loads, 1);
  assert.equal(current.collection.initial_expansion, "expanded");
  assert.equal(current.rows().length, 5);
  assert.deepEqual(current.choices, {});
  assert.equal(saved.getItem(current.key), undefined);
  assert.equal(stale.collection.initial_expansion, "top_level");
});

test("restore defaults never clears a different reader or collection or a failed refresh", async () => {
  const saved = storage();
  const original = new CollectionView(collection(), {
    storage: saved,
    reader: 1,
  });
  original.all(false);
  const otherReader = new CollectionView(collection(), {
    storage: saved,
    reader: 2,
  });
  otherReader.all(true);
  const otherCollection = new CollectionView(
    { ...collection(), id: "b" },
    { storage: saved, reader: 1 }
  );
  otherCollection.all(true);
  const before = [...saved.values.entries()];
  for (const result of [null, otherReader, otherCollection]) {
    assert.equal(
      await restoreCollectionDefaults(original, async () => result),
      null
    );
    assert.deepEqual([...saved.values.entries()], before);
  }
  await assert.rejects(
    restoreCollectionDefaults(original, async () => {
      throw new Error("Network unavailable");
    }),
    /Network unavailable/
  );
  assert.deepEqual([...saved.values.entries()], before);
});
test("preview and unavailable storage do not promise persistence", () => {
  const saved = storage();
  const view = new CollectionView(collection(), {
    storage: saved,
    preview: true,
  });
  view.all(true);
  view.reset();
  assert.equal(saved.values.size, 0);
  const failing = new CollectionView(collection(), {
    storage: {
      getItem() {
        throw Error();
      },
    },
  });
  failing.all(true);
  assert.equal(failing.persistent, false);
  assert.equal(failing.rows().length, 5);
});
test("group overview can be current; unlinked topics never fabricate an active item", () => {
  const c = collection();
  c.nodes[0].topic_id = 50;
  const view = new CollectionView(c);
  view.setTopic(50);
  assert.equal(view.rows()[0].active, true);
  view.setTopic(999);
  assert.deepEqual(view.activePath, []);
});
test("group-specific defaults override general defaults; deleted IDs cannot inherit", () => {
  const c = collection("expanded");
  c.nodes[0].expanded = false;
  const view = new CollectionView(c);
  assert.equal(view.rows()[0].open, false);
  view.toggle("title", false);
  c.nodes[0].id = "new-title";
  assert.equal(view.rows()[0].open, false);
});
test("topic identity handles slug changes, raw IDs, post suffixes and history URLs", () => {
  for (const url of ["/t/old/42", "/t/new/42/8", "/t/42", "/t/42/8?foo=bar"]) {
    assert.deepEqual(pageContext(url), { topic_id: 42 });
  }
  assert.deepEqual(pageContext("/c/law/17/l/latest"), { category_id: 17 });
  for (const url of ["/admin", "/u/me", "/chat/c/test/5", "/latest"]) {
    assert.equal(pageContext(url), null);
  }
});
test("recorded Repeal scale fits state engine without mounting collapsed descendants", () => {
  const c = {
    id: "repeal",
    initial_expansion: "top_level",
    nodes: Array.from({ length: 75 }, (_, i) => ({
      id: `g${i}`,
      kind: "group",
      label: `Part ${i}`,
      children: Array.from({ length: 5 }, (_child, j) => ({
        id: `t${i}-${j}`,
        kind: "topic",
        label: `Section ${i}-${j}`,
        topic_id: 100 + i * 5 + j,
      })),
    })),
  };
  const view = new CollectionView(c);
  assert.equal(view.rows().length, 75);
  view.setTopic(102);
  assert.equal(view.rows().length, 80);
  assert.equal(view.rows("Section 10-1").length, 2);
});

test("collection identity survives topic history URLs without changing their topic identity", () => {
  const url = collectionUrl(
    "/t/a/42/8?other=value#post_8",
    "selected-collection"
  );
  assert.equal(
    url,
    "/t/a/42/8?other=value&collection=selected-collection#post_8"
  );
  assert.deepEqual(pageContext(url), {
    collection_id: "selected-collection",
    topic_id: 42,
  });
  assert.equal(collectionUrl(null, "selected"), null);
});

test("return destination keeps the overview and collection context outside Latest", () => {
  const target = collectionReturnTarget(
    { id: "enrolled", name: "Enrolled bill", landing_url: "/t/overview/12" },
    7
  );
  assert.deepEqual(target, {
    id: "enrolled",
    name: "Enrolled bill",
    url: "/t/overview/12?collection=enrolled",
    reader: 7,
  });
  assert.equal(pageContext("/latest"), null);
  assert.deepEqual(pageContext(target.url), {
    collection_id: "enrolled",
    topic_id: 12,
  });
  assert.equal(collectionReturnTarget(null), null);
  for (const landing_url of [
    "/latest",
    "https://elsewhere.test/t/overview/12",
    "mailto:reader@example.test",
    "http://[",
  ]) {
    assert.equal(
      collectionReturnTarget({ id: "a", name: "A", landing_url }),
      null
    );
  }
});

test("collapse groups leaves controls available and saves branch choices without touching other readers", () => {
  const saved = storage();
  const view = new CollectionView(collection("expanded"), {
    storage: saved,
    reader: 1,
  });
  view.setTopic(42);
  view.all(false);
  assert.equal(view.rootOpen(), true);
  assert.deepEqual(
    view.rows().map((row) => [row.id, row.open]),
    [
      ["title", false],
      ["other", false],
    ]
  );
  const reloaded = new CollectionView(collection("expanded"), {
    storage: saved,
    reader: 1,
  });
  assert.equal(reloaded.rootOpen(), true);
  assert.equal(reloaded.rows().length, 2);
  assert.equal(
    new CollectionView(collection("expanded"), {
      storage: saved,
      reader: 2,
    }).rows().length,
    5
  );
  view.reset();
  assert.equal(view.rows().length, 5);
});
