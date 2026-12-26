const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../public/seasonal.js'), 'utf8');
const themes = vm.runInNewContext(source + '\nseasonalThemes');

test('Seasonal windows include both endpoints and use local dates', () => {
  for (const [date, expected] of [
    ['2026-10-23', ''], ['2026-10-24', 'halloween'], ['2026-11-07', 'halloween'],
    ['2026-11-08', ''], ['2026-11-30', ''], ['2026-12-01', 'snow'],
    ['2026-12-16', 'snow'], ['2026-12-17', 'snow christmas'],
    ['2026-12-27', 'snow christmas'], ['2026-12-28', 'snow newyear'],
    ['2026-12-31', 'snow newyear'], ['2027-01-01', 'snow newyear'],
    ['2027-01-02', 'snow'], ['2027-01-31', 'snow'], ['2027-02-01', ''],
    ['2027-03-20', ''], ['2027-03-21', 'easter'], ['2027-04-04', 'easter'],
    ['2027-04-05', ''], ['2028-04-16', 'easter']
  ]) {
    assert.equal(themes(new Date(date + 'T00:00:00')).join(' '), expected, date);
  }
});
