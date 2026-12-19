// Creates and removes an isolated database. Never changes the live database.
const assert=require('node:assert/strict');const {Pool}=require('pg');
const admin=new Pool({host:process.env.DB_HOST,port:process.env.DB_PORT,user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME||'darts'});
const database='dart_tournament_verify_'+Date.now();let pool;
(async()=>{
 await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
 const db=require('../src/db');pool=db.pool;await db.migrate();
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),{createRequire}=require('node:module');
 const sourcePath=path.resolve(__dirname,'../src/server.js');const context={require:createRequire(sourcePath),console,process,URL,URLSearchParams,Buffer,setTimeout};vm.createContext(context);
 vm.runInContext(fs.readFileSync(sourcePath,'utf8').replace(/start\(\)\.catch\([\s\S]*$/,'')+'\nglobalThis.api={createSession,getSessionDetail,replaceSessionPlayers,createBoard,replaceBoardPlayers,saveBoardScores,acquireBoardLock,getRanking};',context);
 const api=context.api,{changeTournament,getTournament}=require('../src/tournament');
 const ids=(await pool.query("INSERT INTO members(name) SELECT 'P'||n FROM generate_series(1,6) n RETURNING id")).rows.map(r=>r.id);
 const session=await api.createSession({playedOn:'2026-12-10',gameType:'Turnier'});
 await api.replaceSessionPlayers(session.id,ids);
 const boards=[await api.createBoard(session.id,1),await api.createBoard(session.id,2)];
 let t=await changeTournament(session.id,{action:'configure',config:{groupCount:2,koSlots:4,thirdPlace:true,groupLegs:1,koLegs:[1,1],groups:[ids.slice(0,3),ids.slice(3)]}});
 assert.equal((await api.getSessionDetail(session.id)).tournament.matches.length,10);
 await assert.rejects(changeTournament(session.id,{action:'move',revision:0,matchId:'g1',boardId:boards[1].id}),e=>e.statusCode===409);
 t=await changeTournament(session.id,{action:'move',revision:t.revision,matchId:'g1',boardId:boards[1].id});assert.equal(t.matches[0].boardId,boards[1].id);
 for(const b of boards)await api.acquireBoardLock(b.id,{clientId:'test',clientLabel:'Test'});
 // Play the entire group and KO tournament using the same score-saving path as the UI.
 let correctionChecked=false;
 while(t.matches.some(m=>m.status!=='done')){
  const match=t.matches.find(m=>m.status==='pending'&&m.players.every(Boolean));assert.ok(match,'a ready match exists');
  t=await changeTournament(session.id,{action:'start',revision:t.revision,matchId:match.id,bullWinner:match.players[1],clientId:'test'});
  const m=t.matches.find(x=>x.id===match.id);assert.equal(m.bullWinner,match.players[1]);
  await assert.rejects(changeTournament(session.id,{action:'move',revision:t.revision,matchId:m.id,boardId:boards[0].id}));
  const rows=(await api.getSessionDetail(session.id)).boards.find(b=>b.id===m.boardId).scores;const leg=Math.max(0,...rows.map(r=>r.legNumber))+1;const winner=Math.min(...m.players);
  rows.push(...m.players.map(memberId=>({memberId,legNumber:leg,roundNumber:m.roundIndex+1,won:memberId===winner,darts:30,average:memberId===winner?50.1:40.1})));
  await api.saveBoardScores(m.boardId,{clientId:'test',maxLeg:leg,scores:rows,specialEvents:[]});
  t=await changeTournament(session.id,{action:'sync',revision:t.revision,matchId:m.id});assert.equal(t.matches.find(x=>x.id===m.id).winner,winner);
  if(!correctionChecked&&t.matches.filter(x=>x.phase==='group').every(x=>x.status==='done')){
   correctionChecked=true;const g=t.matches.find(x=>x.phase==='group'&&x.players.includes(ids[0])&&x.players.includes(ids[1]));
   const before=JSON.stringify(t.matches.filter(x=>x.phase==='ko').map(x=>x.players));
   const makeLeg=win=>[g.players.map(id=>({won:id===win,darts:30,average:50.1}))];
   t=await changeTournament(session.id,{action:'correct',revision:t.revision,matchId:g.id,clientId:'test',legs:makeLeg(ids[1]),specialEvents:[{memberId:ids[1],gameIndex:0,eventType:'171'},{memberId:ids[1],gameIndex:0,eventType:'180'},{memberId:ids[1],gameIndex:0,eventType:'HIGH_FINISH',value:120}]});
   assert.equal(t.tables[0][0].id,ids[1]);assert.equal(t.tables[0][0].points,2);
   assert.notEqual(JSON.stringify(t.matches.filter(x=>x.phase==='ko').map(x=>x.players)),before);
   const query=new URLSearchParams({period:'day',date:'2026-12-10',gameType:'Turnier'});
   let ranking=await api.getRanking(query);assert.equal(ranking.specialEvents.oneEighties.length,1);assert.equal(ranking.specialEvents.oneSeventyOnes.length,1);assert.equal(Number(ranking.specialEvents.highFinishes[0].value),120);
   const loaded=await api.getSessionDetail(session.id);assert.equal(loaded.tournament.tables[0][0].id,ids[1]);
   t=await changeTournament(session.id,{action:'correct',revision:t.revision,matchId:g.id,clientId:'test',legs:makeLeg(ids[0]),specialEvents:[]});
   ranking=await api.getRanking(query);assert.equal(ranking.specialEvents.oneEighties.length,0);assert.equal(ranking.specialEvents.oneSeventyOnes.length,0);assert.equal(ranking.specialEvents.highFinishes.length,0);
   assert.equal(JSON.stringify(t.matches.filter(x=>x.phase==='ko').map(x=>x.players)),before);
   console.log('PASS: winner correction updates group standings and KO seeds; added and removed specials are reflected in day ranking.');
  }

 }
 const third=t.matches.find(m=>m.thirdPlace);
 assert.deepEqual(third.players,third.sources.map(source=>{
  const semi=t.matches.find(m=>m.id===source.winner);
  return semi.players.find(id=>id!==semi.winner);
 }));
 assert.equal(third.status,'done');
 assert.equal(t.matches.at(-2).winner,ids[0]);
 assert.equal((await getTournament(session.id)).matches.filter(m=>m.status==='done').length,10);
 await assert.rejects(changeTournament(session.id,{action:'reset',revision:t.revision}));
 const final=t.matches.at(-2),winner=final.players.indexOf(final.winner);
 const correction={action:'correct',matchId:final.id,clientId:'test',legs:[final.players.map((id,p)=>({won:p===winner,darts:27,average:55.7}))],specialEvents:[{memberId:final.winner,gameIndex:0,eventType:'HIGH_FINISH',value:120}]};
 const countBefore=Number((await pool.query('SELECT COUNT(*) AS n FROM scores')).rows[0].n);
 t=await changeTournament(session.id,{...correction,revision:t.revision});
 assert.equal(Number((await pool.query('SELECT COUNT(*) AS n FROM scores')).rows[0].n),countBefore);
 assert.equal(Number((await pool.query("SELECT value FROM special_events WHERE board_id=$1 AND round_number=$2 AND event_type='HIGH_FINISH'",[final.boardId,final.roundIndex+1])).rows[0].value),120);
 await assert.rejects(changeTournament(session.id,{...correction,matchId:'g1',revision:t.revision}),/Folgespiel/);
 assert.equal((await getTournament(session.id)).revision,t.revision);
 const locked=t.matches.find(m=>m.id==='g1');
 const snapshot=async()=> (await api.getSessionDetail(session.id)).boards.find(b=>b.id===locked.boardId);
 const previous=await snapshot();
 const altered=previous.scores.map(row=>row.roundNumber===locked.roundIndex+1?{...row,darts:12}:row);
 await assert.rejects(api.saveBoardScores(locked.boardId,{scores:altered,specialEvents:previous.specialEvents}),/Folgespiel/);
 await assert.rejects(api.saveBoardScores(locked.boardId,{scores:[],specialEvents:[]}),/Folgespiel/);
 await assert.rejects(api.replaceBoardPlayers(locked.boardId,[]),/Turnierplan/);
 await assert.rejects(changeTournament(session.id,{action:'sync',matchId:locked.id,revision:t.revision}),/Folgespiel/);
 assert.deepEqual(await snapshot(),previous);
 console.log('PASS: atomic completed-match correction, special persistence and follow-up lock.');
 // The regular tournament above must not contribute to the combined ranking.
 for(const type of ['Training','Quartalsturnier']){
  const evening=await api.createSession({playedOn:'2026-12-10',gameType:type});
  await api.replaceSessionPlayers(evening.id,ids.slice(0,3));
  const board=await api.createBoard(evening.id,1);
  if(type==='Quartalsturnier'){
   const plan=await changeTournament(evening.id,{action:'configure',config:{groupCount:1,koSlots:2,groupLegs:1,koLegs:[1]}});
   assert.equal(plan.matches.length,4);
  }
  const training=type==='Training';
  const scores=(training?[30.1,60.2]:[90.4]).map((average,i)=>({memberId:ids[0],legNumber:i+1,roundNumber:1,won:i===0,average}));
  const specialEvents=['180','171','HIGH_FINISH','CHIPS'].map(eventType=>({
   memberId:ids[0],legNumber:1,roundNumber:1,eventType,
   value:eventType==='HIGH_FINISH'?(training?110:145):null
  }));
  await api.saveBoardScores(board.id,{scores,specialEvents});
 }
 for(const [gameType,average,games,wins,finishes] of [
  ['Training',45.15,2,1,[110]],['Quartalsturnier',90.4,1,1,[145]],['Gesamtranking',60.23,3,2,[145,110]]
 ]){
  const ranking=await api.getRanking(new URLSearchParams({period:'day',date:'2026-12-10',gameType}));
  assert.equal(ranking.rows.length,1);
  const [row]=ranking.rows,events=ranking.specialEvents;
  assert.equal(row.memberId,ids[0]);assert.equal(row.average,average);
  assert.equal(row.gameCount,games);assert.equal(row.wonGames,wins);
  for(const counts of [events.oneEightyCounts,events.oneSeventyOneCounts,events.chipsCounts]){
   assert.equal(counts.length,1);assert.equal(counts[0].memberId,ids[0]);assert.equal(counts[0].count,finishes.length);
  }
  assert.deepEqual(Array.from(events.highFinishes,e=>Number(e.value)),finishes);
  assert.ok(events.highFinishes.every(e=>e.memberId===ids[0]));
  console.log(gameType,row.average,row.gameCount,row.wonGames,events.oneEightyCounts[0].count,events.oneSeventyOneCounts[0].count,events.chipsCounts[0].count,finishes);
 }
 const teamSession=await api.createSession({playedOn:'2026-12-10',gameType:'Teams-Turnier'});assert.equal(teamSession.teams.length,3);
 const {replaceSessionTeams}=require('../src/teams');await replaceSessionTeams(teamSession.id,{teams:teamSession.teams.map((x,i)=>({id:x.id,name:x.name,memberIds:ids.slice(i*2,i*2+2)}))});
 const teamDetail=await api.getSessionDetail(teamSession.id);assert.equal(teamDetail.players.length,3);assert.equal(teamDetail.players[0].roster.length,2);
 const b=await api.createBoard(teamSession.id,1);
 const teamT=await changeTournament(teamSession.id,{action:'configure',config:{groupCount:1,koSlots:2,groupLegs:1,koLegs:[1]}});assert.equal(teamT.matches.length,4);
 console.log('PASS: isolated database, move/start guards, full group and KO tournament, scores, restoration and team tournament.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{if(pool)await pool.end();await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();});
