const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validateLogo, validateClubName, validateDepartmentName, MAX_LOGO_BYTES } = require('../src/branding');
const wrap = content => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${content}</svg>`;
const upload = svg => ({ name: 'Verein.SVG', svg });
test('SVG paths, internal styles and gradients are accepted, including neutral default logo', () => {
  const svg=wrap('<defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient><style>.logo{fill:url(#g)}</style></defs><path class="logo" d="M0 0 L10 10"/>');
  assert.equal(validateLogo(upload(svg)),svg);
  const existing=fs.readFileSync(path.join(__dirname,'../../frontend/public/logo-dummy.svg'),'utf8');
  assert.equal(validateLogo(upload(existing)),existing);
});
test('File extension, root, size and XML structure are validated server-side', () => {
  for(const payload of [{name:'logo.png',svg:wrap('')},upload('<html/>'),upload('<svg>'),upload(''),upload(wrap('x'.repeat(MAX_LOGO_BYTES)))]) assert.throws(()=>validateLogo(payload),e=>e.statusCode===400);
});
test('Scripts, event handlers, external links, entities and CSS imports are rejected', () => {
  for (const body of ['<script>alert(1)</script>','<path onload="alert(1)"/>','<foreignObject/>','<use href="https://example.com/image.svg#x"/>','<path fill="url(https://example.com/g)"/>','<style>@import "https://example.com/style";</style>','<style>path { fill:u\\72l(https://example.com/a) }</style>']) assert.throws(()=>validateLogo(upload(wrap(body))),e=>e.statusCode===400);
  assert.throws(()=>validateLogo(upload('<!DOCTYPE svg [<!ENTITY x "a">]>'+wrap('&x;'))),e=>e.statusCode===400);
});
test('Club names are trimmed and empty or oversized names rejected',()=>{
  assert.equal(validateClubName('  Dartverein Muster  '),'Dartverein Muster');
  for(const name of ['', ' ', null, 'x'.repeat(121)]) assert.throws(()=>validateClubName(name),e=>e.statusCode===400);
});

test('department names are configurable and validated independently',()=>{
  assert.equal(validateDepartmentName('  Dart-Team  '),'Dart-Team');
  for(const name of ['',null,'x'.repeat(121),'A\nB']) assert.throws(()=>validateDepartmentName(name),e=>e.statusCode===400);
});
