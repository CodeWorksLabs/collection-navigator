import { importDocument, LIMITS } from "./collection-validation.js";

export class DraftImporter {
  generation = 0;

  constructor(editor) {
    this.editor = editor;
  }

  invalidate() {
    this.generation++;
  }

  dispose() {
    this.invalidate();
    this.editor = null;
  }

  async run(file, { confirm, apply, onError }) {
    const generation = ++this.generation;
    const editor = this.editor;
    if (!editor) {
      return false;
    }
    const record = editor.record;
    const draft = editor.draft;
    const isCurrent = () =>
      this.editor === editor &&
      generation === this.generation &&
      !editor.isDestroying &&
      !editor.isDestroyed &&
      !editor.busy &&
      editor.record === record &&
      editor.draft === draft;
    let document;
    try {
      if (!file || !isCurrent()) {
        return false;
      }
      if (file.size > LIMITS.bytes + 65536) {
        throw new Error("Import exceeds the file-size limit.");
      }
      const text = await file.text();
      if (!isCurrent()) {
        return false;
      }
      document = importDocument(text, record?.id);
      if (!(await confirm(changeSummary(draft, document)))) {
        return false;
      }
    } catch (error) {
      if (isCurrent()) {
        onError(error);
      }
      return false;
    }
    if (!isCurrent()) {
      return false;
    }
    apply(document);
    return true;
  }
}

export function freshDocument() {
  return {
    format: 1,
    name: "New collection",
    enabled: false,
    category_ids: [],
    topic_ids: [],
    landing_topic_id: null,
    initial_expansion: "top_level",
    nodes: [],
  };
}

export function draftFromSaved(savedDocument) {
  return savedDocument
    ? JSON.parse(JSON.stringify(savedDocument))
    : freshDocument();
}

export function ordered(nodes, parent = null) {
  return nodes
    .filter((n) => (n.parent_id ?? null) === parent)
    .sort((a, b) => a.position - b.position);
}

function childIndex(nodes) {
  const children = new Map();
  nodes.forEach((n) => {
    const parent = n.parent_id ?? null;
    const siblings = children.get(parent) || [];
    siblings.push(n);
    children.set(parent, siblings);
  });
  children.forEach((siblings) =>
    siblings.sort((a, b) => a.position - b.position)
  );
  return children;
}

function normalizeOrder(document) {
  const nodes = document.nodes.map((node) => ({ ...node }));
  childIndex(nodes).forEach((siblings) =>
    siblings.forEach((node, position) => {
      node.position = position;
    })
  );
  return { ...document, nodes };
}

export function catalogWithRecord(catalog, record) {
  const entry = {
    id: record.id,
    name: record.document.name,
    enabled: record.document.enabled,
    revision: record.revision,
  };
  return catalog.some((item) => item.id === record.id)
    ? catalog.map((item) => (item.id === record.id ? entry : item))
    : [...catalog, entry];
}

export async function loadSavedVersions(record, fetchVersions, isCurrent) {
  const data = await fetchVersions(record.id);
  return isCurrent()
    ? data.versions.map((version) => ({ ...version, collection_id: record.id }))
    : null;
}

export function savedVersionMatches(record, version) {
  return Boolean(
    record &&
    version?.collection_id === record.id &&
    Number.isSafeInteger(version.revision) &&
    version.revision > 0
  );
}

export function descendants(nodes, id) {
  const found = new Set();
  const children = childIndex(nodes);
  const walk = (parent) =>
    (children.get(parent) || []).forEach((n) => {
      found.add(n.id);
      walk(n.id);
    });
  walk(id);
  return found;
}

export function outline(document, references = {}) {
  const result = [];
  const children = childIndex(document.nodes);
  const walk = (parent, depth, path = []) =>
    (children.get(parent) || []).forEach((n) => {
      result.push({
        ...n,
        depth,
        pathLabel: [
          ...path,
          n.label || references[n.topic_id]?.title || `Topic ${n.topic_id}`,
        ].join(" / "),
        title:
          n.label || references[n.topic_id]?.title || `Topic ${n.topic_id}`,
        unavailable: Boolean(
          (n.topic_id || n.overview_topic_id) &&
          !references[n.topic_id || n.overview_topic_id]
        ),
        unlisted:
          references[n.topic_id || n.overview_topic_id]?.visible === false,
      });
      walk(n.id, depth + 1, [
        ...path,
        n.label || references[n.topic_id]?.title || `Topic ${n.topic_id}`,
      ]);
    });
  walk(null, 0);
  return result;
}

function branchRoots(nodes, ids) {
  const selected = new Set(ids);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return nodes.filter((n) => {
    if (!selected.has(n.id)) {
      return false;
    }
    for (let p = n.parent_id; p; p = byId.get(p)?.parent_id) {
      if (selected.has(p)) {
        return false;
      }
    }
    return true;
  });
}

export function moveBranch(document, ids, parent = null, before = null) {
  const nodes = document.nodes.map((n) => ({ ...n }));
  const roots = branchRoots(nodes, ids);
  if (parent && !nodes.some((n) => n.id === parent && n.kind === "group")) {
    throw new Error("Choose a group or collection root.");
  }
  if (
    roots.some((n) => n.id === parent || descendants(nodes, n.id).has(parent))
  ) {
    throw new Error("A branch cannot move into itself.");
  }
  const rootIds = new Set(roots.map((n) => n.id));
  if (before && rootIds.has(before)) {
    return document;
  }
  const destination = ordered(nodes, parent).filter((n) => !rootIds.has(n.id));
  const at = before
    ? destination.findIndex((n) => n.id === before)
    : destination.length;
  if (at < 0) {
    throw new Error("Move destination no longer exists.");
  }
  // Preserve current outline order, not click/selection order.
  const rank = new Map(outline(document).map((n, i) => [n.id, i]));
  roots.sort((a, b) => rank.get(a.id) - rank.get(b.id));
  roots.forEach((n) => {
    n.parent_id = parent;
  });
  destination.splice(at, 0, ...roots);
  destination.forEach((n, i) => {
    n.position = i;
  });
  const parents = new Set(nodes.map((n) => n.parent_id ?? null));
  for (const p of parents) {
    if (p !== parent) {
      ordered(nodes, p).forEach((n, i) => {
        n.position = i;
      });
    }
  }
  return { ...document, nodes };
}

export function moveWithFeedback(
  document,
  ids,
  parent = null,
  references = {}
) {
  const roots = new Set(branchRoots(document.nodes, ids).map((n) => n.id));
  if (!roots.size) {
    return {
      document,
      message: "Select navigation items to move. Nothing changed.",
    };
  }
  const rows = outline(document, references);
  const destination = parent
    ? rows.find((n) => n.id === parent)?.pathLabel
    : `${document.name} (top level)`;
  const next = moveBranch(document, ids, parent);
  if (JSON.stringify(next) === JSON.stringify(document)) {
    return {
      document,
      message: `Nothing moved: the selected navigation items are already at the end of ${destination}.`,
    };
  }
  const labels = rows
    .filter((n) => roots.has(n.id))
    .map((n) => `“${n.pathLabel}”`)
    .join(", ");
  const children = childIndex(document.nodes);
  const moved = rows.filter((n) => roots.has(n.id));
  return {
    document: next,
    message: `Moved ${labels} → ${destination}, including any nested items. Not saved yet — choose Save collection to keep this navigation change. Only the navigation order changes.`,
    undo: {
      ids: moved.map((n) => n.id),
      destination: parent,
      sources: [...new Set(moved.map((n) => n.parent_id ?? null))].map(
        (parentId) => ({
          parent_id: parentId,
          order: (children.get(parentId) || []).map((n) => n.id),
        })
      ),
    },
  };
}

export function undoMove(document, undo) {
  if (!undo?.ids.length) {
    throw new Error("There is no move to undo.");
  }
  const nodes = document.nodes.map((n) => ({ ...n }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const roots = new Set(undo.ids);
  if (
    undo.ids.some(
      (id) =>
        !byId.has(id) || (byId.get(id).parent_id ?? null) !== undo.destination
    )
  ) {
    throw new Error(
      "The moved entries were removed or moved again. No draft changes were discarded."
    );
  }
  for (const source of undo.sources) {
    if (source.parent_id && byId.get(source.parent_id)?.kind !== "group") {
      throw new Error(
        "The original section was removed. No draft changes were discarded."
      );
    }
    for (
      let parent = source.parent_id;
      parent;
      parent = byId.get(parent)?.parent_id
    ) {
      if (roots.has(parent)) {
        throw new Error(
          "The original section is now inside a moved branch. No draft changes were discarded."
        );
      }
    }
  }
  const children = childIndex(nodes);
  children.set(
    undo.destination,
    (children.get(undo.destination) || []).filter((n) => !roots.has(n.id))
  );
  for (const source of undo.sources) {
    const siblings = children.get(source.parent_id) || [];
    const available = new Set(siblings.map((n) => n.id));
    const before = new Map();
    let pending = [];
    let lastAnchor = null;
    for (const id of source.order) {
      if (roots.has(id)) {
        const node = byId.get(id);
        node.parent_id = source.parent_id;
        pending.push(node);
      } else if (available.has(id)) {
        before.set(id, pending);
        pending = [];
        lastAnchor = id;
      }
    }
    const restored = lastAnchor ? [] : [...pending];
    for (const node of siblings) {
      restored.push(...(before.get(node.id) || []), node);
      if (node.id === lastAnchor) {
        restored.push(...pending);
      }
    }
    children.set(source.parent_id, restored);
  }
  for (const parent of new Set([
    undo.destination,
    ...undo.sources.map((s) => s.parent_id),
  ])) {
    (children.get(parent) || []).forEach((n, position) => {
      n.position = position;
    });
  }
  return { ...document, nodes };
}

export function addNode(
  document,
  { kind, label = "", topicId = null, parent = null },
  uuid = () => crypto.randomUUID()
) {
  if (document.nodes.length >= 10000) {
    throw new Error("Collection item limit reached. No entries were added.");
  }
  if (
    parent &&
    !document.nodes.some((n) => n.id === parent && n.kind === "group")
  ) {
    throw new Error("Choose an existing group or the collection root.");
  }
  if (
    topicId &&
    document.nodes.some((n) => n.kind === "topic" && n.topic_id === topicId)
  ) {
    throw new Error(
      "This topic is already in the collection. Use Find to locate and move it."
    );
  }
  document = normalizeOrder(document);
  const node = {
    id: uuid(),
    parent_id: parent,
    position: ordered(document.nodes, parent).length,
    kind,
    label: label || null,
  };
  if (kind === "topic") {
    node.topic_id = topicId;
  }
  return { ...document, nodes: [...document.nodes, node] };
}

export function removeBranches(document, ids) {
  const removed = new Set(ids);
  ids.forEach((id) =>
    descendants(document.nodes, id).forEach((child) => removed.add(child))
  );
  const nodes = document.nodes
    .filter((n) => !removed.has(n.id))
    .map((n) => ({ ...n }));
  new Set(nodes.map((n) => n.parent_id ?? null)).forEach((p) =>
    ordered(nodes, p).forEach((n, i) => {
      n.position = i;
    })
  );
  return { ...document, nodes };
}

export function beginItemEdit(document, id) {
  const node = document.nodes.find((item) => item.id === id);
  if (!node) {
    throw new Error("This item is no longer in the draft.");
  }
  return { isNew: false, original: { ...node }, node: { ...node } };
}

export function addTopicBatch(
  document,
  topics,
  parent = null,
  uuid = () => crypto.randomUUID()
) {
  if (!Array.isArray(topics) || !topics.length) {
    throw new Error("Select topics to add to the draft.");
  }
  if (
    parent &&
    !document.nodes.some((n) => n.id === parent && n.kind === "group")
  ) {
    throw new Error(
      "Choose an existing destination section or the collection's top level."
    );
  }
  const requested = new Map();
  for (const topic of topics) {
    if (!topic || !Number.isSafeInteger(topic.id) || topic.id <= 0) {
      throw new Error(
        "The selection contains an invalid topic ID. Nothing was added."
      );
    }
    requested.set(topic.id, topic);
  }
  const existing = new Set(
    document.nodes.filter((n) => n.kind === "topic").map((n) => n.topic_id)
  );
  const added = [...requested.values()].filter(
    (topic) => !existing.has(topic.id)
  );
  const skipped = [...requested.values()].filter((topic) =>
    existing.has(topic.id)
  );
  if (document.nodes.length + added.length > LIMITS.nodes) {
    throw new Error(
      `The batch would exceed the ${LIMITS.nodes.toLocaleString("en-US")}-entry collection limit. Nothing was added.`
    );
  }
  if (!added.length) {
    return { document, added, skipped };
  }
  document = normalizeOrder(document);
  const identities = new Set(document.nodes.map((n) => n.id));
  let position = ordered(document.nodes, parent).length;
  const nodes = added.map((topic) => {
    const id = uuid();
    if (identities.has(id)) {
      throw new Error(
        "A new navigation identity conflicts with another entry. Nothing was added."
      );
    }
    identities.add(id);
    return {
      id,
      parent_id: parent,
      position: position++,
      kind: "topic",
      topic_id: topic.id,
      label: null,
    };
  });
  return {
    document: nodes.length
      ? { ...document, nodes: [...document.nodes, ...nodes] }
      : document,
    added,
    skipped,
  };
}

export function beginItemAdd(document, options, uuid) {
  const next = addNode(document, options, uuid);
  return { isNew: true, original: null, node: { ...next.nodes.at(-1) } };
}

export function itemEditChanged(edit) {
  return Boolean(
    edit &&
    (edit.isNew || JSON.stringify(edit.node) !== JSON.stringify(edit.original))
  );
}

export function applyItemEdit(document, edit) {
  if (!edit) {
    throw new Error("Choose an item to edit or add first.");
  }
  const node = edit.node;
  let current = document;
  if (edit.isNew) {
    if (document.nodes.some((item) => item.id === node.id)) {
      throw new Error("This item identity is already in the draft.");
    }
    current = addNode(
      document,
      {
        kind: node.kind,
        label: node.label,
        topicId: node.topic_id,
        parent: node.parent_id,
      },
      () => node.id
    );
  } else if (
    node.id !== edit.original.id ||
    node.kind !== edit.original.kind ||
    !document.nodes.some(
      (item) => item.id === node.id && item.kind === node.kind
    )
  ) {
    throw new Error(
      "This item is no longer in the draft. Cancel and choose another item."
    );
  }
  if (
    node.kind === "topic" &&
    current.nodes.some(
      (item) =>
        item.id !== node.id &&
        item.kind === "topic" &&
        item.topic_id === node.topic_id
    )
  ) {
    throw new Error(
      "This topic is already in the collection. Use Find to locate and move it."
    );
  }
  const fields =
    node.kind === "group"
      ? ["label", "overview_topic_id", "expanded"]
      : ["label", "topic_id"];
  const changes = Object.fromEntries(
    fields
      .filter(
        (key) =>
          Object.hasOwn(node, key) &&
          (edit.isNew || node[key] !== edit.original[key])
      )
      .map((key) => [key, node[key]])
  );
  return {
    ...current,
    nodes: current.nodes.map((item) =>
      item.id === node.id ? { ...item, ...changes } : item
    ),
  };
}

export function previewCollection(document, references = {}) {
  const children = childIndex(document.nodes);
  const build = (parent) =>
    (children.get(parent) || []).map((n) => ({
      ...n,
      label: n.label || references[n.topic_id]?.title || `Topic ${n.topic_id}`,
      topic_id: n.topic_id || n.overview_topic_id,
      url:
        n.topic_id || n.overview_topic_id
          ? `/t/${n.topic_id || n.overview_topic_id}`
          : null,
      ...(n.kind === "group" ? { children: build(n.id) } : {}),
    }));
  return { ...document, id: "preview", nodes: build(null) };
}

export function changeSummary(before, after) {
  const old = new Map((before?.nodes || []).map((n) => [n.id, n]));
  const next = new Map(after.nodes.map((n) => [n.id, n]));
  return {
    added: after.nodes.filter((n) => !old.has(n.id)).length,
    removed: [...old.keys()].filter((id) => !next.has(id)).length,
    changed: after.nodes.filter(
      (n) =>
        old.has(n.id) && JSON.stringify(old.get(n.id)) !== JSON.stringify(n)
    ).length,
    settings:
      JSON.stringify({ ...before, nodes: [] }) !==
      JSON.stringify({ ...after, nodes: [] }),
  };
}
