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
