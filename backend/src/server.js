const { correctionLocked } = require('./tournament-correction');
const { migrateTournament, getTournament, changeTournament } = require('./tournament');
const { isTeamGame, isTournament } = require('./tournament-engine');
const { DEFAULT_COLORS, validateColors } = require('./theme');
const http = require('http');
const { validateClubName, validateDepartmentName, validateLogo } = require('./branding');
const { configuredPin, createSettingsAuth } = require('./settings-auth');
const settingsAuth = createSettingsAuth(configuredPin());
const { URL } = require('url');
const { pool, migrate, withTransaction } = require('./db');
const { getTeams, saveTeam, archiveTeam, sessionTeams, replaceSessionTeams } = require('./teams');
const { saveLive, getLive, listLive } = require('./live');
const bar = require('./bar');

const PORT = Number(process.env.PORT || 3000);
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';
const BOARD_LOCK_MAX_AGE_MINUTES = 15;

function sendJson(response, statusCode, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': CORS_ORIGIN,
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  response.end(body);
}

function sendError(response, statusCode, message, details) {
  sendJson(response, statusCode, {
    error: message,
    details: details || undefined
  });
}

async function readBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 3 * 1024 * 1024) throw Object.assign(new Error('Anfrage zu groß.'), { statusCode: 413 });
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};

  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error('Ungültiger JSON Body');
    error.statusCode = 400;
    throw error;
  }
}

function requiredText(value, fieldName) {
  const text = String(value || '').trim();
  if (!text) {
    const error = new Error(`${fieldName} ist erforderlich`);
    error.statusCode = 400;
    throw error;
  }
  return text;
}

function optionalText(value) {
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

function toPositiveInteger(value, fallback) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) return fallback;
  return number;
}

function toIntegerList(values) {
  return [...new Set((values || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
}

function toScoreTarget(gameMode) {
  const target = Number.parseInt(String(gameMode), 10);
  return Number.isFinite(target) && target > 0 ? target : null;
}

function normalizeSettingsRows(rows) {
  const settings = {
    developmentMode: true,
    maxBoards: 5,
    clubName: 'Mein Verein',
    departmentName: 'Abteilung Darts',
    clubLogoSvg: null,
    colors: { ...DEFAULT_COLORS },
    bar: { ...bar.DEFAULT_BAR, prices: { ...bar.DEFAULT_BAR.prices } }
  };

  for (const row of rows) {
    if (row.key === 'bar') settings.bar = bar.validateBarSettings(JSON.parse(row.value));
    if (row.key === 'colors') settings.colors = validateColors(JSON.parse(row.value));
    if (row.key === 'clubName') settings.clubName = row.value;
    if (row.key === 'departmentName') settings.departmentName = row.value;
    if (row.key === 'clubLogoSvg') settings.clubLogoSvg = row.value;
    if (row.key === 'developmentMode') settings.developmentMode = row.value === 'true';
    if (row.key === 'maxBoards') settings.maxBoards = Math.max(1, toPositiveInteger(row.value, 5));
  }

  return settings;
}

async function getSettings() {
  const result = await pool.query('SELECT key, value FROM app_settings');
  return normalizeSettingsRows(result.rows);
}

async function updateSettings(payload) {
  const developmentMode = Boolean(payload.developmentMode);
  const maxBoards = Math.min(20, Math.max(1, toPositiveInteger(payload.maxBoards, 5)));

  const values = [['developmentMode', String(developmentMode)], ['maxBoards', String(maxBoards)]];
  if (payload.colors !== undefined) values.push(['colors', JSON.stringify(validateColors(payload.colors))]);
  if (payload.clubName !== undefined) values.push(['clubName', validateClubName(payload.clubName)]);
  if (payload.departmentName !== undefined) values.push(['departmentName', validateDepartmentName(payload.departmentName)]);
  if (payload.logoUpload !== undefined) values.push(['clubLogoSvg', validateLogo(payload.logoUpload)]);
  await pool.query(`INSERT INTO app_settings(key,value)
    SELECT entry->>0,entry->>1 FROM jsonb_array_elements($1::jsonb) entry
    ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()`, [JSON.stringify(values)]);

  return getSettings();
}

async function assertSessionOpen(sessionId) {
  const result = await pool.query('SELECT closed_at FROM sessions WHERE id = $1', [sessionId]);
  if (result.rowCount === 0) {
    const error = new Error('Spielabend nicht gefunden');
    error.statusCode = 404;
    throw error;
  }

  if (result.rows[0].closed_at) {
    const error = new Error('Dieser Spielabend ist abgeschlossen und kann nicht mehr geändert werden');
    error.statusCode = 423;
    throw error;
  }
}

async function assertBoardSessionOpen(boardId) {
  const result = await pool.query(
    `
      SELECT s.closed_at
      FROM boards b
      JOIN sessions s ON s.id = b.session_id
      WHERE b.id = $1
    `,
    [boardId]
  );

  if (result.rowCount === 0) {
    const error = new Error('Board nicht gefunden');
    error.statusCode = 404;
    throw error;
  }

  if (result.rows[0].closed_at) {
    const error = new Error('Dieser Spielabend ist abgeschlossen und kann nicht mehr geändert werden');
    error.statusCode = 423;
    throw error;
  }
}

function isoDate(value) {
  const text = requiredText(value, 'Datum');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const error = new Error('Datum muss im Format YYYY-MM-DD vorliegen');
    error.statusCode = 400;
    throw error;
  }
  return text;
}

function addMonths(date, months) {
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  copy.setUTCMonth(copy.getUTCMonth() + months);
  return copy;
}

function asDateOnly(date) {
  return date.toISOString().slice(0, 10);
}

function monthName(date) {
  return new Intl.DateTimeFormat('de-DE', { month: 'short', timeZone: 'UTC' }).format(date).replace('.', '');
}

function periodRange(period, dateText) {
  const date = new Date(`${dateText}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    const error = new Error('Ungültiges Auswertungsdatum');
    error.statusCode = 400;
    throw error;
  }

  if (period === 'day') {
    const end = new Date(date);
    end.setUTCDate(end.getUTCDate() + 1);
    return {
      start: asDateOnly(date),
      end: asDateOnly(end),
      label: new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeZone: 'UTC' }).format(date)
    };
  }

  if (period === 'month') {
    const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
    const end = addMonths(start, 1);
    return {
      start: asDateOnly(start),
      end: asDateOnly(end),
      label: new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(start)
    };
  }

  if (period === 'quarter') {
    const quarterMonth = Math.floor(date.getUTCMonth() / 3) * 3;
    const start = new Date(Date.UTC(date.getUTCFullYear(), quarterMonth, 1));
    const end = addMonths(start, 3);
    return {
      start: asDateOnly(start),
      end: asDateOnly(end),
      label: `Q${Math.floor(quarterMonth / 3) + 1} ${start.getUTCFullYear()}`
    };
  }

  if (period === 'year') {
    const start = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    const end = new Date(Date.UTC(date.getUTCFullYear() + 1, 0, 1));
    return {
      start: asDateOnly(start),
      end: asDateOnly(end),
      label: String(start.getUTCFullYear())
    };
  }

  const start = addMonths(date, -2);
  const end = addMonths(date, 1);
  return {
    start: asDateOnly(start),
    end: asDateOnly(end),
    label: `${monthName(start)}-${monthName(date)} ${String(date.getUTCFullYear()).slice(-2)}`
  };
}

async function getMembers(includeInactive = false) {
  const result = await pool.query(
    `
      SELECT id, name, active, created_at AS "createdAt", updated_at AS "updatedAt"
      FROM members
      WHERE kind='person' AND ($1::boolean OR active = TRUE)
      ORDER BY active DESC, LOWER(name)
    `,
    [includeInactive]
  );
  return result.rows;
}

async function getSessions() {
  const result = await pool.query(`
    SELECT
      s.id,
      to_char(s.played_on, 'YYYY-MM-DD') AS "playedOn",
      s.game_mode AS "gameMode",
      s.checkin_mode AS "checkinMode",
      s.finish_mode AS "finishMode",
      s.game_type AS "gameType",
      s.score_target AS "scoreTarget",
      s.notes,
      s.closed_at IS NOT NULL AS "closed",
      s.closed_at AS "closedAt",
      COUNT(DISTINCT b.id)::int AS "boardCount",
      COUNT(DISTINCT sp.member_id)::int AS "playerCount"
    FROM sessions s
    LEFT JOIN boards b ON b.session_id = s.id
    LEFT JOIN session_players sp ON sp.session_id = s.id
    WHERE s.game_type <> 'Test' OR EXISTS (SELECT 1 FROM app_settings WHERE key = 'developmentMode' AND value = 'true')
    GROUP BY s.id
    ORDER BY s.played_on DESC, s.id DESC
  `);
  return result.rows;
}

async function getSessionDetail(sessionId) {
  const sessionResult = await pool.query(
    `
      SELECT
        id,
        to_char(played_on, 'YYYY-MM-DD') AS "playedOn",
        game_mode AS "gameMode",
        checkin_mode AS "checkinMode",
        finish_mode AS "finishMode",
        game_type AS "gameType",
        score_target AS "scoreTarget",
        notes,
        closed_at IS NOT NULL AS "closed",
        closed_at AS "closedAt"
      FROM sessions
      WHERE id = $1
        AND (game_type <> 'Test' OR EXISTS (SELECT 1 FROM app_settings WHERE key = 'developmentMode' AND value = 'true'))
    `,
    [sessionId]
  );

  if (sessionResult.rowCount === 0) return null;

  const boardResult = await pool.query(
    `
      SELECT id, board_number AS "boardNumber"
      FROM boards
      WHERE session_id = $1
      ORDER BY board_number
    `,
    [sessionId]
  );

  const sessionPlayerResult = await pool.query(
    `
      SELECT
        sp.position,
        m.id,
        m.name,
        m.active
      FROM session_players sp
      JOIN members m ON m.id = sp.member_id
      WHERE sp.session_id = $1
      ORDER BY sp.position, LOWER(m.name)
    `,
    [sessionId]
  );

  const boardIds = boardResult.rows.map((board) => board.id);
  let boardPlayerRows = [];
  let scoreRows = [];
  let specialEventRows = [];
  let boardLockRows = [];

  if (boardIds.length > 0) {
    const playerResult = await pool.query(
    `
      SELECT
        bp.board_id AS "boardId",
        bp.position,
        m.id,
        m.name,
        m.active
      FROM board_players bp
      JOIN members m ON m.id = bp.member_id
      WHERE bp.board_id = ANY($1::int[])
      ORDER BY bp.board_id, bp.position, LOWER(m.name)
    `,
      [boardIds]
    );
    boardPlayerRows = playerResult.rows;

    const scoreResult = await pool.query(
    `
      SELECT
        board_id AS "boardId",
        member_id AS "memberId",
        leg_number AS "legNumber",
        COALESCE(round_number, 1) AS "roundNumber",
        position,
        won,
        darts,
        average::float AS average
      FROM scores
      WHERE board_id = ANY($1::int[])
      ORDER BY board_id, COALESCE(round_number, 1), leg_number, position, member_id
    `,
      [boardIds]
    );
    scoreRows = scoreResult.rows;

    const specialEventResult = await pool.query(
      `
        SELECT
          e.id,
          e.board_id AS "boardId",
          e.member_id AS "memberId",
          e.leg_number AS "legNumber",
          e.round_number AS "roundNumber",
          e.event_type AS "eventType",
          e.value
        FROM special_events e
        WHERE e.board_id = ANY($1::int[])
        ORDER BY e.board_id, e.round_number, e.leg_number, e.member_id, e.id
      `,
      [boardIds]
    );
    specialEventRows = specialEventResult.rows;

    const lockResult = await pool.query(
      `
        SELECT
          board_id AS "boardId",
          client_id AS "clientId",
          client_label AS "clientLabel",
          updated_at AS "updatedAt"
        FROM board_locks
        WHERE board_id = ANY($1::int[])
          AND updated_at > NOW() - ($2::text::interval)
      `,
      [boardIds, `${BOARD_LOCK_MAX_AGE_MINUTES} minutes`]
    );
    boardLockRows = lockResult.rows;
  }

  const playersByBoard = new Map();
  for (const player of boardPlayerRows) {
    if (!playersByBoard.has(player.boardId)) playersByBoard.set(player.boardId, []);
    playersByBoard.get(player.boardId).push({
      id: player.id,
      name: player.name,
      active: player.active,
      position: player.position
    });
  }

  const scoresByBoard = new Map();
  for (const score of scoreRows) {
    if (!scoresByBoard.has(score.boardId)) scoresByBoard.set(score.boardId, []);
    scoresByBoard.get(score.boardId).push({
      memberId: score.memberId,
      legNumber: score.legNumber,
      roundNumber: score.roundNumber,
      position: score.position,
      won: score.won,
      darts: score.darts,
      average: score.average
    });
  }

  const specialEventsByBoard = new Map();
  for (const event of specialEventRows) {
    if (!specialEventsByBoard.has(event.boardId)) specialEventsByBoard.set(event.boardId, []);
    specialEventsByBoard.get(event.boardId).push({
      id: event.id,
      memberId: event.memberId,
      legNumber: event.legNumber,
      roundNumber: event.roundNumber,
      eventType: event.eventType,
      value: event.value
    });
  }

  const locksByBoard = new Map();
  for (const lock of boardLockRows) {
    locksByBoard.set(lock.boardId, {
      clientId: lock.clientId,
      clientLabel: lock.clientLabel,
      updatedAt: lock.updatedAt
    });
  }

  const teams = await sessionTeams(sessionId);
  const teamByMember = new Map(teams.map(t => [t.participantMemberId,t]));
  for (const p of sessionPlayerResult.rows) if(teamByMember.has(p.id)) Object.assign(p,{name:teamByMember.get(p.id).name,roster:teamByMember.get(p.id).roster});
  for (const players of playersByBoard.values()) for(const p of players) if(teamByMember.has(p.id)) Object.assign(p,{name:teamByMember.get(p.id).name,roster:teamByMember.get(p.id).roster});
  return {
    ...sessionResult.rows[0],
    teams,
    tournament: await getTournament(sessionId),
    players: sessionPlayerResult.rows.map((player) => ({
      id: player.id,
      name: player.name,
      active: player.active,
      roster: player.roster,
      position: player.position
    })),
    boards: boardResult.rows.map((board) => ({
      ...board,
      lock: locksByBoard.get(board.id) || null,
      players: playersByBoard.get(board.id) || [],
      scores: scoresByBoard.get(board.id) || [],
      specialEvents: specialEventsByBoard.get(board.id) || []
    }))
  };
}

async function acquireBoardLock(boardId, payload) {
  const clientId = requiredText(payload.clientId, 'Client-ID');
  const clientLabel = optionalText(payload.clientLabel || 'Tablet');
  const force = Boolean(payload.force);

  return withTransaction(async client => {
  await client.query('SELECT id FROM boards WHERE id=$1 FOR UPDATE', [boardId]);
  const existingResult = await client.query(
    `
      SELECT
        client_id AS "clientId",
        client_label AS "clientLabel",
        updated_at AS "updatedAt"
      FROM board_locks
      WHERE board_id = $1
        AND updated_at > NOW() - ($2::text::interval)
    `,
    [boardId, `${BOARD_LOCK_MAX_AGE_MINUTES} minutes`]
  );

  const existing = existingResult.rows[0];
  if (existing && existing.clientId !== clientId && !force) {
    return {
      ok: false,
      conflict: true,
      lock: existing
    };
  }

  const result = await client.query(
    `
      INSERT INTO board_locks (board_id, client_id, client_label, updated_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (board_id)
      DO UPDATE SET
        client_id = EXCLUDED.client_id,
        client_label = EXCLUDED.client_label,
        updated_at = NOW()
      RETURNING
        board_id AS "boardId",
        client_id AS "clientId",
        client_label AS "clientLabel",
        updated_at AS "updatedAt"
    `,
    [boardId, clientId, clientLabel]
  );

  return {
    ok: true,
    conflict: false,
    lock: result.rows[0]
  };
  });
}

async function releaseBoardLock(boardId, payload) {
  const clientId = optionalText(payload.clientId);
  if (!clientId) return { ok: true };
  await pool.query(
    'DELETE FROM board_locks WHERE board_id = $1 AND client_id = $2',
    [boardId, clientId]
  );
  return { ok: true };
}

async function assertGameTypeAvailable(gameType) {
  if (gameType === 'Gesamtranking') throw Object.assign(new Error('Gesamtranking ist nur als Rankingfilter verfügbar.'), {statusCode:400});
  if (gameType === 'Test' && !(await getSettings()).developmentMode) {
    throw Object.assign(new Error('Die Spielart Test ist nur während der Entwicklungsphase verfügbar.'), { statusCode: 403 });
  }
}

async function createSession(payload) {
  const playedOn = isoDate(payload.playedOn);
  const gameMode = requiredText(payload.gameMode || '501', 'Spielmodus');
  const checkinMode = requiredText(payload.checkinMode || 'Straight IN', 'Check-in');
  const finishMode = requiredText(payload.finishMode || 'Double OUT', 'Checkout');
  const gameType = requiredText(payload.gameType || 'Training', 'Spielart');
  await assertGameTypeAvailable(gameType);
  const notes = optionalText(payload.notes);
  const scoreTarget = toScoreTarget(gameMode);

  const sessionResult = await pool.query(
    `
      INSERT INTO sessions (played_on, game_mode, checkin_mode, finish_mode, game_type, score_target, notes)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id
    `,
    [playedOn, gameMode, checkinMode, finishMode, gameType, scoreTarget, notes]
  );

  if(isTeamGame(gameType)) await replaceSessionTeams(sessionResult.rows[0].id,{teams:[1,2,3].map(n=>({name:`Team ${n}`,memberIds:[]}))},true);
  return getSessionDetail(sessionResult.rows[0].id);
}

async function updateSession(sessionId, payload) {
  await assertSessionOpen(sessionId);
  const playedOn = isoDate(payload.playedOn);
  const gameMode = requiredText(payload.gameMode || '501', 'Spielmodus');
  const checkinMode = requiredText(payload.checkinMode || 'Straight IN', 'Check-in');
  const finishMode = requiredText(payload.finishMode || 'Double OUT', 'Checkout');
  const gameType = requiredText(payload.gameType || 'Training', 'Spielart');
  await assertGameTypeAvailable(gameType);
  if(await getTournament(sessionId)) throw Object.assign(new Error('Turniereinstellungen sind nach der Planung gesperrt. Vor Spielbeginn kann der Plan zurückgesetzt werden.'),{statusCode:409});
  const oldType=(await pool.query('SELECT game_type FROM sessions WHERE id=$1',[sessionId])).rows[0]?.game_type;
  if(oldType !== gameType && (isTeamGame(oldType) || isTeamGame(gameType))) {
    throw Object.assign(new Error('Für den Wechsel zwischen Einzel- und Team-Spiel bitte einen neuen Abend anlegen.'),{statusCode:409});
  }
  const notes = optionalText(payload.notes);
  const scoreTarget = toScoreTarget(gameMode);

  const result = await pool.query(
    `
      UPDATE sessions
      SET played_on = $1,
          game_mode = $2,
          checkin_mode = $3,
          finish_mode = $4,
          game_type = $5,
          score_target = $6,
          notes = $7,
          updated_at = NOW()
      WHERE id = $8
      RETURNING id
    `,
    [playedOn, gameMode, checkinMode, finishMode, gameType, scoreTarget, notes, sessionId]
  );

  if (result.rowCount === 0) return null;
  return getSessionDetail(sessionId);
}

async function closeSession(sessionId, payload = {}) {
  await bar.closeBarSession(sessionId,payload);
  return getSessionDetail(sessionId);
}

async function reopenSession(sessionId) {
  const settings = await getSettings();
  if (!settings.developmentMode) {
    const error = new Error('Aufschließen ist nur in der Entwicklungsphase erlaubt');
    error.statusCode = 403;
    throw error;
  }

  const result = await pool.query(
    `
      UPDATE sessions
      SET closed_at = NULL,
          updated_at = NOW()
      WHERE id = $1
      RETURNING id
    `,
    [sessionId]
  );

  if (result.rowCount === 0) return null;
  return getSessionDetail(sessionId);
}

async function replaceSessionPlayers(sessionId, memberIds) {
  await assertSessionOpen(sessionId);
  if(isTeamGame((await pool.query('SELECT game_type FROM sessions WHERE id=$1',[sessionId])).rows[0]?.game_type)) throw Object.assign(new Error('Bitte die Teams des Abends bearbeiten.'),{statusCode:409});
  if(await getTournament(sessionId)) throw Object.assign(new Error('Bitte zuerst den Turnierplan zurücksetzen, um die Teilnehmer zu ändern.'),{statusCode:409});
  const uniqueIds = toIntegerList(memberIds);

  await withTransaction(async (client) => {
    if (uniqueIds.length > 0) {
      await client.query(
        'DELETE FROM session_players WHERE session_id = $1 AND NOT (member_id = ANY($2::int[]))',
        [sessionId, uniqueIds]
      );
    } else {
      await client.query('DELETE FROM session_players WHERE session_id = $1', [sessionId]);
    }

    for (const [index, memberId] of uniqueIds.entries()) {
      await client.query(
        `
          INSERT INTO session_players (session_id, member_id, position)
          VALUES ($1, $2, $3)
          ON CONFLICT (session_id, member_id)
          DO UPDATE SET position = EXCLUDED.position
        `,
        [sessionId, memberId, index + 1]
      );
    }
  });

  return getSessionDetail(sessionId);
}

async function createBoard(sessionId, boardNumber) {
  await assertSessionOpen(sessionId);
  try {
    const result = await pool.query(
      `
        INSERT INTO boards (session_id, board_number)
        VALUES ($1, $2)
        RETURNING id, board_number AS "boardNumber"
      `,
      [sessionId, boardNumber]
    );

    return result.rows[0] || null;
  } catch (error) {
    if (error.code === '23505') {
      const duplicate = new Error(`Board ${boardNumber} ist für diesen Spielabend bereits angelegt`);
      duplicate.statusCode = 409;
      throw duplicate;
    }

    if (error.code === '23503') {
      const missingSession = new Error('Spielabend nicht gefunden');
      missingSession.statusCode = 404;
      throw missingSession;
    }

    throw error;
  }
}

async function deleteEmptyBoard(boardId) {
  await assertBoardSessionOpen(boardId);
  return withTransaction(async (client) => {
    await client.query('SELECT id FROM boards WHERE id=$1 FOR UPDATE', [boardId]);
    const planned=await client.query("SELECT 1 FROM tournaments t JOIN boards b ON b.session_id=t.session_id WHERE b.id=$1 AND EXISTS(SELECT 1 FROM jsonb_array_elements(t.data->'matches') m WHERE (m->>'boardId')::int=$1)",[boardId]);
    if(planned.rowCount) throw Object.assign(new Error('Diesem Board sind Turnierspiele zugewiesen. Bitte zuerst umplanen.'),{statusCode:409});
    const running = await client.query("SELECT board_id FROM live_boards WHERE board_id=$1 AND status='active'", [boardId]);
    if (running.rows.length) {
      throw Object.assign(new Error('Auf diesem Board läuft noch ein Leg. Bitte zuerst fortsetzen oder im Scoring abbrechen.'), { statusCode: 409 });
    }
    const scoreCount = await client.query(
      'SELECT COUNT(*)::int AS count FROM scores WHERE board_id = $1',
      [boardId]
    );

    if (scoreCount.rows[0].count > 0) {
      const error = new Error('Board kann nicht gelöscht werden, weil bereits Spiele eingetragen sind');
      error.statusCode = 409;
      throw error;
    }

    const result = await client.query(
      'DELETE FROM boards WHERE id = $1 RETURNING session_id AS "sessionId"',
      [boardId]
    );

    return result.rows[0] || null;
  });
}

// Serialize board writes with tournament changes, including starts on other boards.
async function boardPlan(client, boardId) {
  const { rows } = await client.query(
    'SELECT s.id, s.closed_at FROM sessions s JOIN boards b ON b.session_id=s.id WHERE b.id=$1 FOR UPDATE OF s,b',
    [boardId]
  );
  if (!rows.length || rows[0].closed_at) throw Object.assign(new Error('Board ist gesperrt.'), { statusCode: 409 });
  return (await client.query('SELECT data FROM tournaments WHERE session_id=$1', [rows[0].id])).rows[0]?.data;
}

async function replaceBoardPlayers(boardId, memberIds) {
  await assertBoardSessionOpen(boardId);
  const uniqueIds = toIntegerList(memberIds);

  await withTransaction(async (client) => {
    if (await boardPlan(client, boardId)) {
      throw Object.assign(new Error('Teilnehmer sind im Turnierplan festgelegt.'), { statusCode: 409 });
    }
    if (uniqueIds.length > 0) {
      await client.query(
        'DELETE FROM board_players WHERE board_id = $1 AND NOT (member_id = ANY($2::int[]))',
        [boardId, uniqueIds]
      );
      await client.query(
        'DELETE FROM scores WHERE board_id = $1 AND NOT (member_id = ANY($2::int[]))',
        [boardId, uniqueIds]
      );
    } else {
      await client.query('DELETE FROM board_players WHERE board_id = $1', [boardId]);
      await client.query('DELETE FROM scores WHERE board_id = $1', [boardId]);
    }

    for (const [index, memberId] of uniqueIds.entries()) {
      await client.query(
        `
          INSERT INTO board_players (board_id, member_id, position)
          VALUES ($1, $2, $3)
          ON CONFLICT (board_id, member_id)
          DO UPDATE SET position = EXCLUDED.position
        `,
        [boardId, memberId, index + 1]
      );
    }
  });
}

async function saveBoardScores(boardId, payload) {
  await assertBoardSessionOpen(boardId);
  let scores = Array.isArray(payload.scores) ? payload.scores : [];
  let specialEvents = Array.isArray(payload.specialEvents) ? payload.specialEvents : [];
  const maxLeg = Math.max(1, toPositiveInteger(payload.maxLeg, 1));

  await withTransaction(async (client) => {
    const plan = await boardPlan(client, boardId);
    const scoringMatch=payload.tournamentMatchId&&plan?.matches.find(m=>m.id===payload.tournamentMatchId);
    if(payload.tournamentMatchId&&(!scoringMatch||scoringMatch.boardId!==boardId||!Number.isInteger(scoringMatch.roundIndex)))throw Object.assign(new Error('Dieses Spiel wurde auf ein anderes Board übernommen.'),{statusCode:409});
    if(plan?.config.freeBoards&&!scoringMatch)throw Object.assign(new Error('Bitte das Turnierspiel erneut öffnen.'),{statusCode:409});
    const protectedRounds = (plan?.matches || [])
      .filter(m => m.boardId === boardId && Number.isInteger(m.roundIndex) && correctionLocked(plan, m))
      .map(m => m.roundIndex + 1);
    // The scoring client submits the whole board. Compare persisted values in
    // this transaction so omitted rows and changes to special events also roll back.
    const protectedResults = async () => (await client.query(`
      SELECT member_id, leg_number, round_number, position, won, darts, average, NULL::text AS event_type, NULL::int AS value
      FROM scores WHERE board_id=$1 AND round_number=ANY($2::int[])
      UNION ALL
      SELECT member_id, leg_number, round_number, NULL, NULL, NULL, NULL, event_type, value
      FROM special_events WHERE board_id=$1 AND round_number=ANY($2::int[])
      ORDER BY round_number, leg_number, member_id, event_type, value
    `, [boardId, protectedRounds])).rows;
    const before = protectedRounds.length ? await protectedResults() : null;
    const liveOwner = (await client.query(`SELECT l.status, l.run_id, bl.client_id FROM live_boards l
      LEFT JOIN board_locks bl ON bl.board_id=l.board_id WHERE l.board_id=$1`, [boardId])).rows[0];
    if (liveOwner?.status && liveOwner.client_id !== payload.clientId) {
      throw Object.assign(new Error('Das laufende Leg gehört zu einem anderen Gerät. Bitte das Board erneut öffnen und bewusst übernehmen.'), { statusCode: 409 });
    }
    const boardResult = await client.query(
      `
        SELECT se.score_target AS "scoreTarget"
        FROM boards b
        JOIN sessions se ON se.id = b.session_id
        WHERE b.id = $1
      `,
      [boardId]
    );
    const scoreTarget = Number(boardResult.rows[0]?.scoreTarget) || 501;
    const maxOneEighties = scoreTarget === 301 ? 1 : 2;
    const winningScores = new Set();

    if(scoringMatch){
      if(liveOwner?.status==='active'&&payload.liveRunId&&liveOwner.run_id!==payload.liveRunId)throw Object.assign(new Error('Das laufende Leg wurde inzwischen ersetzt.'),{statusCode:409});
      const roundNumber=scoringMatch.roundIndex+1;
      scores=scores.filter(row=>Number(row.roundNumber)===roundNumber);
      specialEvents=specialEvents.filter(row=>Number(row.roundNumber)===roundNumber);
      if(!scores.length||scores.some(row=>!scoringMatch.players.includes(Number(row.memberId))))throw Object.assign(new Error('Ungültige Ergebnisse für dieses Turnierspiel.'),{statusCode:409});
      const prior=(await client.query('SELECT DISTINCT leg_number FROM scores WHERE board_id=$1 AND round_number=$2 ORDER BY leg_number',[boardId,roundNumber])).rows;
      let next=Number((await client.query('SELECT COALESCE(MAX(leg_number),0) AS n FROM scores WHERE board_id=$1',[boardId])).rows[0].n)+1;
      const supplied=[...new Set(scores.map(row=>Number(row.legNumber)))].sort((a,b)=>a-b);
      const mapping=new Map(supplied.map((leg,i)=>[leg,prior[i]?.leg_number??next++]));
      scores=scores.map(row=>({...row,legNumber:mapping.get(Number(row.legNumber))}));
      specialEvents=specialEvents.filter(row=>mapping.has(Number(row.legNumber))).map(row=>({...row,legNumber:mapping.get(Number(row.legNumber))}));
      await client.query('DELETE FROM scores WHERE board_id=$1 AND round_number=$2',[boardId,roundNumber]);
      await client.query('DELETE FROM special_events WHERE board_id=$1 AND round_number=$2',[boardId,roundNumber]);
    }else{
      await client.query('DELETE FROM scores WHERE board_id = $1', [boardId]);
      await client.query('DELETE FROM special_events WHERE board_id = $1', [boardId]);
    }

    for (const score of scores) {
      const memberId = Number(score.memberId);
      const legNumber = Number(score.legNumber);
      const roundNumber = toPositiveInteger(score.roundNumber, 1);
      if (!Number.isInteger(memberId) || !Number.isInteger(legNumber) || legNumber <= 0) continue;

      const darts = score.darts === null || score.darts === '' || score.darts === undefined
        ? null
        : Number(score.darts);
      const average = score.average === null || score.average === '' || score.average === undefined
        ? null
        : Number(score.average);

      if (Boolean(score.won)) {
        winningScores.add(`${memberId}:${legNumber}`);
      }

      await client.query(
        `
          INSERT INTO scores (board_id, member_id, leg_number, round_number, position, won, darts, average)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          ON CONFLICT (board_id, member_id, leg_number)
          DO UPDATE SET
            round_number = EXCLUDED.round_number,
            position = EXCLUDED.position,
            won = EXCLUDED.won,
            darts = EXCLUDED.darts,
            average = EXCLUDED.average,
            updated_at = NOW()
        `,
        [
          boardId,
          memberId,
          legNumber,
          roundNumber,
          Math.max(0, toPositiveInteger(score.position, 0)),
          Boolean(score.won),
          Number.isFinite(darts) && darts > 0 ? darts : null,
          Number.isFinite(average) && average >= 0 ? average : null
        ]
      );
    }

    const highFinishLegs = new Set();
    const oneEightyCounts = new Map();
    for (const event of specialEvents) {
      const memberId = Number(event.memberId);
      const legNumber = Number(event.legNumber);
      const roundNumber = toPositiveInteger(event.roundNumber, 1);
      const eventType = event.eventType === 'HIGH_FINISH' ? 'HIGH_FINISH' : ['180', '171', 'CHIPS'].includes(event.eventType) ? event.eventType : null;
      const value = event.value === null || event.value === '' || event.value === undefined
        ? null
        : Number(event.value);
      if (!Number.isInteger(memberId) || !Number.isInteger(legNumber) || legNumber <= 0 || !eventType) continue;

      if (eventType === 'HIGH_FINISH') {
        if (!winningScores.has(`${memberId}:${legNumber}`)) continue;
        if (!Number.isFinite(value) || value < 101 || value > 170) continue;
        if (highFinishLegs.has(legNumber)) continue;
        highFinishLegs.add(legNumber);
      }

      if (['180', '171'].includes(eventType)) {
        const key = `${memberId}:${legNumber}`;
        const count = oneEightyCounts.get(key) || 0;
        if (count >= maxOneEighties) continue;
        oneEightyCounts.set(key, count + 1);
      }

      await client.query(
        `
          INSERT INTO special_events (board_id, member_id, leg_number, round_number, event_type, value)
          VALUES ($1, $2, $3, $4, $5, $6)
        `,
        [
          boardId,
          memberId,
          legNumber,
          roundNumber,
          eventType,
          eventType === 'HIGH_FINISH' ? value : null
        ]
      );
    }
    if (before && JSON.stringify(before) !== JSON.stringify(await protectedResults())) {
      throw Object.assign(new Error('Das Folgespiel wurde bereits gestartet. Korrekturen sind gesperrt.'), { statusCode: 409 });
    }
  });
}

async function getRanking(params) {
  const selectedDate = params.get('date') || asDateOnly(new Date());
  const period = params.get('period') || 'day';
  const gameMode = params.get('gameMode') || null;
  const checkinMode = params.get('checkinMode') || null;
  const finishMode = params.get('finishMode') || null;
  const gameType = params.get('gameType') || 'Training';
  const gameTypes = gameType === 'Gesamtranking' ? ['Training', 'Quartalsturnier'] : [gameType];
  for (const type of gameTypes) await assertGameTypeAvailable(type);
  const range = periodRange(period, selectedDate);

  const result = await pool.query(
    `
      WITH score_base AS (
        SELECT
          m.id AS member_id,
          COALESCE(st.name,m.name) AS name,
          CASE WHEN st.id IS NULL THEN 'member:'||m.id ELSE COALESCE('team:'||st.team_id,'named:'||lower(st.name)) END AS ranking_key,
          COALESCE(st.roster,'[]'::jsonb) AS roster,
          s.won,
          s.darts,
          CASE
            WHEN s.average IS NOT NULL THEN s.average::numeric
            WHEN s.won = TRUE
              AND se.score_target IS NOT NULL
              AND s.darts IS NOT NULL
              AND s.darts > 0
            THEN ROUND(se.score_target * 3.0 / s.darts, 1)
            ELSE NULL
          END AS effective_average
        FROM scores s
        JOIN boards b ON b.id = s.board_id
        JOIN sessions se ON se.id = b.session_id
        JOIN members m ON m.id = s.member_id
        LEFT JOIN session_teams st ON st.participant_member_id=m.id AND st.session_id=se.id
        WHERE se.played_on >= $1::date
          AND se.played_on < $2::date
          AND ($3::text IS NULL OR se.game_mode = $3)
          AND ($4::text IS NULL OR se.checkin_mode = $4)
          AND ($5::text IS NULL OR se.finish_mode = $5)
        AND se.game_type = ANY($6::text[])
        AND (se.game_type <> 'Test' OR EXISTS (SELECT 1 FROM app_settings WHERE key = 'developmentMode' AND value = 'true'))
          AND (s.won = TRUE OR s.darts IS NOT NULL OR s.average IS NOT NULL)
      ),
      aggregated AS (
        SELECT
          MIN(member_id) AS member_id,
          MAX(name) AS name,
          jsonb_agg(DISTINCT roster) AS rosters,
          COUNT(*)::int AS games,
          SUM(CASE WHEN won THEN 1 ELSE 0 END)::int AS wins,
          AVG(effective_average) AS average
        FROM score_base
        GROUP BY ranking_key
      )
      SELECT
        (ROW_NUMBER() OVER (
          ORDER BY
            average DESC NULLS LAST,
            wins DESC,
            games DESC,
            LOWER(name)
        ))::int AS rank,
        member_id AS "memberId",
        name,
        rosters,
        ROUND(average, 2)::float AS average,
        wins AS "wonGames",
        games AS "gameCount"
      FROM aggregated
      ORDER BY rank
    `,
    [range.start, range.end, gameMode, checkinMode, finishMode, gameTypes]
  );

  const specialEventResult = await pool.query(
    `
      SELECT
        e.event_type AS "eventType",
        e.value,
        e.round_number AS "roundNumber",
        e.leg_number AS "legNumber",
        m.id AS "memberId",
        COALESCE(st.name,m.name) AS name,
        b.board_number AS "boardNumber",
        to_char(se.played_on, 'YYYY-MM-DD') AS "playedOn"
      FROM special_events e
      JOIN boards b ON b.id = e.board_id
      JOIN sessions se ON se.id = b.session_id
      JOIN members m ON m.id = e.member_id
      LEFT JOIN session_teams st ON st.participant_member_id=m.id AND st.session_id=se.id
      WHERE se.played_on >= $1::date
        AND se.played_on < $2::date
        AND ($3::text IS NULL OR se.game_mode = $3)
        AND ($4::text IS NULL OR se.checkin_mode = $4)
        AND ($5::text IS NULL OR se.finish_mode = $5)
        AND se.game_type = ANY($6::text[])
        AND (se.game_type <> 'Test' OR EXISTS (SELECT 1 FROM app_settings WHERE key = 'developmentMode' AND value = 'true'))
      ORDER BY se.played_on DESC, e.value DESC NULLS LAST, m.name, e.round_number, e.leg_number
    `,
    [range.start, range.end, gameMode, checkinMode, finishMode, gameTypes]
  );

  for(const row of result.rows) {
    row.roster=[...new Map((row.rosters||[]).flat().map(m=>[m.id,m])).values()];delete row.rosters;
  }
  if(isTeamGame(gameType)) {
    const identities=(await pool.query("SELECT participant_member_id,COALESCE('team:'||team_id,'named:'||lower(name)) AS key FROM session_teams")).rows;
    const representative=new Map();const keyById=new Map(identities.map(t=>[t.participant_member_id,t.key]));
    for(const row of result.rows) representative.set(keyById.get(row.memberId),row.memberId);
    for(const event of specialEventResult.rows) event.memberId=representative.get(keyById.get(event.memberId))||event.memberId;
  }

  const oneEighties = specialEventResult.rows.filter((event) => event.eventType === '180');
  const chipsCounts = [...specialEventResult.rows.filter((event) => event.eventType === 'CHIPS').reduce((map, event) => {
    if (!map.has(event.memberId)) map.set(event.memberId, { memberId: event.memberId, name: event.name, count: 0 });
    map.get(event.memberId).count += 1;
    return map;
  }, new Map()).values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de') || a.memberId - b.memberId);
  const oneSeventyOnes = specialEventResult.rows.filter((event) => event.eventType === '171');
  const oneSeventyOneCounts = [...oneSeventyOnes.reduce((map, event) => {
    if (!map.has(event.memberId)) map.set(event.memberId, { memberId: event.memberId, name: event.name, count: 0 });
    map.get(event.memberId).count += 1;
    return map;
  }, new Map()).values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de'));
  const highFinishes = specialEventResult.rows.filter((event) => event.eventType === 'HIGH_FINISH');
  const oneEightyCounts = [...oneEighties.reduce((map, event) => {
    if (!map.has(event.memberId)) map.set(event.memberId, { memberId: event.memberId, name: event.name, count: 0 });
    map.get(event.memberId).count += 1;
    return map;
  }, new Map()).values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de'));

  return {
    period,
    date: selectedDate,
    start: range.start,
    end: range.end,
    label: range.label,
    gameMode,
    checkinMode,
    finishMode,
    gameType,
    rows: result.rows,
    specialEvents: {
      chipsCounts: period === 'day' ? chipsCounts.slice(0, 3) : chipsCounts,
      oneEighties,
      oneEightyCounts,
      oneSeventyOnes,
      oneSeventyOneCounts,
      highFinishes
    }
  };
}

async function handleRequest(request, response) {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  const path = url.pathname;

  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'Access-Control-Allow-Origin': CORS_ORIGIN,
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    response.end();
    return;
  }

  if (request.method === 'GET' && path === '/health') {
    sendJson(response, 200, { status: 'ok' });
    return;
  }

  if(path === '/api/teams' && request.method === 'GET') { sendJson(response,200,await getTeams()); return; }
  if(path === '/api/teams' && request.method === 'POST') { sendJson(response,201,await saveTeam(null,await readBody(request))); return; }
  const teamMatch=path.match(/^\/api\/teams\/(\d+)$/);
  if(teamMatch && request.method === 'PUT') { sendJson(response,200,await saveTeam(Number(teamMatch[1]),await readBody(request))); return; }
  if(teamMatch && request.method === 'DELETE') { sendJson(response,200,await archiveTeam(Number(teamMatch[1]))); return; }
  const sessionTeamsMatch=path.match(/^\/api\/sessions\/(\d+)\/teams$/);
  if(sessionTeamsMatch && request.method === 'PUT') {
    const id=Number(sessionTeamsMatch[1]);await replaceSessionTeams(id,await readBody(request));sendJson(response,200,await getSessionDetail(id));return;
  }

  if (path === '/api/members' && request.method === 'GET') {
    sendJson(response, 200, await getMembers(url.searchParams.get('includeInactive') === 'true'));
    return;
  }

  if (path === '/api/members' && request.method === 'POST') {
    const body = await readBody(request);
    const name = requiredText(body.name, 'Name');
    const result = await pool.query(
      `
        INSERT INTO members (name)
        VALUES ($1)
        ON CONFLICT (name)
        DO UPDATE SET active = TRUE, updated_at = NOW()
        RETURNING id, name, active
      `,
      [name]
    );
    sendJson(response, 201, result.rows[0]);
    return;
  }

  const memberMatch = path.match(/^\/api\/members\/(\d+)$/);
  if (memberMatch && request.method === 'PUT') {
    const body = await readBody(request);
    const result = await pool.query(
      `
        UPDATE members
        SET name = $1, active = $2, updated_at = NOW()
        WHERE id = $3
        RETURNING id, name, active
      `,
      [requiredText(body.name, 'Name'), body.active !== false, Number(memberMatch[1])]
    );
    if (result.rowCount === 0) {
      sendError(response, 404, 'Mitglied nicht gefunden');
      return;
    }
    sendJson(response, 200, result.rows[0]);
    return;
  }

  if (memberMatch && request.method === 'DELETE') {
    const result = await pool.query(
      `
        UPDATE members
        SET active = FALSE, updated_at = NOW()
        WHERE id = $1
        RETURNING id, name, active
      `,
      [Number(memberMatch[1])]
    );
    if (result.rowCount === 0) {
      sendError(response, 404, 'Mitglied nicht gefunden');
      return;
    }
    sendJson(response, 200, result.rows[0]);
    return;
  }

  if (path === '/api/sessions' && request.method === 'GET') {
    sendJson(response, 200, await getSessions());
    return;
  }

  if (path === '/api/sessions' && request.method === 'POST') {
    sendJson(response, 201, await createSession(await readBody(request)));
    return;
  }

  if (path === '/api/settings/unlock' && request.method === 'POST') {
    const payload = await readBody(request);
    sendJson(response, 200, settingsAuth.unlock(payload.pin, request.socket.remoteAddress));
    return;
  }

  if (path === '/api/settings' && request.method === 'GET') {
    sendJson(response, 200, await getSettings());
    return;
  }

  if (path === '/api/settings' && request.method === 'PUT') {
    settingsAuth.requireAccess(request.headers.authorization);
    sendJson(response, 200, await updateSettings(await readBody(request)));
    return;
  }

  if (path === '/api/bar/settings' && request.method === 'PUT') {
    settingsAuth.requireAccess(request.headers.authorization);
    sendJson(response,200,await bar.updateBarSettings(await readBody(request)));
    return;
  }
  if (path === '/api/bar/month' && request.method === 'GET') {
    sendJson(response,200,await bar.monthlyBar(url.searchParams.get('month'),url.searchParams.get('test') === '1'));
    return;
  }
  const barMatch = path.match(/^\/api\/sessions\/(\d+)\/bar$/);
  if (barMatch && request.method === 'GET') {
    sendJson(response,200,await bar.getBar(Number(barMatch[1])));
    return;
  }
  if (barMatch && request.method === 'POST') {
    sendJson(response,200,await bar.changeBar(Number(barMatch[1]),await readBody(request)));
    return;
  }

  const sessionMatch = path.match(/^\/api\/sessions\/(\d+)$/);
  if (sessionMatch && request.method === 'GET') {
    const session = await getSessionDetail(Number(sessionMatch[1]));
    if (!session) {
      sendError(response, 404, 'Spielabend nicht gefunden');
      return;
    }
    sendJson(response, 200, session);
    return;
  }

  if (sessionMatch && request.method === 'PUT') {
    const session = await updateSession(Number(sessionMatch[1]), await readBody(request));
    if (!session) {
      sendError(response, 404, 'Spielabend nicht gefunden');
      return;
    }
    sendJson(response, 200, session);
    return;
  }

  const sessionCloseMatch = path.match(/^\/api\/sessions\/(\d+)\/close$/);
  if (sessionCloseMatch && request.method === 'POST') {
    const session = await closeSession(Number(sessionCloseMatch[1]), await readBody(request));
    if (!session) {
      sendError(response, 404, 'Spielabend nicht gefunden');
      return;
    }
    sendJson(response, 200, session);
    return;
  }

  const sessionReopenMatch = path.match(/^\/api\/sessions\/(\d+)\/reopen$/);
  if (sessionReopenMatch && request.method === 'POST') {
    const session = await reopenSession(Number(sessionReopenMatch[1]));
    if (!session) {
      sendError(response, 404, 'Spielabend nicht gefunden');
      return;
    }
    sendJson(response, 200, session);
    return;
  }

  const tournamentMatch = path.match(/^\/api\/sessions\/(\d+)\/tournament$/);
  if (tournamentMatch && request.method === 'GET') {
    sendJson(response, 200, await getTournament(Number(tournamentMatch[1])));return;
  }
  if (tournamentMatch && request.method === 'PUT') {
    sendJson(response, 200, await changeTournament(Number(tournamentMatch[1]), await readBody(request)));
    return;
  }

  const sessionPlayersMatch = path.match(/^\/api\/sessions\/(\d+)\/players$/);
  if (sessionPlayersMatch && request.method === 'PUT') {
    const body = await readBody(request);
    const session = await replaceSessionPlayers(Number(sessionPlayersMatch[1]), body.memberIds);
    if (!session) {
      sendError(response, 404, 'Spielabend nicht gefunden');
      return;
    }
    sendJson(response, 200, session);
    return;
  }

  const sessionBoardsMatch = path.match(/^\/api\/sessions\/(\d+)\/boards$/);
  if (sessionBoardsMatch && request.method === 'POST') {
    const body = await readBody(request);
    const boardNumber = toPositiveInteger(body.boardNumber, null);
    if (!boardNumber || boardNumber > 99) {
      sendError(response, 400, 'Bitte eine gültige Boardnummer auswählen');
      return;
    }

    const board = await createBoard(Number(sessionBoardsMatch[1]), boardNumber);
    sendJson(response, 201, board);
    return;
  }

  if (sessionMatch && request.method === 'DELETE') {
    await bar.deleteBarSafeSession(Number(sessionMatch[1]));
    sendJson(response, 200, { ok: true });
    return;
  }

  const boardPlayersMatch = path.match(/^\/api\/boards\/(\d+)\/players$/);
  if (boardPlayersMatch && request.method === 'PUT') {
    const body = await readBody(request);
    await replaceBoardPlayers(Number(boardPlayersMatch[1]), body.memberIds);
    sendJson(response, 200, { ok: true });
    return;
  }

  const boardMatch = path.match(/^\/api\/boards\/(\d+)$/);
  if (boardMatch && request.method === 'DELETE') {
    const deleted = await deleteEmptyBoard(Number(boardMatch[1]));
    if (!deleted) {
      sendError(response, 404, 'Board nicht gefunden');
      return;
    }
    sendJson(response, 200, { ok: true, sessionId: deleted.sessionId });
    return;
  }

  const boardLockMatch = path.match(/^\/api\/boards\/(\d+)\/lock$/);
  if (boardLockMatch && request.method === 'POST') {
    sendJson(response, 200, await acquireBoardLock(Number(boardLockMatch[1]), await readBody(request)));
    return;
  }

  if (boardLockMatch && request.method === 'DELETE') {
    sendJson(response, 200, await releaseBoardLock(Number(boardLockMatch[1]), await readBody(request)));
    return;
  }

  const boardScoresMatch = path.match(/^\/api\/boards\/(\d+)\/scores$/);
  const liveMatch = path.match(/^\/api\/boards\/(\d+)\/live$/);
  if (liveMatch && request.method === 'GET') {
    sendJson(response, 200, await getLive(Number(liveMatch[1])));
    return;
  }
  if (liveMatch && request.method === 'PUT') {
    sendJson(response, 200, await saveLive(Number(liveMatch[1]), await readBody(request)));
    return;
  }
  if (path === '/api/live' && request.method === 'GET') {
    sendJson(response, 200, await listLive());
    return;
  }
  if (boardScoresMatch && request.method === 'PUT') {
    await saveBoardScores(Number(boardScoresMatch[1]), await readBody(request));
    sendJson(response, 200, { ok: true });
    return;
  }

  if (path === '/api/rankings' && request.method === 'GET') {
    sendJson(response, 200, await getRanking(url.searchParams));
    return;
  }

  sendError(response, 404, 'Route nicht gefunden');
}

async function start() {
  let lastError;
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      await migrate();
      await migrateTournament();
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      console.log(`Datenbank noch nicht bereit, Versuch ${attempt}/30`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }

  if (lastError) {
    throw lastError;
  }

  http.createServer(async (request, response) => {
    try {
      await handleRequest(request, response);
    } catch (error) {
      console.error(error);
      sendError(response, error.statusCode || 500, error.message || 'Serverfehler');
    }
  }).listen(PORT, '0.0.0.0', () => {
    console.log(`Dart API läuft auf Port ${PORT}`);
  });
}

start().catch((error) => {
  console.error('Backend konnte nicht gestartet werden', error);
  process.exit(1);
});
