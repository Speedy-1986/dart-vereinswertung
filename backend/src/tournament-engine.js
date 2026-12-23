const { randomInt } = require('node:crypto');
const fail = message => { throw Object.assign(new Error(message), { statusCode: 400 }); };
const isTournament = type => ['Turnier', 'Quartalsturnier', 'Teams-Turnier'].includes(type);
const isTeamGame = type => ['Team-Spiel', 'Teams-Turnier'].includes(type);
function options(n) {
  const result=[];
  for(let groups=1; groups<=Math.floor(n/3); groups++) for(let slots=2;slots<=n;slots*=2) {
    if(slots%groups===0 && slots/groups<=Math.floor(n/groups)) result.push({groups,slots});
  }
  return result;
}
function shuffled(ids) {
  const a=[...ids]; for(let i=a.length-1;i>0;i--) { const j=randomInt(i+1); [a[i],a[j]]=[a[j],a[i]]; } return a;
}
function createTournament(ids, config, boards) {
  const {groupCount,koSlots,groupLegs,koLegs}=config;
  if(!options(ids.length).some(o=>o.groups===groupCount&&o.slots===koSlots)) fail('Gruppen/KO-Kombination nicht möglich: mindestens drei je Gruppe, gleich viele Qualifizierte und keine Freilose.');
  if(!boards.length) fail('Bitte zuerst mindestens ein Board anlegen.');
  const depth=Math.log2(koSlots);
  const thirdPlace=config.thirdPlace===true;
  const freeBoards=config.freeBoards===true;
  if(thirdPlace&&koSlots<4)fail('Für Platz 3 ist ein Halbfinale erforderlich.');
  if(!Number.isInteger(groupLegs)||groupLegs<1||groupLegs>20||!Array.isArray(koLegs)||koLegs.length!==depth||koLegs.some(n=>!Number.isInteger(n)||n<1||n>20)) fail('Legs bis zum Sieg müssen zwischen 1 und 20 liegen.');
  let groups=config.groups || Array.from({length:groupCount},()=>[]);
  if(!config.groups) shuffled(ids).forEach((id,i)=>groups[i%groupCount].push(id));
  const flat=groups.flat();
  if(groups.length!==groupCount||groups.some(g=>!Array.isArray(g)||g.length<3)||flat.length!==ids.length||new Set(flat).size!==ids.length||flat.some(id=>!ids.includes(id))) fail('Jeder Teilnehmer muss genau einer Gruppe angehören; mindestens drei pro Gruppe.');
  const t={config:{groupCount,koSlots,groupLegs,koLegs,thirdPlace,freeBoards},groups,matches:[],revision:1};
  let seq=1;
  groups.forEach((g,gi)=>{
    // Circle method: one round per rotation, each pairing exactly once.
    const ring=[...g];if(ring.length%2)ring.push(null);
    for(let r=0;r<ring.length-1;r++) {
      for(let i=0;i<ring.length/2;i++) if(ring[i]!=null&&ring[ring.length-1-i]!=null) t.matches.push({id:'g'+seq++,phase:'group',group:gi,round:r,players:[ring[i],ring[ring.length-1-i]],boardId:freeBoards?null:boards[gi%boards.length],legsToWin:groupLegs,status:'pending',wins:[0,0]});
      ring.splice(1,0,ring.pop());
    }
  });
  const qualifiers=koSlots/groupCount;
  if(groups.some(g=>g.length<qualifiers)) fail('Für diesen KO-Start hat eine Gruppe zu wenige Teilnehmer.');
  const seeds=[];
  for(let rank=0;rank<qualifiers;rank++) for(let group=0;group<groupCount;group++) seeds.push({group,rank});
  // Pair highest seeds with lowest seeds; group winners are spread over the bracket.
  let previous=[];
  for(let round=0;round<depth;round++) {
    const current=[];const count=koSlots/(2**(round+1));
    for(let i=0;i<count;i++) {
      const id=`k${round}-${i}`;
      const sources=round===0?[seeds[i],seeds[koSlots-1-i]]:[{winner:previous[i*2]},{winner:previous[i*2+1]}];
      t.matches.push({id,phase:'ko',round,sources,players:[null,null],boardId:freeBoards?null:boards[i%boards.length],legsToWin:koLegs[round],status:'pending',wins:[0,0]});current.push(id);
    }
    previous=current;
  }
  if(thirdPlace){
    const final=t.matches.at(-1);
    t.matches.push({...final,id:'third',thirdPlace:true,players:[null,null],wins:[0,0],
      sources:final.sources.map(source=>({...source,loser:true})),boardId:freeBoards?null:(boards[1]??boards[0])});
  }
  return refresh(t);
}
function standings(t,gi) {
  const rows=t.groups[gi].map(id=>({id,points:0,for:0,against:0,remaining:0}));const byId=new Map(rows.map(r=>[r.id,r]));
  const matches=t.matches.filter(m=>m.phase==='group'&&m.group===gi);
  for(const m of matches) {
    if(m.status!=='done') {m.players.forEach(id=>byId.get(id).remaining++);continue;}
    m.players.forEach((id,i)=>{const r=byId.get(id);r.points+=m.wins[i]>m.wins[1-i]?1:0;r.for+=m.wins[i];r.against+=m.wins[1-i];});
  }
  const base=(a,b)=>b.points-a.points || (b.for-b.against)-(a.for-a.against);
  // Direct comparison is the mini-table among participants tied on points and leg difference.
  for(const r of rows) {
    const tied=rows.filter(x=>base(r,x)===0).map(x=>x.id);
    r.direct=matches.filter(m=>m.status==='done'&&m.players.every(id=>tied.includes(id))&&m.winner===r.id).length;
  }
  const compare=(a,b)=>base(a,b)||b.direct-a.direct;
  const order=t.tieOrders?.[gi];
  rows.sort((a,b)=>compare(a,b)||(order?order.indexOf(a.id)-order.indexOf(b.id):0));
  const complete=matches.every(m=>m.status==='done');
  rows.forEach((r,rank)=>{
    const tied=rows.filter(x=>compare(r,x)===0);
    r.fixed=complete?(tied.length===1||Boolean(order)):rows.every(x=>x.id===r.id || x.points>r.points+r.remaining || r.points>x.points+x.remaining);
    r.rank=rank+1;r.tied=complete&&tied.length>1&&!order;
  });
  return rows;
}
function resolveSource(t,s) {
  if(!s.winner)return t.tables[s.group][s.rank]?.fixed?t.tables[s.group][s.rank].id:null;
  const previous=t.matches.find(m=>m.id===s.winner);
  if(!previous?.winner)return null;
  return s.loser?previous.players.find(id=>id!==previous.winner):previous.winner;
}
function refresh(t) {
  t.tables=t.groups.map((_,i)=>standings(t,i));
  for(const m of t.matches.filter(m=>m.phase==='ko')) if(m.status==='pending') m.players=m.sources.map(s=>resolveSource(t,s));
  return t;
}
function updateTournamentPlan(t, config, boards) {
  const prior=t.config;
  if(config.groupCount!==prior.groupCount || config.groupLegs!==prior.groupLegs ||
     JSON.stringify(config.groups)!==JSON.stringify(t.groups))
    fail('Nach Spielbeginn bleiben Gruppen und Gruppenformat unverändert.');
  const ko=t.matches.filter(m=>m.phase==='ko');
  const resized=prior.koSlots!==config.koSlots;
  if(resized && ko.some(m=>m.status!=='pending')) fail('Die KO-Phase hat bereits begonnen.');
  const finalRound=prior.koLegs.length-1;
  if(Boolean(prior.thirdPlace)!==config.thirdPlace &&
     ko.some(m=>m.thirdPlace ? m.status!=='pending' : m.round===finalRound && m.status==='done'))
    fail('Das Spiel um Platz 3 hat begonnen oder das Finale ist beendet.');

  // Validate settings and generate only the fixtures needed for the new bracket.
  const plan=createTournament(t.groups.flat(),config,boards);
  const matches=plan.matches.map(next=>{
    if(next.phase==='ko' && resized) return next;
    const prev=t.matches.find(m=>m.id===next.id);
    if(!prev) return next;
    const assigned = prev.status==='pending' && Boolean(prior.freeBoards)!==plan.config.freeBoards
      ? {...prev,boardId:next.boardId} : prev;
    if(prev.legsToWin===next.legsToWin) return assigned;
    if(prev.status!=='pending') fail('Das Format einer begonnenen Runde ist gesperrt.');
    return {...assigned,legsToWin:next.legsToWin};
  });
  return refresh({...t,config:plan.config,matches});
}
module.exports={updateTournamentPlan,isTournament,isTeamGame,options,createTournament,standings,refresh,resolveSource,fail};
