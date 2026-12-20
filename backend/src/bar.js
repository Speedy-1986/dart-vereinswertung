const { createHash } = require('node:crypto');
const { pool, withTransaction } = require('./db');

const DRINKS = ['beer', 'cola', 'water'];
const DEFAULT_BAR = { enabled: false, guests: false, prices: { beer: null, cola: null, water: null }, emails: '', reportTitle: 'Getränkeabrechnung – [Monat] [Jahr]' };
const LOCK_ID = 1896009;

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}

function validateTemplate(value, field, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 250 || /[\x00-\x1f\x7f]/.test(value)) {
    fail(field+' muss 1 bis 250 Zeichen in einer Zeile enthalten.');
  }
  return value.trim();
}

function validateBarSettings(value) {
  if (!value || typeof value.enabled !== 'boolean' || typeof value.guests !== 'boolean') fail('Ungültige Thekeneinstellungen.');
  const prices = {};
  for (const drink of DRINKS) {
    const price = value.prices?.[drink];
    if (price === null && !value.enabled) prices[drink] = null;
    else if (Number.isSafeInteger(price) && price >= 0 && price <= 100000) prices[drink] = price;
    else fail('Bitte alle Getränkepreise in Cent angeben.');
  }
  const emails = String(value.emails || '').split(';').map(s => s.trim()).filter(Boolean);
  if (emails.length > 30 || emails.some(email => email.length > 254 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email))) fail('Bitte gültige E-Mail-Adressen mit Semikolon trennen.');
  return { enabled: value.enabled, guests: value.guests, prices, emails: [...new Set(emails)].join('; '),
    reportTitle: validateTemplate(value.reportTitle,'Betreff der Monatsabrechnung',DEFAULT_BAR.reportTitle) };
}

async function migrateBar() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bar_accounts (
      id SERIAL PRIMARY KEY,
      session_id INTEGER NOT NULL REFERENCES sessions(id),
      member_id INTEGER REFERENCES members(id),
      guest_name TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','written')),
      revision INTEGER NOT NULL DEFAULT 0,
      CHECK ((member_id IS NULL) <> (guest_name IS NULL)),
      UNIQUE (session_id, member_id)
    );
    CREATE TABLE IF NOT EXISTS bar_drinks (
      id SERIAL PRIMARY KEY,
      account_id INTEGER NOT NULL REFERENCES bar_accounts(id),
      drink TEXT NOT NULL CHECK (drink IN ('beer','cola','water')),
      price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
      booked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      voided_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS bar_payments (
      id SERIAL PRIMARY KEY,
      account_id INTEGER NOT NULL REFERENCES bar_accounts(id),
      paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
      given_cents INTEGER NOT NULL CHECK (given_cents >= amount_cents),
      voided_at TIMESTAMPTZ
    );
    ALTER TABLE bar_payments ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS bar_allocations (
      payment_id INTEGER NOT NULL REFERENCES bar_payments(id),
      account_id INTEGER NOT NULL REFERENCES bar_accounts(id),
      amount_cents INTEGER NOT NULL,
      cash_cents INTEGER NOT NULL DEFAULT 0 CHECK (cash_cents >= 0),
      PRIMARY KEY (payment_id, account_id)
    );
    ALTER TABLE bar_allocations ADD COLUMN IF NOT EXISTS cash_cents INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS bar_actions (
      id BIGSERIAL PRIMARY KEY,
      request_id TEXT UNIQUE,
      fingerprint TEXT,
      account_id INTEGER REFERENCES bar_accounts(id),
      session_id INTEGER NOT NULL REFERENCES sessions(id),
      action TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS bar_drinks_account ON bar_drinks(account_id);
    CREATE INDEX IF NOT EXISTS bar_allocations_account ON bar_allocations(account_id);
    CREATE INDEX IF NOT EXISTS bar_accounts_member ON bar_accounts(member_id);
  `);
}

async function settings(client = pool) {
  const row = (await client.query("SELECT value FROM app_settings WHERE key='bar'")).rows[0];
  return row ? validateBarSettings(JSON.parse(row.value)) : { ...DEFAULT_BAR, prices: { ...DEFAULT_BAR.prices } };
}

async function lockBar(client) {
  await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK_ID]);
}

async function updateBarSettings(payload) {
  return withTransaction(async client => {
    await lockBar(client);
    const previous=await settings(client);
    const value=validateBarSettings({...payload,
      reportTitle:payload?.reportTitle===undefined?previous.reportTitle:payload.reportTitle});
    await client.query("INSERT INTO app_settings(key,value) VALUES ('bar',$1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()", [JSON.stringify(value)]);
    return value;
  });
}

async function evening(client, id) {
  const row = (await client.query('SELECT id, played_on::text AS date, game_type AS "gameType", closed_at AS "closedAt" FROM sessions WHERE id=$1', [id])).rows[0];
  if (!row) fail('Spielabend nicht gefunden.', 404);
  return row;
}

async function developmentMode(client) {
  return (await client.query("SELECT value FROM app_settings WHERE key='developmentMode'")).rows[0]?.value === 'true';
}

async function visibleEvening(client, id) {
  const session = await evening(client,id);
  if (session.gameType === 'Test' && !(await developmentMode(client))) fail('Spielabend nicht gefunden.',404);
  return session;
}

async function participants(client, id) {
  return (await client.query(`
    SELECT DISTINCT m.id,m.name FROM members m WHERE m.kind='person' AND (
      EXISTS(SELECT 1 FROM session_players sp WHERE sp.session_id=$1 AND sp.member_id=m.id)
      OR EXISTS(SELECT 1 FROM session_teams st CROSS JOIN LATERAL jsonb_array_elements(st.roster) r WHERE st.session_id=$1 AND (r->>'id')::int=m.id)
    ) ORDER BY m.name,m.id`, [id])).rows;
}

const accountQuery = `
  SELECT a.id, a.session_id AS "sessionId", a.member_id AS "memberId", COALESCE(m.name,a.guest_name) name,
    a.guest_name IS NOT NULL AS guest, a.status, a.revision, s.played_on::text AS date, s.game_type AS "gameType",
    COALESCE((SELECT action='unlock' FROM bar_actions WHERE account_id=a.id AND action IN ('unlock','pay','write','write-on-close','settle-on-close') ORDER BY id DESC LIMIT 1),false) AS "correctionOpen",
    COALESCE(d.total,0)::int AS "totalCents", COALESCE(d.counts,'[]') AS drinks,
    COALESCE(p.total,0)::int AS "allocatedCents", COALESCE(h.payments,'[]') AS payments,
    COALESCE(d.total,0)::int-COALESCE(p.total,0)::int AS "balanceCents"
  FROM bar_accounts a JOIN sessions s ON s.id=a.session_id LEFT JOIN members m ON m.id=a.member_id
  LEFT JOIN LATERAL (
    SELECT SUM(price_cents*n) total, jsonb_agg(jsonb_build_object('drink',drink,'priceCents',price_cents,'count',n) ORDER BY drink,price_cents) counts
    FROM (SELECT drink,price_cents,COUNT(*)::int n FROM bar_drinks WHERE account_id=a.id AND voided_at IS NULL GROUP BY drink,price_cents) q
  ) d ON true
  LEFT JOIN LATERAL (
    SELECT SUM(al.amount_cents) total FROM bar_allocations al JOIN bar_payments bp ON bp.id=al.payment_id
    WHERE al.account_id=a.id AND bp.voided_at IS NULL
  ) p ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('id',bp.id,'amountCents',bp.amount_cents,'givenCents',bp.given_cents,
      'paidAt',bp.paid_at,'voidedAt',bp.voided_at) ORDER BY bp.id DESC) payments
    FROM bar_payments bp WHERE bp.account_id=a.id
  ) h ON true
`;

function previousAccounts(account, accounts) {
  if (!account.memberId) return [];
  return accounts.filter(other => other.memberId === account.memberId && other.sessionId !== account.sessionId
    && (other.gameType === 'Test') === (account.gameType === 'Test')
    && (other.date < account.date || (other.date === account.date && other.sessionId < account.sessionId))
    && other.balanceCents !== 0);
}

function annotate(account, all) {
  const previous = previousAccounts(account, all);
  const previousCents = previous.reduce((total, item) => total + item.balanceCents, 0);
  return { ...account, key: account.memberId ? 'm:' + account.memberId : 'g:' + account.id,
    previousCents, previous: previous.map(({ sessionId, date, balanceCents }) => ({ sessionId, date, balanceCents })),
    dueCents: Math.max(0, account.balanceCents + previousCents),
    creditCents: Math.max(0, -(account.balanceCents + previousCents)) };
}

async function snapshot(client, sessionId) {
  const session = await evening(client, sessionId);
  const all = (await client.query(accountQuery + ' ORDER BY s.played_on,a.session_id,a.id')).rows;
  const actual = all.filter(a => a.sessionId === sessionId);
  const members = await participants(client, sessionId);
  const missing = members.filter(m => !actual.some(a => a.memberId === m.id)).map(m => ({
    id: null, memberId: m.id, sessionId, date: session.date, gameType:session.gameType, correctionOpen:false, name: m.name, guest: false, status: 'open',
    revision: 0, totalCents: 0, allocatedCents: 0, balanceCents: 0, drinks: [], payments: []
  }));
  return { session, accounts: [...actual, ...missing].map(a => annotate(a, all)).sort((a,b) => a.name.localeCompare(b.name,'de')) };
}

async function getBar(sessionId) {
  return withTransaction(async client => {
    await lockBar(client);
    if (!(await settings(client)).enabled) fail('Thekenverwaltung ist deaktiviert.',403);
    await visibleEvening(client,sessionId);
    return snapshot(client, sessionId);
  });
}

function keyParts(key) {
  const match = /^(m|g):([1-9]\d*)$/.exec(key || '');
  if (!match || !Number.isSafeInteger(Number(match[2])) || Number(match[2]) > 2147483647) fail('Ungültige Auswahl.');
  return [match[1], Number(match[2])];
}

async function materialize(client, sessionId, key, allowCreate = true) {
  const [kind, id] = keyParts(key);
  const condition = kind === 'm' ? 'member_id=$2' : 'id=$2 AND member_id IS NULL';
  let account = (await client.query('SELECT id,status,revision FROM bar_accounts WHERE session_id=$1 AND ' + condition, [sessionId,id])).rows[0];
  if (!account && kind === 'm' && allowCreate) {
    if (!(await participants(client,sessionId)).some(m => m.id === id)) fail('Mitglied gehört nicht zum Abend.',404);
    account = (await client.query('INSERT INTO bar_accounts(session_id,member_id) VALUES($1,$2) RETURNING id,status,revision',[sessionId,id])).rows[0];
  }
  if (!account) fail('Abrechnung nicht gefunden.',404);
  return account;
}

async function audit(client, sessionId, accountId, action, details, requestId = null, fingerprint = null) {
  await client.query('INSERT INTO bar_actions(session_id,account_id,action,details,request_id,fingerprint) VALUES($1,$2,$3,$4,$5,$6)',
    [sessionId,accountId,action,JSON.stringify(details),requestId,fingerprint]);
}

async function setStatus(client, id, status) {
  await client.query('UPDATE bar_accounts SET status=$2,revision=revision+1 WHERE id=$1',[id,status]);
}

// Allocate cash to individual evenings. Excess credit from a corrected
// payment is carried forward by an equal negative allocation, never by
// rewriting or deleting the original payment.
function paymentPlan(accounts) {
  const debt = accounts.filter(a => a.balanceCents > 0).sort((a,b) => a.date.localeCompare(b.date) || a.sessionId-b.sessionId);
  const credit = accounts.filter(a => a.balanceCents < 0);
  const allocations = debt.map(a => ({ id:a.id, cents:a.balanceCents, cashCents:a.balanceCents }));
  let remaining = debt.reduce((n,a) => n+a.balanceCents,0);
  for (const account of credit) {
    const used = Math.min(remaining,-account.balanceCents);
    if (used) {
      allocations.push({ id:account.id,cents:-used,cashCents:0 });
      let toApply = used;
      for (const row of allocations) {
        const part = Math.min(row.cashCents,toApply);
        row.cashCents -= part;
        toApply -= part;
        if (!toApply) break;
      }
    }
    remaining -= used;
  }
  return { amountCents:remaining, allocations };
}

async function settle(client, account, all, givenCents, expectedDue) {
  const previous = previousAccounts(account, all);
  const affected = [...previous,account];
  const plan = paymentPlan(affected);
  if (expectedDue !== plan.amountCents) fail('Offener Betrag wurde geändert. Bitte erneut prüfen.',409);
  if (!Number.isSafeInteger(givenCents) || givenCents < plan.amountCents || givenCents > 100000000) fail('Gegebener Betrag reicht nicht aus oder ist ungültig.');
  const payment = (await client.query('INSERT INTO bar_payments(account_id,amount_cents,given_cents) VALUES($1,$2,$3) RETURNING id',
    [account.id,plan.amountCents,givenCents])).rows[0];
  for (const row of plan.allocations) {
    await client.query('INSERT INTO bar_allocations(payment_id,account_id,amount_cents,cash_cents) VALUES($1,$2,$3,$4)',[payment.id,row.id,row.cents,row.cashCents]);
  }
  for (const item of affected) await setStatus(client,item.id,'paid');
  return { paymentId: payment.id, amountCents: plan.amountCents, givenCents, changeCents: givenCents-plan.amountCents, allocations:plan.allocations };
}

async function cancelPayment(client, accountId, paymentId) {
  if (!Number.isSafeInteger(paymentId) || paymentId < 1) fail('Ungültige Zahlung.');
  const payment=(await client.query(
    'UPDATE bar_payments SET voided_at=NOW() WHERE id=$1 AND account_id=$2 AND voided_at IS NULL RETURNING id,amount_cents',
    [paymentId,accountId])).rows[0];
  if (!payment) fail('Zahlung nicht gefunden oder bereits storniert.',409);
  const affected=(await client.query(
    'SELECT account_id id FROM bar_allocations WHERE payment_id=$1 UNION SELECT $2::int',
    [paymentId,accountId])).rows.map(row=>row.id);
  const accounts=(await client.query(accountQuery+' WHERE a.id=ANY($1::int[])',[affected])).rows;
  for (const row of accounts) {
    let status=row.status;
    if (status==='paid' && row.balanceCents>0) {
      const session=await evening(client,row.sessionId);
      status=session.closedAt?'written':'open';
    }
    await setStatus(client,row.id,status);
  }
  return {paymentId,amountCents:payment.amount_cents};
}

async function changeBar(sessionId, payload) {
  if (typeof payload.requestId !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(payload.requestId)) fail('Anfrage-ID fehlt.');
  const fingerprint = createHash('sha256').update(JSON.stringify([sessionId,payload.action,payload.key,payload.revision,payload.drink,payload.name,payload.givenCents,payload.expectedDue].concat(payload.action==='cancel-payment'?[payload.paymentId]:[]))).digest('hex');
  return withTransaction(async client => {
    await lockBar(client);
    const config = await settings(client);
    if (!config.enabled) fail('Thekenverwaltung ist deaktiviert.',403);
    const session = await visibleEvening(client,sessionId);
    const prior = (await client.query('SELECT fingerprint FROM bar_actions WHERE request_id=$1',[payload.requestId])).rows[0];
    if (prior) {
      if (prior.fingerprint !== fingerprint) fail('Anfrage-ID wurde bereits verwendet.',409);
      return snapshot(client,sessionId);
    }
    let accountId, details;
    if (payload.action === 'guest') {
      if (session.closedAt || !config.guests) fail('Gäste können hier nicht angelegt werden.',403);
      const name = String(payload.name || '').trim();
      if (!name || name.length > 120) fail('Bitte einen Gastnamen angeben.');
      const result = await client.query('INSERT INTO bar_accounts(session_id,guest_name) VALUES($1,$2) RETURNING id',[sessionId,name]);
      accountId = result.rows[0].id;
      details = { name };
    } else {
      if (session.closedAt && payload.action !== 'unlock') {
        const [kind, id] = keyParts(payload.key);
        const account = (await client.query(
          'SELECT a.id FROM bar_accounts a WHERE a.session_id=$1 AND ' +
          (kind === 'm' ? 'a.member_id=$2' : 'a.id=$2 AND a.member_id IS NULL') +
          " AND (SELECT action FROM bar_actions WHERE account_id=a.id AND action IN ('unlock','pay','write','write-on-close','settle-on-close') ORDER BY id DESC LIMIT 1)='unlock'",
          [sessionId,id])).rows[0];
        if (!account) fail('Abrechnung zuerst aufschließen.',423);
      }
      const account = await materialize(client,sessionId,payload.key,payload.action !== 'unlock');
      accountId = account.id;
      if (account.revision !== payload.revision) fail('Die Abrechnung wurde inzwischen geändert. Bitte erneut prüfen.',409);
      if (payload.action === 'unlock') {
        if (account.status === 'open' && !session.closedAt) fail('Die Abrechnung ist bereits geöffnet.',409);
        await setStatus(client,accountId,'open');
        details = { previousStatus: account.status };
      } else {
        if (account.status !== 'open') fail('Diese Abrechnung ist abgeschlossen.',423);
        if (payload.action==='cancel-payment') {
          details=await cancelPayment(client,accountId,payload.paymentId);
        } else if (['add','remove'].includes(payload.action)) {
          const drink = payload.drink;
          if (!DRINKS.includes(drink)) fail('Ungültiges Getränk.');
          if (payload.action === 'add') {
            const row = (await client.query('INSERT INTO bar_drinks(account_id,drink,price_cents) VALUES($1,$2,$3) RETURNING id,price_cents',
              [accountId,drink,config.prices[drink]])).rows[0];
            details = { drink, bookingId:row.id, priceCents:row.price_cents };
          } else {
            const row = (await client.query(`UPDATE bar_drinks SET voided_at=NOW() WHERE id=(
              SELECT id FROM bar_drinks WHERE account_id=$1 AND drink=$2 AND voided_at IS NULL ORDER BY id DESC LIMIT 1
              ) RETURNING id,price_cents`,[accountId,drink])).rows[0];
            if (!row) fail('Kein Getränk zum Entfernen vorhanden.',409);
            details = { drink, bookingId:row.id, priceCents:row.price_cents };
          }
          await setStatus(client,accountId,'open');
        } else {
          const all = (await client.query(accountQuery)).rows;
          const current = all.find(a => a.id === accountId);
          if (payload.action === 'pay') details = await settle(client,current,all,payload.givenCents,payload.expectedDue);
          else if (payload.action === 'write') {
            if (current.guest) fail('Gäste müssen am selben Abend bezahlen.');
            if (payload.expectedDue !== annotate(current,all).dueCents) fail('Offener Betrag wurde geändert. Bitte erneut prüfen.',409);
            await setStatus(client,accountId,'written');
            details = { balanceCents:current.balanceCents };
          } else fail('Unbekannte Aktion.');
        }
      }
    }
    await audit(client,sessionId,accountId,payload.action,details,payload.requestId,fingerprint);
    return snapshot(client,sessionId);
  });
}

async function openAccounts(client, sessionId) {
  const { accounts } = await snapshot(client,sessionId);
  return accounts.filter(a => a.status === 'open' && a.id !== null);
}

async function closeBarSession(sessionId, payload = {}) {
  await withTransaction(async client => {
    await lockBar(client);
    await evening(client,sessionId);
    if ((await settings(client)).enabled) {
      const open = await openAccounts(client,sessionId);
      const payable = open.filter(a=>a.balanceCents>0);
      if (payable.some(a => a.guest)) fail('Offene Gastabrechnungen müssen vor dem Beenden bezahlt werden.',409);
      if (payable.length && payload.writeBar !== true) fail('Offene Getränkeabrechnungen zuerst bearbeiten.',409);
      if (payable.length) {
        const expected = payable.map(a => [a.id,a.revision]).sort((a,b) => a[0]-b[0]);
        if (JSON.stringify(payload.barRevisions) !== JSON.stringify(expected)) fail('Getränkeabrechnungen wurden geändert. Bitte erneut prüfen.',409);
      }
      for (const a of open) {
        const hasDebt=a.balanceCents>0;
        await setStatus(client,a.id,hasDebt?'written':'paid');
        await audit(client,sessionId,a.id,hasDebt?'write-on-close':'settle-on-close',{balanceCents:a.balanceCents});
      }
    }
    await client.query('UPDATE sessions SET closed_at=COALESCE(closed_at,NOW()),updated_at=NOW() WHERE id=$1',[sessionId]);
  });
}

async function monthlyBar(month, testMode = false) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) fail('Bitte einen gültigen Monat auswählen.');
  return withTransaction(async client => {
    await lockBar(client);
    if (!(await settings(client)).enabled) fail('Thekenverwaltung ist deaktiviert.',403);
    if (testMode && !(await developmentMode(client))) fail('Testdaten sind nur in der Entwicklungsphase verfügbar.',403);
    const drinks = (await client.query(`
      SELECT d.drink, COUNT(*)::int count, SUM(d.price_cents)::int AS "valueCents"
      FROM bar_drinks d JOIN bar_accounts a ON a.id=d.account_id JOIN sessions s ON s.id=a.session_id
      WHERE d.voided_at IS NULL AND (s.game_type='Test')=$2 AND s.played_on >= ($1||'-01')::date AND s.played_on < ($1||'-01')::date + INTERVAL '1 month'
      GROUP BY d.drink`,[month,testMode])).rows;
    const accounts = (await client.query(accountQuery + " WHERE (s.game_type='Test')=$2 AND to_char(s.played_on,'YYYY-MM')=$1",[month,testMode])).rows;
    const valueCents = drinks.reduce((n,d)=>n+d.valueCents,0);
    const paidCents = accounts.reduce((n,a)=>n+Math.min(a.totalCents,Math.max(0,a.allocatedCents)),0);
    const creditCents = accounts.reduce((n,a)=>n+Math.max(0,-a.balanceCents),0);
    const { receipts, oldPayments } = (await client.query(`
      SELECT (SELECT COALESCE(SUM(amount_cents),0)::int FROM bar_payments bp JOIN bar_accounts ba ON ba.id=bp.account_id JOIN sessions bs ON bs.id=ba.session_id WHERE bp.voided_at IS NULL AND (bs.game_type='Test')=$2 AND to_char(paid_at AT TIME ZONE 'Europe/Berlin','YYYY-MM')=$1) receipts,
        (SELECT COALESCE(SUM(al.cash_cents),0)::int FROM bar_allocations al JOIN bar_payments p ON p.id=al.payment_id
         JOIN bar_accounts a ON a.id=al.account_id JOIN sessions s ON s.id=a.session_id
         WHERE p.voided_at IS NULL AND (s.game_type='Test')=$2 AND to_char(p.paid_at AT TIME ZONE 'Europe/Berlin','YYYY-MM')=$1 AND to_char(s.played_on,'YYYY-MM')<$1) AS "oldPayments"`,[month,testMode])).rows[0];
    return { month, test: testMode, drinks, count:drinks.reduce((n,d)=>n+d.count,0), valueCents, paidCents, openCents:valueCents-paidCents, creditCents, oldPaymentsCents:oldPayments, receiptsCents:receipts };
  });
}

// A test payment can cover multiple evenings. Retain the cash actually
// allocated to surviving invoices, and keep only balanced credit transfers.
function remainingTestAllocations(allocations, removedIds) {
  const kept = allocations.filter(row => !removedIds.has(row.id));
  const positives = kept.filter(row => row.cents > 0);
  const negatives = kept.filter(row => row.cents < 0);
  let credit = Math.min(
    positives.reduce((n,row)=>n+row.cents-row.cashCents,0),
    negatives.reduce((n,row)=>n-row.cents,0)
  );
  let creditForDebts = credit;
  const result = [];
  for (const row of positives) {
    const used = Math.min(creditForDebts,row.cents-row.cashCents);
    creditForDebts -= used;
    if (row.cashCents+used) result.push({id:row.id,cents:row.cashCents+used,cashCents:row.cashCents});
  }
  for (const row of negatives) {
    const used = Math.min(credit,-row.cents);
    credit -= used;
    if (used) result.push({id:row.id,cents:-used,cashCents:0});
  }
  return result;
}

async function deleteTestBarHistory(client, sessionId, accounts) {
  const removed = new Set(accounts);
  const affected = new Set();
  const payments = (await client.query(`
    SELECT p.id,p.account_id AS "accountId",p.amount_cents AS "amountCents",p.given_cents AS "givenCents",s.game_type AS "gameType"
    FROM bar_payments p JOIN bar_accounts a ON a.id=p.account_id JOIN sessions s ON s.id=a.session_id
    WHERE p.account_id=ANY($1::int[]) OR EXISTS (
      SELECT 1 FROM bar_allocations al WHERE al.payment_id=p.id AND al.account_id=ANY($1::int[]))
    ORDER BY p.id`,[accounts])).rows;
  for (const payment of payments) {
    const allocations = (await client.query(`
      SELECT al.account_id AS id,al.amount_cents AS cents,al.cash_cents AS "cashCents",s.game_type AS "gameType"
      FROM bar_allocations al JOIN bar_accounts a ON a.id=al.account_id JOIN sessions s ON s.id=a.session_id
      WHERE al.payment_id=$1 ORDER BY al.account_id`,[payment.id])).rows;
    if (payment.gameType!=='Test' || allocations.some(row=>row.gameType!=='Test')) {
      fail('Eine Zahlung ist mit einem regulären Abend verbunden. Löschung abgebrochen.',409);
    }
    affected.add(payment.accountId);
    allocations.forEach(row=>affected.add(row.id));
    const remaining = removed.has(payment.accountId) ? [] : remainingTestAllocations(allocations,removed);
    await client.query('DELETE FROM bar_allocations WHERE payment_id=$1',[payment.id]);
    if (!remaining.length) {
      await client.query("DELETE FROM bar_actions WHERE action IN ('pay','cancel-payment') AND details->>'paymentId'=$1",[String(payment.id)]);
      await client.query('DELETE FROM bar_payments WHERE id=$1',[payment.id]);
      continue;
    }
    const amountCents=remaining.reduce((n,row)=>n+row.cashCents,0);
    const changeCents=payment.givenCents-payment.amountCents;
    const givenCents=amountCents+changeCents;
    await client.query('UPDATE bar_payments SET amount_cents=$2,given_cents=$3 WHERE id=$1',[payment.id,amountCents,givenCents]);
    for (const row of remaining) {
      await client.query('INSERT INTO bar_allocations(payment_id,account_id,amount_cents,cash_cents) VALUES($1,$2,$3,$4)',
        [payment.id,row.id,row.cents,row.cashCents]);
    }
    await client.query("UPDATE bar_actions SET details=$2::jsonb WHERE action='pay' AND details->>'paymentId'=$1",
      [String(payment.id),JSON.stringify({paymentId:payment.id,amountCents,givenCents,changeCents,allocations:remaining})]);
  }
  await client.query('DELETE FROM bar_actions WHERE session_id=$1 OR account_id=ANY($2::int[])',[sessionId,accounts]);
  await client.query('DELETE FROM bar_drinks WHERE account_id=ANY($1::int[])',[accounts]);
  await client.query('DELETE FROM bar_accounts WHERE id=ANY($1::int[])',[accounts]);
  const survivors=[...affected].filter(id=>!removed.has(id));
  if (survivors.length) {
    const rows=(await client.query(accountQuery+' WHERE a.id=ANY($1::int[])',[survivors])).rows;
    for (const row of rows) {
      let status=row.status;
      if (row.status==='paid' && row.balanceCents>0) {
        const session=await evening(client,row.sessionId);
        status=session.closedAt?'written':'open';
      }
      await setStatus(client,row.id,status);
    }
  }
}

// A regular evening is safe to remove when its bar history has no
// effective consumption, cash movements or credit allocations.
async function deleteEmptyBarHistory(client, sessionId, accounts) {
  const { active }=(await client.query(`
    SELECT EXISTS (
      SELECT 1 FROM bar_drinks WHERE account_id=ANY($1::int[]) AND voided_at IS NULL
      UNION ALL
      SELECT 1 FROM bar_payments p WHERE p.voided_at IS NULL AND (
        (p.account_id=ANY($1::int[]) AND p.amount_cents<>0)
        OR EXISTS (
          SELECT 1 FROM bar_allocations al WHERE al.payment_id=p.id AND al.amount_cents<>0
          AND (al.account_id=ANY($1::int[]) OR p.account_id=ANY($1::int[]))
        )
      )
    ) AS active`,[accounts])).rows[0];
  if (active) fail('Der Abend enthält noch wirksame reguläre Getränkeabrechnungen oder Zahlungen und kann nicht gelöscht werden.',409);
  await client.query(`
    DELETE FROM bar_allocations WHERE account_id=ANY($1::int[])
    OR payment_id IN (SELECT id FROM bar_payments WHERE account_id=ANY($1::int[]))`,[accounts]);
  await client.query('DELETE FROM bar_payments WHERE account_id=ANY($1::int[])',[accounts]);
  await client.query('DELETE FROM bar_actions WHERE session_id=$1 OR account_id=ANY($2::int[])',[sessionId,accounts]);
  await client.query('DELETE FROM bar_drinks WHERE account_id=ANY($1::int[])',[accounts]);
  await client.query('DELETE FROM bar_accounts WHERE id=ANY($1::int[])',[accounts]);
}

async function deleteBarSafeSession(sessionId) {
  await withTransaction(async client => {
    await lockBar(client);
    const session = await evening(client,sessionId);
    if (session.closedAt) fail('Dieser Spielabend ist abgeschlossen.',423);
    const accounts=(await client.query('SELECT id FROM bar_accounts WHERE session_id=$1',[sessionId])).rows.map(row=>row.id);
    if (session.gameType==='Test') {
      if (!(await developmentMode(client))) fail('Testabende können nur in der Entwicklungsphase gelöscht werden.',403);
      await deleteTestBarHistory(client,sessionId,accounts);
    } else if (accounts.length) {
      await deleteEmptyBarHistory(client,sessionId,accounts);
    }
    await client.query('DELETE FROM sessions WHERE id=$1',[sessionId]);
  });
}

module.exports = { DEFAULT_BAR, validateBarSettings, migrateBar, settings, updateBarSettings, getBar,
  changeBar, closeBarSession, monthlyBar, deleteBarSafeSession, paymentPlan, previousAccounts, remainingTestAllocations };
