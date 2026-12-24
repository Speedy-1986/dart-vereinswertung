// Confirmed scoring snapshots are independent of the final board results.
const LIVE_QUEUE_KEY = 'dartLiveOutbox';
let liveQueue;
try { liveQueue = JSON.parse(localStorage.getItem(LIVE_QUEUE_KEY) || '{}'); } catch { liveQueue = {}; }
let liveSending = false;
let liveSyncError = '';
let liveRows = [];
let liveSelection = new Set();
let liveSelectionChanged = false;
let liveLoading = false;
let liveViewError = '';
let liveLastRefresh = null;

function storeLiveQueue() {
  try { localStorage.setItem(LIVE_QUEUE_KEY, JSON.stringify(liveQueue)); }
  catch { liveSyncError = 'Gerätespeicher voll – bitte dieses Fenster geöffnet lassen'; }
}

function queueLiveScoring(status = 'active', scoring = state.scoring) {
  if (!scoring || scoring.transferredToBoardId) return;
  scoring.liveRunId ||= globalThis.crypto?.randomUUID?.() || `leg-${Date.now()}-${Math.random()}`;
  scoring.liveRevision = (scoring.liveRevision || 0) + 1;
  const snapshot = { scoring: structuredClone(scoring), rounds: structuredClone(state.boardDrafts[scoring.boardId] || []) };
  snapshot.scoring.view = 'chalkboard';
  snapshot.scoring.darts = ['', '', ''];
  snapshot.scoring.dartKinds = ['', '', ''];
  snapshot.scoring.dartTouched = [false, false, false];
  const key = `${scoring.boardId}:${scoring.liveRunId}`;
  liveQueue[key] = { boardId: scoring.boardId, clientId: boardClientId(), runId: scoring.liveRunId,
    revision: scoring.liveRevision, status, snapshot };
  storeLiveQueue();
  updateLiveSyncStatus();
  void flushLiveQueue();
}

async function flushLiveQueue() {
  if (liveSending || !navigator.onLine) return;
  liveSending = true;
  try {
    for (const [key, pending] of Object.entries(liveQueue)) {
      if (pending.blocked) continue;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const lock = await api(`/boards/${pending.boardId}/lock`, { method: 'POST', signal: controller.signal,
          body: JSON.stringify({ clientId: pending.clientId, clientLabel: boardClientLabel() }) });
        if (lock.conflict) throw Object.assign(new Error('Board auf einem anderen Gerät geöffnet. Live-Übertragung pausiert.'), { status: 409 });
        await api(`/boards/${pending.boardId}/live`, { method: 'PUT', signal: controller.signal, body: JSON.stringify(pending) });
        if (liveQueue[key] === pending) delete liveQueue[key];
        liveSyncError = '';
      } catch (error) {
        liveSyncError = error.status === 409 ? error.message : 'Verbindung unterbrochen – Stand lokal gesichert';
        if ([400, 404, 409, 413].includes(error.status) && liveQueue[key] === pending) {
          pending.blocked = true;
          liveSyncError = error.message;
        }
        break;
      } finally { clearTimeout(timeout); }
    }
    storeLiveQueue();
  } finally { liveSending = false; updateLiveSyncStatus(); }
}

function liveSyncLabel() {
  const pending = Object.values(liveQueue).some(item => item.boardId === state.activeBoardId);
  return liveSyncError || (pending ? 'Live: Übertragung ausstehend' : 'Live: synchronisiert');
}

function updateLiveSyncStatus() {
  document.querySelectorAll('[data-live-sync]').forEach(element => { element.textContent = liveSyncLabel(); });
}

async function resumeLiveScoring(boardId, remote) {
  for (const [key, item] of Object.entries(liveQueue)) if (item.boardId === boardId) delete liveQueue[key];
  const scoring = structuredClone(remote.snapshot.scoring);
  scoring.liveRunId = remote.runId;
  scoring.liveRevision = remote.revision;
  state.boardDrafts[boardId] = structuredClone(remote.snapshot.rounds);
  state.scoring = scoring;
  state.activeBoardId = boardId;
  queueLiveScoring();
  persistScoringState();
  enterScoringFullscreen();
  render();
}

let liveStartChecking = false;

function chooseSavedLeg(remote) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'saved-leg-dialog';
    dialog.setAttribute('aria-labelledby', 'savedLegTitle');
    dialog.setAttribute('aria-describedby', 'savedLegDescription');
    dialog.innerHTML = `<h2 id="savedLegTitle">Gesichertes Leg vorhanden</h2>
      <p id="savedLegDescription">Auf diesem Board ist ein laufendes Leg gesichert. Du kannst es fortsetzen oder mit den aktuell ausgewählten Spielern neu starten.</p>
      <p class="saved-leg-warning">Beim Überschreiben gehen die Würfe des gesicherten laufenden Legs verloren. Bereits übernommene Legs bleiben erhalten.</p>
      <div class="saved-leg-actions">
        <button type="button" class="button secondary" data-leg-choice="cancel" autofocus>Abbrechen</button>
        <button type="button" class="button warning" data-leg-choice="overwrite">Überschreiben</button>
        <button type="button" class="button" data-leg-choice="resume">OK · Fortsetzen</button>
      </div>`;
    const previousFocus = document.activeElement;
    const done = choice => { dialog.close(); dialog.remove(); previousFocus?.focus(); resolve(choice); };
    dialog.addEventListener('cancel', event => { event.preventDefault(); done('cancel'); });
    dialog.querySelectorAll('[data-leg-choice]').forEach(button => button.addEventListener('click', () => done(button.dataset.legChoice)));
    document.body.appendChild(dialog);
    dialog.showModal();
  });
}

async function discardSavedLeg(boardId, remote) {
  await api(`/boards/${boardId}/live`, { method: 'PUT', body: JSON.stringify({
    clientId: boardClientId(), runId: remote.runId, revision: remote.revision + 1,
    expectedRevision: remote.revision, status: 'cancelled', snapshot: remote.snapshot
  }) });
  for (const [key, item] of Object.entries(liveQueue)) if (item.boardId === boardId) delete liveQueue[key];
  storeLiveQueue();
  clearScoringState();
  liveSyncError = '';
}

async function checkLiveBeforeScoring(boardId) {
  if (liveStartChecking) return false;
  liveStartChecking = true;
  try {
    await flushLiveQueue();
    if (Object.values(liveQueue).some(item => item.boardId === boardId && !item.blocked)) {
      showToast('Bitte zuerst die ausstehende Live-Übertragung abschließen.');
      return false;
    }
    const remote = await api(`/boards/${boardId}/live`);
    if (remote?.status === 'active') {
      const choice = await chooseSavedLeg(remote);
      if (choice === 'resume') {
        await resumeLiveScoring(boardId, remote);
      } else if (choice === 'overwrite') {
        if (!window.confirm('Bist du sicher, dass du den gespeicherten Spielstand überschreiben möchtest?\n\nDie Würfe des laufenden Legs gehen dabei verloren. Bereits übernommene Legs bleiben erhalten.\n\nOK = Überschreiben\nAbbrechen = Spielstand behalten')) return false;
        await discardSavedLeg(boardId, remote);
        return true;
      }
      return false;
    }
    if (Object.values(liveQueue).some(item => item.boardId === boardId)) {
      showToast(liveSyncError || 'Nicht übertragener Spielstand vorhanden. Bitte Verbindung und Board-Sperre prüfen.');
      return false;
    }
    return true;
  } catch (error) {
    showToast(`Scoring konnte nicht gestartet werden: ${error.message || 'Bitte die Verbindung prüfen.'}`, { duration: 7000 });
    return false;
  } finally { liveStartChecking = false; }
}

async function reconcileRestoredScoring() {
  if (!state.scoring) return;
  const boardId = state.scoring.boardId;
  const board = state.activeSession.boards.find(b => b.id === boardId);
  if (!board || !(await acquireBoardLock(board))) { state.scoring = null; state.activeBoardId = null; return; }
  const remote = await api(`/boards/${boardId}/live`);
  const local = state.scoring;
  if (remote && remote.runId === local.liveRunId && remote.status !== 'active') {
    state.scoring = null;
    clearScoringState();
    return;
  }
  if (remote?.status === 'active' && (remote.runId !== local.liveRunId || remote.revision > (local.liveRevision || 0))) {
    if (window.confirm('Auf dem Server liegt ein anderer oder neuerer Spielstand. Diesen fortsetzen?')) {
      await resumeLiveScoring(boardId, remote);
    } else { state.scoring = null; state.activeBoardId = null; }
    return;
  }
  // Local unconfirmed input remains local. Only the outbox contains confirmed visits.
  if (!local.liveRunId) queueLiveScoring();
}

function renderLive() {
  app.innerHTML = `<section class="panel live-toolbar"><h2>Live beobachten</h2>
    <div id="liveBoardChoices"></div>
    <div class="live-toolbar-actions"><button class="button secondary" type="button" id="refreshLive">Aktualisieren</button>
    <p class="compact-meta" id="liveViewStatus" role="status"></p></div></section>
    <section class="live-boards" id="liveBoardCards" aria-label="Live-Spielstände"></section>`;
  document.querySelector('#refreshLive').addEventListener('click', refreshLive);
  paintLive();
  void refreshLive();
}

function liveBoardLabel(row) {
  if (['Turnier','Quartalsturnier','Teams-Turnier'].includes(row.gameType) && row.players?.length) {
    const names = row.players.map(p => row.gameType === 'Teams-Turnier' ? p.name : abbreviateName(p.name));
    return [row.phase, names.join(' / ')].filter(Boolean).join(' ');
  }
  const modes = { 'Straight IN': 'SI', 'Double IN': 'DI', 'Master IN': 'MI',
    'Straight OUT': 'SO', 'Double OUT': 'DO', 'Master OUT': 'MO' };
  return `Board ${row.boardNumber} · ${row.gameMode} · ${modes[row.checkinMode] || 'SI'}/${modes[row.finishMode] || 'DO'}${['Turnier','Quartalsturnier','Teams-Turnier'].includes(row.gameType) ? ' · Turnier' : ''}`;
}

function liveVisitDetails(visit) {
  if (!Array.isArray(visit.darts)) return '';
  const count = Math.max(1, Math.min(3, Number(visit.usedDarts) || 3));
  return `(${Array.from({ length: count }, (_, index) =>
    visit.kinds?.[index] === 'MISS' || Number(visit.darts[index]) === 0
      ? 'Miss' : String(visit.darts[index] ?? '–')).join('/')})`;
}

function paintLive() {
  if (state.tab !== 'live') return;
  const choices = document.querySelector('#liveBoardChoices');
  const cards = document.querySelector('#liveBoardCards');
  if (!choices || !cards) return;
  const visibleRows = liveRows.filter(row => row.gameType !== 'Test' || state.settings.developmentMode);
  choices.innerHTML = visibleRows.map(row => `<label class="live-board-choice"><input type="checkbox" data-watch-board="${row.boardId}"
    ${liveSelection.has(row.boardId) ? 'checked' : ''}> ${escapeHtml(liveBoardLabel(row))}${row.gameType === 'Test' ? ' <strong class="live-test-label">Test</strong>' : ''}</label>`).join('');
  choices.querySelectorAll('[data-watch-board]').forEach(input => input.addEventListener('change', () => {
    liveSelectionChanged = true;
    if (input.checked) liveSelection.add(Number(input.dataset.watchBoard)); else liveSelection.delete(Number(input.dataset.watchBoard));
    paintLive();
  }));
  document.querySelector('#liveViewStatus').textContent = liveViewError || (liveLastRefresh
    ? `Zuletzt abgerufen: ${liveLastRefresh.toLocaleTimeString('de-DE')}` : 'Live-Stände werden geladen …');
  cards.innerHTML = visibleRows.filter(row => liveSelection.has(row.boardId)).map(row => {
    if (row.legScore) return `<article class="panel live-board"><header>
      <h3>Board ${row.boardNumber} · ${escapeHtml(row.phase)} · Best of ${row.bestOf} Legs</h3>
      <p class="live-age">${row.status==='done'?'Endstand':'Legstand'} · ${row.legScore.join(' : ')}</p></header>
      <div class="live-players">${row.players.map((p,i)=>`<div class="live-player">
        <h4>${escapeHtml(p.name)}${p.memberId===row.winnerMemberId?' 🏅':''}</h4>
        <strong class="live-remaining">${row.legScore[i]}</strong></div>`).join('')}</div></article>`;
    const stale = Date.now() - new Date(row.updatedAt).getTime() > 45000;
    const winner = row.players.find(p => p.memberId === row.winnerMemberId);
    return `<article class="panel live-board"><header><h3>Board ${row.boardNumber} · Spielrunde ${row.roundNumber} · ${row.legNumber}. Leg</h3>
      <p class="live-age">${row.status === 'finished' ? 'Leg gespeichert' : winner ? 'Leg gewonnen · Übernahme ausstehend' : stale ? 'Keine aktuelle Übertragung' : 'Live'}
      · Stand ${new Date(row.updatedAt).toLocaleTimeString('de-DE')}</p></header>
      ${winner ? `<div class="live-winner">🏅 ${escapeHtml(winner.name)} hat gewonnen</div>` : ''}
      <div class="live-players">${row.players.map(p => `<div class="live-player ${p.memberId === row.currentMemberId ? 'is-current' : ''}">
        <h4 title="${escapeHtml(p.name)}"><span class="live-name-full">${escapeHtml(p.name)}</span><span class="live-name-short">${escapeHtml(p.roster?.length ? p.name : abbreviateName(p.name))}</span><small title="${escapeHtml(p.currentThrower?.name || '')}">${p.currentThrower ? escapeHtml(abbreviateName(p.currentThrower.name)) : p.memberId === row.currentMemberId ? 'am Wurf' : '&nbsp;'}</small></h4>
        <strong class="live-remaining">${p.remaining}</strong><div>${p.darts} Darts · Ø ${escapeHtml(formatLegAverage(p.average) || '–')}</div>
        <div class="live-visits">${[...p.visits].reverse().map(v => `<div class="live-visit"><span>${v.before !== undefined ? `<s>${v.before}</s> | ` : ''}<b>${v.total}</b></span><small>${escapeHtml(liveVisitDetails(v))}${v.bust ? ' BUST' : ''}</small><strong>${v.remaining}</strong></div>`).join('')}</div></div>`).join('')}</div></article>`;
  }).join('') || `<div class="empty-state">${visibleRows.length ? 'Wähle mindestens ein Board aus.' : 'Aktuell werden keine Spiele übertragen. Starte das Scoring oder speichere ein Turnierergebnis.'}</div>`;
}

function followTransferredMatches(previousRows, nextRows, selection) {
  const destinations = new Map(nextRows.filter(row => row.tournamentMatchId)
    .map(row => [`${row.sessionId}:${row.tournamentMatchId}`, row.boardId]));
  const moved = previousRows.filter(row => row.tournamentMatchId && selection.has(row.boardId))
    .map(row => ({from: row.boardId, to: destinations.get(`${row.sessionId}:${row.tournamentMatchId}`)}))
    .filter(({from,to}) => to !== undefined && to !== from);
  const updated = new Set(selection);
  moved.forEach(({from}) => updated.delete(from));
  moved.forEach(({to}) => updated.add(to));
  return updated;
}

async function refreshLive() {
  if (liveLoading || state.tab !== 'live') return;
  liveLoading = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const nextRows = await api('/live', { signal: controller.signal });
    liveSelection = liveSelectionChanged ? followTransferredMatches(liveRows, nextRows, liveSelection) : new Set(nextRows.map(row => row.boardId));
    liveRows = nextRows;
    liveViewError = '';
    liveLastRefresh = new Date();
  } catch { liveViewError = 'Verbindung unterbrochen – die angezeigten Stände sind möglicherweise veraltet.'; }
  finally { clearTimeout(timeout); liveLoading = false; paintLive(); }
}

let takeoverPrompt=null;
function closeTakeoverPrompt(){
 if(!takeoverPrompt)return;
 takeoverPrompt.close();takeoverPrompt.remove();takeoverPrompt=null;
}
function showTakeoverPrompt(match,plan){
 const request=match?.takeoverRequest;
 if(!request||request.status==='denied'||request.status==='cancelled'||Date.now()>=request.expiresAt){closeTakeoverPrompt();return;}
 if(request.status==='approved'){
  if(takeoverPrompt&&takeoverPrompt.dataset.requestId===request.id){
   takeoverPrompt.querySelector('[data-takeover-message]').textContent='Übernahme freigegeben. Das andere Board übernimmt den Spielstand.';
   takeoverPrompt.querySelectorAll('button').forEach(button=>button.disabled=true);
  }
  return;
 }
 if(request.status!=='pending')return;
 if(takeoverPrompt?.dataset.requestId===request.id){
  takeoverPrompt.querySelector('[data-takeover-time]').textContent=`Noch ${Math.max(1,Math.ceil((request.expiresAt-Date.now())/1000))} s Zeit für einen Widerspruch.`;return;
 }
 closeTakeoverPrompt();
 const dialog=document.createElement('dialog');dialog.className='takeover-request-banner';dialog.dataset.requestId=request.id;
 dialog.innerHTML=`<strong data-takeover-message>${escapeHtml(tournamentBoardName(request.targetBoardId))} möchte dieses Spiel übernehmen.</strong><p data-takeover-time>Noch ${Math.max(1,Math.ceil((request.expiresAt-Date.now())/1000))} s Zeit für einen Widerspruch.</p><div class="takeover-request-actions"><button type="button" class="button secondary" data-takeover-response="denied">Widersprechen</button><button type="button" class="button" data-takeover-response="approved">Übernahme erlauben</button></div>`;
 let answering=false;
 const respond=async response=>{
  if(answering)return;answering=true;dialog.querySelectorAll('button').forEach(button=>button.disabled=true);
  try{
   if(response==='approved'){
    await flushLiveQueue();
    if(Object.values(liveQueue).some(item=>item.boardId===request.sourceBoardId&&!item.blocked))throw new Error('Bitte warte, bis die letzten Würfe synchronisiert sind.');
   }
   await api(`/sessions/${state.activeSession.id}/tournament`,{method:'PUT',body:JSON.stringify({action:'respondTakeover',matchId:match.id,boardId:request.sourceBoardId,requestId:request.id,response,revision:plan.revision,clientId:boardClientId()})});
   if(response==='denied'){closeTakeoverPrompt();showToast('Übernahme abgelehnt. Das Spiel kann fortgesetzt werden.');}
   else{dialog.querySelector('[data-takeover-message]').textContent='Übernahme freigegeben. Das andere Board übernimmt den Spielstand.';dialog.querySelector('[data-takeover-time]').textContent='';}
  }catch(error){showToast(error.message);answering=false;dialog.querySelectorAll('button').forEach(button=>button.disabled=false);}
 };
 dialog.querySelectorAll('[data-takeover-response]').forEach(button=>button.onclick=()=>respond(button.dataset.takeoverResponse));
 dialog.addEventListener('cancel',event=>{event.preventDefault();void respond('denied');});
 document.body.appendChild(dialog);takeoverPrompt=dialog;dialog.showModal();
}

let tournamentRefreshPending=false;
async function refreshTournamentBoardStatus(){
  const session=state.activeSession,scoring=state.scoring,boardId=state.activeBoardId;
  if(!session?.tournament||!boardId||state.tab!=='boards'){closeTakeoverPrompt();return;}
  if(tournamentRefreshPending)return;
  if(!scoring&&(state.tab!=='boards'||tournamentBoardActionBusy))return;
  if(scoring&&(!scoring.tournamentMatchId||scoring.transferredToBoardId))return;
  tournamentRefreshPending=true;
  try {
    const plan=await api(`/sessions/${session.id}/tournament`);
    if(state.activeSession!==session||state.scoring!==scoring||state.activeBoardId!==boardId)return;
    if(scoring){
      const match=plan?.matches.find(m=>m.id===scoring.tournamentMatchId);
      if(match&&match.boardId!==scoring.boardId){
        closeTakeoverPrompt();
        scoring.transferredToBoardId=match.boardId;
        for(const [key,item] of Object.entries(liveQueue))if(item.boardId===boardId&&item.runId===scoring.liveRunId)delete liveQueue[key];
        storeLiveQueue();persistScoringState();render();
      }else showTakeoverPrompt(match,plan);
      return;
    }
    showTakeoverPrompt(plan?.matches.find(m=>m.status==='active'&&m.boardId===boardId),plan);
    if(plan?.revision!==session.tournament.revision&&!tournamentBoardActionBusy){
      const selected=state.tournamentBoardSelection?.[tournamentBoardKey(boardId)];
      if(selected&&state.tournamentManualDrafts?.[`${session.id}:${selected.matchId}`]?.dirty){
        // Keep the draft and input focus unless the selected game's availability changes.
        const match=session.tournament.matches.find(m=>m.id===selected.matchId);
        if(!match||!plan)return;
        const previous=busyTournamentParticipants(match,boardId,session.tournament);
        const current=busyTournamentParticipants(match,boardId,plan);
        if(JSON.stringify(previous)===JSON.stringify(current))return;
        session.tournament=plan;
        render();
        return;
      }
      const fresh=await api(`/sessions/${session.id}`);
      if(state.activeSession===session&&!state.scoring&&!tournamentBoardActionBusy&&state.activeBoardId===boardId){setActiveSession(fresh);render();}
    }
  }catch{ /* The next polling cycle will retry. */ }
  finally{tournamentRefreshPending=false;}
}

function initLive() {
  setInterval(() => { void flushLiveQueue(); if (state.tab === 'live') void refreshLive(); else void refreshTournamentBoardStatus(); }, 3000);
  window.addEventListener('online', () => { void flushLiveQueue(); void refreshLive(); });
}
