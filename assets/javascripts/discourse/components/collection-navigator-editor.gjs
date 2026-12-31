import Component from "@glimmer/component";
import { tracked } from "@glimmer/tracking";
import { fn } from "@ember/helper";
import { on } from "@ember/modifier";
import { action } from "@ember/object";
import { service } from "@ember/service";
import { ajax } from "discourse/lib/ajax";
import { popupAjaxError } from "discourse/lib/ajax-error";
import { eq } from "discourse/truth-helpers";
import {
  addTopicBatch,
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
  ordered,
  outline,
  previewCollection,
  removeBranches,
  savedVersionMatches,
  undoMove,
} from "../lib/collection-editor";
import { CollectionView } from "../lib/collection-navigation";
import { validateDocument } from "../lib/collection-validation";
import {
  captureWorkingDraft,
  recoveredWorkingState,
  WorkingDraftSession,
} from "../lib/working-drafts";

export default class CollectionNavigatorEditor extends Component {
  @service router;
  @service dialog;

  @tracked savedCatalog = null;
  @tracked record = null;
  @tracked draft = freshDocument();
  @tracked references = {};
  @tracked selected = [];
  @tracked itemEdit = null;
  @tracked itemError = "";
  @tracked find = "";
  @tracked topicQuery = "";
  @tracked results = [];
  @tracked parent = "";
  @tracked newLabel = "New group";
  @tracked busy = false;
  @tracked error = "";
  @tracked message = "";
  @tracked moveMessage = "";
  @tracked moveUndo = null;
  @tracked moveError = "";
  @tracked versions = [];
  @tracked preview = null;
  @tracked previewTick = 0;
  @tracked pickerCategoryIds = [];
  @tracked pickerQuery = "";
  @tracked pickerTopics = [];
  @tracked pickerSelected = [];
  @tracked pickerTotal = 0;
  @tracked pickerPage = 1;
  @tracked pickerPerPage = 50;
  @tracked pickerHasMore = false;
  @tracked pickerBusy = false;
  @tracked pickerMessage = "";
  @tracked pickerError = "";
  @tracked showPickerCategories = false;
  @tracked showPickedTopics = false;
  @tracked showSingleLookup = false;
  @tracked workingDrafts = [];
  @tracked workingStatus = "";
  @tracked workingError = "";
  workingSession = null;
  workingPaused = false;
  workingListGeneration = 0;
  lookupGeneration = 0;
  pickerGeneration = 0;
  historyGeneration = 0;
  importer = new DraftImporter(this);
  allowExit = false;

  constructor() {
    super(...arguments);
    window.addEventListener("beforeunload", this.beforeUnload);
    this.router.on("routeWillChange", this.routeWillChange);
    this.startWorkingSession();
    this.refreshWorkingDrafts();
  }

  willDestroy() {
    super.willDestroy(...arguments);
    this.importer.dispose();
    this.workingSession?.dispose();
    this.lookupGeneration++;
    this.pickerGeneration++;
    this.historyGeneration++;
    window.removeEventListener("beforeunload", this.beforeUnload);
    this.router.off("routeWillChange", this.routeWillChange);
  }

  get catalog() {
    return this.savedCatalog || this.args.catalog.collections;
  }

  get dirty() {
    return (
      JSON.stringify(this.draft) !==
        JSON.stringify(this.record?.document || freshDocument()) ||
      this.itemDirty
    );
  }

  get itemDirty() {
    return itemEditChanged(this.itemEdit);
  }

  get saveDisabled() {
    return this.busy || this.itemDirty;
  }

  @action
  beforeUnload(event) {
    if (
      (this.dirty || this.workingSession?.pending) &&
      !this.workingSession?.matches(captureWorkingDraft(this))
    ) {
      event.preventDefault();
      event.returnValue = "";
    }
  }

  @action
  async routeWillChange(transition) {
    if (
      transition.isAborted ||
      this.allowExit ||
      (!this.dirty && !this.workingSession?.pending)
    ) {
      return;
    }
    transition.abort();
    try {
      await this.saveWorkingDraft();
      this.allowExit = true;
      transition.retry();
    } catch {
      // Stay on the editor if the server has not acknowledged durable recovery.
      this.workingError =
        "Your working draft could not be saved. Keep this tab open and try Save draft again before leaving.";
    }
  }

  startWorkingSession(entry, payload) {
    this.workingSession?.dispose();
    const session = new WorkingDraftSession({
      id: entry?.id || crypto.randomUUID(),
      revision: entry?.revision || 0,
      write: (id, state, revision) =>
        ajax(`/collection-navigator/admin/working-drafts/${id}.json`, {
          type: "PUT",
          contentType: "application/json",
          data: JSON.stringify({ payload: state, expected_revision: revision }),
        }),
      remove: (id, revision) =>
        ajax(`/collection-navigator/admin/working-drafts/${id}.json`, {
          type: "DELETE",
          contentType: "application/json",
          data: JSON.stringify({ expected_revision: revision }),
        }),
      onStatus: (status, error, saved) => {
        if (
          this.isDestroying ||
          this.isDestroyed ||
          this.workingSession !== session
        ) {
          return;
        }
        this.workingStatus = status;
        this.workingError = error
          ? "Working draft not saved. Keep this tab open. Check your connection or reload the draft list if another tab changed it, then try Save draft."
          : "";
        if (saved) {
          this.workingListGeneration++;
          this.workingDrafts = [
            saved,
            ...this.workingDrafts.filter((draft) => draft.id !== saved.id),
          ];
        }
      },
    });
    this.workingSession = session;
    if (payload) {
      session.seed(payload);
    }
    this.workingStatus = payload ? "saved" : "";
    this.workingError = "";
  }

  get workingStatusText() {
    if (this.workingStatus === "saved") {
      return "Draft saved. Collection not changed.";
    }
    if (this.workingStatus === "saving") {
      return "Saving draft…";
    }
    if (this.workingStatus === "pending") {
      return "Draft changes waiting to save…";
    }
    return "Working drafts are private to your account. Save collection applies navigation changes separately.";
  }

  workingChanged() {
    if (
      !this.workingPaused &&
      !this.busy &&
      !this.isDestroying &&
      !this.isDestroyed
    ) {
      try {
        this.workingSession?.changed(captureWorkingDraft(this));
      } catch {
        /* Error status is retained. */
      }
    }
  }

  async refreshWorkingDrafts() {
    const generation = ++this.workingListGeneration;
    try {
      const result = await ajax(
        "/collection-navigator/admin/working-drafts.json"
      );
      if (
        !this.isDestroying &&
        !this.isDestroyed &&
        generation === this.workingListGeneration
      ) {
        this.workingDrafts = result.drafts;
      }
    } catch {
      if (!this.isDestroying && !this.isDestroyed) {
        this.workingError =
          "Could not load saved working drafts. They have not been discarded.";
      }
    }
  }

  @action
  async saveWorkingDraft() {
    this.workingSession.changed(captureWorkingDraft(this));
    await this.workingSession.flush();
  }

  @action
  async saveWorkingDraftButton() {
    try {
      await this.saveWorkingDraft();
    } catch {
      /* Status already explains the failure. */
    }
  }

  @action
  async copyWorkingDraft() {
    if (
      this.busy ||
      !(await this.dialog.yesNoConfirm({
        message:
          "Save this tab’s unfinished work as a separate private working draft? The existing working draft and saved collection will not be replaced.",
      }))
    ) {
      return;
    }
    this.busy = true;
    try {
      const payload = captureWorkingDraft(this);
      try {
        await this.workingSession.inFlight;
      } catch {
        /* Preserve this tab as a new identity instead. */
      }
      this.startWorkingSession();
      this.workingSession.changed(payload);
      await this.workingSession.flush();
      this.message =
        "Saved a separate working draft. Existing drafts and the saved collection are unchanged.";
    } catch {
      /* The save status retains the failure; never replace another draft. */
    } finally {
      if (!this.isDestroying && !this.isDestroyed) {
        this.busy = false;
      }
    }
  }

  @action
  async reloadWorkingDrafts() {
    await this.refreshWorkingDrafts();
  }

  @action
  async resumeWorkingDraft(entry) {
    if (this.busy) {
      return;
    }
    this.busy = true;
    try {
      if (this.dirty || this.workingSession?.pending) {
        await this.saveWorkingDraft();
      }
      const saved = await ajax(
        `/collection-navigator/admin/working-drafts/${entry.id}.json`
      );
      if (this.isDestroying || this.isDestroyed) {
        return;
      }
      const state = recoveredWorkingState(saved.payload);
      let record = null;
      let conflict = false;
      if (saved.payload.collection_id) {
        record = await ajax(
          `/collection-navigator/admin/collections/${saved.payload.collection_id}.json`
        );
        if (this.isDestroying || this.isDestroyed) {
          return;
        }
        conflict = record.revision !== saved.payload.base_revision;
        // Keep the original base: Save collection must still reject stale edits.
        record = { ...record, revision: saved.payload.base_revision };
      }
      this.workingPaused = true;
      if (record) {
        this.accept(record);
      } else {
        this.resetNewDraft();
      }
      this.importer.invalidate();
      this.draft = state.document;
      Object.entries(state).forEach(([key, value]) => {
        if (key !== "document") {
          this[key] = value;
        }
      });
      this.preview = null;
      this.startWorkingSession(saved, captureWorkingDraft(this));
      this.message = conflict
        ? "Working draft recovered, but the saved collection has changed. Save collection will refuse a stale overwrite; export your draft and reload to merge."
        : "Working draft recovered, including unfinished item edits. No collection was saved.";
    } catch (error) {
      popupAjaxError(error);
    } finally {
      this.workingPaused = false;
      if (!this.isDestroying && !this.isDestroyed) {
        this.busy = false;
      }
    }
  }

  @action
  async discardSavedDraft(entry) {
    if (this.busy) {
      return;
    }
    if (entry.id === this.workingSession.id) {
      return this.cancelCollection();
    }
    if (
      !(await this.dialog.yesNoConfirm({
        message:
          "Discard this saved working draft? The saved collection and topics will not change.",
      }))
    ) {
      return;
    }
    this.busy = true;
    try {
      await ajax(
        `/collection-navigator/admin/working-drafts/${entry.id}.json`,
        {
          type: "DELETE",
          contentType: "application/json",
          data: JSON.stringify({ expected_revision: entry.revision }),
        }
      );
      this.workingDrafts = this.workingDrafts.filter(
        (draft) => draft.id !== entry.id
      );
      this.workingListGeneration++;
      this.message =
        "Working draft discarded. The saved collection is unchanged.";
    } catch (error) {
      popupAjaxError(error);
    } finally {
      if (!this.isDestroying && !this.isDestroyed) {
        this.busy = false;
      }
    }
  }

  get rows() {
    const needle = this.find.toLocaleLowerCase();
    return outline(this.draft, this.references)
      .filter(
        (r) =>
          !needle ||
          `${r.title} ${r.topic_id || r.overview_topic_id || ""}`
            .toLocaleLowerCase()
            .includes(needle)
      )
      .map((r) => ({
        ...r,
        checked: this.selected.includes(r.id),
        upLabel: `Move ${r.title} up`,
        downLabel: `Move ${r.title} down`,
        style: `padding-inline-start:min(${0.5 + r.depth * 1.25}rem, 35%);`,
      }));
  }

  get groups() {
    return outline(this.draft, this.references).filter(
      (n) => n.kind === "group"
    );
  }

  get editing() {
    return this.itemEdit?.node;
  }

  get itemDestination() {
    if (!this.editing?.parent_id) {
      return "Collection root";
    }
    return (
      this.groups.find((group) => group.id === this.editing.parent_id)
        ?.pathLabel || "Destination no longer exists"
    );
  }

  get isGroup() {
    return this.editing?.kind === "group";
  }

  get expandedValue() {
    return this.editing?.expanded == null
      ? "inherit"
      : String(this.editing.expanded);
  }

  get categories() {
    return this.args.catalog.categories.map((c) => ({
      ...c,
      checked: this.draft.category_ids.includes(c.id),
    }));
  }

  get pickerCategories() {
    return this.args.catalog.categories.map((category) => ({
      ...category,
      checked: this.pickerCategoryIds.includes(category.id),
    }));
  }

  get pickerRows() {
    const existing = new Set(
      this.draft.nodes.filter((n) => n.kind === "topic").map((n) => n.topic_id)
    );
    const selected = new Set(this.pickerSelected.map((topic) => topic.id));
    return this.pickerTopics.map((topic) => ({
      ...topic,
      checked: selected.has(topic.id),
      inCollection: existing.has(topic.id),
      selectLabel: `Select ${topic.title} (#${topic.id})`,
    }));
  }

  get pickerPreviousPage() {
    return this.pickerPage - 1;
  }

  get pickerNextPage() {
    return this.pickerPage + 1;
  }

  get pickerPreviousDisabled() {
    return this.pickerBusy || this.pickerPage <= 1;
  }

  get pickerNextDisabled() {
    return this.pickerBusy || !this.pickerHasMore;
  }

  get batchDisabled() {
    return (
      this.busy ||
      this.pickerBusy ||
      this.itemDirty ||
      !this.pickerSelected.length
    );
  }

  get pickerPageSummary() {
    if (!this.pickerTopics.length) {
      return "No topics on this page.";
    }
    const first = (this.pickerPage - 1) * this.pickerPerPage + 1;
    return `Topics ${first}–${first + this.pickerTopics.length - 1} of ${this.pickerTotal} · page ${this.pickerPage}`;
  }

  get batchDestination() {
    return this.parent
      ? this.groups.find((group) => group.id === this.parent)?.pathLabel ||
          "Destination no longer exists"
      : `${this.draft.name} (top level)`;
  }

  resetPicker() {
    this.pickerGeneration++;
    this.pickerCategoryIds = [...this.draft.category_ids];
    this.pickerQuery = "";
    this.pickerTopics = [];
    this.pickerSelected = [];
    this.pickerTotal = 0;
    this.pickerPage = 1;
    this.pickerHasMore = false;
    this.pickerBusy = false;
    this.pickerMessage = "";
    this.pickerError = "";
    this.showPickerCategories = false;
    this.showPickedTopics = false;
    this.showSingleLookup = false;
  }

  @action
  togglePickerCategories() {
    this.showPickerCategories = !this.showPickerCategories;
  }

  @action
  togglePickedTopics() {
    this.showPickedTopics = !this.showPickedTopics;
  }

  @action
  toggleSingleLookup() {
    this.showSingleLookup = !this.showSingleLookup;
  }

  invalidatePickerResults() {
    this.pickerGeneration++;
    this.pickerTopics = [];
    this.pickerTotal = 0;
    this.pickerPage = 1;
    this.pickerHasMore = false;
    this.pickerBusy = false;
    this.pickerError = "";
    this.pickerMessage =
      "Filters changed. Choose Browse topics to load results. Your selection is kept.";
  }

  @action
  pickerCategory(id, event) {
    const ids = new Set(this.pickerCategoryIds);
    if (event.target.checked) {
      ids.add(id);
    } else {
      ids.delete(id);
    }
    this.pickerCategoryIds = [...ids];
    this.invalidatePickerResults();
    this.workingChanged();
  }

  @action
  pickerSearch(event) {
    this.pickerQuery = event.target.value;
    this.invalidatePickerResults();
    this.workingChanged();
  }

  @action
  async browseTopics(page = 1) {
    if (this.busy || page < 1) {
      return;
    }
    if (!this.pickerCategoryIds.length && !this.pickerQuery.trim()) {
      this.pickerError = "Choose a source category or enter a title search.";
      return;
    }
    const generation = ++this.pickerGeneration;
    this.pickerBusy = true;
    this.pickerError = "";
    this.pickerMessage = "";
    try {
      const data = await ajax("/collection-navigator/admin/topics.json", {
        data: {
          category_ids: this.pickerCategoryIds,
          q: this.pickerQuery.trim(),
          page,
        },
      });
      if (!this.isDestroying && generation === this.pickerGeneration) {
        this.pickerTopics = data.topics;
        this.pickerTotal = data.total;
        this.pickerPage = data.page;
        this.pickerPerPage = data.per_page;
        this.pickerHasMore = data.has_more;
      }
    } catch (e) {
      if (!this.isDestroying && generation === this.pickerGeneration) {
        this.pickerTopics = [];
        this.pickerHasMore = false;
        this.pickerError =
          "Could not load topics. Your selection and collection draft are unchanged.";
        popupAjaxError(e);
      }
    } finally {
      if (!this.isDestroying && generation === this.pickerGeneration) {
        this.pickerBusy = false;
      }
    }
  }

  @action
  pickTopic(topic, event) {
    if (event.target.checked) {
      if (!this.pickerSelected.some((item) => item.id === topic.id)) {
        this.pickerSelected = [...this.pickerSelected, topic];
      }
    } else {
      this.pickerSelected = this.pickerSelected.filter(
        (item) => item.id !== topic.id
      );
    }
    this.workingChanged();
  }

  @action
  selectPickerPage() {
    const selected = new Map(
      this.pickerSelected.map((topic) => [topic.id, topic])
    );
    this.pickerRows
      .filter((topic) => !topic.inCollection)
      .forEach((topic) => selected.set(topic.id, topic));
    this.pickerSelected = [...selected.values()];
    this.workingChanged();
  }

  @action
  unpickTopic(id) {
    this.pickerSelected = this.pickerSelected.filter(
      (topic) => topic.id !== id
    );
    this.workingChanged();
  }

  @action
  clearPickerSelection() {
    this.pickerSelected = [];
    this.pickerMessage =
      "Selection cleared. The collection draft is unchanged.";
    this.workingChanged();
  }

  @action
  addPickedTopics() {
    if (this.batchDisabled) {
      return;
    }
    try {
      const result = addTopicBatch(
        this.draft,
        this.pickerSelected,
        this.parent || null
      );
      this.setDraft(result.document);
      const references = { ...this.references };
      result.added.forEach((topic) => {
        references[topic.id] = { title: topic.title, visible: topic.visible };
      });
      this.references = references;
      this.pickerSelected = [];
      this.pickerError = "";
      this.pickerMessage = `Added ${result.added.length} topics to ${this.batchDestination}. Skipped ${result.skipped.length} already in the collection. Draft only — not saved until Save collection.`;
      this.workingChanged();
    } catch (e) {
      this.pickerError = e.message;
    }
  }

  get topicContexts() {
    return this.draft.topic_ids.join(", ");
  }

  get summary() {
    const s = changeSummary(this.record?.document, this.draft);
    return `${s.added} added · ${s.removed} removed · ${s.changed} changed${s.settings ? " · collection settings changed" : ""}`;
  }

  get previewRows() {
    this.previewTick;
    return (this.preview?.rows() || []).map((r) => ({
      ...r,
      style: `padding-inline-start:min(${0.5 + r.depth * 1.25}rem, 35%);`,
    }));
  }

  setDraft(next) {
    this.importer.invalidate();
    this.draft = next;
    this.preview = null;
    this.message = "";
    this.moveError = "";
    this.error = "";
    this.workingChanged();
  }

  @action
  field(key, event) {
    let value =
      event.target.type === "checkbox"
        ? event.target.checked
        : event.target.value;
    if (key === "landing_topic_id") {
      value = Number(value) || null;
    }
    this.setDraft({ ...this.draft, [key]: value });
  }

  @action
  contexts(event) {
    const ids = event.target.value
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    this.setDraft({ ...this.draft, topic_ids: ids });
  }

  @action
  category(id, event) {
    const ids = new Set(this.draft.category_ids);
    if (event.target.checked) {
      ids.add(id);
    } else {
      ids.delete(id);
    }
    this.setDraft({ ...this.draft, category_ids: [...ids] });
  }

  @action
  text(key, event) {
    const value = event.target.value;
    if (key === "find") {
      this.find = value;
    }
    if (key === "topicQuery") {
      this.topicQuery = value;
    }
    if (key === "parent") {
      this.parent = value;
    }
    if (key === "newLabel") {
      this.newLabel = value;
    }
    this.workingChanged();
  }

  @action
  select(id, event) {
    const ids = new Set(this.selected);
    if (event.target.checked) {
      ids.add(id);
    } else {
      ids.delete(id);
    }
    this.selected = [...ids];
    this.workingChanged();
  }

  async canReplaceItemEditor() {
    return (
      !this.itemDirty ||
      (await this.dialog.yesNoConfirm({
        message:
          "Discard the unfinished item changes? Other collection draft changes will be kept.",
      }))
    );
  }

  @action
  async edit(id) {
    if (this.editing?.id === id || !(await this.canReplaceItemEditor())) {
      return;
    }
    try {
      this.itemEdit = beginItemEdit(this.draft, id);
      this.itemError = "";
      this.workingChanged();
    } catch (e) {
      this.error = e.message;
    }
  }

  @action
  itemField(key, event) {
    let value = event.target.value;
    if (key === "label") {
      value = value || null;
    }
    if (key === "overview_topic_id" || key === "topic_id") {
      value = Number(value) || null;
    }
    if (key === "expanded") {
      value = value === "inherit" ? null : value === "true";
    }
    this.itemEdit = {
      ...this.itemEdit,
      node: { ...this.editing, [key]: value },
    };
    this.itemError = "";
    this.workingChanged();
  }

  @action
  async addGroup() {
    if (!(await this.canReplaceItemEditor())) {
      return;
    }
    try {
      this.itemEdit = beginItemAdd(this.draft, {
        kind: "group",
        label: this.newLabel,
        parent: this.parent || null,
      });
      this.itemError = "";
      this.workingChanged();
    } catch (e) {
      this.error = e.message;
    }
  }

  @action
  async addTopic(topic) {
    if (!(await this.canReplaceItemEditor())) {
      return;
    }
    try {
      this.itemEdit = {
        ...beginItemAdd(this.draft, {
          kind: "topic",
          topicId: topic.id,
          parent: this.parent || null,
        }),
        reference: topic,
      };
      this.itemError = "";
      this.workingChanged();
    } catch (e) {
      this.error = e.message;
      this.find = String(topic.id);
    }
  }

  @action
  applyItem() {
    try {
      const edit = this.itemEdit;
      this.setDraft(applyItemEdit(this.draft, edit));
      if (edit.reference && edit.node.topic_id === edit.reference.id) {
        this.references = {
          ...this.references,
          [edit.reference.id]: {
            title: edit.reference.title,
            visible: edit.reference.visible,
          },
        };
      }
      this.itemEdit = null;
      this.itemError = "";
      this.workingChanged();
    } catch (e) {
      this.itemError = e.message;
    }
  }

  @action
  cancelItem() {
    this.itemEdit = null;
    this.itemError = "";
    this.message = "Item changes cancelled. The collection draft is unchanged.";
    this.workingChanged();
  }

  @action
  async lookup() {
    const generation = ++this.lookupGeneration;
    try {
      const query = this.topicQuery.trim();
      const data = await ajax("/collection-navigator/admin/topics.json", {
        data: /^\d+$/.test(query) ? { id: Number(query) } : { q: query },
      });
      if (!this.isDestroying && generation === this.lookupGeneration) {
        this.results = data.topics;
      }
    } catch (e) {
      popupAjaxError(e);
    }
  }

  @action
  moveSelected() {
    this.moveError = "";
    try {
      const result = moveWithFeedback(
        this.draft,
        this.selected,
        this.parent || null,
        this.references
      );
      if (!result.undo) {
        this.message = result.message;
        if (!this.moveUndo) {
          this.moveMessage = result.message;
        }
        return;
      }
      this.setDraft(result.document);
      this.moveMessage = result.message;
      this.moveUndo = result.undo;
      this.workingChanged();
    } catch (e) {
      this.moveError = e.message;
    }
  }

  @action
  undoLastMove() {
    try {
      this.setDraft(undoMove(this.draft, this.moveUndo));
      this.moveUndo = null;
      this.moveMessage = "Move undone. Other unsaved changes were kept.";
      this.workingChanged();
    } catch (e) {
      this.moveError = e.message;
    }
  }

  @action
  nudge(id, delta) {
    const node = this.draft.nodes.find((n) => n.id === id);
    const siblings = ordered(this.draft.nodes, node.parent_id);
    const at = siblings.findIndex((n) => n.id === id);
    if (at + delta < 0 || at + delta >= siblings.length) {
      return;
    }
    const target = siblings[delta < 0 ? at - 1 : at + 2]?.id || null;
    this.setDraft(moveBranch(this.draft, [id], node.parent_id, target));
  }

  @action
  async removeSelected() {
    if (
      !this.selected.length ||
      !(await this.dialog.yesNoConfirm({
        message:
          "Remove selected navigation entries and their branches? No topics will be deleted.",
      }))
    ) {
      return;
    }
    this.setDraft(removeBranches(this.draft, this.selected));
    if (!this.draft.nodes.some((n) => n.id === this.parent)) {
      this.parent = "";
    }
    this.selected = [];
    if (
      this.itemEdit &&
      !this.itemEdit.isNew &&
      !this.draft.nodes.some((n) => n.id === this.editing.id)
    ) {
      this.itemEdit = null;
      this.itemError = "";
    }
    this.workingChanged();
  }

  @action
  async load(event) {
    this.importer.invalidate();
    if (this.busy) {
      return;
    }
    const id = event.target.value;
    this.busy = true;
    try {
      if (this.dirty || this.workingSession?.pending) {
        await this.saveWorkingDraft();
      }
      this.historyGeneration++;
      this.versions = [];
      if (!id) {
        this.resetNewDraft();
        return;
      }
      this.accept(
        await ajax(`/collection-navigator/admin/collections/${id}.json`)
      );
    } catch (e) {
      event.target.value = this.record?.id || "";
      popupAjaxError(e);
    } finally {
      this.busy = false;
    }
  }

  resetNewDraft() {
    const paused = this.workingPaused;
    this.workingPaused = true;
    this.importer.invalidate();
    this.historyGeneration++;
    this.record = null;
    this.references = {};
    this.setDraft(draftFromSaved());
    this.moveUndo = null;
    this.moveMessage = "";
    this.selected = [];
    this.itemEdit = null;
    this.itemError = "";
    this.parent = "";
    this.versions = [];
    this.resetPicker();
    this.startWorkingSession();
    this.workingPaused = paused;
  }

  @action
  async cancelCollection() {
    if (this.busy) {
      return;
    }
    this.importer.invalidate();
    if (
      (this.dirty || this.workingSession.revision > 0) &&
      !(await this.dialog.yesNoConfirm({
        message:
          "Discard this working draft, including saved draft copies and unfinished item edits? The saved collection will not change.",
      }))
    ) {
      return;
    }
    this.busy = true;
    try {
      const session = this.workingSession;
      if (session.pending || session.revision) {
        await session.discard();
      }
      this.workingDrafts = this.workingDrafts.filter(
        (draft) => draft.id !== session.id
      );
      this.workingListGeneration++;
    } catch (error) {
      popupAjaxError(error);
      this.busy = false;
      return;
    }
    this.lookupGeneration++;
    if (this.record) {
      this.accept(this.record);
      this.message = `Unsaved changes discarded. Showing loaded revision ${this.record.revision}.`;
    } else {
      this.resetNewDraft();
      this.message =
        "New collection draft discarded. No collection was created.";
    }
    this.find = "";
    this.topicQuery = "";
    this.results = [];
    this.newLabel = "New group";
    this.busy = false;
  }

  accept(data) {
    const paused = this.workingPaused;
    this.workingPaused = true;
    this.importer.invalidate();
    this.historyGeneration++;
    this.savedCatalog = catalogWithRecord(this.catalog, data);
    this.record = data;
    this.references = data.references;
    this.draft = draftFromSaved(data.document);
    this.selected = [];
    this.itemEdit = null;
    this.itemError = "";
    this.parent = "";
    this.preview = null;
    this.versions = [];
    this.error = "";
    this.moveMessage = "";
    this.moveUndo = null;
    this.moveError = "";
    this.resetPicker();
    this.startWorkingSession();
    this.workingPaused = paused;
  }

  @action
  async save() {
    if (this.busy) {
      return;
    }
    if (this.itemDirty) {
      this.itemError =
        "Apply the item changes to the draft or Cancel before saving the collection.";
      return;
    }
    try {
      validateDocument(this.draft);
    } catch (e) {
      this.error = e.message;
      return;
    }
    if (
      !(await this.dialog.yesNoConfirm({
        message: `Save this navigation? ${this.summary}`,
      }))
    ) {
      return;
    }
    this.busy = true;
    try {
      const working = this.workingSession;
      await this.saveWorkingDraft();
      const id = this.record?.id;
      const data = await ajax(
        `/collection-navigator/admin/collections${id ? `/${id}` : ""}.json`,
        {
          type: id ? "PUT" : "POST",
          contentType: "application/json",
          data: JSON.stringify({
            document: this.draft,
            expected_revision: this.record?.revision,
          }),
        }
      );
      let cleaned = false;
      try {
        await working.discard();
        cleaned = true;
      } catch {
        /* The collection save already succeeded. */
      }
      this.accept(data);
      if (cleaned) {
        this.workingDrafts = this.workingDrafts.filter(
          (draft) => draft.id !== working.id
        );
      }
      this.message = `Saved revision ${data.revision}.`;
      if (!cleaned) {
        this.workingError =
          "Collection saved, but its working draft could not be removed. Reload the draft list and discard the old draft explicitly.";
      }
    } catch (e) {
      popupAjaxError(e);
    } finally {
      this.busy = false;
    }
  }

  @action
  exportDraft() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            format: 1,
            collection_id: this.record?.id || null,
            revision: this.record?.revision || null,
            document: this.draft,
          },
          null,
          2
        ),
      ],
      { type: "application/json" }
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "collection-navigator.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  @action
  async importFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    await this.importer.run(file, {
      confirm: (summary) =>
        this.dialog.yesNoConfirm({
          message: `Replace this DRAFT with the import and discard any unfinished item changes? ${summary.added} added · ${summary.removed} removed · ${summary.changed} changed. Nothing is published until Save.`,
        }),
      apply: (document) => {
        this.setDraft(document);
        this.resetPicker();
        this.moveUndo = null;
        this.moveMessage = "";
        this.selected = [];
        this.itemEdit = null;
        this.itemError = "";
        this.parent = "";
        this.message =
          "Imported into draft. Review the outline and preview before saving. Missing topic references are checked by the server on Save.";
        this.workingChanged();
      },
      onError: (error) => (this.error = error.message),
    });
  }

  @action
  async showPreview() {
    if (this.busy) {
      return;
    }
    this.busy = true;
    try {
      validateDocument(this.draft);
      const result = await ajax("/collection-navigator/admin/preview.json", {
        type: "POST",
        contentType: "application/json",
        data: JSON.stringify({ document: this.draft }),
      });
      this.references = result.references;
      this.message =
        result.missing_topic_ids.length || result.unlisted_topic_ids.length
          ? `Missing topics: ${result.missing_topic_ids.join(", ") || "none"}. Unlisted topics (hidden from readers): ${result.unlisted_topic_ids.join(", ") || "none"}.`
          : "All topic references exist. Reader permissions still apply at viewing time.";
      this.preview = new CollectionView(
        previewCollection(this.draft, this.references),
        { preview: true }
      );
    } catch (e) {
      this.error = e.message || "Unable to validate preview.";
    } finally {
      this.busy = false;
    }
  }

  @action
  previewToggle(row) {
    this.preview.toggle(row.id, row.open);
    this.previewTick++;
  }

  @action
  previewTopic(event) {
    this.preview.setTopic(Number(event.target.value));
    this.previewTick++;
  }

  @action
  async history() {
    if (this.busy || !this.record) {
      return;
    }
    const record = this.record;
    const generation = ++this.historyGeneration;
    const isCurrent = () =>
      !this.isDestroying &&
      !this.isDestroyed &&
      generation === this.historyGeneration &&
      record === this.record;
    try {
      const versions = await loadSavedVersions(
        record,
        (id) =>
          ajax(`/collection-navigator/admin/collections/${id}/versions.json`),
        isCurrent
      );
      if (versions) {
        this.versions = versions;
      }
    } catch (e) {
      if (isCurrent()) {
        popupAjaxError(e);
      }
    }
  }

  @action
  async restore(version) {
    const record = this.record;
    if (!savedVersionMatches(record, version)) {
      this.error =
        "These saved versions are no longer current. Open Saved versions again.";
      return;
    }
    if (
      this.busy ||
      !(await this.dialog.yesNoConfirm({
        message: `Restore saved revision ${version.revision} of “${record.document.name}” as a new revision? Your unfinished work will be kept as a separate working draft.`,
      }))
    ) {
      return;
    }
    if (record !== this.record || this.isDestroying || this.isDestroyed) {
      return;
    }
    this.busy = true;
    try {
      if (this.dirty || this.workingSession?.pending) {
        await this.saveWorkingDraft();
      }
      this.accept(
        await ajax(
          `/collection-navigator/admin/collections/${record.id}/restore/${version.revision}.json`,
          { type: "POST", data: { expected_revision: record.revision } }
        )
      );
      this.message = `Restored as revision ${this.record.revision}.`;
    } catch (e) {
      popupAjaxError(e);
    } finally {
      this.busy = false;
    }
  }

  <template>
    <section class="cn-editor">
      <p>Organize existing topics. Saving navigation never moves or edits the
        topics themselves.</p>
      <label>Collection to edit<select
          value={{this.record.id}}
          disabled={{this.busy}}
          {{on "change" this.load}}
        ><option value="" selected={{if this.record false true}}>Create a
            collection</option>{{#each this.catalog as |c|}}<option
              value={{c.id}}
              selected={{eq c.id this.record.id}}
            >{{c.name}}
              · revision
              {{c.revision}}</option>{{/each}}</select></label>
      <p class="cn-field-help">Choose an existing collection to edit, or create
        a new unpublished collection.</p>
      <section class="cn-working-drafts" aria-label="Working drafts">
        <h2>Working drafts</h2>
        <p>Autosaved privately to your account on this forum. Resume a draft
          after returning or updating the plugin. Nothing is applied until Save
          collection.</p>
        <button
          type="button"
          disabled={{this.busy}}
          {{on "click" this.reloadWorkingDrafts}}
        >Reload draft list</button>
        {{#if this.workingDrafts.length}}<ul>{{#each
              this.workingDrafts key="id"
              as |draft|
            }}<li>
                <span>{{if draft.name draft.name "Untitled draft"}}
                  ·
                  {{if
                    draft.collection_id
                    "Existing collection edit"
                    "New collection"
                  }}
                  ·
                  <time
                    datetime={{draft.updated_at}}
                  >{{draft.updated_at}}</time></span>
                <button
                  type="button"
                  disabled={{this.busy}}
                  {{on "click" (fn this.resumeWorkingDraft draft)}}
                >Resume draft</button>
                <button
                  type="button"
                  disabled={{this.busy}}
                  {{on "click" (fn this.discardSavedDraft draft)}}
                >Discard draft</button>
              </li>{{/each}}</ul>{{else}}<p>No saved working drafts.</p>{{/if}}
      </section>
      {{#if this.error}}<p
          role="alert"
          class="cn-error"
        >{{this.error}}</p>{{/if}}
      {{#if this.message}}<p role="status">{{this.message}}</p>{{/if}}
      <fieldset disabled={{this.busy}}>
        <legend>Collection settings</legend>
        <label>Collection name<input
            value={{this.draft.name}}
            maxlength="500"
            {{on "input" (fn this.field "name")}}
          /></label>
        <label class="cn-checkbox"><input
            type="checkbox"
            aria-describedby="cn-publication-help"
            checked={{this.draft.enabled}}
            {{on "change" (fn this.field "enabled")}}
          />
          <span>Published</span></label>
        <p id="cn-publication-help" class="cn-field-help">Applied when you save.
          Unpublishing hides navigation; it does not delete topics or this
          collection. The Collection Navigator site setting must also be
          enabled.</p>
        <label>Collection overview topic ID<input
            type="number"
            min="1"
            aria-describedby="cn-overview-help"
            value={{this.draft.landing_topic_id}}
            {{on "input" (fn this.field "landing_topic_id")}}
          /></label>
        <p id="cn-overview-help" class="cn-field-help">The existing topic opened
          by Collection overview and Return to this collection. Its content is
          not created or edited here.</p>
        <label>Initial expansion<select
            value={{this.draft.initial_expansion}}
            {{on "change" (fn this.field "initial_expansion")}}
          ><option
              value="expanded"
              selected={{eq this.draft.initial_expansion "expanded"}}
            >Expanded</option><option
              value="top_level"
              selected={{eq this.draft.initial_expansion "top_level"}}
            >Top-level only (groups closed)</option><option
              value="collapsed"
              selected={{eq this.draft.initial_expansion "collapsed"}}
            >Collapsed</option></select></label>
        <p class="cn-field-help">Used when the reader has no saved choices.
          Restore default view clears saved choices and uses this default.</p>
        <fieldset><legend>Display categories (not a restriction on collection
            contents)</legend><div class="cn-category-options">{{#each
              this.categories
              as |category|
            }}<label class="cn-checkbox"><input
                  type="checkbox"
                  checked={{category.checked}}
                  {{on "change" (fn this.category category.id)}}
                /><span>{{category.name}}
                  ({{category.id}})</span></label>{{/each}}</div></fieldset>
        <label>Additional display topic IDs (comma separated)<input
            value={{this.topicContexts}}
            {{on "change" this.contexts}}
          /></label>
        <p>Linked topics can come from any category. Access still follows
          Discourse permissions. Subcategories are not included automatically.</p>
      </fieldset>
      <fieldset disabled={{this.busy}}>
        <legend>Organize</legend>
        <label>Destination group<select
            value={{this.parent}}
            {{on "change" (fn this.text "parent")}}
          ><option value="" selected={{eq this.parent ""}}>Collection root</option>{{#each
              this.groups
              as |group|
            }}<option
                value={{group.id}}
                selected={{eq group.id this.parent}}
              >{{group.pathLabel}}</option>{{/each}}</select></label>
        <label>New group label<input
            value={{this.newLabel}}
            {{on "input" (fn this.text "newLabel")}}
          /></label><button type="button" {{on "click" this.addGroup}}>Add group</button>
        <fieldset class="cn-topic-picker">
          <legend>Browse and add topics</legend>
          <p>Source categories only filter the picker. They do not change the
            collection's display locations. Subcategories are separate choices.</p>
          <button
            type="button"
            class="btn btn-default cn-secondary-action"
            aria-expanded={{this.showPickerCategories}}
            {{on "click" this.togglePickerCategories}}
          >Source categories ({{this.pickerCategoryIds.length}}
            selected)</button>
          {{#if this.showPickerCategories}}
            <div class="cn-category-options">{{#each
                this.pickerCategories
                as |category|
              }}
                <label class="cn-checkbox"><input
                    type="checkbox"
                    checked={{category.checked}}
                    {{on "change" (fn this.pickerCategory category.id)}}
                  /><span>{{category.name}} (#{{category.id}})</span></label>
              {{/each}}</div>
          {{/if}}
          <label>Search topic titles<input
              type="search"
              maxlength="200"
              value={{this.pickerQuery}}
              {{on "input" this.pickerSearch}}
            /></label>
          <p class="cn-field-help">Optional within selected categories. With no
            categories selected, a title search checks across categories.
            Numeric text here searches titles, not topic IDs.</p>
          <button
            type="button"
            class="btn btn-default cn-secondary-action"
            disabled={{this.pickerBusy}}
            {{on "click" (fn this.browseTopics 1)}}
          >Browse topics</button>
          {{#if this.pickerBusy}}<p role="status">Loading topics…</p>{{/if}}
          {{#if this.pickerError}}<p
              role="alert"
              class="cn-error"
            >{{this.pickerError}}</p>{{/if}}
          <p>{{this.pickerPageSummary}}</p>
          <div class="cn-actions">
            <button
              type="button"
              class="btn btn-default cn-secondary-action"
              disabled={{this.pickerBusy}}
              {{on "click" this.selectPickerPage}}
            >Select this page</button>
            <button
              type="button"
              class="btn btn-default cn-secondary-action"
              disabled={{this.pickerPreviousDisabled}}
              {{on "click" (fn this.browseTopics this.pickerPreviousPage)}}
            >Previous page</button>
            <button
              type="button"
              class="btn btn-default cn-secondary-action"
              disabled={{this.pickerNextDisabled}}
              {{on "click" (fn this.browseTopics this.pickerNextPage)}}
            >Next page</button>
          </div>
          <ul class="cn-picker-results">{{#each
              this.pickerRows key="id"
              as |topic|
            }}
              <li><label class="cn-checkbox"><input
                    type="checkbox"
                    aria-label={{topic.selectLabel}}
                    checked={{topic.checked}}
                    disabled={{topic.inCollection}}
                    {{on "change" (fn this.pickTopic topic)}}
                  /><span>{{topic.title}}<span
                      class="cn-topic-meta"
                    >{{topic.category_name}}
                      · #{{topic.id}}
                      {{#unless topic.visible}} · Unlisted{{/unless}}
                      {{#if topic.inCollection}}
                        · Already in collection{{/if}}</span></span></label></li>
            {{/each}}</ul>
          <p><strong>{{this.pickerSelected.length}}
              selected across pages and filters.</strong>
            Nothing is added until you choose Add selected to draft.</p>
          {{#if this.pickerSelected.length}}
            <button
              type="button"
              class="btn btn-default cn-secondary-action"
              aria-expanded={{this.showPickedTopics}}
              {{on "click" this.togglePickedTopics}}
            >Review selected topics</button>
            {{#if this.showPickedTopics}}
              <ul class="cn-picker-results">{{#each
                  this.pickerSelected key="id"
                  as |topic|
                }}
                  <li>{{topic.title}}<span
                      class="cn-topic-meta"
                    >{{topic.category_name}} · #{{topic.id}}</span>
                    <button
                      type="button"
                      class="btn btn-default cn-secondary-action"
                      {{on "click" (fn this.unpickTopic topic.id)}}
                    >Remove #{{topic.id}} from selection</button></li>
                {{/each}}</ul>
            {{/if}}
          {{/if}}
          <p><strong>Batch destination:</strong>
            {{this.batchDestination}}. Change Destination group above to add
            elsewhere.</p>
          {{#if this.itemDirty}}<p>Apply or Cancel the unfinished item edit
              before adding this batch. Its changes are still in that panel.</p>{{/if}}
          <div class="cn-actions">
            <button
              type="button"
              class="btn btn-primary"
              disabled={{this.batchDisabled}}
              {{on "click" this.addPickedTopics}}
            >Add selected to draft ({{this.pickerSelected.length}})</button>
            <button
              type="button"
              class="btn btn-default cn-secondary-action"
              {{on "click" this.clearPickerSelection}}
            >Clear selection</button>
          </div>
          <p
            class="cn-batch-status"
            role="status"
            aria-live="polite"
          >{{this.pickerMessage}}</p>
          <p class="cn-field-help">Adds topic links in selection order. Existing
            entries are skipped. This does not save the collection; Cancel below
            discards the draft, and an available Undo move is kept.</p>
        </fieldset>
        <button
          type="button"
          class="btn btn-default cn-secondary-action"
          aria-expanded={{this.showSingleLookup}}
          {{on "click" this.toggleSingleLookup}}
        >Add one topic by ID or title</button>
        {{#if this.showSingleLookup}}
          <label>Find existing topics by title or ID<input
              value={{this.topicQuery}}
              {{on "input" (fn this.text "topicQuery")}}
            /></label><button type="button" {{on "click" this.lookup}}>Find
            topics</button>
          <ul>{{#each this.results as |topic|}}<li>{{topic.title}}
                (#{{topic.id}})
                <button
                  type="button"
                  {{on "click" (fn this.addTopic topic)}}
                >Add topic</button></li>{{/each}}</ul>
        {{/if}}
        <div class="cn-actions"><button
            type="button"
            {{on "click" this.moveSelected}}
          >Move selected branches to destination</button><button
            type="button"
            {{on "click" this.removeSelected}}
          >Remove selected navigation entries</button></div>
        <p role="status" aria-live="polite">{{this.moveMessage}}</p>
        {{#if this.moveUndo}}<button
            type="button"
            class="btn btn-default cn-secondary-action"
            disabled={{this.busy}}
            {{on "click" this.undoLastMove}}
          >Undo move</button>{{/if}}
        {{#if this.moveError}}<p
            role="alert"
            class="cn-error"
          >{{this.moveError}}</p>{{/if}}
        <label>Find in this collection (title or topic ID)<input
            type="search"
            value={{this.find}}
            {{on "input" (fn this.text "find")}}
          /></label>
        <ul class="cn-editor-outline">{{#each this.rows key="id" as |row|}}<li
              style={{row.style}}
            >
              <label class="cn-checkbox"><input
                  type="checkbox"
                  checked={{row.checked}}
                  {{on "change" (fn this.select row.id)}}
                /><span class="sr-only">Select {{row.title}}</span></label>
              <button
                type="button"
                class="cn-edit-item"
                {{on "click" (fn this.edit row.id)}}
              >{{row.title}}</button>
              {{#if row.unavailable}}<span class="cn-error">Unavailable target</span>{{/if}}{{#if
                row.unlisted
              }}<span>Unlisted: hidden from readers</span>{{/if}}
              <button
                type="button"
                aria-label={{row.upLabel}}
                {{on "click" (fn this.nudge row.id -1)}}
              >↑</button><button
                type="button"
                aria-label={{row.downLabel}}
                {{on "click" (fn this.nudge row.id 1)}}
              >↓</button>
            </li>{{/each}}</ul>
        {{#if this.editing}}<fieldset><legend>{{if
                this.itemEdit.isNew
                "Add item"
                "Edit item"
              }}</legend>
            <p>Changes stay in this panel until Apply to draft. Cancel closes
              the panel without changing the collection draft.</p>
            {{#if this.itemEdit.isNew}}<p>Destination:
                {{this.itemDestination}}</p>{{/if}}
            {{#if this.itemError}}<p
                role="alert"
                class="cn-error"
              >{{this.itemError}}</p>{{/if}}
            <label>Navigation label<input
                value={{this.editing.label}}
                maxlength="500"
                {{on "input" (fn this.itemField "label")}}
              /></label><p>Leave a topic label blank to follow its current
              title.</p>
            {{#if this.isGroup}}
              <label>Group overview topic ID (optional)<input
                  type="number"
                  min="1"
                  value={{this.editing.overview_topic_id}}
                  {{on "change" (fn this.itemField "overview_topic_id")}}
                /></label>
              <label>Group initial expansion<select
                  value={{this.expandedValue}}
                  {{on "change" (fn this.itemField "expanded")}}
                ><option
                    value="inherit"
                    selected={{eq this.expandedValue "inherit"}}
                  >Collection default</option><option
                    value="true"
                    selected={{eq this.expandedValue "true"}}
                  >Expanded</option><option
                    value="false"
                    selected={{eq this.expandedValue "false"}}
                  >Collapsed</option></select></label>
            {{else}}<label>Topic ID<input
                  type="number"
                  min="1"
                  value={{this.editing.topic_id}}
                  {{on "change" (fn this.itemField "topic_id")}}
                /></label>{{/if}}
            <div class="cn-actions">
              <button
                type="button"
                class="btn btn-primary"
                {{on "click" this.applyItem}}
              >Apply to draft</button>
              <button
                type="button"
                class="btn btn-default cn-secondary-action"
                {{on "click" this.cancelItem}}
              >Cancel</button>
            </div>
          </fieldset>{{/if}}
      </fieldset>
      <fieldset disabled={{this.busy}}><legend>Import, export and preview</legend>
        <label>Import navigation JSON into this draft<input
            type="file"
            accept="application/json,.json"
            {{on "change" this.importFile}}
          /></label>
        <button type="button" {{on "click" this.exportDraft}}>Export current
          draft</button><button
          type="button"
          {{on "click" this.showPreview}}
        >Preview draft</button>
        <p>Imports from another collection receive fresh item identities.
          Same-collection exports preserve identities. Imports do not publish
          until Save.</p>
        {{#if this.preview}}<section
            class="cn-preview"
            aria-label="Draft preview"
          ><h2>{{this.draft.name}}</h2><p>Structure preview only; reader
              permissions are applied by the server after publishing. No reader
              preferences are changed here.</p>
            <label>Preview active topic ID<input
                type="number"
                min="1"
                {{on "change" this.previewTopic}}
              /></label>
            <ul>{{#each this.previewRows key="id" as |row|}}<li
                  style={{row.style}}
                >{{#if row.group}}<button
                      type="button"
                      aria-expanded={{if row.open "true" "false"}}
                      {{on "click" (fn this.previewToggle row)}}
                    >{{if row.open "▾" "▸"}} {{row.label}}</button>{{else}}<span
                    >{{row.label}}</span>{{/if}}</li>{{/each}}</ul>
          </section>{{/if}}
      </fieldset>
      <p>{{this.summary}}</p>
      <p role="status" class="cn-draft-status">{{this.workingStatusText}}</p>
      {{#if this.workingError}}<p
          role="alert"
          class="cn-error"
        >{{this.workingError}}</p>
        <button
          type="button"
          disabled={{this.busy}}
          {{on "click" this.copyWorkingDraft}}
        >Save draft as copy</button>
      {{/if}}
      <div class="cn-actions"><button
          type="button"
          class="btn btn-default cn-secondary-action"
          disabled={{this.busy}}
          {{on "click" this.saveWorkingDraftButton}}
        >Save draft</button><button
          type="button"
          class="btn btn-primary"
          disabled={{this.saveDisabled}}
          {{on "click" this.save}}
        >Save collection</button><button
          type="button"
          class="btn btn-default cn-secondary-action"
          title="Discard this working draft without changing the saved collection"
          disabled={{this.busy}}
          {{on "click" this.cancelCollection}}
        >Cancel</button></div>
      {{#if this.record}}<button
          type="button"
          disabled={{this.busy}}
          {{on "click" this.history}}
        >Saved versions</button><ul>{{#each this.versions as |version|}}<li
            >Revision
              {{version.revision}}
              ·
              {{version.created_at}}
              <button
                type="button"
                disabled={{this.busy}}
                {{on "click" (fn this.restore version)}}
              >Restore</button></li>{{/each}}</ul>{{/if}}
    </section>
  </template>
}
