const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../../frontend/public/tournament.js'), 'utf8');

function fixture(phase, closed, locked) {
  const match = {id:phase==='group'?'g1':'k0-0',phase,group:0,round:0,boardId:1,players:[1,2],
    roundIndex:3,legsToWin:1,wins:[1,0],winner:1,bullWinner:2,status:'done'};
  const matches = [match];
  if (locked) matches.push({id:'k1-0',phase:'ko',boardId:2,status:'active',sources:[{winner:match.id}]});
  const board = {id:1,scores:[{roundNumber:4,legNumber:7,memberId:1,darts:23,average:65.3,won:true},
    {roundNumber:4,legNumber:7,memberId:2,darts:24,average:48.2,won:false}],
    specialEvents:[{roundNumber:4,legNumber:7,memberId:1,eventType:'HIGH_FINISH',value:120}]};
  const session = {id:1,closed,players:[{id:1,name:'Anna'},{id:2,name:'Ben'}],boards:[board],
    tournament:{matches,config:{koSlots:4}}};
  const ctx = {state:{activeSession:session},escapeHtml:String,participantLabel:()=>'Spieler',
    boardScoreSignature:JSON.stringify,specialEventSignature:JSON.stringify};
  vm.runInNewContext(source,ctx);
  return {ctx,board,session};
}

for (const phase of ['group','ko']) {
  for (const closed of [true,false]) test(phase+' history, closed='+closed,()=>{
    const {ctx,board,session}=fixture(phase,closed,!closed);
    const before=structuredClone(session);
    const html=ctx.tournamentBoardCards(board);
    for(const text of ['<details','<summary','Schreibgeschützt','Details schließen','Ausbullen: Ben','65,3','48,2','HF 120','>23<','>24<','round-card-header','history-win won','history-win"','class="score-input"','darts-group','average-group']) assert.ok(html.includes(text),text);
    assert.doesNotMatch(html,/<input|<button|<form|data-t-select/);
    assert.deepEqual(session,before);
  });
  test(phase+' remains correctable before successor starts',()=>{
    const {ctx,board,session}=fixture(phase,false,false);
    assert.ok(ctx.selectTournamentBoardMatch(1,session.tournament.matches[0].id));
    assert.match(ctx.tournamentBoardCards(board),/data-t-manual-field/);
  });
}
