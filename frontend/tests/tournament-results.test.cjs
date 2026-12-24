const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createTournament}=require('../../backend/src/tournament-engine');
function context(){const t=createTournament([1,2,3,4,5,6],{groupCount:2,koSlots:4,groupLegs:2,koLegs:[3,3],groups:[[1,2,3],[4,5,6]]},[1,2]);const session={gameType:'Turnier',players:[1,2,3,4,5,6].map(id=>({id,name:'Spieler '+id})),tournament:t};const c=vm.createContext({state:{activeSession:session},designColor:()=> '#112233',escapeHtml:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),participantLabel:()=> 'Spieler',boardScoreSignature: scores=>JSON.stringify(scores)});vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../public/tournament.js'),'utf8'),c);return {c,session};}
test('KO tree connects semifinals to final and champion, retaining unresolved seeds',()=>{const {c,session}=context(),g=c.tournamentTreeGraphic(session);assert.equal((g.body.match(/<path /g)||[]).length,3);assert.ok(g.body.includes('1. Gruppe 1'));assert.ok(g.body.includes('Turniersieger'));assert.ok(g.width>0&&g.height>0);});
test('winner and leg results shown, user text escaped',()=>{const {c,session}=context();session.players[0].name='<img>';const m=session.tournament.matches.at(-1);m.players=[1,2];m.wins=[3,1];m.winner=1;m.status='done';const g=c.tournamentTreeGraphic(session);assert.ok(g.body.includes('&lt;img&gt;'));assert.ok(!g.body.includes('<img>'));assert.ok(g.body.includes('>3</text>'));});
test('group results include all players and all group matches, without average columns',()=>{const {c,session}=context();const html=c.tournamentGroupResults(session);for(const p of session.players)assert.ok(html.includes(p.name));assert.equal((html.match(/<strong>– : –<\/strong>/g)||[]).length,6);assert.ok(!html.includes('Average'));});

test('board requires selection before bull input and never offers board reassignment',()=>{
 const {c,session}=context();session.id=1;session.boards=[{id:1,boardNumber:1,scores:[]},{id:2,boardNumber:2,scores:[]}];
 const before=c.tournamentBoardCards(session.boards[0]);
 assert.ok(before.includes('data-t-select'));assert.ok(!before.includes('>Spiel auswählen</button>'));assert.ok(before.includes('role="button" tabindex="0"'));assert.ok(!before.includes('data-t-bull'));assert.ok(!before.includes('data-t-board'));
 const m=c.tournamentBoardMatches(1)[0];assert.equal(c.selectTournamentBoardMatch(1,m.id,()=>true),true);
 const after=c.tournamentBoardCards(session.boards[0]);assert.ok(after.includes('data-t-bull'));assert.ok(after.includes('data-t-play'));assert.ok(!after.includes('data-t-board'));
});
test('switch cancellation preserves bull choice, confirmation changes selection',()=>{
 const {c,session}=context();session.id=1;const matches=c.tournamentBoardMatches(1).filter(m=>m.phase==='group');
 c.selectTournamentBoardMatch(1,matches[0].id,()=>true);c.state.tournamentBoardSelection['1:1'].bullWinner=1;
 let asked=0;assert.equal(c.selectTournamentBoardMatch(1,matches[1].id,()=>{asked++;return false;}),false);
 assert.equal(asked,1);assert.equal(c.state.tournamentBoardSelection['1:1'].bullWinner,1);
 assert.equal(c.selectTournamentBoardMatch(1,matches[1].id,()=>true),true);assert.equal(c.state.tournamentBoardSelection['1:1'].bullWinner,null);
});
test('finished matches remain at bottom and allow corrections before KO starts',()=>{
 const {c,session}=context();session.id=1;const m=c.tournamentBoardMatches(1)[0];m.status='done';m.winner=m.players[0];m.wins=[2,0];
 const matches=c.tournamentBoardMatches(1);assert.equal(matches.at(-1).id,m.id);
 session.boards=[{id:1,scores:[]}];assert.equal(c.selectTournamentBoardMatch(1,m.id,()=>true),true);
 const html=c.tournamentBoardCards({id:1});assert.ok(html.includes('Beendet'));assert.ok(html.includes('is-completed'));
});

test('manual results reject gaps, two winners and legs after match victory',()=>{
 const {c}=context();const m={legsToWin:2};const won=p=>[0,1].map(i=>({won:i===p,darts:'30',average:'50.1'})),blank=()=>[0,1].map(()=>({won:false,darts:'',average:''}));
 assert.deepEqual(Array.from(c.validateTournamentManual(m,[won(0),won(1),won(0)])),[2,1]);
 assert.throws(()=>c.validateTournamentManual(m,[blank(),won(0)]));
 assert.throws(()=>c.validateTournamentManual(m,[won(0),won(0),won(1)]));
 assert.throws(()=>c.validateTournamentManual(m,[[...won(0).map(s=>({...s,won:true}))]]));
});
test('manual fields appear only for the selected match, with fixed participant names',()=>{
 const {c,session}=context();session.id=1;session.boards=[{id:1,boardNumber:1,scores:[]}];
 const m=c.tournamentBoardMatches(1)[0];assert.ok(!c.tournamentBoardCards(session.boards[0]).includes('data-t-manual='));
 c.selectTournamentBoardMatch(1,m.id,()=>true);const html=c.tournamentBoardCards(session.boards[0]);
 assert.ok(html.includes('data-t-manual='));assert.ok(html.includes('>Scoring</button>'));assert.ok(html.includes('data-t-manual-field="average"'));
});

test('manual save preserves other rounds and synchronizes the tournament after saving',async()=>{
 const {c,session}=context();session.id=1;session.scoreTarget=501;
 const m=session.tournament.matches[0];m.status='active';m.roundIndex=1;
 const previous={memberId:6,roundNumber:1,legNumber:1,won:true,darts:30,average:50.1};
 session.boards=[{id:m.boardId,scores:[previous],specialEvents:[]}];
 const d=c.tournamentManualDraft(m);d.legs[0]=m.players.map((id,i)=>({won:i===0,darts:'30',average:'50.1'}));
 let saved,synced=false;c.state.boardDrafts={};c.boardClientId=()=> 'test';c.render=()=>{};c.showToast=()=>{};c.loadSession=async()=>{};
 c.api=async(url,options)=>{if(url.endsWith('/live'))return null;if(!options)return session;saved=JSON.parse(options.body);};
 c.tournamentChange=async payload=>{assert.equal(payload.action,'correct');saved=payload;synced=true;};
 await c.saveTournamentManual(m);
 assert.equal(saved.legs[0][0].won,true);assert.equal(session.boards[0].scores[0],previous);assert.ok(synced);
});
test('manual save refuses active scoring without writing anything',async()=>{
 const {c,session}=context();session.id=1;const m=session.tournament.matches[0];session.boards=[{id:m.boardId,scores:[]}];
 c.api=async(url,options)=>{assert.equal(options,undefined);assert.ok(url.endsWith('/live'));return {status:'active'};};
 await assert.rejects(c.saveTournamentManual(m),/Scoring-Leg/);
});

test('manual specials enforce combined limits and winner-only unique high finish',()=>{
 const {c,session}=context();session.id=1;session.scoreTarget=501;const m=session.tournament.matches[0];session.boards=[{id:m.boardId,scores:[],specialEvents:[]}];
 const d=c.tournamentManualDraft(m);d.legs[0][0].won=true;
 c.addTournamentManualSpecial(m,0,0,'180');c.addTournamentManualSpecial(m,0,0,'171');
 assert.throws(()=>c.addTournamentManualSpecial(m,0,0,'171'),/maximal 2/);
 assert.throws(()=>c.addTournamentManualSpecial(m,1,0,'HIGH_FINISH',120),/Gewinner/);
 assert.throws(()=>c.addTournamentManualSpecial(m,0,0,'HIGH_FINISH',180),/101/);
 c.addTournamentManualSpecial(m,0,0,'HIGH_FINISH',120);
 assert.throws(()=>c.addTournamentManualSpecial(m,0,0,'HIGH_FINISH',120),/bereits/);
 session.scoreTarget=301;c.addTournamentManualSpecial(m,1,0,'171');assert.throws(()=>c.addTournamentManualSpecial(m,1,0,'180'),/maximal 1/);
 const html=c.tournamentManualTable(m);assert.ok(html.includes('round-table'));assert.ok(html.includes('data-t-add-special="171"'));assert.ok(html.includes('data-t-remove-special'));
});
test('manual specials persist with matching leg numbers and preserve Chips',async()=>{
 const {c,session}=context();session.id=1;session.scoreTarget=501;const m=session.tournament.matches[0];m.status='active';m.roundIndex=0;
 session.boards=[{id:m.boardId,scores:[],specialEvents:[]}];const d=c.tournamentManualDraft(m);d.legs[0][0].won=true;
 c.addTournamentManualSpecial(m,0,0,'171');c.addTournamentManualSpecial(m,0,0,'HIGH_FINISH',120);d.specialEvents.push({memberId:m.players[1],gameIndex:0,eventType:'CHIPS',value:null});
 let saved;c.state.boardDrafts={};c.boardClientId=()=> 'test';c.render=()=>{};c.showToast=()=>{};c.loadSession=async()=>{};c.tournamentChange=async payload=>{saved=payload;};
 c.api=async(url,options)=>{if(url.endsWith('/live'))return null;if(!options)return session;saved=JSON.parse(options.body);};
 await c.saveTournamentManual(m);assert.equal(saved.specialEvents.length,3);assert.ok(saved.specialEvents.every(e=>e.gameIndex===0));assert.equal(saved.specialEvents[2].eventType,'CHIPS');
});

test('manual winner cells keep table layout instead of flex layout',()=>{
 const {c,session}=context();session.id=1;const m=session.tournament.matches[0];session.boards=[{id:m.boardId,scores:[]}];
 const html=c.tournamentManualTable(m);assert.ok(!html.includes('<td class="win-cell"'));assert.equal((html.match(/<td class="win-column"/g)||[]).length,6);
});
test('tournament day results place specials after group results',()=>{
 const {c,session}=context();c.renderSpecialEvents=()=>'<section>SPECIALS</section>';
 const html=c.renderTournamentDayResults({tournamentSession:session,label:'Heute'});assert.ok(html.indexOf('SPECIALS')>html.indexOf('tournament-group-results'));assert.ok(html.endsWith('<section>SPECIALS</section>'));
});
test('started KO blocks selection and manual corrections for completed group matches',()=>{
 const {c,session}=context();session.id=1;const m=session.tournament.matches[0];m.status='done';m.wins=[2,0];session.tournament.matches.find(x=>x.phase==='ko').status='active';
 assert.equal(c.selectTournamentBoardMatch(m.boardId,m.id,()=>true),false);assert.equal(c.tournamentCorrectionLocked(m),true);
 session.boards=[{id:m.boardId,scores:[],specialEvents:[]}];
 const html=c.tournamentBoardCards(session.boards[0]);
 assert.ok(!html.includes(`data-t-select="${m.id}"`));
 assert.match(html,/Schreibgeschützt/);
});
test('shared action switches from Scoring to Speichern on edits and disables finished scoring',()=>{
 const {c,session}=context();session.id=1;const m=session.tournament.matches[0];m.status='done';session.boards=[{id:m.boardId,scores:[]}];const button={};c.document={querySelector:()=>button};
 c.updateTournamentAction(m);assert.equal(button.textContent,'Scoring');assert.equal(button.disabled,true);
 c.tournamentManualDraft(m).dirty=true;c.updateTournamentAction(m);assert.equal(button.textContent,'Speichern');assert.equal(button.disabled,false);
});

test('scoring completion refreshes a clean cached table with all three legs and specials',()=>{
 const {c,session}=context();session.id=1;const m=session.tournament.matches[0];m.status='active';m.roundIndex=2;
 const board={id:m.boardId,scores:[],specialEvents:[]};session.boards=[board];
 const addLeg=(number,winner,darts)=>m.players.forEach((id,p)=>board.scores.push({memberId:id,roundNumber:3,legNumber:number,won:p===winner,darts,average:50+number}));
 addLeg(7,1,21);addLeg(8,0,11);
 const previous=c.tournamentManualDraft(m);assert.equal(previous.legs[2][0].darts,'');
 addLeg(9,0,18);m.status='done';m.wins=[2,1];board.specialEvents.push({memberId:m.players[0],roundNumber:3,legNumber:9,eventType:'171'});
 const updated=c.tournamentManualDraft(m);assert.notEqual(updated,previous);
 assert.deepEqual(Array.from(updated.legs,leg=>leg.findIndex(s=>s.won)),[1,0,0]);
 assert.equal(updated.legs[2][0].darts,18);assert.equal(updated.legs[2][0].average,59);assert.equal(updated.specialEvents[0].gameIndex,2);
 const html=c.tournamentManualTable(m);assert.ok(html.includes('value="18"'));assert.ok(html.includes('value="59"'));
 assert.equal(c.tournamentManualDraft(m),updated);
});
test('saved stat or special correction refreshes clean draft but preserves dirty manual input',()=>{
 const {c,session}=context();session.id=1;const m=session.tournament.matches[0];m.roundIndex=0;const board={id:m.boardId,scores:[{memberId:m.players[0],roundNumber:1,legNumber:1,won:true,darts:30,average:50.1}],specialEvents:[]};session.boards=[board];
 c.tournamentManualDraft(m);board.scores[0].average=55.7;
 const refreshed=c.tournamentManualDraft(m);assert.equal(refreshed.legs[0][0].average,55.7);
 board.specialEvents.push({memberId:m.players[0],roundNumber:1,legNumber:1,eventType:'180'});const withSpecial=c.tournamentManualDraft(m);assert.equal(withSpecial.specialEvents.length,1);
 withSpecial.dirty=true;withSpecial.legs[0][0].darts='24';board.scores[0].darts=27;
 assert.equal(c.tournamentManualDraft(m),withSpecial);assert.equal(withSpecial.legs[0][0].darts,'24');assert.notEqual(withSpecial.signature,c.boardScoreSignature(board.scores));
});

test('third place has its own bracket card and semifinal loser placeholders',()=>{
 const {c,session}=context();
 const t=session.tournament=createTournament([1,2,3,4,5,6],{groupCount:2,koSlots:4,groupLegs:2,koLegs:[2,3],thirdPlace:true},[1,2]);
 const tree=c.tournamentTreeGraphic(session);
 assert.match(tree.body,/Spiel um Platz 3/);
 assert.match(tree.body,/Verlierer Halbfinale 1/);
 assert.equal(t.matches.at(-1).legsToWin,3);
 assert.throws(()=>createTournament([1,2,3],{groupCount:1,koSlots:2,groupLegs:1,koLegs:[2],thirdPlace:true},[1]),/Halbfinale/);
});

test('Free board mode displays all matches, remote active status and takeover action',()=>{
 const {c,session}=context();session.id=1;session.boards=[{id:1,boardNumber:1,scores:[]},{id:2,boardNumber:2,scores:[]}];session.tournament.config.freeBoards=true;
 const first=session.tournament.matches[0],second=session.tournament.matches.find(m=>m.group===1);
 first.status='active';first.boardId=1;first.bullWinner=first.players[0];first.roundIndex=0;second.boardId=null;
 assert.equal(c.tournamentBoardMatches(1).length,c.tournamentBoardMatches(2).length);
 assert.equal(c.selectTournamentBoardMatch(2,first.id,()=>true),true);
 const remote=c.tournamentBoardCards(session.boards[1]);assert.match(remote,/Läuft auf Board 1/);assert.match(remote,/>Übernehmen<\/button>/);assert.ok(!remote.includes('data-t-manual="'+first.id+'"'));
 assert.equal(c.selectTournamentBoardMatch(2,second.id,()=>true),true);
 assert.match(c.tournamentBoardCards(session.boards[1]),/Ausbullen gewonnen/);
});

test('Busy participants block pending games on other boards until the match ends',()=>{
 const {c,session}=context();
 session.id=1;
 session.boards=[{id:1,boardNumber:1,scores:[]},{id:2,boardNumber:2,scores:[]}];
 session.tournament.config.freeBoards=true;
 const [running,waiting]=session.tournament.matches;
 const id=waiting.players.find(id=>running.players.includes(id));
 session.players.find(p=>p.id===id).name='Team <A>';
 assert.ok(c.selectTournamentBoardMatch(2,waiting.id));
 running.status='active';
 const html=c.tournamentBoardCards(session.boards[1]);
 assert.match(html,/Team &lt;A&gt; spielt auf Board 1/);
 assert.ok(!html.includes(`data-t-play="${waiting.id}"`));
 assert.equal(c.selectTournamentBoardMatch(2,waiting.id),false);
 assert.ok(c.selectTournamentBoardMatch(2,running.id,()=>true));
 running.status='done';
 assert.ok(c.selectTournamentBoardMatch(2,waiting.id,()=>true));
 assert.doesNotMatch(c.tournamentBoardCards(session.boards[1]),/is-blocked/);
});
