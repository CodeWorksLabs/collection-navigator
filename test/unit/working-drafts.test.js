import assert from "node:assert/strict";
import test from "node:test";
import {
  freshDocument,
  savedVersionMatches,
} from "../../assets/javascripts/discourse/lib/collection-editor.js";
import {
  cancelWorkingDraft,
  captureWorkingDraft,
  confirmWorkingDraftDiscard,
  guardWorkingDraftRoute,
  guardWorkingDraftUnload,
  recoveredWorkingState,
  replaceWorkingDraft,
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

function cancelFlow(overrides = {}) {
  const f = fixture(overrides);
  const e = editor();
  Object.assign(e, {
    workingSession: f.session,
    busy: false,
    dirty: false,
    allowExit: false,
    workingError: "",
    message: "",
    workingDrafts: [{ id: f.session.id }],
    importer: { invalidate() {} },
    dialog: { yesNoConfirm: async () => true },
    saveWorkingDraft: async () => {
      f.session.changed(captureWorkingDraft(e));
      await f.session.flush();
    },
  });
  const errors = [];
  let resets = 0;
  const cancel = () =>
    cancelWorkingDraft(e, {
      onError: (error) => errors.push(error),
      onDiscard: (session) => {
        e.workingDrafts = e.workingDrafts.filter(
          (entry) => entry.id !== session.id
        );
        session.dispose();
        resets++;
        e.message = "Discard complete";
      },
    });
  return { ...f, e, errors, cancel, resets: () => resets };
}

function transition() {
  return {
    isAborted: false,
    aborted: 0,
    retried: 0,
    abort() {
      this.isAborted = true;
      this.aborted++;
    },
    retry() {
      this.retried++;
    },
  };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

function replacementFlow(kind, overrides = {}) {
  const f = cancelFlow(overrides.session);
  const requests = [];
  const applied = [];
  const superseded = [];
  const originRecord = f.e.record;
  const replace = () =>
    replaceWorkingDraft(f.e, {
      confirm:
        kind === "restore"
          ? overrides.confirm || (async () => true)
          : undefined,
      request: async () => {
        requests.push({
          kind,
          id: originRecord?.id,
          expected_revision: originRecord?.revision,
        });
        return overrides.request
          ? overrides.request()
          : { id: "replacement", revision: 7 };
      },
      apply: (result) => {
        applied.push(result);
        f.session.dispose();
        f.e.record = result;
        f.e.draft = freshDocument();
        f.e.newLabel = "Replacement label";
        f.e.pickerSelected = [];
        f.e.workingSession = fixture().session;
      },
      onError: (error) => f.errors.push(error),
      onSuperseded: (result) => superseded.push(result),
    });
  return { ...f, replace, requests, applied, superseded };
}

test("production Resume/Load/Restore block replacement of rejected label or picker work", async (t) => {
  for (const kind of ["resume", "load", "restore"]) {
    for (const existing of [false, true]) {
      if (kind === "restore" && !existing) {
        continue;
      } // New forms have no saved version.
      for (const field of ["newLabel", "pickerSelected"]) {
        await t.test(
          `${kind} ${existing ? "existing" : "new"} ${field}`,
          async () => {
            const f = replacementFlow(kind);
            if (!existing) {
              f.e.record = null;
            }
            if (field === "newLabel") {
              f.e.newLabel = "x".repeat(5 * 1024 * 1024);
            } else {
              f.e.pickerSelected = Array.from({ length: 20000 }, (_, id) => ({
                id,
                title: "x".repeat(250),
              }));
            }
            assert.throws(
              () => f.session.changed(captureWorkingDraft(f.e)),
              /too large/
            );
            const before = JSON.stringify(captureWorkingDraft(f.e));
            assert.equal(f.e.dirty, false);
            assert.equal(f.session.pending, null);
            assert.equal(await f.replace(), false);
            assert.equal(
              f.requests.length,
              0,
              "no GET or restore POST before safe preservation"
            );
            assert.equal(f.applied.length, 0);
            assert.equal(f.e.workingSession, f.session);
            assert.equal(f.session.disposed, false);
            assert.equal(JSON.stringify(captureWorkingDraft(f.e)), before);
            assert.equal(
              f.removals.length,
              0,
              "replacement has no implicit discard consent"
            );
            assert.match(f.e.workingError, /not replaced/);
            assert.equal(f.e.busy, false);
          }
        );
      }
    }
  }
  assert.equal(
    savedVersionMatches(null, { collection_id: "collection", revision: 1 }),
    false
  );
});

test("production replacements preserve valid work before requesting and retain normal revision semantics", async () => {
  for (const kind of ["resume", "load", "restore"]) {
    const f = replacementFlow(kind, {
      request: () => {
        assert.equal(f.session.matches(captureWorkingDraft(f.e)), true);
        assert.equal(f.session.revision, 1);
        return { id: "replacement", revision: 7 };
      },
    });
    f.e.newLabel = "Unfinished but valid";
    f.session.changed(captureWorkingDraft(f.e));
    assert.equal(await f.replace(), true);
    assert.equal(f.writes.length, 1);
    assert.equal(f.writes[0].payload.base_revision, 4);
    assert.equal(f.writes[0].payload.state.newLabel, "Unfinished but valid");
    assert.deepEqual(f.requests, [
      { kind, id: "collection", expected_revision: 4 },
    ]);
    assert.deepEqual(f.applied, [{ id: "replacement", revision: 7 }]);
    assert.equal(f.removals.length, 0);
    assert.equal(f.errors.length, 0);
  }
});

test("production replacements leave pristine/acknowledged work usable without unnecessary writes", async () => {
  for (const kind of ["resume", "load", "restore"]) {
    for (const acknowledged of [false, true]) {
      const f = replacementFlow(kind);
      if (acknowledged) {
        f.session.seed(captureWorkingDraft(f.e));
      }
      assert.equal(await f.replace(), true);
      assert.equal(f.writes.length, 0);
      assert.equal(f.applied.length, 1);
    }
  }
});

test("production Restore decline keeps unfinished work and sends no preservation or restore request", async () => {
  const f = replacementFlow("restore", { confirm: async () => false });
  f.e.newLabel = "Original unfinished";
  const before = JSON.stringify(captureWorkingDraft(f.e));
  f.session.changed(captureWorkingDraft(f.e));
  assert.equal(await f.replace(), false);
  assert.equal(JSON.stringify(captureWorkingDraft(f.e)), before);
  assert.equal(f.e.workingSession, f.session);
  assert.equal(f.session.disposed, false);
  assert.equal(f.writes.length, 0);
  assert.equal(f.requests.length, 0);
  assert.equal(f.removals.length, 0);
});

test("production Restore rejects stale confirmation after work/session/record changes", async () => {
  for (const change of ["state", "session", "record", "destroy", "busy"]) {
    const consent = deferred();
    const f = replacementFlow("restore", { confirm: () => consent.promise });
    const replacing = f.replace();
    if (change === "state") {
      f.e.newLabel = "Newer work";
    }
    if (change === "session") {
      f.e.workingSession = fixture().session;
    }
    if (change === "record") {
      f.e.record = { ...f.e.record, revision: 5 };
    }
    if (change === "destroy") {
      f.e.isDestroyed = true;
    }
    if (change === "busy") {
      f.e.busy = true;
    }
    consent.resolve(true);
    assert.equal(await replacing, false);
    assert.equal(f.requests.length, 0);
    assert.equal(f.applied.length, 0);
    assert.equal(f.session.disposed, false);
  }
});

test("production replacements recheck current work after a delayed preservation response", async () => {
  for (const kind of ["resume", "load", "restore"]) {
    const response = deferred();
    const f = replacementFlow(kind, {
      session: { write: () => response.promise },
    });
    f.e.newLabel = "Work selected for preservation";
    f.session.changed(captureWorkingDraft(f.e));
    const replacing = f.replace();
    await tick();
    f.e.newLabel = "x".repeat(5 * 1024 * 1024);
    assert.throws(
      () => f.session.changed(captureWorkingDraft(f.e)),
      /too large/
    );
    response.resolve({ id: f.session.id, revision: 1 });
    assert.equal(await replacing, false);
    assert.equal(f.requests.length, 0);
    assert.equal(f.applied.length, 0);
    assert.equal(f.e.workingSession, f.session);
    assert.equal(f.session.disposed, false);
    assert.match(f.e.workingError, /not replaced/);
  }
});

test("production replacements do not overwrite work changed while the request is in flight", async () => {
  for (const kind of ["resume", "load", "restore"]) {
    const response = deferred();
    const f = replacementFlow(kind, { request: () => response.promise });
    const replacing = f.replace();
    await tick();
    f.e.newLabel = "Newer work during request";
    response.resolve({ id: "replacement", revision: 7 });
    assert.equal(await replacing, false);
    assert.equal(f.requests.length, 1);
    assert.equal(f.applied.length, 0);
    assert.equal(f.e.newLabel, "Newer work during request");
    assert.equal(f.session.disposed, false);
    assert.equal(
      f.superseded.length,
      1,
      "Restore may already have committed; report outcome without replacing current work"
    );
    assert.match(f.e.workingError, /not replaced/);
  }
});

test("production replacement request/preservation failures retain the original editor", async () => {
  for (const kind of ["resume", "load", "restore"]) {
    for (const phase of ["preserve", "request"]) {
      const f = replacementFlow(
        kind,
        phase === "preserve"
          ? {
              session: {
                write: async () => {
                  throw new Error("save offline");
                },
              },
            }
          : {
              request: async () => {
                throw new Error("request offline");
              },
            }
      );
      f.e.newLabel = "Original work";
      f.session.changed(captureWorkingDraft(f.e));
      const before = JSON.stringify(captureWorkingDraft(f.e));
      assert.equal(await f.replace(), false);
      assert.equal(JSON.stringify(captureWorkingDraft(f.e)), before);
      assert.equal(f.applied.length, 0);
      assert.equal(f.e.workingSession, f.session);
      assert.equal(f.session.disposed, false);
      assert.equal(f.removals.length, 0);
      assert.match(f.e.workingError, /not replaced/);
    }
  }
});

test("production replacements reject superseded session/record/destruction during the request", async () => {
  for (const kind of ["resume", "load", "restore"]) {
    for (const change of ["session", "record", "destroy"]) {
      const response = deferred();
      const f = replacementFlow(kind, { request: () => response.promise });
      const replacing = f.replace();
      await tick();
      if (change === "session") {
        f.e.workingSession = fixture().session;
      }
      if (change === "record") {
        f.e.record = { id: "new current", revision: 9 };
      }
      if (change === "destroy") {
        f.e.isDestroyed = true;
      }
      response.resolve({ id: "old response", revision: 7 });
      assert.equal(await replacing, false);
      assert.equal(f.applied.length, 0);
      assert.equal(
        f.superseded.length,
        0,
        "do not update another session from an old result"
      );
      assert.equal(f.session.disposed, false);
    }
  }
});

test("production replacement rejects stale intent even if newer valid work is acknowledged", async () => {
  const response = deferred();
  let writes = 0;
  const f = replacementFlow("load", {
    session: {
      write: (id, value, revision) => {
        writes++;
        return writes === 1
          ? response.promise
          : Promise.resolve({ id, revision: revision + 1 });
      },
    },
  });
  f.e.newLabel = "Original intent";
  f.session.changed(captureWorkingDraft(f.e));
  const replacing = f.replace();
  await tick();
  f.e.newLabel = "Newer valid work";
  f.session.changed(captureWorkingDraft(f.e));
  response.resolve({ id: f.session.id, revision: 1 });
  assert.equal(await replacing, false);
  assert.equal(f.session.matches(captureWorkingDraft(f.e)), true);
  assert.equal(f.requests.length, 0);
  assert.equal(f.applied.length, 0);
  assert.equal(f.e.newLabel, "Newer valid work");
});

test("production Load can select a new form only after retaining the old private work", async () => {
  const f = replacementFlow("load", { request: () => null });
  f.e.newLabel = "Keep before new form";
  f.session.changed(captureWorkingDraft(f.e));
  assert.equal(await f.replace(), true);
  assert.equal(f.writes[0].payload.state.newLabel, "Keep before new form");
  assert.equal(f.writes[0].payload.base_revision, 4);
  assert.deepEqual(f.applied, [null]);
  assert.equal(f.e.record, null);
  assert.equal(f.removals.length, 0);
});

test("production Cancel waits for the first save and revision-aware discard before success", async () => {
  const response = deferred();
  const removed = deferred();
  let stored = null;
  const removals = [];
  const f = cancelFlow({
    write: (id, value, revision) => {
      stored = { revision: revision + 1, payload: value };
      return response.promise;
    },
    remove: async (id, revision) => {
      removals.push({ id, revision });
      assert.equal(revision, stored.revision);
      await removed.promise;
      stored = { revision: revision + 1, payload: null };
    },
  });
  f.session.changed(captureWorkingDraft(f.e));
  const flushing = f.session.flush();
  f.e.newLabel = "x".repeat(5 * 1024 * 1024);
  assert.throws(() => f.session.changed(captureWorkingDraft(f.e)), /too large/);
  assert.equal(f.session.pending, null);
  assert.equal(f.session.revision, 0);
  const cancelling = f.cancel();
  await tick();
  assert.equal(f.resets(), 0);
  assert.equal(f.e.message, "");
  assert.equal(f.e.workingDrafts.length, 1);
  assert.equal(f.e.busy, true);
  response.resolve({ id: f.session.id, revision: 1 });
  await tick();
  assert.deepEqual(removals, [{ id: f.session.id, revision: 1 }]);
  assert.equal(
    f.resets(),
    0,
    "a discard request is not a discard acknowledgement"
  );
  removed.resolve();
  assert.equal(await cancelling, true);
  await flushing;
  assert.deepEqual(stored, { revision: 2, payload: null });
  assert.equal(f.resets(), 1);
  assert.equal(f.e.message, "Discard complete");
  assert.equal(f.e.workingDrafts.length, 0);
  assert.equal(f.errors.length, 0);
});

test("production Cancel retains unresolved work when the first write response fails ambiguously", async () => {
  const response = deferred();
  let stored = {
    revision: 1,
    payload: payload("Committed elsewhere in the request"),
  };
  const removals = [];
  const f = cancelFlow({
    write: () => response.promise,
    remove: async (id, revision) => {
      removals.push(revision);
      if (revision !== stored.revision) {
        throw new Error("revision conflict; committed result is unknown");
      }
      stored = { revision: revision + 1, payload: null };
    },
  });
  f.session.changed(captureWorkingDraft(f.e));
  const failed = assert.rejects(f.session.flush(), /acknowledgement lost/);
  f.e.newLabel = "x".repeat(5 * 1024 * 1024);
  assert.throws(() => f.session.changed(captureWorkingDraft(f.e)), /too large/);
  const cancelling = f.cancel();
  await tick();
  response.reject(new Error("acknowledgement lost"));
  await failed;
  assert.equal(await cancelling, false);
  assert.equal(f.resets(), 0);
  assert.equal(f.e.workingDrafts.length, 1);
  assert.equal(f.session.disposed, false);
  assert.match(f.e.workingError, /not discarded/);
  assert.equal(removals.length, 0);
  assert.equal(await f.cancel(), false);
  assert.deepEqual(
    removals,
    [0],
    "never guess or delete a newer server revision"
  );
  assert.equal(stored.revision, 1);
  assert.notEqual(stored.payload, null);
  assert.equal(f.resets(), 0);
});

test("production Cancel does not reset on cleanup failure/conflict and can safely retry a failed cleanup", async () => {
  for (const reason of ["offline", "revision conflict"]) {
    let fail = true;
    const f = cancelFlow({
      remove: async () => {
        if (fail) {
          throw new Error(reason);
        }
      },
    });
    f.session.seed(captureWorkingDraft(f.e));
    f.session.revision = 2;
    assert.equal(await f.cancel(), false);
    assert.equal(f.resets(), 0);
    assert.equal(f.session.disposed, false);
    assert.equal(f.session.removing, false);
    assert.equal(f.e.workingDrafts.length, 1);
    assert.match(f.e.workingError, /not discarded/);
    assert.equal(f.e.message, "");
    assert.equal(f.e.busy, false);
    fail = false;
    assert.equal(await f.cancel(), true);
    assert.equal(f.resets(), 1);
  }
});

test("production Cancel decline preserves state; pristine Cancel is local and normal", async () => {
  const f = cancelFlow();
  f.e.newLabel = "Unfinished";
  f.session.changed(captureWorkingDraft(f.e));
  f.e.dialog.yesNoConfirm = async () => false;
  const pending = f.session.pending;
  assert.equal(await f.cancel(), false);
  assert.equal(f.session.pending, pending);
  assert.equal(f.session.disposed, false);
  assert.equal(f.removals.length, 0);
  assert.equal(f.resets(), 0);
  const pristine = cancelFlow();
  pristine.e.dialog.yesNoConfirm = () => {
    assert.fail("pristine form has no discard confirmation");
  };
  assert.equal(await pristine.cancel(), true);
  assert.equal(pristine.removals.length, 0);
  assert.equal(pristine.resets(), 1);
});

test("declining production Cancel retains an unresolved first save and newer rejected work", async () => {
  const response = deferred();
  const f = cancelFlow({ write: () => response.promise });
  f.session.changed(captureWorkingDraft(f.e));
  const flushing = f.session.flush();
  f.e.newLabel = "x".repeat(5 * 1024 * 1024);
  assert.throws(() => f.session.changed(captureWorkingDraft(f.e)), /too large/);
  const rejected = f.session.rejectedError;
  f.e.dialog.yesNoConfirm = async () => false;
  assert.equal(await f.cancel(), false);
  assert.equal(f.session.disposed, false);
  assert.equal(f.resets(), 0);
  assert.equal(f.removals.length, 0);
  response.resolve({ id: f.session.id, revision: 1 });
  await flushing;
  assert.equal(f.session.rejectedError, rejected);
  assert.equal(f.e.newLabel.length, 5 * 1024 * 1024);
  assert.equal(f.resets(), 0);
});

test("production Cancel uses the known revision and never deletes another tab's newer work", async () => {
  const stored = { revision: 2, payload: payload("Another tab") };
  const attempted = [];
  const f = cancelFlow({
    revision: 1,
    remove: async (id, revision) => {
      attempted.push(revision);
      assert.notEqual(revision, stored.revision);
      throw new Error("revision conflict");
    },
  });
  f.session.seed(captureWorkingDraft(f.e));
  assert.equal(await f.cancel(), false);
  assert.deepEqual(attempted, [1]);
  assert.equal(stored.payload.state.document.name, "Another tab");
  assert.equal(f.resets(), 0);
  assert.equal(f.session.disposed, false);
  assert.match(f.e.workingError, /not discarded/);
});

test("production Cancel safely cleans a failed first-write identity after its response has settled", async () => {
  let stored = null;
  const f = cancelFlow({
    write: async () => {
      throw new Error("connection failed before acknowledgement");
    },
    remove: async (id, revision) => {
      assert.equal(revision, 0);
      assert.equal(stored, null);
      stored = { revision: 1, payload: null };
    },
  });
  f.session.changed(captureWorkingDraft(f.e));
  await assert.rejects(f.session.flush(), /connection failed/);
  f.e.newLabel = "x".repeat(5 * 1024 * 1024);
  assert.throws(() => f.session.changed(captureWorkingDraft(f.e)), /too large/);
  assert.equal(f.session.pending, null);
  assert.equal(f.session.inFlight, null);
  assert.equal(f.session.revision, 0);
  assert.equal(await f.cancel(), true);
  assert.deepEqual(stored, { revision: 1, payload: null });
  assert.equal(f.resets(), 1);
});

test("production Cancel does not apply old confirmation to a replaced or destroyed editor", async () => {
  for (const change of ["replace", "destroy", "busy"]) {
    const confirmation = deferred();
    const f = cancelFlow();
    f.session.changed(captureWorkingDraft(f.e));
    f.e.dialog.yesNoConfirm = () => confirmation.promise;
    const cancelling = f.cancel();
    if (change === "replace") {
      f.e.workingSession = fixture().session;
    }
    if (change === "destroy") {
      f.e.isDestroyed = true;
    }
    if (change === "busy") {
      f.e.busy = true;
    }
    confirmation.resolve(true);
    assert.equal(await cancelling, false);
    assert.equal(f.resets(), 0);
    assert.equal(f.removals.length, 0);
    assert.equal(f.session.disposed, false);
    f.session.dispose();
  }
});

test("production exit guards retain rejected working-state-only edits for new and existing collections", async (t) => {
  for (const existing of [false, true]) {
    for (const kind of ["newLabel", "pickerSelected"]) {
      await t.test(`${existing ? "existing" : "new"} ${kind}`, async () => {
        const f = cancelFlow();
        if (!existing) {
          f.e.record = null;
        }
        if (kind === "newLabel") {
          f.e.newLabel = "x".repeat(5 * 1024 * 1024);
        } else {
          f.e.pickerSelected = Array.from({ length: 20000 }, (_, id) => ({
            id,
            title: "x".repeat(250),
          }));
        }
        assert.throws(
          () => f.session.changed(captureWorkingDraft(f.e)),
          /too large/
        );
        assert.equal(f.e.dirty, false);
        assert.equal(f.session.pending, null);
        let warned = false;
        const event = {
          preventDefault: () => {
            warned = true;
          },
        };
        guardWorkingDraftUnload(f.e, event);
        assert.equal(warned, true);
        assert.equal(event.returnValue, "");
        const route = transition();
        await guardWorkingDraftRoute(f.e, route);
        assert.equal(route.aborted, 1);
        assert.equal(route.retried, 0);
        assert.equal(f.e.allowExit, false);
        assert.match(f.e.workingError, /could not be saved/);
        assert.equal(f.writes.length, 0);
        assert.equal(f.resets(), 0);
      });
    }
  }
});

test("production route guard rechecks current work after a deferred older acknowledgement", async () => {
  const response = deferred();
  const f = cancelFlow({ write: () => response.promise });
  f.e.newLabel = "Before navigation";
  f.session.changed(captureWorkingDraft(f.e));
  const route = transition();
  const leaving = guardWorkingDraftRoute(f.e, route);
  f.e.newLabel = "x".repeat(5 * 1024 * 1024);
  assert.throws(() => f.session.changed(captureWorkingDraft(f.e)), /too large/);
  response.resolve({ id: f.session.id, revision: 1 });
  await leaving;
  assert.equal(route.aborted, 1);
  assert.equal(route.retried, 0);
  assert.equal(f.e.allowExit, false);
  assert.match(f.e.workingError, /could not be saved/);
});

test("production exit guards leave pristine and acknowledged state safely, but save unsaved valid work", async () => {
  for (const saved of [false, true]) {
    const f = cancelFlow();
    if (saved) {
      f.session.seed(captureWorkingDraft(f.e));
    }
    let warned = false;
    guardWorkingDraftUnload(f.e, {
      preventDefault: () => {
        warned = true;
      },
    });
    assert.equal(warned, false);
    const route = transition();
    await guardWorkingDraftRoute(f.e, route);
    assert.equal(route.aborted, 0);
    assert.equal(f.writes.length, 0);
  }
  const f = cancelFlow();
  f.e.newLabel = "Valid but not yet saved";
  f.session.changed(captureWorkingDraft(f.e));
  const route = transition();
  await guardWorkingDraftRoute(f.e, route);
  assert.equal(route.aborted, 1);
  assert.equal(route.retried, 1);
  assert.equal(f.session.matches(captureWorkingDraft(f.e)), true);
  assert.equal(f.writes.length, 1);
});

test("production route failure keeps the editor and reload warning without claiming a durable save", async () => {
  const f = cancelFlow({
    write: async () => {
      throw new Error("offline");
    },
  });
  f.e.newLabel = "Unacknowledged work";
  f.session.changed(captureWorkingDraft(f.e));
  const route = transition();
  await guardWorkingDraftRoute(f.e, route);
  assert.equal(route.aborted, 1);
  assert.equal(route.retried, 0);
  assert.equal(f.e.allowExit, false);
  assert.equal(f.session.saved, null);
  assert.match(f.e.workingError, /could not be saved/);
  let warned = false;
  guardWorkingDraftUnload(f.e, {
    preventDefault: () => {
      warned = true;
    },
  });
  assert.equal(warned, true);
  assert.equal(f.resets(), 0);
});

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
