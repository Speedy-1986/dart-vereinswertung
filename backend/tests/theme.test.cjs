const {test} = require('node:test');
const assert = require('node:assert/strict');
const {DEFAULT_COLORS,validateColors} = require('../src/theme');
test('existing installations keep thirteen default colors',()=>{
 assert.equal(Object.keys(DEFAULT_COLORS).length,13);
 assert.deepEqual(validateColors({}),DEFAULT_COLORS);
 assert.equal(validateColors({club:'#123456'})['header-text'],'#fffdf7');
 assert.equal(validateColors({'header-text':'#ABCDEF'})['header-text'],'#abcdef');
});
test('custom colors survive storage and preserve missing defaults',()=>{
 const colors=validateColors({club:'#AABBCC',bg:'#123456'});
 assert.equal(colors.club,'#aabbcc');
 assert.equal(colors.bg,'#123456');
 assert.deepEqual(validateColors(JSON.parse(JSON.stringify(colors))),colors);
 assert.equal(DEFAULT_COLORS.club,'#5b2866');
});
test('invalid colors and unknown properties rejected',()=>{
 for(const value of [null,[],{club:'red'},{club:'#123'},{club:'url(x)'},{unknown:'#ffffff'},{club:123}]) assert.throws(()=>validateColors(value),e=>e.statusCode===400);
});
