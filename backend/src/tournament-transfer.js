const {fail}=require('./tournament-engine');
const {createHash,randomUUID}=require('node:crypto');
const TAKEOVER_WAIT_MS=20000;
const clientKey=clientId=>createHash('sha256').update(String(clientId||'')).digest('hex');

async function checkBoardOwner(client,boardId,clientId){
  const lock=(await client.query('SELECT client_id FROM board_locks WHERE board_id=$1 FOR UPDATE',[boardId])).rows[0];
  if(!clientId||lock?.client_id!==clientId)fail('Board bitte zuerst auf diesem Gerät öffnen.');
}

async function requestTakeover(client,tournament,match,payload){
  const {boardId,sourceBoardId,clientId}=payload;
  if(!tournament.config.freeBoards||match.status!=='active'||match.boardId!==sourceBoardId||sourceBoardId===boardId)fail('Dieses Spiel kann nicht übernommen werden.');
  if(tournament.matches.some(m=>m.id!==match.id&&m.boardId===boardId&&m.status==='active'))fail('Auf diesem Board läuft bereits ein Spiel.');
  await checkBoardOwner(client,boardId,clientId);
  if((await client.query("SELECT 1 FROM live_boards WHERE board_id=$1 AND status='active'",[boardId])).rowCount)fail('Auf diesem Board ist noch ein Leg gesichert.');
  const previous=match.takeoverRequest;
  if(previous&&['pending','approved'].includes(previous.status)&&Date.now()<previous.expiresAt){
    if(previous.targetBoardId===boardId&&previous.requester===clientKey(clientId))return;
    fail('Für dieses Spiel läuft bereits eine andere Übernahmeanfrage.');
  }
  match.takeoverRequest={id:randomUUID(),sourceBoardId,targetBoardId:boardId,requester:clientKey(clientId),status:'pending',expiresAt:Date.now()+TAKEOVER_WAIT_MS};
}

function findTakeoverRequest(match,payload){
  const request=match.takeoverRequest;
  if(!request||request.id!==payload.requestId||match.status!=='active'||match.boardId!==request.sourceBoardId)fail('Diese Übernahmeanfrage ist nicht mehr aktuell.');
  return request;
}

async function respondToTakeover(client,match,payload){
  const request=findTakeoverRequest(match,payload);
  if(payload.boardId!==request.sourceBoardId)fail('Nur das bisherige Board kann antworten.');
  await checkBoardOwner(client,request.sourceBoardId,payload.clientId);
  if(request.status!=='pending'||Date.now()>=request.expiresAt)fail('Die Antwortfrist ist bereits abgelaufen.');
  if(!['approved','denied'].includes(payload.response))fail('Ungültige Antwort auf die Übernahmeanfrage.');
  request.status=payload.response;
}

function requesterTakeover(match,payload){
  const request=findTakeoverRequest(match,payload);
  if(payload.boardId!==request.targetBoardId||request.requester!==clientKey(payload.clientId))fail('Diese Anfrage gehört zu einem anderen Tablet.');
  return request;
}

function cancelTakeover(match,payload){
  const request=requesterTakeover(match,payload);
  if(['pending','approved'].includes(request.status))request.status='cancelled';
}

function authorizeTakeover(match,payload){
  const request=requesterTakeover(match,payload);
  if(request.status==='denied')fail('Das bisherige Board hat der Übernahme widersprochen.');
  if(request.status==='cancelled')fail('Die Übernahmeanfrage wurde abgebrochen.');
  if(Date.now()>request.expiresAt+15000)fail('Die Übernahmeanfrage ist abgelaufen. Bitte erneut anfragen.');
  if(request.status!=='approved'&&(request.status!=='pending'||Date.now()<request.expiresAt))fail('Bitte auf die Antwort des bisherigen Boards warten.');
}


// A match's completed legs remain together on its current board. The source
// round is always the last reserved round because a board can run one match.
async function takeOverMatch(client, tournament, match, boardId, clientId) {
  const sourceBoardId=match.boardId;
  if(match.status!=='active'||sourceBoardId===boardId)fail('Dieses Spiel kann nicht übernommen werden.');
  if(tournament.matches.some(m=>m.id!==match.id&&m.boardId===boardId&&m.status==='active'))fail('Auf diesem Board läuft bereits ein Spiel.');
  const boards=(await client.query('SELECT id,board_number FROM boards WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE',[[sourceBoardId,boardId]])).rows;
  const target=boards.find(b=>b.id===boardId);
  if(!target||boards.length!==2)fail('Board nicht gefunden.');
  await checkBoardOwner(client,boardId,clientId);
  const live=(await client.query('SELECT * FROM live_boards WHERE board_id=ANY($1::int[]) ORDER BY board_id FOR UPDATE',[[sourceBoardId,boardId]])).rows;
  if(live.some(row=>row.board_id===boardId&&row.status==='active'))fail('Auf diesem Board ist noch ein Leg gesichert.');
  const source=live.find(row=>row.board_id===sourceBoardId);
  if(source?.status==='active'&&source.snapshot.scoring.tournamentMatchId!==match.id)fail('Auf dem bisherigen Board läuft ein anderes Leg.');

  const targetScores=(await client.query('SELECT member_id,round_number,leg_number,position,won,darts,average FROM scores WHERE board_id=$1 ORDER BY round_number,leg_number,position',[boardId])).rows;
  const targetEvents=(await client.query('SELECT member_id,round_number,leg_number,event_type,value FROM special_events WHERE board_id=$1 ORDER BY id',[boardId])).rows;
  const nextRound=Math.max(0,...targetScores.map(row=>Number(row.round_number)),...tournament.matches.filter(m=>m.boardId===boardId&&Number.isInteger(m.roundIndex)).map(m=>m.roundIndex+1));
  const nextLeg=Math.max(0,...targetScores.map(row=>Number(row.leg_number)));
  const originalRound=match.roundIndex+1;
  const numbers=(await client.query('SELECT DISTINCT leg_number FROM scores WHERE board_id=$1 AND round_number=$2 ORDER BY leg_number',[sourceBoardId,originalRound])).rows;
  for(const [index,row] of numbers.entries()) {
    const args=[boardId,nextRound+1,nextLeg+index+1,sourceBoardId,originalRound,row.leg_number];
    await client.query('UPDATE scores SET board_id=$1,round_number=$2,leg_number=$3 WHERE board_id=$4 AND round_number=$5 AND leg_number=$6',args);
    await client.query('UPDATE special_events SET board_id=$1,round_number=$2,leg_number=$3 WHERE board_id=$4 AND round_number=$5 AND leg_number=$6',args);
  }
  if(source?.snapshot.scoring.tournamentMatchId===match.id) {
    await client.query("UPDATE live_boards SET status='cancelled',updated_at=NOW() WHERE board_id=$1",[sourceBoardId]);
    if(source.status==='active') {
      const snapshot=structuredClone(source.snapshot);
      const oldRound=snapshot.rounds[match.roundIndex];
      const rounds=storedRounds(targetScores,targetEvents,nextRound);
      rounds[nextRound]=oldRound;
      snapshot.rounds=rounds;
      Object.assign(snapshot.scoring,{boardId,boardNumber:target.board_number,roundIndex:nextRound});
      await client.query(`INSERT INTO live_boards(board_id,client_id,run_id,revision,status,snapshot)
        VALUES($1,$2,$3,$4,'active',$5::jsonb) ON CONFLICT(board_id) DO UPDATE SET
        client_id=EXCLUDED.client_id,run_id=EXCLUDED.run_id,revision=EXCLUDED.revision,status='active',snapshot=EXCLUDED.snapshot,updated_at=NOW()`,
      [boardId,clientId,source.run_id,source.revision,JSON.stringify(snapshot)]);
    }
  }
  match.boardId=boardId;
  match.roundIndex=nextRound;
  delete match.takeoverRequest;
}

function storedRounds(scores,events,count) {
  return Array.from({length:count},(_,index)=>{
    const rows=scores.filter(row=>row.round_number===index+1);
    const legs=[...new Set(rows.map(row=>row.leg_number))];
    const memberIds=[...new Set(rows.map(row=>row.member_id))];
    return {games:legs.length?legs.map((_,i)=>i+1):[1],players:memberIds.map(memberId=>({memberId,stats:legs.map(leg=>{
      const row=rows.find(item=>item.member_id===memberId&&item.leg_number===leg);
      return {won:Boolean(row?.won),darts:row?.darts??'',average:row?.average??''};
    })})),specialEvents:events.filter(e=>e.round_number===index+1).map(e=>({memberId:e.member_id,gameIndex:legs.indexOf(e.leg_number),eventType:e.event_type,value:e.value??''}))};
  });
}
module.exports={takeOverMatch,storedRounds,requestTakeover,respondToTakeover,cancelTakeover,authorizeTakeover};
