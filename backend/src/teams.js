const { isTeamGame } = require('./tournament-engine');
const { randomUUID } = require('crypto');
const { pool, withTransaction } = require('./db');
function fail(message, statusCode = 400) { throw Object.assign(new Error(message), { statusCode }); }
function teamName(value) { const name = String(value || '').trim(); if (!name || name.length > 100) fail('Teamname muss 1 bis 100 Zeichen enthalten.'); return name; }
async function rosterFor(client, ids, allowEmpty = false) {
  if (!Array.isArray(ids) || (!allowEmpty && ids.length < 2) || ids.length > 100) fail('Ein Team benötigt mindestens zwei Mitglieder.');
  if (new Set(ids).size !== ids.length || ids.some(id => !Number.isInteger(id) || id < 1)) fail('Mitglieder müssen eindeutig sein.');
  const rows = (await client.query("SELECT id,name FROM members WHERE id=ANY($1::int[]) AND kind='person'", [ids])).rows;
  if (rows.length !== ids.length) fail('Ungültiges Teammitglied.');
  return ids.map(id => rows.find(row => row.id === id));
}
async function getTeams() { return (await pool.query('SELECT id,name,roster FROM teams WHERE active ORDER BY lower(name),id')).rows; }
async function saveTeam(id, payload) {
 return withTransaction(async c => {
  const name = teamName(payload.name), roster = await rosterFor(c, payload.memberIds);
  try {
   const result = id ? await c.query('UPDATE teams SET name=$1,roster=$2::jsonb WHERE id=$3 AND active RETURNING id,name,roster',[name,JSON.stringify(roster),id]) : await c.query('INSERT INTO teams(name,roster) VALUES($1,$2::jsonb) RETURNING id,name,roster',[name,JSON.stringify(roster)]);
   if (!result.rows[0]) fail('Team nicht gefunden.',404); return result.rows[0];
  } catch(e) { if(e.code==='23505') fail('Dieser Teamname ist bereits vergeben.',409); throw e; }
 });
}
async function archiveTeam(id) { await pool.query('UPDATE teams SET active=false WHERE id=$1',[id]); return {ok:true}; }
async function sessionTeams(sessionId, client=pool) { return (await client.query('SELECT id,team_id AS "teamId",participant_member_id AS "participantMemberId",name,roster,position FROM session_teams WHERE session_id=$1 ORDER BY position,id',[sessionId])).rows; }
async function usedTeam(c, sessionId, memberId) {
 return (await c.query(`SELECT EXISTS(SELECT 1 FROM scores sc JOIN boards b ON b.id=sc.board_id WHERE b.session_id=$1 AND sc.member_id=$2) OR EXISTS(SELECT 1 FROM live_boards l JOIN boards b ON b.id=l.board_id WHERE b.session_id=$1 AND l.status<>'cancelled' AND EXISTS(SELECT 1 FROM jsonb_array_elements(l.snapshot->'scoring'->'players') p WHERE p->>'memberId'=$2::text)) AS used`,[sessionId,memberId])).rows[0].used;
}
async function replaceSessionTeams(sessionId,payload,defaults=false) {
 if(!Array.isArray(payload.teams) || payload.teams.length>100) fail('Ungültige Teamliste.');
 return withTransaction(async c=>{
  const session=(await c.query('SELECT game_type,closed_at FROM sessions WHERE id=$1 FOR UPDATE',[sessionId])).rows[0];
  if(!session) fail('Abend nicht gefunden.',404);
  if(session.closed_at) fail('Dieser Abend ist abgeschlossen.',423);
  if(!isTeamGame(session.game_type)) fail('Dieser Abend ist kein Team-Spiel.');
  if((await c.query('SELECT 1 FROM tournaments WHERE session_id=$1',[sessionId])).rowCount) fail('Bitte zuerst den Turnierplan zurücksetzen, um Teams zu ändern.',409);
  const old=await sessionTeams(sessionId,c), keep=[], names=new Set(), ids=new Set(),templates=new Set();
  for(const [position,item] of payload.teams.entries()) {
   const name=teamName(item.name); if(names.has(name.toLocaleLowerCase('de'))) fail('Teamnamen müssen im Abend eindeutig sein.'); names.add(name.toLocaleLowerCase('de'));
   if(item.teamId) { if(templates.has(item.teamId)) fail('Ein gespeichertes Team kann nur einmal pro Abend teilnehmen.');templates.add(item.teamId); if(!(await c.query('SELECT id FROM teams WHERE id=$1',[item.teamId])).rowCount) fail('Teamvorlage nicht gefunden.'); }
   const roster=await rosterFor(c,item.memberIds,defaults), prior=item.id?old.find(t=>t.id===Number(item.id)):null;
   if(item.id && (!prior || ids.has(prior.id))) fail('Ungültiger Teamplatz.'); if(prior) ids.add(prior.id);
   if(prior) {
    if(await usedTeam(c,sessionId,prior.participantMemberId)) {
     if(prior.name!==name || (prior.teamId||null)!==(item.teamId||null) || JSON.stringify(prior.roster.map(m=>m.id))!==JSON.stringify(roster.map(m=>m.id))) fail('Ein bereits gespieltes Team kann in diesem Abend nicht mehr verändert werden.',409);
    } else await c.query('UPDATE session_teams SET name=$1,roster=$2::jsonb,team_id=$3 WHERE id=$4',[name,JSON.stringify(roster),item.teamId||null,prior.id]);
    await c.query('UPDATE session_teams SET position=$1 WHERE id=$2',[position,prior.id]); keep.push(prior.participantMemberId);
   } else {
    const member=(await c.query("INSERT INTO members(name,kind,active) VALUES($1,'team',false) RETURNING id",['__team_'+randomUUID()])).rows[0].id;
    await c.query('INSERT INTO session_teams(session_id,team_id,participant_member_id,name,roster,position) VALUES($1,$2,$3,$4,$5::jsonb,$6)',[sessionId,item.teamId||null,member,name,JSON.stringify(roster),position]); keep.push(member);
   }
  }
  for(const team of old) if(!keep.includes(team.participantMemberId)) {
   if(await usedTeam(c,sessionId,team.participantMemberId)) fail('Ein bereits gespieltes Team kann nicht entfernt werden.',409);
   await c.query('DELETE FROM board_players WHERE member_id=$1',[team.participantMemberId]);
   await c.query('DELETE FROM session_teams WHERE id=$1',[team.id]);
  }
  await c.query('DELETE FROM session_players WHERE session_id=$1',[sessionId]);
  const ready=(await sessionTeams(sessionId,c)).filter(t=>t.roster.length>=2);
  for(const t of ready) await c.query('INSERT INTO session_players(session_id,member_id,position) VALUES($1,$2,$3)',[sessionId,t.participantMemberId,t.position]);
  return sessionTeams(sessionId,c);
 });
}
module.exports={getTeams,saveTeam,archiveTeam,sessionTeams,replaceSessionTeams,rosterFor};
