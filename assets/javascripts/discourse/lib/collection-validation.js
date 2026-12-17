export const LIMITS = Object.freeze({
  bytes: 4194304,
  nodes: 10000,
  depth: 64,
  label: 500,
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOC_KEYS = new Set([
  "format",
  "name",
  "enabled",
  "category_ids",
  "topic_ids",
  "landing_topic_id",
  "initial_expansion",
  "nodes",
]);
const NODE_KEYS = new Set([
  "id",
  "parent_id",
  "position",
  "kind",
  "label",
  "topic_id",
  "overview_topic_id",
  "expanded",
]);
const positive = (n) => Number.isSafeInteger(n) && n > 0;
function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}
function label(value, required = false) {
  assert(
    (!required && value == null) ||
      (typeof value === "string" &&
        [...value].length <= LIMITS.label &&
        !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value) &&
        (!required || value.trim())),
    "Labels must be plain text, at most 500 characters; names and group labels are required."
  );
}
export function validateDocument(document) {
  assert(
    document && typeof document === "object" && !Array.isArray(document),
    "Expected a collection document."
  );
  assert(
    new TextEncoder().encode(JSON.stringify(document)).length <= LIMITS.bytes,
    "Document exceeds 4 MiB."
  );
  assert(
    Object.keys(document).every((k) => DOC_KEYS.has(k)),
    "Unknown document fields."
  );
  assert(document.format === 1, "Unsupported document format.");
  label(document.name, true);
  assert(
    typeof document.enabled === "boolean",
    "Enabled must be true or false."
  );
  for (const ids of [document.category_ids, document.topic_ids]) {
    assert(
      Array.isArray(ids) &&
        ids.length <= LIMITS.nodes &&
        new Set(ids).size === ids.length &&
        ids.every(positive),
      "Contexts must be unique positive integer IDs."
    );
  }
  assert(positive(document.landing_topic_id), "Choose a landing topic.");
  assert(
    ["expanded", "top_level", "collapsed"].includes(document.initial_expansion),
    "Unknown initial expansion."
  );
  assert(
    Array.isArray(document.nodes) && document.nodes.length <= LIMITS.nodes,
    "Collections support up to 10,000 items."
  );
  const byId = new Map();
  const topics = new Set();
  const slots = new Set();
  for (const n of document.nodes) {
    assert(
      n &&
        typeof n === "object" &&
        !Array.isArray(n) &&
        Object.keys(n).every((k) => NODE_KEYS.has(k)),
      "Invalid item fields."
    );
    assert(
      typeof n.id === "string" && UUID.test(n.id) && !byId.has(n.id),
      "Invalid or duplicate item identity."
    );
    byId.set(n.id, n);
    assert(["group", "topic"].includes(n.kind), "Unknown item kind.");
    label(n.label, n.kind === "group");
    assert(
      n.parent_id == null ||
        (typeof n.parent_id === "string" && UUID.test(n.parent_id)),
      "Invalid parent."
    );
    assert(
      Number.isSafeInteger(n.position) && n.position >= 0,
      "Invalid item order."
    );
    const slot = `${n.parent_id || "root"}:${n.position}`;
    assert(!slots.has(slot), "Duplicate sibling position.");
    slots.add(slot);
    assert(
      n.expanded == null || typeof n.expanded === "boolean",
      "Invalid group default."
    );
    if (n.kind === "topic") {
      assert(
        positive(n.topic_id) && !topics.has(n.topic_id),
        "Invalid or duplicate topic. Locate and move its existing entry."
      );
      topics.add(n.topic_id);
      assert(
        n.overview_topic_id == null,
        "A topic cannot have a separate overview."
      );
    } else {
      assert(
        n.topic_id == null &&
          (n.overview_topic_id == null || positive(n.overview_topic_id)),
        "Invalid group overview."
      );
    }
  }
  for (const n of document.nodes) {
    const seen = new Set([n.id]);
    let parent = n.parent_id;
    let depth = 1;
    while (parent) {
      assert(!seen.has(parent), "Circular branch.");
      seen.add(parent);
      const p = byId.get(parent);
      assert(p?.kind === "group", "Missing parent or parent is not a group.");
      assert(++depth <= LIMITS.depth, "Branch exceeds 64 levels.");
      parent = p.parent_id;
    }
  }
  return document;
}

export function importDocument(
  text,
  currentId,
  uuid = () => crypto.randomUUID()
) {
  assert(
    new TextEncoder().encode(text).length <= LIMITS.bytes + 65536,
    "Import exceeds the file-size limit."
  );
  const value = JSON.parse(text);
  const document = validateDocument(value.document || value);
  if (!currentId || value.collection_id !== currentId) {
    const ids = new Map(document.nodes.map((n) => [n.id, uuid()]));
    document.nodes = document.nodes.map((n) => ({
      ...n,
      id: ids.get(n.id),
      parent_id: n.parent_id ? ids.get(n.parent_id) : null,
    }));
  }
  return document;
}
