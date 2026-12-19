const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/server.js'), 'utf8');
function load(context, name, async = false) {
  context.isTeamGame = require('../src/tournament-engine').isTeamGame;
  if (name === 'getRanking') {
    context.getSettings = async () => ({ developmentMode: true });
    load(context, 'assertGameTypeAvailable', true);
  }
  const start = source.indexOf(`${async ? 'async ' : ''}function ${name}(`);
  assert.ok(start >= 0);
  vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), context);
}

test('Save accepts manual 171 for non-winners and enforces the per-leg cap', async () => {
  for (const target of [301, 501]) {
    const inserted = [];
    const context = vm.createContext({ assertBoardSessionOpen: async () => {},
      boardPlan: async () => null, withTransaction: async fn => fn({ query: async (sql, args) => {
        if (sql.includes('INSERT INTO special_events')) inserted.push(args);
        return { rows: [{ scoreTarget: target }] };
      } }) });
    load(context, 'toPositiveInteger');
    load(context, 'saveBoardScores', true);
    await context.saveBoardScores(1, { scores: [], specialEvents: ['171', '180', '171'].map(eventType => ({ memberId: 2, legNumber: 1, roundNumber: 1, eventType })) });
    assert.equal(inserted.length, target === 301 ? 1 : 2);
    assert.equal(inserted[0][4], '171');
  }
});

test('Ranking API groups 171 separately from 180 and High Finish', async () => {
  const events = [
    { memberId: 1, name: 'A', eventType: '171' },
    { memberId: 1, name: 'A', eventType: '171' },
    { memberId: 2, name: 'B', eventType: '171' },
    { memberId: 1, name: 'A', eventType: '180' }
  ];
  const context = vm.createContext({ pool: { query: async sql => ({ rows: sql.includes('FROM special_events') ? events : [] }) },
    periodRange: () => ({ start: '2026-01-01', end: '2027-01-01', label: '2026' }) });
  load(context, 'getRanking', true);
  const ranking = await context.getRanking(new URLSearchParams({ date: '2026-11-18', period: 'year' }));
  assert.equal(ranking.specialEvents.oneSeventyOnes.length, 3);
  assert.equal(ranking.specialEvents.oneSeventyOneCounts[0].count, 2);
  assert.equal(ranking.specialEvents.oneSeventyOneCounts[1].count, 1);
  assert.equal(ranking.specialEvents.oneEightyCounts[0].count, 1);
});

test('Chips are stored without the 180 limit and rankings cap players only for a day', async () => {
  const inserted = [];
  const events = Array.from({ length: 5 }, (_, i) => ({ memberId: i + 1, name: `Player ${i}`, eventType: 'CHIPS', legNumber: 1, roundNumber: 1 }));
  const context = vm.createContext({ assertBoardSessionOpen: async () => {},
    boardPlan: async () => null, withTransaction: async fn => fn({ query: async (sql, args) => {
      if (sql.includes('INSERT INTO special_events')) inserted.push(args);
      return { rows: [{ scoreTarget: 301 }] };
    } }),
    pool: { query: async sql => ({ rows: sql.includes('FROM special_events') ? [...events, events[4]] : [] }) },
    periodRange: () => ({ start: '2026-01-01', end: '2027-01-01', label: '2026' }) });
  load(context, 'toPositiveInteger');
  load(context, 'saveBoardScores', true);
  load(context, 'getRanking', true);
  await context.saveBoardScores(1, { specialEvents: [events[0], events[0], events[0]] });
  assert.equal(inserted.length, 3);
  assert.ok(inserted.every(args => args[4] === 'CHIPS'));
  for (const period of ['day', 'month', 'quarter', 'year', 'rolling3']) {
    const result = await context.getRanking(new URLSearchParams({ date: '2026-11-18', period }));
    assert.equal(result.specialEvents.chipsCounts.length, period === 'day' ? 3 : 5);
    assert.equal(result.specialEvents.chipsCounts[0].count, 2);
  }
});
