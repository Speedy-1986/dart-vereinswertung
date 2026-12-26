const APP_VERSION = '20261226-04';
const DESIGN_COLORS = [["bg", "Seitenhintergrund", "#f7f4f8"], ["panel", "Kacheln", "#fffdfc"], ["ink", "Haupttext", "#211628"], ["muted", "Dezenter Text", "#706476"], ["line", "Rahmen", "#ded3e2"], ["field", "Eingabefelder", "#ffffff"], ["club", "Hauptfarbe", "#5b2866"], ["club-dark", "Dunkle Hauptfarbe", "#35113d"], ["club-soft", "Helle Hauptfarbe", "#f1e9f4"], ["gold", "Gold / Hervorhebung", "#c49a38"], ["red", "Rot / Fehler", "#a33a32"], ["blue", "Blau", "#315f87"], ["header-text", "Kopfbereich", "#fffdf7"]];
function designColor(key) {
  const fallback = DESIGN_COLORS.find(c => c[0] === key)[2];
  const value = state.settings.colors?.[key];
  return /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;
}
function applyDesignColors() {
  for (const [key] of DESIGN_COLORS) {
    const color = designColor(key);
    document.documentElement.style.setProperty('--' + key, color);
    document.documentElement.style.setProperty('--' + key + '-rgb', [1,3,5].map(i => parseInt(color.slice(i,i+2),16)).join(', '));
  }
}
let settingsAccessToken = null;
let settingsUnlockPending = false;
const SCORING_STORAGE_KEY = 'dartActiveScoring';
const SCORING_THEME_KEY = 'dartScoringTheme';
const BOARD_CLIENT_KEY = 'dartBoardClientId';
const GAME_TYPES = ['Training', 'Test', 'Team-Spiel', 'Turnier', 'Quartalsturnier', 'Teams-Turnier'];
function availableGameTypes() {
  return GAME_TYPES.filter(type => type !== 'Test' || state.settings.developmentMode);
}
const GAME_MODES = ['501', '301'];
const CHECKIN_MODES = ['Straight IN', 'Double IN', 'Master IN'];
const CHECKOUT_MODES = ['Double OUT', 'Straight OUT', 'Master OUT'];

const state = {
  tab: /^\/live\/?$/.test(window.location.pathname) ? 'live' : 'boards',
  members: [],
  sessions: [],
  showAllSessions: false,
  boardSessions: [],
  boardSessionsLoading: false,
  boardSessionsLoaded: false,
  activeSession: null,
  activeBoardId: null,
  boardLock: null,
  boardDrafts: {},
  savedBoardSignatures: {},
  scoring: null,
  focusRoundIndex: null,
  warnBeforeRoundIndex: null,
  dayRanking: null,
  ranking: null,
  rankingSort: {
    key: 'average',
    direction: 'desc'
  },
  includeInactiveMembers: true,
  settings: {
    developmentMode: true,
    maxBoards: 5
  }
};

const API_BASE = window.localStorage.getItem('dartApiBase')
  || '/api';

const app = document.querySelector('#app');
const toast = document.querySelector('#toast');
const connectionStatus = document.querySelector('#connectionStatus');
const versionBadge = document.querySelector('#versionBadge');

function boardClientId() {
  let id = window.localStorage.getItem(BOARD_CLIENT_KEY);
  if (!id) {
    id = globalThis.crypto?.randomUUID?.() || `client-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    window.localStorage.setItem(BOARD_CLIENT_KEY, id);
  }
  return id;
}

function boardClientLabel() {
  return navigator.userAgent.includes('iPad') ? 'iPad' : 'Tablet/Browser';
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function dateOnly(value) {
  if (!value) return '';
  const text = String(value);
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];

  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function deDate(value) {
  const normalized = dateOnly(value);
  if (!normalized) return '';
  const [year, month, day] = normalized.split('-').map(Number);
  return new Intl.DateTimeFormat('de-DE').format(new Date(year, month - 1, day));
}

function deNumber(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '-';
  return Number(value).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function parseDecimal(value) {
  const normalized = String(value ?? '').trim().replace(',', '.');
  if (!normalized) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

function roundLegAverage(value) {
  const number = parseDecimal(value);
  return number === null ? null : Math.round((number + Number.EPSILON) * 10) / 10;
}

function formatLegAverage(value) {
  const number = roundLegAverage(value);
  return number === null ? '' : number.toFixed(1).replace('.', ',');
}

function gameTarget() {
  const target = Number.parseInt(String(state.activeSession?.gameMode || ''), 10);
  return Number.isFinite(target) && target > 0 ? target : null;
}

function maxOneEightiesPerPlayerGame() {
  return gameTarget() === 301 ? 1 : 2;
}

function calculateAverage(darts) {
  const dartCount = Number(darts);
  const target = gameTarget();
  if (!target || !Number.isFinite(dartCount) || dartCount <= 0) return '';
  return formatLegAverage((target / dartCount) * 3);
}

function calculateAverageForPoints(points, darts) {
  const pointCount = Number(points);
  const dartCount = Number(darts);
  if (!Number.isFinite(pointCount) || !Number.isFinite(dartCount) || dartCount <= 0) return '';
  return formatLegAverage((Math.max(0, pointCount) / dartCount) * 3);
}

function averageFromLegParts(parts) {
  let legCount = 0;
  let total = 0;
  for (const part of parts || []) {
    const average = roundLegAverage(part.average);
    if (average === null) continue;
    legCount += 1;
    total += average;
  }
  if (legCount === 0) return '';
  return formatLegAverage(total / legCount);
}

function scoringTheme() {
  return window.localStorage.getItem(SCORING_THEME_KEY) || 'dark';
}

function toggleScoringTheme() {
  window.localStorage.setItem(SCORING_THEME_KEY, scoringTheme() === 'dark' ? 'light' : 'dark');
  render();
}

function abbreviateName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  const first = parts[0];
  const lastInitial = parts[parts.length - 1]?.[0] || '';
  return `${first} ${lastInitial}.`;
}

function showToast(message, options = {}) {
  toast.textContent = message;
  toast.classList.toggle('is-large-warning', options.variant === 'round-warning');
  toast.classList.add('is-visible');
  window.clearTimeout(showToast.timeout);
  showToast.timeout = window.setTimeout(() => {
    toast.classList.remove('is-visible');
    toast.classList.remove('is-large-warning');
  }, options.duration || 2800);
}

function showPreviousRoundWarning() {
  showToast('Achtung: Du bearbeitest eine vorherige Spielrunde.', {
    variant: 'round-warning',
    duration: 5200
  });
}

function scrollPanelIntoCenter(selector) {
  requestAnimationFrame(() => {
    const element = document.querySelector(selector);
    if (!element) return;
    element.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

function persistScoringState() {
  if (!state.scoring) {
    window.sessionStorage.removeItem(SCORING_STORAGE_KEY);
    return;
  }
  window.sessionStorage.setItem(SCORING_STORAGE_KEY, JSON.stringify({
    sessionId: state.activeSession?.id || null,
    activeBoardId: state.activeBoardId,
    scoring: state.scoring,
    boardDrafts: state.boardDrafts
  }));
}

function clearScoringState() {
  window.sessionStorage.removeItem(SCORING_STORAGE_KEY);
}

async function restoreScoringState() {
  const raw = window.sessionStorage.getItem(SCORING_STORAGE_KEY);
  if (!raw) return false;
  try {
    const saved = JSON.parse(raw);
    if (!saved?.scoring || !saved.sessionId) return false;
    if (!state.sessions.some((item) => item.id === saved.sessionId)) {
      clearScoringState();
      return false;
    }
    await loadSession(saved.sessionId);
    state.activeBoardId = saved.activeBoardId || saved.scoring.boardId || null;
    state.scoring = saved.scoring;
    state.boardDrafts = saved.boardDrafts || state.boardDrafts || {};
    return true;
  } catch {
    clearScoringState();
    return false;
  }
}

window.addEventListener('beforeunload', (event) => {
  releaseBoardLockOnUnload();
  if (!state.scoring) return;
  persistScoringState();
  event.preventDefault();
  event.returnValue = '';
});

window.addEventListener('pagehide', releaseBoardLockOnUnload);

async function api(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(payload.error || `API Fehler ${response.status}`), { status: response.status });
  }
  return payload;
}

async function loadMembers() {
  state.members = await api(`/members?includeInactive=${state.includeInactiveMembers}`);
}

async function loadSessions() {
  state.sessions = await api('/sessions');
}

async function loadSettings() {
  state.settings = await api('/settings');
}

function setActiveSession(session) {
  const boards = session.boards || [];
  const explicitPlayers = session.players || [];
  const fallbackPlayers = new Map();

  if (explicitPlayers.length === 0) {
    for (const board of boards) {
      for (const player of board.players || []) {
        fallbackPlayers.set(player.id, player);
      }
    }
  }

  state.activeSession = {
    ...session,
    gameType: session.gameType || 'Training',
    players: explicitPlayers.length ? explicitPlayers : [...fallbackPlayers.values()].sort((a, b) => a.name.localeCompare(b.name, 'de')),
    boards
  };

  for (const board of boards) {
    state.savedBoardSignatures[board.id] = boardStateSignature(getStoredRounds(board));
  }

  if (state.activeBoardId && !state.activeSession.boards.some((board) => board.id === state.activeBoardId)) {
    state.activeBoardId = null;
  }
}

async function loadSession(sessionId) {
  setActiveSession(await api(`/sessions/${sessionId}`));
}

async function loadBoardSessions() {
  const openSessions = state.sessions.filter((session) => !session.closed);
  state.boardSessions = await Promise.all(openSessions.map((session) => api(`/sessions/${session.id}`)));
  state.boardSessionsLoaded = true;
}

async function refreshBaseData() {
  await Promise.all([loadSettings(), loadMembers(), loadSessions()]);
}

async function checkConnection() {
  try {
    await api('/rankings?period=day&date=1900-01-01');
    updateStatusDisplay({ apiOnline: true });
  } catch {
    updateStatusDisplay({ apiOnline: false });
  }
}

function startBoardLockHeartbeat(boardId) {
  window.clearInterval(startBoardLockHeartbeat.timer);
  startBoardLockHeartbeat.timer = window.setInterval(() => {
    api(`/boards/${boardId}/lock`, {
      method: 'POST',
      body: JSON.stringify({
        clientId: boardClientId(),
        clientLabel: boardClientLabel()
      })
    }).catch(() => {});
  }, 5 * 60 * 1000);
}

function stopBoardLockHeartbeat() {
  window.clearInterval(startBoardLockHeartbeat.timer);
  startBoardLockHeartbeat.timer = null;
}

async function acquireBoardLock(board, force = false) {
  const result = await api(`/boards/${board.id}/lock`, {
    method: 'POST',
    body: JSON.stringify({
      clientId: boardClientId(),
      clientLabel: boardClientLabel(),
      force
    })
  });

  if (result.conflict) {
    const label = result.lock?.clientLabel || 'einem anderen Gerät';
    const confirmed = window.confirm(`Board ${board.boardNumber} ist bereits auf ${label} geöffnet.\n\nTrotzdem öffnen? Dabei können Daten überschrieben werden, wenn gleichzeitig gespeichert wird.`);
    if (!confirmed) return false;
    return acquireBoardLock(board, true);
  }

  state.boardLock = {
    boardId: board.id,
    clientId: boardClientId()
  };
  startBoardLockHeartbeat(board.id);
  return true;
}

async function releaseActiveBoardLock() {
  const boardId = state.boardLock?.boardId || state.activeBoardId;
  if (!boardId) return;
  stopBoardLockHeartbeat();
  try {
    await api(`/boards/${boardId}/lock`, {
      method: 'DELETE',
      body: JSON.stringify({ clientId: boardClientId() })
    });
  } catch {
    // Beim Verlassen der Seite soll eine fehlgeschlagene Freigabe die Bedienung nicht blockieren.
  }
  state.boardLock = null;
}

function releaseBoardLockOnUnload() {
  const boardId = state.boardLock?.boardId || state.activeBoardId;
  if (!boardId) return;
  try {
    fetch(`${API_BASE}/boards/${boardId}/lock`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: boardClientId() }),
      keepalive: true
    });
  } catch {
    // Browser dürfen keepalive beim Schließen abbrechen.
  }
}

async function openBoard(sessionId, boardId) {
  const session = state.activeSession?.id === Number(sessionId)
    ? state.activeSession
    : await api(`/sessions/${sessionId}`);
  setActiveSession(session);
  const board = state.activeSession.boards.find((item) => item.id === Number(boardId));
  if (!board) {
    showToast('Board nicht gefunden.');
    return;
  }

  let locked = false;
  let lockBypassed = false;
  try {
    locked = (session.closed && isTournament()) || await acquireBoardLock(board);
  } catch (error) {
    const routeMissing = /404|nicht gefunden|Route/i.test(error.message || '');
    if (routeMissing && window.confirm(`Die Board-Sperre konnte noch nicht geprüft werden.\n\nBoard ${board.boardNumber} trotzdem öffnen?`)) {
      lockBypassed = true;
    } else {
      showToast(`Board konnte nicht geöffnet werden: ${error.message}`);
      return;
    }
  }
  if (!locked && !lockBypassed) return;
  state.tab = 'boards';
  state.activeBoardId = board.id;
  if (state.tournamentBoardSelection) delete state.tournamentBoardSelection[`${state.activeSession.id}:${board.id}`];
  setActiveTabButton('boards');
  render();
}

function setActiveTabButton(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab-button').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.tab === tab);
  });
}

function requestSettingsPin() {
  return new Promise(resolve => {
    const previousFocus = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'saved-leg-dialog';
    dialog.setAttribute('aria-labelledby', 'settingsPinTitle');
    dialog.innerHTML = `<h2 id="settingsPinTitle">Einstellungen öffnen</h2>
      <form style="margin-top:16px">
        <div class="field"><label for="settingsPin">PIN</label>
          <input id="settingsPin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required autocomplete="off" autofocus>
        </div>
        <div class="actions"><button class="button secondary" type="button">Abbrechen</button><button class="button" type="submit">OK</button></div>
      </form>`;
    const done = pin => { dialog.close(); dialog.remove(); previousFocus?.focus(); resolve(pin); };
    dialog.addEventListener('cancel', event => { event.preventDefault(); done(null); });
    dialog.querySelector('button[type="button"]').onclick = () => done(null);
    dialog.querySelector('form').onsubmit = event => { event.preventDefault(); done(dialog.querySelector('input').value); };
    document.body.appendChild(dialog);
    dialog.showModal();
  });
}

async function setTab(tab) {
  if (settingsUnlockPending) return;
  if (tab === 'settings') {
    settingsUnlockPending = true;
    try {
      const pin = await requestSettingsPin();
      if (pin === null) return;
      const access = await api('/settings/unlock', { method: 'POST', body: JSON.stringify({ pin }) });
      settingsAccessToken = access.token;
      state.settingsSubtab = 'general';
    } catch (error) {
      showToast(error.message);
      return;
    } finally { settingsUnlockPending = false; }
  } else {
    settingsAccessToken = null;
  }
  if (tab === 'bar') {
    if (!state.settings.bar?.enabled) return;
    try { await loadSessions(); } catch (error) { showToast(error.message); return; }
    enterBar();
  }
  if (state.activeBoardId && tab !== 'boards') {
    await releaseActiveBoardLock();
  }
  if (tab !== 'boards') state.activeBoardId = null;
  setActiveTabButton(tab);
  render();
}

function sessionLabel(session) {
  const gameType = session.gameType || 'Training';
  const checkinMode = session.checkinMode || 'Straight IN';
  return `${deDate(session.playedOn)} · ${session.gameMode} · ${checkinMode} · ${session.finishMode} · ${gameType}`;
}

function memberName(memberId) {
  const participants = isTeamGame(state.activeSession?.gameType) ? selectedSessionMembers() : state.members;
  const member = participants.find((item) => item.id === Number(memberId));
  return member ? member.name : `Spieler #${memberId}`;
}

function participantLabel(session = state.activeSession, plural = true) {
  return isTeamGame(session?.gameType) ? (plural ? 'Teams' : 'Team') : 'Spieler';
}

function selectedSessionMembers() {
  return state.activeSession?.players || [];
}

function isActiveSessionClosed() {
  return Boolean(state.activeSession?.closed);
}

function availableBoardNumbers() {
  const maxBoards = Math.max(1, Number(state.settings.maxBoards) || 5);
  return Array.from({ length: maxBoards }, (_, index) => index + 1);
}

function clubLogoUrl() {
  return state.settings.clubLogoSvg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(state.settings.clubLogoSvg)}` : '/logo-dummy.svg';
}

function updateStatusDisplay({ apiOnline = null } = {}) {
  applyDesignColors();
  const barTab = document.querySelector('[data-tab="bar"]');
  if (barTab) barTab.hidden = !state.settings.bar?.enabled;
  const clubline = document.querySelector('.clubline');
  if (clubline) clubline.textContent = state.settings.clubName || 'Mein Verein';
  const departmentTitle = document.querySelector('#departmentTitle');
  if (departmentTitle) departmentTitle.textContent = state.settings.departmentName || 'Abteilung Darts';
  const clubLogo = document.querySelector('.club-logo');
  if (clubLogo) {
    clubLogo.src = clubLogoUrl();
    clubLogo.alt = state.settings.clubName || 'Vereinslogo';
  }

  if (versionBadge) {
    versionBadge.textContent = `Version ${APP_VERSION}`;
    versionBadge.hidden = !state.settings.developmentMode;
  }

  if (!connectionStatus) return;
  if (apiOnline === false) {
    connectionStatus.hidden = false;
    connectionStatus.textContent = 'API nicht erreichbar';
    connectionStatus.classList.add('is-offline');
    connectionStatus.classList.remove('is-online');
    return;
  }

  connectionStatus.hidden = true;
  connectionStatus.classList.remove('is-online', 'is-offline');
}

function syncLayoutMode() {
  document.body.classList.toggle('bar-active', state.tab === 'bar');
  document.body.classList.toggle('board-focus-mode', state.tab === 'boards' && Boolean(state.activeSession && state.activeBoardId));
  document.body.classList.toggle('scoring-active', Boolean(state.scoring));
  document.body.classList.toggle('scoring-dark-active', Boolean(state.scoring) && scoringTheme() === 'dark');
}

function render() {
  syncLayoutMode();
  updateStatusDisplay();
  if (state.tab === 'boards') renderBoards();
  if (state.tab === 'members') renderMembers();
  if (state.tab === 'rankings') renderRankings();
  if (state.tab === 'entry') renderEntry();
  if (state.tab === 'settings') renderSettings();
  if (state.tab === 'live') renderLive();
  if (state.tab === 'bar') renderBar();
}

function renderEntry() {
  syncLayoutMode();

  const gameType = state.activeSession?.gameType || 'Training';
  const isClosed = isActiveSessionClosed();

  app.innerHTML = `
    <section class="workspace-grid">
      <form class="panel" id="sessionForm">
        <div class="panel-heading">
          <div>
            <h2>Spielabend</h2>
            ${isClosed ? '<div class="compact-meta">🔒 Dieser Abend ist abgeschlossen.</div>' : ''}
          </div>
        </div>
        <div class="form-grid session-form-grid" style="margin-top: 16px;">
          <div class="field compact-field">
            <label for="playedOn">Datum</label>
            <input id="playedOn" type="date" value="${dateOnly(state.activeSession?.playedOn) || today()}" ${isClosed ? 'disabled' : ''} required>
          </div>
          <div class="field compact-field">
            <label for="gameMode">Spielmodus</label>
            <select id="gameMode" ${isClosed ? 'disabled' : ''}>
              ${GAME_MODES.map((mode) => `
                <option value="${mode}" ${mode === (state.activeSession?.gameMode || '501') ? 'selected' : ''}>${mode}</option>
              `).join('')}
            </select>
          </div>
          <div class="field">
            <label for="checkinMode">Check-in</label>
            <select id="checkinMode" ${isClosed ? 'disabled' : ''}>
              ${CHECKIN_MODES.map((mode) => `
                <option value="${mode}" ${mode === (state.activeSession?.checkinMode || 'Straight IN') ? 'selected' : ''}>${mode}</option>
              `).join('')}
            </select>
          </div>
          <div class="field">
            <label for="finishMode">Checkout</label>
            <select id="finishMode" ${isClosed ? 'disabled' : ''}>
              ${CHECKOUT_MODES.map((mode) => `
                <option value="${mode}" ${mode === (state.activeSession?.finishMode || 'Double OUT') ? 'selected' : ''}>${mode}</option>
              `).join('')}
            </select>
          </div>
          <div class="field">
            <label for="gameType">Spielart</label>
            <select id="gameType" ${isClosed ? 'disabled' : ''}>
              ${availableGameTypes().map((type) => `
                <option value="${type}" ${type === gameType ? 'selected' : ''}>${type}</option>
              `).join('')}
            </select>
          </div>
        </div>
        <div class="actions">
          <button class="button" type="submit" ${isClosed ? 'disabled' : ''}>${state.activeSession ? 'Abend speichern' : 'Abend anlegen'}</button>
          ${state.activeSession ? '<button class="button secondary" type="button" id="newSessionButton">Neuer Abend</button>' : ''}
          ${state.activeSession && !isClosed ? '<button class="button warning" type="button" id="deleteSessionButton">Abend löschen</button>' : ''}
          ${state.activeSession && !isClosed ? '<button class="button blue" type="button" id="closeSessionButton">Abend abschließen</button>' : ''}
          ${state.activeSession && isClosed && state.settings.developmentMode ? '<button class="button warning" type="button" id="reopenSessionButton">Abend aufschließen</button>' : ''}
        </div>
      </form>

      <aside class="panel">
        <h2>Letzte Abende</h2>
        <div class="list" id="recentSessionsList">
          ${state.sessions.length ? state.sessions.map((session, index) => `
            <button class="list-item session-list-item ${state.activeSession?.id === session.id ? 'is-active' : ''}" type="button" data-load-session="${session.id}" ${index >= 3 && !state.showAllSessions ? 'hidden' : ''}>
              <span>
                <strong>${escapeHtml(sessionLabel(session))}</strong><br>
                <span class="compact-meta">${session.boardCount} Boards · ${session.playerCount} ${participantLabel(session)}</span>
              </span>
              ${session.closed ? '<span class="session-lock" aria-label="Abgeschlossen">🔒</span>' : ''}
              ${state.settings.developmentMode ? `<span class="compact-meta">#${session.id}</span>` : ''}
            </button>
          `).join('') : '<div class="empty-state">Noch keine Spielabende gespeichert.</div>'}
        </div>
        ${state.sessions.length > 3 ? `<button class="session-list-toggle" id="toggleAllSessions" type="button" aria-controls="recentSessionsList" aria-expanded="${state.showAllSessions}">${state.showAllSessions ? 'Nur letzte drei Abende anzeigen' : 'Alle Abende anzeigen'}</button>` : ''}
      </aside>
    </section>

    ${state.activeSession ? renderActiveSession() : '<section class="empty-state">Lege einen Spielabend an. Danach wählst du die Spieler des Abends aus.</section>'}
  `;

  document.querySelector('#sessionForm').addEventListener('submit', saveSession);
  document.querySelector('#newSessionButton')?.addEventListener('click', () => {
    state.activeSession = null;
    state.activeBoardId = null;
    state.boardDrafts = {};
    state.savedBoardSignatures = {};
    render();
  });
  document.querySelector('#deleteSessionButton')?.addEventListener('click', deleteActiveSession);
  document.querySelector('#closeSessionButton')?.addEventListener('click', closeActiveSession);
  document.querySelector('#reopenSessionButton')?.addEventListener('click', reopenActiveSession);
  document.querySelector('#toggleAllSessions')?.addEventListener('click', (event) => {
    state.showAllSessions = !state.showAllSessions;
    document.querySelectorAll('#recentSessionsList [data-load-session]').forEach((button, index) => {
      button.hidden = index >= 3 && !state.showAllSessions;
    });
    event.currentTarget.setAttribute('aria-expanded', String(state.showAllSessions));
    event.currentTarget.textContent = state.showAllSessions ? 'Nur letzte drei Abende anzeigen' : 'Alle Abende anzeigen';
  });
  document.querySelectorAll('[data-load-session]').forEach((button) => {
    button.addEventListener('click', async () => {
      state.activeBoardId = null;
      await loadSession(button.dataset.loadSession);
      render();
      scrollPanelIntoCenter('#sessionPlayersPanel');
    });
  });

  attachSessionOverviewHandlers();
  if (state.activeSession?.closed) renderDayRanking(false);
}

function renderActiveSession() {
  const isClosed = isActiveSessionClosed();
  return `
    <section class="session-title">
      <div>
        <h2>${escapeHtml(sessionLabel(state.activeSession))}</h2>
        <p class="session-meta">${state.activeSession.players.length} ${participantLabel()} · ${state.activeSession.boards.length} Boards${isClosed ? ' · abgeschlossen 🔒' : ''}</p>
      </div>
      ${isClosed ? '' : '<button class="button blue" type="button" id="showDayRankingButton">Tagesranking aktualisieren</button>'}
    </section>
    <section id="dayRankingMount"></section>
    ${isTeamGame(state.activeSession?.gameType) ? renderSessionTeamsPanel() : renderSessionPlayersPanel()}
    ${tournamentPanel()}
    ${renderBoardOverview()}
  `;
}

function renderBoards() {
  syncLayoutMode();

  if (state.scoring) {
    renderScoringPage();
    return;
  }

  if (state.activeSession && state.activeBoardId) {
    const board = state.activeSession.boards.find((item) => item.id === state.activeBoardId);
    if (board) {
      renderBoardPage(board);
      return;
    }
    state.activeBoardId = null;
    syncLayoutMode();
  }

  app.innerHTML = `
    <section class="panel">
      <div class="panel-heading">
        <div>
          <h2>Boards</h2>
          <div class="compact-meta">Offene Spielabende nach Datum, Spielmodus, Check-in, Checkout und Spielart.</div>
        </div>
        <button class="button secondary" type="button" id="refreshBoardsButton">Aktualisieren</button>
      </div>
      <div id="boardsMount">
        ${state.boardSessionsLoading || !state.boardSessionsLoaded ? '<div class="empty-state">Boards werden geladen …</div>' : renderBoardsList()}
      </div>
    </section>
  `;

  document.querySelector('#refreshBoardsButton')?.addEventListener('click', async () => {
    await refreshBoardsView();
    showToast('Boards aktualisiert');
  });
  attachBoardsOverviewHandlers();

  if (!state.boardSessionsLoading && !state.boardSessionsLoaded) {
    state.boardSessionsLoading = true;
    loadBoardSessions()
      .catch((error) => showToast(error.message))
      .finally(() => {
        state.boardSessionsLoading = false;
        if (state.tab === 'boards' && !state.activeBoardId) {
          const mount = document.querySelector('#boardsMount');
          if (mount) {
            mount.innerHTML = renderBoardsList();
            attachBoardsOverviewHandlers();
          }
        }
      });
  }
}

function renderBoardsList() {
  const sessions = state.boardSessions.filter((session) => !session.closed);
  if (!sessions.length) {
    return '<div class="empty-state">Keine offenen Spielabende vorhanden. Lege unter „Spielabend“ einen Abend an und wähle Spieler aus.</div>';
  }

  return `
    <div class="boards-overview">
      ${sessions.map((session) => renderBoardsSessionRow(session)).join('')}
    </div>
  `;
}

function renderBoardsSessionRow(session) {
  const hasPlayers = (session.players || []).length > 0;

  return `
    <section class="board-session-row" data-board-session-row="${session.id}">
      <div class="board-session-heading">
        <div>
          <h3>${escapeHtml(sessionLabel(session))}</h3>
          <div class="compact-meta">${session.players.length} ${participantLabel(session)} · ${session.boards.length} Boards</div>
        </div>
        <span class="compact-meta">${hasPlayers ? 'Verwaltung unter „Spielabend“' : `Erst ${participantLabel(session)} des Abends auswählen`}</span>
      </div>
      ${hasPlayers ? renderBoardTilesForSession(session) : `<div class="empty-state">Für diesen Abend sind noch keine ${participantLabel(session)} ausgewählt.</div>`}
    </section>
  `;
}

function renderBoardTilesForSession(session) {
  if (!session.boards.length) {
    return '<div class="empty-state">Noch kein Board angelegt.</div>';
  }

  return `
    <div class="board-tiles">
      ${session.boards.map((board) => {
        const roundCount = getStoredRounds(board).length;
        const playerCount = usedBoardPlayerIds(board).size;
        const lockedByOther = board.lock?.clientId && board.lock.clientId !== boardClientId();
        return `
          <div class="board-tile ${lockedByOther ? 'is-locked-soft' : ''}" role="button" tabindex="0" data-session-id="${session.id}" data-open-board="${board.id}" aria-label="Board ${board.boardNumber} öffnen">
            <span class="board-tile-number">Board ${board.boardNumber}</span>
            <span class="compact-meta">${roundCount} Spielrunden · ${playerCount} ${participantLabel(session)}</span>
            ${lockedByOther ? `<span class="board-lock-hint">in Benutzung${board.lock.clientLabel ? ` · ${escapeHtml(board.lock.clientLabel)}` : ''}</span>` : ''}
            <span class="board-tile-action">Öffnen</span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

async function refreshBoardsView() {
  await loadSessions();
  await loadBoardSessions();
  state.boardSessionsLoaded = true;
  if (state.tab === 'boards' && !state.activeBoardId) {
    renderBoards();
  }
}

function attachBoardsOverviewHandlers() {
  document.querySelectorAll('[data-add-board-form]').forEach((form) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const sessionId = Number(form.dataset.addBoardForm);
      const boardNumber = Number(form.querySelector('[data-board-number-select]')?.value);

      try {
        const board = await api(`/sessions/${sessionId}/boards`, {
          method: 'POST',
          body: JSON.stringify({ boardNumber })
        });
        await refreshBoardsView();
        showToast(`Board ${board.boardNumber} angelegt`);
      } catch (error) {
        showToast(error.message);
      }
    });
  });

  document.querySelectorAll('[data-open-board]').forEach((button) => {
    button.addEventListener('click', async (event) => {
      if (event.target.closest('[data-delete-board]')) return;
      try {
        await openBoard(button.dataset.sessionId, button.dataset.openBoard);
      } catch (error) {
        showToast(`Board konnte nicht geöffnet werden: ${error.message}`);
      }
    });
    button.addEventListener('keydown', async (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      try {
        await openBoard(button.dataset.sessionId, button.dataset.openBoard);
      } catch (error) {
        showToast(`Board konnte nicht geöffnet werden: ${error.message}`);
      }
    });
  });

  document.querySelectorAll('[data-delete-board]').forEach((button) => {
    button.addEventListener('click', async (event) => {
      event.stopPropagation();
      const boardId = Number(button.dataset.deleteBoard);
      const sessionId = Number(button.dataset.sessionId);
      const session = state.boardSessions.find((item) => item.id === sessionId);
      const board = session?.boards?.find((item) => item.id === boardId);
      const confirmed = window.confirm(`Board ${board?.boardNumber || ''} wirklich löschen?`);
      if (!confirmed) return;

      await api(`/boards/${boardId}`, { method: 'DELETE' });
      delete state.boardDrafts[boardId];
      delete state.savedBoardSignatures[boardId];
      await refreshBoardsView();
      showToast('Board gelöscht');
    });
  });
}

function renderSessionPlayersPanel() {
  const selectedIds = new Set(selectedSessionMembers().map((player) => player.id));
  const visibleMembers = state.members.filter((member) => member.active || selectedIds.has(member.id));
  const isClosed = isActiveSessionClosed();

  return `
    <section class="panel" id="sessionPlayersPanel">
      <div class="panel-heading">
        <div>
          <h2>Spieler des Abends</h2>
          <div class="compact-meta">${selectedIds.size} ausgewählt</div>
        </div>
        ${isClosed ? '' : '<button class="button" type="button" id="saveSessionPlayersButton">Spieler speichern</button>'}
      </div>
      ${visibleMembers.length ? `
        <div class="member-picker evening-picker">
          ${visibleMembers.map((member) => `
            <label class="check-pill">
              <input type="checkbox" value="${member.id}" data-session-player ${selectedIds.has(member.id) ? 'checked' : ''} ${isClosed ? 'disabled' : ''}>
              <span>${escapeHtml(member.name)}${member.active ? '' : ' (inaktiv)'}</span>
            </label>
          `).join('')}
        </div>
      ` : '<div class="empty-state">Lege zuerst Mitglieder an, damit du Spieler für den Abend auswählen kannst.</div>'}
    </section>
  `;
}

function renderBoardOverview() {
  const hasPlayers = selectedSessionMembers().length > 0;
  const boardNumbers = availableBoardNumbers();
  const usedNumbers = new Set(state.activeSession.boards.map((board) => board.boardNumber));
  const availableNumbers = boardNumbers.filter((number) => !usedNumbers.has(number));
  const isClosed = isActiveSessionClosed();

  return `
    <section class="panel" id="boardOverviewPanel">
      <div class="panel-heading">
        <div>
          <h2>Boards</h2>
          <div class="compact-meta">Boards können jederzeit dazukommen, wenn am Abend mehr Bahnen genutzt werden.</div>
        </div>
        ${hasPlayers && !isClosed ? `
          <form class="board-create" id="addBoardForm">
            <label class="sr-only" for="boardNumber">Boardnummer</label>
            <select id="boardNumber" ${availableNumbers.length ? '' : 'disabled'}>
              ${boardNumbers.map((number) => `
                <option value="${number}" ${usedNumbers.has(number) ? 'disabled' : ''} ${number === availableNumbers[0] ? 'selected' : ''}>
                  Board ${number}${usedNumbers.has(number) ? ' · bereits angelegt' : ''}
                </option>
              `).join('')}
            </select>
            <button class="button" type="submit" ${availableNumbers.length ? '' : 'disabled'}>Board hinzufügen</button>
          </form>
        ` : isClosed ? '<span class="compact-meta">Abend abgeschlossen · Boards gesperrt</span>' : '<button class="button" type="button" disabled>Board hinzufügen</button>'}
      </div>
      ${hasPlayers ? renderBoardTiles() : `<div class="empty-state">Wähle zuerst die ${participantLabel()} des Abends aus. Danach kannst du Boards hinzufügen.</div>`}
    </section>
  `;
}

function renderBoardTiles() {
  if (!state.activeSession.boards.length) {
    return '<div class="empty-state">Noch kein Board angelegt.</div>';
  }

  return `
    <div class="board-tiles">
      ${state.activeSession.boards.map((board) => {
        const roundCount = getStoredRounds(board).length;
        const playerCount = usedBoardPlayerIds(board).size;
        const canDelete = !isActiveSessionClosed() && roundCount === 0;
        return `
          <div class="board-tile" role="button" tabindex="0" data-open-board="${board.id}" aria-label="Board ${board.boardNumber} öffnen">
            ${canDelete ? `<button class="board-delete-button" type="button" data-delete-board="${board.id}" aria-label="Board ${board.boardNumber} löschen">×</button>` : ''}
            <span class="board-tile-number">Board ${board.boardNumber}</span>
            <span class="compact-meta">${roundCount} Spielrunden · ${playerCount} ${participantLabel()}</span>
            <span class="board-tile-action">Öffnen</span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function usedBoardPlayerIds(board) {
  const ids = new Set((board.players || []).map((player) => player.id));
  for (const score of board.scores || []) {
    ids.add(score.memberId);
  }
  return ids;
}

function attachSessionOverviewHandlers() {
  attachTournamentHandlers();
  if (isTeamGame(state.activeSession?.gameType)) attachSessionTeamsHandlers();
  document.querySelector('#showDayRankingButton')?.addEventListener('click', renderDayRanking);

  document.querySelector('#saveSessionPlayersButton')?.addEventListener('click', async () => {
    const memberIds = [...document.querySelectorAll('[data-session-player]:checked')].map((input) => Number(input.value));
    setActiveSession(await api(`/sessions/${state.activeSession.id}/players`, {
      method: 'PUT',
      body: JSON.stringify({ memberIds })
    }));
    await loadSessions();
    state.boardSessionsLoaded = false;
    render();
    showToast('Spieler des Abends gespeichert');
    scrollPanelIntoCenter('#boardOverviewPanel');
  });

  document.querySelector('#addBoardForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const boardNumber = Number(document.querySelector('#boardNumber')?.value);

    try {
      const board = await api(`/sessions/${state.activeSession.id}/boards`, {
        method: 'POST',
        body: JSON.stringify({ boardNumber })
      });
      await loadSession(state.activeSession.id);
      state.boardSessionsLoaded = false;
      render();
      showToast(`Board ${board.boardNumber} angelegt`);
      scrollPanelIntoCenter('#boardOverviewPanel');
    } catch (error) {
      showToast(error.message);
    }
  });

  document.querySelectorAll('[data-open-board]').forEach((button) => {
    button.addEventListener('click', async (event) => {
      if (event.target.closest('[data-delete-board]')) return;
      try {
        await openBoard(state.activeSession.id, button.dataset.openBoard);
      } catch (error) {
        showToast(`Board konnte nicht geöffnet werden: ${error.message}`);
      }
    });
    button.addEventListener('keydown', async (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      try {
        await openBoard(state.activeSession.id, button.dataset.openBoard);
      } catch (error) {
        showToast(`Board konnte nicht geöffnet werden: ${error.message}`);
      }
    });
  });

  document.querySelectorAll('[data-delete-board]').forEach((button) => {
    button.addEventListener('click', async (event) => {
      event.stopPropagation();
      const boardId = Number(button.dataset.deleteBoard);
      const board = state.activeSession.boards.find((item) => item.id === boardId);
      const confirmed = window.confirm(`Board ${board?.boardNumber || ''} wirklich löschen?`);
      if (!confirmed) return;

      await api(`/boards/${boardId}`, { method: 'DELETE' });
      delete state.boardDrafts[boardId];
      delete state.savedBoardSignatures[boardId];
      await loadSession(state.activeSession.id);
      await loadSessions();
      state.boardSessionsLoaded = false;
      render();
      showToast('Board gelöscht');
    });
  });
}

function getStoredRounds(board, preserveRoundNumbers = false) {
  const hasPersistedRoundNumbers = (board.scores || []).some((score) => score.roundNumber !== undefined && score.roundNumber !== null);
  const roundGroups = new Map();
  const legToRoundGame = new Map();
  for (const score of board.scores || []) {
    const roundNumber = hasPersistedRoundNumbers
      ? (Number(score.roundNumber) || 1)
      : Math.max(1, Math.ceil((Number(score.legNumber) || 1) / 3));
    if (!roundGroups.has(roundNumber)) roundGroups.set(roundNumber, new Map());
    const games = roundGroups.get(roundNumber);
    if (!games.has(score.legNumber)) games.set(score.legNumber, []);
    games.get(score.legNumber).push({
      memberId: score.memberId,
      won: score.won,
      darts: score.darts || '',
      average: score.average ?? '',
      position: score.position || 0
    });
  }

  const indexedRounds = [...roundGroups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([roundNumber, games], index) => {
      const roundIndex=preserveRoundNumbers?roundNumber-1:index;
      const orderedGames = [...games.entries()]
        .sort(([a], [b]) => a - b)
        .map(([legNumber, players], gameIndex) => {
          legToRoundGame.set(Number(legNumber), { roundIndex, gameIndex, roundNumber });
          return players.sort((a, b) => (a.position || 0) - (b.position || 0));
        });
      return {roundIndex,round:createRoundGroupFromGames(orderedGames)};
    });
  const rounds=Array.from({length:indexedRounds.length?indexedRounds.at(-1).roundIndex+1:0},()=>({games:[1],players:[],specialEvents:[]}));
  indexedRounds.forEach(({roundIndex,round})=>{rounds[roundIndex]=round;});

  for (const event of board.specialEvents || []) {
    const eventType = event.eventType === 'HIGH_FINISH' ? 'HIGH_FINISH' : ['180', '171', 'CHIPS'].includes(event.eventType) ? event.eventType : null;
    const memberId = Number(event.memberId);
    if (!eventType || !Number.isInteger(memberId) || memberId <= 0) continue;

    const mapped = legToRoundGame.get(Number(event.legNumber));
    const roundIndex = mapped?.roundIndex ?? Math.max(0, (Number(event.roundNumber) || 1) - 1);
    const round = rounds[roundIndex];
    if (!round) continue;
    const gameIndex = Math.min(Math.max(0, mapped?.gameIndex ?? 0), Math.max(0, (round.games?.length || 1) - 1));
    round.specialEvents.push({
      memberId,
      gameIndex,
      eventType,
      value: eventType === 'HIGH_FINISH' ? (event.value || '') : ''
    });
  }

  return rounds;
}

function createRoundGroupFromGames(games) {
  const rowCount = Math.max(...games.map((game) => game.length), 1);
  return {
    games: Array.from({ length: games.length || 3 }, (_, gameIndex) => gameIndex + 1),
    specialEvents: [],
    players: Array.from({ length: rowCount }, (_, rowIndex) => {
      const sourcePlayer = games.find((game) => game[rowIndex]?.memberId)?.[rowIndex];
      return {
        memberId: sourcePlayer?.memberId || '',
        stats: Array.from({ length: games.length || 3 }, (_, gameIndex) => {
          const score = games[gameIndex]?.[rowIndex] || {};
          return {
            won: Boolean(score.won),
            darts: score.darts || '',
            average: score.average ?? ''
          };
        })
      };
    })
  };
}

function emptySlots(count = 2) {
  return Array.from({ length: count }, () => ({
    memberId: '',
    stats: emptyGameStats(3)
  }));
}

function emptyGameStats(count = 1) {
  return Array.from({ length: count }, () => ({
    won: false,
    darts: '',
    average: ''
  }));
}

function emptyRoundGroup(gameCount = 3) {
  return {
    games: Array.from({ length: gameCount }, (_, index) => index + 1),
    specialEvents: [],
    players: emptySlots(Math.min(2, Math.max(1, selectedSessionMembers().length)))
  };
}

function ensureBoardDraft(board) {
  if (!state.boardDrafts[board.id]) {
    const storedRounds = getStoredRounds(board);
    state.boardDrafts[board.id] = storedRounds.length ? storedRounds : [emptyRoundGroup(3)];
  }
  return state.boardDrafts[board.id];
}

function isSpecialEventValidForRound(event, players, gameCount) {
  const memberId = Number(event.memberId);
  const gameIndex = Number(event.gameIndex);
  const eventType = event.eventType === 'HIGH_FINISH' ? 'HIGH_FINISH' : ['180', '171', 'CHIPS'].includes(event.eventType) ? event.eventType : '';
  if (!eventType || !Number.isInteger(memberId) || memberId <= 0 || gameIndex < 0 || gameIndex >= gameCount) return false;

  const player = players.find((item) => Number(item.memberId) === memberId);
  if (!player) return false;
  if (eventType === 'HIGH_FINISH' && !player.stats?.[gameIndex]?.won) return false;
  return true;
}

function sanitizeSpecialEventsForRound(events, players, gameCount) {
  const sanitized = [];
  const highFinishGames = new Set();
  const oneEightyCounts = new Map();
  const maxOneEighties = maxOneEightiesPerPlayerGame();

  for (const event of events || []) {
    const normalized = {
      memberId: Number(event.memberId),
      gameIndex: Number(event.gameIndex) || 0,
      eventType: event.eventType === 'HIGH_FINISH' ? 'HIGH_FINISH' : ['180', '171', 'CHIPS'].includes(event.eventType) ? event.eventType : '',
      value: event.eventType === 'HIGH_FINISH' ? (event.value || '') : ''
    };
    if (!isSpecialEventValidForRound(normalized, players, gameCount)) continue;

    if (normalized.eventType === 'HIGH_FINISH') {
      if (highFinishGames.has(normalized.gameIndex)) continue;
      highFinishGames.add(normalized.gameIndex);
    }

    if (['180', '171'].includes(normalized.eventType)) {
      const key = `${normalized.memberId}:${normalized.gameIndex}`;
      const count = oneEightyCounts.get(key) || 0;
      if (count >= maxOneEighties) continue;
      oneEightyCounts.set(key, count + 1);
    }

    sanitized.push(normalized);
  }

  return sanitized;
}

function normalizeDraft(boardId) {
  state.boardDrafts[boardId] = (state.boardDrafts[boardId] || []).map((round) => {
    const gameCount = round.games?.length || 3;
    const players = (round.players || []).map((player) => ({
      memberId: player.memberId || '',
      stats: Array.from({ length: gameCount }, (_, index) => (
        player.stats?.[index] || emptyGameStats(1)[0]
      ))
    }));
    const memberIds = new Set(players.map((player) => Number(player.memberId)).filter(Boolean));
    return {
      games: round.games?.length ? round.games : [1, 2, 3],
      specialEvents: sanitizeSpecialEventsForRound(round.specialEvents, players, gameCount)
        .filter((event) => memberIds.has(event.memberId)),
      players
    };
  });
}

function availablePlayersForSelect(selectedMemberId) {
  const players = [...selectedSessionMembers()];
  const selectedId = Number(selectedMemberId);
  if (!isTeamGame(state.activeSession?.gameType) && selectedId && !players.some((player) => player.id === selectedId)) {
    const member = state.members.find((item) => item.id === selectedId);
    if (member) players.push(member);
  }
  return players;
}

function boardDraftOrStored(board) {
  return state.boardDrafts[board.id] || getStoredRounds(board);
}

function boardUseForMemberInRound(currentBoardId, roundIndex, memberId) {
  const selectedId = Number(memberId);
  if (!selectedId || !state.activeSession) return null;

  for (const board of state.activeSession.boards || []) {
    if (board.id === currentBoardId) continue;
    const round = boardDraftOrStored(board)[roundIndex];
    if (!round) continue;
    if ((round.players || []).some((player) => Number(player.memberId) === selectedId)) {
      return board;
    }
  }

  return null;
}

function memberAlreadyInSameBoardRound(boardId, roundIndex, memberId, currentSlotIndex) {
  const selectedId = Number(memberId);
  if (!selectedId) return false;

  const board = state.activeSession?.boards.find((item) => item.id === boardId);
  if (!board) return false;

  const round = boardDraftOrStored(board)[roundIndex];
  return (round?.players || []).some((player, index) => (
    index !== currentSlotIndex && Number(player.memberId) === selectedId
  ));
}

function renderBoardPage(board) {
  if (isTournament()) return renderTournamentBoard(board);
  syncLayoutMode();

  const roundGroups = ensureBoardDraft(board);
  const displayRounds = roundGroups
    .map((round, index) => ({ round, index }))
    .reverse();
  const activeRoundIndex = roundGroups.length ? roundGroups.length - 1 : null;
  const sessionPlayers = selectedSessionMembers();
  const isClosed = isActiveSessionClosed();

  app.innerHTML = `
    <section class="board-page" data-board-id="${board.id}">
      <div class="board-page-header">
        <button class="button secondary" type="button" id="backToSessionButton">Zurück zur Board Übersicht</button>
        <div>
          <div class="compact-meta">${escapeHtml(sessionLabel(state.activeSession))}</div>
          <h2>Board ${board.boardNumber}</h2>
        </div>
        <div class="board-page-actions">
          ${isClosed ? '<span class="compact-meta">Abgeschlossen 🔒</span>' : `
            <button class="button secondary" type="button" id="addRoundButton" ${sessionPlayers.length ? '' : 'disabled'}>Spielrunde hinzufügen</button>
            <button class="button" type="button" id="saveBoardButton" ${sessionPlayers.length ? '' : 'disabled'}>Board speichern</button>
          `}
        </div>
      </div>

      ${sessionPlayers.length ? `
        <div class="round-list">
          ${displayRounds.length ? displayRounds.map(({ round, index }) => renderRound(board.id, round, index, activeRoundIndex, isClosed)).join('') : '<div class="empty-state">Noch keine Spielrunde auf diesem Board.</div>'}
        </div>
      ` : `<div class="empty-state">Für dieses Board brauchst du zuerst ${participantLabel()} des Abends.</div>`}
    </section>
  `;

  attachBoardPageHandlers(board.id);
}

function renderRound(boardId, round, roundIndex, activeRoundIndex, isClosed = false) {
  const players = round.players?.length ? round.players : emptySlots(Math.min(2, Math.max(1, selectedSessionMembers().length)));
  const games = round.games?.length ? round.games : [1, 2, 3];
  const isActive = roundIndex === activeRoundIndex;

  return `
    <article class="round-card ${isActive ? 'is-active-round' : 'is-inactive-round'}" data-round-index="${roundIndex}" data-game-count="${games.length}" tabindex="-1">
      <div class="round-card-header">
        <div>
          <h3>Spielrunde ${roundIndex + 1}</h3>
          <div class="compact-meta">${games.length} Legs · ${participantLabel()} bleiben in dieser Runde gleich</div>
        </div>
        <div class="actions" style="margin-top: 0;">
          ${isClosed ? '' : `
            ${isActive ? `<button class="button blue" type="button" data-start-scoring="${roundIndex}">Scoring starten</button>` : ''}
            <button class="button secondary" type="button" data-add-game="${roundIndex}">Leg hinzufügen</button>
            <button class="button secondary" type="button" data-add-slot="${roundIndex}">${participantLabel(undefined, false)} hinzufügen</button>
            <button class="button warning" type="button" data-remove-round="${roundIndex}">Spielrunde entfernen</button>
          `}
        </div>
      </div>
      <div class="table-wrap scrollable-table" data-scrollable-table>
        <table class="round-table" style="min-width: ${Math.max(1220, 400 + games.length * 285)}px;">
          <thead>
            <tr>
              <th class="player-heading" rowspan="2">${participantLabel()}</th>
              <th class="score-group win-group" colspan="${games.length}">Gewonnen</th>
              <th class="score-group darts-group" colspan="${games.length}">Darts</th>
              <th class="score-group average-group" colspan="${games.length}">Average</th>
              <th class="remove-heading" rowspan="2">Entfernen</th>
            </tr>
            <tr>
              ${games.map((_, index) => `<th class="game-heading win-column">${index + 1}. Leg</th>`).join('')}
              ${games.map((_, index) => `<th class="game-heading darts-column">${index + 1}. Leg</th>`).join('')}
              ${games.map((_, index) => `<th class="game-heading average-column">${index + 1}. Leg</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${players.map((player, slotIndex) => renderRoundPlayerRow(boardId, roundIndex, slotIndex, player, games.length, isClosed)).join('')}
          </tbody>
        </table>
      </div>
    </article>
  `;
}

function renderRoundPlayerRow(boardId, roundIndex, slotIndex, player, gameCount, isClosed = false) {
  const selectedId = player.memberId ? Number(player.memberId) : '';
  const options = availablePlayersForSelect(selectedId);
  const stats = player.stats?.length ? player.stats : emptyGameStats(gameCount);
  const board = state.activeSession?.boards.find((item) => item.id === boardId);
  const round = board ? boardDraftOrStored(board)[roundIndex] : null;
  const eventCount = countSpecialEventsForPlayer(round, selectedId);

  return `
    <tr data-slot-index="${slotIndex}">
      <td>
        <select class="board-player-select" data-round-field="memberId" data-board-id="${boardId}" data-round-index="${roundIndex}" data-slot-index="${slotIndex}" ${isClosed ? 'disabled' : ''}>
          <option value="">${participantLabel(undefined, false)} wählen</option>
          ${options.map((member) => {
            const usedBoard = boardUseForMemberInRound(boardId, roundIndex, member.id);
            const usedOnSameBoard = memberAlreadyInSameBoardRound(boardId, roundIndex, member.id, slotIndex);
            const busyText = usedOnSameBoard
              ? ' (spielt schon auf diesem Board)'
              : usedBoard
                ? ` (spielt schon auf Board ${usedBoard.boardNumber})`
                : '';
            return `
              <option
                value="${member.id}"
                ${usedBoard || usedOnSameBoard ? `class="player-option-busy" ${usedBoard ? `data-busy-board="${usedBoard.boardNumber}"` : ''}` : ''}
                ${Number(member.id) === selectedId ? 'selected' : ''}
              >
                ${escapeHtml(member.name)}${escapeHtml(busyText)}
              </option>
            `;
          }).join('')}
        </select>
      </td>
      ${Array.from({ length: gameCount }, (_, gameIndex) => `
        <td class="win-column">
        <label class="win-cell" aria-label="${selectedId ? escapeHtml(memberName(selectedId)) : 'Spieler'} hat gewonnen">
          <input type="radio" name="winner-${boardId}-${roundIndex}-${gameIndex}" data-round-field="won" data-game-index="${gameIndex}" data-board-id="${boardId}" data-round-index="${roundIndex}" data-slot-index="${slotIndex}" data-had-checked="${stats[gameIndex]?.won ? 'true' : 'false'}" ${stats[gameIndex]?.won ? 'checked' : ''} ${isClosed || !selectedId ? 'disabled' : ''}>
        </label>
        </td>
      `).join('')}
      ${Array.from({ length: gameCount }, (_, gameIndex) => `
        <td class="darts-column">
          <input class="score-input" type="number" min="1" max="300" inputmode="numeric" data-round-field="darts" data-game-index="${gameIndex}" data-board-id="${boardId}" data-round-index="${roundIndex}" data-slot-index="${slotIndex}" value="${escapeHtml(stats[gameIndex]?.darts || '')}" ${isClosed ? 'disabled' : ''}>
        </td>
      `).join('')}
      ${Array.from({ length: gameCount }, (_, gameIndex) => `
        <td class="average-column">
          <input class="score-input" type="text" inputmode="decimal" data-round-field="average" data-game-index="${gameIndex}" data-board-id="${boardId}" data-round-index="${roundIndex}" data-slot-index="${slotIndex}" value="${escapeHtml(formatLegAverage(stats[gameIndex]?.average))}" ${isClosed ? 'disabled' : ''}>
        </td>
      `).join('')}
      <td class="remove-column">
        ${isClosed ? renderSpecialEventBadge(eventCount) : `
          <div class="row-actions">
            ${selectedId ? `
              <details class="special-menu">
                <summary aria-label="Sonderwertung erfassen">
                  <span aria-hidden="true">⋯</span>
                  ${renderSpecialEventBadge(eventCount)}
                </summary>
                <div class="special-menu-popover">
                  <div class="special-menu-title">${escapeHtml(memberName(selectedId))}</div>
                  ${renderSpecialEventButtons(boardId, roundIndex, slotIndex, stats, gameCount)}
                  ${renderPlayerSpecialEventList(round, roundIndex, selectedId)}
                </div>
              </details>
            ` : '<span class="event-placeholder" aria-hidden="true">⋯</span>'}
            <button class="icon-button warning" type="button" data-remove-slot="${roundIndex}:${slotIndex}" aria-label="${participantLabel(undefined, false)} entfernen">×</button>
          </div>
        `}
      </td>
    </tr>
  `;
}

async function startScoring(boardId, tournamentMatch = null) {
  const teamGame = isTeamGame(state.activeSession?.gameType);
  if (!teamGame && !(await checkLiveBeforeScoring(boardId))) return;
  syncBoardDraftFromDom(boardId);
  normalizeDraft(boardId);
  const board = state.activeSession?.boards.find((item) => item.id === boardId);
  const rounds = state.boardDrafts[boardId] || [];
  const roundIndex = tournamentMatch?.roundIndex ?? rounds.length - 1;
  const round = rounds[roundIndex];
  const players = (round?.players || [])
    .map((player, slotIndex) => ({
      memberId: Number(player.memberId),
      name: memberName(player.memberId),
      ...(isTeamGame(state.activeSession?.gameType) ? {
        roster: structuredClone(selectedSessionMembers().find((team) => Number(team.id) === Number(player.memberId))?.roster || [])
      } : {}),
      slotIndex
    }))
    .filter((player) => Number.isInteger(player.memberId) && player.memberId > 0);

  if (isTeamGame(state.activeSession?.gameType) && (players.length < 1 || players.length > 6
    || new Set(players.map((player) => player.memberId)).size !== players.length
    || players.some((player) => player.roster.length < 2))) {
    showToast('Bitte 1 bis 6 Teams mit jeweils mindestens 2 Mitgliedern auswählen.');
    return;
  }

  if (!teamGame) players.splice(6);

  if (!board || !round || players.length < 1) {
    showToast('Für das Scoring müssen in der aktuellen Spielrunde Spieler ausgewählt sein.');
    return;
  }

  if (teamGame && !(await checkLiveBeforeScoring(boardId))) return;

  let gameCount = round.games?.length || 3;
  let legIndex = Array.from({ length: gameCount }, (_, index) => index)
    .find((index) => !(round.players || []).some((player) => player.stats?.[index]?.won));
  if (legIndex === undefined) {
    legIndex = gameCount;
    round.games ||= [];
    round.games.push(gameCount + 1);
    gameCount = round.games.length;
    round.players.forEach((player) => {
      player.stats ||= [];
      player.stats[legIndex] ||= emptyGameStats(1)[0];
    });
  }
  const firstPlayerIndex = tournamentMatch ? Math.max(0, players.findIndex(p => p.memberId === tournamentMatch.bullWinner)) : 0;
  const startingPlayerIndex = (firstPlayerIndex + legIndex) % players.length;
  const target = gameTarget() || 501;

  state.scoring = {
    boardId,
    tournamentMatchId: tournamentMatch?.id || null,
    boardNumber: board.boardNumber,
    roundIndex,
    legIndex,
    target,
    view: 'chalkboard',
    currentPlayerIndex: startingPlayerIndex,
    selectedDartIndex: 0,
    modifier: 'SINGLE',
    visitStarted: false,
    darts: ['', '', ''],
    dartKinds: ['', '', ''],
    dartTouched: [false, false, false],
    players: players.map((player, index) => {
      const position = (index - firstPlayerIndex + players.length) % players.length;
      // Each new leg advances the first thrower of the team that started the previous leg.
      const starts = Math.floor((legIndex + players.length - 1 - position) / players.length);
      const startingThrowerIndex = player.roster ? starts % player.roster.length : 0;
      return {
        ...player,
        ...(player.roster ? { startingThrowerIndex, currentThrower: player.roster[startingThrowerIndex] } : {}),
        remaining: target,
        opened: (state.activeSession?.checkinMode || 'Straight IN') === 'Straight IN',
        thrownDarts: 0,
        visits: []
      };
    }),
    history: [],
    legComplete: false
  };
  enterScoringFullscreen();
  queueLiveScoring();
  render();
}

function renderScoringPage() {
  const scoring = state.scoring;
  if (!scoring) return;
  syncLayoutMode();
  persistScoringState();

  if(scoring.transferredToBoardId){
    app.innerHTML=`<section class="scoring-page is-chalk-view is-transferred scoring-theme-${scoringTheme()}"><div class="scoring-transfer-banner" role="alert">Dieses Spiel wurde auf ${escapeHtml(tournamentBoardName(scoring.transferredToBoardId))} übernommen. Die Eingabe auf diesem Board wurde beendet.</div><button id="returnTransferredBoard" class="button secondary">Zurück zur Board Übersicht</button><div class="scoring-transfer-frozen" inert>${renderChalkboard()}</div></section>`;
    document.querySelector('#returnTransferredBoard').onclick=async()=>{
      state.scoring=null;clearScoringState();delete state.boardDrafts[scoring.boardId];
      await exitScoringFullscreen();await releaseActiveBoardLock();state.activeBoardId=null;
      try{await loadSession(state.activeSession.id);await loadBoardSessions();}
      catch(error){showToast(error.message);}
      finally{render();}
    };
    return;
  }
  app.innerHTML = `
    <section class="scoring-page ${scoring.view === 'throw' ? '' : 'is-chalk-view'} scoring-theme-${scoringTheme()}">
      ${scoring.view === 'throw' ? '' : `
        <div class="scoring-header compact-scoring-header">
          <strong>Board ${scoring.boardNumber} · Spielrunde ${scoring.roundIndex + 1} · ${scoring.legIndex + 1}. Leg</strong>
          <span>${escapeHtml(state.activeSession?.gameMode || '')} · ${escapeHtml(state.activeSession?.checkinMode || '')} · ${escapeHtml(state.activeSession?.finishMode || '')} <small class="live-sync" data-live-sync>${escapeHtml(liveSyncLabel())}</small></span>
        </div>
      `}
      ${scoring.view === 'throw' ? renderThrowInput() : renderChalkboard()}
    </section>
  `;

  attachScoringHandlers();
  if (scoring.view === 'throw') focusCurrentDartInput();
}

function scoringThrower(player) {
  const roster = player?.roster;
  return roster?.length ? roster[((player.startingThrowerIndex || 0) + (player.visits?.length || 0)) % roster.length] : player;
}

function currentScoringPlayer() {
  return state.scoring?.players?.[state.scoring.currentPlayerIndex] || null;
}

function enterScoringFullscreen() {
  const target = document.documentElement;
  const request = target.requestFullscreen || target.webkitRequestFullscreen || target.msRequestFullscreen;
  if (!request || document.fullscreenElement || document.webkitFullscreenElement) return;
  try {
    const result = request.call(target);
    if (result?.catch) result.catch(() => {});
  } catch (error) {
    console.debug('Fullscreen nicht verfügbar', error);
  }
}

function exitScoringFullscreen() {
  const exit = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
  if (!exit || (!document.fullscreenElement && !document.webkitFullscreenElement)) return Promise.resolve();
  try {
    const result = exit.call(document);
    if (result?.catch) return result.catch(() => {});
    return Promise.resolve();
  } catch (error) {
    console.debug('Fullscreen konnte nicht beendet werden', error);
    return Promise.resolve();
  }
}

function scoringLegNumber(scoring) {
  const rounds = state.boardDrafts[scoring.boardId] || [];
  return rounds.slice(0, scoring.roundIndex).reduce((sum, round) => sum + (round.games?.length || 3), 0) + scoring.legIndex + 1;
}

function liveAveragePart(scoringPlayer) {
  const scoring = state.scoring;
  if (!scoring || !scoringPlayer || scoringPlayer.thrownDarts <= 0) return null;
  const points = Math.max(0, scoring.target - scoringPlayer.remaining);
  return {
    darts: scoringPlayer.thrownDarts,
    average: calculateAverageForPoints(points, scoringPlayer.thrownDarts)
  };
}

function scoringAverageSet(scoringPlayer) {
  const scoring = state.scoring;
  if (!scoring || !scoringPlayer) return { leg: '-', round: '-', evening: '-' };
  const memberId = Number(scoringPlayer.memberId);
  const livePart = liveAveragePart(scoringPlayer);
  const liveParts = livePart ? [livePart] : [];
  const currentLegNumber = scoringLegNumber(scoring);
  const round = state.boardDrafts[scoring.boardId]?.[scoring.roundIndex];
  const roundParts = [];

  (round?.players || []).forEach((player) => {
    if (Number(player.memberId) !== memberId) return;
    (player.stats || []).forEach((stats, gameIndex) => {
      if (gameIndex === scoring.legIndex) return;
      roundParts.push({ darts: stats.darts, average: stats.average });
    });
  });

  const eveningParts = [];
  (state.activeSession?.boards || []).forEach((board) => {
    (board.scores || []).forEach((score) => {
      if (Number(score.memberId) !== memberId) return;
      if (Number(board.id) === Number(scoring.boardId) && Number(score.legNumber) === currentLegNumber) return;
      eveningParts.push({ darts: score.darts, average: score.average });
    });
  });

  return {
    leg: livePart?.average || '-',
    round: averageFromLegParts([...roundParts, ...liveParts]) || '-',
    evening: averageFromLegParts([...eveningParts, ...liveParts]) || '-'
  };
}

function dartKindLabel(kind, score) {
  if (kind === 'MISS') return 'Miss(t)';
  if (kind === 'BULL') return 'Bull';
  if (kind === 'BULL_OUTER') return '1/2 Bull';
  return String(score);
}

function modifierButtonLabel(value, label) {
  if (value !== 'MISS') return escapeHtml(label);
  return 'Miss<span class="miss-suffix">(t)</span>';
}

function visitDartDetails(visit) {
  const usedDarts = Math.max(0, Math.min(3, Number(visit?.usedDarts) || 3));
  return Array.from({ length: usedDarts }, (_, index) => (
    dartKindLabel(visit.kinds?.[index], Number(visit.darts?.[index]) || 0)
  )).join(' / ');
}

function renderChalkboard() {
  const scoring = state.scoring;
  const playerCount = scoring.players.length;
  const visibleVisitCount = playerCount >= 4 ? 6 : 8;
  const winner = scoring.legComplete
    ? scoring.players.find((player) => player.memberId === scoring.winnerMemberId)
    : null;
  return `
    <div class="chalkboard ${scoring.legComplete ? 'is-complete' : ''}">
      ${winner ? `
        <div class="leg-winner-card">
          <div class="winner-medal" aria-hidden="true">🏅</div>
          <div>
            <span>${scoring.legIndex + 1}. Leg gewonnen</span>
            <strong>${escapeHtml(winner.name)}</strong>
          </div>
        </div>
      ` : ''}
      <div class="chalk-grid players-${playerCount}">
        ${scoring.players.map((player, index) => {
          const averages = scoringAverageSet(player);
          const visibleVisits = player.visits.slice(-visibleVisitCount).reverse();
          return `
          <article class="chalk-player ${player.roster?.length ? 'is-team' : ''} ${index === scoring.currentPlayerIndex && !scoring.legComplete ? 'is-current' : ''}">
            <h3 title="${escapeHtml(player.name)}">${escapeHtml(player.roster?.length ? player.name : abbreviateName(player.name))}</h3>
            ${player.roster?.length ? `<div class="chalk-thrower">${scoring.legComplete ? 'Letzter Wurf' : index === scoring.currentPlayerIndex ? 'Am Wurf' : 'Als Nächstes'}: <strong>${escapeHtml(scoring.legComplete ? player.visits.at(-1)?.throwerName || scoringThrower(player).name : scoringThrower(player).name)}</strong></div>` : ''}
            <div class="chalk-score">${player.remaining}</div>
            <div class="chalk-meta">
              <span>${player.thrownDarts} Darts${player.opened ? '' : ' · noch nicht drin'}</span>
              <span class="chalk-average-line" title="Leg: ${escapeHtml(averages.leg)} / Runde: ${escapeHtml(averages.round)} / Abend: ${escapeHtml(averages.evening)}">Ø ${escapeHtml(averages.leg)} / ${escapeHtml(averages.round)} / ${escapeHtml(averages.evening)}</span>
            </div>
            <div class="chalk-visits">
              ${visibleVisits.map((visit) => `
                <div title="${escapeHtml([visit.throwerName, visitDartDetails(visit)].filter(Boolean).join(' · '))}">
                  <span>${player.roster?.length && visit.throwerName ? `<small class="visit-thrower">${escapeHtml(visit.throwerName)} · </small>` : ''}<s>${visit.before}</s> | ${visit.total}${visit.bust ? ' BUST' : ''}</span>
                  <strong>${visit.remaining}</strong>
                </div>
              `).join('')}
            </div>
          </article>
        `; }).join('')}
      </div>
    </div>
    <div class="scoring-controls">
      <button class="icon-button scoring-icon scoring-theme-toggle" type="button" id="scoringThemeToggle" aria-label="Hell-/Dunkelmodus umschalten">${scoringTheme() === 'dark' ? '☀️' : '🌙'}</button>
      <button class="icon-button warning scoring-icon" type="button" id="cancelScoringButton" aria-label="Spiel abbrechen">🗑</button>
      ${scoring.history.length ? '<button class="icon-button scoring-icon" type="button" id="undoScoringButton" aria-label="Letzte Eingabe ansehen oder korrigieren">←</button>' : ''}
      ${scoring.legComplete
        ? '<button class="button" type="button" id="finishScoringButton">In Board übernehmen</button>'
        : `<button class="button scoring-main-button" type="button" id="openThrowButton">${scoring.history.length ? 'Weiter →' : 'Start'}</button>`}
    </div>
  `;
}

function renderThrowInput() {
  const scoring = state.scoring;
  const player = currentScoringPlayer();
  const preview = evaluateScoringVisit(scoring, player);
  const checkoutSuggestions = checkoutSuggestionsForCurrentVisit(scoring, player, preview);
  return `
    <div class="throw-card">
      <div class="throw-scoreline">
        <div class="throw-player-heading">
          <div class="throw-meta-line">Board ${scoring.boardNumber} · Spielrunde ${scoring.roundIndex + 1} · ${scoring.legIndex + 1}. Leg · ${escapeHtml(state.activeSession?.gameMode || '')} · ${escapeHtml(state.activeSession?.checkinMode || '')} · ${escapeHtml(state.activeSession?.finishMode || '')} <small class="live-sync" data-live-sync>${escapeHtml(liveSyncLabel())}</small></div>
          <h2>${escapeHtml(player.roster?.length ? scoringThrower(player).name : player.name)}</h2>
          ${player.roster?.length ? `<div class="compact-meta throw-team-name">${escapeHtml(player.name)}</div>` : ''}
        </div>
        <div class="checkout-suggestions" data-checkout-suggestions ${checkoutSuggestions.length ? '' : 'hidden'}>
          <span>Finish möglich:</span>
          <div>${renderCheckoutSuggestions(checkoutSuggestions)}</div>
        </div>
        <div class="throw-top-actions">
          <button class="icon-button scoring-icon" type="button" id="backToChalkboardButton" aria-label="Zurück zum Chalkboard">←</button>
          <div class="remaining-box ${preview.bust ? 'is-bust' : ''}">
            <span data-remaining-label>${preview.bust ? 'BUST' : 'Rest'}</span>
            <strong data-remaining-value>${preview.remaining}</strong>
          </div>
        </div>
      </div>

      <div class="dart-fields">
        ${[0, 1, 2].map((index) => `
          <input class="dart-input ${index === scoring.selectedDartIndex ? 'is-active' : ''}" type="text" inputmode="none" readonly data-dart-input="${index}" value="${escapeHtml(scoring.darts[index])}" aria-label="Dart ${index + 1}">
        `).join('')}
        <button class="throw-sum" type="button" id="confirmThrowButton"><span>Summe</span><strong data-throw-sum-value>${preview.total}</strong><em>OK</em></button>
      </div>

      <div class="dart-pad">
        <div class="modifier-row">
          ${[
            ['DOUBLE', 'DOUBLE'],
            ['TRIPLE', 'TRIPLE'],
            ['OUTER_BULL', '1/2 Bull'],
            ['BULL', 'Bull'],
            ['MISS', 'Miss']
          ].map(([value, label]) => `
            <button class="pad-button modifier ${scoring.modifier === value ? 'is-active' : ''}" type="button" data-modifier="${value}">${modifierButtonLabel(value, label)}</button>
          `).join('')}
        </div>
        <div class="number-row">
          ${Array.from({ length: 10 }, (_, index) => `<button class="pad-button" type="button" data-segment="${index + 1}">${index + 1}</button>`).join('')}
        </div>
        <div class="number-row">
          ${Array.from({ length: 10 }, (_, index) => `<button class="pad-button" type="button" data-segment="${index + 11}">${index + 11}</button>`).join('')}
        </div>
      </div>
    </div>
  `;
}

function focusCurrentDartInput() {
  document.querySelector(`[data-dart-input="${state.scoring?.selectedDartIndex || 0}"]`)
    ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

function scoreForSegment(segment, modifier) {
  const number = Number(segment);
  if (modifier === 'MISS') return { score: 0, finishKind: 'MISS' };
  if (modifier === 'OUTER_BULL') return { score: 25, finishKind: 'BULL_OUTER' };
  if (modifier === 'BULL') return { score: 50, finishKind: 'BULL' };
  if (!Number.isInteger(number) || number < 1 || number > 20) return { score: 0, finishKind: 'MISS' };
  if (modifier === 'DOUBLE') return { score: number * 2, finishKind: 'DOUBLE' };
  if (modifier === 'TRIPLE') return { score: number * 3, finishKind: 'TRIPLE' };
  return { score: number, finishKind: 'SINGLE' };
}

function canOpenWith(kind) {
  const checkin = state.activeSession?.checkinMode || 'Straight IN';
  if (checkin === 'Straight IN') return true;
  if (checkin === 'Double IN') return kind === 'DOUBLE' || kind === 'BULL';
  if (checkin === 'Master IN') return kind === 'DOUBLE' || kind === 'TRIPLE' || kind === 'BULL';
  return true;
}

function canFinishWith(kind) {
  const checkout = state.activeSession?.finishMode || 'Double OUT';
  if (checkout === 'Straight OUT') return true;
  if (checkout === 'Double OUT') return kind === 'DOUBLE' || kind === 'BULL';
  if (checkout === 'Master OUT') return kind === 'DOUBLE' || kind === 'TRIPLE' || kind === 'BULL';
  return false;
}

function checkoutSegmentList() {
  const triples = Array.from({ length: 20 }, (_, index) => 20 - index).map((value) => ({
    label: `T${value}`,
    score: value * 3,
    kind: 'TRIPLE'
  }));
  const singles = Array.from({ length: 20 }, (_, index) => 20 - index).map((value) => ({
    label: String(value),
    score: value,
    kind: 'SINGLE'
  }));
  const doubles = Array.from({ length: 20 }, (_, index) => 20 - index).map((value) => ({
    label: `D${value}`,
    score: value * 2,
    kind: 'DOUBLE'
  }));
  return [
    ...triples,
    { label: '25', score: 25, kind: 'BULL_OUTER' },
    { label: 'Bull', score: 50, kind: 'BULL' },
    ...doubles,
    ...singles
  ];
}

function checkoutRoutes(target, dartsLeft) {
  const remaining = Number(target);
  const maxDarts = Number(dartsLeft);
  if (!Number.isInteger(remaining) || remaining <= 0 || remaining > 180 || maxDarts <= 0) return [];

  const segments = checkoutSegmentList();
  const routes = [];
  const seen = new Set();

  function addRoutes(rest, dartsAvailable, route) {
    if (routes.length >= 8 || dartsAvailable <= 0) return;
    for (const segment of segments) {
      if (segment.score > rest) continue;
      const nextRoute = [...route, segment];
      const nextRest = rest - segment.score;
      if (nextRest === 0) {
        if (!canFinishWith(segment.kind)) continue;
        const key = nextRoute.map((item) => item.label).join('|');
        if (!seen.has(key)) {
          seen.add(key);
          routes.push(nextRoute);
        }
        continue;
      }
      if (dartsAvailable > 1) addRoutes(nextRest, dartsAvailable - 1, nextRoute);
      if (routes.length >= 8) return;
    }
  }

  for (let dartCount = 1; dartCount <= Math.min(3, maxDarts); dartCount += 1) {
    addRoutes(remaining, dartCount, []);
    if (routes.length >= 5) break;
  }

  return routes.slice(0, 5);
}

function dartsLeftForCheckout(scoring) {
  const touched = scoring?.dartTouched || [false, false, false];
  const lastTouchedIndex = touched.reduce((last, value, index) => (value ? index : last), -1);
  return Math.max(0, 3 - (lastTouchedIndex + 1));
}

function checkoutSuggestionsForCurrentVisit(scoring, player, preview = null) {
  if (!scoring || !player) return [];
  const evaluation = preview || evaluateScoringVisit(scoring, player);
  if (evaluation.bust || evaluation.remaining <= 0 || !evaluation.openedNow) return [];
  return checkoutRoutes(evaluation.remaining, dartsLeftForCheckout(scoring));
}

function renderCheckoutSuggestions(routes) {
  return routes.map((route) => `
    <span class="checkout-route">${route.map((segment) => escapeHtml(segment.label)).join(' · ')}</span>
  `).join('');
}

function evaluateScoringVisit(scoring, player) {
  const visitLength = 3;
  const darts = Array.from({ length: visitLength }, (_, index) => Number(scoring?.darts?.[index]) || 0);
  const touched = Array.from({ length: visitLength }, (_, index) => Boolean(scoring?.dartTouched?.[index]));
  const kinds = Array.from({ length: visitLength }, (_, index) => (
    touched[index] ? (scoring?.dartKinds?.[index] || 'SINGLE') : 'MISS'
  ));
  const beforeRemaining = Number(player?.remaining) || 0;
  let remaining = beforeRemaining;
  let scoredTotal = 0;
  let bust = false;
  let openedNow = Boolean(player?.opened);
  let startDartIndex = 0;
  let actualUsedDarts = visitLength;

  if (!openedNow) {
    startDartIndex = darts.findIndex((score, index) => score > 0 && canOpenWith(kinds[index]));
    if (startDartIndex >= 0) {
      openedNow = true;
    } else {
      startDartIndex = visitLength;
    }
  }

  for (let index = startDartIndex; index < visitLength; index += 1) {
    const nextRemaining = remaining - darts[index];
    if (nextRemaining < 0 || ((state.activeSession?.finishMode || 'Double OUT') !== 'Straight OUT' && nextRemaining === 1)) {
      bust = true;
      remaining = beforeRemaining;
      scoredTotal = 0;
      actualUsedDarts = visitLength;
      break;
    }
    if (nextRemaining === 0 && !canFinishWith(kinds[index])) {
      bust = true;
      remaining = beforeRemaining;
      scoredTotal = 0;
      actualUsedDarts = visitLength;
      break;
    }
    remaining = nextRemaining;
    scoredTotal += darts[index];
    if (remaining === 0) {
      actualUsedDarts = index + 1;
      break;
    }
  }

  return {
    darts,
    kinds,
    touched,
    total: darts.slice(0, actualUsedDarts).reduce((sum, value) => sum + value, 0),
    scoredTotal,
    remaining,
    bust,
    openedNow,
    actualUsedDarts
  };
}

function updateThrowPreview() {
  const scoring = state.scoring;
  const player = currentScoringPlayer();
  if (!scoring || !player || scoring.transferredToBoardId) return;
  const preview = evaluateScoringVisit(scoring, player);
  const remainingBox = document.querySelector('.remaining-box');
  const remainingLabel = document.querySelector('[data-remaining-label]');
  const remainingValue = document.querySelector('[data-remaining-value]');
  const sumValue = document.querySelector('[data-throw-sum-value]');
  remainingBox?.classList.toggle('is-bust', preview.bust);
  if (remainingLabel) remainingLabel.textContent = preview.bust ? 'BUST' : 'Rest';
  if (remainingValue) remainingValue.textContent = preview.remaining;
  if (sumValue) sumValue.textContent = preview.total;
  const suggestionsElement = document.querySelector('[data-checkout-suggestions]');
  if (suggestionsElement) {
    const suggestions = checkoutSuggestionsForCurrentVisit(scoring, player, preview);
    suggestionsElement.hidden = suggestions.length === 0;
    const listElement = suggestionsElement.querySelector('div');
    if (listElement) listElement.innerHTML = renderCheckoutSuggestions(suggestions);
  }
}

function launchOneEightyConfetti(playerName, score = 180) {
  const existing = document.querySelector('.confetti-burst');
  existing?.remove();
  const burst = document.createElement('div');
  burst.className = 'confetti-burst';
  burst.setAttribute('aria-hidden', 'true');
  const colors = ['#5b2866', '#c49a38', '#fffdf7', '#a33a32', '#1d6f5f'];
  burst.innerHTML = `
    <div class="confetti-message">
      <span>🎯</span>
      <strong>${score === 171 ? '171' : '180'}!</strong>
      <em>${escapeHtml(playerName || 'Spieler')}</em>
    </div>
    ${Array.from({ length: 78 }, (_, index) => {
      const left = Math.random() * 100;
      const delay = Math.random() * 1.1;
      const duration = 4.2 + Math.random() * 2.2;
      const size = 7 + Math.random() * 9;
      const rotation = Math.random() * 360;
      const color = colors[index % colors.length];
      return `<i style="left:${left}%; width:${size}px; height:${Math.max(5, size * 0.58)}px; background:${color}; animation-delay:${delay}s; animation-duration:${duration}s; transform:rotate(${rotation}deg);"></i>`;
    }).join('')}
  `;
  document.body.appendChild(burst);
  window.setTimeout(() => burst.remove(), 7600);
}

function isOneSeventyOneVisit(visit) {
  return Boolean(visit && !visit.bust && visit.total === 171
    && visit.darts?.length === 3 && visit.kinds?.length === 3
    && visit.darts.every((score) => Number(score) === 57)
    && visit.kinds.every((kind) => kind === 'TRIPLE'));
}

function isChipsVisit(evaluation) {
  if (!evaluation || evaluation.bust || Number(evaluation.actualUsedDarts ?? evaluation.usedDarts) !== 3) return false;
  const sortedScores = [...(evaluation.darts || [])].slice(0, 3).sort((a, b) => a - b);
  const allSingle = (evaluation.kinds || []).slice(0, 3).every((kind) => kind === 'SINGLE');
  return allSingle && sortedScores.join(',') === '1,5,20';
}

function launchChipsRain(playerName) {
  const existing = document.querySelector('.confetti-burst');
  existing?.remove();
  const burst = document.createElement('div');
  burst.className = 'confetti-burst chips-burst';
  burst.setAttribute('aria-hidden', 'true');
  burst.innerHTML = `
    <div class="confetti-message chips-message">
      <span class="chips-bag" aria-hidden="true"><b>Chips</b></span>
      <strong>26!</strong>
      <em>${escapeHtml(playerName || 'Spieler')}</em>
    </div>
    ${Array.from({ length: 78 }, (_, index) => {
      const left = Math.random() * 100;
      const delay = Math.random() * 1.0;
      const duration = 4.4 + Math.random() * 2.0;
      const size = 10 + Math.random() * 12;
      const rotation = Math.random() * 360;
      const type = index % 9 === 0 ? 'chip-warning' : index % 7 === 0 ? 'chip-pack' : 'chip-piece';
      return `<i class="${type}" style="left:${left}%; width:${size}px; height:${Math.max(6, size * 0.7)}px; animation-delay:${delay}s; animation-duration:${duration}s; transform:rotate(${rotation}deg);"></i>`;
    }).join('')}
  `;
  document.body.appendChild(burst);
  window.setTimeout(() => burst.remove(), 7600);
}

function selectNextDart() {
  const scoring = state.scoring;
  scoring.selectedDartIndex = Math.min(2, scoring.selectedDartIndex + 1);
  scoring.modifier = 'SINGLE';
}

function applyDartScore(score, finishKind) {
  const scoring = state.scoring;
  if (!scoring) return;
  scoring.darts[scoring.selectedDartIndex] = score;
  scoring.dartKinds[scoring.selectedDartIndex] = finishKind;
  scoring.dartTouched[scoring.selectedDartIndex] = true;
  scoring.visitStarted = true;
  selectNextDart();
  render();
}

function applyVisit() {
  const scoring = state.scoring;
  const player = currentScoringPlayer();
  if (!scoring || !player || scoring.transferredToBoardId) return;

  const evaluation = evaluateScoringVisit(scoring, player);
  const { darts, kinds, total, scoredTotal, remaining, bust, openedNow, actualUsedDarts } = evaluation;
  const beforePlayers = structuredClone(scoring.players);
  const beforeIndex = scoring.currentPlayerIndex;
  const beforeRemaining = player.remaining;
  const thrower = player.roster?.length ? scoringThrower(player) : player;

  player.opened = openedNow;
  player.remaining = remaining;
  player.thrownDarts += actualUsedDarts;
  const visit = {
    throwerId: thrower.id ?? thrower.memberId,
    throwerName: thrower.name,
    before: beforeRemaining,
    total,
    scored: bust ? 0 : scoredTotal,
    remaining,
    bust,
    darts,
    kinds,
    usedDarts: actualUsedDarts,
    chips: isChipsVisit(evaluation)
  };
  player.visits.push(visit);
  if (player.roster?.length) player.currentThrower = scoringThrower(player);
  const oneEightyThrown = total === 180 && !bust;
  const oneSeventyOneThrown = isOneSeventyOneVisit(visit);
  const chipsThrown = visit.chips;
  scoring.history.push({
    players: beforePlayers,
    throwerId: visit.throwerId,
    throwerName: visit.throwerName,
    currentPlayerIndex: beforeIndex,
    darts,
    kinds,
    touched: Array.from({ length: 3 }, (_, index) => index < actualUsedDarts),
    selectedDartIndex: Math.min(2, Math.max(0, actualUsedDarts - 1))
  });

  if (remaining === 0 && !bust) {
    scoring.legComplete = true;
    scoring.winnerMemberId = player.memberId;
    scoring.checkoutValue = beforeRemaining;
    scoring.view = 'chalkboard';
    return { oneEightyThrown, oneSeventyOneThrown, chipsThrown, playerName: thrower.name };
  }

  scoring.currentPlayerIndex = (scoring.currentPlayerIndex + 1) % scoring.players.length;
  scoring.selectedDartIndex = 0;
  scoring.modifier = 'SINGLE';
  scoring.darts = ['', '', ''];
  scoring.dartKinds = ['', '', ''];
  scoring.dartTouched = [false, false, false];
  scoring.visitStarted = false;
  scoring.view = 'chalkboard';
  return { oneEightyThrown, oneSeventyOneThrown, chipsThrown, playerName: thrower.name };
}

function applyScoringToBoardDraft() {
  const scoring = state.scoring;
  if (!scoring) return;
  const round = state.boardDrafts[scoring.boardId]?.[scoring.roundIndex];
  if (!round) return;
  const winner = scoring.players.find((player) => player.memberId === scoring.winnerMemberId);
  if (!winner) return;

  round.players.forEach((roundPlayer) => {
    const memberId = Number(roundPlayer.memberId);
    const scoringPlayer = scoring.players.find((player) => player.memberId === memberId);
    roundPlayer.stats ||= emptyGameStats(round.games.length);
    roundPlayer.stats[scoring.legIndex] ||= emptyGameStats(1)[0];
    roundPlayer.stats[scoring.legIndex].won = memberId === winner.memberId;
    if (scoringPlayer) {
      const darts = scoringPlayer.thrownDarts;
      const points = memberId === winner.memberId
        ? scoring.target
        : Math.max(0, scoring.target - scoringPlayer.remaining);
      roundPlayer.stats[scoring.legIndex].darts = darts || '';
      roundPlayer.stats[scoring.legIndex].average = calculateAverageForPoints(points, darts);
    }
  });

  round.specialEvents ||= [];
  // Rebuild the scored leg's events so a failed save can be retried safely.
  const scoringMemberIds = new Set(scoring.players.map((player) => Number(player.memberId)));
  round.specialEvents = round.specialEvents.filter((event) => !(Number(event.gameIndex) === scoring.legIndex
    && scoringMemberIds.has(Number(event.memberId))));
  scoring.players.forEach((player) => {
    player.visits.filter((visit) => visit.chips ?? isChipsVisit(visit)).forEach(() => {
      round.specialEvents.push({ memberId: player.memberId, gameIndex: scoring.legIndex, eventType: 'CHIPS', value: '' });
    });
    player.visits.filter(isOneSeventyOneVisit).forEach(() => {
      round.specialEvents.push({
        memberId: player.memberId,
        gameIndex: scoring.legIndex,
        eventType: '171',
        value: ''
      });
    });
    const oneEighties = player.visits.filter((visit) => visit.total === 180 && !visit.bust).length;
    for (let count = 0; count < oneEighties; count += 1) {
      round.specialEvents.push({
        memberId: player.memberId,
        gameIndex: scoring.legIndex,
        eventType: '180',
        value: ''
      });
    }
  });

  if (scoring.checkoutValue > 100) {
    round.specialEvents.push({
      memberId: winner.memberId,
      gameIndex: scoring.legIndex,
      eventType: 'HIGH_FINISH',
      value: scoring.checkoutValue
    });
  }

  normalizeDraft(scoring.boardId);
}

function undoScoringVisit() {
  const scoring = state.scoring;
  const previous = scoring?.history.pop();
  if (!previous) return;
  scoring.players = previous.players;
  scoring.players.forEach((player) => {
    if (player.roster?.length) player.currentThrower = scoringThrower(player);
  });
  scoring.currentPlayerIndex = previous.currentPlayerIndex;
  scoring.legComplete = false;
  scoring.winnerMemberId = null;
  scoring.checkoutValue = null;
  scoring.selectedDartIndex = previous.selectedDartIndex || 0;
  scoring.modifier = 'SINGLE';
  scoring.darts = [0, 1, 2].map((index) => previous.darts?.[index] ?? '');
  scoring.dartKinds = [0, 1, 2].map((index) => previous.kinds?.[index] ?? '');
  scoring.dartTouched = [0, 1, 2].map((index) => Boolean(previous.touched?.[index]));
  scoring.visitStarted = true;
  scoring.view = 'throw';
}

async function finishScoring() {
  const scoring = state.scoring;
  if (!scoring || scoring.transferredToBoardId) return;
  applyScoringToBoardDraft();
  persistScoringState();
  const boardId = scoring.boardId;
  state.focusRoundIndex = scoring.roundIndex;
  state.scoring = null;
  state.activeBoardId = boardId;
  if(scoring.tournamentMatchId)tournamentBoardActionBusy=true;
  render();
  showToast('Leg übernommen. Board wird gespeichert ...');
  try {
    await saveBoardScores(boardId, { showMessage: false, scoring });
    if (scoring.tournamentMatchId) {
      await tournamentChange({ action: 'sync', matchId: scoring.tournamentMatchId, boardId }, true);
      await loadSession(state.activeSession.id);
      render();
    }
    queueLiveScoring('finished', scoring);
    clearScoringState();
    showToast('Leg übernommen und Board gespeichert');
    exitScoringFullscreen();
  } catch (error) {
    console.error(error);
    state.scoring = scoring;
    persistScoringState();
    render();
    showToast(`Leg nicht vollständig gespeichert: ${error.message}. Das Scoring bleibt zum erneuten Übernehmen erhalten.`, { duration: 10000 });
  } finally {
    if(scoring.tournamentMatchId)tournamentBoardActionBusy=false;
  }
}

async function cancelScoring() {
  if (!window.confirm('Scoring wirklich abbrechen?\n\nDie Eingaben dieses Scorings werden verworfen.')) return;
  const boardId = state.scoring?.boardId;
  queueLiveScoring('cancelled');
  state.scoring = null;
  clearScoringState();
  state.activeBoardId = boardId;
  document.body.classList.remove('scoring-active', 'scoring-dark-active');
  syncLayoutMode();
  render();
  window.requestAnimationFrame(() => {
    exitScoringFullscreen();
    window.setTimeout(() => {
      syncLayoutMode();
      if (state.tab === 'boards' && state.activeBoardId && !state.scoring) render();
    }, 250);
  });
}

function attachScoringHandlers() {
  document.querySelector('#scoringThemeToggle')?.addEventListener('click', toggleScoringTheme);
  document.querySelector('#cancelScoringButton')?.addEventListener('click', cancelScoring);
  document.querySelector('#undoScoringButton')?.addEventListener('click', () => {
    undoScoringVisit();
    render();
  });
  document.querySelector('#openThrowButton')?.addEventListener('click', () => {
    state.scoring.view = 'throw';
    state.scoring.selectedDartIndex = 0;
    state.scoring.darts = ['', '', ''];
    state.scoring.dartKinds = ['', '', ''];
    state.scoring.dartTouched = [false, false, false];
    state.scoring.visitStarted = false;
    render();
  });
  document.querySelector('#finishScoringButton')?.addEventListener('click', finishScoring);
  document.querySelector('#backToChalkboardButton')?.addEventListener('click', () => {
    state.scoring.view = 'chalkboard';
    render();
  });
  document.querySelector('#confirmThrowButton')?.addEventListener('click', () => {
    const result = applyVisit();
    queueLiveScoring();
    render();
    if (result?.oneEightyThrown) launchOneEightyConfetti(result.playerName);
    if (result?.oneSeventyOneThrown) launchOneEightyConfetti(result.playerName, 171);
    if (result?.chipsThrown) launchChipsRain(result.playerName);
  });

  document.querySelectorAll('[data-dart-input]').forEach((input) => {
    input.addEventListener('focus', () => {
      state.scoring.selectedDartIndex = Number(input.dataset.dartInput);
      input.blur();
      render();
    });
    input.addEventListener('input', () => {
      const value = Math.max(0, Math.min(60, Number(input.value) || 0));
      input.value = value || '';
      const index = Number(input.dataset.dartInput);
      state.scoring.darts[index] = input.value;
      state.scoring.dartKinds[index] = 'SINGLE';
      state.scoring.dartTouched[index] = true;
      state.scoring.visitStarted = true;
      updateThrowPreview();
      persistScoringState();
    });
  });

  document.querySelectorAll('[data-modifier]').forEach((button) => {
    button.addEventListener('click', () => {
      const modifier = button.dataset.modifier;
      if (modifier === 'MISS') {
        applyDartScore(0, 'MISS');
        return;
      }
      if (modifier === 'OUTER_BULL' || modifier === 'BULL') {
        const dart = scoreForSegment(null, modifier);
        applyDartScore(dart.score, dart.finishKind);
        return;
      }
      state.scoring.modifier = modifier;
      render();
    });
  });

  document.querySelectorAll('[data-segment]').forEach((button) => {
    button.addEventListener('click', () => {
      const dart = scoreForSegment(button.dataset.segment, state.scoring.modifier);
      applyDartScore(dart.score, dart.finishKind);
    });
  });
}

function countSpecialEventsForPlayer(round, memberId) {
  const selectedId = Number(memberId);
  if (!selectedId) return 0;
  return (round?.specialEvents || []).filter((event) => Number(event.memberId) === selectedId).length;
}

function renderSpecialEventBadge(count) {
  return count ? `<span class="event-badge">${count}</span>` : '';
}

function renderSpecialEventButtons(boardId, roundIndex, slotIndex, stats, gameCount) {
  return Array.from({ length: gameCount }, (_, gameIndex) => `
    <div class="special-menu-row ${stats[gameIndex]?.won ? 'has-winner' : ''}">
      <span>${gameIndex + 1}. Leg</span>
      <button class="mini-action" type="button" data-special-event="180" data-board-id="${boardId}" data-round-index="${roundIndex}" data-slot-index="${slotIndex}" data-game-index="${gameIndex}">180</button>
      <button class="mini-action" type="button" data-special-event="171" data-board-id="${boardId}" data-round-index="${roundIndex}" data-slot-index="${slotIndex}" data-game-index="${gameIndex}">171</button>
      ${stats[gameIndex]?.won
        ? `<button class="mini-action" type="button" data-special-event="HIGH_FINISH" data-board-id="${boardId}" data-round-index="${roundIndex}" data-slot-index="${slotIndex}" data-game-index="${gameIndex}">High Finish</button>`
        : '<span class="mini-action-placeholder">High Finish</span>'}
    </div>
  `).join('');
}

function renderPlayerSpecialEventList(round, roundIndex, memberId) {
  const selectedId = Number(memberId);
  const events = (round?.specialEvents || [])
    .map((event, eventIndex) => ({ ...event, eventIndex }))
    .filter((event) => Number(event.memberId) === selectedId);

  if (!events.length) return '';

  return `
    <div class="special-menu-existing">
      ${events.map((event) => event.eventType === 'CHIPS' ? `
        <span class="special-event-chip" title="Automatisch im Scoring erfasst">Chips · ${Number(event.gameIndex) + 1}. Leg</span>
      ` : `
        <button class="special-event-chip" type="button" data-remove-special-event="${event.eventIndex}" data-round-index="${roundIndex}">
          ${['180', '171', 'CHIPS'].includes(event.eventType) ? event.eventType : `HF ${event.value}`} · ${Number(event.gameIndex) + 1}. Leg ×
        </button>
      `).join('')}
    </div>
  `;
}

function syncBoardDraftFromDom(boardId) {
  const page = document.querySelector(`.board-page[data-board-id="${boardId}"]`);
  if (!page) return;

  const previousRounds = state.boardDrafts[boardId] || [];
  const rounds = [];
  page.querySelectorAll('.round-card[data-round-index]').forEach((roundElement) => {
    const roundIndex = Number(roundElement.dataset.roundIndex);
    const players = [];
    const gameCount = Number(roundElement.dataset.gameCount) || 3;
    roundElement.querySelectorAll('tr[data-slot-index]').forEach((slotElement) => {
      const slotIndex = Number(slotElement.dataset.slotIndex);
      const memberInput = slotElement.querySelector('[data-round-field="memberId"]');

      players.push({
        memberId: memberInput?.value ? Number(memberInput.value) : '',
        stats: Array.from({ length: gameCount }, (_, gameIndex) => ({
          won: Boolean(slotElement.querySelector(`[data-round-field="won"][data-game-index="${gameIndex}"]`)?.checked),
          darts: slotElement.querySelector(`[data-round-field="darts"][data-game-index="${gameIndex}"]`)?.value || '',
          average: slotElement.querySelector(`[data-round-field="average"][data-game-index="${gameIndex}"]`)?.value || ''
        }))
      });
    });

    const memberIds = new Set(players.map((player) => Number(player.memberId)).filter(Boolean));
    rounds[roundIndex] = {
      games: Array.from({ length: gameCount }, (_, index) => index + 1),
      specialEvents: sanitizeSpecialEventsForRound(previousRounds[roundIndex]?.specialEvents, players, gameCount)
        .filter((event) => memberIds.has(event.memberId)),
      players
    };
  });

  state.boardDrafts[boardId] = rounds.filter(Boolean);
}

function mutateBoardDraft(boardId, mutate) {
  syncBoardDraftFromDom(boardId);
  if (!state.boardDrafts[boardId]) state.boardDrafts[boardId] = [];
  mutate(state.boardDrafts[boardId]);
  normalizeDraft(boardId);
  render();
}

function hasScoreData(stats) {
  return (stats || []).some((score) => score.won || score.darts || score.average);
}

function hasPlayerData(player) {
  return Boolean(player?.memberId) || hasScoreData(player?.stats);
}

function hasRoundData(round) {
  return (round?.players || []).some(hasPlayerData) || Boolean(round?.specialEvents?.length);
}

function normalizeAverageForCompare(value) {
  const number = parseDecimal(value);
  return number === null ? null : Number(number.toFixed(2));
}

function boardScoreSignature(scores) {
  return JSON.stringify(
    [...scores]
      .map((score) => ({
        memberId: Number(score.memberId),
        legNumber: Number(score.legNumber),
        roundNumber: Number(score.roundNumber) || 1,
        position: Number(score.position) || 0,
        won: Boolean(score.won),
        darts: score.darts === null || score.darts === '' || score.darts === undefined ? null : Number(score.darts),
        average: normalizeAverageForCompare(score.average)
      }))
      .sort((a, b) => (
        a.roundNumber - b.roundNumber
        || a.legNumber - b.legNumber
        || a.position - b.position
        || a.memberId - b.memberId
      ))
  );
}

function specialEventSignature(events) {
  return JSON.stringify(
    [...events]
      .map((event) => ({
        memberId: Number(event.memberId),
        legNumber: Number(event.legNumber),
        roundNumber: Number(event.roundNumber) || 1,
        eventType: event.eventType,
        value: event.eventType === 'HIGH_FINISH' ? Number(event.value) : null
      }))
      .sort((a, b) => (
        a.roundNumber - b.roundNumber
        || a.legNumber - b.legNumber
        || a.eventType.localeCompare(b.eventType)
        || a.memberId - b.memberId
        || (b.value || 0) - (a.value || 0)
      ))
  );
}

function boardStateSignature(rounds) {
  return JSON.stringify({
    scores: boardScoreSignature(flattenRoundScores(rounds)),
    specialEvents: specialEventSignature(flattenSpecialEvents(rounds))
  });
}

function flattenRoundScores(rounds) {
  const scores = [];
  let legNumber = 1;

  rounds.forEach((round, roundIndex) => {
    const gameCount = round.games?.length || 3;
    for (let gameIndex = 0; gameIndex < gameCount; gameIndex += 1) {
      const seenMembers = new Set();
      for (const [slotIndex, player] of (round.players || []).entries()) {
        const memberId = Number(player.memberId);
        if (!Number.isInteger(memberId) || memberId <= 0 || seenMembers.has(memberId)) continue;
        seenMembers.add(memberId);

        const stats = player.stats?.[gameIndex] || {};
        scores.push({
          memberId,
          legNumber,
          roundNumber: roundIndex + 1,
          position: slotIndex + 1,
          won: Boolean(stats.won),
          darts: stats.darts ? Number(stats.darts) : null,
          average: roundLegAverage(stats.average)
        });
      }
      legNumber += 1;
    }
  });

  return scores;
}

function flattenSpecialEvents(rounds) {
  const events = [];
  let legNumber = 1;

  rounds.forEach((round, roundIndex) => {
    const gameCount = round.games?.length || 3;
    for (let gameIndex = 0; gameIndex < gameCount; gameIndex += 1) {
      (round.specialEvents || [])
        .filter((event) => Number(event.gameIndex) === gameIndex)
        .forEach((event) => {
          const memberId = Number(event.memberId);
          const eventType = event.eventType === 'HIGH_FINISH' ? 'HIGH_FINISH' : ['180', '171', 'CHIPS'].includes(event.eventType) ? event.eventType : null;
          if (!Number.isInteger(memberId) || memberId <= 0 || !eventType) return;
          if (eventType === 'HIGH_FINISH' && !isSpecialEventValidForRound(event, round.players || [], gameCount)) return;

          const value = eventType === 'HIGH_FINISH' ? Number(event.value) : null;
          if (eventType === 'HIGH_FINISH' && (!Number.isFinite(value) || value < 101 || value > 170)) return;

          events.push({
            memberId,
            legNumber,
            roundNumber: roundIndex + 1,
            eventType,
            value
          });
        });
      legNumber += 1;
    }
  });

  return events;
}

function hasUnsavedBoardChanges(boardId) {
  syncBoardDraftFromDom(boardId);
  const currentSignature = boardStateSignature(state.boardDrafts[boardId] || []);
  const board = state.activeSession?.boards.find((item) => item.id === boardId);
  const savedSignature = state.savedBoardSignatures[boardId]
    ?? boardStateSignature(getStoredRounds(board || { scores: [], specialEvents: [] }));

  return currentSignature !== savedSignature;
}

function attachScrollableTables() {
  document.querySelectorAll('[data-scrollable-table]').forEach((wrap) => {
    let isDragging = false;
    let startX = 0;
    let startScrollLeft = 0;

    wrap.addEventListener('pointerdown', (event) => {
      if (event.target.closest('input, select, button, label, summary, details')) return;
      isDragging = true;
      startX = event.clientX;
      startScrollLeft = wrap.scrollLeft;
      wrap.classList.add('is-dragging');
      wrap.setPointerCapture?.(event.pointerId);
    });

    wrap.addEventListener('pointermove', (event) => {
      if (!isDragging) return;
      wrap.scrollLeft = startScrollLeft - (event.clientX - startX);
    });

    const stopDragging = () => {
      isDragging = false;
      wrap.classList.remove('is-dragging');
    };

    wrap.addEventListener('pointerup', stopDragging);
    wrap.addEventListener('pointercancel', stopDragging);
    wrap.addEventListener('mouseleave', stopDragging);
  });
}

function positionSpecialMenu(menu) {
  if (!menu?.open) return;
  const summary = menu.querySelector('summary');
  const popover = menu.querySelector('.special-menu-popover');
  if (!summary || !popover) return;

  const summaryRect = summary.getBoundingClientRect();
  const popoverRect = popover.getBoundingClientRect();
  const margin = 8;
  let left = summaryRect.left - popoverRect.width - 10;
  if (left < margin) {
    left = Math.min(window.innerWidth - popoverRect.width - margin, summaryRect.right + 10);
  }

  let top = summaryRect.top + (summaryRect.height / 2) - (popoverRect.height / 2);
  top = Math.max(margin, Math.min(top, window.innerHeight - popoverRect.height - margin));

  popover.style.left = `${Math.max(margin, left)}px`;
  popover.style.top = `${top}px`;
}

function attachSpecialMenus(page) {
  if (!page) return;

  const closeOtherMenus = (activeMenu) => {
    page.querySelectorAll('.special-menu[open]').forEach((menu) => {
      if (menu !== activeMenu) menu.removeAttribute('open');
    });
  };

  page.querySelectorAll('.special-menu').forEach((menu) => {
    menu.addEventListener('toggle', () => {
      if (!menu.open) return;
      closeOtherMenus(menu);
      requestAnimationFrame(() => positionSpecialMenu(menu));
    });
  });

  page.addEventListener('click', (event) => {
    if (event.target.closest('.special-menu')) return;
    closeOtherMenus(null);
  });

  page.querySelectorAll('[data-scrollable-table]').forEach((wrap) => {
    wrap.addEventListener('scroll', () => {
      page.querySelectorAll('.special-menu[open]').forEach(positionSpecialMenu);
    });
  });
}

function attachBoardPageHandlers(boardId) {
  document.querySelector('#backToSessionButton')?.addEventListener('click', async () => {
    if (isTournament() && state.activeSession.closed) {
      state.activeBoardId = null;
      state.tab = 'entry';
      setActiveTabButton('entry');
      render();
      document.querySelector('[data-open-board="' + boardId + '"]')?.focus();
      return;
    }
    if (hasUnsavedBoardChanges(boardId)) {
      const confirmed = window.confirm('Es gibt ungespeicherte Änderungen auf diesem Board.\n\nOK = Daten gehen verloren\nAbbrechen = auf der Boardseite bleiben.');
      if (!confirmed) return;
      delete state.boardDrafts[boardId];
      delete state.savedBoardSignatures[boardId];
    }

    await releaseActiveBoardLock();
    state.activeBoardId = null;
    await loadSession(state.activeSession.id);
    await loadSessions();
    await loadBoardSessions();
    renderBoards();
  });

  document.querySelector('#addRoundButton')?.addEventListener('click', () => {
    mutateBoardDraft(boardId, (rounds) => {
      const firstNewRoundIndex = rounds.length;
      rounds.push(emptyRoundGroup(3));
      state.focusRoundIndex = firstNewRoundIndex;
      state.warnBeforeRoundIndex = firstNewRoundIndex;
    });
  });

  document.querySelector('#saveBoardButton')?.addEventListener('click', async () => {
    await saveBoardScores(boardId);
  });

  document.querySelector('[data-start-scoring]')?.addEventListener('click', () => {
    startScoring(boardId);
  });

  document.querySelectorAll('[data-add-game]').forEach((button) => {
    button.addEventListener('click', () => {
      mutateBoardDraft(boardId, (rounds) => {
        const round = rounds[Number(button.dataset.addGame)];
        round.games.push(round.games.length + 1);
        round.players.forEach((player) => player.stats.push(emptyGameStats(1)[0]));
        state.focusRoundIndex = Number(button.dataset.addGame);
      });
    });
  });

  document.querySelectorAll('[data-add-slot]').forEach((button) => {
    button.addEventListener('click', () => {
      mutateBoardDraft(boardId, (rounds) => {
        const round = rounds[Number(button.dataset.addSlot)];
        round.players.push({
          memberId: '',
          stats: emptyGameStats(round.games.length)
        });
      });
    });
  });

  document.querySelectorAll('[data-remove-round]').forEach((button) => {
    button.addEventListener('click', () => {
      syncBoardDraftFromDom(boardId);
      const roundIndex = Number(button.dataset.removeRound);
      const round = state.boardDrafts[boardId]?.[roundIndex];
      if (hasRoundData(round) && !window.confirm('In dieser Spielrunde sind bereits Daten eingetragen. Spielrunde wirklich entfernen?')) return;

      mutateBoardDraft(boardId, (rounds) => {
        rounds.splice(roundIndex, 1);
      });
    });
  });

  document.querySelectorAll('[data-remove-slot]').forEach((button) => {
    button.addEventListener('click', () => {
      const [roundIndex, slotIndex] = button.dataset.removeSlot.split(':').map(Number);
      syncBoardDraftFromDom(boardId);
      const player = state.boardDrafts[boardId]?.[roundIndex]?.players?.[slotIndex];
      if (hasPlayerData(player) && !window.confirm('Bei diesem Spieler sind bereits Daten eingetragen. Spieler wirklich entfernen?')) return;

      mutateBoardDraft(boardId, (rounds) => {
        rounds[roundIndex].players.splice(slotIndex, 1);
        if (rounds[roundIndex].players.length === 0) {
          rounds[roundIndex].players.push({
            memberId: '',
            stats: emptyGameStats(rounds[roundIndex].games.length)
          });
        }
      });
    });
  });

  document.querySelectorAll('[data-special-event]').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      const roundIndex = Number(button.dataset.roundIndex);
      const slotIndex = Number(button.dataset.slotIndex);
      const gameIndex = Number(button.dataset.gameIndex);
      const eventType = button.dataset.specialEvent;

      syncBoardDraftFromDom(boardId);
      const round = state.boardDrafts[boardId]?.[roundIndex];
      const player = round?.players?.[slotIndex];
      const memberId = Number(player?.memberId);
      if (!Number.isInteger(memberId) || memberId <= 0) {
        showToast('Bitte zuerst einen Spieler auswählen.');
        return;
      }

      let value = '';
      if (eventType === 'HIGH_FINISH') {
        if (!player?.stats?.[gameIndex]?.won) {
          showToast('High Finish kann nur beim Gewinner eingetragen werden.');
          return;
        }
        const hasHighFinishForGame = (round.specialEvents || []).some((item) => (
          item.eventType === 'HIGH_FINISH' && Number(item.gameIndex) === gameIndex
        ));
        if (hasHighFinishForGame) {
          showToast(`Für das ${gameIndex + 1}. Leg ist bereits ein High Finish eingetragen.`);
          return;
        }
        const input = window.prompt('High Finish Punkte eingeben (101 bis 170):');
        if (input === null) return;
        value = Number(String(input).replace(',', '.'));
        if (!Number.isFinite(value) || value < 101 || value > 170) {
          showToast('High Finish muss zwischen 101 und 170 Punkten liegen.');
          return;
        }
      }

      if (['180', '171'].includes(eventType)) {
        const existingCount = (round.specialEvents || []).filter((item) => (
          ['180', '171'].includes(item.eventType)
          && Number(item.memberId) === memberId
          && Number(item.gameIndex) === gameIndex
        )).length;
        const maxCount = maxOneEightiesPerPlayerGame();
        if (existingCount >= maxCount) {
          showToast(`${memberName(memberId)} kann im ${gameIndex + 1}. Leg maximal ${maxCount} Sonderwürfe (180/171) haben.`);
          return;
        }
      }

      round.specialEvents ||= [];
      round.specialEvents.push({
        memberId,
        gameIndex,
        eventType,
        value
      });
      state.focusRoundIndex = roundIndex;
      render();
      showToast(['180', '171'].includes(eventType)
        ? `${memberName(memberId)}: ${eventType} im ${gameIndex + 1}. Leg eingetragen`
        : `${memberName(memberId)}: High Finish ${value} im ${gameIndex + 1}. Leg eingetragen`);
    });
  });

  document.querySelectorAll('[data-remove-special-event]').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      const roundIndex = Number(button.dataset.roundIndex);
      const eventIndex = Number(button.dataset.removeSpecialEvent);
      syncBoardDraftFromDom(boardId);
      const round = state.boardDrafts[boardId]?.[roundIndex];
      if (!round?.specialEvents?.[eventIndex]) return;
      round.specialEvents.splice(eventIndex, 1);
      state.focusRoundIndex = roundIndex;
      render();
      showToast('Sonderwertung entfernt');
    });
  });

  document.querySelectorAll('[data-round-field="memberId"]').forEach((select) => {
    select.dataset.previousValue = select.value;
    select.addEventListener('focus', () => {
      select.dataset.previousValue = select.value;
    });
    select.addEventListener('change', () => {
      const memberId = Number(select.value);
      const roundIndex = Number(select.dataset.roundIndex);
      const slotIndex = Number(select.dataset.slotIndex);
      if (memberAlreadyInSameBoardRound(boardId, roundIndex, memberId, slotIndex)) {
        showToast(`${memberName(memberId)} ist in dieser Spielrunde auf diesem Board bereits eingetragen.`);
        select.value = select.dataset.previousValue || '';
        return;
      }

      const usedBoard = boardUseForMemberInRound(boardId, roundIndex, memberId);
      if (!usedBoard) {
        select.dataset.previousValue = select.value;
        return;
      }

      const confirmed = window.confirm(`${memberName(memberId)} spielt bereits auf Board ${usedBoard.boardNumber} in dieser Spielrunde.\n\nSoll der Spieler wirklich dieser Spielrunde auf Board ${state.activeSession.boards.find((board) => board.id === boardId)?.boardNumber || ''} hinzugefügt werden?`);
      if (confirmed) {
        select.dataset.previousValue = select.value;
        return;
      }

      select.value = select.dataset.previousValue || '';
    });
  });

  document.querySelectorAll('[data-round-field="average"]').forEach((input) => {
    input.addEventListener('change', () => {
      input.value = formatLegAverage(input.value);
    });
  });

  document.querySelectorAll('[data-round-field="darts"]').forEach((input) => {
    input.addEventListener('input', () => {
      const row = input.closest('tr');
      const winnerInput = row?.querySelector(`[data-round-field="won"][data-game-index="${input.dataset.gameIndex}"]`);
      const averageInput = row?.querySelector(`[data-round-field="average"][data-game-index="${input.dataset.gameIndex}"]`);
      if (averageInput && winnerInput?.checked) averageInput.value = calculateAverage(input.value);
    });
  });

  document.querySelectorAll('[data-round-field="won"]').forEach((input) => {
    input.addEventListener('pointerdown', () => {
      input.dataset.hadChecked = input.checked ? 'true' : 'false';
    });
    input.addEventListener('click', (event) => {
      if (input.dataset.hadChecked !== 'true') return;
      event.preventDefault();
      input.checked = false;
      input.dataset.hadChecked = 'false';

      const row = input.closest('tr');
      const gameIndex = input.dataset.gameIndex;
      const averageInput = row?.querySelector(`[data-round-field="average"][data-game-index="${gameIndex}"]`);
      if (averageInput) averageInput.value = '';

      syncBoardDraftFromDom(boardId);
      normalizeDraft(boardId);
      state.focusRoundIndex = Number(input.dataset.roundIndex);
      render();
    });
    input.addEventListener('change', () => {
      if (!input.checked) return;
      const roundElement = input.closest('.round-card');
      const gameIndex = input.dataset.gameIndex;
      roundElement?.querySelectorAll(`[data-round-field="average"][data-game-index="${gameIndex}"]`).forEach((averageInput) => {
        averageInput.value = '';
      });

      const row = input.closest('tr');
      const dartsInput = row?.querySelector(`[data-round-field="darts"][data-game-index="${gameIndex}"]`);
      const averageInput = row?.querySelector(`[data-round-field="average"][data-game-index="${gameIndex}"]`);
      if (averageInput && dartsInput?.value) averageInput.value = calculateAverage(dartsInput.value);

      syncBoardDraftFromDom(boardId);
      normalizeDraft(boardId);
      state.focusRoundIndex = Number(input.dataset.roundIndex);
      render();
    });
  });

  document.querySelectorAll('.round-card[data-round-index]').forEach((roundElement) => {
    roundElement.addEventListener('click', (event) => {
      if (!event.target.closest('input, select, button, label, summary, details')) {
        roundElement.focus({ preventScroll: true });
      }

      const roundIndex = Number(roundElement.dataset.roundIndex);
      const activeRoundIndex = (state.boardDrafts[boardId]?.length || 1) - 1;
      if (roundIndex < activeRoundIndex) {
        showPreviousRoundWarning();
      }
    });
  });

  if (state.focusRoundIndex !== null) {
    const target = document.querySelector(`.round-card[data-round-index="${state.focusRoundIndex}"]`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      target.focus({ preventScroll: true });
    }
    state.focusRoundIndex = null;
  }

  attachScrollableTables();
  attachSpecialMenus(document.querySelector(`.board-page[data-board-id="${boardId}"]`));
}

async function saveSession(event) {
  event.preventDefault();
  const payload = {
    playedOn: document.querySelector('#playedOn').value,
    gameMode: document.querySelector('#gameMode').value,
    checkinMode: document.querySelector('#checkinMode').value,
    finishMode: document.querySelector('#finishMode').value,
    gameType: document.querySelector('#gameType').value
  };

  if (state.activeSession) {
    setActiveSession(await api(`/sessions/${state.activeSession.id}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    }));
    showToast('Spielabend gespeichert');
  } else {
    const existingSession = state.sessions.find((session) => (
      dateOnly(session.playedOn) === payload.playedOn
      && String(session.gameMode) === String(payload.gameMode)
      && String(session.checkinMode || 'Straight IN') === String(payload.checkinMode)
      && String(session.finishMode) === String(payload.finishMode)
      && String(session.gameType || 'Training') === String(payload.gameType)
    ));

    if (existingSession) {
      const confirmed = window.confirm(`Für diese Einstellungen gibt es bereits einen Spielabend:\n\n${sessionLabel(existingSession)}\n\nBestehenden Abend öffnen?`);
      if (confirmed) {
        await loadSession(existingSession.id);
        render();
        scrollPanelIntoCenter('#sessionPlayersPanel');
      }
      return;
    }

    setActiveSession(await api('/sessions', {
      method: 'POST',
      body: JSON.stringify(payload)
    }));
    showToast('Spielabend angelegt');
  }

  await loadSessions();
  state.boardSessions = [];
  state.boardSessionsLoaded = false;
  render();
  scrollPanelIntoCenter('#sessionPlayersPanel');
}

async function deleteActiveSession() {
  if (!state.activeSession) return;
  const testNotice = state.activeSession.gameType === 'Test' ? '\n\nAuch die Getränkebuchungen, offenen Beträge und zugehörigen Testzahlungen werden gelöscht.' : '';
  const confirmed = window.confirm(`Spielabend ${sessionLabel(state.activeSession)} wirklich löschen?${testNotice}`);
  if (!confirmed) return;

  try { await api(`/sessions/${state.activeSession.id}`, { method: 'DELETE' }); }
  catch (error) { showToast(error.message); return; }
  state.activeSession = null;
  state.activeBoardId = null;
  state.boardDrafts = {};
  state.savedBoardSignatures = {};
  await loadSessions();
  state.boardSessionsLoaded = false;
  render();
  showToast('Spielabend gelöscht');
}

async function closeActiveSession() {
  if (!state.activeSession) return;
  const confirmed = window.confirm(`Spielabend ${sessionLabel(state.activeSession)} abschließen?\n\nDanach können Boards, Spielrunden und Spiele nicht mehr geändert werden.`);
  if (!confirmed) return;

  try {
    await loadSettings();
    const barPayload = state.settings.bar?.enabled ? await barCloseConfirmation(state.activeSession.id) : {};
    if (barPayload === null) return;
    setActiveSession(await api(`/sessions/${state.activeSession.id}/close`, { method: 'POST', body: JSON.stringify(barPayload) }));
  } catch (error) { showToast(error.message); return; }
  await loadSessions();
  state.boardSessionsLoaded = false;
  render();
  showToast('Spielabend abgeschlossen');
}

async function reopenActiveSession() {
  if (!state.activeSession) return;
  const confirmed = window.confirm(`Spielabend ${sessionLabel(state.activeSession)} wieder aufschließen?\n\nDies ist nur während der Entwicklungsphase möglich.`);
  if (!confirmed) return;

  setActiveSession(await api(`/sessions/${state.activeSession.id}/reopen`, { method: 'POST' }));
  await loadSessions();
  state.boardSessionsLoaded = false;
  render();
  showToast('Spielabend aufgeschlossen');
}

function collectBoardScores(boardId) {
  syncBoardDraftFromDom(boardId);
  const rounds = state.boardDrafts[boardId] || [];
  const scores = flattenRoundScores(rounds);
  const specialEvents = flattenSpecialEvents(rounds);

  return {
    maxLeg: Math.max(1, scores.reduce((max, score) => Math.max(max, score.legNumber), 0)),
    scores,
    specialEvents
  };
}

function chipsEventSignature(events) {
  return JSON.stringify((events || []).filter((event) => event.eventType === 'CHIPS')
    .map((event) => `${Number(event.memberId)}:${Number(event.roundNumber) || 1}:${Number(event.legNumber)}`)
    .sort());
}

async function saveBoardScores(boardId, options = {}) {
  const { showMessage = true, scoring } = options;
  syncBoardDraftFromDom(boardId);
  const payload = collectBoardScores(boardId);
  payload.clientId = boardClientId();
  if(scoring?.tournamentMatchId){payload.tournamentMatchId=scoring.tournamentMatchId;payload.liveRunId=scoring.liveRunId;}
  await api(`/boards/${boardId}/scores`, {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
  const savedSession = await api(`/sessions/${state.activeSession.id}`);
  const savedBoard = savedSession.boards.find((board) => Number(board.id) === Number(boardId));
  const chipsSignature=(events,scores)=>{
    if(!scoring?.tournamentMatchId)return chipsEventSignature(events);
    const round=scoring.roundIndex+1;
    const legs=[...new Set((scores||[]).filter(row=>Number(row.roundNumber)===round).map(row=>Number(row.legNumber)))].sort((a,b)=>a-b);
    return chipsEventSignature((events||[]).filter(e=>Number(e.roundNumber)===round).map(e=>({...e,legNumber:legs.indexOf(Number(e.legNumber))+1})));
  };
  if (!savedBoard || chipsSignature(savedBoard.specialEvents,savedBoard.scores) !== chipsSignature(payload.specialEvents,payload.scores)) {
    throw new Error('Die gespeicherten Chips-Wertungen stimmen nicht mit dem Leg überein');
  }
  setActiveSession(savedSession);
  state.savedBoardSignatures[boardId] = boardStateSignature(state.boardDrafts[boardId] || []);
  render();
  if (showMessage) showToast('Board gespeichert');
}

async function renderDayRanking(showMessage = true) {
  if (!state.activeSession) return;
  if (isTournament()) await loadSession(state.activeSession.id);
  const ranking = await api(`/rankings?period=day&date=${dateOnly(state.activeSession.playedOn)}&gameMode=${encodeURIComponent(state.activeSession.gameMode)}&checkinMode=${encodeURIComponent(state.activeSession.checkinMode || 'Straight IN')}&finishMode=${encodeURIComponent(state.activeSession.finishMode)}&gameType=${encodeURIComponent(state.activeSession.gameType || 'Training')}`);
  if (isTournament()) ranking.tournamentSession = structuredClone(state.activeSession);
  state.dayRanking = ranking;
  renderDayRankingMount(ranking);
  if (showMessage) showToast('Tagesranking aktualisiert');
}

function renderDayRankingMount(ranking) {
  const mount = document.querySelector('#dayRankingMount');
  if (mount) {
    if (ranking.tournamentSession) {
      mount.innerHTML = renderTournamentDayResults(ranking);
      attachRankingShareHandlers(mount);
      return;
    }
    mount.innerHTML = `
      <section class="ranking-strip shareable-ranking" data-ranking-scope="day">
        <div>
          <h2>Tageswertung ${escapeHtml(ranking.label)}</h2>
          <div class="compact-meta">${escapeHtml(rankingModeLabel(ranking))}</div>
        </div>
        <div class="ranking-strip-actions">
          <div class="compact-meta">${ranking.rows.length} ${participantLabel(ranking)}</div>
          <button class="button secondary compact-button" type="button" data-share-ranking="day">Bild teilen</button>
        </div>
      </section>
      ${renderRankingTable(ranking.rows, 'day')}
      ${renderSpecialEvents(ranking)}
    `;
    attachRankingShareHandlers(mount);
    attachRankingSortHandlers(mount, 'day');
  }
}

function renderRankingTable(rows, scope = 'main') {
  if (!rows.length) {
    return '<div class="empty-state">Noch keine Wertungen vorhanden.</div>';
  }
  const sortedRows = sortedRankingRows(rows);

  return `
    <div class="table-wrap">
      <table class="ranking-table" data-ranking-table-scope="${scope}">
        <thead>
          <tr>
            <th>Ranglistenplatz</th>
            <th>Name</th>
            <th>${rankingSortButton('average')}</th>
            <th>${rankingSortButton('wonGames')}</th>
            <th>${rankingSortButton('gameCount')}</th>
          </tr>
        </thead>
        <tbody>
          ${sortedRows.map((row, index) => `
            <tr>
              <td class="rank-number">${index + 1}.</td>
              <td>${escapeHtml(row.name)}${row.roster?.length ? `<small class="ranking-roster" style="display:block">${row.roster.map((member) => escapeHtml(member.name)).join(' · ')}</small>` : ''}</td>
              <td class="number">${deNumber(row.average)}</td>
              <td class="number">${row.wonGames}</td>
              <td class="number">${row.gameCount}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function currentQuarterDate() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
}

function renderRankings() {
  const dateValue = dateOnly(state.ranking?.date) || today();
  const periodValue = state.ranking?.currentQuarter ? 'currentQuarter' : state.ranking?.period || 'currentQuarter';
  const quarterIndex = Math.floor((Number(currentQuarterDate().slice(5, 7)) - 1) / 3);
  const quarterMonths = ['Januar–März', 'April–Juni', 'Juli–September', 'Oktober–Dezember'][quarterIndex];
  const gameModeValue = state.ranking?.gameMode || '501';
  const checkinModeValue = state.ranking?.checkinMode || 'Straight IN';
  const finishModeValue = state.ranking?.finishMode || 'Double OUT';

  app.innerHTML = `
    <section class="panel">
      <h2>Rankings</h2>
      <form class="ranking-controls" id="rankingForm" style="margin-top: 16px;">
        <div class="field">
          <label for="rankingPeriod">Zeitraum</label>
          <select id="rankingPeriod">
            <option value="day" ${periodValue === 'day' ? 'selected' : ''}>Tag</option>
            <option value="month" ${periodValue === 'month' ? 'selected' : ''}>Monat</option>
            <option value="currentQuarter" ${periodValue === 'currentQuarter' ? 'selected' : ''}>Aktuelles Quartal (${quarterMonths})</option>
            <option value="quarter" ${periodValue === 'quarter' ? 'selected' : ''}>Quartal</option>
            <option value="year" ${periodValue === 'year' ? 'selected' : ''}>Jahr</option>
            <option value="rolling3" ${periodValue === 'rolling3' ? 'selected' : ''}>aktuelle 3 Monate</option>
          </select>
        </div>
        <div class="field">
          <label for="rankingDate">Stand</label>
          <input id="rankingDate" type="date" value="${dateValue}">
        </div>
        <div class="field">
          <label for="rankingGameMode">Spielmodus</label>
          <select id="rankingGameMode">
            ${GAME_MODES.map((mode) => `<option value="${mode}" ${mode === gameModeValue ? 'selected' : ''}>${mode}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="rankingCheckinMode">Check-in</label>
          <select id="rankingCheckinMode">
            ${CHECKIN_MODES.map((mode) => `<option value="${mode}" ${mode === checkinModeValue ? 'selected' : ''}>${mode}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="rankingFinishMode">Checkout</label>
          <select id="rankingFinishMode">
            ${CHECKOUT_MODES.map((mode) => `<option value="${mode}" ${mode === finishModeValue ? 'selected' : ''}>${mode}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="rankingGameType">Spielart</label>
          <select id="rankingGameType">
            ${[...availableGameTypes(), 'Gesamtranking'].map(type => `<option value="${type}" ${type === (state.ranking?.gameType || 'Gesamtranking') ? 'selected' : ''}>${type}</option>`).join('')}
          </select>
        </div>
        <button class="button" type="submit">Anzeigen</button>
      </form>
    </section>

    <section id="rankingResult">
      ${state.ranking ? renderRankingResult(state.ranking) : '<div class="empty-state">Ranking auswählen und anzeigen.</div>'}
    </section>
  `;

  const periodSelect = document.querySelector('#rankingPeriod');
  const dateInput = document.querySelector('#rankingDate');
  const syncQuarter = () => {
    dateInput.disabled = periodSelect.value === 'currentQuarter';
    dateInput.value = dateInput.disabled ? currentQuarterDate() : dateValue;
  };
  periodSelect.addEventListener('change', () => {
    if (dateInput.disabled || periodSelect.value === 'currentQuarter') syncQuarter();
  });
  syncQuarter();
  document.querySelector('#rankingForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    await loadRanking();
  });
  attachRankingShareHandlers(document.querySelector('#rankingResult'));
  attachRankingSortHandlers(document.querySelector('#rankingResult'), 'main');
}

function renderRankingResult(ranking) {
  const title = ranking.period === 'day'
    ? `Tageswertung ${ranking.label}`
    : ranking.period === 'month'
      ? `Monatswertung ${ranking.label}`
      : ranking.period === 'quarter'
        ? `Quartalswertung ${ranking.label}`
        : ranking.period === 'year'
          ? `Jahreswertung ${ranking.label}`
          : `aktuelle 3 Monate · ${ranking.label}`;

  return `
    <section class="ranking-strip shareable-ranking" data-ranking-scope="main">
      <div>
        <h2>${escapeHtml(title)}</h2>
        <div class="compact-meta">${escapeHtml(rankingModeLabel(ranking))}</div>
      </div>
      <div class="ranking-strip-actions">
        <div class="compact-meta">Stand: ${deDate(ranking.date)}</div>
        <button class="button secondary compact-button" type="button" data-share-ranking="main">Bild teilen</button>
      </div>
    </section>
    ${renderRankingTable(ranking.rows, 'main')}
    ${renderSpecialEvents(ranking)}
  `;
}

function chipsRankingRows(ranking) {
  const rows = [...(ranking.specialEvents?.chipsCounts || [])]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de') || a.memberId - b.memberId);
  return ranking.period === 'day' ? rows.slice(0, 3) : rows;
}

function renderChipsRanking(ranking) {
  const rows = chipsRankingRows(ranking);
  if (!rows.length) return '';
  return `<div class="chips-ranking"><h4>Chips (26)${ranking.period === 'day' ? ' · Top 3 des Abends' : ''}</h4>
    <ol class="plain-list">${rows.map((row) => `<li>${escapeHtml(row.name)} · ${row.count}x</li>`).join('')}</ol></div>`;
}

function specialEventContext(ranking, event) {
  const session = ranking.tournamentSession;
  const plan = session?.tournament;
  const board = session?.boards.find(b => b.boardNumber === event.boardNumber);
  const match = board && plan?.matches.find(m =>
    m.boardId === board.id && m.roundIndex + 1 === event.roundNumber &&
    m.players.includes(event.memberId)
  );
  if (!match) return `in Spielrunde ${event.roundNumber}`;
  const opponent = match.players.find(id => id !== event.memberId);
  const phase = match.phase === 'group' ? `Gruppe ${match.group + 1}`
    : match.thirdPlace ? 'Spiel um Platz 3'
    : tournamentRoundName(plan.config.koSlots / (2 ** match.round));
  return `· ${phase} gegen ${tournamentResultName(session, opponent)}`;
}

function renderSpecialEvents(ranking) {
  const specialEvents = ranking.specialEvents || {};
  const oneSeventyOnes = specialEvents.oneSeventyOnes || [];
  const oneSeventyOneCounts = specialEvents.oneSeventyOneCounts || [];
  const oneEighties = specialEvents.oneEighties || [];
  const oneEightyCounts = specialEvents.oneEightyCounts || [];
  const highFinishes = [...(specialEvents.highFinishes || [])]
    .sort((a, b) => (
      (Number(b.value) || 0) - (Number(a.value) || 0)
      || new Date(b.playedOn || 0) - new Date(a.playedOn || 0)
    ));
  const isDay = ranking.period === 'day';

  if (!oneEighties.length && !oneSeventyOnes.length && !highFinishes.length && !chipsRankingRows(ranking).length) {
    return '<section class="special-events-panel subtle"><div class="compact-meta">Keine Sonderwertungen in dieser Wertung.</div></section>';
  }

  if (isDay) {
    return `
      <section class="special-events-panel">
        <h3>Sonderwertungen</h3>
        <div class="special-event-lines">
          ${oneEighties.map((event) => `<div>${escapeHtml(event.name)} 180 ${escapeHtml(specialEventContext(ranking, event))}</div>`).join('')}
          ${oneSeventyOnes.map((event) => `<div>${escapeHtml(event.name)} 171 ${escapeHtml(specialEventContext(ranking, event))}</div>`).join('')}
          ${highFinishes.map((event) => `<div>${escapeHtml(event.name)} High Finish mit ${event.value} Punkten ${escapeHtml(specialEventContext(ranking, event))}</div>`).join('')}
        </div>
        ${renderChipsRanking(ranking)}
      </section>
    `;
  }

  return `
    <section class="special-events-panel">
      <h3>Sonderwertungen</h3>
      <div class="special-events-grid">
        ${renderChipsRanking(ranking)}
        <div>
          <h4>180</h4>
          ${oneEightyCounts.length ? `
            <ul class="plain-list">
              ${oneEightyCounts.map((event) => `<li>${escapeHtml(event.name)} ${event.count}x</li>`).join('')}
            </ul>
          ` : '<div class="compact-meta">Keine 180er.</div>'}
        </div>
        <div>
          <h4>171</h4>
          ${oneSeventyOneCounts.length ? `
            <ul class="plain-list">
              ${oneSeventyOneCounts.map((event) => `<li>${escapeHtml(event.name)} ${event.count}x</li>`).join('')}
            </ul>
          ` : '<div class="compact-meta">Keine 171er.</div>'}
        </div>
        <div>
          <h4>High Finish</h4>
          ${highFinishes.length ? `
            <ul class="plain-list">
              ${highFinishes.map((event) => `<li>${escapeHtml(event.name)} · ${event.value} Punkte · ${deDate(event.playedOn)} · Spielrunde ${event.roundNumber}</li>`).join('')}
            </ul>
          ` : '<div class="compact-meta">Keine High Finishes.</div>'}
        </div>
      </div>
    </section>
  `;
}

async function loadRanking() {
  const period = document.querySelector('#rankingPeriod').value;
  const currentQuarter = period === 'currentQuarter';
  const params = new URLSearchParams({
    period: currentQuarter ? 'quarter' : period,
    date: currentQuarter ? currentQuarterDate() : document.querySelector('#rankingDate').value,
    gameMode: document.querySelector('#rankingGameMode').value,
    checkinMode: document.querySelector('#rankingCheckinMode').value,
    gameType: document.querySelector('#rankingGameType').value,
    finishMode: document.querySelector('#rankingFinishMode').value
  });
  state.ranking = await api(`/rankings?${params.toString()}`);
  state.ranking.currentQuarter = currentQuarter;
  renderRankings();
}

function attachRankingShareHandlers(root = document) {
  root?.querySelectorAll('[data-share-ranking]').forEach((button) => {
    button.addEventListener('click', async () => {
      const ranking = button.dataset.shareRanking === 'day' ? state.dayRanking : state.ranking;
      if (!ranking) {
        showToast('Bitte zuerst ein Ranking anzeigen.');
        return;
      }
      await shareRankingImage(ranking);
    });
  });
}

function attachRankingSortHandlers(root = document, scope = 'main') {
  root?.querySelectorAll('[data-ranking-sort]').forEach((button) => {
    button.addEventListener('click', () => toggleRankingSort(button.dataset.rankingSort, scope));
  });
}

function rankingTitle(ranking) {
  if (ranking.period === 'day') return `Tageswertung ${ranking.label}`;
  if (ranking.period === 'month') return `Monatswertung ${ranking.label}`;
  if (ranking.period === 'quarter') return `Quartalswertung ${ranking.label}`;
  if (ranking.period === 'year') return `Jahreswertung ${ranking.label}`;
  return `aktuelle 3 Monate · ${ranking.label}`;
}

function rankingModeLabel(ranking) {
  return `Rangliste 3-Darts-Average ${ranking.gameMode || ''} ${ranking.checkinMode || 'Straight IN'} ${ranking.finishMode || ''} · ${ranking.gameType || 'Training'}`.replace(/\s+/g, ' ').trim();
}

const RANKING_SORT_COLUMNS = {
  average: {
    label: '3-Darts Average',
    value: (row) => Number(row.average)
  },
  wonGames: {
    label: 'gew. Spiele',
    value: (row) => Number(row.wonGames)
  },
  gameCount: {
    label: 'Anz. Spiele',
    value: (row) => Number(row.gameCount)
  }
};

function sortedRankingRows(rows) {
  const sortKey = RANKING_SORT_COLUMNS[state.rankingSort.key] ? state.rankingSort.key : 'average';
  const direction = state.rankingSort.direction === 'asc' ? 'asc' : 'desc';
  const factor = direction === 'asc' ? 1 : -1;
  const column = RANKING_SORT_COLUMNS[sortKey];

  return [...(rows || [])].sort((a, b) => {
    const valueA = column.value(a);
    const valueB = column.value(b);
    const validA = Number.isFinite(valueA);
    const validB = Number.isFinite(valueB);
    if (validA && !validB) return -1;
    if (!validA && validB) return 1;
    if (validA && validB && valueA !== valueB) return (valueA - valueB) * factor;

    const averageA = Number(a.average);
    const averageB = Number(b.average);
    if (Number.isFinite(averageA) && Number.isFinite(averageB) && averageA !== averageB) {
      return averageB - averageA;
    }
    if (Number(a.wonGames) !== Number(b.wonGames)) return Number(b.wonGames) - Number(a.wonGames);
    if (Number(a.gameCount) !== Number(b.gameCount)) return Number(b.gameCount) - Number(a.gameCount);
    return String(a.name || '').localeCompare(String(b.name || ''), 'de');
  });
}

function rankingSortButton(key) {
  const column = RANKING_SORT_COLUMNS[key];
  const active = state.rankingSort.key === key;
  const arrow = active ? (state.rankingSort.direction === 'asc' ? '↑' : '↓') : '';
  return `
    <button class="ranking-sort-button ${active ? 'is-active' : ''}" type="button" data-ranking-sort="${key}">
      <span>${column.label}</span>
      <span class="ranking-sort-arrow" aria-hidden="true">${arrow}</span>
    </button>
  `;
}

function toggleRankingSort(key, scope = 'main') {
  if (!RANKING_SORT_COLUMNS[key]) return;
  if (state.rankingSort.key === key) {
    state.rankingSort.direction = state.rankingSort.direction === 'desc' ? 'asc' : 'desc';
  } else {
    state.rankingSort.key = key;
    state.rankingSort.direction = 'desc';
  }

  if (scope === 'day' && state.dayRanking) {
    renderDayRankingMount(state.dayRanking);
    return;
  }
  renderRankings();
}

function canvasTextLines(context, text, maxWidth) {
  const lines = [];
  let current = '';
  for (const word of String(text || '').split(/\s+/).filter(Boolean)) {
    const test = current ? `${current} ${word}` : word;
    if (context.measureText(test).width <= maxWidth) {
      current = test;
      continue;
    }
    if (current) lines.push(current);
    current = '';
    // Long names must fit too, including names with no spaces.
    for (const character of word) {
      if (current && context.measureText(current + character).width > maxWidth) {
        lines.push(current);
        current = '';
      }
      current += character;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

function wrapCanvasText(context, text, x, y, maxWidth, lineHeight) {
  const lines = canvasTextLines(context, text, maxWidth);
  lines.forEach((line, index) => context.fillText(line, x, y + index * lineHeight));
  return lines.length * lineHeight;
}

function rankingSpecialLines(ranking, includeChips = true) {
  const specialEvents = ranking.specialEvents || {};
  const chipsLines = (includeChips ? chipsRankingRows(ranking) : []).map((event, index) => `${index + 1}. ${event.name} · Chips (26) ${event.count}x`);
  const oneSeventyOnes = specialEvents.oneSeventyOnes || [];
  const oneSeventyOneCounts = specialEvents.oneSeventyOneCounts || [];
  const oneEighties = specialEvents.oneEighties || [];
  const highFinishes = [...(specialEvents.highFinishes || [])]
    .sort((a, b) => (
      (Number(b.value) || 0) - (Number(a.value) || 0)
      || new Date(b.playedOn || 0) - new Date(a.playedOn || 0)
    ));
  const oneEightyCounts = specialEvents.oneEightyCounts || [];

  if (ranking.period === 'day') {
    return [
      ...oneEighties.map((event) => `${event.name} · 180 ${specialEventContext(ranking, event)}`),
      ...oneSeventyOnes.map((event) => `${event.name} · 171 ${specialEventContext(ranking, event)}`),
      ...highFinishes.map((event) => `${event.name} · High Finish ${event.value} Punkte ${specialEventContext(ranking, event)}`),
      ...chipsLines
    ];
  }

  return [
    ...oneEightyCounts.map((event) => `${event.name} · 180 ${event.count}x`),
    ...oneSeventyOneCounts.map((event) => `${event.name} · 171 ${event.count}x`),
    ...highFinishes.map((event) => `${event.name} · High Finish ${event.value} Punkte · ${deDate(event.playedOn)} · Spielrunde ${event.roundNumber}`),
    ...chipsLines
  ];
}

function canvasBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png', 0.95));
}

function loadCanvasImage(src) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function drawExportHeader(context, width, logo) {
  context.fillStyle = designColor('club-dark');
  context.fillRect(0, 0, width, 54);

  if (logo) {
    const logoScale = Math.min(100 / (logo.naturalWidth || 44), 42 / (logo.naturalHeight || 34));
    const logoWidth = (logo.naturalWidth || 44) * logoScale, logoHeight = (logo.naturalHeight || 34) * logoScale;
    context.drawImage(logo, width - 80 - logoWidth / 2, 27 - logoHeight / 2, logoWidth, logoHeight);
  }

  context.fillStyle = designColor('header-text');
  context.font = '900 24px Inter, system-ui, sans-serif';
  context.fillText(state.settings.departmentName || 'Abteilung Darts', 36, 25, width - 150);
  context.font = '800 14px Inter, system-ui, sans-serif';
  context.fillText(state.settings.clubName || 'Mein Verein', 38, 44, width - 150);
}

async function shareRankingImage(ranking) {
  try {
    if (ranking.tournamentSession?.tournament) return await shareTournamentResults(ranking);
    const width = 1100;
    const rows = sortedRankingRows(ranking.rows || []);
    const specialLines = rankingSpecialLines(ranking);
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const logo = await loadCanvasImage(clubLogoUrl());
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    const rowLayouts = rows.map((row) => {
      context.font = '850 21px Inter, system-ui, sans-serif';
      const nameLines = canvasTextLines(context, row.name, 360);
      context.font = '650 16px Inter, system-ui, sans-serif';
      const rosterLines = row.roster?.length
        ? canvasTextLines(context, row.roster.map((member) => member.name).join(' · '), 360) : [];
      return { nameLines, rosterLines, height: Math.max(54, nameLines.length * 26 + rosterLines.length * 22 + 20) };
    });
    context.font = '750 18px Inter, system-ui, sans-serif';
    const specialHeight = specialLines.length
      ? specialLines.reduce((sum, line) => sum + canvasTextLines(context, line, width - 76).length * 24, 0) : 24;
    const height = Math.max(520, 200 + rowLayouts.reduce((sum, row) => sum + row.height, 0) + 80 + specialHeight);
    canvas.width = width * scale;
    canvas.height = height * scale;
    context.scale(scale, scale);

    context.fillStyle = '#fbf9f1';
    context.fillRect(0, 0, width, height);
    drawExportHeader(context, width, logo);

    context.fillStyle = designColor('club');
    context.font = '900 34px Inter, system-ui, sans-serif';
    context.fillText(rankingTitle(ranking), 36, 96);
    context.fillStyle = designColor('muted');
    context.font = '800 18px Inter, system-ui, sans-serif';
    context.fillText(`${rankingModeLabel(ranking)} · Stand ${deDate(ranking.date)}`, 38, 124);

    const columns = [
      { label: 'Platz', x: 38, width: 82, align: 'left' },
      { label: 'Name', x: 136, width: 360, align: 'left' },
      { label: 'Average', x: 560, width: 150, align: 'right' },
      { label: 'gew.', x: 760, width: 110, align: 'right' },
      { label: 'Spiele', x: 914, width: 120, align: 'right' }
    ];
    let y = 162;
    context.fillStyle = designColor('club-soft');
    context.fillRect(30, y - 30, width - 60, 44);
    context.fillStyle = designColor('club-dark');
    context.font = '900 18px Inter, system-ui, sans-serif';
    columns.forEach((column) => {
      const textX = column.align === 'right' ? column.x + column.width : column.x;
      context.textAlign = column.align;
      context.fillText(column.label, textX, y);
    });
    context.textAlign = 'left';
    y += 38;

    context.font = '850 21px Inter, system-ui, sans-serif';
    rows.forEach((row, index) => {
      context.fillStyle = index % 2 ? 'rgba(248, 241, 250, 0.72)' : designColor('field');
      const layout = rowLayouts[index];
      context.fillRect(30, y - 28, width - 60, layout.height - 8);
      context.font = '850 21px Inter, system-ui, sans-serif';
      context.fillStyle = designColor('ink');
      context.textAlign = 'left';
      context.fillText(`${index + 1}.`, columns[0].x, y);
      layout.nameLines.forEach((line, lineIndex) => context.fillText(line, columns[1].x, y + lineIndex * 26));
      context.font = '650 16px Inter, system-ui, sans-serif';
      layout.rosterLines.forEach((line, lineIndex) => context.fillText(line, columns[1].x, y + layout.nameLines.length * 26 + lineIndex * 22));
      context.font = '850 21px Inter, system-ui, sans-serif';
      context.textAlign = 'right';
      context.fillText(deNumber(row.average), columns[2].x + columns[2].width, y);
      context.fillText(String(row.wonGames), columns[3].x + columns[3].width, y);
      context.fillText(String(row.gameCount), columns[4].x + columns[4].width, y);
      y += layout.height;
    });
    context.textAlign = 'left';

    y += 12;
    context.fillStyle = designColor('club');
    context.font = '900 24px Inter, system-ui, sans-serif';
    context.fillText('Sonderwertungen', 38, y);
    y += 34;
    context.fillStyle = designColor('muted');
    context.font = '750 18px Inter, system-ui, sans-serif';
    if (specialLines.length) {
      specialLines.forEach((line) => {
        y += wrapCanvasText(context, line, 38, y, width - 76, 24);
      });
    } else {
      context.fillText('Keine Sonderwertungen in dieser Wertung.', 38, y);
    }

    const blob = await canvasBlob(canvas);
    if (!blob) throw new Error('Bild konnte nicht erzeugt werden.');

    const filename = `${rankingTitle(ranking).replaceAll(/[^\p{L}\p{N}]+/gu, '-').replaceAll(/^-|-$/g, '') || 'Ranking'}.png`;
    const file = new File([blob], filename, { type: 'image/png' });

    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({
        title: rankingTitle(ranking),
        text: 'Dart Ranking',
        files: [file]
      });
      showToast('Ranking-Bild geteilt');
      return;
    }

    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    URL.revokeObjectURL(link.href);
    showToast('Ranking-Bild heruntergeladen');
  } catch (error) {
    console.error(error);
    showToast('Ranking-Bild konnte nicht erstellt werden.');
  }
}

function renderSettings() {
  if (state.settingsSubtab === 'bar') { renderBarSettings(); return; }
  app.innerHTML = `
    ${barSettingsNav('general')}
    <section class="panel">
      <h2>Einstellungen</h2>
      <form class="settings-form" id="settingsForm" style="margin-top: 16px;">
        <div class="field">
          <label for="clubName">Vereinsname</label>
          <input id="clubName" type="text" maxlength="120" required value="${escapeHtml(state.settings.clubName || 'Mein Verein')}">
        </div>
        <div class="field">
          <label for="departmentName">Abteilungsname</label>
          <input id="departmentName" type="text" maxlength="120" required value="${escapeHtml(state.settings.departmentName || 'Abteilung Darts')}">
        </div>
        <div class="field">
          <label for="clubLogoUpload">Vereinslogo (SVG)</label>
          <input id="clubLogoUpload" type="file" accept=".svg,image/svg+xml" aria-describedby="clubLogoHint">
          <span class="compact-meta" id="clubLogoHint">Nur SVG-Dateien, maximal 512 KB. Übernahme mit „Einstellungen speichern“.</span>
          <img id="clubLogoPreview" src="${escapeHtml(clubLogoUrl())}" alt="Vorschau des Vereinslogos" style="width:128px;height:80px;object-fit:contain;background:transparent">
        </div>
        <fieldset class="design-colors">
          <legend>Farben der Webseite</legend>
          <div class="design-color-grid">
            ${DESIGN_COLORS.map(([key, label]) => `<label class="design-color-field" for="color-${key}"><span>${label}</span><input type="color" id="color-${key}" value="${designColor(key)}"></label>`).join('')}
          </div>
          <button type="button" class="button secondary" id="resetColors">Standardfarben wählen</button>
          <p class="compact-meta">Die Farben gelten für alle Geräte. Übernahme mit „Einstellungen speichern“.</p>
        </fieldset>
        <label class="inline-check">
          <input id="developmentMode" type="checkbox" ${state.settings.developmentMode ? 'checked' : ''}>
          <span>Entwicklungsphase aktiv</span>
        </label>
        <div class="field">
          <label for="maxBoards">Anzahl möglicher Boards</label>
          <input id="maxBoards" type="number" min="1" max="20" inputmode="numeric" value="${escapeHtml(state.settings.maxBoards)}">
        </div>
        <div class="compact-meta">
          Entwicklungsphase steuert die Versionsanzeige, das Aufschließen abgeschlossener Abende und die Spielart Test einschließlich ihrer Rankings und Live-Anzeige.
        </div>
        <button class="button" type="submit">Einstellungen speichern</button>
      </form>
    </section>
  `;

  bindBarSettingsNav();
  document.querySelector('#resetColors').addEventListener('click', () => {
    for (const [key, , value] of DESIGN_COLORS) document.querySelector('#color-' + key).value = value;
  });
  let logoUpload;
  const logoInput = document.querySelector('#clubLogoUpload');
  async function selectedLogo(file) {
    if (!/\.svg$/i.test(file.name)) throw new Error('Bitte ausschließlich eine SVG-Datei auswählen.');
    if (file.size > 512 * 1024) throw new Error('Das SVG darf maximal 512 KB groß sein.');
    const svg = await file.text();
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg' || parsed.documentElement.namespaceURI !== 'http://www.w3.org/2000/svg') throw new Error('Die Datei ist kein gültiges SVG.');
    return { name: file.name, svg };
  }
  logoInput.addEventListener('change', async () => {
    const file = logoInput.files[0];
    logoUpload = undefined;
    if (!file) { document.querySelector('#clubLogoPreview').src = clubLogoUrl(); return; }
    try {
      const selected = await selectedLogo(file);
      if (logoInput.files[0] !== file) return;
      logoUpload = selected;
      document.querySelector('#clubLogoPreview').src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(selected.svg)}`;
    } catch (error) {
      logoInput.value = '';
      document.querySelector('#clubLogoPreview').src = clubLogoUrl();
      showToast(error.message);
    }
  });

  document.querySelector('#settingsForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const nextDevelopmentMode = document.querySelector('#developmentMode').checked;
    try {
    if (logoInput.files[0]) logoUpload = await selectedLogo(logoInput.files[0]);
    state.settings = await api('/settings', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${settingsAccessToken}` },
      body: JSON.stringify({
        developmentMode: nextDevelopmentMode,
        colors: Object.fromEntries(DESIGN_COLORS.map(([key]) => [key, document.querySelector('#color-' + key).value])),
        clubName: document.querySelector('#clubName').value,
        departmentName: document.querySelector('#departmentName').value,
        ...(logoUpload ? { logoUpload } : {}),
        maxBoards: Number(document.querySelector('#maxBoards').value)
      })
    });
    state.ranking = null;
    state.dayRanking = null;
    if (!state.settings.developmentMode && state.activeSession?.gameType === 'Test') {
      state.activeSession = null;
      state.activeBoardId = null;
    }
    await loadSessions();
    await loadBoardSessions();
    updateStatusDisplay();
    renderSettings();
    showToast('Einstellungen gespeichert');
    } catch (error) {
      showToast(error.message);
    }
  });
}

function renderMembers() {
  if (state.membersSubtab === 'teams') {
    renderTeamsManagement();
    return;
  }
  const members = state.members.filter((member) => state.includeInactiveMembers || member.active);
  app.innerHTML = `
    ${renderMembersSubnav('members')}
    <section class="panel">
      <h2>Mitglieder</h2>
      <form class="members-toolbar" id="memberForm" style="margin-top: 16px;">
        <div class="field">
          <label for="memberName">Name</label>
          <input id="memberName" type="text" autocomplete="off" required>
        </div>
        <button class="button" type="submit">Mitglied anlegen</button>
      </form>
      <label class="inline-check" style="margin-top: 14px;">
        <input id="includeInactiveMembers" type="checkbox" ${state.includeInactiveMembers ? 'checked' : ''}>
        <span>Inaktive anzeigen</span>
      </label>
    </section>

    <section class="panel">
      ${members.length ? members.map((member) => `
        <div class="member-row" data-member-row="${member.id}">
          <input type="text" value="${escapeHtml(member.name)}" data-member-name="${member.id}">
          <label class="inline-check">
            <input type="checkbox" data-member-active="${member.id}" ${member.active ? 'checked' : ''}>
            <span>aktiv</span>
          </label>
          <div class="actions" style="margin-top: 0;">
            <button class="button secondary" type="button" data-save-member="${member.id}">Speichern</button>
          </div>
        </div>
      `).join('') : '<div class="empty-state">Noch keine Mitglieder angelegt.</div>'}
    </section>
  `;

  attachMembersSubnavHandlers();
  document.querySelector('#memberForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = document.querySelector('#memberName').value;
    await api('/members', {
      method: 'POST',
      body: JSON.stringify({ name })
    });
    await loadMembers();
    renderMembers();
    showToast('Mitglied angelegt');
  });

  document.querySelector('#includeInactiveMembers').addEventListener('change', async (event) => {
    state.includeInactiveMembers = event.target.checked;
    await loadMembers();
    renderMembers();
  });

  document.querySelectorAll('[data-save-member]').forEach((button) => {
    button.addEventListener('click', async () => {
      const id = button.dataset.saveMember;
      await api(`/members/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: document.querySelector(`[data-member-name="${id}"]`).value,
          active: document.querySelector(`[data-member-active="${id}"]`).checked
        })
      });
      await loadMembers();
      renderMembers();
      showToast('Mitglied gespeichert');
    });
  });

}

async function boot() {
  const adminRoute = /^\/admin\/?$/.test(window.location.pathname);
  setActiveTabButton(state.tab);
  document.querySelectorAll('.tab-button').forEach((button) => {
    button.addEventListener('click', () => setTab(button.dataset.tab));
  });

  try {
    await refreshBaseData();
    if (state.tab !== 'live' && !adminRoute) {
      await restoreScoringState();
      await reconcileRestoredScoring();
    }
    updateStatusDisplay({ apiOnline: true });
  } catch (error) {
    updateStatusDisplay({ apiOnline: false });
    showToast(error.message);
  }

  render();
  checkConnection();
  initLive();
  if (adminRoute) await setTab('settings');
}

boot();
