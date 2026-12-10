const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
function load(context, name, async = false) {
  const start = source.indexOf(`${async ? 'async ' : ''}function ${name}(`);
  assert.ok(start >= 0, name);
  vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), context);
}

test('The same chips marker triggers rain and survives a complete mixed-special leg', () => {
  const state = { activeSession: { gameMode: '501', finishMode: 'Double OUT' }, boardDrafts: {
    1: [{ games: [1, 2, 3], players: [{ memberId: 7, stats: [] }, { memberId: 8, stats: [] }] }]
  } };
  const context = vm.createContext({ state, structuredClone });
  for (const name of ['parseDecimal', 'roundLegAverage', 'formatLegAverage', 'gameTarget',
    'calculateAverageForPoints', 'emptyGameStats', 'maxOneEightiesPerPlayerGame', 'isChipsVisit',
    'isOneSeventyOneVisit', 'canOpenWith', 'canFinishWith', 'currentScoringPlayer',
    'evaluateScoringVisit', 'applyVisit', 'applyScoringToBoardDraft', 'isSpecialEventValidForRound',
    'sanitizeSpecialEventsForRound', 'normalizeDraft', 'flattenSpecialEvents']) load(context, name);
  state.scoring = { boardId: 1, roundIndex: 0, legIndex: 0, target: 501, currentPlayerIndex: 0, history: [],
    players: [7, 8].map(memberId => ({ memberId, name: 'Test', opened: true, remaining: 501, thrownDarts: 0, visits: [] })) };
  const play = (darts, kinds) => {
    Object.assign(state.scoring, { darts, dartKinds: kinds, dartTouched: [true, true, true] });
    return context.applyVisit();
  };
  for (let p = 0; p < 2; p++) {
    assert.equal(play([1, 5, 20], ['SINGLE', 'SINGLE', 'SINGLE']).chipsThrown, true);
    assert.equal(state.scoring.players[p].visits[0].chips, true);
  }
  for (let p = 0; p < 2; p++) play([60, 60, 60], ['TRIPLE', 'TRIPLE', 'TRIPLE']);
  for (let p = 0; p < 2; p++) play([57, 57, 57], ['TRIPLE', 'TRIPLE', 'TRIPLE']);
  play([60, 32, 32], ['TRIPLE', 'DOUBLE', 'DOUBLE']);
  state.scoring = JSON.parse(JSON.stringify(state.scoring)); // reload persistence
  for (let attempt = 0; attempt < 2; attempt++) {
    context.applyScoringToBoardDraft();
    const events = context.flattenSpecialEvents(state.boardDrafts[1]);
    for (const type of ['CHIPS', '180', '171']) assert.equal(events.filter(e => e.eventType === type).length, 2);
  }
});

test('Missing chips in the server readback fail the save and keep the completed leg recoverable', async () => {
  const scoring = { boardId: 1, roundIndex: 0, legComplete: true };
  const event = { memberId: 7, roundNumber: 1, legNumber: 1, eventType: 'CHIPS' };
  let storedEvents = [], backup, cleared = false, message;
  const state = { scoring, activeSession: { id: 1 }, boardDrafts: { 1: [] }, savedBoardSignatures: { 1: 'before' } };
  const context = vm.createContext({ state, console: { error() {} },
    boardClientId: () => 'test',
    syncBoardDraftFromDom() {}, collectBoardScores: () => ({ specialEvents: [event] }),
    api: async (url, options) => options ? {} : { id: 1, boards: [{ id: 1, specialEvents: storedEvents }] },
    setActiveSession: session => { state.activeSession = session; }, boardStateSignature: () => 'after',
    render() {}, showToast: text => { message = text; }, exitScoringFullscreen() {}, queueLiveScoring() {},
    applyScoringToBoardDraft() {}, persistScoringState: () => { backup = state.scoring; },
    clearScoringState: () => { cleared = true; backup = null; }
  });
  load(context, 'chipsEventSignature');
  load(context, 'saveBoardScores', true);
  load(context, 'finishScoring', true);
  await context.finishScoring();
  assert.equal(state.scoring, scoring);
  assert.equal(backup, scoring);
  assert.equal(cleared, false);
  assert.equal(state.savedBoardSignatures[1], 'before');
  assert.match(message, /nicht vollständig gespeichert/);
  storedEvents = [event];
  await context.finishScoring();
  assert.equal(state.scoring, null);
  assert.equal(backup, null);
  assert.equal(cleared, true);
  assert.equal(state.savedBoardSignatures[1], 'after');
});
