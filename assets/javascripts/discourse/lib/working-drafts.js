const STATE_KEYS = [
  "itemEdit",
  "moveUndo",
  "moveMessage",
  "selected",
  "parent",
  "newLabel",
  "find",
  "topicQuery",
  "pickerCategoryIds",
  "pickerQuery",
  "pickerSelected",
];
const MAX_BYTES = 4 * 1024 * 1024 + 262144;

export async function confirmWorkingDraftDiscard(editor) {
  const session = editor.workingSession;
  if (
    !editor.dirty &&
    !session?.revision &&
    !session?.pending &&
    !session?.rejectedError
  ) {
    return true;
  }
  return editor.dialog.yesNoConfirm({
    message:
      "Discard this working draft, including saved draft copies and unfinished item edits? The saved collection will not change.",
  });
}

// Shared production orchestration: the GJS actions delegate here so sequencing
// regressions exercise the same decisions as the live editor.
export async function cancelWorkingDraft(editor, { onDiscard, onError }) {
  if (editor.busy) {
    return false;
  }
  const session = editor.workingSession;
  editor.importer.invalidate();
  if (
    !(await confirmWorkingDraftDiscard(editor)) ||
    editor.busy ||
    editor.workingSession !== session ||
    editor.isDestroying ||
    editor.isDestroyed
  ) {
    return false;
  }
  editor.busy = true;
  try {
    if (session.disposed || session.removing) {
      throw new Error(
        "This working draft is already closing. Reload the draft list before continuing."
      );
    }
    if (
      session.pending ||
      session.revision ||
      session.inFlight ||
      session.rejectedError
    ) {
      // pending can be null and revision zero while a first save has already
      // committed or is still unresolved. Never reset before revision-checked
      // cleanup acknowledges success. Ambiguous/failed outcomes remain visible.
      await session.discard();
    }
    if (
      editor.workingSession !== session ||
      editor.isDestroying ||
      editor.isDestroyed
    ) {
      return false;
    }
    onDiscard(session);
    return true;
  } catch (error) {
    editor.workingError =
      "Working draft was not discarded. Keep this tab open and reload the draft list to reconcile the saved revision before trying again.";
    onError(error);
    return false;
  } finally {
    editor.busy = false;
  }
}

function unsafeWorkingDraft(editor) {
  const session = editor.workingSession;
  if (session?.rejectedError) {
    return true;
  }
  if (!editor.dirty && !session?.pending && !session?.inFlight) {
    return false;
  }
  return !session?.matches(captureWorkingDraft(editor));
}

export function guardWorkingDraftUnload(editor, event) {
  if (unsafeWorkingDraft(editor)) {
    event.preventDefault();
    event.returnValue = "";
  }
}

export async function guardWorkingDraftRoute(editor, transition) {
  if (transition.isAborted || editor.allowExit || !unsafeWorkingDraft(editor)) {
    return;
  }
  transition.abort();
  try {
    await editor.saveWorkingDraft();
    // Typing/rejection can occur while an older request is in flight. Its
    // acknowledgement alone is not proof that the current editor is safe.
    if (unsafeWorkingDraft(editor)) {
      throw new Error("Current working state has not been acknowledged.");
    }
    editor.allowExit = true;
    transition.retry();
  } catch {
    editor.workingError =
      "Your working draft could not be saved. Keep this tab open and try Save draft again before leaving.";
  }
}

export async function replaceWorkingDraft(
  editor,
  { confirm, request, apply, onError, onSuperseded }
) {
  if (editor.busy) {
    return false;
  }
  const session = editor.workingSession;
  const record = editor.record;
  const isCurrent = () =>
    editor.workingSession === session &&
    editor.record === record &&
    !editor.isDestroying &&
    !editor.isDestroyed;
  const snapshot = () => JSON.stringify(captureWorkingDraft(editor));
  const changedError = () =>
    new Error(
      "Current working state changed while waiting. The editor has not been replaced."
    );
  let ownsBusy = false;
  try {
    const original = snapshot();
    if (confirm && !(await confirm())) {
      return false;
    }
    if (!isCurrent() || editor.busy) {
      return false;
    }
    if (snapshot() !== original) {
      throw changedError();
    }
    editor.busy = true;
    ownsBusy = true;
    if (!session || session.disposed || session.removing) {
      throw new Error(
        "This working draft is closing. Wait before replacing the editor."
      );
    }
    if (unsafeWorkingDraft(editor)) {
      await editor.saveWorkingDraft();
    }
    if (!isCurrent()) {
      return false;
    }
    if (snapshot() !== original || unsafeWorkingDraft(editor)) {
      throw changedError();
    }
    const result = await request();
    if (!isCurrent()) {
      return false;
    }
    if (snapshot() !== original || unsafeWorkingDraft(editor)) {
      // A Restore POST may have completed even though newer editor work now
      // prevents accepting its returned document. Report that known outcome,
      // but never overwrite the current unfinished state or rebase it silently.
      onSuperseded?.(result);
      throw changedError();
    }
    apply(result);
    return true;
  } catch (error) {
    if (isCurrent()) {
      editor.workingError =
        "Current unfinished work was not replaced. Keep this tab open; save it or explicitly Cancel it before trying again.";
      onError(error);
    }
    return false;
  } finally {
    if (ownsBusy && !editor.isDestroying && !editor.isDestroyed) {
      editor.busy = false;
    }
  }
}

export function captureWorkingDraft(editor) {
  const state = { document: editor.draft };
  STATE_KEYS.forEach((key) => {
    state[key] = editor[key];
  });
  return JSON.parse(
    JSON.stringify({
      format: 1,
      collection_id: editor.record?.id || null,
      base_revision: editor.record?.revision || null,
      state,
    })
  );
}

export function recoveredWorkingState(payload) {
  const doc = payload?.state?.document;
  const input = payload?.state;
  const object = (value) =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  const node = (value) =>
    object(value) &&
    typeof value.id === "string" &&
    ["group", "topic"].includes(value.kind);
  if (
    payload?.format !== 1 ||
    !object(input) ||
    !object(doc) ||
    doc.format !== 1 ||
    typeof doc.name !== "string" ||
    typeof doc.enabled !== "boolean" ||
    !Array.isArray(doc.category_ids) ||
    !Array.isArray(doc.topic_ids) ||
    !["expanded", "top_level", "collapsed"].includes(doc.initial_expansion) ||
    !Array.isArray(doc.nodes) ||
    !doc.nodes.every(node) ||
    (input.itemEdit != null &&
      (!object(input.itemEdit) || !node(input.itemEdit.node))) ||
    (input.moveUndo != null && !object(input.moveUndo)) ||
    ["selected", "pickerCategoryIds", "pickerSelected"].some(
      (key) => key in input && !Array.isArray(input[key])
    ) ||
    [
      "parent",
      "newLabel",
      "find",
      "topicQuery",
      "pickerQuery",
      "moveMessage",
    ].some((key) => key in input && typeof input[key] !== "string")
  ) {
    throw new Error(
      "This working draft format cannot be recovered by this version. It has not been discarded."
    );
  }
  const state = { document: payload.state.document };
  STATE_KEYS.forEach((key) => {
    if (key in payload.state) {
      state[key] = payload.state[key];
    }
  });
  return JSON.parse(JSON.stringify(state));
}

// Serial writes + server revision checks: an old response never claims newer
// typing is safe, and two tabs cannot silently overwrite a resumed draft.
export class WorkingDraftSession {
  constructor({
    id,
    revision = 0,
    write,
    remove,
    onStatus = () => {},
    schedule = (callback, delay) => globalThis.setTimeout(callback, delay),
    unschedule = (timer) => globalThis.clearTimeout(timer),
    delay = 700,
  }) {
    Object.assign(this, {
      id,
      revision,
      write,
      remove,
      onStatus,
      schedule,
      unschedule,
      delay,
    });
    this.pending = null;
    this.saved = null;
    this.timer = null;
    this.inFlight = null;
    this.disposed = false;
    this.removing = false;
    this.rejectedError = null;
  }

  get safe() {
    return Boolean(this.pending && this.pending.signature === this.saved);
  }

  matches(payload) {
    return this.saved !== null && JSON.stringify(payload) === this.saved;
  }

  seed(payload) {
    this.setPending(payload);
    this.saved = this.pending.signature;
  }

  setPending(payload) {
    const signature = JSON.stringify(payload);
    if (new TextEncoder().encode(signature).length > MAX_BYTES) {
      throw new Error(
        "Working draft is too large to save. Keep this tab open."
      );
    }
    this.pending = { signature, payload: JSON.parse(signature) };
  }

  changed(payload) {
    if (this.disposed || this.removing) {
      return;
    }
    try {
      this.setPending(payload);
      this.rejectedError = null;
      this.onStatus(this.safe ? "saved" : "pending");
      if (this.timer !== null) {
        this.unschedule(this.timer);
      }
      if (!this.safe) {
        this.timer = this.schedule(() => {
          this.timer = null;
          this.flush().catch(() => {});
        }, this.delay);
      }
    } catch (error) {
      if (this.timer !== null) {
        this.unschedule(this.timer);
        this.timer = null;
      }
      this.saved = null;
      this.pending = null;
      this.rejectedError = error;
      this.onStatus("error", error);
      throw error;
    }
  }

  async flush() {
    if (this.timer !== null) {
      this.unschedule(this.timer);
      this.timer = null;
    }
    if (this.disposed || this.removing) {
      return;
    }
    if (this.inFlight) {
      await this.inFlight;
      return this.flush();
    }
    if (!this.pending || this.safe) {
      return;
    }
    const pending = this.pending;
    this.onStatus("saving");
    this.inFlight = (async () => {
      try {
        const result = await this.write(
          this.id,
          pending.payload,
          this.revision
        );
        if (result.id !== this.id || result.revision !== this.revision + 1) {
          throw new Error(
            "Unexpected working draft response. Keep this tab open and reload the draft list before continuing."
          );
        }
        this.revision = result.revision;
        this.saved = pending.signature;
        if (!this.disposed && !this.removing) {
          this.onStatus(
            this.rejectedError ? "error" : this.safe ? "saved" : "pending",
            this.rejectedError,
            result
          );
        }
      } catch (error) {
        if (!this.disposed && !this.removing) {
          this.onStatus("error", this.rejectedError || error);
        }
        throw error;
      }
    })();
    try {
      await this.inFlight;
    } finally {
      this.inFlight = null;
    }
    if (!this.safe) {
      return this.flush();
    }
  }

  async discard() {
    if (this.disposed || this.removing) {
      return;
    }
    this.removing = true;
    if (this.timer !== null) {
      this.unschedule(this.timer);
      this.timer = null;
    }
    try {
      if (this.inFlight) {
        await this.inFlight;
      }
      await this.remove(this.id, this.revision);
      this.dispose();
    } catch (error) {
      this.removing = false;
      this.onStatus("error", error);
      throw error;
    }
  }

  dispose() {
    if (this.timer !== null) {
      this.unschedule(this.timer);
    }
    this.timer = null;
    this.disposed = true;
  }
}
