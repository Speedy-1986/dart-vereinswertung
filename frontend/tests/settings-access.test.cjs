const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../public/app.js'), 'utf8');
const start = source.indexOf('async function setTab(tab) {');
const fn = source.slice(start, source.indexOf('\n}', start) + 2);
function harness() {
  const ctx = { state: { tab: 'members', activeBoardId: null }, settingsAccessToken: null, settingsUnlockPending: false,
    response: '0000', prompts: 0, renders: 0,
    requestSettingsPin: async () => { ctx.prompts++; return ctx.response; },
    api: async (_, options) => { if (JSON.parse(options.body).pin !== '0000') throw new Error('PIN falsch.'); return { token: 'grant' }; },
    showToast: message => { ctx.toast = message; },
    setActiveTabButton: tab => { ctx.state.tab = tab; }, render: () => { ctx.renders++; }, releaseActiveBoardLock: async () => {} };
  vm.createContext(ctx);vm.runInContext(fn, ctx);return ctx;
}
test('Opening settings always asks for PIN, including after leaving and reopening', async () => {
  const c = harness();await c.setTab('settings');assert.equal(c.state.tab, 'settings');assert.equal(c.prompts, 1);
  await c.setTab('members');assert.equal(c.settingsAccessToken, null);
  await c.setTab('settings');assert.equal(c.prompts, 2);
  await c.setTab('settings');assert.equal(c.prompts, 3);
});
test('Cancel or incorrect PIN leaves current page and board lock unchanged', async () => {
  const c = harness();c.state.activeBoardId = 12;c.response = null;await c.setTab('settings');
  assert.equal(c.state.tab,'members');assert.equal(c.state.activeBoardId,12);assert.equal(c.renders,0);
  c.response='wrong';await c.setTab('settings');assert.equal(c.state.tab,'members');assert.equal(c.renders,0);assert.equal(c.toast,'PIN falsch.');
});
