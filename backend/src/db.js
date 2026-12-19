const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || 'darts',
  user: process.env.DB_USER || 'darts',
  password: process.env.DB_PASSWORD,
  max: 10,
  idleTimeoutMillis: 30000
});

async function migrate() {
  await pool.query('BEGIN');
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS members (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS sessions (
        id SERIAL PRIMARY KEY,
        played_on DATE NOT NULL,
        game_mode TEXT NOT NULL DEFAULT '501',
        checkin_mode TEXT NOT NULL DEFAULT 'Straight IN',
        finish_mode TEXT NOT NULL DEFAULT 'Double OUT',
        game_type TEXT NOT NULL DEFAULT 'Training',
        score_target INTEGER,
        notes TEXT NOT NULL DEFAULT '',
        closed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await pool.query("ALTER TABLE sessions ADD COLUMN IF NOT EXISTS game_type TEXT NOT NULL DEFAULT 'Training'");
    await pool.query("ALTER TABLE sessions ADD COLUMN IF NOT EXISTS checkin_mode TEXT NOT NULL DEFAULT 'Straight IN'");
    await pool.query('ALTER TABLE sessions ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ');
    await pool.query('CREATE TABLE IF NOT EXISTS tournaments(session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, data JSONB NOT NULL)');

    await pool.query(`
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await pool.query(`
      INSERT INTO app_settings (key, value)
      VALUES
        ('developmentMode', 'true'),
        ('maxBoards', '5')
      ON CONFLICT (key) DO NOTHING
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS session_players (
        id SERIAL PRIMARY KEY,
        session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        member_id INTEGER NOT NULL REFERENCES members(id),
        position INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (session_id, member_id)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS boards (
        id SERIAL PRIMARY KEY,
        session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        board_number INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (session_id, board_number)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS board_players (
        id SERIAL PRIMARY KEY,
        board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        member_id INTEGER NOT NULL REFERENCES members(id),
        position INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (board_id, member_id)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS scores (
        id SERIAL PRIMARY KEY,
        board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        member_id INTEGER NOT NULL REFERENCES members(id),
        leg_number INTEGER NOT NULL,
        round_number INTEGER,
        position INTEGER NOT NULL DEFAULT 0,
        won BOOLEAN NOT NULL DEFAULT FALSE,
        darts INTEGER,
        average NUMERIC(7, 1),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (board_id, member_id, leg_number),
        CHECK (leg_number > 0),
        CHECK (round_number IS NULL OR round_number > 0),
        CHECK (darts IS NULL OR darts > 0),
        CHECK (average IS NULL OR average >= 0)
      )
    `);

    // Keep the original scores before reducing the persisted leg precision.
    await pool.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'scores'
            AND column_name = 'average' AND numeric_scale <> 1
        ) THEN
          CREATE TABLE IF NOT EXISTS scores_before_average_one_decimal AS TABLE scores;
          ALTER TABLE scores ALTER COLUMN average TYPE NUMERIC(7, 1)
            USING ROUND(average, 1);
        END IF;
      END $$
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS special_events (
        id SERIAL PRIMARY KEY,
        board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        member_id INTEGER NOT NULL REFERENCES members(id),
        leg_number INTEGER NOT NULL,
        round_number INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        value INTEGER,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (leg_number > 0),
        CHECK (round_number > 0),
        CONSTRAINT special_events_event_type_check CHECK (event_type IN ('180', '171', 'CHIPS', 'HIGH_FINISH')),
        CHECK (value IS NULL OR value > 0)
      )
    `);

    await pool.query(`
      ALTER TABLE special_events DROP CONSTRAINT IF EXISTS special_events_event_type_check,
        ADD CONSTRAINT special_events_event_type_check CHECK (event_type IN ('180', '171', 'CHIPS', 'HIGH_FINISH'))
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS board_locks (
        board_id INTEGER PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
        client_id TEXT NOT NULL,
        client_label TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await pool.query('ALTER TABLE scores ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS live_boards (
        board_id INTEGER PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
        client_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision > 0),
        status TEXT NOT NULL CHECK (status IN ('active', 'finished', 'cancelled')),
        snapshot JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await pool.query('ALTER TABLE scores ADD COLUMN IF NOT EXISTS round_number INTEGER');
    await pool.query('UPDATE scores SET round_number = 1 WHERE round_number IS NULL');

    await pool.query(`
      INSERT INTO session_players (session_id, member_id, position)
      SELECT
        b.session_id,
        bp.member_id,
        MIN(bp.position)
      FROM board_players bp
      JOIN boards b ON b.id = bp.board_id
      GROUP BY b.session_id, bp.member_id
      ON CONFLICT (session_id, member_id) DO NOTHING
    `);

    await pool.query('CREATE INDEX IF NOT EXISTS idx_sessions_played_on ON sessions(played_on)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_boards_session_id ON boards(session_id)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_session_players_session_id ON session_players(session_id)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_scores_board_member ON scores(board_id, member_id)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_scores_board_round ON scores(board_id, round_number, leg_number)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_special_events_board ON special_events(board_id)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_special_events_member ON special_events(member_id)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_board_locks_updated ON board_locks(updated_at)');
    await pool.query(`
      ALTER TABLE members ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'person';
      CREATE TABLE IF NOT EXISTS teams (
        id SERIAL PRIMARY KEY, name TEXT NOT NULL, roster JSONB NOT NULL DEFAULT '[]', active BOOLEAN NOT NULL DEFAULT TRUE
      );
      CREATE UNIQUE INDEX IF NOT EXISTS teams_active_name ON teams(lower(name)) WHERE active;
      CREATE TABLE IF NOT EXISTS session_teams (
        id SERIAL PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        team_id INTEGER REFERENCES teams(id), participant_member_id INTEGER NOT NULL UNIQUE REFERENCES members(id),
        name TEXT NOT NULL, roster JSONB NOT NULL DEFAULT '[]', position INTEGER NOT NULL DEFAULT 0
      );
    `);
    await pool.query('COMMIT');
  } catch (error) {
    await pool.query('ROLLBACK');
    throw error;
  }
  await require('./bar').migrateBar();
}

async function withTransaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  pool,
  migrate,
  withTransaction
};
