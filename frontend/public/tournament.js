function tournamentBestOfOptions(wins) {
 return Array.from({length:20},(_,i)=>`<option value="${i+1}" ${i+1===wins?'selected':''}>Best of ${2*i+1} Legs</option>`).join('');
}
function isTeamGame(type) { return ['Team-Spiel','Teams-Turnier'].includes(type); }
function isTournament(type=state.activeSession?.gameType) { return ['Turnier','Quartalsturnier','Teams-Turnier'].includes(type); }
function tournamentOptions(n) {
 const list=[];for(let groups=1;groups<=Math.floor(n/3);groups++)for(let slots=2;slots<=n;slots*=2)if(slots%groups===0&&slots/groups<=Math.floor(n/groups))list.push({groups,slots});return list;
}
function tournamentName(id) { return state.activeSession.players.find(p=>p.id===id)?.name || 'Noch offen'; }
function tournamentRoundName(slots) { return ({2:'Finale',4:'Halbfinale',8:'Viertelfinale',16:'Achtelfinale'})[slots] || `Runde der ${slots}`; }
function tournamentMatchLabel(m) { if(m.thirdPlace)return 'Spiel um Platz 3'; return m.phase==='group'?`Spiel ${m.id.slice(1)}`:`${tournamentRoundName(state.activeSession.tournament.config.koSlots/(2**m.round))} ${Number(m.id.split('-')[1])+1}`; }
function tournamentSource(source) { return source.winner?`${source.loser?'Verlierer':'Sieger'} ${tournamentMatchLabel(state.activeSession.tournament.matches.find(m=>m.id===source.winner))}`:`${source.rank+1}. Gruppe ${source.group+1}`; }
function tournamentPanel() {
 if(!isTournament())return '';
 const t=state.activeSession.tournament,n=state.activeSession.players.length;
 const options=tournamentOptions(n),locked=state.activeSession.closed||t?.matches.some(m=>m.status!=='pending');
 const koLocked=state.activeSession.closed||t?.matches.some(m=>m.phase==='ko'&&m.status!=='pending');
 const groupCount=t?.config.groupCount||options.filter(o=>o.groups<=state.activeSession.boards.length).at(-1)?.groups||1;
 const koSlots=t?.config.koSlots||options.find(o=>o.groups===groupCount)?.slots||2;
 return `<section class="panel tournament-panel"><h2>Turnierplan</h2>${t&&!locked?'<button type="button" class="button secondary" id="tReset">Plan zurücksetzen / Teilnehmer ändern</button>':''}
 ${!options.length?'<p>Bitte mindestens drei Teilnehmer speichern.</p>':`
 <form id="tournamentConfig"><div class="tournament-settings">
 <label>Gruppen<select id="tGroupCount" ${locked?'disabled':''}>${[...new Set(options.map(o=>o.groups))].map(g=>`<option ${g===groupCount?'selected':''}>${g}</option>`).join('')}</select></label>
 <div><label>KO-Start<select id="tKoSlots" ${koLocked?'disabled':''}>${options.filter(o=>o.groups===groupCount).map(o=>`<option value="${o.slots}" ${o.slots===koSlots?'selected':''}>${tournamentRoundName(o.slots)} (${o.slots})</option>`).join('')}</select></label>
</div>
 <label>Gruppenphase<select id="tGroupLegs" ${locked?'disabled':''}>${tournamentBestOfOptions(t?.config.groupLegs||2)}</select></label>
 <div id="tKoLegs">${tournamentLegInputs(koSlots,t?.config.koLegs,state.activeSession.closed,t?.config.thirdPlace)}</div></div>
 <label class="third-place-option"><input id="tFreeBoards" type="checkbox" ${t?.config.freeBoards?'checked':''} ${state.activeSession.closed?'disabled':''}> Freie Boardwahl</label>
 ${state.activeSession.closed?'':`<button class="button" type="submit">${t?'Gruppen / Spielplan übernehmen':'Gruppen zufällig erstellen'}</button> ${t&&!locked?'<button class="button secondary" id="tShuffle" type="button">Neu auslosen</button>':''}`}

 </form>`}
 ${t?`<div class="tournament-groups">${t.groups.map((ids,g)=>`<section><div class="tournament-group-roster"><h3>Gruppe ${g+1}</h3>
 ${!locked?ids.map(id=>`<label class="tournament-assignment">${escapeHtml(tournamentName(id))}<select data-t-group="${id}">${t.groups.map((_,i)=>`<option value="${i}" ${i===g?'selected':''}>Gruppe ${i+1}</option>`).join('')}</select></label>`).join(''):''}
 </div><table><thead><tr><th>Platz</th><th>Name</th><th>Punkte</th><th>Legs</th></tr></thead><tbody>${t.tables[g].map(r=>`<tr><td>${r.rank}${r.tied?' *':''}</td><td>${escapeHtml(tournamentName(r.id))}</td><td>${r.points}</td><td>${r.for}:${r.against}</td></tr>`).join('')}</tbody></table>
 ${t.tables[g].some(r=>r.tied)?`<p>Gleichstand auch nach direktem Vergleich. Platzierung noch offen.</p>${!state.activeSession.closed?`<button class="button secondary" data-t-tie="${g}">Entscheidung eintragen</button>`:''}`:''}</section>`).join('')}</div>
 <h3>Gruppenspiele</h3>${tournamentMatchList(t.matches.filter(m=>m.phase==='group'))}
 <h3>KO-Spielplan</h3><div class="tournament-bracket">${Array.from({length:Math.log2(t.config.koSlots)},(_,r)=>`<section><h4>${tournamentRoundName(t.config.koSlots/(2**r))}</h4>${tournamentMatchList(t.matches.filter(m=>m.phase==='ko'&&m.round===r&&!m.thirdPlace))}${r===Math.log2(t.config.koSlots)-1&&t.config.thirdPlace?'<h4>Spiel um Platz 3</h4>'+tournamentMatchList(t.matches.filter(m=>m.thirdPlace)):''}</section>`).join('')}</div>`:''}</section>`;
}
function tournamentLegInputs(slots,values=[],locked=false,thirdPlace=false){
 const ko=state.activeSession.tournament?.matches.filter(m=>m.phase==='ko')||[];
 const thirdLocked=locked||slots<4||ko.some(m=>m.thirdPlace?m.status!=='pending':m.round===Math.log2(slots)-1&&m.status==='done');
 return Array.from({length:Math.log2(slots)},(_,r)=>{
  const roundLocked=locked||ko.some(m=>m.round===r&&m.status!=='pending');
  const size=slots/(2**r);
  const field=`<label>${tournamentRoundName(size)}<select data-t-ko-leg ${roundLocked?'disabled':''}>${tournamentBestOfOptions(values?.[r]||3)}</select></label>`;
  if(size!==2)return field;
  return `<div class="tournament-final-row">
   <label class="third-place-option"><input id="tThird" type="checkbox" ${thirdPlace&&slots>=4?'checked':''} ${thirdLocked?'disabled':''}> Spiel um Platz 3</label>
   ${field}
  </div>`;
 }).join('');
}
function tournamentMatchList(matches,play=false){return `<div class="tournament-matches">${matches.map((m,i)=>`<article class="tournament-match"><div><strong>${m.phase==='group'?`Gruppe ${m.group+1} · `:''}${tournamentMatchLabel(m)}</strong> · ${m.status==='done'?'Beendet':m.status==='active'?'Läuft':play&&i===0?'Nächstes Spiel':'Geplant'}<p>${m.players.map((id,j)=>escapeHtml(id?tournamentName(id):tournamentSource(m.sources[j]))).join(' – ')}</p><small>${m.wins.join(':')} · Best of ${m.legsToWin*2-1} Legs</small></div>
 <div>${state.activeSession.tournament.config.freeBoards?`<span class="compact-meta">${m.boardId?tournamentBoardName(m.boardId):'Freie Boardwahl'}</span>`:`<label>Board<select data-t-board="${m.id}" ${m.status!=='pending'||state.activeSession.closed?'disabled':''}>${state.activeSession.boards.map(b=>`<option value="${b.id}" ${b.id===m.boardId?'selected':''}>Board ${b.boardNumber}</option>`).join('')}</select></label>`}
 ${play&&m.status!=='done'&&m.players.every(Boolean)&&!(m.phase==='ko'&&state.activeSession.tournament.matches.some(x=>x.phase==='group'&&x.status!=='done'))&&!state.activeSession.closed?`${m.status==='pending'?`<label>Ausbullen gewonnen<select data-t-bull="${m.id}"><option value="">Bitte auswählen</option>${m.players.map(id=>`<option value="${id}">${escapeHtml(tournamentName(id))}</option>`).join('')}</select></label>`:''}<button type="button" class="button" data-t-play="${m.id}">${m.status==='active'?'Scoring fortsetzen':'Spiel starten'}</button>`:''}</div></article>`).join('')}</div>`;}
function tournamentBoardName(boardId){return `Board ${state.activeSession.boards.find(b=>b.id===boardId)?.boardNumber??boardId}`;}
async function tournamentChange(payload, scoringAction=false){
 const t=state.activeSession.tournament;
 const expectedMatch=scoringAction?t?.matches.find(m=>m.id===payload.matchId):undefined;
 return api(`/sessions/${state.activeSession.id}/tournament`,{method:'PUT',body:JSON.stringify({...payload,expectedMatch,revision:t?.revision,clientId:boardClientId()})});
}
let tournamentBoardActionBusy=false;
function attachTournamentHandlers(){
 const protect=fn=>async e=>{try{await fn(e);}catch(error){showToast(error.message);}};
 document.querySelector('#tReset')?.addEventListener('click',protect(async()=>{if(!window.confirm('Turnierplan zurücksetzen? Die Teilnehmer bleiben erhalten.'))return;await tournamentChange({action:'reset'});await loadSession(state.activeSession.id);render();}));
 document.querySelectorAll('[data-t-tie]').forEach(e=>e.addEventListener('click',protect(async()=>{const group=Number(e.dataset.tTie);const rows=state.activeSession.tournament.tables[group];const text=window.prompt('Nach sportlicher Entscheidung die Reihenfolge der Nummern eingeben, durch Komma getrennt. Nur gleichplatzierte Teilnehmer dürfen wechseln.\n'+rows.map((r,i)=>`${i+1}: ${tournamentName(r.id)}`).join('\n'),rows.map((r,i)=>i+1).join(','));if(text===null)return;const order=text.split(',').map(s=>rows[Number(s.trim())-1]?.id);await tournamentChange({action:'tie',group,order});await loadSession(state.activeSession.id);render();})));
 const count=document.querySelector('#tGroupCount'),slots=document.querySelector('#tKoSlots');
 const updateLegInputs=()=>{
  const third=document.querySelector('#tThird')?.checked;
  const depth=Math.log2(Number(slots.value));
  const previous=[...document.querySelectorAll('[data-t-ko-leg]')].map(e=>Number(e.value));
  const values=Array.from({length:depth},(_,r)=>previous[previous.length-depth+r]);
  document.querySelector('#tKoLegs').innerHTML=tournamentLegInputs(Number(slots.value),values,slots.disabled,third);
 };
 count?.addEventListener('change',()=>{slots.innerHTML=tournamentOptions(state.activeSession.players.length).filter(o=>o.groups===Number(count.value)).map(o=>`<option value="${o.slots}">${tournamentRoundName(o.slots)} (${o.slots})</option>`).join('');updateLegInputs();});
 slots?.addEventListener('change',()=>{updateLegInputs();});
 const configure=async random=>{
  const config={freeBoards:document.querySelector('#tFreeBoards').checked,thirdPlace:document.querySelector('#tThird').checked,groupCount:Number(count.value),koSlots:Number(slots.value),groupLegs:Number(document.querySelector('#tGroupLegs').value),koLegs:[...document.querySelectorAll('[data-t-ko-leg]')].map(e=>Number(e.value))};
  if(count.disabled)config.groups=state.activeSession.tournament.groups;
  else if(!random&&state.activeSession.tournament&&config.groupCount===state.activeSession.tournament.groups.length){config.groups=Array.from({length:config.groupCount},()=>[]);document.querySelectorAll('[data-t-group]').forEach(e=>config.groups[Number(e.value)].push(Number(e.dataset.tGroup)));}
  const anchor = '#tournamentConfig button[type="submit"]';
  const top = document.querySelector(anchor)?.getBoundingClientRect().top;
  await tournamentChange({action:count.disabled?'settings':'configure',config});
  await loadSession(state.activeSession.id);
  render();
  const button = document.querySelector(anchor);
  if (button && top != null) {
   window.scrollBy({top:button.getBoundingClientRect().top-top,behavior:'instant'});
  }
 };
 document.querySelector('#tournamentConfig')?.addEventListener('submit',protect(async e=>{e.preventDefault();await configure(false);}));
 document.querySelector('#tShuffle')?.addEventListener('click',protect(()=>configure(true)));
 document.querySelectorAll('[data-t-board]').forEach(e=>e.addEventListener('change',protect(async()=>{const session=state.activeSession;
  const match=session.tournament.matches.find(m=>m.id===e.dataset.tBoard);
  e.disabled=true;
  try {
   const updated=await tournamentChange({action:'move',matchId:match.id,boardId:Number(e.value)});
   if(state.activeSession===session)session.tournament=updated;
  }catch(error){e.value=String(match.boardId);throw error;}
  finally{e.disabled=false;}})));
 document.querySelectorAll('[data-t-play]').forEach(e=>e.addEventListener('click',protect(async()=>{
  const id=e.dataset.tPlay,boardId=state.activeBoardId;
  if(tournamentBoardActionBusy)return;
  let original=state.activeSession.tournament.matches.find(m=>m.id===id);
  let remote=original.status==='active'&&original.boardId!==boardId;
  const localMatch=original.boardId==null?{...original,boardId}:original;
  if(!remote&&tournamentManualDraft(localMatch).dirty){e.disabled=true;tournamentBoardActionBusy=true;try{await saveTournamentManual(localMatch);}finally{tournamentBoardActionBusy=false;if(e.isConnected)e.disabled=false;}return;}
  if(original.status==='done'||!discardTournamentManual(localMatch))return;
  e.disabled=true;tournamentBoardActionBusy=true;
  try {
   const fresh=await api(`/sessions/${state.activeSession.id}`);
   const latest=fresh.tournament.matches.find(m=>m.id===id);
   if(!latest||JSON.stringify(latest.players)!==JSON.stringify(original.players)||latest.legsToWin!==original.legsToWin){setActiveSession(fresh);render();throw new Error('Das Spiel wurde inzwischen geändert. Bitte erneut auswählen.');}
   setActiveSession(fresh);original=latest;remote=latest.status==='active'&&latest.boardId!==boardId;
   if(original.status==='done'){render();return;}
   if(remote&&!fresh.tournament.config.freeBoards){render();throw new Error('Dieses Spiel wurde einem anderen Board zugewiesen.');}
   if(remote){
    if(!window.confirm(`Dieses Spiel läuft bereits auf ${tournamentBoardName(original.boardId)}.\n\nÜbernahme anfragen? Das bisherige Board kann der Anfrage widersprechen.`))return;
    if(!(await requestTournamentTakeover(original,boardId)))return;
    await loadSession(state.activeSession.id);
    original=state.activeSession.tournament.matches.find(m=>m.id===id);
    const saved=await api(`/boards/${boardId}/live`);
    if(saved?.status==='active'){await resumeLiveScoring(boardId,saved);return;}
   }
   if(original.status==='active'){
    if(!(await checkLiveBeforeScoring(boardId)))return;
    state.activeSession.tournament=await tournamentChange({action:'sync',matchId:id,boardId},true);
    if(state.activeSession.tournament.matches.find(m=>m.id===id).status==='done'){render();return;}
   }
   await tournamentChange({action:'start',matchId:id,boardId,bullWinner:Number(document.querySelector(`[data-t-bull="${id}"]`)?.value)},true);
   await loadSession(state.activeSession.id);
   const m=state.activeSession.tournament.matches.find(m=>m.id===id);
   if(m.boardId!==boardId||m.status!=='active')throw new Error('Das Spiel wurde inzwischen auf einem anderen Board gestartet. Bitte aktualisieren.');
   const board=state.activeSession.boards.find(b=>b.id===boardId);state.boardDrafts[boardId]=getStoredRounds(board,true);
   const rounds=state.boardDrafts[boardId];
   if(!rounds[m.roundIndex]||!rounds[m.roundIndex].players.some(p=>m.players.includes(p.memberId))){rounds[m.roundIndex]={games:[1],players:m.players.map(memberId=>({memberId,stats:emptyGameStats(1)})),specialEvents:[]};}
   await startScoring(boardId,m);
  }finally{tournamentBoardActionBusy=false;if(e.isConnected)e.disabled=false;}
 })));
}
async function requestTournamentTakeover(match,boardId){
 const action={matchId:match.id,boardId,sourceBoardId:match.boardId};
 let plan=await tournamentChange({action:'requestTakeover',...action},true);
 const request=plan.matches.find(m=>m.id===match.id)?.takeoverRequest;
 if(!request)throw new Error('Die Übernahmeanfrage konnte nicht erstellt werden.');
 state.activeSession.tournament=plan;
 const dialog=document.createElement('dialog');dialog.className='saved-leg-dialog takeover-wait-dialog';
 dialog.innerHTML=`<h2>Übernahme angefragt</h2><p>${escapeHtml(tournamentBoardName(match.boardId))} kann der Übernahme widersprechen.</p><p data-takeover-wait role="status"></p><div class="saved-leg-actions"><button class="button secondary" type="button">Abbrechen</button></div>`;
 let cancelled=false;
 const cancel=()=>{cancelled=true;dialog.querySelector('button').disabled=true;};
 dialog.querySelector('button').onclick=cancel;
 dialog.addEventListener('cancel',event=>{event.preventDefault();cancel();});
 document.body.appendChild(dialog);dialog.showModal();
 const deadline=Date.now()+20000;
 try{
  while(true){
   if(cancelled){await tournamentChange({action:'cancelTakeover',...action,requestId:request.id},true);showToast('Übernahmeanfrage abgebrochen.');return false;}
   const current=plan.matches.find(m=>m.id===match.id),reply=current?.takeoverRequest;
   if(current?.status!=='active'||current.boardId!==match.boardId||reply?.id!==request.id){showToast('Das Spiel wurde inzwischen geändert.');return false;}
   if(reply.status==='denied'){showToast(`${tournamentBoardName(match.boardId)} hat der Übernahme widersprochen.`);return false;}
   if(reply.status==='cancelled')return false;
   if(reply.status==='approved'||Date.now()>=deadline){
    dialog.querySelector('button').disabled=true;
    await tournamentChange({action:'takeover',...action,requestId:request.id},true);
    return true;
   }
   dialog.querySelector('[data-takeover-wait]').textContent=`Warte auf Antwort · ${Math.max(1,Math.ceil((deadline-Date.now())/1000))} s`;
   await new Promise(resolve=>setTimeout(resolve,750));
   plan=await api(`/sessions/${state.activeSession.id}/tournament`);
   state.activeSession.tournament=plan;
  }
 }finally{dialog.close();dialog.remove();if(!state.scoring)render();}
}
function tournamentBoardKey(boardId) { return `${state.activeSession.id}:${boardId}`; }
function busyTournamentParticipants(match, boardId, plan = state.activeSession.tournament) {
 if(match.status !== 'pending') return [];
 const running = plan.matches.filter(m => m.status === 'active' && m.boardId !== boardId);
 return match.players.flatMap(id => {
  const game = running.find(m => m.players.includes(id));
  return game ? [`${tournamentName(id)} spielt auf ${tournamentBoardName(game.boardId)}`] : [];
 });
}
function selectTournamentBoardMatch(boardId, matchId, confirmChange = message => window.confirm(message)) {
 const key=tournamentBoardKey(boardId),previous=state.tournamentBoardSelection?.[key];
 const match=state.activeSession.tournament.matches.find(m=>m.id===matchId&&(state.activeSession.tournament.config.freeBoards||m.boardId===boardId));
 if(!match||busyTournamentParticipants(match,boardId).length||tournamentCorrectionLocked(match)||!match.players.every(Boolean))return false;
 const active=state.activeSession.tournament.matches.find(m=>m.boardId===boardId&&m.status==='active');
 if(previous?.matchId===matchId)return true;
 if((previous&&previous.matchId!==matchId)||(active&&active.id!==matchId)) {
  const message=active&&active.id!==matchId
   ? 'Auf diesem Board läuft bereits ein Spiel. Die bisherigen Ergebnisse bleiben erhalten. Ein anderes Spiel kann erst nach dessen Abschluss gestartet werden.\n\nTrotzdem ein anderes Spiel auswählen?'
   : 'Ein anderes Spiel auswählen?\n\nDie noch nicht gespeicherte Auswahl zum Ausbullen wird verworfen. Gespeicherte Ergebnisse bleiben erhalten.';
  const dirty=previous&&state.tournamentManualDrafts?.[`${state.activeSession.id}:${previous.matchId}`]?.dirty;
  if(!confirmChange(message+(dirty?'\n\nUngespeicherte manuelle Eingaben werden ebenfalls verworfen.':'')))return false;
  if(previous&&state.tournamentManualDrafts)delete state.tournamentManualDrafts[`${state.activeSession.id}:${previous.matchId}`];
 }
 state.tournamentBoardSelection||={};state.tournamentBoardSelection[key]={matchId,bullWinner:null};return true;
}
function tournamentBoardMatches(boardId) {
 const order=m=>m.status==='done'?3:m.status==='active'?0:m.players.every(Boolean)?1:2;
 return (state.activeSession.tournament?.matches||[]).filter(m=>state.activeSession.tournament.config.freeBoards||m.boardId===boardId).sort((a,b)=>order(a)-order(b));
}
function tournamentBoardCards(board) {
 const t=state.activeSession.tournament,matches=tournamentBoardMatches(board.id);
 const key=tournamentBoardKey(board.id);let selected=state.tournamentBoardSelection?.[key];
 if(selected&&!matches.some(m=>m.id===selected.matchId&&!tournamentCorrectionLocked(m))) { delete state.tournamentBoardSelection[key];selected=null; }
 const active=matches.find(m=>m.status==='active'&&m.boardId===board.id),groupsOpen=t?.matches.some(m=>m.phase==='group'&&m.status!=='done');
 const next=matches.find(m=>m.status==='pending'&&!busyTournamentParticipants(m,board.id).length&&m.players.every(Boolean)&&!(m.phase==='ko'&&groupsOpen));
 if(!matches.length)return '<p>Aktuell keine Spiele zugewiesen.</p>';
 const hint=state.activeSession.closed||matches.every(m=>m.status==='done')?'':'<p class="compact-meta">Eine Spielzeile antippen, anschließend den Gewinner des Ausbullens angeben.</p>';
 return `${hint}<div class="tournament-matches">${matches.map(m=>{
  const busy=busyTournamentParticipants(m,board.id);
  const blocked=busy.length>0;
  const chosen=!blocked&&selected?.matchId===m.id,remote=m.status!=='pending'&&m.boardId!==board.id,localMatch=m.boardId==null?{...m,boardId:board.id}:m,done=m.status==='done',ready=m.players.every(Boolean)&&!(m.phase==='ko'&&groupsOpen),otherActive=active&&active.id!==m.id;
  const info=`<span class="match-info"><strong>${m.phase==='group'?`Gruppe ${m.group+1} · `:''}${tournamentMatchLabel(m)}</strong> · ${done?'Beendet':m.status==='active'?`Läuft${t.config.freeBoards?' auf '+tournamentBoardName(m.boardId):''}`:blocked?'Belegt':m===next?'Nächstes Spiel':'Geplant'}${!state.activeSession.closed&&tournamentCorrectionLocked(m)?'<small class="compact-meta"> · Korrektur gesperrt: Folgespiel gestartet</small>':''}<span style="display:block">${m.players.map((id,j)=>escapeHtml(id?tournamentName(id):tournamentSource(m.sources[j]))).join(' – ')}</span><small>${m.wins.join(':')} · Best of ${m.legsToWin*2-1} Legs</small></span>`;
  if(blocked) return `<article class="tournament-match tournament-board-match is-blocked" aria-disabled="true">${info}
   <div class="tournament-busy-players">${busy.map(text=>`<span>${escapeHtml(text)}</span>`).join('')}</div></article>`;
  if(done&&(remote||state.activeSession.closed||tournamentCorrectionLocked(m))){
   return `<details class="round-card tournament-history">
    <summary class="round-card-header">
     <span><strong class="history-title">${m.phase==='group'?`Gruppe ${m.group+1} · `:''}${tournamentMatchLabel(m)} · ${m.wins.join(':')}</strong>
      <span class="compact-meta">${m.players.map(id=>escapeHtml(tournamentName(id))).join(' – ')} · Best of ${m.legsToWin*2-1} Legs${m.bullWinner?` · Ausbullen: ${escapeHtml(tournamentName(m.bullWinner))}`:''}</span>
     </span>
     <span class="compact-meta">Beendet · Schreibgeschützt${state.activeSession.closed?'':remote?' · '+tournamentBoardName(m.boardId):' · Folgespiel gestartet'}</span>
     <span class="history-toggle"><span class="history-open">Details anzeigen</span><span class="history-close">Details schließen</span></span>
    </summary>
    ${tournamentManualTable(m,true)}
   </details>`;
  }
  return `<article class="tournament-match tournament-board-match ${chosen?'is-selected':''} ${done?'is-completed':''}" ${!chosen&&ready&&!tournamentCorrectionLocked(m)&&!state.activeSession.closed?`data-t-select="${m.id}" role="button" tabindex="0" aria-label="${escapeHtml(m.players.map(tournamentName).join(' gegen '))} auswählen"`:''}>${info}
  ${tournamentCorrectionLocked(m)||state.activeSession.closed?'':`<div class="tournament-board-selection">${chosen?`${m.status==='pending'?`<label>Ausbullen gewonnen<select data-t-bull="${m.id}"><option value="">Bitte auswählen</option>${m.players.map(id=>`<option value="${id}" ${selected.bullWinner===id?'selected':''}>${escapeHtml(tournamentName(id))}</option>`).join('')}</select></label>`:`<span class="compact-meta">Ausbullen: ${escapeHtml(tournamentName(m.bullWinner))}</span>`}
  ${otherActive?'<span class="compact-meta">Bitte zuerst das laufende Spiel abschließen.</span>':''}<button type="button" class="button" data-t-play="${m.id}" ${otherActive||done||(m.status==='pending'&&!selected.bullWinner)?'disabled':''}>${remote?'Übernehmen':'Scoring'}</button>`:`${!ready?'<small>Wartet auf Ergebnisse der vorherigen Phase.</small>':''}`}</div>`}${chosen&&!remote&&!tournamentCorrectionLocked(m)&&!state.activeSession.closed?tournamentManualTable(localMatch):''}</article>`;
 }).join('')}</div>`;
}
function renderTournamentBoard(board){
 app.innerHTML=`<section class="panel tournament-board-header"><button class="button secondary" id="backToSessionButton">Zurück zur Board Übersicht</button><h2>Board ${board.boardNumber} · Turnier</h2><button class="button secondary" id="tRefresh">Spielplan aktualisieren</button></section>${tournamentBoardCards(board)}`;
 attachBoardPageHandlers(board.id);attachTournamentHandlers();attachTournamentManualHandlers(board);
 document.querySelectorAll('[data-t-select]').forEach(row=>{
  const select=()=>{if(selectTournamentBoardMatch(board.id,row.dataset.tSelect))renderTournamentBoard(board);};
  row.addEventListener('click',select);
  row.addEventListener('keydown',event=>{if(event.target===row&&(event.key==='Enter'||event.key===' ')){event.preventDefault();select();}});
 });
 document.querySelectorAll('[data-t-bull]').forEach(input=>input.addEventListener('change',()=>{
  const selected=state.tournamentBoardSelection?.[tournamentBoardKey(board.id)];if(!selected||selected.matchId!==input.dataset.tBull)return;
  selected.bullWinner=Number(input.value)||null;
  const otherActive=state.activeSession.tournament.matches.some(m=>m.boardId===board.id&&m.status==='active'&&m.id!==selected.matchId);
  document.querySelector(`[data-t-play="${selected.matchId}"]`).disabled=otherActive||!selected.bullWinner;
 }));
 document.querySelector('#tRefresh').addEventListener('click',async()=>{try{await loadSession(state.activeSession.id);render();}catch(e){showToast(e.message);}});
}

function tournamentResultName(session,id) { return session.players.find(p=>p.id===id)?.name || 'Noch offen'; }
function tournamentResultSource(t,s) {
 if(!s.winner)return `${s.rank+1}. Gruppe ${s.group+1}`;
 const m=t.matches.find(m=>m.id===s.winner);
 return `${s.loser?'Verlierer':'Sieger'} ${tournamentRoundName(t.config.koSlots/(2**m.round))} ${Number(m.id.split('-')[1])+1}`;
}
function tournamentTreeGraphic(session) {
 const t=session.tournament,depth=Math.log2(t.config.koSlots),cardWidth=228,gap=44,cardHeight=94,step=126;
 const width=(depth+1)*(cardWidth+gap)+20,height=Math.max(210,t.config.koSlots/2*step+70)+(t.config.thirdPlace?140:0);
 const color=key=>designColor(key),nodes=new Map();let lines='',cards='',heads='';
 const text=(x,y,value,size=14,fill=color('ink'),weight=500,max=29)=>`<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" ${String(value).length>max?`textLength="${cardWidth-44}" lengthAdjust="spacingAndGlyphs"`:''}>${escapeHtml(value)}</text>`;
 for(let r=0;r<depth;r++) {
  const x=10+r*(cardWidth+gap);
  heads+=text(x,25,tournamentRoundName(t.config.koSlots/(2**r)),17,color('club'),700);
  t.matches.filter(m=>m.phase==='ko'&&m.round===r).forEach((m,i)=>{
   const cy=m.thirdPlace?height-62:60+step*((i+.5)*(2**r));nodes.set(m.id,{x,cy});
   if(m.thirdPlace)heads+=text(x,cy-59,'Spiel um Platz 3',17,color('club'),700);
   if(r>0&&!m.thirdPlace)for(const source of m.sources){const p=nodes.get(source.winner);if(p)lines+=`<path d="M${p.x+cardWidth},${p.cy} H${x-gap/2} V${cy} H${x}"/>`;}
   cards+=`<g><title>${escapeHtml(m.players.map((id,j)=>id?tournamentResultName(session,id):tournamentResultSource(t,m.sources[j])).join(' – '))}</title><rect x="${x}" y="${cy-cardHeight/2}" width="${cardWidth}" height="${cardHeight}" rx="7" fill="${color('panel')}" stroke="${color('line')}"/>`;
   m.players.forEach((id,j)=>{
    const y=cy-cardHeight/2+24+j*35,won=m.winner===id&&id;
    if(won)cards+=`<rect x="${x+1}" y="${y-19}" width="${cardWidth-2}" height="34" rx="4" fill="${color('club-soft')}"/>`;
    cards+=text(x+9,y,id?tournamentResultName(session,id):tournamentResultSource(t,m.sources[j]),14,color('ink'),won?800:500);
    cards+=`<text x="${x+cardWidth-10}" y="${y}" text-anchor="end" font-size="17" font-weight="800" fill="${color('club')}">${m.status==='pending'?'–':m.wins[j]}</text>`;
   });
   cards+=text(x+9,cy+cardHeight/2-5,`Best of ${m.legsToWin*2-1} Legs`,10,color('muted'))+'</g>';
  });
 }
 const final=t.matches.find(m=>m.phase==='ko'&&m.round===depth-1&&!m.thirdPlace),p=nodes.get(final.id),x=10+depth*(cardWidth+gap);
 heads+=text(x,25,'Turniersieger',17,color('club'),700);
 lines+=`<path d="M${p.x+cardWidth},${p.cy} H${x}"/>`;
 cards+=`<rect x="${x}" y="${p.cy-29}" width="${cardWidth}" height="58" rx="7" fill="${color('club-soft')}" stroke="${color('gold')}" stroke-width="2"/>`+text(x+10,p.cy+5,final.winner?tournamentResultName(session,final.winner):'Noch offen',16,color('club'),800);
 const bronze=t.matches.find(m=>m.thirdPlace);
 const thirdPlaces=t.config.thirdPlace ? [bronze?.winner] : t.matches
  .filter(m=>m.phase==='ko' && m.round===depth-2 && m.winner)
  .map(m=>m.players.find(id=>id!==m.winner));
 const podium=[final.winner,final.winner&&final.players.find(id=>id!==final.winner),...thirdPlaces];
 let bottom=height;
 podium.forEach((id,i)=>{
  if(!id)return;
  const rank=Math.min(i+1,3);
  const cy=p.cy+64+i*44;
  const [fill,stroke]=[['#ffd565','#a16b05'],['#e1e6ed','#738094'],['#eba46d','#934820']][rank-1];
  cards+=`<g transform="translate(${x+19},${cy})">
   <path d="M-14 -20H-4L7 -3H-3Z" fill="#3264a8"/><path d="M14 -20H4L-7 -3H3Z" fill="#c73a46"/>
   <circle cy="3" r="13" fill="${fill}" stroke="${stroke}" stroke-width="2"/>
   <circle cy="3" r="10" fill="none" stroke="${stroke}" stroke-opacity=".5"/>
   <text y="8" text-anchor="middle" font-size="14" font-weight="800" fill="#33241c">${rank}</text></g>`;
  cards+=text(x+42,cy+8,tournamentResultName(session,id),15,color('ink'),700,21);
  bottom=Math.max(bottom,cy+28);
 });
 return {width,height:bottom,body:`<g font-family="Arial,sans-serif">${heads}<g fill="none" stroke="${color('club')}" stroke-width="2">${lines}</g>${cards}</g>`};
}
function tournamentGroupResults(session) {
 const t=session.tournament;
 return `<div class="tournament-result-groups">${t.tables.map((rows,g)=>`<section class="panel"><h3>Gruppe ${g+1}</h3><div class="table-wrap"><table class="tournament-result-table"><thead><tr><th>Platz</th><th>${isTeamGame(session.gameType)?'Team':'Spieler'}</th><th>Siege</th><th>Legs</th><th>+/−</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${r.tied?'=':r.rank+'.'}</td><td>${escapeHtml(tournamentResultName(session,r.id))}${session.players.find(p=>p.id===r.id)?.roster?.length?`<small class="ranking-roster">${session.players.find(p=>p.id===r.id).roster.map(p=>escapeHtml(p.name)).join(' · ')}</small>`:''}</td><td>${r.points}</td><td>${r.for}:${r.against}</td><td>${r.for-r.against>0?'+':''}${r.for-r.against}</td></tr>`).join('')}</tbody></table></div><h4 class="tournament-results-subtitle">Ergebnisse</h4><div class="tournament-group-results">${t.matches.filter(m=>m.phase==='group'&&m.group===g).map(m=>`<div><span class="${m.winner===m.players[0]?'is-winner':''}">${escapeHtml(tournamentResultName(session,m.players[0]))}</span><strong>${m.status==='pending'?'– : –':m.wins.join(' : ')}</strong><span class="${m.winner===m.players[1]?'is-winner':''}">${escapeHtml(tournamentResultName(session,m.players[1]))}</span></div>`).join('')}</div></section>`).join('')}</div>`;
}
function tournamentResultTitle(session) {
 return session.gameType === 'Quartalsturnier' ? 'Quartalsturnier' : 'Turnierergebnisse';
}
function renderTournamentDayResults(ranking) {
 const session=ranking.tournamentSession;
 if(!session?.tournament)return '<div class="empty-state">Noch kein Turnierplan angelegt.</div>';
 const tree=tournamentTreeGraphic(session);
 return `<section class="ranking-strip"><div><h2>${tournamentResultTitle(session)} ${escapeHtml(ranking.label)}</h2><div class="compact-meta">${session.players.length} ${participantLabel(session)} · ${escapeHtml(session.gameMode)} · ${escapeHtml(session.checkinMode)} · ${escapeHtml(session.finishMode)}</div></div><button class="button secondary compact-button" data-share-ranking="day">Bild teilen</button></section><section class="panel"><h3>KO-Phase</h3><div class="tournament-tree-scroll" tabindex="0" role="region" aria-label="KO-Baum, horizontal scrollbar"><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="KO-Ergebnisse bis zum Turniersieger" viewBox="0 0 ${tree.width} ${tree.height}" style="width:100%;min-width:${Math.min(tree.width,1000)}px;display:block">${tree.body}</svg></div></section><h2 class="tournament-results-subtitle">Gruppenphase</h2>${tournamentGroupResults(session)}${renderSpecialEvents(ranking)}`;
}
async function shareTournamentResults(ranking) {
 const session=ranking.tournamentSession,t=session.tournament,tree=tournamentTreeGraphic(session);
 const width=Math.max(1100,tree.width),col=(width-60)/2;let body='',y=tree.height+150;
 const txt=(x,y,s,size=15)=>`<text x="${x}" y="${y}" font-family="Arial,sans-serif" font-size="${size}" fill="${designColor('ink')}">${escapeHtml(s)}</text>`;
 for(let g=0;g<t.groups.length;g+=2){let block=0;for(let j=g;j<Math.min(g+2,t.groups.length);j++){
  const x=20+(j%2)*(col+20),rows=t.tables[j];let yy=y;
  body+=txt(x,yy,`Gruppe ${j+1}`,22);yy+=12;
  const widths=[78,col-250,88,84];
  const tableRow=(cells,roster=[],header=false)=>{
   const h=34+roster.length*17;
   let left=x;
   cells.forEach((value,k)=>{
    const w=widths[k],cx=left+w/2;
    body+=`<rect x="${left}" y="${yy}" width="${w}" height="${h}" fill="${designColor(header?'club-soft':'panel')}" stroke="${designColor('line')}"/>`;
    const cellText=(label,yPos,size)=>{
     const fit=String(label).length*size*.58>w-12?` textLength="${w-12}" lengthAdjust="spacingAndGlyphs"`:'';
     return `<text x="${cx}" y="${yPos}" text-anchor="middle" font-family="Arial,sans-serif" font-size="${size}" font-weight="${header?700:400}" fill="${designColor('ink')}"${fit}>${escapeHtml(label)}</text>`;
    };
    body+=cellText(value,yy+(k===1?22:h/2+5),15);
    if(k===1)roster.forEach((member,index)=>{body+=cellText(member.name,yy+39+17*index,12);});
    left+=w;
   });
   yy+=h;
  };
  tableRow(['Platz',isTeamGame(session.gameType)?'Team':'Spieler','Siege','Legs'],[],true);
  for(const r of rows){
   tableRow([r.tied?'=':r.rank+'.',tournamentResultName(session,r.id),r.points,`${r.for}:${r.against}`],
    session.players.find(p=>p.id===r.id)?.roster||[]);
  }
  block=Math.max(block,yy-y);
 }y+=block+40;}
 const specialLines=rankingSpecialLines(ranking,false);
 const chips=chipsRankingRows(ranking);
 if(specialLines.length||chips.length){body+=txt(20,y,'Sonderwertungen',22);y+=30;for(const line of specialLines){body+=txt(20,y,line,15);y+=25;}y+=15;}
 if(chips.length){
  body+=txt(20,y,'Chips (26) · Top 3 des Abends',18);y+=27;
  chips.forEach((row,i)=>{body+=txt(20,y,`${i+1}. ${row.name} · ${row.count}x`);y+=24;});
 }
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${y+20}"><rect width="100%" height="100%" fill="${designColor('panel')}"/><rect width="100%" height="54" fill="${designColor('club-dark')}"/><text x="20" y="34" font-family="Arial,sans-serif" font-size="22" fill="${designColor('header-text')}">${escapeHtml(state.settings.clubName||'Mein Verein')} · ${escapeHtml(state.settings.departmentName||'Abteilung Darts')}</text>${txt(20,92,tournamentResultTitle(session)+' '+ranking.label,26)}<g transform="translate(0,110)">${tree.body}</g>${body}</svg>`;
 const img=await loadCanvasImage('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg));if(!img)throw new Error('Turnierbild konnte nicht erstellt werden.');
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=y+20;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
 const logo=await loadCanvasImage(clubLogoUrl());if(logo){const scale=Math.min(80/logo.width,42/logo.height);ctx.drawImage(logo,width-95,6,logo.width*scale,logo.height*scale);}
 const blob=await canvasBlob(canvas);if(!blob)throw new Error('Turnierbild konnte nicht erstellt werden.');const file=new File([blob],tournamentResultTitle(session)+'-'+dateOnly(session.playedOn)+'.png',{type:'image/png'});
 if(navigator.canShare?.({files:[file]})){await navigator.share({title:tournamentResultTitle(session),files:[file]});showToast('Turnierbild geteilt');}
 else{const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=file.name;link.click();URL.revokeObjectURL(url);showToast('Turnierbild heruntergeladen');}
}

function tournamentManualKey(m) { return `${state.activeSession.id}:${m.id}`; }
function tournamentManualDraft(m, readOnly=false) {
 state.tournamentManualDrafts||={};const key=tournamentManualKey(m);
 const board=state.activeSession.boards.find(b=>b.id===(m.boardId??state.activeBoardId))||{},scores=board.scores||[];
 const signature=boardScoreSignature(scores),specialSignature=JSON.stringify(board.specialEvents||[]);
 const sourceKey=JSON.stringify([m.boardId,m.roundIndex,m.players,m.legsToWin]);
 const cached=state.tournamentManualDrafts[key];
 // Scoring renders the board before saving, so a clean draft may still contain the previous leg.
 // Refresh it from persisted scores once loading completes, but never discard manual edits.
 if(readOnly||!cached||(!cached.dirty&&(cached.signature!==signature||cached.specialSignature!==specialSignature||cached.sourceKey!==sourceKey))) {
  const existing=Number.isInteger(m.roundIndex)?scores.filter(s=>s.roundNumber===m.roundIndex+1):[];
  const numbers=[...new Set(existing.map(s=>s.legNumber))].sort((a,b)=>a-b);
  const draft={dirty:false,sourceKey,specialSignature,specialEvents:(board.specialEvents||[]).filter(e=>e.roundNumber===m.roundIndex+1).map(e=>({...e,gameIndex:numbers.indexOf(e.legNumber)})),signature:boardScoreSignature(scores),legs:Array.from({length:m.legsToWin*2-1},(_,i)=>m.players.map(id=>{
   const s=existing.find(s=>s.legNumber===numbers[i]&&s.memberId===id);
   return {won:Boolean(s?.won),darts:s?.darts??'',average:s?.average??''};
  }))};
  if(readOnly)return draft;
  state.tournamentManualDrafts[key]=draft;
 }
 return state.tournamentManualDrafts[key];
}
function tournamentManualTable(m,readOnly=false) {
 const draft=tournamentManualDraft(m,readOnly),n=draft.legs.length;
 const tableHead=`<table class="round-table" data-leg-count="${n}" style="min-width:${330+n*240}px"><colgroup><col class="t-manual-name">${Array.from({length:n*3},()=>'<col>').join('')}<col class="t-manual-special"></colgroup><thead><tr><th rowspan="2">${participantLabel()}</th><th class="score-group" colspan="${n}">Gewonnen</th><th class="score-group darts-group" colspan="${n}">Darts</th><th class="score-group average-group" colspan="${n}">Average</th><th rowspan="2">Sonder-<br>wertungen</th></tr><tr>${[0,1,2].map(()=>Array.from({length:n},(_,i)=>`<th>${i+1}. Leg</th>`).join('')).join('')}</tr></thead>`;
 if(readOnly){
  const events=id=>draft.specialEvents.filter(e=>e.memberId===id).map(e=>{
   const name=e.eventType==='HIGH_FINISH'?`HF ${e.value}`:e.eventType==='CHIPS'?'Chips':e.eventType;
   return `<div>${e.gameIndex+1}. Leg · ${escapeHtml(name)}</div>`;
  }).join('')||'–';
  return `<div class="tournament-manual">
   <div class="table-wrap" tabindex="0">${tableHead}
   <tbody>${m.players.map((id,p)=>`<tr><td class="history-name">${escapeHtml(tournamentName(id))}</td>
    ${draft.legs.map(leg=>`<td class="win-column"><span role="img" aria-label="${leg[p].won?'Gewonnen':'Kein Sieg'}" class="history-win${leg[p].won?' won':''}"></span></td>`).join('')}
    ${draft.legs.map(leg=>`<td class="darts-column"><span class="score-input">${escapeHtml(leg[p].darts||'')}</span></td>`).join('')}
    ${draft.legs.map(leg=>`<td class="average-column"><span class="score-input">${leg[p].average===''?'':Number(leg[p].average).toFixed(1).replace('.',',')}</span></td>`).join('')}
    <td>${events(id)}</td></tr>`).join('')}</tbody></table></div></div>`;
 }
 return `<form class="tournament-manual" data-t-manual="${m.id}"><div class="table-wrap" data-scrollable-table>${tableHead}<tbody>${m.players.map((id,p)=>`<tr><th>${escapeHtml(tournamentName(id))}</th>${['won','darts','average'].map(field=>draft.legs.map((leg,i)=>`<td class="${field==='won'?'win-column':field==='darts'?'darts-column':'average-column'}"><input class="${field==='won'?'':'score-input'}" data-t-manual-field="${field}" data-leg="${i}" data-player="${p}" aria-label="${escapeHtml(tournamentName(id))}, ${i+1}. Leg, ${field==='won'?'Gewonnen':field==='darts'?'Darts':'Average'}" ${field==='won'?`type="checkbox" ${leg[p].won?'checked':''}`:`type="number" min="${field==='darts'?1:0}" ${field==='darts'?'step="1"':'max="180" step="0.1"'} inputmode="decimal" value="${escapeHtml(leg[p][field])}"`}></td>`).join('')).join('')}<td data-t-special-cell="${p}">${tournamentManualSpecialMenu(m,p)}</td></tr>`).join('')}</tbody></table></div><small class="compact-meta">Nur gespielte Legs ausfüllen. Den Sieger eines Legs kannst du durch erneutes Antippen wieder entfernen.</small></form>`;
}
function validateTournamentManual(m,legs) {
 const wins=[0,0];let gap=false,ended=false;
 for(const leg of legs){
  const filled=leg.some(s=>s.won||s.darts!==''||s.average!=='');
  if(!filled){gap=true;continue;}
  if(gap)throw new Error('Bitte die Legs der Reihe nach ausfüllen.');
  if(ended)throw new Error('Nach dem entscheidenden Leg dürfen keine weiteren Legs eingetragen werden.');
  if(leg.filter(s=>s.won).length!==1)throw new Error('Bitte für jedes ausgefüllte Leg genau einen Sieger auswählen.');
  for(const s of leg){if(s.darts!==''&&(!Number.isInteger(Number(s.darts))||Number(s.darts)<1))throw new Error('Darts müssen eine positive ganze Zahl sein.');if(s.average!==''&&(!Number.isFinite(Number(s.average))||Number(s.average)<0||Number(s.average)>180))throw new Error('Der Average muss zwischen 0 und 180 liegen.');}
  const winner=leg.findIndex(s=>s.won);wins[winner]++;ended=wins[winner]===m.legsToWin;
 }
 return wins;
}
function discardTournamentManual(m) {
 const draft=state.tournamentManualDrafts?.[tournamentManualKey(m)];
 if(draft?.dirty&&!window.confirm('Ungespeicherte manuelle Eingaben verwerfen?'))return false;
 if(draft)delete state.tournamentManualDrafts[tournamentManualKey(m)];return true;
}
async function saveTournamentManual(m) {
 const draft=tournamentManualDraft(m);validateTournamentManual(m,draft.legs);
 if(draft.specialEvents.some(e=>!draft.legs[e.gameIndex]?.some(s=>s.won)))throw new Error('Bitte für jedes Leg mit Sonderwertungen einen Sieger eintragen.');
 const live=await api(`/boards/${m.boardId}/live`);
 if(live?.status==='active')throw new Error('Auf diesem Board ist ein Scoring-Leg geöffnet. Bitte zuerst dort übernehmen oder abbrechen.');
 const fresh=await api(`/sessions/${state.activeSession.id}`),board=fresh.boards.find(b=>b.id===m.boardId);
 if(boardScoreSignature(board.scores||[])!==draft.signature)throw new Error('Die Board-Ergebnisse wurden inzwischen geändert. Bitte neu laden, bevor du manuell speicherst.');
 if(JSON.stringify(board.specialEvents||[])!==draft.specialSignature)throw new Error('Die Sonderwertungen wurden inzwischen geändert. Bitte aktualisieren.');
 if(fresh.tournament.revision!==state.activeSession.tournament.revision){
  const latest=fresh.tournament.matches.find(x=>x.id===m.id),previous=state.activeSession.tournament.matches.find(x=>x.id===m.id);
  if(JSON.stringify(latest)!==JSON.stringify(previous))throw new Error('Der Turnierplan wurde inzwischen geändert. Bitte aktualisieren.');
  state.activeSession.tournament=fresh.tournament;
 }
 if(m.status==='pending') {
  const bullWinner=state.tournamentBoardSelection?.[tournamentBoardKey(m.boardId)]?.bullWinner;
  if(!bullWinner)throw new Error('Bitte zuerst den Gewinner des Ausbullens auswählen.');
  const t=await tournamentChange({action:'start',matchId:m.id,boardId:m.boardId,bullWinner});state.activeSession.tournament=t;m=t.matches.find(x=>x.id===m.id);
 }
 await tournamentChange({action:'correct',matchId:m.id,legs:draft.legs,specialEvents:draft.specialEvents});
 delete state.tournamentManualDrafts[tournamentManualKey(m)];delete state.boardDrafts[m.boardId];
 await loadSession(state.activeSession.id);state.dayRanking=null;render();showToast('Ergebnisse und Turnierplan gespeichert');
}
function attachTournamentManualHandlers(board) {
 document.querySelectorAll('[data-t-manual]').forEach(form=>{
  const original=state.activeSession.tournament.matches.find(m=>m.id===form.dataset.tManual),m=original.boardId==null?{...original,boardId:board.id}:original,draft=tournamentManualDraft(m);
  attachSpecialMenus(form);
  form.addEventListener('click',event=>{const button=event.target.closest('[data-t-add-special],[data-t-remove-special]');if(!button)return;try{if(button.dataset.tRemoveSpecial!==undefined)draft.specialEvents.splice(Number(button.dataset.tRemoveSpecial),1);else{const type=button.dataset.tAddSpecial;let value=null;if(type==='HIGH_FINISH'){value=window.prompt('High Finish Punkte eingeben (101 bis 170):');if(value===null)return;}addTournamentManualSpecial(m,Number(button.dataset.player),Number(button.dataset.leg),type,value);}draft.dirty=true;refreshTournamentManualSpecials(form,m);updateTournamentAction(m);}catch(e){showToast(e.message);}});
  form.addEventListener('input',event=>{
   const input=event.target,field=input.dataset.tManualField;if(!field)return;
   const i=Number(input.dataset.leg),p=Number(input.dataset.player),leg=draft.legs[i];draft.dirty=true;updateTournamentAction(m);
   leg[p][field]=field==='won'?input.checked:input.value;
   if(field==='won'&&input.checked){leg[1-p].won=false;form.querySelector(`[data-t-manual-field="won"][data-leg="${i}"][data-player="${1-p}"]`).checked=false;}
   for(let j=0;j<2;j++)if(leg[j].won&&Number(leg[j].darts)>0&&(field==='won'||field==='darts')){
    leg[j].average=Number((Number(state.activeSession.scoreTarget||state.activeSession.gameMode)*3/Number(leg[j].darts)).toFixed(1));form.querySelector(`[data-t-manual-field="average"][data-leg="${i}"][data-player="${j}"]`).value=leg[j].average;
   }
   if(field==='won'){draft.specialEvents=draft.specialEvents.filter(e=>e.eventType!=='HIGH_FINISH'||draft.legs[e.gameIndex]?.[m.players.indexOf(e.memberId)]?.won);refreshTournamentManualSpecials(form,m);}
  });
  form.addEventListener('submit',event=>{event.preventDefault();document.querySelector(`[data-t-play="${m.id}"]`)?.click();});
 });
 const guard=event=>{const selected=state.tournamentBoardSelection?.[tournamentBoardKey(board.id)],m=state.activeSession.tournament.matches.find(m=>m.id===selected?.matchId);if(m&&!discardTournamentManual(m)){event.preventDefault();event.stopImmediatePropagation();}};
 for(const id of ['backToSessionButton','tRefresh'])document.querySelector('#'+id)?.addEventListener('click',guard,true);
}

function tournamentManualSpecialMenu(m,p) {
 const draft=tournamentManualDraft(m),id=m.players[p],events=draft.specialEvents.map((e,i)=>({...e,index:i})).filter(e=>e.memberId===id);
 return `<details class="special-menu"><summary aria-label="Sonderwertungen ${escapeHtml(tournamentName(id))}">•••${events.length?`<span class="event-badge">${events.length}</span>`:''}</summary><div class="special-menu-popover"><div class="special-menu-title">${escapeHtml(tournamentName(id))}</div>${draft.legs.map((leg,i)=>`<div class="special-menu-row"><span>${i+1}. Leg</span>${['180','171','HIGH_FINISH'].map(type=>`<button type="button" class="mini-action" data-t-add-special="${type}" data-player="${p}" data-leg="${i}" ${type==='HIGH_FINISH'&&!leg[p].won?'disabled':''}>${type==='HIGH_FINISH'?'High Finish':type}</button>`).join('')}</div>`).join('')}<div class="special-menu-existing">${events.map(e=>e.eventType==='CHIPS'?`<span class="special-event-chip">Chips · ${e.gameIndex+1}. Leg</span>`:`<button type="button" class="special-event-chip" data-t-remove-special="${e.index}">${e.eventType==='HIGH_FINISH'?'HF '+e.value:e.eventType} · ${e.gameIndex+1}. Leg ×</button>`).join('')}</div></div></details>`;
}
function refreshTournamentManualSpecials(form,m) {
 form.querySelectorAll('[data-t-special-cell]').forEach(cell=>{const open=cell.querySelector('details')?.open;cell.innerHTML=tournamentManualSpecialMenu(m,Number(cell.dataset.tSpecialCell));const menu=cell.querySelector('details');menu.addEventListener('toggle',()=>{if(menu.open){form.querySelectorAll('.special-menu[open]').forEach(other=>{if(other!==menu)other.open=false;});positionSpecialMenu(menu);}});if(open){menu.open=true;positionSpecialMenu(menu);}});
}
function addTournamentManualSpecial(m,p,i,type,value) {
 const draft=tournamentManualDraft(m),memberId=m.players[p];
 if(!draft.legs[i]||!memberId||!['180','171','HIGH_FINISH'].includes(type))throw new Error('Ungültige Sonderwertung.');
 const events=draft.specialEvents.filter(e=>e.gameIndex===i);
 if(type==='HIGH_FINISH'){
  if(!draft.legs[i][p].won)throw new Error('High Finish kann nur beim Gewinner eingetragen werden.');
  if(events.some(e=>e.eventType==='HIGH_FINISH'))throw new Error('Für dieses Leg ist bereits ein High Finish eingetragen.');
  value=Number(value);if(!Number.isInteger(value)||value<101||value>170)throw new Error('High Finish muss zwischen 101 und 170 Punkten liegen.');
 }else{
  const max=Number(state.activeSession.scoreTarget||state.activeSession.gameMode)===301?1:2;
  if(events.filter(e=>e.memberId===memberId&&['180','171'].includes(e.eventType)).length>=max)throw new Error(`Pro Spieler und Leg sind maximal ${max} Sonderwürfe (180/171) möglich.`);
 }
 draft.specialEvents.push({memberId,gameIndex:i,eventType:type,value:type==='HIGH_FINISH'?value:null});draft.dirty=true;
}

function tournamentCorrectionLocked(m) {
 const matches=state.activeSession.tournament.matches;
 return m.phase==='group'?matches.some(x=>x.phase==='ko'&&x.status!=='pending'):matches.some(x=>x.sources?.some(s=>s.winner===m.id)&&x.status!=='pending');
}
function updateTournamentAction(m) {
 const button=document.querySelector(`[data-t-play="${m.id}"]`);if(!button)return;
 const dirty=tournamentManualDraft(m).dirty;
 button.textContent=dirty?'Speichern':'Scoring';
 button.disabled=dirty?false:m.status==='done'||(m.status==='pending'&&!state.tournamentBoardSelection?.[tournamentBoardKey(m.boardId??state.activeBoardId)]?.bullWinner);
}
