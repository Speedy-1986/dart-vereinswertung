const { isTeamGame } = require('./tournament-engine');
const { pool, withTransaction } = require('./db');
const { sessionTeams } = require('./teams');

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}

function teamCurrentThrower(player, roster) {
  const start = player.startingThrowerIndex || 0;
  return roster[(start % roster.length + player.visits.length) % roster.length];
}

function validateLive(boardId, payload) {
  const { clientId, runId, revision, status, snapshot } = payload;
  if (typeof clientId !== 'string' || !clientId || clientId.length > 200
    || typeof runId !== 'string' || !runId || runId.length > 200
    || !Number.isInteger(revision) || revision < 1 || revision > 2147483647
    || !['active', 'finished', 'cancelled'].includes(status)) fail('Ungültiger Live-Spielstand');
  if (payload.expectedRevision !== undefined && (!Number.isInteger(payload.expectedRevision) || payload.expectedRevision < 1)) fail('Ungültige erwartete Version');
  const s = snapshot?.scoring;
  if (!s || s.boardId !== boardId || s.liveRunId !== runId || ![301, 501].includes(s.target)
    || !Number.isInteger(s.roundIndex) || s.roundIndex < 0
    || !Number.isInteger(s.legIndex) || s.legIndex < 0
    || !Array.isArray(snapshot.rounds) || !snapshot.rounds[s.roundIndex]
    || !Array.isArray(s.players) || s.players.length < 1 || s.players.length > 6
    || !Number.isInteger(s.currentPlayerIndex) || !s.players[s.currentPlayerIndex]) fail('Ungültige Scoring-Daten');
  const ids = new Set();
  for (const p of s.players) {
    if (!Number.isInteger(p.memberId) || p.memberId <= 0 || ids.has(p.memberId)
      || !Number.isInteger(p.remaining) || p.remaining < 0 || p.remaining > s.target
      || !Number.isInteger(p.thrownDarts) || p.thrownDarts < 0
      || (p.startingThrowerIndex !== undefined && (!Number.isSafeInteger(p.startingThrowerIndex) || p.startingThrowerIndex < 0))
      || !Array.isArray(p.visits) || p.visits.length > 2000) fail('Ungültiger Spielerstand');
    ids.add(p.memberId);
  }
  if (Buffer.byteLength(JSON.stringify(snapshot)) > 2 * 1024 * 1024) fail('Live-Spielstand zu groß', 413);
  return payload;
}

async function saveLive(boardId, payload) {
  validateLive(boardId, payload);
  return withTransaction(async client => {
    const board = (await client.query(`SELECT b.id, s.closed_at, s.score_target, s.game_type, s.id AS session_id
      FROM boards b JOIN sessions s ON s.id=b.session_id WHERE b.id=$1 FOR UPDATE OF s,b`, [boardId])).rows[0];
    if (!board) fail('Board nicht gefunden', 404);
    if (board.closed_at) fail('Spielabend ist abgeschlossen', 409);
    if (Number(board.score_target) !== payload.snapshot.scoring.target) fail('Spielmodus stimmt nicht überein');
    const matchId=payload.snapshot.scoring.tournamentMatchId;
    if(matchId){
      const plan=(await client.query('SELECT data FROM tournaments WHERE session_id=$1',[board.session_id])).rows[0]?.data;
      const match=plan?.matches.find(m=>m.id===matchId);
      if(!match||match.boardId!==boardId||match.roundIndex!==payload.snapshot.scoring.roundIndex)fail('Dieses Spiel wurde auf ein anderes Board übernommen.',409);
    }
    const lock = (await client.query('SELECT client_id FROM board_locks WHERE board_id=$1 FOR UPDATE', [boardId])).rows[0];
    if (lock?.client_id !== payload.clientId) fail('Board wurde auf einem anderen Gerät übernommen. Live-Übertragung angehalten.', 409);
    const old = (await client.query('SELECT * FROM live_boards WHERE board_id=$1 FOR UPDATE', [boardId])).rows[0];
    if (payload.expectedRevision !== undefined && (old?.run_id !== payload.runId
      || old.revision !== payload.expectedRevision || old.status !== 'active')) {
      fail('Der gesicherte Spielstand hat sich inzwischen geändert. Bitte erneut öffnen und prüfen.', 409);
    }
    if (old?.run_id === payload.runId) {
      if (payload.revision <= old.revision) return { ok: true, revision: old.revision };
      if (old.status !== 'active') fail('Dieses Live-Leg wurde bereits beendet', 409);
    } else if (old?.status === 'active') fail('Auf diesem Board liegt bereits ein laufendes Leg vor. Bitte fortsetzen.', 409);
    const members = (await client.query(`SELECT sp.member_id FROM session_players sp
      JOIN boards b ON b.session_id=sp.session_id WHERE b.id=$1`, [boardId])).rows;
    if (payload.snapshot.scoring.players.some(p => !members.some(m => m.member_id === p.memberId))) fail('Spieler gehört nicht zum Abend');
    if(isTeamGame(board.game_type)) {
      const teams=await sessionTeams(board.session_id,client);
      for(const player of payload.snapshot.scoring.players) {
        const team=teams.find(t=>t.participantMemberId===player.memberId);
        if(!team || team.roster.length<2) fail('Teamaufstellung unvollständig.');
        player.name=team.name;player.roster=team.roster;
        player.currentThrower=teamCurrentThrower(player, team.roster);
      }
    }
    await client.query(`INSERT INTO live_boards(board_id,client_id,run_id,revision,status,snapshot)
      VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT(board_id) DO UPDATE SET
      client_id=EXCLUDED.client_id,run_id=EXCLUDED.run_id,revision=EXCLUDED.revision,
      status=EXCLUDED.status,snapshot=EXCLUDED.snapshot,updated_at=NOW()`,
    [boardId, payload.clientId, payload.runId, payload.revision, payload.status, JSON.stringify(payload.snapshot)]);
    await client.query('UPDATE board_locks SET updated_at=NOW() WHERE board_id=$1', [boardId]);
    return { ok: true, revision: payload.revision };
  });
}

async function getLive(boardId) {
  return (await pool.query(`SELECT board_id AS "boardId",run_id AS "runId",revision,status,snapshot,
    updated_at AS "updatedAt" FROM live_boards WHERE board_id=$1`, [boardId])).rows[0] || null;
}

async function listLive() {
  const rows = (await pool.query(`SELECT l.board_id AS "boardId", b.board_number AS "boardNumber",
    s.id AS "sessionId",to_char(s.played_on,'YYYY-MM-DD') AS "playedOn",s.game_mode AS "gameMode",
    s.checkin_mode AS "checkinMode",s.finish_mode AS "finishMode",s.game_type AS "gameType",
    l.status,l.updated_at AS "updatedAt",l.snapshot->'scoring' AS scoring,
    (SELECT jsonb_object_agg(m.id,m.name) FROM members m) AS names,
    (SELECT jsonb_object_agg(st.participant_member_id,jsonb_build_object('name',st.name,'roster',st.roster)) FROM session_teams st WHERE st.session_id=s.id) AS teams
    FROM live_boards l JOIN boards b ON b.id=l.board_id JOIN sessions s ON s.id=b.session_id
    WHERE l.status <> 'cancelled' AND s.closed_at IS NULL
    AND (s.game_type <> 'Test' OR EXISTS (SELECT 1 FROM app_settings WHERE key = 'developmentMode' AND value = 'true'))
    ORDER BY s.played_on DESC,s.id,b.board_number`)).rows;
  const live = rows.map(({ scoring: s, names, teams, ...row }) => ({ ...row,
    roundNumber: s.roundIndex + 1, legNumber: s.legIndex + 1, target: s.target,
    tournamentMatchId: s.tournamentMatchId || null,
    currentMemberId: s.legComplete ? null : s.players[s.currentPlayerIndex]?.memberId,
    winnerMemberId: s.winnerMemberId || null,
    players: s.players.map(p => ({ memberId: p.memberId, name: teams?.[p.memberId]?.name || names[p.memberId] || 'Spieler',
      roster: teams?.[p.memberId]?.roster || [],
      currentThrower: !s.legComplete && teams?.[p.memberId]?.roster?.length ? teamCurrentThrower(p, teams[p.memberId].roster) : null,
      remaining: p.remaining, darts: p.thrownDarts,
      average: p.thrownDarts ? Math.round((s.target - p.remaining) * 30 / p.thrownDarts) / 10 : null,
      visits: p.visits.slice(-3).map(v => ({ before: v.before, total: v.total, remaining: v.remaining, bust: v.bust,
        darts: v.darts, kinds: v.kinds, usedDarts: v.usedDarts, throwerName: v.throwerName })) }))
  }));
  // One card per board. A running leg takes priority over the stored match result.
  const matches = (await pool.query(`SELECT b.id AS "boardId", b.board_number AS "boardNumber",
    s.id AS "sessionId", s.game_mode AS "gameMode", s.game_type AS "gameType",
    s.checkin_mode AS "checkinMode", s.finish_mode AS "finishMode",
    game AS match, (t.data->'config'->>'koSlots')::int AS slots,
    ARRAY(SELECT COALESCE(st.name,m.name) FROM jsonb_array_elements_text(game->'players') WITH ORDINALITY AS p(id,pos)
      JOIN members m ON m.id=p.id::int LEFT JOIN session_teams st ON st.session_id=s.id AND st.participant_member_id=m.id
      ORDER BY p.pos) AS names
    FROM tournaments t JOIN sessions s ON s.id=t.session_id JOIN boards b ON b.session_id=s.id
    CROSS JOIN LATERAL (SELECT item AS game FROM jsonb_array_elements(t.data->'matches') AS x(item)
      WHERE (item->>'boardId')::int=b.id AND item->>'status' IN ('active','done')
      ORDER BY (item->>'status'='active') DESC,(item->>'roundIndex')::int DESC LIMIT 1) current_match
    WHERE s.closed_at IS NULL AND s.game_type IN ('Turnier','Quartalsturnier','Teams-Turnier')
    ORDER BY s.played_on DESC,b.board_number`)).rows;
  return mergeTournamentLive(live, matches);
}

function mergeTournamentLive(live, matches) {
  // A transfer can commit between the two SELECTs. Use the latest tournament
  // assignment to discard a snapshot that still refers to the previous board.
  const assignments = new Map(matches.filter(row => row.match.id).map(row => [`${row.sessionId}:${row.match.id}`, row.boardId]));
  const boards = new Map(live.filter(row => {
    const assigned = assignments.get(`${row.sessionId}:${row.tournamentMatchId}`);
    return assigned === undefined || assigned === row.boardId;
  }).map(row => [row.boardId, row]));
  for (const {match, names, slots, ...board} of matches) {
    const current = boards.get(board.boardId);
    const size = slots / 2 ** match.round;
    const phase = match.thirdPlace ? 'Spiel um Platz 3' : match.phase === 'group' ? 'Gruppe ' + (match.group + 1)
      : ({2:'Finale',4:'Halbfinale',8:'Viertelfinale',16:'Achtelfinale'})[size] || 'Runde der ' + size;
    if (current?.status === 'active') {
      boards.set(board.boardId, {...current, phase, tournamentMatchId: current.tournamentMatchId || match.id});
      continue;
    }
    boards.set(board.boardId, {...board, tournamentMatchId:match.id, status:match.status, legScore:match.wins,
      phase, bestOf:2*match.legsToWin-1, winnerMemberId:match.winner,
      players:match.players.map((memberId,i)=>({memberId,name:names[i]}))});
  }
  return [...boards.values()];
}

module.exports = { validateLive, saveLive, getLive, listLive, mergeTournamentLive };
