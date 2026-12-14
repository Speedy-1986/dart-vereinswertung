const {refresh,fail}=require('./tournament-engine');
function prepareCorrection(t,matchId,legs,events,target){
 const m=t.matches.find(x=>x.id===matchId);
 if(!m||!['active','done'].includes(m.status)||!Array.isArray(legs)||legs.length>m.legsToWin*2-1)fail('Ungültiges Turnierspiel.');
 if(m.phase==='group'?t.matches.some(x=>x.phase==='ko'&&x.status!=='pending'):t.matches.some(x=>x.sources?.some(s=>s.winner===m.id)&&x.status!=='pending'))fail('Das Folgespiel wurde bereits gestartet. Korrekturen sind gesperrt.');
 const wins=[0,0];let gap=false,ended=false;const filled=[];
 for(const leg of legs){
  if(!Array.isArray(leg)||leg.length!==2)fail('Ungültige Leg-Daten.');
  const used=leg.some(s=>s.won||s.darts!==''&&s.darts!=null||s.average!==''&&s.average!=null);
  if(!used){gap=true;continue;}
  if(gap||ended||leg.filter(s=>s.won===true).length!==1)fail('Ungültige Leg-Reihenfolge oder Siegerauswahl.');
  filled.push(leg.map(s=>{const darts=s.darts===''||s.darts==null?null:Number(s.darts),average=s.average===''||s.average==null?null:Number(s.average);
   if(darts!==null&&(!Number.isInteger(darts)||darts<1)||average!==null&&(!Number.isFinite(average)||average<0||average>180))fail('Ungültige Darts oder Average.');
   return {won:s.won===true,darts,average:average===null?null:Math.round(average*10)/10};}));
  wins[leg.findIndex(s=>s.won)]++;ended=Math.max(...wins)===m.legsToWin;
 }
 if(!Array.isArray(events))fail('Ungültige Sonderwertungen.');const counts=new Map(),hf=new Set();
 const specials=events.map(e=>{const p=m.players.indexOf(e.memberId),i=e.gameIndex;
  if(p<0||!Number.isInteger(i)||!filled[i]||!['180','171','HIGH_FINISH','CHIPS'].includes(e.eventType))fail('Ungültige Sonderwertung.');
  if(e.eventType==='HIGH_FINISH'){if(!filled[i][p].won||hf.has(i)||!Number.isInteger(Number(e.value))||Number(e.value)<101||Number(e.value)>170)fail('Ungültiges High Finish.');hf.add(i);}
  if(['180','171'].includes(e.eventType)){const key=`${i}:${p}`,n=(counts.get(key)||0)+1;counts.set(key,n);if(n>(target===301?1:2))fail('Zu viele Sonderwürfe im Leg.');}
  return {memberId:e.memberId,gameIndex:i,eventType:e.eventType,value:e.eventType==='HIGH_FINISH'?Number(e.value):null};
 });
 const changed=m.wins.some((n,i)=>n!==wins[i]);m.wins=wins;m.status=ended?'done':'active';m.winner=ended?m.players[wins[0]>wins[1]?0:1]:null;
 if(changed&&m.phase==='group'&&t.tieOrders)delete t.tieOrders[m.group];
 refresh(t);
 // Recompute the sources of already-started KO matches as well: never silently replace their players.
 for(const next of t.matches.filter(x=>x.phase==='ko'&&x.status!=='pending')){
  const expected=next.sources.map(s=>s.winner?t.matches.find(x=>x.id===s.winner)?.winner||null:(t.tables[s.group][s.rank]?.fixed?t.tables[s.group][s.rank].id:null));
  if(next.players.some((id,i)=>id!==expected[i])||t.matches.some(x=>x.phase==='group'&&x.status!=='done'))fail('Diese Korrektur würde Teilnehmer eines bereits gestarteten KO-Spiels ändern.');
 }
 if(m.status==='active'&&t.matches.some(x=>x.id!==m.id&&x.status==='active'&&(x.boardId===m.boardId||x.players.some(id=>m.players.includes(id)))))fail('Das Spiel kann nicht wieder geöffnet werden, solange Board oder Teilnehmer ein anderes Spiel spielen.');
 return {match:m,legs:filled,specials};
}
async function correctMatch(c,t,payload,target){
 const {match:m,legs,specials}=prepareCorrection(t,payload.matchId,payload.legs,payload.specialEvents,target);
 await c.query('SELECT id FROM boards WHERE id=$1 FOR UPDATE',[m.boardId]);
 const lock=(await c.query('SELECT client_id FROM board_locks WHERE board_id=$1 FOR UPDATE',[m.boardId])).rows[0];
 if(lock?.client_id!==payload.clientId)fail('Board bitte zuerst auf diesem Gerät öffnen.');
 if((await c.query("SELECT 1 FROM live_boards WHERE board_id=$1 AND status='active'",[m.boardId])).rowCount)fail('Bitte das laufende Scoring zuerst übernehmen oder abbrechen.');
 const old=(await c.query('SELECT DISTINCT leg_number FROM scores WHERE board_id=$1 AND round_number=$2 ORDER BY leg_number',[m.boardId,m.roundIndex+1])).rows.map(r=>r.leg_number);
 let next=Number((await c.query('SELECT COALESCE(MAX(leg_number),0) AS n FROM scores WHERE board_id=$1',[m.boardId])).rows[0].n)+1;
 const numbers=legs.map((_,i)=>old[i]??next++);
 // Chips cannot be edited manually: retain only the original events for surviving legs.
 const chips=(await c.query("SELECT member_id,leg_number FROM special_events WHERE board_id=$1 AND round_number=$2 AND event_type='CHIPS'",[m.boardId,m.roundIndex+1])).rows;
 await c.query('DELETE FROM special_events WHERE board_id=$1 AND round_number=$2',[m.boardId,m.roundIndex+1]);
 await c.query('DELETE FROM scores WHERE board_id=$1 AND round_number=$2',[m.boardId,m.roundIndex+1]);
 for(let i=0;i<legs.length;i++)for(let p=0;p<2;p++){const s=legs[i][p];await c.query('INSERT INTO scores(board_id,member_id,leg_number,round_number,position,won,darts,average) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[m.boardId,m.players[p],numbers[i],m.roundIndex+1,p+1,s.won,s.darts,s.average]);}
 const insert=(id,leg,type,value)=>c.query('INSERT INTO special_events(board_id,member_id,leg_number,round_number,event_type,value) VALUES($1,$2,$3,$4,$5,$6)',[m.boardId,id,leg,m.roundIndex+1,type,value]);
 for(const e of specials.filter(e=>e.eventType!=='CHIPS'))await insert(e.memberId,numbers[e.gameIndex],e.eventType,e.value);
 for(const e of chips)if(numbers.includes(e.leg_number))await insert(e.member_id,e.leg_number,'CHIPS',null);
}
module.exports={prepareCorrection,correctMatch};
