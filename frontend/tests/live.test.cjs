const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
function harness() {
  const writes = [];
  const state = { activeBoardId: 1, boardDrafts: { 1: [{ games: [1], players: [] }] },
    scoring: { boardId: 1, liveRunId: 'run', liveRevision: 0, view: 'throw', darts: [20, '', ''], dartKinds: ['SINGLE', '', ''], dartTouched: [true, false, false] } };
  const storage = new Map();
  const context = vm.createContext({ state, structuredClone, navigator: { onLine: false },
    localStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) },
    boardClientId: () => 'tablet', boardClientLabel: () => 'Test',
    document: { querySelectorAll: () => [] }, window: { confirm: () => true }, AbortController, setTimeout, clearTimeout,
    api: async (path, options) => { if (path.endsWith('/live')) writes.push(JSON.parse(options.body)); return { ok: true }; }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/live.js'), 'utf8'), context);
  return { context, state, storage, writes };
}
test('Offline snapshots persist; reconnect sends newest revision without partial input', async () => {
  const h = harness();
  h.context.queueLiveScoring(); h.context.queueLiveScoring();
  assert.equal(h.writes.length, 0);
  assert.equal(Object.values(JSON.parse(h.storage.get('dartLiveOutbox')))[0].revision, 2);
  h.context.navigator.onLine = true;
  await h.context.flushLiveQueue();
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].revision, 2);
  assert.deepEqual(h.writes[0].snapshot.scoring.darts, ['', '', '']);
  assert.deepEqual(JSON.parse(h.storage.get('dartLiveOutbox')), {});
});
test('A newer queued visit is not removed by completion of an older upload', async () => {
  const h = harness(); h.context.queueLiveScoring();
  h.context.navigator.onLine = true;
  let once = true;
  h.context.api = async path => {
    if (path.endsWith('/live') && once) { once = false; h.context.queueLiveScoring(); }
    return { ok: true };
  };
  await h.context.flushLiveQueue();
  assert.equal(Object.values(JSON.parse(h.storage.get('dartLiveOutbox')))[0].revision, 2);
  await h.context.flushLiveQueue();
  assert.deepEqual(JSON.parse(h.storage.get('dartLiveOutbox')), {});
});
test('Takeover blocks live publishing instead of overwriting the other tablet', async () => {
  const h = harness(); h.context.queueLiveScoring(); h.context.navigator.onLine = true;
  h.context.api = async () => ({ conflict: true });
  await h.context.flushLiveQueue();
  assert.equal(h.writes.length, 0);
  assert.equal(Object.values(JSON.parse(h.storage.get('dartLiveOutbox')))[0].blocked, true);
});

test('Saved-leg dialog supports resume, cancel, and guarded overwrite', async () => {
  for (const choice of ['resume', 'cancel', 'overwrite']) {
    const h = harness();
    const remote = { runId: 'saved-leg', revision: 12, status: 'active', snapshot: { scoring: {} } };
    let resumed = false, cleared = false;
    h.context.chooseSavedLeg = async () => choice;
    h.context.resumeLiveScoring = async () => { resumed = true; };
    h.context.clearScoringState = () => { cleared = true; };
    h.context.showToast = () => {};
    h.context.api = async (url, options) => {
      if (options) { h.writes.push(JSON.parse(options.body)); return { ok: true }; }
      return remote;
    };
    assert.equal(await h.context.checkLiveBeforeScoring(1), choice === 'overwrite');
    assert.equal(resumed, choice === 'resume');
    assert.equal(cleared, choice === 'overwrite');
    assert.equal(h.writes.length, choice === 'overwrite' ? 1 : 0);
    if (choice === 'overwrite') {
      assert.equal(h.writes[0].status, 'cancelled');
      assert.equal(h.writes[0].expectedRevision, 12);
      assert.equal(h.writes[0].revision, 13);
    }
  }
});

test('Failed overwrite does not start a new game or clear the local backup', async () => {
  const h = harness(); let cleared = false;
  h.context.chooseSavedLeg = async () => 'overwrite';
  h.context.clearScoringState = () => { cleared = true; };
  h.context.showToast = () => {};
  h.context.api = async (url, options) => {
    if (options) throw new Error('Spielstand wurde inzwischen geändert');
    return { runId: 'saved-leg', revision: 12, status: 'active', snapshot: {} };
  };
  assert.equal(await h.context.checkLiveBeforeScoring(1), false);
  assert.equal(cleared, false);
});

test('Cancelling the second overwrite confirmation preserves the saved game', async () => {
  const h = harness(); let cleared = false, confirmations = 0;
  h.context.chooseSavedLeg = async () => 'overwrite';
  h.context.window.confirm = () => { confirmations++; return false; };
  h.context.clearScoringState = () => { cleared = true; };
  h.context.showToast = () => {};
  h.context.api = async (url, options) => {
    if (options) h.writes.push(JSON.parse(options.body));
    return { runId: 'saved-leg', revision: 12, status: 'active', snapshot: {} };
  };
  assert.equal(await h.context.checkLiveBeforeScoring(1), false);
  assert.equal(confirmations, 1);
  assert.equal(h.writes.length, 0);
  assert.equal(cleared, false);
});
