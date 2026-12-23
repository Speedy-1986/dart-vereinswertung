const {pool,withTransaction}=require('./db');
const {correctMatch,correctionLocked}=require('./tournament-correction');
const {takeOverMatch,requestTakeover,respondToTakeover,cancelTakeover,authorizeTakeover}=require('./tournament-transfer');
const {isTournament,updateTournamentPlan,createTournament,refresh,fail}=require('./tournament-engine');
async function migrateTournament(){await pool.query(`CREATE TABLE IF NOT EXISTS tournaments(session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, data JSONB NOT NULL)`);}
async function getTournament(sessionId){const r=await pool.query('SELECT data FROM tournaments WHERE session_id=$1',[sessionId]);return r.rows[0]?refresh(r.rows[0].data):null;}
async function changeTournament(sessionId,payload){return withTransaction(async c=>{
 const s=(await c.query('SELECT game_type,closed_at,score_target FROM sessions WHERE id=$1 FOR UPDATE',[sessionId])).rows[0];
 if(!s||!isTournament(s.game_type))fail('Kein Turnierabend.');if(s.closed_at)fail('Der Abend ist abgeschlossen.');
 const old=(await c.query('SELECT data FROM tournaments WHERE session_id=$1',[sessionId])).rows[0]?.data;
 const current=old?.matches.find(m=>m.id===payload.matchId);
 const expected=payload.expectedMatch;
 const compatible=expected&&current&&['start','sync','requestTakeover'].includes(payload.action)&&
  ['boardId','roundIndex','status','bullWinner','legsToWin'].every(key=>(current[key]??null)===(expected[key]??null))&&
  JSON.stringify(current.players)===JSON.stringify(expected.players);
 if(payload.action==='start'&&current?.status==='active'&&payload.boardId!=null&&current.boardId!==payload.boardId)throw Object.assign(new Error('Dieses Spiel läuft bereits auf einem anderen Board. Bitte aktualisieren und übernehmen.'),{statusCode:409});
 const sameRequest=current?.takeoverRequest?.id===payload.requestId&&Boolean(payload.requestId)&&['respondTakeover','cancelTakeover','takeover'].includes(payload.action);
 if(old&&payload.revision!==old.revision&&!compatible&&!sameRequest)throw Object.assign(new Error('Der Spielplan wurde inzwischen geändert. Bitte neu laden.'),{statusCode:409});
 const boards=(await c.query('SELECT id FROM boards WHERE session_id=$1 ORDER BY board_number',[sessionId])).rows.map(b=>b.id);
 let t=old&&refresh(old);
 if(payload.action==='reset'){
  if(t?.matches.some(m=>m.status!=='pending'))fail('Ein begonnenes Turnier kann nicht zurückgesetzt werden.');
  await c.query('DELETE FROM tournaments WHERE session_id=$1',[sessionId]);return null;
 }
 if(payload.action==='tie'){
  const gi=payload.group,rows=t?.tables[gi],order=payload.order;
  if(!rows||!Array.isArray(order)||order.length!==rows.length||new Set(order).size!==rows.length||order.some(id=>!rows.some(r=>r.id===id))||rows.some(r=>r.remaining))fail('Ungültige Entscheidung bei Gleichstand.');
  for(let i=0;i<order.length;i++)for(let j=i+1;j<order.length;j++){const a=rows.find(r=>r.id===order[i]),b=rows.find(r=>r.id===order[j]);if(a.points<b.points||(a.points===b.points&&(a.for-a.against<b.for-b.against||(a.for-a.against===b.for-b.against&&a.direct<b.direct))))fail('Nur exakt gleichplatzierte Teilnehmer dürfen umgeordnet werden.');}
  if(t.tieOrders?.[gi])fail('Die Entscheidung dieser Gruppe ist bereits gespeichert.');
  t.tieOrders||={};t.tieOrders[gi]=order;
 }else if(payload.action==='settings' && t){
  t=updateTournamentPlan(t,payload.config,boards);
 }else if(payload.action==='configure'){
  if(t?.matches.some(m=>m.status!=='pending'))fail('Nach Spielbeginn können die Gruppen nicht neu verteilt werden.');
  const ids=(await c.query('SELECT member_id FROM session_players WHERE session_id=$1 ORDER BY position',[sessionId])).rows.map(x=>x.member_id);
  t=createTournament(ids,payload.config,boards);
 }else{
  if(!t)fail('Bitte zuerst Gruppen anlegen.');
  const m=t.matches.find(m=>m.id===payload.matchId);if(!m)fail('Spiel nicht gefunden.');
  if(payload.action==='correct'){
   await correctMatch(c,t,payload,Number(s.score_target));
  }else if(payload.action==='requestTakeover'){
   if(!boards.includes(payload.boardId))fail('Board gehört nicht zum Abend.');
   await requestTakeover(c,t,m,payload);
  }else if(payload.action==='respondTakeover'){
   await respondToTakeover(c,m,payload);
  }else if(payload.action==='cancelTakeover'){
   cancelTakeover(m,payload);
  }else if(payload.action==='takeover'){
   if(!t.config.freeBoards||!boards.includes(payload.boardId)||m.boardId!==payload.sourceBoardId)fail('Dieses Spiel wurde inzwischen anders zugewiesen. Bitte aktualisieren.');
   authorizeTakeover(m,payload);
   await takeOverMatch(c,t,m,payload.boardId,payload.clientId);
  }else if(payload.action==='move'){
   if(t.config.freeBoards)fail('Bei freier Boardwahl werden Spiele erst beim Start zugewiesen.');
   if(m.status!=='pending')fail('Nur noch nicht gestartete Spiele können verschoben werden.');
   if(!boards.includes(payload.boardId))fail('Board gehört nicht zum Abend.');m.boardId=payload.boardId;
  }else if(payload.action==='start'){
   if(m.phase==='ko'&&t.matches.some(x=>x.phase==='group'&&x.status!=='done'))fail('Die Gruppenphase ist noch nicht abgeschlossen.');
   if(m.status==='done'||m.players.some(p=>!p))fail('Dieses Spiel ist noch nicht bereit oder bereits beendet.');
   if(t.config.freeBoards&&m.status==='pending'){
    if(!boards.includes(payload.boardId))fail('Bitte ein Board auswählen.');
    m.boardId=payload.boardId;
   }else if(payload.boardId!=null&&m.boardId!==payload.boardId)fail('Dieses Spiel läuft bereits auf einem anderen Board.');
   const lock=(await c.query('SELECT client_id FROM board_locks WHERE board_id=$1 FOR UPDATE',[m.boardId])).rows[0];
   if(lock?.client_id!==payload.clientId)fail('Board bitte zuerst auf diesem Gerät öffnen.');
   if(t.matches.some(x=>x.id!==m.id&&x.status==='active'&&(x.boardId===m.boardId||x.players.some(id=>m.players.includes(id)))))fail('Board oder Teilnehmer spielen bereits ein anderes Turnierspiel.');
   // The round is reserved once and never derived again from the currently displayed board.
   if(m.status==='pending'){
    if(!m.players.includes(payload.bullWinner))fail('Bitte zuerst den Gewinner des Ausbullens auswählen.');
    const live=await c.query("SELECT 1 FROM live_boards WHERE board_id=$1 AND status='active'",[m.boardId]);if(live.rowCount)fail('Auf dem Board liegt noch ein laufendes Leg.');
    const max=(await c.query('SELECT COALESCE(MAX(round_number),0) AS n FROM scores WHERE board_id=$1',[m.boardId])).rows[0].n;
    m.roundIndex=Math.max(Number(max),...t.matches.filter(x=>x.boardId===m.boardId&&Number.isInteger(x.roundIndex)).map(x=>x.roundIndex+1));
    m.bullWinner=payload.bullWinner;m.status='active';
   }else return t;
  }else if(payload.action==='sync'){
   if(payload.boardId!=null&&m.boardId!==payload.boardId)fail('Dieses Spiel wurde auf ein anderes Board übernommen.');
   if(correctionLocked(t,m))fail('Das Folgespiel wurde bereits gestartet.');
   if(m.status!=='active'&&m.status!=='done')fail('Spiel wurde noch nicht gestartet.');
   const scores=(await c.query('SELECT member_id,leg_number,won FROM scores WHERE board_id=$1 AND round_number=$2',[m.boardId,m.roundIndex+1])).rows;
   const wins=m.players.map(id=>scores.filter(r=>r.member_id===id&&r.won).length);
   if(wins.some(n=>n>m.legsToWin)||wins.every(n=>n>=m.legsToWin))fail('Ungültiger Turnier-Spielstand.');
   if(wins.every((n,i)=>n===m.wins[i]))return t;
   m.wins=wins;
   if(Math.max(...wins)===m.legsToWin){m.status='done';m.winner=m.players[wins[0]>wins[1]?0:1];}
  }else fail('Unbekannte Turnieraktion.');
 }
 for(const m of t.matches)if(m.status!=='active')delete m.takeoverRequest;
 t.revision=(old?.revision||0)+1;refresh(t);
 await c.query('INSERT INTO tournaments(session_id,data) VALUES($1,$2::jsonb) ON CONFLICT(session_id) DO UPDATE SET data=EXCLUDED.data',[sessionId,JSON.stringify(t)]);
 return t;
});}
module.exports={migrateTournament,getTournament,changeTournament};
