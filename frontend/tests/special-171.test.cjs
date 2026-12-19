const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const context = vm.createContext({ structuredClone, state: { activeSession: { gameMode: '501', finishMode: 'Double OUT' } } });
for (const name of ['escapeHtml', 'parseDecimal', 'roundLegAverage', 'formatLegAverage', 'gameTarget',
  'calculateAverageForPoints', 'emptyGameStats', 'maxOneEightiesPerPlayerGame',
  'isOneSeventyOneVisit', 'isChipsVisit', 'canOpenWith', 'canFinishWith',
  'currentScoringPlayer', 'evaluateScoringVisit', 'applyVisit', 'applyScoringToBoardDraft',
  'isSpecialEventValidForRound', 'sanitizeSpecialEventsForRound', 'flattenSpecialEvents',
  'chipsRankingRows', 'renderChipsRanking', 'specialEventContext', 'renderSpecialEvents', 'rankingSpecialLines',
  'renderPlayerSpecialEventList', 'renderSpecialEventButtons', 'launchOneEightyConfetti']) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), context);
}
const visit = { total: 171, darts: [57, 57, 57], kinds: ['TRIPLE', 'TRIPLE', 'TRIPLE'], bust: false };

test('171 requires three T19 and is rejected on bust or other 171 combinations', () => {
  assert.equal(context.isOneSeventyOneVisit(visit), true);
  assert.equal(context.isOneSeventyOneVisit({ ...visit, bust: true }), false);
  assert.equal(context.isOneSeventyOneVisit({ ...visit, darts: [60, 60, 51] }), false);
  assert.equal(context.isOneSeventyOneVisit({ ...visit, kinds: ['SINGLE', 'SINGLE', 'SINGLE'] }), false);
});

test('Confirming a visit triggers 171 and transfers it to the saved board payload', () => {
  context.state.scoring = { target: 501, boardId: 1, roundIndex: 0, legIndex: 0, currentPlayerIndex: 0,
    darts: visit.darts, dartKinds: visit.kinds, dartTouched: [true, true, true], history: [],
    players: [{ memberId: 1, name: 'Test', remaining: 501, opened: true, thrownDarts: 0, visits: [] }] };
  assert.equal(context.applyVisit().oneSeventyOneThrown, true);
  assert.equal(context.state.scoring.players[0].remaining, 330);
  context.state.scoring.winnerMemberId = 1;
  context.state.boardDrafts = { 1: [{ games: [1], players: [{ memberId: 1, stats: [] }] }] };
  context.normalizeDraft = () => {};
  context.applyScoringToBoardDraft();
  const events = context.flattenSpecialEvents(context.state.boardDrafts[1]);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, '171');
  assert.equal(events[0].legNumber, 1);
});

test('Manual 171 survives validation; 301/501 limits include both big scores', () => {
  const events = ['171', '180', '171'].map(eventType => ({ eventType, memberId: 1, gameIndex: 0 }));
  const players = [{ memberId: 1, stats: [{ won: false }] }];
  assert.equal(context.sanitizeSpecialEventsForRound(events, players, 1).length, 2);
  context.state.activeSession.gameMode = '301';
  assert.equal(context.sanitizeSpecialEventsForRound(events, players, 1).length, 1);
  context.state.activeSession.gameMode = '501';
  assert.match(context.renderSpecialEventButtons(1, 0, 0, [], 3), /data-special-event="171"/);
});

test('Daily and period rankings and their image exports include 171', () => {
  const specialEvents = { oneSeventyOnes: [{ name: 'Test', roundNumber: 2 }], oneSeventyOneCounts: [{ name: 'Test', count: 3 }] };
  for (const period of ['day', 'month', 'quarter', 'year', 'rolling3']) {
    const ranking = { period, specialEvents };
    assert.match(context.renderSpecialEvents(ranking), /171/);
    assert.match(context.rankingSpecialLines(ranking).join(' '), period === 'day' ? /171 in Spielrunde 2/ : /171 3x/);
  }
});

test('171 confetti shows the right score and keeps the 180 duration', () => {
  let burst, duration;
  context.document = { querySelector: () => null, createElement: () => ({ setAttribute() {}, remove() {} }), body: { appendChild(value) { burst = value; } } };
  context.window = { setTimeout(fn, ms) { duration = ms; } };
  context.launchOneEightyConfetti('Test', 171);
  assert.match(burst.innerHTML, /171!/);
  assert.doesNotMatch(burst.innerHTML, /180!/);
  assert.equal(duration, 7600);
});

test('Chips requires three single darts 1/5/20, regardless of order', () => {
  const chips = { darts: [20, 1, 5], kinds: ['SINGLE', 'SINGLE', 'SINGLE'], usedDarts: 3, bust: false };
  assert.equal(context.isChipsVisit(chips), true);
  assert.equal(context.isChipsVisit({ ...chips, bust: true }), false);
  assert.equal(context.isChipsVisit({ ...chips, darts: [10, 10, 6] }), false);
  assert.equal(context.isChipsVisit({ ...chips, kinds: ['DOUBLE', 'SINGLE', 'SINGLE'] }), false);
  context.state.scoring.players[0].visits = [chips, chips];
  context.applyScoringToBoardDraft();
  context.applyScoringToBoardDraft();
  const round = context.state.boardDrafts[1][0];
  const events = context.flattenSpecialEvents([round]).filter(e => e.eventType === 'CHIPS');
  assert.equal(events.length, 2, 'repeat transfer must not duplicate chips');
  assert.equal(context.sanitizeSpecialEventsForRound(round.specialEvents, round.players, 1).filter(e => e.eventType === 'CHIPS').length, 2);
  const markup = context.renderPlayerSpecialEventList({ specialEvents: round.specialEvents.filter(e => e.eventType === 'CHIPS') }, 0, 1);
  assert.match(markup, /Chips/);
  assert.doesNotMatch(markup, /data-remove-special-event/);
  assert.doesNotMatch(context.renderSpecialEventButtons(1, 0, 0, [], 3), /CHIPS/);
});

test('Only top three chips players appear daily; all appear in other rankings and images', () => {
  const chipsCounts = ['D', 'C', 'B', 'A'].map((name, i) => ({ memberId: i + 1, name, count: i + 1 }));
  for (const period of ['day', 'month', 'quarter', 'year', 'rolling3']) {
    const ranking = { period, specialEvents: { chipsCounts } };
    const rows = context.chipsRankingRows(ranking);
    assert.equal(rows.length, period === 'day' ? 3 : 4);
    assert.equal(rows[0].name, 'A');
    assert.match(context.renderSpecialEvents(ranking), /Chips \(26\)/);
    assert.equal(context.rankingSpecialLines(ranking).length, rows.length);
  }
});
