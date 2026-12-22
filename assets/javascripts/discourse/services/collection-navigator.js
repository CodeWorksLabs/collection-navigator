import { tracked } from "@glimmer/tracking";
import Service, { service } from "@ember/service";
import { ajax } from "discourse/lib/ajax";
import {
  collectionReturnTarget,
  collectionUrl,
  CollectionView,
  pageContext,
  restoreCollectionDefaults,
} from "../lib/collection-navigation";

export default class CollectionNavigatorService extends Service {
  @service router;
  @service currentUser;
  @service siteSettings;

  @tracked collection = null;
  @tracked collections = [];
  @tracked view = null;
  @tracked query = "";
  @tracked tick = 0;
  @tracked suppressed = false;
  @tracked pausedCollection = null;
  selected = null;

  generation = 0;
  reader = null;
  memory = new Map();

  remember() {
    if (!this.view) {
      return;
    }
    this.memory.set(this.view.key, {
      choices: { ...this.view.choices },
      persistent: this.view.persistent,
      topicId: this.view.topicId,
      closedForView: new Set(this.view.closedForView),
    });
  }

  async refresh(url) {
    const generation = ++this.generation;
    const reader = this.currentUser?.id || "anonymous";
    this.remember();
    if (this.reader !== reader) {
      this.memory.clear();
      this.reader = reader;
      this.selected = null;
      this.collection = this.view = null;
      this.suppressed = false;
      this.pausedCollection = null;
    }
    const context = pageContext(url, this.router.currentRoute);
    // Remove prior metadata immediately; never display another context's tree
    // while the authorization-dependent request is in flight.
    this.collection = null;
    this.collections = [];
    this.view = null;
    this.query = "";
    if (
      !context ||
      !this.siteSettings.collection_navigator_enabled ||
      this.suppressed
    ) {
      return;
    }
    try {
      const data = await ajax("/collection-navigator/context.json", {
        data: {
          ...context,
          collection_id: context.collection_id || this.selected,
        },
      });
      if (
        generation !== this.generation ||
        this.isDestroying ||
        this.isDestroyed
      ) {
        return;
      }
      this.collections = data.collections;
      if (!data.collection) {
        return;
      }
      this.collection = data.collection;
      this.selected = data.collection.id;
      let storage;
      try {
        storage = window.localStorage;
      } catch {
        /* session-only fallback */
      }
      this.view = new CollectionView(data.collection, { reader, storage });
      const previous = this.memory.get(this.view.key);
      if (previous) {
        this.view.choices = previous.choices;
        this.view.persistent = previous.persistent;
        this.view.topicId = previous.topicId;
        this.view.closedForView = previous.closedForView;
      }
      this.view.setTopic(context.topic_id);
    } catch {
      /* Leave Core's ordinary sidebar and topic view available. */
    }
  }

  get rows() {
    this.tick;
    return this.view?.rows(this.query) || [];
  }

  get path() {
    this.tick;
    return this.view?.activePath || [];
  }

  change(action, ...args) {
    this.view?.[action](...args);
    this.remember();
    this.tick++;
  }

  async restoreDefaults() {
    const previousView = this.view;
    if (!previousView) {
      return;
    }
    const generation = this.generation + 1;
    const restored = await restoreCollectionDefaults(previousView, async () => {
      // Defaults may have been edited in another tab since this tree was loaded.
      await this.refresh(this.router.currentURL);
      return generation === this.generation ? this.view : null;
    });
    if (restored) {
      this.remember();
      this.tick++;
    }
  }

  leave() {
    this.pausedCollection = collectionReturnTarget(
      this.collection,
      this.currentUser?.id || "anonymous"
    );
    this.remember();
    this.suppressed = true;
    this.generation++;
    this.collection = this.view = null;
    this.collections = [];
    this.router.transitionTo("discovery.latest");
  }

  get returnTarget() {
    const reader = this.currentUser?.id || "anonymous";
    return this.suppressed &&
      this.siteSettings.collection_navigator_enabled &&
      this.pausedCollection?.reader === reader
      ? this.pausedCollection
      : null;
  }

  choose(id) {
    const selected = this.collections.find((c) => c.id === id);
    if (!selected) {
      return;
    }
    this.selected = id;
    this.suppressed = false;
    const url = collectionUrl(selected.landing_url, id);
    window.location.assign(url);
  }
}
