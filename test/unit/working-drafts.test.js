import assert from "node:assert/strict";
import test from "node:test";
import { freshDocument } from "../../assets/javascripts/discourse/lib/collection-editor.js";
import {
  captureWorkingDraft,
  confirmWorkingDraftDiscard,
  recoveredWorkingState,
  WorkingDraftSession,
} from "../../assets/javascripts/discourse/lib/working-drafts.js";

function editor() {
  return {
    record: { id: "collection", revision: 4 },
    draft: freshDocument(),
    itemEdit: null,
    moveUndo: null,
    moveMessage: "",
    selected: [],
    parent: "",
    newLabel: "New group",
    find: "",
    topicQuery: "",
    pickerCategoryIds: [],
    pickerQuery: "",
    pickerSelected: [],
  };
}
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function fixture(overrides = {}) {
  const timers = new Map();
  let timer = 0;
  const writes = [];
  const removals = [];
  const statuses = [];
  const session = new WorkingDraftSession({
    id: "working-id",
    delay: 700,
    schedule: (fn) => {
      timers.set(++timer, fn);
      return timer;
    },
    unschedule: (id) => timers.delete(id),
    write: async (id, payload, revision) => {
      writes.push({ id, payload, revision });
      return { id, revision: revision + 1 };
    },
    remove: async (id, revision) => removals.push({ id, revision }),
    onStatus: (status, error) => statuses.push({ status, error }),
    ...overrides,
  });
  return { session, writes, removals, statuses, timers };
}
const payload = (name) => {
  const e = editor();
  e.draft.name = name;
  return captureWorkingDraft(e);
};

test("default timers keep the global receiver for autosave, manual flush and cancellation", async (t) => {
  const timers = new Map();
  let timer = 0;
  t.mock.method(globalThis, "setTimeout", function (callback, delay) {
    assert.equal(
      this,
      globalThis,
      "native browser timer needs its global receiver"
    );
    assert.equal(delay, 700);
    timers.set(++timer, callback);
    return timer;
  });
  t.mock.method(globalThis, "clearTimeout", function (id) {
    assert.equal(
      this,
      globalThis,
      "native browser cancellation needs its global receiver"
    );
    timers.delete(id);
  });
  const writes = [];
  const removals = [];
  const session = new WorkingDraftSession({
    id: "default-timers",
    write: async (id, value, revision) => {
      writes.push(value.state.document.name);
      return { id, revision: revision + 1 };
    },
    remove: async (id, revision) => removals.push({ id, revision }),
  });

  session.changed(payload("First"));
  session.changed(payload("Latest"));
  assert.equal(timers.size, 1);
  const [id, callback] = [...timers][0];
  timers.delete(id);
  callback();
  await session.flush();
  assert.deepEqual(writes, ["Latest"]);
  assert.equal(session.safe, true);

  session.changed(payload("Manual save"));
  await session.flush();
  assert.equal(timers.size, 0);
  assert.deepEqual(writes, ["Latest", "Manual save"]);

  session.changed(payload("Discard pending"));
  await session.discard();
  assert.equal(timers.size, 0);
  assert.deepEqual(removals, [{ id: "default-timers", revision: 2 }]);
  assert.deepEqual(writes, ["Latest", "Manual save"]);

  const disposed = new WorkingDraftSession({ id: "disposed" });
  disposed.changed(payload("Dispose pending"));
  disposed.dispose();
  assert.equal(timers.size, 0);
});

test("working draft captures existing/new work, unfinished panels, picker selection and Undo independently", () => {
  const e = editor();
  e.itemEdit = {
    isNew: true,
    node: { id: "branch", kind: "group", label: "Unfinished" },
  };
  e.moveUndo = { selected: ["branch"] };
  e.pickerSelected = [{ id: 42, title: "Selected topic" }];
  const saved = captureWorkingDraft(e);
  e.draft.name = "Later";
  e.itemEdit.node.label = "Later panel";
  assert.equal(saved.state.document.name, "New collection");
  assert.equal(saved.state.itemEdit.node.label, "Unfinished");
  assert.equal(saved.collection_id, "collection");
  assert.equal(saved.base_revision, 4);
  assert.deepEqual(recoveredWorkingState(saved), saved.state);
  const recovered = recoveredWorkingState(saved);
  recovered.document.name = "Separate copy";
  assert.equal(saved.state.document.name, "New collection");
  e.record = null;
  assert.equal(captureWorkingDraft(e).collection_id, null);
  assert.equal(captureWorkingDraft(e).base_revision, null);
});

test("manual Save draft flushes the autosave queue without publishing a collection", async () => {
  const f = fixture();
  f.session.changed(payload("Unsaved navigation"));
  assert.equal(f.session.safe, false);
  assert.equal(f.timers.size, 1);
  await f.session.flush();
  assert.equal(f.timers.size, 0);
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].revision, 0);
  assert.equal(f.writes[0].payload.state.document.name, "Unsaved navigation");
  assert.equal(f.session.safe, true);
  await f.session.flush();
  assert.equal(f.writes.length, 1);
});

test("leave-screen safety compares the actual current state, not only an older queued snapshot", async () => {
  const f = fixture();
  const saved = payload("Saved text");
  f.session.changed(saved);
  await f.session.flush();
  assert.equal(f.session.matches(saved), true);
  assert.equal(f.session.matches(payload("A change not yet queued")), false);
  assert.equal(f.session.matches({ ...saved, base_revision: 5 }), false);
});

test("autosave coalesces typing and only persists the latest queued snapshot", async () => {
  const f = fixture();
  f.session.changed(payload("One"));
  f.session.changed(payload("Two"));
  assert.equal(f.timers.size, 1);
  [...f.timers.values()][0]();
  await f.session.flush();
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].payload.state.document.name, "Two");
});

test("typing during a pending response serializes a newer write and never reports stale text as saved", async () => {
  const first = deferred();
  const second = deferred();
  const writes = [];
  const f = fixture({
    write: (id, p, revision) => {
      writes.push({ p, revision });
      return writes.length === 1 ? first.promise : second.promise;
    },
  });
  f.session.changed(payload("One"));
  const flushing = f.session.flush();
  f.session.changed(payload("Two"));
  first.resolve({ id: "working-id", revision: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    writes.map((w) => w.revision),
    [0, 1]
  );
  assert.equal(f.session.safe, false);
  assert.equal(
    f.statuses.some((s) => s.status === "saved"),
    false
  );
  second.resolve({ id: "working-id", revision: 2 });
  await flushing;
  assert.equal(f.session.safe, true);
  assert.equal(writes[1].p.state.document.name, "Two");
});

test("parallel manual saves do not issue competing revisions", async () => {
  const pending = deferred();
  let writes = 0;
  const f = fixture({
    write: () => {
      writes++;
      return pending.promise;
    },
  });
  f.session.changed(payload("One"));
  const a = f.session.flush();
  const b = f.session.flush();
  pending.resolve({ id: "working-id", revision: 1 });
  await Promise.all([a, b]);
  assert.equal(writes, 1);
  assert.equal(f.session.revision, 1);
});

test("an older acknowledgement preserves the actionable error for newer oversized work", async () => {
  const response = deferred();
  const writes = [];
  const f = fixture({
    write: (id, value, revision) => {
      writes.push({ id, value, revision });
      return response.promise;
    },
  });
  f.session.changed(payload("Valid older snapshot"));
  const flushing = f.session.flush();
  let rejected;
  assert.throws(
    () => f.session.changed(payload("x".repeat(5 * 1024 * 1024))),
    (error) => {
      rejected = error;
      return /too large/.test(error.message);
    }
  );
  response.resolve({ id: "working-id", revision: 1 });
  await flushing;
  assert.equal(f.statuses.at(-1).status, "error");
  assert.equal(f.statuses.at(-1).error, rejected);
  assert.equal(f.session.pending, null);
  assert.equal(f.session.safe, false);
  assert.equal(f.timers.size, 0);
  await f.session.flush();
  assert.equal(writes.length, 1, "no snapshot exists to retry automatically");
});

test("a newer rejected snapshot cancels its obsolete timer and survives an older write failure", async () => {
  const response = deferred();
  const f = fixture({ write: () => response.promise });
  f.session.changed(payload("In flight"));
  const flushing = f.session.flush();
  f.session.changed(payload("Queued before rejection"));
  assert.equal(f.timers.size, 1);
  assert.throws(
    () => f.session.changed(payload("x".repeat(5 * 1024 * 1024))),
    /too large/
  );
  const rejected = f.statuses.at(-1).error;
  assert.equal(f.timers.size, 0);
  response.reject(new Error("older request offline"));
  await assert.rejects(flushing, /older request offline/);
  assert.equal(f.statuses.at(-1).status, "error");
  assert.equal(f.statuses.at(-1).error, rejected);
  await f.session.flush();
  assert.equal(f.statuses.at(-1).error, rejected);
});

test("a valid edit after a rejected snapshot clears that error and saves only the corrected work", async () => {
  const response = deferred();
  const writes = [];
  const f = fixture({
    write: async (id, value, revision) => {
      writes.push({ value, revision });
      return writes.length === 1
        ? response.promise
        : { id, revision: revision + 1 };
    },
  });
  f.session.changed(payload("Older"));
  const flushing = f.session.flush();
  assert.throws(
    () => f.session.changed(payload("x".repeat(5 * 1024 * 1024))),
    /too large/
  );
  f.session.changed(payload("Corrected current work"));
  assert.equal(f.statuses.at(-1).status, "pending");
  assert.equal(f.statuses.at(-1).error, undefined);
  response.resolve({ id: "working-id", revision: 1 });
  await flushing;
  assert.equal(f.session.safe, true);
  assert.equal(f.statuses.at(-1).status, "saved");
  assert.deepEqual(
    writes.map((entry) => entry.revision),
    [0, 1]
  );
  assert.equal(writes[1].value.state.document.name, "Corrected current work");
});

test("Cancel confirms pending picker-only and label-only work before its first acknowledgement", async (t) => {
  for (const savedCollection of [false, true]) {
    for (const change of ["pickerSelected", "newLabel"]) {
      await t.test(
        `${savedCollection ? "existing" : "new"} ${change}`,
        async () => {
          const e = editor();
          if (!savedCollection) {
            e.record = null;
          }
          e.dirty = false;
          e[change] =
            change === "pickerSelected"
              ? [{ id: 42, title: "Picked" }]
              : "Pending label";
          const f = fixture();
          e.workingSession = f.session;
          f.session.changed(captureWorkingDraft(e));
          const pending = f.session.pending;
          const state = JSON.stringify(captureWorkingDraft(e));
          let confirmations = 0;
          let accept = false;
          e.dialog = {
            yesNoConfirm: async ({ message }) => {
              confirmations++;
              assert.match(message, /unfinished item edits/);
              return accept;
            },
          };
          assert.equal(await confirmWorkingDraftDiscard(e), false);
          assert.equal(confirmations, 1);
          assert.equal(f.session.revision, 0);
          assert.equal(f.session.pending, pending);
          assert.equal(f.session.disposed, false);
          assert.equal(JSON.stringify(captureWorkingDraft(e)), state);
          assert.equal(f.timers.size, 1);
          assert.equal(f.removals.length, 0);
          accept = true;
          assert.equal(await confirmWorkingDraftDiscard(e), true);
          await f.session.discard();
          assert.equal(confirmations, 2);
          assert.equal(f.timers.size, 0);
          assert.deepEqual(f.removals, [{ id: "working-id", revision: 0 }]);
          assert.equal(f.writes.length, 0);
        }
      );
    }
  }
});

test("Cancel skips only pristine work and still confirms acknowledged, dirty or rejected work", async () => {
  const e = editor();
  const f = fixture();
  e.workingSession = f.session;
  e.dirty = false;
  let confirmations = 0;
  e.dialog = {
    yesNoConfirm: async () => {
      confirmations++;
      return false;
    },
  };
  assert.equal(await confirmWorkingDraftDiscard(e), true);
  assert.equal(confirmations, 0);
  e.dirty = true;
  assert.equal(await confirmWorkingDraftDiscard(e), false);
  e.dirty = false;
  f.session.revision = 1;
  assert.equal(await confirmWorkingDraftDiscard(e), false);
  f.session.revision = 0;
  assert.throws(
    () => f.session.changed(payload("x".repeat(5 * 1024 * 1024))),
    /too large/
  );
  assert.equal(f.session.pending, null);
  assert.equal(await confirmWorkingDraftDiscard(e), false);
  assert.equal(confirmations, 3);
  assert.equal(f.removals.length, 0);
});

test("discard cancels queued autosave and delayed callbacks cannot recreate a draft", async () => {
  const f = fixture();
  f.session.changed(payload("Discard"));
  const late = [...f.timers.values()][0];
  await f.session.discard();
  late();
  await f.session.flush();
  assert.equal(f.writes.length, 0);
  assert.deepEqual(f.removals, [{ id: "working-id", revision: 0 }]);
  assert.equal(f.session.disposed, true);
});

test("discard waits for the actual in-flight revision and suppresses a newer queued save", async () => {
  const pending = deferred();
  let writes = 0;
  const f = fixture({
    write: () => {
      writes++;
      return pending.promise;
    },
  });
  f.session.changed(payload("One"));
  const flushing = f.session.flush();
  f.session.changed(payload("Two"));
  const discarding = f.session.discard();
  pending.resolve({ id: "working-id", revision: 1 });
  await Promise.all([flushing, discarding]);
  assert.equal(writes, 1);
  assert.deepEqual(f.removals, [{ id: "working-id", revision: 1 }]);
});

test("save failure retains pending data, reports unsafe state and can be retried explicitly", async () => {
  let attempts = 0;
  const f = fixture({
    write: async (id, p, revision) => {
      if (++attempts === 1) {
        throw new Error("offline");
      }
      return { id, revision: revision + 1 };
    },
  });
  f.session.changed(payload("Keep my work"));
  await assert.rejects(f.session.flush(), /offline/);
  assert.equal(f.session.safe, false);
  assert.equal(f.session.pending.payload.state.document.name, "Keep my work");
  assert.equal(f.statuses.at(-1).status, "error");
  assert.equal(attempts, 1);
  await f.session.flush();
  assert.equal(f.session.safe, true);
});

test("unexpected responses and revision conflicts never claim durable success or delete work", async () => {
  const f = fixture({ write: async () => ({ id: "other", revision: 99 }) });
  f.session.changed(payload("Keep"));
  await assert.rejects(f.session.flush(), /Unexpected/);
  assert.equal(f.session.revision, 0);
  assert.equal(f.session.safe, false);
  assert.equal(f.removals.length, 0);
  const g = fixture({
    revision: 2,
    write: async () => {
      throw new Error("conflict");
    },
  });
  g.session.seed(payload("Stored"));
  g.session.changed(payload("Local edits"));
  await assert.rejects(g.session.flush(), /conflict/);
  assert.equal(g.session.revision, 2);
  assert.equal(g.session.pending.payload.state.document.name, "Local edits");
});

test("failed discard retains the editor and propagates the error instead of claiming cancellation", async () => {
  const f = fixture({
    remove: async () => {
      throw new Error("conflict");
    },
  });
  f.session.seed(payload("Stored"));
  await assert.rejects(f.session.discard(), /conflict/);
  assert.equal(f.session.disposed, false);
  assert.equal(f.session.removing, false);
  assert.equal(f.session.pending.payload.state.document.name, "Stored");
});

test("resumed base revision and incomplete field values survive without publishing or rebasing", () => {
  const e = editor();
  e.draft.name = "";
  const saved = captureWorkingDraft(e);
  const f = fixture({ revision: 8 });
  f.session.seed(saved);
  assert.equal(f.session.safe, true);
  assert.equal(f.session.revision, 8);
  assert.equal(f.session.pending.payload.base_revision, 4);
  assert.equal(recoveredWorkingState(saved).document.name, "");
});

test("oversized and unknown/corrupt recovery data cannot be misreported as saved or applied", async () => {
  const f = fixture();
  f.session.seed(payload("Previously stored"));
  assert.throws(
    () => f.session.changed(payload("x".repeat(5 * 1024 * 1024))),
    /too large/
  );
  await f.session.flush();
  assert.equal(f.session.safe, false);
  assert.equal(f.writes.length, 0);
  for (const change of [
    { format: 999 },
    { state: { document: null } },
    { state: { document: { nodes: [null] } } },
  ]) {
    assert.throws(
      () => recoveredWorkingState({ ...payload("A"), ...change }),
      /cannot be recovered/
    );
  }
});

test("disposing a former editor cancels its timer and does not affect another draft session", async () => {
  const old = fixture();
  const current = fixture();
  old.session.changed(payload("Old"));
  old.session.dispose();
  await old.session.flush();
  current.session.changed(payload("Current"));
  await current.session.flush();
  assert.equal(old.writes.length, 0);
  assert.equal(current.writes.length, 1);
});
