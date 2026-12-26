const BAR_DRINKS = [['beer','Bier'],['cola','Cola'],['water','Wasser']];
const BAR_DEFAULT_REPORT_TITLE = 'Getränkeabrechnung – [Monat] [Jahr]';
const BAR_STATUS = {open:'Offen',paid:'Bezahlt',written:'Angeschrieben'};
const barState = { view:'quick', sessionId:null, data:null, selected:null, month:null, monthTest:false, report:null, loading:false, pending:false, generation:0 };

function barMoney(cents) {
  return new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format((cents || 0)/100);
}
function barCount(account,drink) {
  return account.drinks.filter(row=>row.drink===drink).reduce((n,row)=>n+row.count,0);
}
function barCents(value) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(String(value).trim());
  if (!match) return null;
  const cents = Number(match[1])*100 + Number((match[2] || '').padEnd(2,'0'));
  return Number.isSafeInteger(cents) ? cents : null;
}
function barStatus(account) {
  const icon = account.status === 'paid' ? '💶' : account.status === 'written' ? '📝' : '';
  return '<span class="bar-status '+account.status+'">'+(account.status==='paid'?'✓ ':account.status==='written'?'● ':'')+
    BAR_STATUS[account.status]+(icon?' <span aria-hidden="true">'+icon+'</span>':'')+'</span>';
}
function barSettingsNav(active) {
  return '<div class="bar-subnav"><button type="button" class="button '+(active==='general'?'':'secondary')+'" id="barGeneralSettings">Allgemein</button>'+
    '<button type="button" class="button '+(active==='bar'?'':'secondary')+'" id="barOwnSettings">Theke</button></div>';
}
function bindBarSettingsNav() {
  document.querySelector('#barGeneralSettings').onclick=()=>{state.settingsSubtab='general';renderSettings();};
  document.querySelector('#barOwnSettings').onclick=()=>{state.settingsSubtab='bar';renderSettings();};
}
function renderBarSettings() {
  const config=state.settings.bar || {enabled:false,guests:false,prices:{},emails:''};
  app.innerHTML=barSettingsNav('bar')+'<section class="panel"><h2>Theke</h2><form id="barSettingsForm" class="settings-form">'+
    '<label class="inline-check"><input id="barEnabled" type="checkbox" '+(config.enabled?'checked':'')+'> Thekenverwaltung aktivieren</label>'+
    '<label class="inline-check"><input id="barGuests" type="checkbox" '+(config.guests?'checked':'')+'> Gastabrechnung aktivieren</label>'+
    BAR_DRINKS.map(([key,label])=>'<label class="field">'+label+' (EUR)<input id="barPrice-'+key+'" inputmode="decimal" type="text" value="'+
      (config.prices[key] == null?'':(config.prices[key]/100).toFixed(2).replace('.',','))+'" placeholder="0,00"></label>').join('')+
    '<label class="field">E-Mail-Empfänger für die Monatsabrechnung<input id="barEmails" type="text" value="'+escapeHtml(config.emails)+'" placeholder="name@example.org; weitere@example.org"><small class="compact-meta">Mehrere Adressen mit Semikolon trennen.</small></label>'+
    '<label class="field">Betreff / Bildtitel<input id="barReportTitle" type="text" maxlength="250" required value="'+escapeHtml(config.reportTitle||BAR_DEFAULT_REPORT_TITLE)+'">'+
    '<small class="compact-meta">Gilt für E-Mail und geteiltes Bild. Platzhalter [Vereinsname], [Abteilung], [Monat] und [Jahr].</small></label>'+
    '<button type="submit" class="button">Einstellungen speichern</button></form></section>';
  bindBarSettingsNav();
  document.querySelector('#barSettingsForm').onsubmit=async event=>{
    event.preventDefault();
    const enabled=document.querySelector('#barEnabled').checked;
    const prices=Object.fromEntries(BAR_DRINKS.map(([key])=>[key,barCents(document.querySelector('#barPrice-'+key).value)]));
    if (BAR_DRINKS.some(([key])=>document.querySelector('#barPrice-'+key).value.trim() && prices[key]===null) || (enabled && Object.values(prices).some(v=>v===null))) {
      showToast('Bitte gültige Getränkepreise eingeben.');return;
    }
    const button=event.currentTarget.querySelector('button[type="submit"]');
    button.disabled=true;
    try {
      state.settings.bar=await api('/bar/settings',{method:'PUT',headers:{Authorization:'Bearer '+settingsAccessToken},body:JSON.stringify({
        enabled,guests:document.querySelector('#barGuests').checked,prices,emails:document.querySelector('#barEmails').value,
        reportTitle:document.querySelector('#barReportTitle').value
      })});
      updateStatusDisplay();showToast('Thekeneinstellungen gespeichert');renderBarSettings();
    } catch(error) { showToast(error.message);button.disabled=false; }
  };
}

function barMonthNow() {
  const now=new Date();
  return now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0');
}
function barSessionList() {
  return state.sessions.filter(session => !session.closed)
    .sort((a,b)=>b.playedOn.localeCompare(a.playedOn)||b.id-a.id);
}
function chooseBarSession(preferredId, historicalId = null) {
  const open = barSessionList();
  if (historicalId && state.sessions.some(s=>s.id===historicalId && s.closed && (s.gameType!=='Test'||state.settings.developmentMode))) return historicalId;
  return open.find(s=>s.id===preferredId)?.id || open[0]?.id || null;
}
function enterBar() {
  barState.view='quick';
  barState.generation++;barState.loading=false;barState.error=null;
  barState.selected=null;
  barState.data=null;
  // A deliberately selected historic evening stays accessible for billing corrections.
  // The normal evening selector contains open evenings.
  barState.historicalId=state.activeSession?.closed ? state.activeSession.id : null;
  barState.sessionId=chooseBarSession(state.activeSession?.id,barState.historicalId);
}
async function loadBarData() {
  const id=barState.sessionId;
  if (!id) return;
  const generation=++barState.generation;
  barState.loading=true;
  try {
    const data=await api('/sessions/'+id+'/bar');
    if (generation===barState.generation) barState.data=data;
  } catch(error) {
    if(generation===barState.generation) {barState.error=error.message;showToast(error.message);}
  } finally {
    if(generation===barState.generation) {
      barState.loading=false;
      if(state.tab==='bar') renderBar();
    }
  }
}
async function loadBarMonth() {
  const generation=++barState.generation;
  barState.loading=true;
  try {
    const report=await api('/bar/month?month='+encodeURIComponent(barState.month)+(barState.monthTest?'&test=1':''));
    if(generation===barState.generation) barState.report=report;
  } catch(error) {if(generation===barState.generation){barState.error=error.message;showToast(error.message);}}
  finally {if(generation===barState.generation){barState.loading=false;if(state.tab==='bar')renderBar();}}
}
function barNavigate(view) {
  barState.view=view;barState.selected=null;barState.error=null;barState.generation++;barState.loading=false;
  if(view==='month'){
    barState.month ||= barMonthNow();barState.monthTest=Boolean(state.settings.developmentMode && state.sessions.find(s=>s.id===barState.sessionId)?.gameType==='Test');barState.report=null;
    renderBar();return;
  }
  barState.data=null;renderBar();
}
function renderBar() {
  if (!state.settings.bar?.enabled) {app.innerHTML='<section class="panel">Thekenverwaltung ist deaktiviert.</section>';return;}
  const monthly=barState.view==='month';
  const sessions=barSessionList();
  const active=state.sessions.find(s=>s.id===barState.sessionId);
  const navigation='<div class="bar-subnav">'+[['quick','Quickmenü'],['billing','Abrechnung'],['month','Monatsabrechnung']].map(([key,title])=>
    '<button class="button '+(barState.view===key?'':'secondary')+'" data-bar-view="'+key+'" type="button">'+title+'</button>').join('')+'</div>';
  const toolbar=monthly?'<label class="field">Monat<input type="month" id="barMonth" value="'+escapeHtml(barState.month || barMonthNow())+'"></label>'+
    (state.settings.developmentMode?'<label class="inline-check bar-test-toggle"><input type="checkbox" id="barMonthTest" '+(barState.monthTest?'checked':'')+'> Testdaten</label>':''):
    sessions.length>1?'<label class="field">Spielabend<select id="barSession">'+
      (active?.closed?'<option value="'+active.id+'" selected disabled>'+escapeHtml(sessionLabel(active))+' · Abgeschlossen</option>':'')+
      sessions.map(s=>'<option value="'+s.id+'" '+(s.id===barState.sessionId?'selected':'')+'>'+escapeHtml(deDate(s.playedOn)+' · '+s.gameType+' · '+s.gameMode+' · '+s.checkinMode+' / '+s.finishMode)+'</option>').join('')+'</select></label>':
    active?.closed?'<span class="compact-meta">'+escapeHtml(sessionLabel(active))+' · Abgeschlossen</span>':'';
  let body='';
  if (barState.error) body='<div class="empty-state">'+escapeHtml(barState.error)+' <button class="button secondary" id="barRetry">Erneut laden</button></div>';
  else if(monthly && barState.report)body=barMonthHtml(barState.report);
  else if(!monthly && barState.data)body=barEveningHtml(barState.data);
  else if(!monthly && !barState.sessionId)body='<div class="empty-state">Kein offener Spielabend vorhanden.</div>';
  else body='<div class="empty-state">Wird geladen …</div>';
  const guestButton=!monthly && barState.data && !barState.data.session.closedAt && state.settings.bar.guests &&
    (barState.view==='billing'||!barState.selected) ? '<button class="button secondary bar-guest-footer" type="button" id="barAddGuest">Gast hinzufügen</button>' : '';
  app.innerHTML=body+'<div class="bar-footer">'+navigation+'<section class="panel bar-toolbar">'+
    (toolbar?'<div>'+toolbar+'</div>':'')+'<button class="button secondary" id="barRefresh" type="button">Aktualisieren</button></section>'+guestButton+'</div>';
  app.querySelectorAll('[data-bar-view]').forEach(button=>button.onclick=()=>barNavigate(button.dataset.barView));
  const refresh=async()=>{
    barState.error=null;
    barState.loading=false;
    if(monthly){loadBarMonth();return;}
    try { await loadSessions(); }
    catch(error) { showToast(error.message);return; }
    const selected=chooseBarSession(barState.sessionId,barState.historicalId);
    if(selected!==barState.sessionId){barState.selected=null;barState.data=null;barState.sessionId=selected;}
    if(selected)loadBarData();else renderBar();
  };
  app.querySelector('#barRefresh').onclick=refresh;
  if(app.querySelector('#barRetry'))app.querySelector('#barRetry').onclick=refresh;
  if(monthly){
    app.querySelector('#barMonth').onchange=event=>{barState.month=event.target.value;barState.report=null;barState.error=null;barState.loading=false;renderBar();};
    const testToggle=app.querySelector('#barMonthTest');
    if(testToggle)testToggle.onchange=event=>{barState.monthTest=event.target.checked;barState.report=null;barState.error=null;barState.loading=false;renderBar();};
    if(barState.report)bindBarMonth();
    else if(!barState.loading&&!barState.error){barState.month ||= barMonthNow();loadBarMonth();}
  } else {
    const sessionSelect=app.querySelector('#barSession');
    if(sessionSelect)sessionSelect.onchange=event=>{barState.sessionId=Number(event.target.value);barState.historicalId=null;barState.data=null;barState.selected=null;barState.error=null;barState.loading=false;renderBar();};
    if(barState.data)bindBarEvening();
    else if(!barState.loading&&!barState.error&&barState.sessionId)loadBarData();
  }
}
function barSortedAccounts(accounts) {
  return [...accounts].sort((a,b)=>Number(a.status!=='open')-Number(b.status!=='open'));
}
function barEveningHtml(data) {
  const selected=data.accounts.find(a=>a.key===barState.selected);
  const billing=barState.view==='billing';
  const accounts=barSortedAccounts(data.accounts);
  const cards=accounts.map(account=>'<button type="button" data-bar-account="'+escapeHtml(account.key)+'" class="bar-person '+(selected?.key===account.key?'is-selected ':'')+(!billing&&account.status!=='open'?'is-closed':'')+'">'+
    '<strong>'+escapeHtml(account.name)+(account.guest?' <small class="compact-meta">Gast</small>':'')+'</strong>'+
    '<span class="bar-person-counts">'+BAR_DRINKS.map(([key,label])=>'<span>'+label+' <b>'+barCount(account,key)+'</b></span>').join('')+'</span>'+
    (billing?'<span class="bar-person-bottom"><b>'+barMoney(account.totalCents)+'</b>'+barStatus(account)+'</span>':'')+'</button>').join('');
  const showList=billing||!selected;
  const eveningTotal = accounts.reduce((sum, account) => sum + Number(account.totalCents || 0), 0);
  const heading = billing ? '<div class="panel-heading"><h2>Abrechnung</h2>'+
    '<output class="bar-evening-total">Summe des Abends <strong>'+barMoney(eveningTotal)+'</strong></output></div>' : '';
  return '<section class="panel bar-evening">'+heading+
    (selected?barAccountHtml(selected,billing,data.session):'')+
    (showList?'<div class="bar-people">'+(cards||'<span class="compact-meta">Keine Teilnehmer ausgewählt.</span>')+'</div>':'')+
    (!showList?'<div class="bar-bottom"><button type="button" class="button secondary" id="barBack">Zurück</button></div>':'')+'</section>';

}
function barPaymentHistory(account,editable) {
  const payments=account.payments||[];
  if(!payments.length)return '';
  return '<details class="bar-payment-history"><summary>Zahlungen ('+payments.length+')</summary>'+
    payments.map(payment=>'<div class="bar-payment-row"><div><strong>'+barMoney(payment.amountCents)+'</strong><br><span class="compact-meta">'+
      escapeHtml(new Date(payment.paidAt).toLocaleString('de-DE'))+(payment.voidedAt?' · Storniert':'')+'</span></div>'+
      (editable&&!payment.voidedAt?'<button class="button secondary" type="button" data-bar-cancel-payment="'+payment.id+'">Zahlung stornieren</button>':'')+'</div>').join('')+'</details>';
}
function barAccountHtml(account,billing,session) {
  const editable=account.status==='open'&&(!session.closedAt||account.correctionOpen);
  const rows=BAR_DRINKS.map(([key,label])=>{
    const count=barCount(account,key);
    const prices=account.drinks.filter(row=>row.drink===key).map(row=>row.count+' × '+barMoney(row.priceCents)).join(' · ');
    return '<div class="bar-drink"><button class="bar-drink-add" type="button" data-bar-drink="'+key+'" '+(!editable?'disabled':'')+'>'+
      '<span>'+label+'</span><strong>'+count+'</strong><span>+1'+(billing?' · '+barMoney(state.settings.bar.prices[key]):'')+'</span></button>'+
      '<button class="button secondary bar-minus" data-bar-remove="'+key+'" type="button" aria-label="'+label+' entfernen" '+(!editable||!count?'disabled':'')+'>−1</button>'+
      (billing?'<small class="compact-meta">'+escapeHtml(prices||'—')+'</small>':'')+'</div>';
  }).join('');
  return '<div tabindex="-1" class="bar-account '+(!billing&&account.status!=='open'?'is-closed':'')+'"><div class="panel-heading"><h3>'+escapeHtml(account.name)+'</h3>'+(billing?barStatus(account):'')+'</div><div class="bar-drinks">'+rows+'</div>'+
    (billing?'<div class="bar-totals"><span>Betrag des Abends</span><strong>'+barMoney(account.totalCents)+'</strong>'+
    '<span>Bereits verrechnet</span><strong>'+barMoney(account.allocatedCents)+'</strong><span>Offener Betrag des Abends</span><strong>'+barMoney(account.balanceCents)+'</strong>'+
    '<span>Altbeträge / Guthaben</span><strong>'+barMoney(account.previousCents)+'</strong>'+
    (account.previous.length?'<div class="bar-old">'+account.previous.map(p=>'<div>'+escapeHtml(deDate(p.date))+' <b>'+barMoney(p.balanceCents)+'</b></div>').join('')+'</div>':'')+
    '<span>Zu zahlen</span><strong class="bar-due">'+barMoney(account.dueCents)+'</strong>'+
    (account.creditCents?'<span>Guthaben</span><strong>'+barMoney(account.creditCents)+'</strong>':'')+'</div>':'')+
    (billing?barPaymentHistory(account,editable):'')+
    (billing&&editable?'<div class="bar-bottom"><button type="button" class="button" id="barPay">Bezahlen</button>'+
      (!account.guest?'<button type="button" class="button secondary" id="barWrite">Anschreiben</button>':'<small class="compact-meta">Gäste müssen am selben Abend bezahlen.</small>')+'</div>':'')+
    (billing&&(account.status!=='open'||(session.closedAt&&account.id&&!account.correctionOpen))?'<button class="button warning" type="button" id="barUnlock">Abrechnung aufschließen</button>':'')+'</div>';
}
function barRequestId() {
  return globalThis.crypto?.randomUUID?.() || ('bar-'+Date.now()+'-'+Math.random().toString(36).slice(2)+'-'+Math.random().toString(36).slice(2));
}
async function barMutate(action,account,extra={}) {
  if(barState.pending)return false;
  const id=barState.sessionId;
  const payload={action,requestId:barRequestId(),...(account?{key:account.key,revision:account.revision}:{}),...extra};
  barState.pending=true;
  app.querySelectorAll('button,input,select').forEach(element=>element.disabled=true);
  try {
    const options={method:'POST',body:JSON.stringify(payload)};
    let data;
    try {data=await api('/sessions/'+id+'/bar',options);}
    catch(error) {if(error.status)throw error;data=await api('/sessions/'+id+'/bar',options);}
    if(barState.sessionId===id){
      barState.data=data;
      if((action==='add'&&barState.view==='quick')||['pay','write','guest'].includes(action))barState.selected=null;
    }
    showToast(action==='pay'?'Zahlung gespeichert':action==='write'?'Betrag angeschrieben':action==='unlock'?'Abrechnung geöffnet':action==='cancel-payment'?'Zahlung storniert':'Gespeichert');
    return true;
  } catch(error) {
    showToast(error.message);
    try {if(barState.sessionId===id)barState.data=await api('/sessions/'+id+'/bar');}catch{}
    return false;
  } finally {
    barState.pending=false;
    if(state.tab==='bar'){renderBar();if(barState.view==='billing'&&barState.selected)focusBarAccount();}
  }
}
function focusBarAccount() {
  const panel=app.querySelector('.bar-account');
  if(panel){panel.focus({preventScroll:true});panel.scrollIntoView({block:'start'});}
}
function bindBarEvening() {
  const account=barState.data.accounts.find(a=>a.key===barState.selected);
  app.querySelectorAll('[data-bar-account]').forEach(button=>button.onclick=()=>{barState.selected=button.dataset.barAccount;renderBar();focusBarAccount();});
  app.querySelectorAll('[data-bar-drink]').forEach(button=>button.onclick=()=>barMutate('add',account,{drink:button.dataset.barDrink}));
  app.querySelectorAll('[data-bar-remove]').forEach(button=>button.onclick=()=>barMutate('remove',account,{drink:button.dataset.barRemove}));
  app.querySelectorAll('[data-bar-cancel-payment]').forEach(button=>button.onclick=()=>{
    if(window.confirm('Diese Zahlung als Fehlbuchung stornieren? Die zugehörigen Beträge werden wieder offen.')) {
      barMutate('cancel-payment',account,{paymentId:Number(button.dataset.barCancelPayment)});
    }
  });
  const bind=(id,fn)=>{const button=app.querySelector('#'+id);if(button)button.onclick=fn;};
  bind('barBack',()=>{barState.selected=null;renderBar();});
  bind('barAddGuest',async()=>{const name=await barGuestDialog();if(name)barMutate('guest',null,{name});});
  bind('barPay',()=>barPaymentDialog(account));
  bind('barWrite',()=>{if(window.confirm('Abrechnung abschließen und offenen Betrag anschreiben?'))barMutate('write',account,{expectedDue:account.dueCents});});
  bind('barUnlock',()=>{if(window.confirm('Abrechnung wieder aufschließen?'))barMutate('unlock',account);});
}
function barDialog(content) {
  const dialog=document.createElement('dialog');
  dialog.className='bar-dialog';
  dialog.innerHTML=content;
  document.body.appendChild(dialog);dialog.showModal();
  return dialog;
}
function barGuestDialog() {
  return new Promise(resolve=>{
    const dialog=barDialog('<form><h2>Gast hinzufügen</h2><label class="field">Name<input required maxlength="120" autofocus></label><div class="bar-bottom"><button class="button secondary" type="button">Abbrechen</button><button class="button" type="submit">Hinzufügen</button></div></form>');
    const done=value=>{dialog.close();dialog.remove();resolve(value);};
    dialog.oncancel=event=>{event.preventDefault();done(null);};
    dialog.querySelector('button[type="button"]').onclick=()=>done(null);
    dialog.querySelector('form').onsubmit=event=>{event.preventDefault();done(dialog.querySelector('input').value.trim());};
  });
}
function barPaymentDialog(account) {
  const dialog=barDialog('<form><h2>Bezahlen · '+escapeHtml(account.name)+'</h2><div class="bar-totals"><span>Zu zahlender Gesamtbetrag</span><strong class="bar-due">'+barMoney(account.dueCents)+'</strong>'+
    '<span>Rückgeld</span><strong id="barChange">—</strong></div><label class="field">Gegebener Betrag (EUR)<input id="barGiven" inputmode="decimal" required autofocus></label>'+
    '<div class="bar-pay-options">'+[account.dueCents,500,1000,2000,5000].map((cents,index)=>'<button type="button" class="button secondary" data-bar-cash="'+cents+'">'+(index?barMoney(cents):'Passend')+'</button>').join('')+
    '</div><div class="bar-bottom"><button class="button secondary" type="button" id="barCancelPay">Abbrechen</button><button class="button" type="submit" id="barConfirmPay" disabled>Zahlung bestätigen</button></div></form>');
  const input=dialog.querySelector('#barGiven');
  const validate=()=>{const value=barCents(input.value);const valid=value!==null&&value>=account.dueCents;
    dialog.querySelector('#barChange').textContent=valid?barMoney(value-account.dueCents):'—';
    dialog.querySelector('#barConfirmPay').disabled=!valid;};
  const close=()=>{dialog.close();dialog.remove();};
  dialog.oncancel=event=>{event.preventDefault();close();};
  input.oninput=validate;
  dialog.querySelectorAll('[data-bar-cash]').forEach(button=>button.onclick=()=>{input.value=(Number(button.dataset.barCash)/100).toFixed(2).replace('.',',');validate();});
  dialog.querySelector('#barCancelPay').onclick=close;
  dialog.querySelector('form').onsubmit=async event=>{event.preventDefault();const givenCents=barCents(input.value);if(givenCents===null||givenCents<account.dueCents)return;
    close();await barMutate('pay',account,{givenCents,expectedDue:account.dueCents});};
}
async function barCloseConfirmation(sessionId) {
  const data=await api('/sessions/'+sessionId+'/bar');
  const open=data.accounts.filter(a=>a.status==='open'&&a.id!==null&&a.balanceCents>0);
  if(!open.length)return {};
  const guests=open.some(a=>a.guest);
  return new Promise(resolve=>{
    const dialog=barDialog('<h2>Offene Getränkeabrechnungen</h2><p>'+open.length+' offene Abrechnung(en)</p><div class="bar-close-list">'+
      open.map(a=>'<div>'+escapeHtml(a.name)+(a.guest?' (Gast)':'')+' <b>'+barMoney(a.balanceCents)+'</b></div>').join('')+
      '</div><div class="bar-totals"><strong>Gesamtbetrag des Abends</strong><strong>'+barMoney(open.reduce((n,a)=>n+a.balanceCents,0))+'</strong></div>'+
      (guests?'<p class="compact-meta">Gastabrechnungen müssen vor dem Beenden bezahlt werden.</p>':'')+
      '<div class="bar-bottom"><button class="button secondary" id="barCloseCancel">Zurück zum Abend</button>'+
      '<button class="button" id="barCloseWrite" '+(guests?'disabled':'')+'>Alle anschreiben und Abend beenden</button></div>');
    const done=value=>{dialog.close();dialog.remove();resolve(value);};
    dialog.oncancel=event=>{event.preventDefault();done(null);};
    dialog.querySelector('#barCloseCancel').onclick=()=>done(null);
    dialog.querySelector('#barCloseWrite').onclick=()=>done({writeBar:true,barRevisions:open.map(a=>[a.id,a.revision]).sort((a,b)=>a[0]-b[0])});
  });
}
function barMonthLabel(report) {
  return new Intl.DateTimeFormat('de-DE',{month:'long',year:'numeric'}).format(new Date(report.month+'-01T12:00:00'))+(report.test?' · Test':'');
}
function barMonthRows(report) {
  return [...BAR_DRINKS.map(([key,label])=>{const row=report.drinks.find(d=>d.drink===key);return [label,String(row?.count||0),barMoney(row?.valueCents||0)];}),
    ['Getränke insgesamt',String(report.count),barMoney(report.valueCents)]];
}
function barFinanceRows(report) {
  return [['Getränkewert',report.valueCents],['Davon bezahlt',report.paidCents],['Davon offen',report.openCents],...(report.creditCents>0?[['Guthaben aus Korrekturen',report.creditCents]]:[]),['Beglichene Altbeträge',report.oldPaymentsCents],['Zahlungseingänge insgesamt',report.receiptsCents]];
}
function barMonthHtml(report) {
  return '<section class="panel"><div class="panel-heading"><h2>'+escapeHtml(barMonthLabel(report))+'</h2><div class="bar-bottom"><button class="button secondary" id="barShare">Teilen</button><button class="button secondary" id="barEmail">E-Mail</button></div></div>'+
    '<div class="table-wrap"><table class="bar-month-table"><thead><tr><th>Getränk</th><th>Anzahl</th><th>Warenwert</th></tr></thead><tbody>'+
    barMonthRows(report).map(row=>'<tr>'+row.map(value=>'<td>'+escapeHtml(value)+'</td>').join('')+'</tr>').join('')+
    '</tbody></table></div><h3>Zahlungsauswertung</h3><div class="bar-totals">'+barFinanceRows(report).map(([label,cents])=>'<span>'+label+'</span><strong>'+barMoney(cents)+'</strong>').join('')+'</div></section>';
}
function barEmailText(report) {
  return 'Hallo zusammen,\n\nhier die Getränkeabrechnung für '+barMonthLabel(report)+':\n\n'+barMonthRows(report).map(([label,count,value])=>label+': '+count+' · '+value).join('\n')+
    '\n\n'+barFinanceRows(report).map(([label,cents])=>label+': '+barMoney(cents)).join('\n')+'\n\nViele Grüße\nDer Getränkewart';
}
function barTemplate(template,report,settings) {
  const values={
    vereinsname:settings.clubName||'Mein Verein',
    abteilung:settings.departmentName||'Abteilung Darts',
    monat:new Intl.DateTimeFormat('de-DE',{month:'long'}).format(new Date(report.month+'-01T12:00:00')),
    jahr:report.month.slice(0,4)
  };
  const title=template.replace(/\[(Vereinsname|Abteilung|Monat|Jahr)\]/gi,(_,name)=>values[name.toLowerCase()])
    .replace(/[\x00-\x1f\x7f]/g,' ');
  return title+(report.test?' · Test':'');
}
function barReportTitle(report,settings=state.settings) {
  return barTemplate(settings.bar?.reportTitle||BAR_DEFAULT_REPORT_TITLE,report,settings);
}
function bindBarMonth() {
  const report=barState.report;
  app.querySelector('#barEmail').onclick=()=>{
    const emails=(state.settings.bar.emails||'').split(';').map(s=>s.trim()).filter(Boolean).map(encodeURIComponent).join(',');
    window.location.href='mailto:'+emails+'?subject='+encodeURIComponent(barReportTitle(report))+'&body='+encodeURIComponent(barEmailText(report));
  };
  app.querySelector('#barShare').onclick=()=>shareBarMonth(report);
}
async function shareBarMonth(report) {
  try {
    const width=1100;
    const scale=Math.min(2,window.devicePixelRatio||1);
    const logo=await loadCanvasImage(clubLogoUrl());
    const canvas=document.createElement('canvas');canvas.width=width;
    const ctx=canvas.getContext('2d');
    const title=barReportTitle(report);
    ctx.font='bold 31px system-ui';
    const titleLines=canvasTextLines(ctx,title,1030);
    const extraHeight=(titleLines.length-1)*38;
    const height=721+extraHeight;
    canvas.width=width*scale;canvas.height=height*scale;
    ctx.scale(scale,scale);
    ctx.fillStyle=designColor('panel');ctx.fillRect(0,0,width,height);
    drawExportHeader(ctx,width,logo);
    ctx.fillStyle=designColor('club');ctx.font='bold 31px system-ui';
    titleLines.forEach((line,i)=>ctx.fillText(line,36,96+i*38));
    let y=146+extraHeight;
    ctx.font='bold 20px system-ui';ctx.fillText('Getränk',35,y);ctx.fillText('Anzahl',600,y);ctx.fillText('Warenwert',890,y);
    ctx.font='24px system-ui';
    for(const [index,row] of barMonthRows(report).entries()){
      y+=45;if(index%2===0){ctx.fillStyle=designColor('club-soft');ctx.fillRect(25,y-31,1050,43);}
      ctx.fillStyle=designColor('ink');ctx.fillText(row[0],35,y);ctx.fillText(row[1],610,y);ctx.textAlign='right';ctx.fillText(row[2],1060,y);ctx.textAlign='left';
    }
    y+=60;ctx.fillStyle=designColor('club');ctx.font='bold 26px system-ui';ctx.fillText('Zahlungsauswertung',35,y);
    ctx.font='24px system-ui';ctx.fillStyle=designColor('ink');
    for(const [label,cents] of barFinanceRows(report)){y+=45;ctx.fillText(label,35,y);ctx.textAlign='right';ctx.fillText(barMoney(cents),1060,y);ctx.textAlign='left';}
    const blob=await canvasBlob(canvas);
    if(!blob)throw new Error('Bild konnte nicht erstellt werden.');
    const file=new File([blob],'Getränkeabrechnung-'+report.month+(report.test?'-Test':'')+'.png',{type:'image/png'});
    if(navigator.canShare?.({files:[file]}))await navigator.share({title,files:[file]});
    else {const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=file.name;link.click();URL.revokeObjectURL(link.href);}
  }catch(error){if(error.name!=='AbortError')showToast(error.message);}
}
