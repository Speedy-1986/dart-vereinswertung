const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/teams.js'), 'utf8');
function setup(session = { id: 8, teams: [], closed: false }) {
  const context = vm.createContext({ state: { activeSession: session, members: [{ id: 1, name: 'Anna', active: true }, { id: 2, name: 'Ben', active: true }] }, escapeHtml: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'), window: { confirm: () => false }, showToast() {} });
  vm.runInContext(source, context);
  return context;
}
test('new evening starts with three named teams and two empty member slots', () => {
  const c = setup();
  const drafts = c.teamSessionDrafts();
  assert.deepEqual(JSON.parse(JSON.stringify(drafts)), [1, 2, 3].map(i => ({ name: `Team ${i}`, memberIds: ['', ''] })));
  const html = c.renderSessionTeamsPanel();
  assert.equal((html.match(/data-team-member=/g) || []).length, 6);
  assert.match(html, /id="sessionPlayersPanel"/);
});
test('payload preserves snapshot ID separately from proxy and reusable IDs', () => {
  const c = setup({ id: 8, teams: [{ id: 91, teamId: 7, participantMemberId: 300, name: 'A & B', roster: [{ id: 1, name: 'Anna' }, { id: 2, name: 'Ben' }] }] });
  const payload = JSON.parse(JSON.stringify(c.teamValidate(c.teamSessionDrafts())));
  assert.deepEqual(payload, [{ id: 91, teamId: 7, name: 'A & B', memberIds: [1, 2] }]);
  assert.match(c.renderSessionTeamsPanel(), /A &amp; B/);
});
test('validation rejects incomplete and repeated members but permits cross-team membership', () => {
  const c = setup();
  assert.throws(() => c.teamValidate([{ name: 'Team 1', memberIds: [1, ''] }]), /mindestens zwei/);
  assert.throws(() => c.teamValidate([{ name: 'Team 1', memberIds: [1, 1] }]), /nur einmal/);
  assert.throws(() => c.teamValidate([{ name: ' ', memberIds: [1, 2] }]), /Teamnamen/);
  assert.equal(c.teamValidate([{ name: 'A', memberIds: [1, 2] }, { name: 'B', memberIds: [1, 2, 3, ''] }])[1].memberIds.length, 3);
});
test('duplicate options remain selectable, explain conflict, and require confirmation', () => {
  const c = setup();
  const drafts = [{ name: 'Team 1', memberIds: [1, 2] }, { name: 'Team 2', memberIds: ['', ''] }];
  const html = c.teamMemberFields(drafts[1], 1, drafts);
  assert.match(html, /Anna \(spielt bereits in Team 1\)/);
  assert.doesNotMatch(html, /disabled/);
  assert.equal(c.teamConfirmMembers({ name: 'Team 2', memberIds: [1] }, 1, drafts), false);
  c.window.confirm = () => true;
  assert.equal(c.teamConfirmMembers({ name: 'Team 2', memberIds: [1] }, 1, drafts), true);
});
test('closed session shows actual snapshots and no edit controls', () => {
  const c = setup({ id: 8, closed: true, teams: [{ id: 3, name: '<Team>', memberIds: [1, 2] }] });
  const html = c.renderSessionTeamsPanel();
  assert.match(html, /&lt;Team>/);
  assert.equal((html.match(/ disabled/g) || []).length, 3);
  assert.doesNotMatch(html, /teamSaveSession|teamAddSession|data-team-remove|data-team-add-slot/);
  c.state.activeSession = { id: 9, closed: true, teams: [] };
  assert.equal(c.teamSessionDrafts().length, 0);
});
test('draft survives same-session rendering, changes session, and refreshes on closure', () => {
  const c = setup();
  vm.runInContext("teamSessionDrafts(); teamUi.drafts[0].name = 'Draft'; teamUi.dirty = true", c);
  c.state.activeSession = { id: 8, closed: false, teams: [] };
  assert.equal(c.teamSessionDrafts()[0].name, 'Draft');
  c.state.activeSession = { id: 8, closed: true, teams: [{ id: 10, name: 'Saved', memberIds: [1, 2] }] };
  assert.equal(c.teamSessionDrafts()[0].name, 'Saved');
  c.state.activeSession = { id: 9, closed: false, teams: [] };
  assert.equal(c.teamSessionDrafts()[0].name, 'Team 1');
});
test('team data loading is deduplicated and retries after a failure', async () => {
  const c = setup();
  const calls = [];
  c.api = async url => { calls.push(url); if (url === '/teams') throw new Error('Offline'); return []; };
  await assert.rejects(c.teamLoadData(), /Offline/);
  c.api = async url => { calls.push(url); return []; };
  await Promise.all([c.teamLoadData(), c.teamLoadData()]);
  assert.equal(calls.length, 4);
  await c.teamLoadData();
  assert.equal(calls.length, 4);
});
