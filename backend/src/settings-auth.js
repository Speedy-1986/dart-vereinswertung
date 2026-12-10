const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, timingSafeEqual } = require('node:crypto');

function configuredPin() {
  if (process.env.SETTINGS_PIN !== undefined) return process.env.SETTINGS_PIN;
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '../settings-auth.local.json'), 'utf8')).pin;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return '0000';
  }
}

function createSettingsAuth(pin, now = Date.now) {
  if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) throw new Error('Einstellungen-PIN muss aus vier Ziffern bestehen.');
  const tokens = new Map();
  const attempts = new Map();
  const fail = (message, statusCode) => { throw Object.assign(new Error(message), { statusCode }); };
  function unlock(candidate, client) {
    const time = now();
    for (const [key, record] of attempts) if (record.until <= time) attempts.delete(key);
    for (const [key, until] of tokens) if (until <= time) tokens.delete(key);
    const record = attempts.get(client) || { count: 0, until: time + 60000 };
    if (record.count >= 5) fail('Zu viele Versuche. Bitte nach einer Minute erneut versuchen.', 429);
    if (typeof candidate !== 'string' || !/^\d{4}$/.test(candidate) || !timingSafeEqual(Buffer.from(candidate), Buffer.from(pin))) {
      record.count++;
      attempts.set(client, record);
      fail('PIN falsch.', 401);
    }
    attempts.delete(client);
    const token = randomBytes(32).toString('hex');
    tokens.set(token, time + 30 * 60 * 1000);
    return { token };
  }
  function requireAccess(header) {
    const token = String(header || '').replace(/^Bearer /, '');
    if (!(tokens.get(token) > now())) {
      tokens.delete(token);
      fail('Bitte Einstellungen erneut mit PIN öffnen.', 401);
    }
  }
  return { unlock, requireAccess };
}
module.exports = { configuredPin, createSettingsAuth };
