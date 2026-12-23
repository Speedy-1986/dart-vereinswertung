const {test}=require('node:test');const assert=require('node:assert/strict');
const {createTournament,options,refresh}=require('../src/tournament-engine');
function fixture(){return createTournament([1,2,3,4,5,6],{groupCount:2,koSlots:4,groupLegs:2,koLegs:[3,4],groups:[[1,2,3],[4,5,6]]},[10,20]);}
function win(t,a,b,winner){const m=t.matches.find(m=>m.phase==='group'&&m.players.includes(a)&&m.players.includes(b));m.wins=m.players.map(id=>id===winner?2:0);m.winner=winner;m.status='done';}
test('valid combinations require minimum three and equal qualifications without byes',()=>{assert.equal(options(2).length,0);assert.ok(options(7).some(o=>o.groups===2&&o.slots===4));assert.ok(!options(9).some(o=>o.groups===3));});
test('all pairs exactly once, board mapping and full KO bracket',()=>{const t=fixture();assert.equal(t.matches.filter(m=>m.phase==='group').length,6);assert.equal(new Set(t.matches.filter(m=>m.phase==='group').map(m=>m.players.slice().sort().join(','))).size,6);assert.ok(t.matches.filter(m=>m.group===1).every(m=>m.boardId===20));assert.equal(t.matches.filter(m=>m.phase==='ko').length,3);assert.ok(t.matches.filter(m=>m.phase==='ko').every(m=>m.players.every(p=>p===null)));});
test('random distribution includes every participant once and is balanced',()=>{const t=createTournament([1,2,3,4,5,6,7],{groupCount:2,koSlots:4,groupLegs:1,koLegs:[1,1]},[10]);assert.deepEqual(t.groups.flat().sort(),[1,2,3,4,5,6,7]);assert.deepEqual(t.groups.map(g=>g.length).sort(),[3,4]);});
test('invalid assignments rejected',()=>{assert.throws(()=>createTournament([1,2,3,4,5,6],{groupCount:2,koSlots:4,groupLegs:2,koLegs:[3,4],groups:[[1,2,3],[3,4,5]]},[1]));});
test('group winner can be locked before final match; uncertain seed stays placeholder',()=>{const t=fixture();win(t,1,2,1);win(t,1,3,1);refresh(t);assert.equal(t.tables[0][0].fixed,true);assert.equal(t.tables[0][1].fixed,false);assert.equal(t.matches.find(m=>m.id==='k0-0').players[0],1);assert.equal(t.matches.find(m=>m.id==='k1-0').players[0],null);});
test('completed standings propagate and KO winner advances',()=>{const t=fixture();for(const [a,b,w]of [[1,2,1],[1,3,1],[2,3,2],[4,5,4],[4,6,4],[5,6,5]])win(t,a,b,w);refresh(t);assert.deepEqual(t.matches.find(m=>m.id==='k0-0').players,[1,5]);const semi=t.matches.find(m=>m.id==='k0-0');semi.status='done';semi.winner=1;refresh(t);assert.equal(t.matches.find(m=>m.id==='k1-0').players[0],1);});
test('three-way complete tie remains unresolved',()=>{const t=fixture();win(t,1,2,1);win(t,2,3,2);win(t,1,3,3);refresh(t);assert.ok(t.tables[0].every(r=>r.tied&&!r.fixed));});

const {updateTournamentPlan}=require('../src/tournament-engine');
function changePlan(t,changes){
 return updateTournamentPlan(t,{...t.config,groups:t.groups,...changes},[10,20]);
}
test('KO depth changes preserve group results, active matches and board assignments',()=>{
 const t=fixture();
 win(t,1,2,1);
 t.matches[1].status='active';
 t.matches[2].boardId=20;
 refresh(t);
 const next=changePlan(t,{koSlots:2,koLegs:[4]});
 assert.deepEqual(next.matches.filter(m=>m.phase==='group'),t.matches.filter(m=>m.phase==='group'));
 assert.deepEqual(next.tables,t.tables);
 assert.equal(next.matches.filter(m=>m.phase==='ko').length,1);
 assert.throws(()=>changePlan(t,{groupLegs:3}));
});
test('started KO rounds lock independently, including pending parallel matches',()=>{
 const t=fixture();
 t.matches.find(m=>m.id==='k0-0').status='active';
 assert.throws(()=>changePlan(t,{koSlots:2,koLegs:[4]}));
 assert.throws(()=>changePlan(t,{koLegs:[5,4]}));
 const next=changePlan(t,{koLegs:[3,5],thirdPlace:true});
 assert.deepEqual(next.matches.filter(m=>m.round===1&&m.phase==='ko').map(m=>m.legsToWin),[5,5]);
});
test('third place can change during final until either lock applies',()=>{
 const t=fixture();
 for(const [a,b,w]of [[1,2,1],[1,3,1],[2,3,2],[4,5,4],[4,6,4],[5,6,5]])win(t,a,b,w);
 refresh(t);
 for(const m of t.matches.filter(m=>m.phase==='ko'&&m.round===0)){
  m.status='done';m.winner=m.players[0];
 }
 refresh(t);
 t.matches.at(-1).status='active';
 const next=changePlan(t,{thirdPlace:true});
 assert.deepEqual(next.matches.at(-1).players,[5,2]);
 assert.deepEqual(changePlan(next,{thirdPlace:false}).matches,t.matches);
 next.matches.at(-1).status='active';
 assert.throws(()=>changePlan(next,{thirdPlace:false}));
 t.matches.at(-1).status='done';
 assert.throws(()=>changePlan(t,{thirdPlace:true}));
});

test('Free board selection unassigns only pending fixtures and preserves started games',()=>{
 const t=fixture();t.matches[0].status='active';t.matches[0].roundIndex=0;
 const free=changePlan(t,{freeBoards:true});assert.equal(free.matches[0].boardId,t.matches[0].boardId);assert.ok(free.matches.slice(1).every(m=>m.boardId===null));
 const fixed=changePlan(free,{freeBoards:false});assert.ok(fixed.matches.every(m=>m.boardId!=null));assert.equal(fixed.matches[0].roundIndex,0);
});
