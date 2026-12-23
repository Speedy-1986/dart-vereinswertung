const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');

function harness() {
  const saved = new Map();
  const context = vm.createContext({ structuredClone, console, URL, File,
    isTeamGame: require("../../backend/src/tournament-engine").isTeamGame,
    SCORING_STORAGE_KEY: 'test-scoring', SCORING_THEME_KEY: 'test-theme',
    state: { settings: {}, members: [{ id: 101, name: 'Individual' }], sessions: [{ id: 1 }], activeBoardId: 7,
      boardDrafts: {}, rankingSort: { key: 'average', direction: 'desc' } },
    window: { sessionStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) }, localStorage: { getItem: () => 'dark' } },
    document: { querySelector: () => null },
    syncBoardDraftFromDom() {}, normalizeDraft() {}, enterScoringFullscreen() {}, queueLiveScoring() {}, render() {},
    checkLiveBeforeScoring: async () => true,
    showToast(message) { context.lastToast = message; },
    liveSyncLabel: () => 'Live',
    loadSession: async () => {},
    RANKING_SORT_COLUMNS: { average: { value: row => Number(row.average) } }
  });
  vm.runInContext(source.match(/^const DESIGN_COLORS = .*;$/m)[0], context);
  for (const name of ['designColor', 'memberName', 'selectedSessionMembers', 'availablePlayersForSelect', 'participantLabel', 'startScoring',
    'scoringThrower', 'currentScoringPlayer', 'applyVisit', 'undoScoringVisit', 'evaluateScoringVisit', 'canOpenWith', 'canFinishWith',
    'isOneSeventyOneVisit', 'isChipsVisit', 'gameTarget', 'escapeHtml', 'abbreviateName', 'scoringTheme', 'scoringLegNumber',
    'liveAveragePart', 'scoringAverageSet', 'parseDecimal', 'roundLegAverage', 'formatLegAverage', 'calculateAverageForPoints',
    'averageFromLegParts', 'dartKindLabel', 'visitDartDetails', 'renderChalkboard', 'renderThrowInput', 'modifierButtonLabel',
    'checkoutSuggestionsForCurrentVisit', 'dartsLeftForCheckout', 'checkoutRoutes', 'checkoutSegmentList', 'renderCheckoutSuggestions',
    'persistScoringState', 'restoreScoringState', 'clearScoringState', 'emptyGameStats', 'canvasTextLines', 'wrapCanvasText',
    'clubLogoUrl', 'drawExportHeader', 'shareRankingImage', 'sortedRankingRows', 'deNumber', 'renderRankingTable']) {
    const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
    assert.ok(start >= 0, name);
    vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), context);
  }
  context.rankingSortButton = key => key;
  context.state.activeSession = { id: 1, gameType: 'Team-Spiel', gameMode: '501', finishMode: 'Double OUT', checkinMode: 'Straight IN',
    players: [
      { id: 101, name: 'Team One', roster: [{ id: 1, name: 'T1S1' }, { id: 2, name: 'T1S2' }] },
      { id: 102, name: 'Team Two', roster: [{ id: 3, name: 'T2S1' }, { id: 4, name: 'T2S2' }, { id: 5, name: 'T2S3' }] }
    ], boards: [{ id: 7, boardNumber: 1, scores: [] }] };
  context.state.boardDrafts[7] = [{ games: [1, 2, 3], players: [101, 102].map(memberId => ({ memberId, stats: [{}, {}, {}] })) }];
  return context;
}

function visit(context, darts = [1, 1, 1], kinds = ['SINGLE', 'SINGLE', 'SINGLE']) {
  Object.assign(context.state.scoring, { darts, dartKinds: kinds, dartTouched: [true, true, true] });
  return context.applyVisit();
}

test('Unequal two/three member rosters alternate teams and rotate independently with shared remaining', async () => {
  const c = harness();
  await c.startScoring(7);
  const names = [];
  for (let i = 0; i < 12; i++) names.push(visit(c).playerName);
  assert.deepEqual(names, ['T1S1', 'T2S1', 'T1S2', 'T2S2', 'T1S1', 'T2S3', 'T1S2', 'T2S1', 'T1S1', 'T2S2', 'T1S2', 'T2S3']);
  for (const player of c.state.scoring.players) {
    assert.equal(player.remaining, 483);
    assert.equal(player.visits.length, 6);
    assert.equal(player.thrownDarts, 18);
    assert.equal(player.currentThrower.name, player.roster[0].name);
    assert.equal(player.visits[0].throwerId, player.roster[0].id);
  }
  assert.equal(c.state.scoring.history[3].throwerName, 'T2S2');
});

test('Every leg rotates through the interleaved team members in training and tournaments', async () => {
  for (const bullWinner of [null, 101, 102]) {
    const c = harness();
    const round = c.state.boardDrafts[7][0];
    c.state.activeSession.players[1].roster.pop();
    if (bullWinner) c.state.activeSession.gameType = 'Teams-Turnier';
    const match = bullWinner ? { id: 'match', roundIndex: 0, bullWinner } : null;
    const order = bullWinner === 102 ? ['T2S1', 'T1S1', 'T2S2', 'T1S2'] : ['T1S1', 'T2S1', 'T1S2', 'T2S2'];
    for (let leg = 0; leg < 8; leg++) {
      await c.startScoring(7, match);
      assert.equal(c.state.scoring.legIndex, leg);
      const names = Array.from({ length: 8 }, () => visit(c).playerName);
      assert.deepEqual(names, Array.from({ length: 8 }, (_, i) => order[(leg + i) % order.length]));
      round.players[0].stats[leg].won = true;
    }
  }
});

test('Unequal roster lengths advance independently across legs, including undo and recovery', async () => {
  const c = harness();
  const beginnings = ['T1S1', 'T2S1', 'T1S2', 'T2S2', 'T1S1', 'T2S3', 'T1S2', 'T2S1'];
  for (let leg = 0; leg < beginnings.length; leg++) {
    await c.startScoring(7);
    assert.equal(c.state.scoring.legIndex, leg);
    assert.equal(c.scoringThrower(c.currentScoringPlayer()).name, beginnings[leg]);
    assert.equal(visit(c).playerName, beginnings[leg]);
    c.undoScoringVisit();
    c.persistScoringState();
    c.state.scoring = null;
    assert.equal(await c.restoreScoringState(), true);
    assert.equal(c.currentScoringPlayer().currentThrower.name, beginnings[leg]);
    assert.equal(visit(c).playerName, beginnings[leg]);
    c.state.boardDrafts[7][0].players[0].stats[leg].won = true;
  }
});

test('Correction and restored snapshots preserve the actual thrower using visit counts', async () => {
  const c = harness();
  await c.startScoring(7);
  for (let i = 0; i < 5; i++) visit(c);
  c.undoScoringVisit();
  assert.equal(c.state.scoring.view, 'throw');
  assert.equal(c.scoringThrower(c.currentScoringPlayer()).name, 'T1S1');
  assert.equal(c.currentScoringPlayer().currentThrower.name, 'T1S1');
  assert.equal(c.currentScoringPlayer().visits.length, 2);
  assert.equal(visit(c, [20, 1, 5]).playerName, 'T1S1');
  assert.equal(c.scoringThrower(c.currentScoringPlayer()).name, 'T2S3');
  c.persistScoringState();
  c.state.scoring = null;
  assert.equal(await c.restoreScoringState(), true);
  assert.equal(c.scoringThrower(c.currentScoringPlayer()).name, 'T2S3');
  assert.equal(c.currentScoringPlayer().currentThrower.name, 'T2S3');
  assert.equal(visit(c).playerName, 'T2S3');
  // Older history snapshots need no separate mutable teammate counter.
  for (const entry of c.state.scoring.history) for (const player of entry.players) delete player.currentThrower;
  c.undoScoringVisit();
  assert.equal(c.currentScoringPlayer().currentThrower.name, 'T2S3');
  assert.equal(c.currentScoringPlayer().visits.length, 2);
});

test('Bust, misses and failed double-in count as visits; correction of checkout restores teammate', async () => {
  const c = harness();
  c.state.activeSession.checkinMode = 'Double IN';
  await c.startScoring(7);
  visit(c); // fails double in
  assert.equal(c.state.scoring.players[0].remaining, 501);
  assert.equal(c.state.scoring.players[0].currentThrower.name, 'T1S2');
  visit(c, [0, 0, 0], ['MISS', 'MISS', 'MISS']);
  c.currentScoringPlayer().remaining = 20;
  c.currentScoringPlayer().opened = true;
  visit(c, [60, 60, 60], ['TRIPLE', 'TRIPLE', 'TRIPLE']);
  assert.equal(c.state.scoring.players[0].visits.at(-1).bust, true);
  assert.equal(c.state.scoring.players[0].remaining, 20);
  visit(c);
  visit(c, [20, 0, 0], ['DOUBLE', 'MISS', 'MISS']);
  assert.equal(c.state.scoring.legComplete, true);
  c.undoScoringVisit();
  assert.equal(c.state.scoring.legComplete, false);
  assert.equal(c.currentScoringPlayer().remaining, 20);
  assert.equal(c.scoringThrower(c.currentScoringPlayer()).name, 'T1S1');
});

test('Special animations report the actual teammate and preserve team identity', async () => {
  for (const [darts, kinds, flag] of [
    [[60, 60, 60], ['TRIPLE', 'TRIPLE', 'TRIPLE'], 'oneEightyThrown'],
    [[57, 57, 57], ['TRIPLE', 'TRIPLE', 'TRIPLE'], 'oneSeventyOneThrown'],
    [[20, 1, 5], ['SINGLE', 'SINGLE', 'SINGLE'], 'chipsThrown']
  ]) {
    const c = harness();
    await c.startScoring(7);
    const result = visit(c, darts, kinds);
    assert.equal(result[flag], true);
    assert.equal(result.playerName, 'T1S1');
    assert.equal(c.state.scoring.players[0].memberId, 101);
  }
});

test('Team names resolve only in team games and selectors cannot offer individual members', () => {
  const c = harness();
  assert.equal(c.memberName(101), 'Team One');
  assert.equal(c.availablePlayersForSelect(999).length, 2);
  c.state.members.push({ id: 999, name: 'Another individual' });
  assert.equal(c.availablePlayersForSelect(999).length, 2);
  c.state.activeSession.gameType = 'Training';
  assert.equal(c.memberName(101), 'Individual');
  assert.equal(c.availablePlayersForSelect(999).length, 3);
});

test('Roster validation rejects zero, seven, duplicate or incomplete teams before remote overwrite', async () => {
  for (const invalid of ['zero', 'seven', 'duplicate', 'short', 'missing']) {
    const c = harness();
    const round = c.state.boardDrafts[7][0];
    if (invalid === 'zero') round.players = [];
    if (invalid === 'seven') {
      c.state.activeSession.players = Array.from({ length: 7 }, (_, i) => ({ id: i + 101, name: `Team ${i}`, roster: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] }));
      round.players = c.state.activeSession.players.map(team => ({ memberId: team.id, stats: [] }));
    }
    if (invalid === 'duplicate') round.players[1].memberId = 101;
    if (invalid === 'short') c.state.activeSession.players[0].roster.pop();
    if (invalid === 'missing') delete c.state.activeSession.players[0].roster;
    let checked = false;
    c.checkLiveBeforeScoring = async () => { checked = true; return true; };
    await c.startScoring(7);
    assert.equal(c.state.scoring, undefined, invalid);
    assert.equal(checked, false, invalid);
    assert.match(c.lastToast, /1 bis 6 Teams/);
  }
  const c = harness();
  c.state.boardDrafts[7][0].players.pop();
  await c.startScoring(7);
  assert.equal(c.state.scoring.players.length, 1);
});

test('Throw input emphasizes actual member; chalkboard and rankings include escaped roster names', async () => {
  const c = harness();
  c.state.activeSession.players[0].roster[0].name = 'Alice <One>';
  await c.startScoring(7);
  assert.match(c.renderThrowInput(), /<h2>Alice &lt;One&gt;<\/h2>/);
  assert.match(c.renderThrowInput(), /throw-team-name">Team One/);
  assert.match(c.renderChalkboard(), /Am Wurf: <strong>Alice &lt;One&gt;/);
  visit(c);
  assert.match(c.renderChalkboard(), /Als Nächstes: <strong>T1S2/);
  const html = c.renderRankingTable([{ name: 'Team One', roster: c.state.activeSession.players[0].roster, average: 20, gameCount: 1, wonGames: 1 }]);
  assert.match(html, /ranking-roster/);
  assert.match(html, /Alice &lt;One&gt; · T1S2/);
});

test('Ranking image measures all roster lines and long unbroken names without clipping', async () => {
  const c = harness();
  const draws = [];
  let canvas;
  const context = { measureText: text => ({ width: [...String(text)].length * 10 }), scale() {}, fillRect() {},
    fillText(text, x, y) { draws.push({ text, x, y, font: this.font, align: this.textAlign }); } };
  c.document.createElement = tag => {
    assert.equal(tag, 'canvas');
    canvas = { getContext: () => context };
    return canvas;
  };
  c.loadCanvasImage = async () => null;
  c.canvasBlob = async () => new Blob(['image']);
  c.navigator = { canShare: () => true, share: async () => {} };
  c.rankingTitle = () => 'Teams';
  c.rankingModeLabel = () => 'Team-Spiel';
  c.deDate = () => '04.12.2026';
  c.rankingSpecialLines = () => [];
  const roster = Array.from({ length: 24 }, (_, i) => ({ id: i, name: `Member${i} ${'Longname'.repeat(7)}` }));
  await c.shareRankingImage({ rows: [{ name: 'Team One', roster, average: 40, gameCount: 3, wonGames: 2 }] });
  assert.equal(c.lastToast, 'Ranking-Bild geteilt');
  const rosterDraws = draws.filter(draw => draw.font === '650 16px Inter, system-ui, sans-serif');
  const drawn = rosterDraws.map(draw => draw.text).join('').replace(/\s/g, '');
  assert.equal(drawn, roster.map(member => member.name).join(' · ').replace(/\s/g, ''));
  assert.ok(rosterDraws.length > roster.length);
  assert.ok(rosterDraws.every(draw => context.measureText(draw.text).width <= 360));
  assert.ok(draws.every(draw => draw.y < canvas.height - 10));
  const specials = draws.find(draw => draw.text === 'Sonderwertungen');
  assert.ok(specials.y > rosterDraws.at(-1).y + 22);
});

test('Tournament bull winner starts first leg and alternate starter starts second',async()=>{
 const c=harness();c.state.activeSession.gameType='Teams-Turnier';
 await c.startScoring(7,{id:'g1',roundIndex:0,bullWinner:102});
 assert.equal(c.state.scoring.currentPlayerIndex,1);
 assert.equal(c.state.scoring.tournamentMatchId,'g1');
 c.state.boardDrafts[7][0].players[1].stats[0]={won:true,darts:30,average:50.1};
 await c.startScoring(7,{id:'g1',roundIndex:0,bullWinner:102});
 assert.equal(c.state.scoring.currentPlayerIndex,0);
});
