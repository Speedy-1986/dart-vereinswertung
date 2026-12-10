/* Standalone classic-script team UI. Host supplies state, app, api and render helpers. */
const teamUi = { saved: [], roster: [], loaded: false, loading: null, error: '', sessionId: null, source: null, drafts: [], dirty: false, busy: false, editor: null };

function teamMemberIds(team) {
  return (team.memberIds || team.roster || team.players || []).map(member => Number(typeof member === 'object' ? member.id : member)).filter(id => Number.isInteger(id) && id > 0);
}
function teamDraft(team = {}) {
  const memberIds = teamMemberIds(team);
  while (memberIds.length < 2) memberIds.push('');
  return { id: team.id, teamId: team.teamId, name: team.name || '', memberIds };
}
function teamRoster() {
  const members = new Map((teamUi.loaded ? teamUi.roster : state.members || []).map(member => [Number(member.id), member]));
  for (const team of [...teamUi.saved, ...(state.activeSession?.teams || [])]) {
    for (const member of team.roster || team.players || []) {
      if (!members.has(Number(member.id))) members.set(Number(member.id), member);
    }
  }
  return [...members.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
}
async function teamLoadData(force = false) {
  if (teamUi.loading) return teamUi.loading;
  if (teamUi.loaded && !force) return;
  teamUi.loading = (async () => {
    try {
      const [teams, members] = await Promise.all([api('/teams'), api('/members?includeInactive=true')]);
      teamUi.saved = Array.isArray(teams) ? teams : teams.teams;
      teamUi.roster = members;
      teamUi.loaded = true;
      teamUi.error = '';
    } catch (error) {
      teamUi.error = error.message || 'Teams konnten nicht geladen werden.';
      throw error;
    } finally { teamUi.loading = null; }
  })();
  return teamUi.loading;
}
function renderMembersSubnav(active = 'members') {
  return `<nav class="team-subnav" aria-label="Mitgliederverwaltung"><button type="button" data-team-subtab="members" ${active === 'members' ? 'aria-current="page"' : ''}>Mitglieder</button><button type="button" data-team-subtab="teams" ${active === 'teams' ? 'aria-current="page"' : ''}>Teams</button></nav>`;
}
function attachMembersSubnavHandlers() {
  app.querySelectorAll('[data-team-subtab]').forEach(button => {
    button.onclick = () => {
      state.membersSubtab = button.dataset.teamSubtab;
      if (state.membersSubtab === 'teams') renderTeamsManagement();
      else renderMembers();
    };
  });
}
function teamBusyNames(memberId, index, drafts) {
  return drafts.filter((team, other) => other !== index && team.memberIds.some(id => Number(id) === Number(memberId))).map(team => team.name);
}
function teamMemberFields(team, index, drafts, closed = false) {
  const roster = teamRoster();
  return `<div class="team-roster">${team.memberIds.map((id, slot) => {
    const options = [...roster];
    if (id && !options.some(member => Number(member.id) === Number(id))) options.push({ id, name: `Mitglied #${id}` });
    return `<div class="team-member-slot"><label for="team-member-${index}-${slot}">Mitglied ${slot + 1}</label><div class="team-slot-controls"><select id="team-member-${index}-${slot}" data-team-member="${index}" data-team-slot="${slot}" ${closed ? 'disabled' : ''}><option value="">Mitglied auswählen</option>${options.filter(member => member.active !== false || Number(member.id) === Number(id)).map(member => {
      const busy = teamBusyNames(member.id, index, drafts);
      return `<option value="${Number(member.id)}" ${Number(member.id) === Number(id) ? 'selected' : ''}>${escapeHtml(member.name)}${member.active === false ? ' (inaktiv)' : ''}${busy.length ? escapeHtml(` (spielt bereits in ${busy.join(', ')})`) : ''}</option>`;
    }).join('')}</select>${!closed && team.memberIds.length > 2 ? `<button type="button" class="button secondary" data-team-remove-slot="${index}" data-team-slot="${slot}" aria-label="Mitglied ${slot + 1} entfernen">Entfernen</button>` : ''}</div></div>`;
  }).join('')}</div>${closed ? '' : `<button class="button secondary team-add-member" type="button" data-team-add-slot="${index}">+ Mitglied</button>`}`;
}
function teamValidate(drafts) {
  for (const team of drafts) {
    const ids = team.memberIds.filter(Boolean).map(Number);
    if (!team.name.trim()) throw new Error('Bitte einen Teamnamen eingeben.');
    if (ids.length < 2) throw new Error(`${team.name}: Bitte mindestens zwei Mitglieder auswählen.`);
    if (new Set(ids).size !== ids.length) throw new Error(`${team.name}: Ein Mitglied kann innerhalb eines Teams nur einmal spielen.`);
  }
  return drafts.map(team => ({ ...(team.id != null ? { id: team.id } : {}), ...(team.teamId != null ? { teamId: team.teamId } : {}), name: team.name.trim(), memberIds: team.memberIds.filter(Boolean).map(Number) }));
}
function teamConfirmMembers(candidate, index, drafts) {
  const conflicts = candidate.memberIds.filter(Boolean).map(id => {
    const names = teamBusyNames(id, index, drafts);
    return names.length ? `${teamRoster().find(member => Number(member.id) === Number(id))?.name || `Mitglied #${id}`} spielt bereits in ${names.join(', ')}.` : '';
  }).filter(Boolean);
  return !conflicts.length || window.confirm(`${conflicts.join('\n')}\n\nTrotzdem in ${candidate.name} einsetzen?`);
}
function teamBindRoster(root, drafts, repaint, editable = () => true) {
  root.querySelectorAll('[data-team-member]').forEach(select => {
    select.onchange = () => {
      if (!editable()) return;
      const index = Number(select.dataset.teamMember), slot = Number(select.dataset.teamSlot), value = select.value ? Number(select.value) : '';
      const team = drafts[index], previous = team.memberIds[slot];
      if (value && team.memberIds.some((id, other) => other !== slot && Number(id) === value)) {
        showToast('Dieses Mitglied ist im Team bereits ausgewählt.'); select.value = previous; return;
      }
      if (value && !teamConfirmMembers({ name: team.name, memberIds: [value] }, index, drafts)) { select.value = previous; return; }
      team.memberIds[slot] = value; repaint();
    };
  });
  root.querySelectorAll('[data-team-add-slot]').forEach(button => {
    button.onclick = () => { if (editable()) { drafts[Number(button.dataset.teamAddSlot)].memberIds.push(''); repaint(); } };
  });
  root.querySelectorAll('[data-team-remove-slot]').forEach(button => {
    button.onclick = () => {
      if (!editable()) return;
      const team = drafts[Number(button.dataset.teamRemoveSlot)], slot = Number(button.dataset.teamSlot);
      if (team.memberIds[slot] && !window.confirm('Dieses Mitglied aus dem Team entfernen?')) return;
      team.memberIds.splice(slot, 1); repaint();
    };
  });
}
async function teamRun(action) {
  if (teamUi.busy) return;
  teamUi.busy = true;
  try { await action(); } catch (error) { showToast(error.message || 'Teams konnten nicht gespeichert werden.'); }
  finally { teamUi.busy = false; }
}
function renderTeamsManagement() {
  state.membersSubtab = 'teams';
  if (!teamUi.editor) teamUi.editor = teamDraft();
  const editor = teamUi.editor;
  app.innerHTML = `${renderMembersSubnav('teams')}
    <section class="panel team-management">
      <h2>Teams</h2>
      <form id="teamEditor">
        <div class="members-toolbar team-name-toolbar">
          <div class="field">
            <label for="teamName">Teamname</label>
            <input id="teamName" type="text" required maxlength="100" value="${escapeHtml(editor.name)}" autocomplete="off">
          </div>
          <div class="actions team-editor-actions">
            <button class="button" type="submit">${editor.id ? 'Änderungen speichern' : 'Team anlegen'}</button>
            ${editor.id ? '<button class="button secondary" type="button" id="teamCancelEdit">Abbrechen</button>' : ''}
          </div>
        </div>
        ${teamMemberFields(editor, 0, [editor])}
      </form>
    </section><section class="panel team-management"><h2>Gespeicherte Teams</h2>${teamUi.error ? `<p role="alert">${escapeHtml(teamUi.error)}</p><button class="button secondary" id="teamRetry" type="button">Erneut laden</button>` : !teamUi.loaded ? '<p role="status">Teams werden geladen …</p>' : ''}<div class="team-saved-list">${teamUi.saved.map(team => `<article class="team-saved-row"><div><h3>${escapeHtml(team.name)}</h3><p>${teamMemberIds(team).map(id => escapeHtml(teamRoster().find(member => Number(member.id) === id)?.name || `Mitglied #${id}`)).join(' · ')}</p></div><div class="actions"><button class="button secondary" type="button" data-team-edit="${Number(team.id)}">Bearbeiten</button><button class="button secondary" type="button" data-team-delete="${Number(team.id)}">Löschen</button></div></article>`).join('') || (teamUi.loaded ? '<p class="empty-state">Noch keine Teams angelegt.</p>' : '')}</div></section>`;
  attachMembersSubnavHandlers();
  app.querySelector('#teamName').oninput = event => { editor.name = event.target.value; };
  teamBindRoster(app, [editor], renderTeamsManagement, () => !teamUi.busy);
  app.querySelector('#teamEditor').onsubmit = event => {
    event.preventDefault();
    teamRun(async () => {
      const [{ name, memberIds }] = teamValidate([editor]);
      await api(editor.id ? `/teams/${editor.id}` : '/teams', { method: editor.id ? 'PUT' : 'POST', body: JSON.stringify({ name, memberIds }) });
      teamUi.editor = null;
      await teamLoadData(true);
      if (state.tab === 'members' && state.membersSubtab === 'teams') renderTeamsManagement();
      showToast('Team gespeichert');
    });
  };
  const cancel = app.querySelector('#teamCancelEdit');
  if (cancel) cancel.onclick = () => { if (!teamUi.busy) { teamUi.editor = null; renderTeamsManagement(); } };
  app.querySelectorAll('[data-team-edit]').forEach(button => { button.onclick = () => {
    if (teamUi.busy) return;
    teamUi.editor = teamDraft(teamUi.saved.find(team => Number(team.id) === Number(button.dataset.teamEdit))); renderTeamsManagement();
  }; });
  app.querySelectorAll('[data-team-delete]').forEach(button => { button.onclick = () => {
    const team = teamUi.saved.find(item => Number(item.id) === Number(button.dataset.teamDelete));
    if (!window.confirm(`Team „${team.name}“ löschen? Bereits gespeicherte Spielabende bleiben erhalten.`)) return;
    teamRun(async () => {
      await api(`/teams/${team.id}`, { method: 'DELETE' });
      if (teamUi.editor?.id === team.id) teamUi.editor = null;
      await teamLoadData(true);
      if (state.tab === 'members' && state.membersSubtab === 'teams') renderTeamsManagement();
      showToast('Team gelöscht');
    });
  }; });
  const reload = () => teamLoadData(true).catch(() => {}).then(() => { if (state.tab === 'members' && state.membersSubtab === 'teams') renderTeamsManagement(); });
  const retry = app.querySelector('#teamRetry');
  if (retry) retry.onclick = reload;
  if (!teamUi.loaded && !teamUi.error) reload();
}
function teamSessionDrafts() {
  const session = state.activeSession;
  if (!session) return [];
  if (teamUi.sessionId !== session.id || (teamUi.source !== session && (!teamUi.dirty || session.closed))) {
    teamUi.sessionId = session.id; teamUi.source = session; teamUi.dirty = false;
    teamUi.drafts = session.teams?.length ? session.teams.map(teamDraft) : session.closed ? [] : [1, 2, 3].map(index => teamDraft({ name: `Team ${index}` }));
  }
  return teamUi.drafts;
}
function teamNameOptions(team, index) {
  const defaults = Array.from({ length: Math.max(3, teamUi.drafts.length, index + 1) }, (_, i) => `Team ${i + 1}`);
  const saved = teamUi.saved.find(item => Number(item.id) === Number(team.teamId) && item.name === team.name);
  const custom = !saved && !defaults.includes(team.name);
  return `${custom ? `<option value="snapshot" selected>${escapeHtml(team.name)}</option>` : ''}${defaults.map(name => `<option value="default:${name}" ${!saved && team.name === name ? 'selected' : ''}>${name}</option>`).join('')}${teamUi.saved.length ? `<optgroup label="Gespeicherte Teams">${teamUi.saved.map(item => `<option value="saved:${Number(item.id)}" ${saved?.id === item.id ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</optgroup>` : ''}`;
}
function renderSessionTeamsPanel() {
  const session = state.activeSession;
  if (!session) return '';
  const drafts = teamSessionDrafts(), closed = Boolean(session.closed);
  return `<section class="panel team-session-panel" id="sessionPlayersPanel" data-team-session="${Number(session.id)}"><div class="panel-heading"><div><h2>Teams des Abends</h2><p class="compact-meta">${drafts.length} Teams${closed ? ' · abgeschlossen 🔒' : ' · mindestens 2 Mitglieder pro Team'}</p></div>${closed ? '' : '<button type="button" class="button" id="teamSaveSession">Teams speichern</button>'}</div>${teamUi.error ? `<p role="alert">${escapeHtml(teamUi.error)}</p><button class="button secondary" type="button" id="teamSessionRetry">Erneut laden</button>` : ''}<div class="team-session-grid">${drafts.map((team, index) => `<article class="team-card"><div class="team-card-heading"><label for="team-name-${index}">Team ${index + 1}</label>${closed ? '' : `<button class="button secondary" type="button" data-team-remove="${index}" aria-label="${escapeHtml(team.name)} entfernen">Entfernen</button>`}</div><select id="team-name-${index}" data-team-name="${index}" ${closed ? 'disabled' : ''}>${teamNameOptions(team, index)}</select>${teamMemberFields(team, index, drafts, closed)}</article>`).join('') || '<p class="empty-state">Keine Teams gespeichert.</p>'}</div>${closed ? '' : '<div class="actions"><button class="button secondary" type="button" id="teamAddSession">+ Team hinzufügen</button></div>'}</section>`;
}
function teamRepaintSession() {
  const panel = app.querySelector('[data-team-session]');
  if (!panel || Number(panel.dataset.teamSession) !== Number(state.activeSession?.id)) return;
  panel.outerHTML = renderSessionTeamsPanel();
  attachSessionTeamsHandlers();
}
function attachSessionTeamsHandlers() {
  const root = app.querySelector('[data-team-session]');
  if (!root) return;
  const sessionId = state.activeSession.id;
  const editable = () => !teamUi.busy && state.activeSession?.id === sessionId && !state.activeSession.closed;
  const drafts = teamSessionDrafts();
  const repaint = () => { teamUi.dirty = true; teamRepaintSession(); };
  const reload = () => teamLoadData(true).catch(() => {}).then(() => { if (state.activeSession?.id === sessionId) teamRepaintSession(); });
  const retry = root.querySelector('#teamSessionRetry');
  if (retry) retry.onclick = reload;
  if (!teamUi.loaded && !teamUi.error) reload();
  if (state.activeSession.closed) return;
  teamBindRoster(root, drafts, repaint, editable);
  root.querySelectorAll('[data-team-name]').forEach(select => { select.onchange = () => {
    if (!editable()) return;
    const index = Number(select.dataset.teamName), old = drafts[index];
    if (select.value.startsWith('saved:')) {
      const saved = teamUi.saved.find(team => Number(team.id) === Number(select.value.slice(6)));
      if (!saved) return;
      const next = { ...teamDraft(saved), id: old.id, teamId: saved.id };
      if (!teamConfirmMembers(next, index, drafts)) { teamRepaintSession(); return; }
      drafts[index] = next;
    } else if (select.value.startsWith('default:')) { old.name = select.value.slice(8); delete old.teamId; }
    repaint();
  }; });
  root.querySelectorAll('[data-team-remove]').forEach(button => { button.onclick = () => {
    if (!editable()) return;
    const index = Number(button.dataset.teamRemove), team = drafts[index];
    if (team.memberIds.some(Boolean) && !window.confirm(`„${team.name}“ samt ausgewählten Mitgliedern aus diesem Abend entfernen?`)) return;
    drafts.splice(index, 1); repaint();
  }; });
  root.querySelector('#teamAddSession').onclick = () => {
    if (!editable()) return;
    let index = 1; while (drafts.some(team => team.name === `Team ${index}`)) index++;
    drafts.push(teamDraft({ name: `Team ${index}` })); repaint();
  };
  root.querySelector('#teamSaveSession').onclick = () => {
    if (!editable()) return;
    teamRun(async () => {
      const teams = teamValidate(drafts);
      const detail = await api(`/sessions/${sessionId}/teams`, { method: 'PUT', body: JSON.stringify({ teams }) });
      if (state.activeSession?.id === sessionId) {
        teamUi.dirty = false;
        setActiveSession(detail);
        render();
      }
      if (typeof loadSessions === 'function') await loadSessions();
      showToast('Teams gespeichert');
    });
  };
}
