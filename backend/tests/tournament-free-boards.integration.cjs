// Run against an isolated, temporary database on a test PostgreSQL server.
const assert=require('node:assert/strict');
const {Pool}=require('pg');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {createRequire}=require('node:module');
const admin=new Pool({host:process.env.DB_HOST,port:process.env.DB_PORT,user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME||'darts'});
const database='dart_free_boards_verify_'+Date.now();
let pool,created=false;
(async()=>{
 await admin.query(`CREATE DATABASE "${database}"`);created=true;process.env.DB_NAME=database;
 const db=require('../src/db');pool=db.pool;await db.migrate();
 const serverPath=path.resolve(__dirname,'../src/server.js');
 const context=vm.createContext({require:createRequire(serverPath),console,process,URL,URLSearchParams,Buffer,setTimeout});
 vm.runInContext(fs.readFileSync(serverPath,'utf8').replace(/start\(\)\.catch\([\s\S]*$/,'')+'\nglobalThis.api={createSession,getSessionDetail,replaceSessionPlayers,createBoard,saveBoardScores,acquireBoardLock,getRanking};',context);
 const api=context.api,{changeTournament,getTournament}=require('../src/tournament'),live=require('../src/live');
 const teamGame=process.env.DART_VERIFY_TEAM==='1',gameType=teamGame?'Teams-Turnier':'Turnier';
 const members=(await pool.query("INSERT INTO members(name) SELECT 'P'||n FROM generate_series(1,$1::int) n RETURNING id",[teamGame?18:6])).rows.map(r=>r.id);
 let session=await api.createSession({playedOn:'2026-12-23',gameType});
 if(teamGame){
  await require('../src/teams').replaceSessionTeams(session.id,{teams:Array.from({length:6},(_,i)=>({name:'Team '+(i+1),memberIds:members.slice(i*3,i*3+(i%2?2:3))}))});
  session=await api.getSessionDetail(session.id);
 }else await api.replaceSessionPlayers(session.id,members);
 const ids=teamGame?session.players.map(p=>p.id):members;
 const [a,b]=[await api.createBoard(session.id,1),await api.createBoard(session.id,2)];
 await api.acquireBoardLock(a.id,{clientId:'A',clientLabel:'Tablet A'});await api.acquireBoardLock(b.id,{clientId:'B',clientLabel:'Tablet B'});
 let t=await changeTournament(session.id,{action:'configure',config:{groupCount:2,koSlots:4,groupLegs:3,koLegs:[2,3],freeBoards:true,groups:[ids.slice(0,3),ids.slice(3)]}});
 assert.ok(t.matches.every(m=>m.boardId===null));
 const initial=t,first=initial.matches.find(m=>m.group===0),second=initial.matches.find(m=>m.group===1);
 function start(m,board,client,revision){return changeTournament(session.id,{action:'start',matchId:m.id,expectedMatch:m,boardId:board.id,bullWinner:m.players[0],clientId:client,revision});}
 t=await start(first,a,'A',initial.revision);
 await assert.rejects(start(first,b,'B',initial.revision),/anderen Board/);
 t=await start(second,b,'B',initial.revision); // Revision on B is stale, but this is an independent match.
 const am=t.matches.find(m=>m.id===first.id),bm=t.matches.find(m=>m.id===second.id);
 function scoreRows(m,number,count){return Array.from({length:count},(_,i)=>m.players.map((memberId,j)=>({memberId,roundNumber:m.roundIndex+1,legNumber:number+i,position:j+1,won:j===0,darts:30,average:j===0?50.1:39.6}))).flat();}
 await api.saveBoardScores(a.id,{clientId:'A',tournamentMatchId:am.id,scores:scoreRows(am,1,1),specialEvents:[{memberId:am.players[0],roundNumber:1,legNumber:1,eventType:'171'}]});
 await api.saveBoardScores(b.id,{clientId:'B',tournamentMatchId:bm.id,scores:scoreRows(bm,1,3),specialEvents:[]});
 const stale=t.revision;
 t=await changeTournament(session.id,{action:'sync',matchId:bm.id,boardId:b.id,expectedMatch:bm,revision:stale});
 assert.equal(t.matches.find(m=>m.id===bm.id).status,'done');
 t=await changeTournament(session.id,{action:'sync',matchId:am.id,boardId:a.id,expectedMatch:am,revision:stale});
 assert.deepEqual(t.matches.find(m=>m.id===am.id).wins,[1,0]);
 const round={games:[1,2],players:am.players.map((memberId,i)=>({memberId,stats:[{won:i===0,darts:30,average:i===0?50.1:39.6},{}]})),specialEvents:[{memberId:am.players[0],gameIndex:0,eventType:'171',value:''}]};
 const snapshot={rounds:[round],scoring:{tournamentMatchId:am.id,boardId:a.id,boardNumber:1,roundIndex:0,legIndex:1,liveRunId:'run',liveRevision:3,target:501,currentPlayerIndex:1,players:am.players.map((memberId,i)=>({memberId,name:'P'+memberId,remaining:441-i,thrownDarts:3,visits:[{before:501,total:60+i,remaining:441-i}],startingThrowerIndex:i})),history:[]}};
 await live.saveLive(a.id,{clientId:'A',runId:'run',revision:3,status:'active',snapshot});
 const before=(await live.getLive(a.id)).snapshot;
 const action={matchId:am.id,boardId:b.id,sourceBoardId:a.id,clientId:'B'};
 const change=(name,extra={})=>changeTournament(session.id,{action:name,...action,revision:t.revision,expectedMatch:t.matches.find(m=>m.id===am.id),...extra});
 const request=()=>change('requestTakeover');
 const requestId=()=>t.matches.find(m=>m.id===am.id).takeoverRequest.id;
 const respond=(response,extra={})=>change('respondTakeover',{requestId:requestId(),boardId:a.id,clientId:'A',response,...extra});
 const transfer=()=>change('takeover',{requestId:requestId()});
 await assert.rejects(change('takeover'),/anfrage/i);
 t=await request();await assert.rejects(transfer(),/warten/);
 await assert.rejects(respond('denied',{clientId:'B'}),/Board bitte zuerst/);
 t=await respond('denied');await assert.rejects(transfer(),/widersprochen/);
 assert.equal((await live.getLive(a.id)).status,'active');assert.equal((await getTournament(session.id)).matches.find(m=>m.id===am.id).boardId,a.id);
 t=await request();t=await change('cancelTakeover',{requestId:requestId()});await assert.rejects(transfer(),/abgebrochen/);
 t=await request();
 if(teamGame){
  // Simulate an unreachable source tablet without a 20-second test sleep.
  const expired=t.matches.find(m=>m.id===am.id).takeoverRequest;expired.expiresAt=Date.now()-1;
  await pool.query('UPDATE tournaments SET data=$1::jsonb WHERE session_id=$2',[JSON.stringify(t),session.id]);
  await assert.rejects(respond('denied'),/abgelaufen/);
 }else t=await respond('approved');
 t=await transfer();
 const moved=t.matches.find(m=>m.id===am.id);assert.equal(moved.boardId,b.id);assert.equal(moved.roundIndex,1);assert.deepEqual(moved.wins,[1,0]);
 const saved=await live.getLive(b.id);assert.equal(saved.runId,'run');assert.equal(saved.snapshot.scoring.boardId,b.id);assert.equal(saved.snapshot.scoring.roundIndex,1);assert.equal(saved.snapshot.scoring.currentPlayerIndex,1);assert.deepEqual(saved.snapshot.scoring.players,before.scoring.players);assert.deepEqual(saved.snapshot.rounds[1],round);assert.equal(saved.snapshot.rounds[0].games.length,3);
 assert.equal((await live.getLive(a.id)).status,'cancelled');
 await assert.rejects(live.saveLive(a.id,{clientId:'A',runId:'run',revision:4,status:'active',snapshot}),e=>e.statusCode===409);
 await assert.rejects(api.saveBoardScores(a.id,{clientId:'A',tournamentMatchId:am.id,scores:scoreRows(am,1,2)}),e=>e.statusCode===409);
 const detail=await api.getSessionDetail(session.id);assert.equal(detail.boards.find(x=>x.id===a.id).scores.length,0);
 const target=detail.boards.find(x=>x.id===b.id);assert.equal(target.scores.length,8);assert.equal(target.specialEvents[0].legNumber,4);assert.equal(target.specialEvents[0].roundNumber,2);
 const observed=await live.listLive();assert.equal(observed.filter(x=>x.status==='active').length,1);assert.equal(observed.find(x=>x.status==='active').boardId,b.id);
 if(teamGame){const player=before.scoring.players[1],row=observed.find(x=>x.status==='active');assert.equal(row.currentMemberId,player.memberId);assert.equal(row.players.find(p=>p.memberId===player.memberId).currentThrower.id,player.roster[(player.startingThrowerIndex+player.visits.length)%player.roster.length].id);}
 // New tablet saves the next leg; previous completed match and migrated special stay intact.
 await api.saveBoardScores(b.id,{clientId:'B',tournamentMatchId:am.id,liveRunId:'run',scores:scoreRows(moved,4,2),specialEvents:[{memberId:am.players[0],roundNumber:2,legNumber:4,eventType:'171'}]});
 t=await changeTournament(session.id,{action:'sync',matchId:am.id,boardId:b.id,expectedMatch:moved,revision:t.revision});assert.deepEqual(t.matches.find(m=>m.id===am.id).wins,[2,0]);
 const after=(await api.getSessionDetail(session.id)).boards.find(x=>x.id===b.id);assert.equal(after.scores.length,10);assert.equal(after.scores.filter(x=>x.roundNumber===1).length,6);assert.equal(after.specialEvents.length,1);
 const ranking=await api.getRanking(new URLSearchParams({period:'day',date:'2026-12-23',gameType}));assert.equal(ranking.specialEvents.oneSeventyOnes.length,1);
 // The old board may immediately start another match, without overwriting moved results.
 const next=t.matches.find(m=>m.status==='pending'&&m.phase==='group'&&!m.players.some(id=>am.players.includes(id)));assert.ok(next);t=await start(next,a,'A',t.revision);assert.equal(t.matches.find(m=>m.id===next.id).boardId,a.id);
 assert.equal((await getTournament(session.id)).matches.find(m=>m.id===am.id).boardId,b.id);
 console.log(gameType+' PASS: independent stale revisions, simultaneous match rejection, free assignment, takeover request, veto, cancel and approval/timeout, prior legs and special events preserved, old board blocked, continuation and ranking verified.');
})().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{if(pool)await pool.end();if(created)await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();});
