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

test('Transferred tournament leg stops old tablet publishing and renders the takeover alert',async()=>{
 const h=harness(),c=h.context;
 h.state.tab='boards';h.state.activeSession={id:9,tournament:{config:{freeBoards:true},revision:1}};
 h.state.scoring.tournamentMatchId='g1';h.state.scoring.boardId=1;
 c.persistScoringState=()=>{};let rendered=false;c.render=()=>{rendered=true;};
 c.api=async url=>{assert.equal(url,'/sessions/9/tournament');return {matches:[{id:'g1',boardId:2}]};};
 c.queueLiveScoring();assert.equal(Object.keys(JSON.parse(h.storage.get('dartLiveOutbox'))).length,1);
 await c.refreshTournamentBoardStatus();assert.equal(h.state.scoring.transferredToBoardId,2);assert.equal(rendered,true);
 assert.deepEqual(JSON.parse(h.storage.get('dartLiveOutbox')),{});
 c.queueLiveScoring();assert.deepEqual(JSON.parse(h.storage.get('dartLiveOutbox')),{});
});


test('Manually selected tournament match follows a board transfer, other board selections remain',()=>{
 const {context:c}=harness();
 const old=[{boardId:1,sessionId:8,tournamentMatchId:'g1'},{boardId:3},{boardId:4,sessionId:9,tournamentMatchId:'g1'}];
 const fresh=[{boardId:2,sessionId:8,tournamentMatchId:'g1'},{boardId:1,sessionId:8,tournamentMatchId:'g2'},{boardId:3},{boardId:4,sessionId:9,tournamentMatchId:'g1'}];
 assert.deepEqual([...c.followTransferredMatches(old,fresh,new Set([1,3]))].sort(),[2,3]);
 assert.deepEqual([...c.followTransferredMatches(old,fresh,new Set([3,4]))].sort(),[3,4]);
 assert.deepEqual([...c.followTransferredMatches(old,old,new Set([1]))],[1]);
});

test('A selected match with unsaved edits follows participant availability without losing the draft',async()=>{
 const {context:c,state}=harness();
 const match={id:'g1',status:'pending',players:[1,2]};
 const running={id:'g2',status:'active',boardId:2,players:[2,3]};
 const draft={dirty:true,legs:[[{darts:'24'}]]};
 Object.assign(state,{tab:'boards',scoring:null,activeSession:{id:9,players:[{id:2,name:'Team 2'}],boards:[{id:2,boardNumber:2}],tournament:{revision:1,matches:[match]}},
  tournamentBoardSelection:{'9:1':{matchId:match.id}},tournamentManualDrafts:{'9:g1':draft}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/tournament.js'),'utf8'),c);
 let plan={revision:2,matches:[match,running]};
 c.api=async url=>{assert.equal(url,'/sessions/9/tournament');return plan;};
 let renders=0;c.render=()=>{renders++;};
 await c.refreshTournamentBoardStatus();
 assert.deepEqual([...c.busyTournamentParticipants(match,1)],['Team 2 spielt auf Board 2']);
 plan={revision:3,matches:[match,{...running,status:'done'}]};
 await c.refreshTournamentBoardStatus();
 assert.equal(c.busyTournamentParticipants(match,1).length,0);
 assert.equal(renders,2);assert.equal(state.tournamentManualDrafts['9:g1'],draft);
});
