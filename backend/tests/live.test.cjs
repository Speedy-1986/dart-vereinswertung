const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateLive } = require('../src/live');
function payload() {
  return { clientId: 'tablet', runId: 'leg', revision: 1, status: 'active', snapshot: {
    rounds: [{ games: [1], players: [{ memberId: 1 }] }],
    scoring: { boardId: 1, liveRunId: 'leg', roundIndex: 0, legIndex: 0, target: 501,
      currentPlayerIndex: 0, players: [{ memberId: 1, remaining: 475, thrownDarts: 3, visits: [] }] }
  } };
}
test('Valid live snapshot can be stored', () => assert.equal(validateLive(1, payload()).revision, 1));
test('Wrong board, impossible score, duplicate players, invalid revision rejected', () => {
  assert.throws(() => validateLive(2, payload()));
  const p = payload(); p.snapshot.scoring.players[0].remaining = -1;
  assert.throws(() => validateLive(1, p));
  const duplicate = payload(); duplicate.snapshot.scoring.players.push(duplicate.snapshot.scoring.players[0]);
  assert.throws(() => validateLive(1, duplicate));
  const revision = payload(); revision.revision = 0;
  assert.throws(() => validateLive(1, revision));
});

test('Overwrite refuses a snapshot that changed while the dialog was open', async () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const path = require('node:path');
  let inserts = 0;
  const client = { query: async sql => {
    if (sql.includes('FROM boards b')) return { rows: [{ id: 1, closed_at: null, score_target: 501 }] };
    if (sql.includes('FROM board_locks')) return { rows: [{ client_id: 'tablet' }] };
    if (sql.includes('FROM live_boards')) return { rows: [{ run_id: 'leg', revision: 3, status: 'active' }] };
    if (sql.includes('FROM session_players')) return { rows: [{ member_id: 1 }] };
    if (sql.includes('INSERT')) inserts++;
    return { rows: [] };
  } };
  const context = vm.createContext({ module: { exports: {} }, Buffer,
    require: name => name === './tournament-engine' ? require('../src/tournament-engine') : ({ pool: client, withTransaction: fn => fn(client) }) });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/live.js'), 'utf8'), context);
  const p = payload(); p.status = 'cancelled'; p.revision = 3; p.expectedRevision = 2;
  await assert.rejects(context.module.exports.saveLive(1, p), error => error.statusCode === 409);
  assert.equal(inserts, 0);
  p.expectedRevision = 3; p.revision = 4;
  await context.module.exports.saveLive(1, p);
  assert.equal(inserts, 1);
});

test('manual tournament scores replace finished snapshots but never active scoring',()=>{
 const {mergeTournamentLive}=require('../src/live');
 const row={boardId:1,sessionId:1,slots:8,names:['A','B'],match:{id:'g1',players:[1,2],phase:'group',group:0,round:0,status:'active',wins:[0,1],legsToWin:2}};
 const [manual]=mergeTournamentLive([], [row]);
 assert.deepEqual(manual.legScore,[0,1]);assert.equal(manual.tournamentMatchId,'g1');
 assert.equal(manual.phase,'Gruppe 1');
 const active={boardId:1,status:'active'};
 assert.deepEqual(mergeTournamentLive([active],[row]),[{...active,phase:'Gruppe 1',tournamentMatchId:'g1'}]);
 row.match.wins=[2,1];row.match.status='done';
 const result=mergeTournamentLive([{boardId:1,status:'finished'}],[row]);
 assert.equal(result.length,1);assert.deepEqual(result[0].legScore,[2,1]);
});

test('Team snapshot and observer use the persisted starting member and support old snapshots', async () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const path = require('node:path');
  const roster = [{ id: 11, name: 'First' }, { id: 12, name: 'Second' }, { id: 13, name: 'Third' }];
  let stored;
  const client = { query: async (sql, args) => {
    if (sql.includes('FOR UPDATE OF s,b')) return { rows: [{ id: 1, score_target: 501, session_id: 1, game_type: 'Team-Spiel' }] };
    if (sql.includes('FROM board_locks')) return { rows: [{ client_id: 'tablet' }] };
    if (sql.includes('FROM session_players')) return { rows: [{ member_id: 1 }] };
    if (sql.includes('INSERT INTO live_boards')) stored = JSON.parse(args[5]);
    if (sql.includes("l.snapshot->'scoring'")) return { rows: [{ boardId: 1, scoring: stored.scoring, names: {}, teams: { 1: { name: 'Team', roster } } }] };
    return { rows: [] };
  } };
  const context = vm.createContext({ module: { exports: {} }, Buffer, require: name => {
    if (name === './tournament-engine') return require('../src/tournament-engine');
    if (name === './teams') return { sessionTeams: async () => [{ participantMemberId: 1, name: 'Team', roster }] };
    return { pool: client, withTransaction: fn => fn(client) };
  } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/live.js'), 'utf8'), context);
  const live = context.module.exports;
  for (const start of [undefined, 1, 2]) {
    const p = payload();
    const player = p.snapshot.scoring.players[0];
    if (start !== undefined) player.startingThrowerIndex = start;
    player.visits.push({});
    await live.saveLive(1, p);
    const expected = roster[((start || 0) + 1) % roster.length].id;
    assert.equal(stored.scoring.players[0].currentThrower.id, expected);
    assert.equal((await live.listLive())[0].players[0].currentThrower.id, expected);
  }
  const invalid = payload(); invalid.snapshot.scoring.players[0].startingThrowerIndex = -1;
  assert.throws(() => live.validateLive(1, invalid));
});


test('A stale snapshot on the previous board is discarded when the same match is transferred',()=>{
 const {mergeTournamentLive}=require('../src/live');
 const stale={boardId:1,sessionId:7,status:'active',tournamentMatchId:'g1'};
 const row={boardId:2,sessionId:7,slots:8,names:['A','B'],match:{id:'g1',players:[1,2],phase:'group',group:0,round:0,status:'active',wins:[1,0],legsToWin:2}};
 const result=mergeTournamentLive([stale],[row]);assert.equal(result.length,1);assert.equal(result[0].boardId,2);assert.equal(result[0].tournamentMatchId,'g1');
});
