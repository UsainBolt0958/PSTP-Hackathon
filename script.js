/* ============ CONFIG ============ */
const SIM = 60;          // simulation speed: 1 real sec = 60 sim sec (remove when backend reports real progress)
const REC = 80;          // recommended charge %
const NOON = [11, 14];   // solar noon window (hours)
const KEY = 'ev_db_v2';

/* ============ STORE (swap load/save for backend calls) ============ */
const empty = () => ({stations:[], queue:[], sessions:[], alerts:[], notices:[], revenue:[]});
let db = empty();
function load(){ try{ db = Object.assign(empty(), JSON.parse(localStorage.getItem(KEY)||'{}')); }catch(e){ db = empty(); } }
function save(){ localStorage.setItem(KEY, JSON.stringify(db)); }
load();

/* ============ HELPERS ============ */
const uid = () => Math.random().toString(36).slice(2,8)+Date.now().toString(36);
const esc = s => String(s??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $ = id => document.getElementById(id);
const val = id => ($(id)?.value ?? '').trim();
const num = id => { const v=val(id); return v===''?NaN:Number(v); };
const money = n => (Math.round(n*100)/100).toFixed(2);
const st = id => db.stations.find(s=>s.id===id);
const same = (a,b) => a.trim().toLowerCase()===b.trim().toLowerCase();
let auth = JSON.parse(sessionStorage.getItem('auth')||'null');
let pv = null;           // user's station preview {stationId, type, model, km}
let userVehicleType = 'Car';
let selectedLoginRole = '';
const PORTAL_ROLES=[
  {id:'user',icon:'car-front',title:'EV Driver',description:'Find a charger'},
  {id:'admin',icon:'plug-zap',title:'Station Admin',description:'Manage a station'},
  {id:'head',icon:'building-2',title:'City Super Admin',description:'Oversee the network'}
];
function setAuth(a){ auth=a; a?sessionStorage.setItem('auth',JSON.stringify(a)):sessionStorage.removeItem('auth'); }
function say(t, bad){
  const d=document.createElement('div'); d.className=bad?'t-bad':'t-ok'; d.textContent=t;
  $('toast').appendChild(d); setTimeout(()=>d.remove(), 4000);
}
const fmtTime = ms => { const m=Math.max(1,Math.ceil(ms/60000)); return m>=60?`${Math.floor(m/60)}h ${m%60}m`:`${m}m`; };
const validLL = (a,b) => a>=-90&&a<=90&&b>=-180&&b<=180;
function dist(a,b,c,d){ const R=6371,r=x=>x*Math.PI/180,dl=r(c-a),dn=r(d-b);
  const h=Math.sin(dl/2)**2+Math.cos(r(a))*Math.cos(r(c))*Math.sin(dn/2)**2; return 2*R*Math.asin(Math.sqrt(h)); }
function geo(latId,lngId){
  if(!navigator.geolocation) return say('Location API not available in this browser',1);
  navigator.geolocation.getCurrentPosition(
    p=>{ $(latId).value=p.coords.latitude.toFixed(6); $(lngId).value=p.coords.longitude.toFixed(6); say('Location fetched'); },
    ()=>say('Location access denied',1));
}

/* ============ CORE LOGIC ============ */
const active = s => s.status==='assigned' || s.status==='charging';
const slotBusy = (stId,slotId) => db.sessions.some(s=>s.stationId===stId && s.slotId===slotId && active(s));
const freeSlot = S => S.slots.find(sl=>sl.status==='ok' && !slotBusy(S.id,sl.id));
const freeCount = S => S.slots.filter(sl=>sl.status==='ok' && !slotBusy(S.id,sl.id)).length;
const stationRev = id => db.revenue.filter(r=>r.stationId===id).reduce((a,r)=>a+r.amount,0);
const userBusy = u => db.queue.some(q=>q.user===u) || db.sessions.some(s=>s.user===u&&(active(s)||s.status==='done'||s.status==='cancelled'));

function pump(stationId){   // first come, first served
  const S = st(stationId); if(!S) return;
  for(;;){
    const slot = freeSlot(S);
    const qi = db.queue.findIndex(q=>q.stationId===stationId);
    if(!slot || qi<0) break;
    const q = db.queue.splice(qi,1)[0];
    db.sessions.push({id:uid(), stationId, slotId:slot.id, user:q.user, type:q.type, model:q.model, kwh:q.kwh, status:'assigned'});
    db.notices.push({user:q.user, msg:`Your turn: port "${slot.name}" assigned at ${S.name}. Enter battery status.`});
  }
}
function price(S, variantId){
  const v = S.variants.find(x=>x.id===variantId);
  let p = v ? v.price : S.costPerKwh;
  const h = new Date().getHours();
  if(h>=NOON[0] && h<NOON[1]) p *= (1 - (S.noonDiscount||0)/100);   // solar noon discount
  return p;
}
function progress(s){
  const el = (Date.now()-s.startedAt)*SIM, f = Math.min(1, el/s.durationMs);
  return {pct: s.startPct + (s.targetPct-s.startPct)*f, left: Math.max(0,(s.durationMs-el)/SIM), done:f>=1};
}
function finish(s, frac){
  const S=st(s.stationId);
  s.status='done'; s.energy*=frac; s.cost*=frac;
  db.revenue.push({stationId:s.stationId, city:S?S.city:'', amount:s.cost, ts:Date.now()});
  db.notices.push({user:s.user, msg:`Charging complete at ${S?S.name:''}. Session ended.`});
  pump(s.stationId);
}
function tick(){
  load();   // pick up changes from other tabs; avoids double completion
  let changed=false;
  db.sessions.filter(s=>s.status==='charging').forEach(s=>{ if(progress(s).done){ finish(s,1); changed=true; } });
  if(changed){ save(); render(); }
  const s = auth && auth.role==='user' && db.sessions.find(x=>x.user===auth.name&&x.status==='charging');
  if(s && $('live')){ const p=progress(s);
    $('live').textContent=`${p.pct.toFixed(1)}% - time remaining ${fmtTime(p.left)}`; $('fill').style.width=p.pct+'%'; }
}
function setHealth(stationId, slotId, needsMaint){   // port health check result
  const S=st(stationId), sl=S.slots.find(x=>x.id===slotId);
  if(needsMaint){
    sl.status='maint';
    if(!db.alerts.some(a=>a.slotId===slotId && !a.resolved))
      db.alerts.push({id:uid(), stationId, slotId, msg:`Port "${sl.name}" at ${S.name} needs maintenance`, resolved:false});
  } else {
    sl.status='ok';
    db.alerts.forEach(a=>{ if(a.slotId===slotId) a.resolved=true; });
    pump(stationId);
  }
}
function nearest(type, model, lat, lng){
  const c=db.stations.filter(S=>S.slots.length && S.models.some(m=>m.type===type&&m.name===model));
  c.sort((a,b)=>dist(lat,lng,a.lat,a.lng)-dist(lat,lng,b.lat,b.lng));
  return c[0];
}

/* ============ ACTIONS ============ */
const actions = {
  /* login */
  selectLoginRole(el){ selectedLoginRole=el.value; return 'nosave'; },
  googleLogin(){
    const role=selectedLoginRole;
    if(!role) return say('Choose a portal before continuing with Google.',1);
    const name=role==='admin'?'Demo Station Admin':role==='head'?'Demo City Admin':'Demo EV Driver';
    const session={role,name};
    if(role==='head') session.city='Hubballi-Dharwad';
    if(role==='admin'){
      let station=db.stations.find(s=>same(s.admin,name));
      if(!station){
        station={
          id:uid(), city:'Hubballi-Dharwad', name:'Demo Charging Hub',
          lat:15.3647, lng:75.124, admin:name,
          models:[{id:uid(),type:'Car',name:'Demo Electric Car',kwh:60}],
          slots:[{id:uid(),name:'Bay 01',kw:60,status:'ok'}],
          variants:[{id:uid(),name:'Standard',price:18}],
          costPerKwh:18,noonDiscount:0
        };
        db.stations.push(station);
      }
      session.stationId=station.id;
    }
    setAuth(session);
  },
  selectVehicle(el){ userVehicleType=el.dataset.type; pv=null; return 'nosave'; },
  logout(){ setAuth(null); selectedLoginRole=''; pv=null; },

  /* Head Admin */
  geoHead(){ geo('sLat','sLng'); return 'skip'; },
  createStation(){
    const name=val('sName'), lat=num('sLat'), lng=num('sLng');
    if(!name||isNaN(lat)||isNaN(lng)||!validLL(lat,lng)) return say('Valid station name and location required',1);
    if(db.stations.some(s=>s.city===auth.city&&same(s.name,name))) return say('Station name already exists in this city',1);
    db.stations.push({id:uid(), city:auth.city, name, lat, lng, admin:'', models:[], slots:[], variants:[], costPerKwh:0, noonDiscount:0});
    say('Station created. Now assign an Admin.');
  },
  assignAdmin(el){
    const a=val('adm_'+el.dataset.id); st(el.dataset.id).admin=a; say(a?`Admin "${a}" assigned`:'Admin cleared');
  },
  delStation(el){
    const S=st(el.dataset.id);
    if(db.sessions.some(s=>s.stationId===S.id&&active(s))||db.queue.some(q=>q.stationId===S.id)) return say('Station has active sessions or queue',1);
    if(!confirm(`Delete station "${S.name}"?`)) return 'skip';
    db.stations=db.stations.filter(s=>s.id!==S.id);
  },

  /* Admin */
  pickStation(){ auth.stationId=val('stSel'); setAuth(auth); return 'nosave'; },
  geoAdmin(){ geo('aLat','aLng'); return 'skip'; },
  saveLoc(){
    const lat=num('aLat'), lng=num('aLng');
    if(isNaN(lat)||isNaN(lng)||!validLL(lat,lng)) return say('Invalid location',1);
    const S=st(auth.stationId); S.lat=lat; S.lng=lng; say('Station location updated');
  },
  addModel(){
    const S=st(auth.stationId), name=val('mName'), kwh=num('mKwh'), type=val('mType');
    if(!name||!(kwh>0)) return say('Model name and battery kWh (> 0) required',1);
    if(S.models.some(m=>m.type===type&&same(m.name,name))) return say('Model already exists',1);
    S.models.push({id:uid(), type, name, kwh});
  },
  delModel(el){ const S=st(auth.stationId); S.models=S.models.filter(m=>m.id!==el.dataset.id); },
  addSlot(){
    const S=st(auth.stationId), name=val('slName'), kw=num('slKw');
    if(!name||!(kw>0)) return say('Slot name and power kW (> 0) required',1);
    if(S.slots.some(x=>same(x.name,name))) return say('Slot name already exists',1);
    S.slots.push({id:uid(), name, kw, status:'ok'}); pump(S.id);
  },
  delSlot(el){
    const S=st(auth.stationId);
    if(slotBusy(S.id,el.dataset.id)) return say('Slot is in use',1);
    S.slots=S.slots.filter(x=>x.id!==el.dataset.id);
    db.alerts.forEach(a=>{ if(a.slotId===el.dataset.id) a.resolved=true; });
  },
  health(el){ setHealth(auth.stationId, el.dataset.id, el.dataset.m==='1'); },
  saveCost(){
    const S=st(auth.stationId), c=num('cKwh'), d=num('cNoon');
    if(!(c>=0)||!(d>=0&&d<=100)) return say('Invalid price or discount (0-100)',1);
    S.costPerKwh=c; S.noonDiscount=d; say('Costs saved');
  },
  addVariant(){
    const S=st(auth.stationId), name=val('vName'), p=num('vPrice');
    if(!name||!(p>=0)) return say('Variant name and price/kWh required',1);
    S.variants.push({id:uid(), name, price:p});
  },
  delVariant(el){ const S=st(auth.stationId); S.variants=S.variants.filter(v=>v.id!==el.dataset.id); },
  qMove(el){
    const S=auth.stationId, id=el.dataset.id, d=+el.dataset.d;
    const idx=db.queue.map((q,i)=>q.stationId===S?i:-1).filter(i=>i>=0);
    const pos=idx.findIndex(i=>db.queue[i].id===id), t=pos+d;
    if(t<0||t>=idx.length) return 'skip';
    [db.queue[idx[pos]],db.queue[idx[t]]]=[db.queue[idx[t]],db.queue[idx[pos]]];
  },
  qDel(el){ db.queue=db.queue.filter(q=>q.id!==el.dataset.id); },
  resolve(el){ const a=db.alerts.find(x=>x.id===el.dataset.id); setHealth(a.stationId,a.slotId,false); say('Alert resolved'); },

  /* User */
  rerender(){ pv=null; return 'nosave'; },
  geoUser(){ geo('uLat','uLng'); return 'skip'; },
  findStation(){
    const type=val('uType'), model=val('uModel'), lat=num('uLat'), lng=num('uLng');
    if(!model) return say('No vehicle models available. Admin must add models first.',1);
    if(isNaN(lat)||isNaN(lng)||!validLL(lat,lng)) return say('Enter your location or use the Location API',1);
    const S=nearest(type,model,lat,lng);
    if(!S) return say('No station with charging slots offers this model',1);
    pv={stationId:S.id,type,model,km:dist(lat,lng,S.lat,S.lng)};
    return 'nosave';
  },
  cancelPreview(){ pv=null; return 'nosave'; },
  joinStation(){
    if(!pv) return 'skip';
    const S=st(pv.stationId), m=S&&S.models.find(m=>m.type===pv.type&&m.name===pv.model);
    if(!m) { pv=null; return say('Station no longer offers this model',1); }
    if(userBusy(auth.name)) return say('You already have an active request',1);
    db.queue.push({id:uid(), stationId:S.id, user:auth.name, type:pv.type, model:pv.model, kwh:m.kwh});
    pump(S.id); pv=null;
  },
  leaveQueue(){ db.queue=db.queue.filter(q=>q.user!==auth.name); },
  startCharge(){
    const s=db.sessions.find(x=>x.user===auth.name&&x.status==='assigned'); if(!s) return;
    const lvl=num('bLevel'), hl=num('bHealth');
    if(isNaN(lvl)||lvl<0||lvl>100||isNaN(hl)||hl<0||hl>100) return say('Battery level and health must be 0-100',1);
    if(lvl>=REC) return say(`Battery is already at ${REC}% or more. Charging not needed.`,1);
    const S=st(s.stationId), sl=S.slots.find(x=>x.id===s.slotId);
    if(!sl||sl.status!=='ok') return say('Port unavailable',1);
    const e=(REC-lvl)/100*s.kwh, vid=val('bVar');
    Object.assign(s,{status:'charging', startPct:lvl, targetPct:REC, health:hl, energy:e,
      durationMs:e/sl.kw*3600000, startedAt:Date.now(), variantId:vid, cost:e*price(S,vid)});
  },
  cancelAssigned(){
    const s=db.sessions.find(x=>x.user===auth.name&&x.status==='assigned');
    if(s){ s.status='closed'; pump(s.stationId); }
  },
  stopEarly(){
    const s=db.sessions.find(x=>x.user===auth.name&&x.status==='charging');
    if(!s||!confirm('Stop charging now? You pay only for energy delivered.')) return 'skip';
    const p=progress(s); finish(s,(p.pct-s.startPct)/(s.targetPct-s.startPct));
  },
  closeDone(){ db.sessions.filter(x=>x.user===auth.name&&(x.status==='done'||x.status==='cancelled')).forEach(x=>x.status='closed'); },
  clearNotes(){ db.notices=db.notices.filter(n=>n.user!==auth.name); }
};

function run(el, name){
  load();
  const r=actions[name](el);
  if(r==='skip') return;
  if(r!=='nosave') save();
  render();
}
document.addEventListener('click', e=>{ const el=e.target.closest('[data-a]'); if(el) run(el, el.dataset.a); });
document.addEventListener('change', e=>{ const el=e.target.closest('[data-c]'); if(el) run(el, el.dataset.c); });
window.addEventListener('storage', e=>{
  if(e.key!==KEY) return; load();
  if(!/INPUT|SELECT/.test(document.activeElement.tagName)) render();
});

/* ============ VIEWS ============ */
const badge = (t,c) => `<span class="tag ${c||''}">${t}</span>`;

function loginView(){
  return `<section class="login-panel">
  <div class="login-brand"><img class="login-brand-logo" src="ohmies-ev-logo.png" alt="The Ohmies EV"></div>
  <span class="eyebrow">HUBBALLI–DHARWAD NETWORK</span>
  <h1>Power your <span>journey.</span></h1>
  <p class="login-description">Choose your portal, then continue with Google.</p>
  <div class="login-form">
    <label for="loginRole">Select your role</label>
    <select id="loginRole" data-c="selectLoginRole">
      <option value="" ${selectedLoginRole?'':'selected'}>Choose a portal</option>
      ${PORTAL_ROLES.map(role=>`<option value="${role.id}" ${selectedLoginRole===role.id?'selected':''}>${role.title}</option>`).join('')}
    </select>
    <button class="google-signin" data-a="googleLogin" ${selectedLoginRole?'':'disabled'}><span class="google-mark" aria-hidden="true">G</span>Continue with Google</button>
  </div>
  <p class="demo-disclaimer"><strong>Demo mode:</strong> Google sign-in is simulated; Supabase authentication is not connected.</p>
  </section>`;
}

function headView(){
  const mine=db.stations.filter(s=>s.city===auth.city);
  const total=mine.reduce((a,s)=>a+stationRev(s.id),0);
  return `<section><h3>City: ${esc(auth.city)} - total revenue ${money(total)}</h3></section>
  <section><h3>Create new station</h3>
  <input id="sName" placeholder="Station name">
  <input id="sLat" placeholder="Latitude" size="10"><input id="sLng" placeholder="Longitude" size="10">
  <button class="sec" data-a="geoHead">Select via Location API</button>
  <button data-a="createStation">Create station</button></section>
  <section><h3>Stations &amp; Admins</h3>
  ${mine.length?`<table><tr><th>Station</th><th>Location</th><th>Slots</th><th>Admin</th><th>Revenue</th><th></th></tr>${mine.map(s=>`
  <tr><td>${esc(s.name)}</td><td>${s.lat}, ${s.lng}</td>
  <td>${s.slots.length} ${db.alerts.some(a=>a.stationId===s.id&&!a.resolved)?badge('alert','bad'):''}</td>
  <td><input id="adm_${s.id}" value="${esc(s.admin)}" placeholder="Admin name" size="12"><button data-a="assignAdmin" data-id="${s.id}">Assign</button></td>
  <td>${money(stationRev(s.id))}</td><td><button class="del" data-a="delStation" data-id="${s.id}">Delete</button></td></tr>`).join('')}</table>`:'No stations in this city yet.'}</section>`;
}

function adminView(){
  const mine=db.stations.filter(s=>same(s.admin,auth.name));
  const S=mine.find(s=>s.id===auth.stationId)||mine[0];
  if(!S) return '<section>You are no longer assigned to any station.</section>';
  auth.stationId=S.id;
  const q=db.queue.filter(x=>x.stationId===S.id);
  const al=db.alerts.filter(a=>a.stationId===S.id&&!a.resolved);
  const act=db.sessions.filter(s=>s.stationId===S.id&&active(s));
  return `<section><h3>${esc(S.name)} (${esc(S.city)}) - revenue ${money(stationRev(S.id))}</h3>
  ${mine.length>1?`<select id="stSel" data-c="pickStation">${mine.map(s=>`<option value="${s.id}" ${s.id===S.id?'selected':''}>${esc(s.name)}</option>`).join('')}</select>`:''}
  Location <input id="aLat" value="${S.lat}" size="10"><input id="aLng" value="${S.lng}" size="10">
  <button class="sec" data-a="geoAdmin">Location API</button><button data-a="saveLoc">Save</button></section>

  <section><h3>Maintenance alerts</h3>
  ${al.length?al.map(a=>`<div class="bad">${esc(a.msg)} <button data-a="resolve" data-id="${a.id}">Mark resolved</button></div>`).join(''):'<span class="muted">No alerts</span>'}</section>

  <section><h3>Vehicle models</h3>
  <select id="mType"><option>Car</option><option>Scooty</option><option>Bike</option></select>
  <input id="mName" placeholder="Model name"><input id="mKwh" placeholder="Battery kWh" size="10">
  <button data-a="addModel">Add</button>
  <table>${S.models.map(m=>`<tr><td>${m.type}</td><td>${esc(m.name)}</td><td>${m.kwh} kWh</td><td><button class="del" data-a="delModel" data-id="${m.id}">Remove</button></td></tr>`).join('')}</table></section>

  <section><h3>Charging slots</h3>
  <input id="slName" placeholder="Slot / port name"><input id="slKw" placeholder="Power kW" size="10">
  <button data-a="addSlot">Add</button>
  <table>${S.slots.map(sl=>`<tr><td>${esc(sl.name)}</td><td>${sl.kw} kW</td>
  <td>${sl.status==='maint'?badge('needs maintenance','bad'):slotBusy(S.id,sl.id)?badge('in use','busy'):badge('free','free')}</td>
  <td>${sl.status==='maint'
     ?`<button class="sec" data-a="health" data-id="${sl.id}" data-m="0">Port OK</button>`
     :`<button class="sec" data-a="health" data-id="${sl.id}" data-m="1">Health check: report issue</button>`}
  <button class="del" data-a="delSlot" data-id="${sl.id}">Remove</button></td></tr>`).join('')}</table></section>

  <section><h3>Costs &amp; charging variants</h3>
  Base price/kWh <input id="cKwh" value="${S.costPerKwh}" size="6">
  Solar noon discount % (${NOON[0]}:00-${NOON[1]}:00) <input id="cNoon" value="${S.noonDiscount}" size="4">
  <button data-a="saveCost">Save</button><br>
  <input id="vName" placeholder="Variant name (e.g. Fast)"><input id="vPrice" placeholder="Price/kWh" size="10">
  <button data-a="addVariant">Add variant</button>
  <table>${S.variants.map(v=>`<tr><td>${esc(v.name)}</td><td>${v.price}/kWh</td><td><button class="del" data-a="delVariant" data-id="${v.id}">Remove</button></td></tr>`).join('')}</table></section>

  <section><h3>Queue (first come, first served; manual override)</h3>
  ${q.length?`<table>${q.map((x,i)=>`<tr><td>${i+1}</td><td>${esc(x.user)}</td><td>${x.type} - ${esc(x.model)}</td>
  <td><button class="sec" data-a="qMove" data-id="${x.id}" data-d="-1">Up</button><button class="sec" data-a="qMove" data-id="${x.id}" data-d="1">Down</button>
  <button class="del" data-a="qDel" data-id="${x.id}">Remove</button></td></tr>`).join('')}</table>`:'<span class="muted">Queue is empty</span>'}</section>

  <section><h3>Active sessions</h3>
  ${act.length?act.map(s=>`<div>${esc(s.user)} @ ${esc(S.slots.find(x=>x.id===s.slotId)?.name)} - ${s.status}${s.status==='charging'?` (${progress(s).pct.toFixed(0)}%)`:''}</div>`).join(''):'<span class="muted">None</span>'}</section>`;
}

function stepper(n){
  const L=['Vehicle','Station','Queue','Assigned','Battery','Charging','Done'];
  return `<div class="steps">${L.map((x,i)=>`<span class="${i<n?'done':i===n?'on':''}">${i+1}. ${x}</span>`).join('')}</div>`;
}

function userView(){
  const notes=db.notices.filter(n=>n.user===auth.name);
  let h = notes.length?`<section><h3>Notifications</h3>${notes.map(n=>`<div>${esc(n.msg)}</div>`).join('')}
    <button class="sec" data-a="clearNotes">Clear</button></section>`:'';
  const s=db.sessions.find(x=>x.user===auth.name&&(active(x)||x.status==='done'||x.status==='cancelled'));
  const q=db.queue.find(x=>x.user===auth.name);

  if(s&&s.status==='done')
    return h+`<section>${stepper(7)}<h3>Charging complete</h3>Energy delivered ${money(s.energy)} kWh, amount ${money(s.cost)}.<br>
    <button data-a="closeDone">Finish</button></section>`;
  if(s&&s.status==='charging'){
    const p=progress(s), S=st(s.stationId);
    return h+`<section>${stepper(5)}<h3>Charging in progress</h3>
    ${esc(S.name)} | battery health ${s.health}% | target ${s.targetPct}% | amount ${money(s.cost)}
    <div class="prog"><i id="fill" style="width:${p.pct}%"></i></div>
    <b id="live">${p.pct.toFixed(1)}% - time remaining ${fmtTime(p.left)}</b><br>
    <button class="del" data-a="stopEarly">Stop charging</button></section>`;
  }
  if(s&&s.status==='assigned'){
    const S=st(s.stationId), sl=S.slots.find(x=>x.id===s.slotId);
    return h+`<section>${stepper(4)}<h3>Vehicle assigned: ${esc(S.name)}, port ${esc(sl.name)} (${sl.kw} kW)</h3>
    Battery level % <input id="bLevel" size="5" oninput="est()">
    Battery health % <input id="bHealth" size="5">
    ${S.variants.length?`Variant <select id="bVar" onchange="est()"><option value="">Standard</option>${S.variants.map(v=>`<option value="${v.id}">${esc(v.name)} (${v.price}/kWh)</option>`).join('')}</select>`:'<input id="bVar" type="hidden">'}
    <p id="est" class="muted">Recommended charge level: ${REC}%</p>
    <button data-a="startCharge">Start charging to ${REC}%</button>
    <button class="sec" data-a="cancelAssigned">Cancel</button></section>`;
  }
  if(q){
    const pos=db.queue.filter(x=>x.stationId===q.stationId).findIndex(x=>x.id===q.id)+1;
    return h+`<section>${stepper(2)}<h3>Waiting in queue</h3>${esc(st(q.stationId)?.name)}: position ${pos}. No free slot right now.
    <br><button class="sec" data-a="leaveQueue">Leave queue</button></section>`;
  }
  if(pv){
    const S=st(pv.stationId);
    return h+`<section>${stepper(1)}<h3>Nearest station: ${esc(S.name)}</h3>
    ${pv.km.toFixed(1)} km away | free slots: ${freeCount(S)}/${S.slots.length} | people in queue: ${db.queue.filter(x=>x.stationId===S.id).length}<br>
    ${freeCount(S)?'A port will be assigned immediately.':'You will join the queue (first come, first served).'}<br>
    <button data-a="joinStation">Confirm</button><button class="sec" data-a="cancelPreview">Back</button></section>`;
  }
  const type=userVehicleType, models=[];
  db.stations.forEach(S=>S.models.filter(m=>m.type===type).forEach(m=>{ if(!models.includes(m.name)) models.push(m.name); }));
  const vehicleTypes=[['Car','4-WHEELER','car-front'],['Scooty','2-WHEELER','bike'],['Bike','2-WHEELER','bike']];
  return h+`<section class="driver-intro">${stepper(0)}<span class="eyebrow">EV DRIVER PORTAL</span><h1>Power your journey in seconds.</h1>
  <p class="muted">Choose your vehicle, find a compatible charger, and get back on the road.</p>
  <div class="vehicle-categories">${vehicleTypes.map(([name,category,label])=>`
    <button class="vehicle-card ${type===name?'selected':''}" data-a="selectVehicle" data-type="${name}" aria-pressed="${type===name}">
      <span class="vehicle-category">${category}</span>
      <span class="vehicle-image-placeholder" role="img" aria-label="${name} image placeholder"><i data-lucide="${label}" aria-hidden="true"></i></span>
      <strong>${name==='Car'?'Electric car':name==='Scooty'?'Electric scooty':'Electric bike'}</strong>
      <small>Choose vehicle type</small>
    </button>`).join('')}</div>
  </section>
  <section class="search-panel"><h2>Find your charging station</h2>
  <div class="search-fields">
    <label for="uModel">Vehicle model</label><select id="uModel">${models.map(m=>`<option>${esc(m)}</option>`).join('')||'<option value="">(no models yet)</option>'}</select>
    <label for="uLat">Your location</label><div class="location-fields"><input id="uLat" placeholder="Latitude" inputmode="decimal"><input id="uLng" placeholder="Longitude" inputmode="decimal">
    <button class="sec" data-a="geoUser">Use my location</button></div>
    <button data-a="findStation">Find nearest station</button>
  </div></section>`;
}
window.est=function(){
  const s=db.sessions.find(x=>x.user===auth.name&&x.status==='assigned'); if(!s||!$('est')) return;
  const S=st(s.stationId), sl=S.slots.find(x=>x.id===s.slotId), l=num('bLevel');
  if(isNaN(l)||l<0||l>100){ $('est').textContent=`Recommended charge level: ${REC}%`; return; }
  if(l>=REC){ $('est').textContent=`Already at ${REC}% or more, no charging needed.`; return; }
  const e=(REC-l)/100*s.kwh;
  $('est').textContent=`Charge ${l}% to ${REC}%: ${money(e)} kWh | estimated time ${fmtTime(e/sl.kw*3600000)} | amount ${money(e*price(S,val('bVar')))}`;
};

function render(){
  const currentRole=auth?auth.role:'user';
  const roleTitle=PORTAL_ROLES.find(role=>role.id===currentRole)?.title||'EV Driver';
  const page=!auth?loginView():auth.role==='head'?headView():auth.role==='admin'?adminView():userView();
  $('app').innerHTML=`<div class="app-shell ${!auth?'auth-shell':''}">
    <aside class="sidebar">
      <a class="brand" href="#" aria-label="The Ohmies EV home"><img class="brand-logo" src="ohmies-ev-logo.png" alt=""><span><strong>THE OHMIES EV</strong><small>EV CHARGING NETWORK</small></span></a>
      <div class="network-status"><span class="status-dot"></span><span>${auth?'Demo account ready':'Choose a portal'}</span></div>
      <p class="sidebar-label">YOUR PORTAL</p>
      ${auth?`<nav class="role-nav" aria-label="Current portal">${PORTAL_ROLES.map(role=>`
        <button class="role-link ${currentRole===role.id?'active':''}" disabled data-role="${role.id}" aria-current="${currentRole===role.id?'page':'false'}">
          <span class="role-icon"><i data-lucide="${role.icon}" aria-hidden="true"></i></span><span class="role-copy"><strong>${role.title}</strong><small>${role.description}</small></span><span class="role-arrow"><i data-lucide="chevron-right" aria-hidden="true"></i></span>
        </button>`).join('')}</nav>`:''}
      <div class="sidebar-bottom">
        <div class="sidebar-user"><span class="user-avatar"><i data-lucide="user-round" aria-hidden="true"></i></span><span><strong>${auth?esc(auth.name):'The Ohmies EV Portal'}</strong><small>${auth?roleTitle:'Hubballi–Dharwad Network'}</small></span></div>
        ${auth?'<button class="logout-button" data-a="logout"><i data-lucide="log-out" aria-hidden="true"></i>Log out</button>':'<p class="sidebar-note">Clean energy. Smarter journeys.</p>'}
      </div>
    </aside>
    <div class="workspace">
      <header class="topbar"><div><span class="topbar-kicker">HUBBALLI–DHARWAD</span><strong>${auth?roleTitle:'Smart EV Network'}</strong></div>
        <span class="topbar-status"><span class="status-dot"></span>${auth?'Signed in':'Demo mode'}</span>
      </header>
      <div class="page-content page-${currentRole}">${page}</div>
      <footer class="page-footer"><span>THE OHMIES EV <i></i> SMART CHARGING NETWORK</span><span>Powering cleaner journeys</span></footer>
    </div>
  </div>`;
  if(window.lucide&&typeof window.lucide.createIcons==='function') window.lucide.createIcons();
}
render(); setInterval(tick,1000);