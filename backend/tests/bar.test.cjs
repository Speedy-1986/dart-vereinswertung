const assert = require('node:assert/strict');
const { test } = require('node:test');
const { validateBarSettings, DEFAULT_BAR, paymentPlan, previousAccounts, remainingTestAllocations } = require('../src/bar');

const account = (id,balanceCents,date='2026-12-01',sessionId=id,gameType='Training',memberId=1)=>({id,balanceCents,date,sessionId,gameType,memberId});

test('default disabled, historical prices are represented as integer cents',()=>{
  assert.equal(validateBarSettings(DEFAULT_BAR).enabled,false);
  const input={enabled:true,guests:true,prices:{beer:150,cola:100,water:50},emails:'one@example.org; two@example.org'};
  assert.deepEqual(validateBarSettings(input),{...input,reportTitle:DEFAULT_BAR.reportTitle});
  assert.equal(validateBarSettings({...input,reportTitle:" [Vereinsname] – [Monat] [Jahr] "}).reportTitle,"[Vereinsname] – [Monat] [Jahr]");
  for(const title of ["",null,"x".repeat(251),"Betreff\nBcc"]) assert.throws(()=>validateBarSettings({...input,reportTitle:title}));
  assert.throws(()=>validateBarSettings({...input,prices:{...input.prices,beer:1.5}}));
  assert.throws(()=>validateBarSettings({...input,emails:'invalid'}));
  assert.throws(()=>validateBarSettings({...DEFAULT_BAR,enabled:true}));
});

test('settlement allocates entire outstanding balance, applies credits and distinguishes cash',()=>{
  const plan=paymentPlan([account(2,500),account(1,200),account(3,-150)]);
  assert.equal(plan.amountCents,550);
  assert.deepEqual(plan.allocations,[{id:1,cents:200,cashCents:50},{id:2,cents:500,cashCents:500},{id:3,cents:-150,cashCents:0}]);
  assert.equal(plan.allocations.reduce((n,a)=>n+a.cents,0),plan.amountCents);
  const credit=paymentPlan([account(1,100),account(2,-250)]);
  assert.equal(credit.amountCents,0);
  assert.deepEqual(credit.allocations,[{id:1,cents:100,cashCents:0},{id:2,cents:-100,cashCents:0}]);
});

test('only earlier evenings of the same person contribute, and test debts stay separate',()=>{
  const current=account(4,100,'2026-12-02');
  const list=[account(1,300),account(2,-20),account(3,500,'2026-12-03'),account(5,100,'2026-12-01',5,'Test'),account(6,300,'2026-12-01',6,'Training',2)];
  assert.deepEqual(previousAccounts(current,list).map(a=>a.id),[1,2]);
  assert.deepEqual(previousAccounts({...current,gameType:'Test'},list).map(a=>a.id),[5]);
  assert.deepEqual(previousAccounts({...current,memberId:null},list),[]);
});

test('deleting a test evening preserves surviving cash and balances credit transfers',()=>{
  const allocations=[{id:1,cents:550,cashCents:550},{id:2,cents:300,cashCents:300}];
  assert.deepEqual(remainingTestAllocations(allocations,new Set([1])),[allocations[1]]);
  const withCredit=[{id:1,cents:200,cashCents:50},{id:2,cents:500,cashCents:500},{id:3,cents:-150,cashCents:0}];
  assert.deepEqual(remainingTestAllocations(withCredit,new Set([3])),[{id:1,cents:50,cashCents:50},{id:2,cents:500,cashCents:500}]);
  assert.deepEqual(remainingTestAllocations(withCredit,new Set([1])),[{id:2,cents:500,cashCents:500}]);
  assert.deepEqual(remainingTestAllocations(withCredit,new Set([1,2,3])),[]);
});
