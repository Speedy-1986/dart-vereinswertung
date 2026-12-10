const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const names = ['parseDecimal', 'roundLegAverage', 'formatLegAverage', 'gameTarget',
  'calculateAverage', 'calculateAverageForPoints', 'averageFromLegParts', 'deNumber',
  'emptyGameStats', 'isOneSeventyOneVisit', 'isChipsVisit', 'applyScoringToBoardDraft', 'flattenRoundScores'];
const context = vm.createContext({ state: { activeSession: { gameMode: '501' } }, normalizeDraft() {} });
for (const name of names) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  const end = source.indexOf('\n}', start) + 2;
  vm.runInContext(source.slice(start, end), context);
}

test('Leg averages are rounded before storing, including zero and decimal commas', () => {
  assert.equal(context.calculateAverage(22), '68,3');
  assert.equal(context.calculateAverageForPoints(420, 26), '48,5');
  assert.equal(context.calculateAverageForPoints(0, 3), '0,0');
  assert.equal(context.calculateAverageForPoints(0, 0), '');
  assert.equal(context.roundLegAverage('38,15'), 38.2);
  assert.equal(context.roundLegAverage(''), null);
  assert.equal(context.roundLegAverage(0), 0);
  context.state.activeSession.gameMode = '301';
  assert.equal(context.calculateAverage(22), '41,0');
});

test('Scoring averages each leg equally; rankings retain two decimal places', () => {
  const parts = [{ average: 28.9, darts: 51 }, { average: 38.1, darts: 39 }, { average: 42.9, darts: 35 }];
  assert.equal(context.averageFromLegParts(parts), '36,6');
  assert.equal(context.deNumber(parts.reduce((sum, part) => sum + part.average, 0) / 3), '36,63');
  assert.equal(context.averageFromLegParts([{ average: 0 }, { average: 40 }, { average: null }]), '20,0');
  assert.equal(context.averageFromLegParts([{ average: '' }]), '');
});

test('Winner and other players transfer a single decimal into the save payload', () => {
  context.state.boardDrafts = { 1: [{ games: [1], players: [
    { memberId: 1, stats: [] }, { memberId: 2, stats: [] }, { memberId: 3, stats: [] }
  ] }] };
  context.state.scoring = { boardId: 1, roundIndex: 0, legIndex: 0, target: 501, winnerMemberId: 1,
    players: [
      { memberId: 1, thrownDarts: 22, remaining: 0, visits: [] },
      { memberId: 2, thrownDarts: 21, remaining: 100, visits: [] },
      { memberId: 3, thrownDarts: 21, remaining: 501, visits: [] }
    ] };
  context.applyScoringToBoardDraft();
  const scores = context.flattenRoundScores(context.state.boardDrafts[1]);
  assert.equal(scores[0].average, 68.3);
  assert.equal(scores[1].average, 57.3);
  assert.equal(scores[2].average, 0);
  assert.equal(scores[0].won, true);
  assert.equal(scores[1].won, false);
});
