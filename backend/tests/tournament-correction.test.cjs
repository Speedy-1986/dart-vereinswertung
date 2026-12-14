const {test}=require('node:test'),assert=require('node:assert/strict');
const {createTournament}=require('../src/tournament-engine');const {prepareCorrection}=require('../src/tournament-correction');
const setup=()=>{const t=createTournament([1,2,3,4,5,6],{groupCount:2,koSlots:4,groupLegs:1,koLegs:[1,1],groups:[[1,2,3],[4,5,6]]},[1,2]);const m=t.matches[0];m.status='done';m.winner=m.players[0];m.wins=[1,0];return {t,m};};
const leg=(winner=0)=>[0,1].map(p=>({won:p===winner,darts:30,average:50.1}));
test('completed group result can be corrected before KO starts',()=>{const {t,m}=setup();prepareCorrection(t,m.id,[leg(1)],[],501);assert.equal(m.winner,m.players[1]);assert.deepEqual(m.wins,[0,1]);});
test('even stats-only group correction is blocked after any KO starts',()=>{const {t,m}=setup();t.matches.find(x=>x.phase==='ko').status='active';assert.throws(()=>prepareCorrection(t,m.id,[leg()],[],501),/Folgespiel/);});
test('KO correction is blocked once its successor started',()=>{const {t}=setup();const m=t.matches.find(x=>x.phase==='ko');m.status='done';m.players=[1,4];m.wins=[1,0];t.matches.at(-1).status='active';assert.throws(()=>prepareCorrection(t,m.id,[leg()],[],501),/Folgespiel/);});
test('removing all legs reopens match and clears winner',()=>{const {t,m}=setup();prepareCorrection(t,m.id,[],[],501);assert.equal(m.status,'active');assert.equal(m.winner,null);});
test('invalid specials fail before persistence',()=>{const {t,m}=setup();assert.throws(()=>prepareCorrection(t,m.id,[leg()],[{memberId:m.players[1],gameIndex:0,eventType:'HIGH_FINISH',value:120}],501),/High Finish/);});
