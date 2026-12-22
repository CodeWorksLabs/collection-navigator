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

export function ordered(nodes, parent = null) {
  return nodes
    .filter((n) => n.parent_id === parent)
    .sort((a, b) => a.position - b.position);
}

function childIndex(nodes) {
  const children = new Map();
  nodes.forEach((n) => {
    const siblings = children.get(n.parent_id) || [];
    siblings.push(n);
    children.set(n.parent_id, siblings);
  });
  children.forEach((siblings) =>
    siblings.sort((a, b) => a.position - b.position)
  );
  return children;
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

export function moveBranch(document, ids, parent, before = null) {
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
  const parents = new Set(nodes.map((n) => n.parent_id));
  for (const p of parents) {
    if (p !== parent) {
      ordered(nodes, p).forEach((n, i) => {
        n.position = i;
      });
    }
  }
  return { ...document, nodes };
}

export function moveWithFeedback(document, ids, parent, references = {}) {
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
  return {
    document: next,
    message: `Moved ${labels} → ${destination}, including any nested items. Not saved yet — choose Save collection to keep this navigation change. The topics themselves have not moved.`,
  };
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
  new Set(nodes.map((n) => n.parent_id)).forEach((p) =>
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
