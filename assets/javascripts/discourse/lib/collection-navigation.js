// Pure navigation state, shared by the live sidebar and editor preview.
export class CollectionView {
  constructor(
    collection,
    { storage, reader = "anonymous", preview = false } = {}
  ) {
    this.collection = collection;
    this.storage = storage;
    this.key = `collection-navigator:v1:${reader}:${collection.id}`;
    this.preview = preview;
    this.persistent = !preview;
    this.choices = {};
    this.closedForView = new Set();
    this.topicId = null;
    if (!preview) {
      try {
        const saved = JSON.parse(storage?.getItem(this.key) || "{}");
        if (saved && typeof saved === "object" && !Array.isArray(saved)) {
          this.choices = Object.fromEntries(
            Object.entries(saved).filter(
              ([, value]) => typeof value === "boolean"
            )
          );
        }
        if (!storage) {
          this.persistent = false;
        }
      } catch {
        this.persistent = false;
      }
    }
  }

  setTopic(id) {
    const next = id ? Number(id) : null;
    if (next !== this.topicId) {
      this.closedForView.clear();
      this.topicId = next;
    }
  }

  save() {
    if (this.preview || !this.persistent) {
      return;
    }
    try {
      this.storage.setItem(this.key, JSON.stringify(this.choices));
    } catch {
      this.persistent = false;
    }
  }

  toggle(id, wasOpen) {
    this.choices = { ...this.choices, [id]: !wasOpen };
    if (wasOpen) {
      this.closedForView.add(id);
    } else {
      this.closedForView.delete(id);
    }
    this.save();
  }

  all(open) {
    // These actions affect groups, not the heading containing their controls.
    const choices = { "@root": true };
    this.closedForView.delete("@root");
    const walk = (nodes) =>
      nodes.forEach((n) => {
        if (n.kind === "group") {
          choices[n.id] = open;
          if (!open) {
            this.closedForView.add(n.id);
          } else {
            this.closedForView.delete(n.id);
          }
          walk(n.children || []);
        }
      });
    walk(this.collection.nodes);
    this.choices = choices;
    this.save();
  }

  reset() {
    this.choices = {};
    this.closedForView.clear();
    if (!this.preview) {
      try {
        this.storage?.removeItem(this.key);
      } catch {
        this.persistent = false;
      }
    }
  }

  get activePath() {
    let path = [];
    const find = (nodes, ancestors) => {
      for (const n of nodes) {
        if (n.topic_id === this.topicId) {
          path = [...ancestors, n];
          return true;
        }
        if (n.children && find(n.children, [...ancestors, n])) {
          return true;
        }
      }
      return false;
    };
    if (this.topicId) {
      find(this.collection.nodes, []);
    }
    return path;
  }

  rootOpen(query = "") {
    if (query.trim()) {
      return true;
    }
    if (this.closedForView.has("@root")) {
      return false;
    }
    return (
      this.activePath.length > 0 ||
      (this.choices["@root"] ??
        this.collection.initial_expansion !== "collapsed")
    );
  }

  rows(query = "") {
    if (!this.rootOpen(query)) {
      return [];
    }
    const needle = query.trim().toLocaleLowerCase();
    const active = new Set(this.activePath.map((n) => n.id));
    const relevant = new Set();
    const mark = (nodes, ancestors, inherited = false) => {
      for (const n of nodes) {
        const matches =
          inherited || n.label.toLocaleLowerCase().includes(needle);
        if (matches) {
          [...ancestors, n.id].forEach((id) => relevant.add(id));
        }
        if (n.children) {
          mark(n.children, [...ancestors, n.id], matches);
        }
      }
    };
    if (needle) {
      mark(this.collection.nodes, []);
    }
    const rows = [];
    const walk = (nodes, depth) => {
      for (const n of nodes) {
        if (needle && !relevant.has(n.id)) {
          continue;
        }
        const defaultOpen =
          n.expanded ?? this.collection.initial_expansion === "expanded";
        const open = needle
          ? true
          : this.closedForView.has(n.id)
            ? false
            : active.has(n.id) || (this.choices[n.id] ?? defaultOpen);
        rows.push({
          ...n,
          depth,
          open,
          active: Boolean(this.topicId && n.topic_id === this.topicId),
          onPath: active.has(n.id),
          group: n.kind === "group",
        });
        if (n.children && open) {
          walk(n.children, depth + 1);
        }
      }
    };
    walk(this.collection.nodes, 0);
    return rows;
  }
}

export async function restoreCollectionDefaults(previousView, reload) {
  const currentView = await reload();
  // Navigation, a reader change, or lost access must not reset another context.
  if (!currentView || currentView.key !== previousView.key) {
    return null;
  }
  currentView.reset();
  return currentView;
}

export function pageContext(url, route) {
  const parsed = new URL(url, "https://forum.invalid");
  const path = parsed.pathname;
  const selected = parsed.searchParams.get("collection");
  const context = selected ? { collection_id: selected } : {};
  if (!/^\/(t|c)(\/|$)/.test(path)) {
    return null;
  }
  const parts = path.split("/").filter(Boolean);
  if (parts[0] === "t") {
    const id = /^\d+$/.test(parts[1]) ? parts[1] : parts[2];
    return /^\d+$/.test(id || "") ? { ...context, topic_id: Number(id) } : null;
  }
  const category = path.match(/^\/c\/(?:[^/]+\/)*(\d+)(?:\/|$)/);
  if (category) {
    return { ...context, category_id: Number(category[1]) };
  }
  for (let info = route; info; info = info.parent) {
    const id = info.attributes?.category?.id;
    if (id) {
      return { ...context, category_id: Number(id) };
    }
  }
  return null;
}

export function collectionUrl(url, collectionId) {
  if (!url) {
    return null;
  }
  const parsed = new URL(url, "https://forum.invalid");
  parsed.searchParams.set("collection", collectionId);
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function collectionReturnTarget(collection, reader = "anonymous") {
  if (
    !collection?.id ||
    typeof collection.name !== "string" ||
    typeof collection.landing_url !== "string"
  ) {
    return null;
  }
  try {
    const landing = new URL(collection.landing_url, "https://forum.invalid");
    if (landing.origin !== "https://forum.invalid") {
      return null;
    }
    const url = collectionUrl(collection.landing_url, collection.id);
    if (!pageContext(url)?.topic_id) {
      return null;
    }
    return { id: collection.id, name: collection.name, url, reader };
  } catch {
    return null;
  }
}
