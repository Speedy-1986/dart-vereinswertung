const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/server.js'), 'utf8');
function load(context, name) {
  context.isTeamGame = require('../src/tournament-engine').isTeamGame;
  const start = source.indexOf(`async function ${name}(`);
  vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), context);
}
for (const developmentMode of [false, true]) {
  test(`Test rankings require development mode (${developmentMode}) and isolate all special events`, async () => {
    const queries = [];
    const context = vm.createContext({
      getSettings: async () => ({ developmentMode }),
      periodRange: () => ({ start: '2026-01-01', end: '2027-01-01', label: '2026' }),
      pool: { query: async (sql, args) => { queries.push({ sql, args }); return { rows: [] }; } }
    });
    load(context, 'assertGameTypeAvailable'); load(context, 'getRanking');
    const params = new URLSearchParams({ date: '2026-11-19', gameType: 'Test' });
    if (!developmentMode) {
      await assert.rejects(context.getRanking(params), error => error.statusCode === 403);
      assert.equal(queries.length, 0);
    } else {
      assert.equal((await context.getRanking(params)).gameType, 'Test');
      assert.equal(queries.length, 2);
      for (const query of queries) {
        assert.deepEqual([...query.args[5]], ['Test']);
        assert.match(query.sql, /se.game_type = ANY\(\$6/);
        assert.match(query.sql, /developmentMode/);
      }
    }
    queries.length = 0;
    params.delete('gameType');
    assert.equal((await context.getRanking(params)).gameType, 'Training');
    assert.ok(queries.every(query => query.args[5].join() === 'Training'));
  });
}
test('Creating or changing to Test is rejected before any database write when development mode is off', async () => {
  for (const name of ['createSession', 'updateSession']) {
    const context = vm.createContext({ getSettings: async () => ({ developmentMode: false }),
      assertSessionOpen: async () => {}, isoDate: value => value, requiredText: value => value,
      pool: { query: async () => assert.fail('must not write') } });
    load(context, 'assertGameTypeAvailable'); load(context, name);
    const payload = { playedOn: '2026-11-19', gameType: 'Test' };
    await assert.rejects(name === 'createSession' ? context[name](payload) : context[name](1, payload), error => error.statusCode === 403);
  }
});
test('combined ranking uses only training and quarterly tournaments for both queries', async()=>{
  const filters=[];
  const context=vm.createContext({periodRange:()=>({}),pool:{query: async(sql,args)=>{
    assert.match(sql,/se.game_type = ANY\(\$6::text\[\]\)/);
    filters.push([...args[5]]);return {rows:[]};
  }}});
  load(context,'assertGameTypeAvailable');load(context,'getRanking');
  await context.getRanking(new URLSearchParams({date:'2026-12-14',gameType:'Gesamtranking'}));
  assert.deepEqual(filters,[['Training','Quartalsturnier'],['Training','Quartalsturnier']]);
  await assert.rejects(context.assertGameTypeAvailable('Gesamtranking'),/Rankingfilter/);
});
