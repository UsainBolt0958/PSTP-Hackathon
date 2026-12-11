/* ============ CONFIG ============ */
const SIM = 60;          // simulation speed: 1 real sec = 60 sim sec (remove when backend reports real progress)
const REC = 80;          // recommended charge %
const NOON = [11, 14];   // solar noon window (hours)
const KEY = 'ev_db_v2';
const supabaseClient = window.supabase && window.SUPABASE_CONFIG?.mode==='supabase'
  ? window.supabase.createClient(window.SUPABASE_CONFIG.url, window.SUPABASE_CONFIG.publishableKey)
  : null;

/* ============ STORE (swap load/save for backend calls) ============ */
const empty = () => ({stations:[], queue:[], sessions:[], alerts:[], notices:[], revenue:[], bookings:[], driverProfiles:{}});
let db = empty();
function load(){
  try{ db = Object.assign(empty(), JSON.parse(localStorage.getItem(KEY)||'{}')); }catch(e){ db = empty(); }
  if(!db.driverProfiles || typeof db.driverProfiles!=='object') db.driverProfiles={};
  if(!Array.isArray(db.bookings)) db.bookings=[];
}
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
let auth = null;
let pv = null;           // user's station preview {stationId, type, model, km}
let userLocation = null;
let selectedLoginRole = '';
let activeSection = null;
let selectedVehicleCategory = 'Car';
let vehiclePhotoIndex = null;
let bookingDraft = null;
let stationMap = null;
let stationMarkers = null;
let pendingSlotLocation = null;
let slotMapPendingMarker = null;
let pendingStationLocation = null;
let headStationPendingMarker = null;
const PORTAL_ROLES=[
  {id:'user',icon:'car-front',title:'EV Driver',description:'Find a charger'},
  {id:'admin',icon:'plug-zap',title:'Station Admin',description:'Manage a station'},
  {id:'head',icon:'building-2',title:'City Super Admin',description:'Oversee the network'}
];
const VEHICLE_CATALOG={
  Car:[
    {name:'Ohmies Volt S',battery:'64 kWh',range:'420 km',note:'Long-range demo sedan',image:'the%20homies/c1.jpeg'},
    {name:'Ohmies Urban E2',battery:'45 kWh',range:'315 km',note:'Compact city demo',image:'the%20homies/c2.jpeg'},
    {name:'Ohmies Trail X',battery:'72 kWh',range:'460 km',note:'All-road demo crossover',image:'the%20homies/c3.jpeg'},
    {name:'Ohmies Metro 4',battery:'38 kWh',range:'270 km',note:'Everyday city demo',image:'the%20homies/c4.jpeg'},
    {name:'Ohmies Tourer GT',battery:'78 kWh',range:'510 km',note:'Touring demo model',image:'the%20homies/c5.jpeg'},
    {name:'Ohmies Mini E',battery:'32 kWh',range:'230 km',note:'Small-footprint demo',image:'the%20homies/c6.jpeg'}
  ],
  Scooty:[
    {name:'Ohmies Glide 450',battery:'3.7 kWh',range:'145 km',note:'City commuter demo',image:'the%20homies/s1.jpeg'},
    {name:'Ohmies Sprint Pro',battery:'4.2 kWh',range:'165 km',note:'Extended-range demo',image:'the%20homies/s2.jpeg'},
    {name:'Ohmies Loop S',battery:'3.2 kWh',range:'125 km',note:'Lightweight demo',image:'the%20homies/s3.jpeg'},
    {name:'Ohmies Classic E',battery:'3.5 kWh',range:'135 km',note:'Comfort commuter demo',image:'the%20homies/s4.jpeg'}
  ],
  Bike:[
    {name:'Ohmies City E-bike',battery:'0.7 kWh',range:'85 km',note:'Pedal-assist demo model',image:''}
  ]
};
const VEHICLE_CATEGORIES=[
  {type:'Car',icon:'car-front',label:'Electric cars'},
  {type:'Scooty',icon:'bike',label:'Electric scooties'},
  {type:'Bike',icon:'bike',label:'Electric bikes'}
];
const driverProfile = (name=auth?.name) => name && db.driverProfiles ? db.driverProfiles[name]||null : null;
if(auth?.role==='user'&&driverProfile()) selectedVehicleCategory=driverProfile().type;
function setAuth(a){
  auth=a;
  if(window.SUPABASE_CONFIG?.mode==='static'){
    a?sessionStorage.setItem('auth',JSON.stringify(a)):sessionStorage.removeItem('auth');
  } else {
    sessionStorage.removeItem('auth');
  }
}
async function restoreAuth(session){
  if(!session?.user) { setAuth(null); return; }
  const {data,error}=await supabaseClient
    .from('profiles')
    .select('id,email,full_name,role,city,station_id')
    .eq('id',session.user.id)
    .single();
  if(error) throw new Error(`Could not load your profile. Run supabase/schema.sql in the Supabase SQL Editor. ${error.message}`);
  const requestedRole=sessionStorage.getItem('requested_role');
  sessionStorage.removeItem('requested_role');
  setAuth({
    id:data.id,
    email:data.email,
    name:data.full_name||data.email,
    role:data.role,
    city:data.city,
    stationId:data.station_id
  });
  if(requestedRole&&requestedRole!==data.role){
    say(`This account is registered as ${PORTAL_ROLES.find(x=>x.id===data.role)?.title||data.role}. Contact an administrator to change access.`,1);
  }
  if(data.role==='user'&&!driverProfile()) activeSection='driver-vehicle-setup';
}
async function initializeAuth(){
  if(window.SUPABASE_CONFIG?.mode==='static'){
    const saved=sessionStorage.getItem('auth');
    if(saved) setAuth(JSON.parse(saved));
    return;
  }
  if(!supabaseClient) return;
  const {data,error}=await supabaseClient.auth.getSession();
  if(error) throw new Error(`Could not restore Supabase session. ${error.message}`);
  if(data.session) await restoreAuth(data.session);
  supabaseClient.auth.onAuthStateChange((event,session)=>{
    if(event==='SIGNED_OUT'){
      setAuth(null);
      render();
      return;
    }
    if(session) restoreAuth(session).then(render).catch(error=>say(error.message,1));
  });
}
function say(t, bad){
  const d=document.createElement('div'); d.className=bad?'t-bad':'t-ok'; d.textContent=t;
  $('toast').appendChild(d); setTimeout(()=>d.remove(), 4000);
}
const fmtTime = ms => { const m=Math.max(1,Math.ceil(ms/60000)); return m>=60?`${Math.floor(m/60)}h ${m%60}m`:`${m}m`; };
const validLL = (a,b) => a>=-90&&a<=90&&b>=-180&&b<=180;
function dist(a,b,c,d){ const R=6371,r=x=>x*Math.PI/180,dl=r(c-a),dn=r(d-b);
  const h=Math.sin(dl/2)**2+Math.cos(r(a))*Math.cos(r(c))*Math.sin(dn/2)**2; return 2*R*Math.asin(Math.sqrt(h)); }
function basicDriveEstimate(straightLineKm){
  const approximateRoadKm=straightLineKm*1.25;
  return {distanceKm:approximateRoadKm,minutes:Math.max(1,Math.ceil(approximateRoadKm/30*60))};
}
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
const upcomingBooking = u => db.bookings.find(b=>b.user===u&&b.status==='confirmed'&&Number(b.endAt)>Date.now());
const userBusy = u => db.queue.some(q=>q.user===u) || db.sessions.some(s=>s.user===u&&(active(s)||s.status==='done'||s.status==='cancelled')) || !!upcomingBooking(u);
function bookingTimeOptions(){
  const step=30*60*1000, first=Math.ceil((Date.now()+1000)/step)*step;
  return Array.from({length:48},(_,i)=>{
    const startAt=first+i*step;
    const label=bookingTimeLabel(startAt);
    return `<option value="${startAt}">${esc(label)}</option>`;
  });
}
function bookingTimeLabel(startAt){
  return new Date(startAt).toLocaleString(undefined,{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
}
function bookingEstimate(S,model,slot,currentPct,targetPct,variantId){
  const energy=model.kwh*(targetPct-currentPct)/100;
  const durationMs=energy/slot.kw*3600000;
  return {energy,durationMs,cost:energy*price(S,variantId)};
}
function bookingSlotAvailable(S,slot,startAt,endAt){
  if(startAt<=Date.now()||slot.status!=='ok'||slotBusy(S.id,slot.id)) return false;
  return !db.bookings.some(b=>b.status==='confirmed'&&b.stationId===S.id&&b.slotId===slot.id&&Number(b.startAt)<endAt&&Number(b.endAt)>startAt);
}
function bookingSelection(){
  const S=pv&&st(pv.stationId);
  const model=S&&S.models.find(m=>m.type===pv.type&&m.name===pv.model);
  const slot=S&&S.slots.find(sl=>sl.id===val('booking-slot'));
  return {
    S,model,slot,currentPct:num('charge-current'),targetPct:num('charge-target'),
    startAt:Number(val('booking-time')),variantId:val('booking-variant')
  };
}
function updateBookingEstimate(){
  const output=$('booking-estimate');
  if(!output) return;
  const selection=bookingSelection();
  const {S,model,slot,currentPct,targetPct,variantId}=selection;
  if(bookingDraft){
    bookingDraft=null;
    if($('booking-payment')) $('booking-payment').hidden=true;
    if($('booking-availability-status')){
      $('booking-availability-status').dataset.state='idle';
      $('booking-availability-status').textContent='Selections changed. Check availability again.';
    }
  }
  if(!S||!model||!slot||!(model.kwh>0)||!(slot.kw>0)||!Number.isFinite(currentPct)||!Number.isFinite(targetPct)||
    currentPct<0||currentPct>=100||targetPct<0||targetPct>100||targetPct<=currentPct){
    output.textContent='Enter a current charge and a higher target to see the estimate.';
    return;
  }
  const estimate=bookingEstimate(S,model,slot,currentPct,targetPct,variantId);
  output.textContent=`Estimated ${money(estimate.energy)} kWh · ${fmtTime(estimate.durationMs)} at ${slot.kw} kW · ${money(estimate.cost)} total`;
  const timeSelect=$('booking-time');
  if(timeSelect){
    Array.from(timeSelect.options).forEach(option=>{
      const startAt=Number(option.value);
      const available=bookingSlotAvailable(S,slot,startAt,startAt+estimate.durationMs);
      option.textContent=`${bookingTimeLabel(startAt)} · ${available?'Available':'Not available'}`;
      option.dataset.available=available?'true':'false';
    });
    const startAt=Number(timeSelect.value), endAt=startAt+estimate.durationMs;
    const status=$('booking-availability-status');
    if(status&&!bookingDraft){
      const available=bookingSlotAvailable(S,slot,startAt,endAt);
      status.dataset.state=available?'available':'unavailable';
      status.textContent=available
        ?'Selected time is available. Check availability to reserve it.'
        :'Not available for this port and time. Choose a time marked Available.';
    }
  }
}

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
  const c=db.stations.filter(S=>validLL(Number(S.lat),Number(S.lng))&&S.slots.length&&S.models.some(m=>m.type===type&&m.name===model));
  c.sort((a,b)=>dist(lat,lng,a.lat,a.lng)-dist(lat,lng,b.lat,b.lng));
  return c[0];
}

/* ============ ACTIONS ============ */
const actions = {
  /* login */
  selectLoginRole(el){ selectedLoginRole=el.value; return 'nosave'; },
  async googleLogin(){
    const role=selectedLoginRole;
    if(!role) return say('Choose a portal before continuing with Google.',1);
    if(window.SUPABASE_CONFIG?.mode==='static'){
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
      if(role==='user'){
        const profile=driverProfile(name);
        selectedVehicleCategory=profile?.type||'Car';
        activeSection=profile?'driver-booking':'driver-vehicle-setup';
      }
      return;
    }
    if(!supabaseClient) return say('Supabase is not configured. Check supabase-config.js and reload.',1);
    if(location.protocol==='file:') return say('Open this app from localhost (HTTP) to use Google sign-in.',1);
    sessionStorage.setItem('requested_role',role);
    const {error}=await supabaseClient.auth.signInWithOAuth({
      provider:'google',
      options:{redirectTo:window.location.origin+window.location.pathname}
    });
    if(error) throw new Error(`Google sign-in failed. ${error.message}`);
    return 'skip';
  },
  selectVehicleCategory(el){
    if(!VEHICLE_CATALOG[el.dataset.type]) return 'skip';
    selectedVehicleCategory=el.dataset.type;
    vehiclePhotoIndex=el.dataset.type==='Car'?0:null;
    return 'nosave';
  },
  saveVehicle(el){
    const type=el.dataset.type, model=VEHICLE_CATALOG[type]?.[Number(el.dataset.index)];
    if(!auth||auth.role!=='user'||!model) return say('Choose a vehicle model first.',1);
    db.driverProfiles[auth.name]={type,name:model.name,battery:model.battery,range:model.range,note:model.note,image:model.image};
    pv=null;
    activeSection='driver-booking';
    say(`${model.name} saved to your account.`);
  },
  scrollVehicleModels(el){
    const track=$('vehicle-model-track');
    if(track) track.scrollBy({left:Number(el.dataset.direction||1)*Math.max(260,track.clientWidth*.75),behavior:'smooth'});
    return 'skip';
  },
  openVehiclePhoto(el){
    const type=el.dataset.type, index=Number(el.dataset.index);
    if(!VEHICLE_CATALOG[type]?.[index]) return 'skip';
    selectedVehicleCategory=type;
    vehiclePhotoIndex=index;
    return 'nosave';
  },
  moveVehiclePhoto(el){
    const models=VEHICLE_CATALOG[selectedVehicleCategory]||[];
    if(models.length) vehiclePhotoIndex=(Number(vehiclePhotoIndex)+Number(el.dataset.direction)+models.length)%models.length;
    return 'nosave';
  },
  selectVehiclePhoto(el){
    const index=Number(el.dataset.index);
    if(VEHICLE_CATALOG[selectedVehicleCategory]?.[index]) vehiclePhotoIndex=index;
    return 'nosave';
  },
  closeVehiclePhoto(){ vehiclePhotoIndex=null; return 'nosave'; },
  async logout(){
    if(supabaseClient){
      const {error}=await supabaseClient.auth.signOut();
      if(error) throw new Error(`Could not sign out. ${error.message}`);
    }
    setAuth(null); selectedLoginRole=''; pv=null; userLocation=null; vehiclePhotoIndex=null;
  },

  /* Head Admin */
  createStation(){
    const name=val('sName'), location=pendingStationLocation;
    if(!name) return say('Station name required',1);
    if(!location||!validLL(location.lat,location.lng)) return say('Select a valid station location on the map',1);
    if(db.stations.some(s=>s.city===auth.city&&same(s.name,name))) return say('Station name already exists in this city',1);
    db.stations.push({id:uid(), city:auth.city, name, lat:location.lat, lng:location.lng, admin:'', models:[], slots:[], variants:[], costPerKwh:0, noonDiscount:0});
    pendingStationLocation=null;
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
  pickStation(){ auth.stationId=val('stSel'); pendingSlotLocation=null; setAuth(auth); return 'nosave'; },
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
    const slot={id:uid(),name,kw,status:'ok'};
    if(pendingSlotLocation) Object.assign(slot,pendingSlotLocation);
    S.slots.push(slot);
    pendingSlotLocation=null;
    pump(S.id);
  },
  clearSlotLocation(){
    pendingSlotLocation=null;
    if(slotMapPendingMarker&&stationMap) stationMap.removeLayer(slotMapPendingMarker);
    slotMapPendingMarker=null;
    return 'nosave';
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
  geoUser(){
    userLocation=null;
    const status=$('user-location-status');
    refreshStationMap();
    if(!navigator.geolocation){
      if(status) status.textContent='Location access is not available in this browser.';
      say('Location API not available in this browser',1);
      return 'skip';
    }
    if(status) status.textContent='Requesting location permission...';
    navigator.geolocation.getCurrentPosition(
      p=>{
        userLocation={lat:p.coords.latitude,lng:p.coords.longitude};
        if($('user-location-status')) $('user-location-status').textContent='Your location is ready.';
        refreshStationMap();
        say('Your location is ready.');
      },
      ()=>{
        if($('user-location-status')) $('user-location-status').textContent='Location permission was denied or unavailable.';
        say('Could not access your location. Check browser permission and try again.',1);
      },
      {enableHighAccuracy:true,timeout:10000,maximumAge:60000}
    );
    return 'skip';
  },
  findStation(){
    const type=driverProfile()?.type, model=val('uModel');
    if(!type) return say('Choose and save a vehicle before searching for stations.',1);
    if(!model) return say('No vehicle models available. Admin must add models first.',1);
    if(!userLocation) return say('Select Your location to allow access before searching.',1);
    const {lat,lng}=userLocation;
    const S=nearest(type,model,lat,lng);
    if(!S) return say('No station with charging slots offers this model',1);
    pv={stationId:S.id,type,model,km:dist(lat,lng,S.lat,S.lng)};
    return 'nosave';
  },
  cancelPreview(){ pv=null; bookingDraft=null; return 'nosave'; },
  checkBookingAvailability(){
    const selection=bookingSelection();
    const {S,model,slot,currentPct,targetPct,startAt,variantId}=selection;
    const status=$('booking-availability-status'), payment=$('booking-payment');
    bookingDraft=null;
    if(payment) payment.hidden=true;
    if(status) status.dataset.state='idle';
    if(!S||!model||!slot){
      say('Choose a vehicle model and charging port first.',1);
      return 'skip';
    }
    if(!(model.kwh>0)||!(slot.kw>0)||!Number.isFinite(currentPct)||!Number.isFinite(targetPct)||
      currentPct<0||currentPct>=100||targetPct<=currentPct||targetPct>100){
      say('Enter a valid current charge and a higher target charge (0–100%).',1);
      return 'skip';
    }
    if(!Number.isFinite(startAt)||startAt<=Date.now()){
      say('Choose a future 30-minute time slot.',1);
      return 'skip';
    }
    const estimate=bookingEstimate(S,model,slot,currentPct,targetPct,variantId);
    const endAt=startAt+estimate.durationMs;
    if(!bookingSlotAvailable(S,slot,startAt,endAt)){
      if(status){
        status.dataset.state='unavailable';
        status.textContent='Not available — this port is in use, under maintenance, or already reserved at that time. Choose another port or time.';
      }
      say('Selected port is not available at that time.',1);
      return 'skip';
    }
    bookingDraft={
      stationId:S.id,slotId:slot.id,type:pv.type,model:model.name,
      currentPct,targetPct,batteryKwh:model.kwh,energy:estimate.energy,
      durationMs:estimate.durationMs,startAt,endAt,cost:estimate.cost,variantId
    };
    if(status){
      status.dataset.state='available';
      status.textContent=`Available — ${slot.name} is free for your selected time.`;
    }
    const summary=$('booking-payment-summary');
    if(summary) summary.textContent=`Advance payment: ${money(estimate.cost)} for ${money(estimate.energy)} kWh. Estimated charging time: ${fmtTime(estimate.durationMs)}.`;
    if(payment) payment.hidden=false;
    return 'skip';
  },
  payAdvance(){
    if(!bookingDraft){
      say('Check the port availability before continuing to payment.',1);
      return 'skip';
    }
    const S=st(bookingDraft.stationId), slot=S&&S.slots.find(sl=>sl.id===bookingDraft.slotId);
    if(!S||!slot||bookingDraft.startAt<=Date.now()||!bookingSlotAvailable(S,slot,bookingDraft.startAt,bookingDraft.endAt)){
      bookingDraft=null;
      if($('booking-payment')) $('booking-payment').hidden=true;
      if($('booking-availability-status')){
        $('booking-availability-status').dataset.state='unavailable';
        $('booking-availability-status').textContent='Not available — the selected time has passed or the port was just reserved. Please choose another time.';
      }
      say('This port is no longer available at the selected time.',1);
      return 'skip';
    }
    if(db.queue.some(q=>q.user===auth.name)||db.sessions.some(s=>s.user===auth.name&&active(s))){
      bookingDraft=null;
      if($('booking-payment')) $('booking-payment').hidden=true;
      say('You already have an active charging request.',1);
      return 'skip';
    }
    db.bookings.push({
      id:uid(),...bookingDraft,user:auth.name,status:'confirmed',
      paymentStatus:'demo-paid',createdAt:Date.now()
    });
    bookingDraft=null;
    pv=null;
    activeSection='driver-booking-confirmation';
    say('Booking confirmed. Demo advance payment completed; no real payment was processed.');
  },
  cancelBooking(){
    const booking=upcomingBooking(auth.name);
    if(booking) booking.status='cancelled';
    bookingDraft=null;
    say('Booking cancelled. No real payment was processed.');
  },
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

async function run(el, name){
  load();
  try{
    const r=await actions[name](el);
    if(r==='skip') return;
    if(r!=='nosave') save();
    render();
  }catch(error){
    say(error.message||'The action could not be completed.',1);
  }
}
document.addEventListener('click', e=>{
  if(e.target===e.currentTarget.querySelector('.vehicle-lightbox-backdrop')){
    run(e.target,'closeVehiclePhoto'); return;
  }
  const section=e.target.closest('[data-section]');
  if(section){
    if(section.dataset.section==='driver-vehicle-setup'&&auth?.role==='user') selectedVehicleCategory=driverProfile()?.type||'Car';
    activeSection=section.dataset.section; render(); return;
  }
  const el=e.target.closest('[data-a]');
  if(el) run(el, el.dataset.a);
});
document.addEventListener('keydown', e=>{
  if(vehiclePhotoIndex===null) return;
  if(e.key==='Escape'){ vehiclePhotoIndex=null; render(); }
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
    const models=VEHICLE_CATALOG[selectedVehicleCategory]||[];
    if(models.length){ vehiclePhotoIndex=(vehiclePhotoIndex+(e.key==='ArrowLeft'?-1:1)+models.length)%models.length; render(); }
  }
});
document.addEventListener('change', e=>{ const el=e.target.closest('[data-c]'); if(el) run(el, el.dataset.c); });
window.addEventListener('storage', e=>{
  if(e.key!==KEY) return; load();
  if(!/INPUT|SELECT/.test(document.activeElement.tagName)) render();
  else refreshStationMap();
});

/* ============ VIEWS ============ */
const badge = (t,c) => `<span class="tag ${c||''}">${t}</span>`;

function loginView(){
  const isStatic=window.SUPABASE_CONFIG?.mode==='static';
  return `<section class="login-panel">
  <div class="login-brand"><img class="login-brand-logo" src="ohmies-ev-logo.png" alt="The Ohmies EV"></div>
  <span class="eyebrow">HUBBALLI–DHARWAD NETWORK</span>
  <h1>Power your <span>journey.</span></h1>
  <p class="login-description">${isStatic?'Choose a portal to enter the local demo.':'Choose your assigned portal, then sign in securely with Google.'}</p>
  <div class="login-form">
    <label for="loginRole">Select your role</label>
    <select id="loginRole" data-c="selectLoginRole">
      <option value="" ${selectedLoginRole?'':'selected'}>Choose a portal</option>
      ${PORTAL_ROLES.map(role=>`<option value="${role.id}" ${selectedLoginRole===role.id?'selected':''}>${role.title}</option>`).join('')}
    </select>
    <button class="google-signin" data-a="googleLogin" ${selectedLoginRole?'':'disabled'}>${isStatic?'Continue with demo':'<span class="google-mark" aria-hidden="true">G</span>Continue with Google'}</button>
  </div>
  <p class="demo-disclaimer">${isStatic?'<strong>Static mode:</strong> changes are saved in this browser only.':'New accounts start as EV Drivers. Admin access is assigned by the network administrator.'}</p>
  </section>`;
}

function headView(){
  const mine=db.stations.filter(s=>s.city===auth.city);
  const total=mine.reduce((a,s)=>a+stationRev(s.id),0);
  return `<section id="city-overview"><span class="section-eyebrow">NETWORK OVERVIEW</span><h3>City: ${esc(auth.city)} - total revenue ${money(total)}</h3></section>
  <section id="create-station"><h3>Create new station</h3>
  <input id="sName" placeholder="Station name">
  <div class="slot-map-panel">
    <div class="slot-map-heading"><div><span class="section-eyebrow">PINPOINT STATION LOCATION</span><p id="head-station-location-status" aria-live="polite">Click the map to place a pin. Click again to move it.</p></div></div>
    <div id="head-station-map" role="region" aria-label="Map for selecting a new station location"></div>
  </div>
  <button data-a="createStation">Create station</button></section>
  <section id="city-stations"><h3>Stations &amp; Admins</h3>
  ${mine.length?`<div class="table-scroll"><table><tr><th>Station</th><th>Location</th><th>Slots</th><th>Admin</th><th>Revenue</th><th></th></tr>${mine.map(s=>`
  <tr><td>${esc(s.name)}</td><td>${s.lat}, ${s.lng}</td>
  <td>${s.slots.length} ${db.alerts.some(a=>a.stationId===s.id&&!a.resolved)?badge('alert','bad'):''}</td>
  <td><input id="adm_${s.id}" value="${esc(s.admin)}" placeholder="Admin name" size="12"><button data-a="assignAdmin" data-id="${s.id}">Assign</button></td>
  <td>${money(stationRev(s.id))}</td><td><button class="del" data-a="delStation" data-id="${s.id}">Delete</button></td></tr>`).join('')}</table></div>`:'No stations in this city yet.'}</section>`;
}

function adminView(){
  const mine=db.stations.filter(s=>same(s.admin,auth.name));
  const S=mine.find(s=>s.id===auth.stationId)||mine[0];
  if(!S) return '<section id="station-overview">You are no longer assigned to any station.</section>';
  auth.stationId=S.id;
  const q=db.queue.filter(x=>x.stationId===S.id);
  const al=db.alerts.filter(a=>a.stationId===S.id&&!a.resolved);
  const act=db.sessions.filter(s=>s.stationId===S.id&&active(s));
  return `<section id="station-overview"><h3>${esc(S.name)} (${esc(S.city)}) - revenue ${money(stationRev(S.id))}</h3>
  ${mine.length>1?`<select id="stSel" data-c="pickStation">${mine.map(s=>`<option value="${s.id}" ${s.id===S.id?'selected':''}>${esc(s.name)}</option>`).join('')}</select>`:''}
  <div class="location-form">
    <label>Latitude<input id="aLat" value="${S.lat}" inputmode="decimal"></label>
    <label>Longitude<input id="aLng" value="${S.lng}" inputmode="decimal"></label>
    <div class="form-actions"><button class="sec" data-a="geoAdmin">Use my location</button><button data-a="saveLoc">Save location</button></div>
  </div></section>

  <section id="maintenance-alerts"><h3>Maintenance alerts</h3>
  ${al.length?al.map(a=>`<div class="maintenance-entry bad">${esc(a.msg)} <button data-a="resolve" data-id="${a.id}">Mark resolved</button></div>`).join(''):'<span class="muted">No alerts</span>'}</section>

  <section id="vehicle-models"><h3>Vehicle models</h3>
  <div class="section-form model-form">
    <select id="mType" aria-label="Vehicle type"><option>Car</option><option>Scooty</option><option>Bike</option></select>
    <input id="mName" placeholder="Model name"><input id="mKwh" placeholder="Battery capacity (kWh)" inputmode="decimal">
    <button data-a="addModel">Add model</button>
  </div>
  <div class="table-scroll"><table>${S.models.map(m=>`<tr><td>${m.type}</td><td>${esc(m.name)}</td><td>${m.kwh} kWh</td><td><button class="del" data-a="delModel" data-id="${m.id}">Remove</button></td></tr>`).join('')}</table></div></section>

  <section id="charging-slots"><h3>Charging slots</h3>
  <div class="slot-map-panel">
    <div class="slot-map-heading"><div><span class="section-eyebrow">PLACE A CHARGING PORT</span><p id="slot-map-status">Click on the map to set the new slot location. Location is optional.</p></div>
      <button type="button" class="sec" data-a="clearSlotLocation">Clear selection</button>
    </div>
    <div id="admin-slot-map" role="region" aria-label="Map for selecting a charging slot location"></div>
  </div>
  <div class="section-form slot-form">
    <input id="slName" placeholder="Slot / port name"><input id="slKw" placeholder="Power (kW)" inputmode="decimal">
    <button data-a="addSlot">Add charging slot</button>
  </div>
  <div class="table-scroll"><table><thead><tr><th>Slot</th><th>Power</th><th>Status</th><th>Map point</th><th>Actions</th></tr></thead><tbody>${S.slots.map(sl=>`<tr><td>${esc(sl.name)}</td><td>${sl.kw} kW</td>
  <td>${sl.status==='maint'?badge('needs maintenance','bad'):slotBusy(S.id,sl.id)?badge('in use','busy'):badge('free','free')}</td>
  <td>${sl.lat!=null&&sl.lng!=null&&validLL(Number(sl.lat),Number(sl.lng))?badge('mapped','free'):badge('not set')}</td>
  <td>${sl.status==='maint'
     ?`<button class="sec" data-a="health" data-id="${sl.id}" data-m="0">Port OK</button>`
     :`<button class="sec" data-a="health" data-id="${sl.id}" data-m="1">Health check: report issue</button>`}
  <button class="del" data-a="delSlot" data-id="${sl.id}">Remove</button></td></tr>`).join('')}</tbody></table></div></section>

  <section id="charging-costs"><h3>Costs &amp; charging variants</h3>
  <div class="cost-form">
    <label>Base price per kWh<input id="cKwh" value="${S.costPerKwh}" inputmode="decimal"></label>
    <label>Solar discount (${NOON[0]}:00–${NOON[1]}:00)<input id="cNoon" value="${S.noonDiscount}" inputmode="decimal"></label>
    <button data-a="saveCost">Save pricing</button>
  </div>
  <div class="variant-form">
    <input id="vName" placeholder="Variant name (e.g. Fast)"><input id="vPrice" placeholder="Price per kWh" inputmode="decimal">
    <button class="sec" data-a="addVariant">Add variant</button>
  </div>
  <div class="table-scroll"><table>${S.variants.map(v=>`<tr><td>${esc(v.name)}</td><td>${v.price}/kWh</td><td><button class="del" data-a="delVariant" data-id="${v.id}">Remove</button></td></tr>`).join('')}</table></div></section>

  <section id="station-queue"><h3>Queue (first come, first served; manual override)</h3>
  ${q.length?`<div class="table-scroll"><table>${q.map((x,i)=>`<tr><td>${i+1}</td><td>${esc(x.user)}</td><td>${x.type} - ${esc(x.model)}</td>
  <td><button class="sec" data-a="qMove" data-id="${x.id}" data-d="-1">Up</button><button class="sec" data-a="qMove" data-id="${x.id}" data-d="1">Down</button>
  <button class="del" data-a="qDel" data-id="${x.id}">Remove</button></td></tr>`).join('')}</table></div>`:'<span class="muted">Queue is empty</span>'}</section>

  <section id="active-sessions"><h3>Active sessions</h3>
  ${act.length?act.map(s=>`<div class="session-entry"><span class="status-dot"></span><span>${esc(s.user)} <small>@ ${esc(S.slots.find(x=>x.id===s.slotId)?.name)}</small></span><strong>${s.status==='charging'?`${progress(s).pct.toFixed(0)}% charging`:'Assigned'}</strong></div>`).join(''):'<span class="muted">No active charging sessions</span>'}</section>`;
}

function stepper(n){
  const L=['Vehicle','Station','Queue','Assigned','Battery','Charging','Done'];
  return `<div class="steps">${L.map((x,i)=>`<span class="${i<n?'done':i===n?'on':''}">${i+1}. ${x}</span>`).join('')}</div>`;
}

function vehicleSetupView(profile,mandatory=false){
  const models=VEHICLE_CATALOG[selectedVehicleCategory]||[];
  const photoModel=models[vehiclePhotoIndex];
  const photoIndex=vehiclePhotoIndex;
  const setup=`<section id="driver-vehicle-setup" class="vehicle-onboarding">
    ${stepper(profile?1:0)}
    <span class="eyebrow">YOUR GARAGE</span>
    <h1 id="vehicle-setup-title">${profile?'Your vehicle':'Choose your vehicle'}</h1>
    <p class="muted">${profile?'Your selection is saved to this demo account. Choose another model any time.':'Pick a vehicle category, then swipe through the models and save one to your account.'}</p>
    <div class="vehicle-category-picker" role="group" aria-label="Vehicle category">
      ${VEHICLE_CATEGORIES.map(item=>`<button type="button" class="vehicle-category-choice ${selectedVehicleCategory===item.type?'active':''}" data-a="selectVehicleCategory" data-type="${item.type}" aria-pressed="${selectedVehicleCategory===item.type}">
        <i data-lucide="${item.icon}" aria-hidden="true"></i><span>${item.label}</span>
      </button>`).join('')}
    </div>
    <div class="vehicle-carousel-heading">
      <div><span class="section-eyebrow">${selectedVehicleCategory.toUpperCase()} MODELS</span><h2>Find your ride</h2></div>
      <div class="vehicle-carousel-controls">
        <button type="button" class="vehicle-scroll-button" data-a="scrollVehicleModels" data-direction="-1" aria-label="Scroll to previous models"><i data-lucide="arrow-left" aria-hidden="true"></i></button>
        <button type="button" class="vehicle-scroll-button" data-a="scrollVehicleModels" data-direction="1" aria-label="Scroll to more models"><i data-lucide="arrow-right" aria-hidden="true"></i></button>
      </div>
    </div>
    <div id="vehicle-model-track" class="vehicle-model-track" tabindex="0" aria-label="Vehicle models. Scroll horizontally">
      ${models.map((model,index)=>`<article class="vehicle-model-card ${selectedVehicleCategory==='Scooty'?'vehicle-scooty-card':''} ${profile?.name===model.name&&profile?.type===selectedVehicleCategory?'is-current':''}">
        <button type="button" class="vehicle-model-photo" data-a="openVehiclePhoto" data-type="${selectedVehicleCategory}" data-index="${index}" aria-label="View ${esc(model.name)} image">
          ${model.image?`<img src="${model.image}" alt="${esc(model.name)}" loading="lazy" decoding="async">`:`<span class="vehicle-model-icon"><i data-lucide="bike" aria-hidden="true"></i></span>`}
          <span class="vehicle-photo-hint"><i data-lucide="expand" aria-hidden="true"></i> View image</span>
        </button>
        <div class="vehicle-model-info">
          <span class="vehicle-model-kicker">${selectedVehicleCategory} · DEMO MODEL</span>
          <h3>${esc(model.name)}</h3>
          <p>${esc(model.note)}</p>
          <div class="vehicle-model-specs"><span><strong>${esc(model.battery)}</strong><small>Battery</small></span><span><strong>${esc(model.range)}</strong><small>Est. range</small></span></div>
          <button type="button" class="vehicle-model-select" data-a="saveVehicle" data-type="${selectedVehicleCategory}" data-index="${index}">${profile?.name===model.name&&profile?.type===selectedVehicleCategory?'Keep this vehicle':'Choose this model'}</button>
        </div>
      </article>`).join('')}
    </div>
    <p class="vehicle-demo-note"><i data-lucide="info" aria-hidden="true"></i> Model names and specifications are demo content.</p>
    ${profile?'<button type="button" class="sec vehicle-back-button" data-section="driver-booking">Back to booking</button>':''}
  </section>`;
  let content=setup;
  if(photoIndex!==null&&photoModel){
    const photoMarkup=photoModel.image
      ?`<img class="vehicle-lightbox-image" src="${photoModel.image}" alt="${esc(photoModel.name)}" decoding="async">`
      :'<span class="vehicle-lightbox-icon"><i data-lucide="bike" aria-hidden="true"></i></span>';
    content+=`<div class="vehicle-lightbox-backdrop">
      <section class="vehicle-lightbox" role="dialog" aria-modal="true" aria-label="${esc(photoModel.name)} image viewer">
        <div class="vehicle-lightbox-top"><span class="section-eyebrow">MODEL PREVIEW</span><button type="button" class="vehicle-lightbox-close" data-a="closeVehiclePhoto" aria-label="Close image viewer"><i data-lucide="x" aria-hidden="true"></i></button></div>
        <div class="vehicle-lightbox-stage">
          <button type="button" class="vehicle-lightbox-arrow" data-a="moveVehiclePhoto" data-direction="-1" aria-label="Previous vehicle"><i data-lucide="chevron-left" aria-hidden="true"></i></button>
          ${photoMarkup}
          <button type="button" class="vehicle-lightbox-arrow" data-a="moveVehiclePhoto" data-direction="1" aria-label="Next vehicle"><i data-lucide="chevron-right" aria-hidden="true"></i></button>
        </div>
        <div class="vehicle-lightbox-caption"><h2>${esc(photoModel.name)}</h2><p>${esc(photoModel.note)} · ${esc(photoModel.battery)} · ${esc(photoModel.range)} est.</p></div>
        <div class="vehicle-photo-strip" aria-label="Scroll through vehicle images">
          ${models.map((model,index)=>`<button type="button" class="vehicle-photo-thumb ${photoIndex===index?'active':''}" data-a="selectVehiclePhoto" data-index="${index}" aria-label="Show ${esc(model.name)}">
            ${model.image?`<img src="${model.image}" alt="" loading="lazy" decoding="async">`:`<i data-lucide="bike" aria-hidden="true"></i>`}
          </button>`).join('')}
        </div>
      </section>
    </div>`;
  }
  if(!mandatory) return content;
  return `<div class="vehicle-onboarding-overlay" role="dialog" aria-modal="true" aria-labelledby="vehicle-setup-title">
    <header class="vehicle-onboarding-top">
      <div class="vehicle-onboarding-brand"><img src="ohmies-ev-logo.png" alt=""><span><strong>THE OHMIES EV</strong><small>DRIVER SETUP</small></span></div>
      <button type="button" class="vehicle-onboarding-logout" data-a="logout"><i data-lucide="log-out" aria-hidden="true"></i>Log out</button>
    </header>
    ${content}
  </div>`;
}

function userView(){
  const notes=db.notices.filter(n=>n.user===auth.name);
  let h = notes.length?`<section id="driver-notifications"><h3>Notifications</h3>${notes.map(n=>`<div class="notice-entry">${esc(n.msg)}</div>`).join('')}
    <button class="sec" data-a="clearNotes">Clear</button></section>`:'';
  const booking=upcomingBooking(auth.name);
  const s=db.sessions.find(x=>x.user===auth.name&&(active(x)||x.status==='done'||x.status==='cancelled'));
  const q=db.queue.find(x=>x.user===auth.name);
  const profile=driverProfile();

  if(!profile||activeSection==='driver-vehicle-setup') return vehicleSetupView(profile);
  if(booking){
    const S=st(booking.stationId), slot=S&&S.slots.find(sl=>sl.id===booking.slotId);
    return h+`<section id="driver-booking-confirmation">${stepper(2)}<span class="section-eyebrow">ADVANCE BOOKING CONFIRMED</span><h3>${esc(S?.name||'Charging station')}</h3>
    <div class="station-summary">
      <div><span>Charging port</span><strong>${esc(slot?.name||'Unavailable')}</strong></div>
      <div><span>Scheduled for</span><strong>${esc(new Date(booking.startAt).toLocaleString())}</strong></div>
      <div><span>Vehicle</span><strong>${esc(booking.model)}</strong></div>
      <div><span>Charge target</span><strong>${booking.currentPct}% → ${booking.targetPct}%</strong></div>
      <div><span>Estimated time</span><strong>${fmtTime(booking.durationMs)}</strong></div>
      <div><span>Advance payment</span><strong>${money(booking.cost)} · demo</strong></div>
    </div>
    <p class="availability-note">Your time is reserved. Payment is simulated only; no real charge was made.</p>
    <button class="sec" data-a="cancelBooking">Cancel booking</button></section>`;
  }
  if(s&&s.status==='done')
    return h+`<section id="driver-receipt">${stepper(7)}<h3>Charging complete</h3>
    <div class="receipt-summary"><div><span>Energy delivered</span><strong>${money(s.energy)} kWh</strong></div><div><span>Amount paid</span><strong>${money(s.cost)}</strong></div></div>
    <button data-a="closeDone">Finish</button></section>`;
  if(s&&s.status==='charging'){
    const p=progress(s), S=st(s.stationId);
    return h+`<section id="driver-live-session">${stepper(5)}<h3>Charging in progress</h3>
    <div class="session-facts"><div><span>Charging station</span><strong>${esc(S.name)}</strong></div><div><span>Battery health</span><strong>${s.health}%</strong></div><div><span>Target charge</span><strong>${s.targetPct}%</strong></div><div><span>Estimated amount</span><strong>${money(s.cost)}</strong></div></div>
    <div class="prog"><i id="fill" style="width:${p.pct}%"></i></div>
    <b id="live">${p.pct.toFixed(1)}% - time remaining ${fmtTime(p.left)}</b><br>
    <button class="del" data-a="stopEarly">Stop charging</button></section>`;
  }
  if(s&&s.status==='assigned'){
    const S=st(s.stationId), sl=S.slots.find(x=>x.id===s.slotId);
    return h+`<section id="driver-assigned-port">${stepper(4)}<h3>Vehicle assigned: ${esc(S.name)}, port ${esc(sl.name)} (${sl.kw} kW)</h3>
    <div class="battery-form">
      <label>Battery level (%)<input id="bLevel" inputmode="decimal" oninput="est()"></label>
      <label>Battery health (%)<input id="bHealth" inputmode="decimal"></label>
      ${S.variants.length?`<label>Charging variant<select id="bVar" onchange="est()"><option value="">Standard</option>${S.variants.map(v=>`<option value="${v.id}">${esc(v.name)} (${v.price}/kWh)</option>`).join('')}</select></label>`:'<input id="bVar" type="hidden">'}
    </div>
    <p id="est" class="muted">Recommended charge level: ${REC}%</p>
    <div class="form-actions"><button data-a="startCharge">Start charging to ${REC}%</button>
    <button class="sec" data-a="cancelAssigned">Cancel</button></div></section>`;
  }
  if(q){
    const pos=db.queue.filter(x=>x.stationId===q.stationId).findIndex(x=>x.id===q.id)+1;
    return h+`<section id="driver-queue">${stepper(2)}<h3>Waiting in queue</h3>
    <div class="queue-summary"><div><span>Station</span><strong>${esc(st(q.stationId)?.name)}</strong></div><div><span>Your position</span><strong>${pos}</strong></div></div>
    <p class="availability-note">No free slot right now. You will be notified when a port is assigned.</p>
    <button class="sec" data-a="leaveQueue">Leave queue</button></section>`;
  }
  if(pv){
    const S=st(pv.stationId);
    const model=S.models.find(m=>m.type===pv.type&&m.name===pv.model);
    const drive=basicDriveEstimate(pv.km);
    const slotOptions=S.slots.map(sl=>{
      const state=sl.status!=='ok'?' · Maintenance':slotBusy(S.id,sl.id)?' · In use':'';
      return `<option value="${esc(sl.id)}">${esc(sl.name)} · ${sl.kw} kW${state}</option>`;
    }).join('');
    return h+`<section id="driver-station-preview">${stepper(1)}<h3>Nearest station: ${esc(S.name)}</h3>
    <div class="station-summary"><div><span>Distance</span><strong>${pv.km.toFixed(1)} km</strong></div><div><span>Approx. route distance</span><strong>${drive.distanceKm.toFixed(1)} km</strong></div><div><span>Estimated travel time</span><strong>${fmtTime(drive.minutes*60000)}</strong></div><div><span>Available ports now</span><strong>${freeCount(S)} / ${S.slots.length}</strong></div><div><span>People in queue</span><strong>${db.queue.filter(x=>x.stationId===S.id).length}</strong></div></div>
    <div class="map-heading"><div><span class="section-eyebrow">ROUTE PREVIEW</span><p id="station-map-status">Approximate route to the selected charging station.</p></div><strong id="station-map-count"></strong></div>
    <div id="station-map" role="region" aria-label="Map route from your location to the selected charging station"></div>
    <div class="charge-booking-panel">
      <span class="section-eyebrow">SCHEDULE A CHARGE</span>
      <div class="booking-form-grid">
        <label>Charging port<select id="booking-slot" onchange="updateBookingEstimate()">${slotOptions}</select></label>
        <label>Time slot<select id="booking-time" onchange="updateBookingEstimate()">${bookingTimeOptions().join('')}</select></label>
        <label>Current charge (%)<input id="charge-current" type="number" min="0" max="99" value="20" inputmode="numeric" oninput="updateBookingEstimate()"></label>
        <label>Target charge (%)<input id="charge-target" type="number" min="1" max="100" value="80" inputmode="numeric" oninput="updateBookingEstimate()"></label>
        <label>Charging plan<select id="booking-variant" onchange="updateBookingEstimate()"><option value="">Standard</option>${S.variants.map(v=>`<option value="${esc(v.id)}">${esc(v.name)} (${money(v.price)}/kWh)</option>`).join('')}</select></label>
      </div>
      <p id="booking-estimate" class="booking-estimate" aria-live="polite"></p>
      <p id="booking-availability-status" class="booking-availability-status" role="status">Check availability to reserve this port and time.</p>
      <div id="booking-payment" class="advance-payment" hidden>
        <p id="booking-payment-summary"></p>
        <span>Advance payment is simulated; no real payment will be taken.</span>
        <button data-a="payAdvance">Pay advance (demo)</button>
      </div>
      <button data-a="checkBookingAvailability">Check availability</button>
    </div>
    <p class="availability-note">${freeCount(S)?'A port may be assigned immediately for a live queue request.':'All ports are currently busy; you can still check a future time slot.'}</p>
    <button class="sec" data-a="joinStation">Join live queue instead</button><button class="sec" data-a="cancelPreview">Back</button></section>`;
  }
  const type=profile.type, models=[profile.name];
  db.stations.forEach(S=>S.models.filter(m=>m.type===type).forEach(m=>{ if(!models.includes(m.name)) models.push(m.name); }));
  const profileModelIndex=(VEHICLE_CATALOG[type]||[]).findIndex(model=>model.name===profile.name);
  const vehiclePicture=profile.image
    ?`<img src="${profile.image}" alt="${esc(profile.name)}" loading="lazy" decoding="async">`
    :'<i data-lucide="bike" aria-hidden="true"></i>';
  return h+`<section id="driver-booking" class="driver-intro">${stepper(1)}<span class="eyebrow">EV DRIVER PORTAL</span><h1>Power your journey in seconds.</h1>
  <p class="muted">Your vehicle is saved. Find a compatible charger and get back on the road.</p>
  <div class="driver-saved-vehicle">
    <button type="button" class="driver-saved-vehicle-photo" data-a="openVehiclePhoto" data-type="${type}" data-index="${profileModelIndex}" aria-label="View ${esc(profile.name)} image">${vehiclePicture}</button>
    <div><span class="vehicle-model-kicker">YOUR SAVED VEHICLE</span><strong>${esc(profile.name)}</strong><small>${esc(profile.battery)} battery · ${esc(profile.range)} estimated range</small></div>
    <button type="button" class="sec" data-section="driver-vehicle-setup">Change vehicle</button>
  </div></section>
  <section id="driver-station-search" class="search-panel"><h2>Find your charging station</h2>
  <div class="map-heading"><div><span class="section-eyebrow">CHARGING NETWORK MAP</span><p id="station-map-status">Stations added by admins appear here. Select a marker for details.</p></div><strong id="station-map-count"></strong></div>
  <div id="station-map" role="region" aria-label="Map of EV charging stations"></div>
  <div class="search-fields">
    <label for="uModel">Vehicle model / charging compatibility</label><select id="uModel">${models.map(m=>`<option value="${esc(m)}" ${m===profile.name?'selected':''}>${esc(m)}${m===profile.name?' (your vehicle)':''}</option>`).join('')}</select>
    <p class="vehicle-compatibility-note">A station must list this model under its supported vehicles to match your search.</p>
    <div class="location-access">
      <button class="sec" type="button" data-a="geoUser"><i data-lucide="map-pin" aria-hidden="true"></i><span>Your location</span></button>
      <span id="user-location-status" aria-live="polite">Allow access to use your current location.</span>
    </div>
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

function roleSectionItems(){
  if(!auth) return [];
  if(auth.role==='head') return [
    {id:'city-overview',icon:'landmark',title:'City overview'},
    {id:'create-station',icon:'plus',title:'Create station'},
    {id:'city-stations',icon:'map-pinned',title:'Stations & admins'}
  ];
  if(auth.role==='admin') return [
    {id:'station-overview',icon:'plug-zap',title:'Station overview'},
    {id:'maintenance-alerts',icon:'circle-alert',title:'Maintenance alerts'},
    {id:'vehicle-models',icon:'car-front',title:'Vehicle models'},
    {id:'charging-slots',icon:'plug',title:'Charging slots'},
    {id:'charging-costs',icon:'credit-card',title:'Costs & variants'},
    {id:'station-queue',icon:'list-ordered',title:'Queue'},
    {id:'active-sessions',icon:'battery-charging',title:'Active sessions'}
  ];

  if(!driverProfile()) return [{id:'driver-vehicle-setup',icon:'car-front',title:'Choose your vehicle'}];
  const items=[];
  if(db.notices.some(n=>n.user===auth.name)) items.push({id:'driver-notifications',icon:'bell',title:'Notifications'});
  if(upcomingBooking(auth.name)){
    items.push({id:'driver-booking-confirmation',icon:'calendar-check',title:'My booking'});
    return items;
  }
  const s=db.sessions.find(x=>x.user===auth.name&&(active(x)||x.status==='done'||x.status==='cancelled'));
  const q=db.queue.find(x=>x.user===auth.name);
  if(s&&s.status==='done') items.push({id:'driver-receipt',icon:'receipt',title:'Session receipt'});
  else if(s&&s.status==='charging') items.push({id:'driver-live-session',icon:'zap',title:'Live session'});
  else if(s&&s.status==='assigned') items.push({id:'driver-assigned-port',icon:'battery-charging',title:'Assigned port'});
  else if(q) items.push({id:'driver-queue',icon:'list-ordered',title:'Queue status'});
  else if(pv) items.push({id:'driver-station-preview',icon:'map-pin',title:'Review station'});
  else items.push(
    {id:'driver-booking',icon:'calendar-plus',title:'Book a slot'},
    {id:'driver-station-search',icon:'map-pin',title:'Find a station'},
    {id:'driver-vehicle-setup',icon:'car-front',title:'My vehicle'}
  );
  return items;
}

function destroyStationMap(){
  if(stationMap){
    stationMap.stop();
    stationMap.remove();
  }
  stationMap=null;
  stationMarkers=null;
  slotMapPendingMarker=null;
  headStationPendingMarker=null;
}

function createStationMap(mapNode){
  stationMap=window.L.map(mapNode,{scrollWheelZoom:false});
  window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{
    maxZoom:19,
    attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>'
  }).addTo(stationMap);
  stationMarkers=window.L.layerGroup().addTo(stationMap);
}

function refreshStationMap(){
  const mapNode=$('station-map');
  if(!mapNode) return;
  const stations=db.stations.filter(s=>validLL(Number(s.lat),Number(s.lng)));
  const routeStation=pv&&stations.find(s=>s.id===pv.stationId);
  const hasRoute=!!(userLocation&&routeStation);
  const count=$('station-map-count'), status=$('station-map-status');
  if(count) count.textContent=`${stations.length} mapped station${stations.length===1?'':'s'}`;
  if(status) status.textContent=hasRoute
    ?'Basic route preview to the selected station. The line is direct; travel time assumes 30 km/h and does not include traffic.'
    :userLocation
    ?'Centered on your location. Select a nearby marker or zoom out to see more stations.'
    :stations.length?'Select a marker to see station details.':'No stations with valid coordinates yet. Ask an admin to add locations.';
  if(!window.L){
    mapNode.innerHTML='<div class="map-load-error">The map could not load. Check your internet connection and reload.</div>';
    return;
  }
  if(!stationMap){
    createStationMap(mapNode);
  } else {
    stationMarkers.clearLayers();
  }
  const markerIcon=window.L.divIcon({
    className:'station-map-marker',
    html:'<span></span>',
    iconSize:[22,22],
    iconAnchor:[11,11]
  });
  const points=[];
  stations.forEach(s=>{
    const point=[Number(s.lat),Number(s.lng)];
    points.push(point);
    window.L.marker(point,{icon:markerIcon}).bindPopup(
      `<strong>${esc(s.name)}</strong><br>${esc(s.city)}<br>${(s.slots||[]).length} charging port${(s.slots||[]).length===1?'':'s'}`
    ).addTo(stationMarkers);
  });
  if(userLocation){
    const userPoint=[userLocation.lat,userLocation.lng];
    points.push(userPoint);
    window.L.circleMarker(userPoint,{
      radius:7,
      color:'#ffffff',
      weight:2,
      fillColor:'#63a9ff',
      fillOpacity:1
    }).bindPopup('<strong>Your location</strong>').addTo(stationMarkers);
  }
  if(hasRoute){
    const destination=[Number(routeStation.lat),Number(routeStation.lng)];
    window.L.polyline([[userLocation.lat,userLocation.lng],destination],{
      color:'#63df35',weight:5,opacity:.9,dashArray:'10 8'
    }).addTo(stationMarkers);
    stationMap.fitBounds([[userLocation.lat,userLocation.lng],destination],{padding:[36,36],maxZoom:15});
  }
  else if(userLocation) stationMap.setView([userLocation.lat,userLocation.lng],16,{animate:false});
  else if(points.length===1) stationMap.setView(points[0],14);
  else if(points.length>1) stationMap.fitBounds(points,{padding:[24,24],maxZoom:13});
  else stationMap.setView([15.3647,75.124],12);
  requestAnimationFrame(()=>stationMap&&stationMap.invalidateSize());
}

function refreshAdminSlotMap(){
  const mapNode=$('admin-slot-map'), S=st(auth.stationId);
  if(!mapNode||!S) return;
  const status=$('slot-map-status');
  if(status) status.textContent=pendingSlotLocation
    ?'Location selected. Enter the slot name and power, then add the charging slot.'
    :'Click the map to set the new slot location. Location is optional.';
  if(!window.L){
    mapNode.innerHTML='<div class="map-load-error">The map could not load. Check your internet connection and reload.</div>';
    return;
  }
  if(!stationMap) createStationMap(mapNode);
  else stationMarkers.clearLayers();

  const icon=window.L.divIcon({
    className:'station-map-marker',
    html:'<span></span>',
    iconSize:[22,22],
    iconAnchor:[11,11]
  });
  if(validLL(Number(S.lat),Number(S.lng))){
    window.L.marker([Number(S.lat),Number(S.lng)],{icon})
      .bindPopup(`<strong>${esc(S.name)}</strong><br>Station location`).addTo(stationMarkers);
  }
  (S.slots||[]).filter(sl=>sl.lat!=null&&sl.lng!=null&&validLL(Number(sl.lat),Number(sl.lng))).forEach(sl=>{
    window.L.circleMarker([Number(sl.lat),Number(sl.lng)],{
      radius:7,color:'#efffe9',weight:2,fillColor:'#61df35',fillOpacity:1
    }).bindPopup(`<strong>${esc(sl.name)}</strong><br>${sl.kw} kW charging port`).addTo(stationMarkers);
  });
  if(pendingSlotLocation){
    slotMapPendingMarker=window.L.circleMarker([pendingSlotLocation.lat,pendingSlotLocation.lng],{
      radius:8,color:'#ffffff',weight:2,fillColor:'#63a9ff',fillOpacity:1
    }).bindPopup('<strong>New slot location</strong>').addTo(stationMarkers);
  }
  const center=validLL(Number(S.lat),Number(S.lng))?[Number(S.lat),Number(S.lng)]:[15.3647,75.124];
  stationMap.setView(center,validLL(Number(S.lat),Number(S.lng))?17:12);
  stationMap.on('click',event=>{
    pendingSlotLocation={lat:Number(event.latlng.lat.toFixed(6)),lng:Number(event.latlng.lng.toFixed(6))};
    if(slotMapPendingMarker) stationMap.removeLayer(slotMapPendingMarker);
    slotMapPendingMarker=window.L.circleMarker([pendingSlotLocation.lat,pendingSlotLocation.lng],{
      radius:8,color:'#ffffff',weight:2,fillColor:'#63a9ff',fillOpacity:1
    }).bindPopup('<strong>New slot location</strong>').addTo(stationMarkers);
    const message=$('slot-map-status');
    if(message) message.textContent='Location selected. Enter the slot name and power, then add the charging slot.';
  });
  requestAnimationFrame(()=>stationMap&&stationMap.invalidateSize());
}

function refreshHeadStationMap(){
  const mapNode=$('head-station-map');
  if(!mapNode) return;
  const stations=db.stations.filter(s=>s.city===auth.city&&validLL(Number(s.lat),Number(s.lng)));
  if(!window.L){
    mapNode.innerHTML='<div class="map-load-error">The map could not load. Check your internet connection and reload.</div>';
    return;
  }
  if(!stationMap) createStationMap(mapNode);
  else stationMarkers.clearLayers();

  const icon=window.L.divIcon({
    className:'station-map-marker',
    html:'<span></span>',
    iconSize:[22,22],
    iconAnchor:[11,11]
  });
  const points=[];
  stations.forEach(s=>{
    const point=[Number(s.lat),Number(s.lng)];
    points.push(point);
    window.L.marker(point,{icon}).bindPopup(`<strong>${esc(s.name)}</strong><br>${esc(s.city)}`).addTo(stationMarkers);
  });
  if(pendingStationLocation){
    headStationPendingMarker=window.L.circleMarker([pendingStationLocation.lat,pendingStationLocation.lng],{
      radius:8,color:'#ffffff',weight:2,fillColor:'#63a9ff',fillOpacity:1
    }).bindPopup('<strong>New station location</strong>').addTo(stationMarkers);
    points.push([pendingStationLocation.lat,pendingStationLocation.lng]);
  }
  const cityCenter=[15.3647,75.124];
  if(pendingStationLocation) stationMap.setView([pendingStationLocation.lat,pendingStationLocation.lng],15);
  else if(points.length===1) stationMap.setView(points[0],14);
  else if(points.length>1) stationMap.fitBounds(points,{padding:[24,24],maxZoom:13});
  else stationMap.setView(cityCenter,12);
  stationMap.on('click',event=>{
    pendingStationLocation={lat:Number(event.latlng.lat.toFixed(6)),lng:Number(event.latlng.lng.toFixed(6))};
    if(headStationPendingMarker) stationMap.removeLayer(headStationPendingMarker);
    headStationPendingMarker=window.L.circleMarker([pendingStationLocation.lat,pendingStationLocation.lng],{
      radius:8,color:'#ffffff',weight:2,fillColor:'#63a9ff',fillOpacity:1
    }).bindPopup('<strong>New station location</strong>').addTo(stationMarkers);
    const status=$('head-station-location-status');
    if(status) status.textContent=`Selected ${pendingStationLocation.lat}, ${pendingStationLocation.lng}. Click elsewhere to move the pin.`;
  });
  requestAnimationFrame(()=>stationMap&&stationMap.invalidateSize());
}

function render(){
  destroyStationMap();
  if(auth?.role==='user'&&!driverProfile()){
    $('app').innerHTML=vehicleSetupView(null,true);
    if(window.lucide&&typeof window.lucide.createIcons==='function') window.lucide.createIcons();
    return;
  }
  const currentRole=auth?auth.role:'user';
  const currentPortal=PORTAL_ROLES.find(role=>role.id===currentRole)||PORTAL_ROLES[0];
  const roleTitle=currentPortal.title;
  const sections=roleSectionItems();
  if(!sections.some(item=>item.id===activeSection)) activeSection=sections[0]?.id||null;
  const activeItem=sections.find(item=>item.id===activeSection);
  const pageTitle=auth?(activeItem?.title||roleTitle):'Smart EV Network';
  const page=!auth?loginView():auth.role==='head'?headView():auth.role==='admin'?adminView():userView();
  $('app').innerHTML=`<div class="app-shell ${!auth?'auth-shell':''}">
    <aside class="sidebar">
      <a class="brand" href="#" aria-label="The Ohmies EV home"><img class="brand-logo" src="ohmies-ev-logo.png" alt=""><span><strong>THE OHMIES EV</strong><small>EV CHARGING NETWORK</small></span></a>
      <div class="network-status"><span class="status-dot"></span><span>${auth?'Demo account ready':'Choose a portal'}</span></div>
      ${auth?`<div class="active-portal"><span class="role-icon"><i data-lucide="${currentPortal.icon}" aria-hidden="true"></i></span><span><small>ACTIVE PORTAL</small><strong>${roleTitle}</strong></span></div>
      <p class="sidebar-label">YOUR SECTIONS</p>
      <nav class="section-nav" aria-label="${roleTitle} sections">${sections.map(item=>`
        <button type="button" class="section-link ${activeSection===item.id?'active':''}" data-section="${item.id}" aria-current="${activeSection===item.id?'page':'false'}"><i data-lucide="${item.icon}" aria-hidden="true"></i><span>${item.title}</span></button>`).join('')}</nav>`:''}
      <div class="sidebar-bottom">
        <div class="sidebar-user"><span class="user-avatar"><i data-lucide="user-round" aria-hidden="true"></i></span><span><strong>${auth?esc(auth.name):'The Ohmies EV Portal'}</strong><small>${auth?roleTitle:'Hubballi–Dharwad Network'}</small></span></div>
        ${auth?'<button class="logout-button" data-a="logout"><i data-lucide="log-out" aria-hidden="true"></i>Log out</button>':'<p class="sidebar-note">Clean energy. Smarter journeys.</p>'}
      </div>
    </aside>
    <div class="workspace">
      <header class="topbar"><div><span class="topbar-kicker">HUBBALLI–DHARWAD</span><strong>${pageTitle}</strong></div>
        <span class="topbar-status"><span class="status-dot"></span>${auth?'Signed in':'Demo mode'}</span>
      </header>
      <div class="page-content page-${currentRole}">${page}</div>
      <footer class="page-footer"><span>THE OHMIES EV <i></i> SMART CHARGING NETWORK</span><span>Powering cleaner journeys</span></footer>
    </div>
  </div>`;
  if(auth){
    const content=$('app').querySelector('.page-content');
    Array.from(content.children).forEach(view=>{ if(view.tagName==='SECTION') view.hidden=view.id!==activeSection; });
  }
  if(auth&&auth.role==='user'&&activeSection==='driver-station-search') refreshStationMap();
  if(auth&&auth.role==='user'&&activeSection==='driver-station-preview') refreshStationMap();
  if(auth&&auth.role==='admin'&&activeSection==='charging-slots') refreshAdminSlotMap();
  if(auth&&auth.role==='head'&&activeSection==='create-station') refreshHeadStationMap();
  if(auth&&auth.role==='user'&&activeSection==='driver-station-preview') updateBookingEstimate();
  if(window.lucide&&typeof window.lucide.createIcons==='function') window.lucide.createIcons();
}
render();
initializeAuth().then(render).catch(error=>say(error.message||'Supabase could not be initialized.',1));
setInterval(tick,1000);