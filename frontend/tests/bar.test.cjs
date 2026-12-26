const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ctx={Intl,Date};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/bar.js'),'utf8'),ctx);
test('cash amounts are parsed exactly without float rounding',()=>{
  for (const [value,result] of [['1,50',150],['0.10',10],['20',2000],['0',0],['1.999',null],['-1',null],['',null]]) assert.equal(ctx.barCents(value),result);
});
test('monthly summary has aggregate values only',()=>{
  const report={month:'2026-12',drinks:[{drink:'beer',count:3,valueCents:450}],count:3,valueCents:450,paidCents:300,openCents:150,oldPaymentsCents:100,receiptsCents:400};
  const text=ctx.barEmailText(report);
  assert.ok(text.includes('Dezember 2026'));
  assert.ok(text.includes('Bier: 3'));
  assert.ok(text.includes('4,50'));
  assert.ok(text.includes('4,00'));
});

test('evening selector only uses open evenings and chooses the only active evening',()=>{
  ctx.state={sessions:[{id:1,playedOn:'2026-12-19',closed:true},{id:2,playedOn:'2026-12-18',closed:false}],settings:{developmentMode:false}};
  assert.deepEqual(Array.from(ctx.barSessionList(),s=>s.id),[2]);
  assert.equal(ctx.chooseBarSession(1),2);
  ctx.state.sessions.push({id:3,playedOn:'2026-12-19',closed:false});
  assert.deepEqual(Array.from(ctx.barSessionList(),s=>s.id),[3,2]);
  assert.equal(ctx.chooseBarSession(2),2);
  ctx.state.sessions.forEach(s=>s.closed=true);
  assert.equal(ctx.chooseBarSession(null),null);
  assert.equal(ctx.chooseBarSession(null,1),1);
  ctx.state.sessions[0].gameType='Test';
  assert.equal(ctx.chooseBarSession(null,1),null);
  ctx.state.settings.developmentMode=true;
  assert.equal(ctx.chooseBarSession(null,1),1);
});

test('quick menu omits euro amounts, billing retains them',()=>{
  ctx.escapeHtml=String;
  ctx.state={settings:{bar:{prices:{beer:150,cola:100,water:50}},developmentMode:false}};
  const account={name:'Anna',key:'m:1',status:'open',drinks:[{drink:'beer',count:1,priceCents:150}],totalCents:150,allocatedCents:0,balanceCents:150,previousCents:0,dueCents:150,creditCents:0,previous:[]};
  const quick=ctx.barAccountHtml(account,false,{closedAt:null});
  const billing=ctx.barAccountHtml(account,true,{closedAt:null});
  assert.doesNotMatch(quick,/€|Betrag des Abends/);
  assert.match(billing,/€|Betrag des Abends/);
});

test('quick menu moves closed accounts below open accounts without status text',()=>{
  const closed={key:'g:1',name:'Gast',status:'paid',guest:true,drinks:[],totalCents:100};
  const open={key:'m:1',name:'Anna',status:'open',guest:false,drinks:[],totalCents:0};
  assert.deepEqual(Array.from(ctx.barSortedAccounts([closed,open]),a=>a.key),['m:1','g:1']);
  ctx.state={settings:{bar:{guests:false,prices:{beer:150,cola:100,water:50}},developmentMode:false}};
  const html=ctx.barEveningHtml({accounts:[closed,open],session:{closedAt:null}});
  assert.ok(html.indexOf('Anna')<html.indexOf('Gast'));
  assert.match(html,/is-closed/);
  assert.doesNotMatch(html,/Offen|Bezahlt|Angeschrieben|€/);
  vm.runInContext("barState.view='billing'",ctx);
  const billing=ctx.barEveningHtml({accounts:[closed,open],session:{closedAt:null}});
  assert.ok(billing.indexOf('Anna')<billing.indexOf('Gast'));
  assert.match(billing,/Bezahlt/);
  assert.match(billing,/€/);
  vm.runInContext("barState.view='quick'",ctx);
});

test('billing places the selected account above the participant list and labels the test report',()=>{
  ctx.state={settings:{bar:{prices:{beer:150,cola:100,water:50}},developmentMode:false}};
  ctx.escapeHtml=String;
  const account={name:'Anna',key:'m:1',status:'open',drinks:[],totalCents:0,allocatedCents:0,balanceCents:0,previousCents:0,dueCents:0,creditCents:0,previous:[]};
  vm.runInContext("barState.view='billing';barState.selected='m:1'",ctx);
  const html=ctx.barEveningHtml({accounts:[account],session:{closedAt:null}});
  assert.ok(html.indexOf('class="bar-account')<html.indexOf('class="bar-people"'));
  assert.match(html,/tabindex="-1"/);
  assert.match(ctx.barMonthLabel({month:'2026-12',test:true}),/Test/);
  vm.runInContext("barState.view='quick';barState.selected=null",ctx);
});

test('closed billing statuses show money and a note rather than a lock',()=>{
  assert.match(ctx.barStatus({status:'paid'}),/Bezahlt.*💶/);
  assert.match(ctx.barStatus({status:'written'}),/Angeschrieben.*📝/);
  assert.doesNotMatch(ctx.barStatus({status:'paid'})+ctx.barStatus({status:'written'}),/🔒/);
});

test('settled accounts can be unlocked and corrected in closed evenings without development mode',()=>{
  ctx.state={settings:{bar:{prices:{beer:150,cola:100,water:50}},developmentMode:false}};
  ctx.escapeHtml=String;
  const account={id:1,name:'Anna',key:'m:1',status:'paid',drinks:[],totalCents:0,allocatedCents:0,balanceCents:0,previousCents:0,dueCents:0,creditCents:0,previous:[]};
  const closed={closedAt:'2026-12-19'};
  const locked=ctx.barAccountHtml(account,true,closed);
  assert.match(locked,/id="barUnlock"/);
  assert.match(locked,/data-bar-drink="beer" disabled/);
  const reopened=ctx.barAccountHtml({...account,status:'open',correctionOpen:true},true,closed);
  assert.doesNotMatch(reopened,/id="barUnlock"/);
  assert.doesNotMatch(reopened,/data-bar-drink="beer" disabled/);
  assert.match(reopened,/id="barPay"/);
});

test('payment history exposes cancellation only for an open account and separates credit in the monthly report',()=>{
  const payment={id:1,amountCents:600,givenCents:1000,paidAt:'2026-12-19T20:00:00Z',voidedAt:null};
  ctx.escapeHtml=String;
  assert.match(ctx.barPaymentHistory({payments:[payment]},true),/data-bar-cancel-payment="1"/);
  assert.doesNotMatch(ctx.barPaymentHistory({payments:[payment]},false),/Zahlung stornieren/);
  assert.match(ctx.barPaymentHistory({payments:[{...payment,voidedAt:'2026-12-20'}]},true),/Storniert/);
  assert.doesNotMatch(ctx.barPaymentHistory({payments:[{...payment,voidedAt:'2026-12-20'}]},true),/Zahlung stornieren/);
  assert.ok(ctx.barFinanceRows({creditCents:600}).some(row=>row[0].includes('Guthaben')&&row[1]===600));
});
test('closing does not ask to write off zero balances or credits',async()=>{
  ctx.api=async()=>({accounts:[{id:1,status:'open',balanceCents:-600},{id:2,status:'open',balanceCents:0}]});
  assert.equal(Object.keys(await ctx.barCloseConfirmation(1)).length,0);
});

test('one shared report title expands the four placeholders for the selected month',()=>{
  const report={month:'2026-03'};
  const settings={clubName:'Musterverein & Freunde',departmentName:'Dart-Team',bar:{}};
  assert.equal(ctx.barReportTitle(report,settings),'Getränkeabrechnung – März 2026');
  settings.bar.reportTitle='[Vereinsname] · [Abteilung] · [Monat] [Jahr]';
  assert.equal(ctx.barReportTitle(report,settings),'Musterverein & Freunde · Dart-Team · März 2026');
  assert.equal(ctx.barReportTitle({...report,test:true},settings),'Musterverein & Freunde · Dart-Team · März 2026 · Test');
  settings.bar.reportTitle='[monat] [Jahr] – [Abteilung]';
  assert.equal(ctx.barReportTitle(report,settings),'März 2026 – Dart-Team');
});

test('billing sums all evening charges including guests and excludes old balances', () => {
  const accounts = ['open', 'paid', 'written'].map((status, index) => ({
    key: String(index), name: 'Test', guest: index === 1, drinks: [], status,
    totalCents: [120, 200, 150][index], dueCents: 900
  }));
  vm.runInContext("barState.view='billing';barState.selected=null", ctx);
  try {
    const html = ctx.barEveningHtml({accounts, session: {}});
    assert.ok(html.includes('Summe des Abends <strong>'+ctx.barMoney(470)));
    assert.ok(ctx.barEveningHtml({accounts: [], session: {}}).includes(ctx.barMoney(0)));
  } finally {
    vm.runInContext("barState.view='quick'", ctx);
  }
  assert.doesNotMatch(ctx.barEveningHtml({accounts, session: {}}), /Summe des Abends/);
});
