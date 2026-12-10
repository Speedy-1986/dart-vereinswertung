const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSettingsAuth } = require('../src/settings-auth');

test('Settings reject missing/wrong PIN and require the issued token for changes', () => {
  const auth = createSettingsAuth('0000');
  assert.throws(() => auth.requireAccess(), e => e.statusCode === 401);
  assert.throws(() => auth.unlock('1234', 'tablet'), e => e.statusCode === 401);
  assert.throws(() => auth.unlock(0, 'tablet'), e => e.statusCode === 401);
  const { token } = auth.unlock('0000', 'tablet');
  assert.doesNotThrow(() => auth.requireAccess(`Bearer ${token}`));
  assert.throws(() => auth.requireAccess('Bearer fabricated'), e => e.statusCode === 401);
});
test('Installation PIN replaces default and grants expire after 30 minutes', () => {
  let time = 0;
  const auth = createSettingsAuth('4567', () => time);
  assert.throws(() => auth.unlock('0000', 'tablet'), e => e.statusCode === 401);
  const { token } = auth.unlock('4567', 'tablet');
  time = 1800000;
  assert.throws(() => auth.requireAccess(`Bearer ${token}`), e => e.statusCode === 401);
});
test('Five wrong PINs trigger cooldown and later permit another attempt', () => {
  let time = 0;
  const auth = createSettingsAuth('0000', () => time);
  for (let n = 0; n < 5; n++) assert.throws(() => auth.unlock('9999', 'tablet'), e => e.statusCode === 401);
  assert.throws(() => auth.unlock('0000', 'tablet'), e => e.statusCode === 429);
  time = 60000;
  assert.ok(auth.unlock('0000', 'tablet').token);
});
