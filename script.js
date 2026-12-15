const SUPABASE_URL="https://hdecwcuzqlhdrkevwfia.supabase.co";
const SUPABASE_PUBLISHABLE_KEY="sb_publishable_EUgV9O6gu1zZg2bh6fgVnw_jfzhS-PW";
const db=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
const $=id=>document.getElementById(id);
const state={user:null,profile:null,employees:[],templates:[],punches:[],channel:null,stream:null,scanTimer:null,scanning:false,models:null,cooldownUntil:0,pendingMatch:null,pendingCount:0,awaitingFaceClear:false,faceClearFrames:0,offlineStart:false,location:null,locationReady:false};
const FACE_MODEL_URL="https://cdn.jsdelivr.net/gh/cgarciagl/face-api.js@0.22.2/weights";
const today=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day}`};
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

const LOCAL_DB_NAME="sistema-ponto-portaria";
function openLocalDb(){return new Promise((resolve,reject)=>{const req=indexedDB.open(LOCAL_DB_NAME,2);req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains("snapshots"))d.createObjectStore("snapshots",{keyPath:"userId"});if(!d.objectStoreNames.contains("queue"))d.createObjectStore("queue",{keyPath:"id"});if(!d.objectStoreNames.contains("keys"))d.createObjectStore("keys",{keyPath:"id"});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
async function localRequest(store,mode,action,value){const d=await openLocalDb();return new Promise((resolve,reject)=>{const tx=d.transaction(store,mode),s=tx.objectStore(store),req=action==="get"?s.get(value):action==="getAll"?s.getAll():action==="put"?s.put(value):s.delete(value);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);tx.oncomplete=()=>d.close();tx.onerror=()=>reject(tx.error);});}
async function getLocalEncryptionKey(){let row=await localRequest("keys","readonly","get","device");if(row?.key)return row.key;const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);await localRequest("keys","readwrite","put",{id:"device",key});return key;}
async function readSnapshot(userId){const row=await localRequest("snapshots","readonly","get",userId);if(!row)return null;const key=await getLocalEncryptionKey();const clear=await crypto.subtle.decrypt({name:"AES-GCM",iv:new Uint8Array(row.iv)},key,row.ciphertext);return JSON.parse(new TextDecoder().decode(clear));}
async function saveSnapshot(value){const key=await getLocalEncryptionKey();const iv=crypto.getRandomValues(new Uint8Array(12));const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(JSON.stringify(value)));return localRequest("snapshots","readwrite","put",{userId:value.userId,iv:iv.buffer,ciphertext,savedAt:value.savedAt});}
const getQueued=async()=>{
 const rows=await localRequest("queue","readonly","getAll");
 const key=await getLocalEncryptionKey();
 const result=[];
 for(const row of rows){
  if(row?.ciphertext&&row?.iv){
   try{
    const clear=await crypto.subtle.decrypt({name:"AES-GCM",iv:new Uint8Array(row.iv)},key,row.ciphertext);
    result.push(JSON.parse(new TextDecoder().decode(clear)));
   }catch(error){console.error("Não foi possível descriptografar uma marcação offline:",error);throw new Error("Uma marcação offline não pôde ser descriptografada. Não limpe os dados deste navegador; solicite conferência técnica.");}
  }else if(row?.id&&row?.employee_id){
   result.push(row);
   await putQueued(row);
  }
 }
 return result;
};
const putQueued=async value=>{
 const key=await getLocalEncryptionKey();
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(JSON.stringify(value)));
 return localRequest("queue","readwrite","put",{id:value.id,iv:Array.from(iv),ciphertext});
};
const removeQueued=id=>localRequest("queue","readwrite","delete",id);
function deviceId(){let id=localStorage.getItem("ponto-portaria-device-id");if(!id){id=crypto.randomUUID();localStorage.setItem("ponto-portaria-device-id",id);}return id;}
function updateNetworkStatus(){const online=navigator.onLine;$("networkStatus").textContent=online?"Conectado":"Sem internet · modo offline";$("networkStatus").classList.toggle("offline",!online);}
async function updatePendingCount(){const q=await getQueued().catch(()=>[]);$("pendingCount").textContent=q.length+" "+(q.length===1?"pendente":"pendentes");$("pendingCount").classList.toggle("has-pending",q.length>0);}
function mergeQueueIntoPunches(queue){const byId=new Map(state.punches.map(p=>[p.id,p]));for(const q of queue){const existing=byId.get(q.id)||{};byId.set(q.id,{...existing,...q,local_pending:true});}state.punches=[...byId.values()].sort((a,b)=>new Date(a.punched_at)-new Date(b.punched_at));}
async function saveCurrentSnapshot(){if(!state.user)return;await saveSnapshot({userId:state.user.id,profile:state.profile,employees:state.employees,templates:state.templates,punches:state.punches.filter(p=>!p.local_pending),savedAt:new Date().toISOString()});}
async function queueOfflinePunch(record){await putQueued({...record,offline_device_id:deviceId(),queued_at:new Date().toISOString(),blocked:false});mergeQueueIntoPunches([record]);await saveCurrentSnapshot();renderRecent();await updatePendingCount();}
async function syncOfflineQueue(){
 if(!navigator.onLine||!state.user)return;
 const storedQueue=await getQueued();for(const item of storedQueue){if(item.created_by&&item.created_by!==state.user.id&&!item.blocked)await putQueued({...item,blocked:true,sync_error:"A marcação pertence a outra sessão da Portaria."});}const queue=storedQueue.filter(q=>!q.blocked&&(!q.created_by||q.created_by===state.user.id));
 if(!queue.length){await updatePendingCount();return;}
 let syncedAny=false,hasConflicts=false;
 for(let offset=0;offset<queue.length;offset+=100){
  const batch=queue.slice(offset,offset+100);
  const {data,error}=await db.rpc("gate_sync_offline_punches",{p_punches:batch.map(({id,employee_id,work_date,punch_type,punched_at,match_method,match_distance,offline_device_id,location_latitude,location_longitude,location_accuracy_m,location_city,location_uf,location_ibge_code,location_captured_at})=>({id,employee_id,work_date,punch_type,punched_at,match_method,match_distance,offline_device_id,location_latitude,location_longitude,location_accuracy_m,location_city,location_uf,location_ibge_code,location_captured_at}))});
  if(error)throw error;
  const results=Array.isArray(data)?data:(data&&data.results||[]);
  for(const item of results){
   if(item.status==="synced"||item.status==="already_synced"){await removeQueued(item.id);syncedAny=true;}
   else{
    const current=batch.find(q=>q.id===item.id);
    if(current)await putQueued({...current,blocked:true,sync_error:item.message||"Conflito ao sincronizar"});
    if(item.status==="conflict"||item.status==="rejected")hasConflicts=true;
   }
  }
 }
 await updatePendingCount();
 if(syncedAny)toast("Marcações offline sincronizadas.");
 if(hasConflicts)toast("Há marcações offline que precisam de conferência.",true);
}
async function getDeviceLocation(){
 if(!navigator.geolocation)throw new Error("Este dispositivo não oferece geolocalização.");
 const position=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,timeout:15000,maximumAge:0}));
 const latitude=position.coords.latitude,longitude=position.coords.longitude,accuracy=position.coords.accuracy;
 let city="",uf="",ibge="";
 if(navigator.onLine){
  const response=await fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat="+encodeURIComponent(latitude)+"&lon="+encodeURIComponent(longitude)+"&zoom=10&addressdetails=1",{headers:{Accept:"application/json"},signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw new Error("Não foi possível identificar o município neste momento.");
  const data=await response.json(),address=data.address||{};
  city=address.city||address.town||address.municipality||address.village||address.county||"";
  uf=address["ISO3166-2-lvl4"]?.split("-").pop()||address.state_code||"";
  if(!uf&&address.state){
   const states={"Acre":"AC","Alagoas":"AL","Amapá":"AP","Amazonas":"AM","Bahia":"BA","Ceará":"CE","Distrito Federal":"DF","Espírito Santo":"ES","Goiás":"GO","Maranhão":"MA","Mato Grosso":"MT","Mato Grosso do Sul":"MS","Minas Gerais":"MG","Pará":"PA","Paraíba":"PB","Paraná":"PR","Pernambuco":"PE","Piauí":"PI","Rio de Janeiro":"RJ","Rio Grande do Norte":"RN","Rio Grande do Sul":"RS","Rondônia":"RO","Roraima":"RR","Santa Catarina":"SC","São Paulo":"SP","Sergipe":"SE","Tocantins":"TO"};
   uf=states[address.state]||"";
  }
  if(city&&uf){
   const ibgeResponse=await fetch("https://servicodados.ibge.gov.br/api/v1/localidades/municipios?nome="+encodeURIComponent(city),{signal:AbortSignal.timeout(12000)});
   if(!ibgeResponse.ok)throw new Error("Não foi possível confirmar o município no IBGE.");
   const cities=await ibgeResponse.json();
   const match=cities.find(item=>item.nome?.toLocaleLowerCase("pt-BR")===city.toLocaleLowerCase("pt-BR")&&(item.microrregiao?.mesorregiao?.UF?.sigla===uf||item["regiao-imediata"]?.["regiao-intermediaria"]?.UF?.sigla===uf));
   if(match)ibge=String(match.id).padStart(7,"0");
  }
 }else{
  const saved=JSON.parse(localStorage.getItem("ponto-portaria-location")||"null");
  if(saved?.city&&saved?.uf&&saved?.ibge&&Number.isFinite(saved.latitude)&&Number.isFinite(saved.longitude)){
   const rad=x=>x*Math.PI/180,dLat=rad(latitude-saved.latitude),dLon=rad(longitude-saved.longitude);
   const a=Math.sin(dLat/2)**2+Math.cos(rad(saved.latitude))*Math.cos(rad(latitude))*Math.sin(dLon/2)**2;
   const distance=6371000*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
   if(distance<=1500){city=saved.city;uf=saved.uf;ibge=saved.ibge;}
   else throw new Error("Sem internet e o dispositivo parece estar em outro local. Conecte-se para confirmar o novo município.");
  }else throw new Error("Conecte-se à internet para identificar e validar o município deste terminal.");
 }
 if(!city||!uf||!ibge)throw new Error("Não foi possível validar município, UF e código IBGE. A marcação ficará bloqueada até a localização ser confirmada.");
 return {latitude,longitude,accuracy,city,uf,ibge,capturedAt:new Date().toISOString()};
}
function restoreDeviceLocation(){
 state.locationReady=false;
 try{const saved=JSON.parse(localStorage.getItem("ponto-portaria-location")||"null");if(saved){state.location=saved;renderDeviceLocation("Última localidade conhecida. Confirme novamente a localização antes de qualquer marcação.");}}catch(e){console.warn("Localidade local indisponível:",e);}
}
function renderDeviceLocation(messageText){
 const el=$("locationStatus"),btn=$("locationButtonLabel");
 if(state.location?.city){el.textContent=state.location.city+"/"+(state.location.uf||"")+(state.location.ibge?" · Código IBGE "+state.location.ibge:"")+" · "+(messageText||"Localidade identificada.");}
 else el.textContent=messageText||"Aguardando identificação da localidade.";
 btn.textContent=state.locationReady?"Atualizar localização do dispositivo":"Usar localização do dispositivo";
}
async function useDeviceLocation(){
 const button=$("useDeviceLocation");button.disabled=true;$("locationButtonLabel").textContent="Identificando…";
 try{
  const previous=state.location,found=await getDeviceLocation();
  const changed=previous?.city&&(previous.city!==found.city||previous.uf!==found.uf);
  if(changed&&!confirm("O dispositivo mudou de município: "+previous.city+"/"+(previous.uf||"")+" → "+found.city+"/"+(found.uf||"")+". Usar a nova localidade nas próximas marcações?")){
   state.locationReady=false;renderDeviceLocation("Mudança não confirmada. Nenhuma marcação será liberada.");throw new Error("Confirme a nova localidade para continuar.");
  }
  state.location=found;state.locationReady=true;localStorage.setItem("ponto-portaria-location",JSON.stringify(found));
  renderDeviceLocation("Localização confirmada. Município, UF, IBGE e coordenadas serão gravados em cada marcação.");
  toast("Localização obrigatória confirmada.");return found;
 }catch(error){
  state.locationReady=false;renderDeviceLocation(error.message||"Localização obrigatória não confirmada.");
  toast(error.message||"Falha ao identificar a localização.",true);throw error;
 }finally{button.disabled=false;}
}
function message(text,error=false){$("scanStatus").textContent=text;$("scanStatus").classList.toggle("error",error)}
function toast(text,error=false){const el=$("toast");el.textContent=text;el.className="toast show"+(error?" error":"");setTimeout(()=>el.className="toast",3800)}
function busy(btn,on,label){btn.disabled=on;btn.textContent=on?"Aguarde…":label}
async function gateProfile(user){const {data,error}=await db.from("portaria_users").select("user_id,full_name,active").eq("user_id",user.id).eq("active",true).maybeSingle();if(error)throw error;if(!data)throw new Error("Este usuário não tem autorização para acessar a Portaria.");return data}
async function login(ev){ev.preventDefault();const b=$("loginButton");busy(b,true);$("loginMessage").textContent="";try{const email=$("email").value.trim().toLowerCase();if(email==="gabrielmessicabral@gmail.com")throw new Error("Este e-mail só pode acessar o Admin.");const {data,error}=await db.auth.signInWithPassword({email,password:$("password").value});if(error)throw error;const profile=await gateProfile(data.user);await start(data.user,profile)}catch(e){await db.auth.signOut().catch(()=>{});$("loginMessage").textContent=e.message||"Não foi possível entrar."}finally{busy(b,false,"Entrar →")}}
async function start(user,profile,offline=false){
 document.body.classList.add("ponto-app-active");state.user=user;state.profile=profile;state.offlineStart=offline;
 $("userEmail").textContent=profile.full_name||user.email;restoreDeviceLocation();
 $("login").classList.add("hidden");$("app").classList.remove("hidden");
 $("dateLabel").textContent=new Date().toLocaleDateString("pt-BR",{weekday:"long",day:"2-digit",month:"long"});
 updateNetworkStatus();await loadData();
 if(!offline&&navigator.onLine){subscribeRealtime();syncOfflineQueue().then(()=>loadData()).catch(e=>console.warn("Sincronização pendente:",e));}
 message("Localização obrigatória: confirme o local do dispositivo antes de iniciar as marcações.",true);
 $("cameraOverlayText").textContent="Aguardando localização obrigatória";$("cameraOverlay").classList.remove("hidden");
}
async function logout(){document.body.classList.remove("ponto-app-active");stopCamera();if(state.channel)await db.removeChannel(state.channel);await db.auth.signOut();state.user=null;$("app").classList.add("hidden");$("login").classList.remove("hidden")}
function applyCachedSnapshot(cached){
 state.profile=cached.profile||state.profile;
 state.employees=cached.employees||[];
 state.templates=cached.templates||[];
 state.punches=cached.punches||[];
}
async function loadData(){
 if(!state.user)throw new Error("Sessão da Portaria não encontrada.");
 const userId=state.user.id;
 const useCached=async()=>{
  const cached=await readSnapshot(userId);
  if(!cached)throw new Error("Este terminal ainda não possui dados offline. Conecte à internet e atualize os dados antes de usar sem conexão.");
  applyCachedSnapshot(cached);
  mergeQueueIntoPunches(await getQueued());
  renderRecent();
  $("fallbackEmployee").innerHTML='<option value="">Selecione o colaborador</option>'+state.employees.map(e=>'<option value="'+e.id+'">'+esc(e.full_name)+'</option>').join("");
  await updatePendingCount();
 };
 if(!navigator.onLine){
  await useCached();
  message("Modo offline ativo. As marcações serão sincronizadas quando a conexão voltar.");
  return;
 }
 try{
  const [e,t,p]=await Promise.all([
   db.from("employees").select("id,full_name,status,admission_date,work_days").eq("status","active").order("full_name"),
   db.rpc("gate_face_templates"),
   db.from("attendance_punches").select("id,employee_id,work_date,punch_type,punched_at,match_method").gte("punched_at",new Date(Date.now()-86400000).toISOString()).order("punched_at",{ascending:false})
  ]);
  for(const x of [e,t,p])if(x.error)throw x.error;
  state.employees=e.data||[];
  const byEmployee=new Map();
  for(const item of (t.data||[])){if(!byEmployee.has(item.employee_id))byEmployee.set(item.employee_id,[]);byEmployee.get(item.employee_id).push(item);}
  state.templates=[...byEmployee.values()].filter(items=>items.length===3).flat();
  state.punches=p.data||[];
  mergeQueueIntoPunches(await getQueued());
  renderRecent();
  $("fallbackEmployee").innerHTML='<option value="">Selecione o colaborador</option>'+state.employees.map(e=>'<option value="'+e.id+'">'+esc(e.full_name)+'</option>').join("");
  await saveCurrentSnapshot();
  await updatePendingCount();
  if(!state.templates.length)message("Nenhuma foto facial cadastrada. Use a conferência presencial até concluir os cadastros.",true);
 }catch(error){
  const networkFailure=!navigator.onLine||error?.name==="TypeError"||/failed to fetch|network|load failed|fetch failed|connection/i.test(error?.message||"");
  if(!networkFailure)throw error;
  await useCached();
  message("Conexão instável. Usando os últimos dados protegidos deste terminal; os pontos serão sincronizados quando a internet voltar.",true);
 }
}
const PUNCH_FLOW=[{type:"entry",label:"Entrada"},{type:"lunch_exit",label:"Saída para almoço"},{type:"lunch_return",label:"Volta do almoço"},{type:"work_exit",label:"Saída do trabalho"}];
function nextPunch(employeeId){const done=state.punches.filter(p=>p.employee_id===employeeId&&p.work_date===today()).map(p=>p.punch_type);return PUNCH_FLOW.find((step,index)=>!done.includes(step.type)&&PUNCH_FLOW.slice(0,index).every(prev=>done.includes(prev.type)))||null}
function punchCooldown(employeeId){const last=state.punches.filter(p=>p.employee_id===employeeId).sort((a,b)=>new Date(b.punched_at)-new Date(a.punched_at))[0];if(!last)return 0;return Math.max(0,3600000-(Date.now()-new Date(last.punched_at).getTime()))}
function waitLabel(ms){const seconds=Math.ceil(ms/1000);return Math.floor(seconds/60)+" min "+String(seconds%60).padStart(2,"0")+" s"}
function renderRecent(){$("recentList").innerHTML=state.punches.filter(p=>p.work_date===today()||p.local_pending).slice().sort((a,b)=>new Date(b.punched_at)-new Date(a.punched_at)).map(p=>{const e=state.employees.find(x=>x.id===p.employee_id),step=PUNCH_FLOW.find(x=>x.type===p.punch_type),dateLabel=p.work_date!==today()?new Date(p.punched_at).toLocaleDateString("pt-BR",{timeZone:"America/Sao_Paulo"})+" · ":"";return '<div class="recent-item"><div><b>'+esc(e?.full_name||"Colaborador")+'</b><small>'+dateLabel+new Date(p.punched_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",timeZone:"America/Sao_Paulo"})+(p.local_pending?(p.blocked?" · pendente: "+esc(p.sync_error||"conferência"):" · aguardando sincronização"):"")+'</small></div><span class="tag">'+esc(step?.label||p.punch_type)+'</span></div>'}).join("")||'<div class="empty">Nenhuma marcação registrada hoje.</div>'}
function subscribeRealtime(){if(state.channel)db.removeChannel(state.channel);state.channel=db.channel("portaria-punches-live").on("postgres_changes",{event:"*",schema:"public",table:"attendance_punches"},()=>loadData().catch(e=>console.error(e))).subscribe()}
async function loadFaceModels(){if(!window.faceapi)throw new Error("O módulo facial não carregou. Atualize a página.");if(state.models)return;await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL),faceapi.nets.faceLandmark68TinyNet.loadFromUri(FACE_MODEL_URL),faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODEL_URL)]);state.models=true}
async function startCamera(){if(!state.locationReady){message("Confirme a localização do dispositivo antes de iniciar a câmera.",true);return;}try{message("Carregando reconhecimento facial…");await loadFaceModels();const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:"user",width:{ideal:640},height:{ideal:480}}});state.stream=stream;$("faceVideo").srcObject=stream;await $("faceVideo").play();$("cameraOverlay").classList.add("hidden");$("enableCamera").classList.add("hidden");message("Câmera ativa. Posicione um rosto no enquadramento.");state.scanTimer=setInterval(scanFrame,1250)}catch(e){console.error(e);$("cameraOverlay").classList.remove("hidden");$("cameraOverlayText").textContent="Não foi possível iniciar a câmera";message(e.message||"Permita o acesso à câmera para iniciar o reconhecimento.",true);$("fallbackPanel").classList.remove("hidden");$("enableCamera").classList.remove("hidden")}}
function stopCamera(){if(state.scanTimer)clearInterval(state.scanTimer);state.scanTimer=null;if(state.stream)state.stream.getTracks().forEach(t=>t.stop());state.stream=null;state.scanning=false}
async function scanFrame(){if(state.scanning||!state.stream||Date.now()<state.cooldownUntil||$("faceVideo").readyState<2)return;state.scanning=true;try{const faces=await faceapi.detectAllFaces($("faceVideo"),new faceapi.TinyFaceDetectorOptions({inputSize:320,scoreThreshold:.55})).withFaceLandmarks(true).withFaceDescriptors();if(!faces.length){if(state.awaitingFaceClear){state.faceClearFrames++;if(state.faceClearFrames>=3){state.awaitingFaceClear=false;state.faceClearFrames=0;state.pendingMatch=null;state.pendingCount=0;$("cameraOverlay").classList.add("hidden");$("cameraOverlayText").textContent="Aguardando próximo colaborador";message("Pronto. A próxima marcação será liberada quando o colaborador voltar.");}else message("Marcação registrada. Afaste-se da câmera para liberar a próxima etapa.");}else message("Aguardando um rosto no enquadramento.");return}if(state.awaitingFaceClear){state.faceClearFrames=0;message("Marcação registrada. Afaste-se completamente da câmera e volte para a próxima etapa.");return}if(faces.length>1){message("Mais de uma pessoa detectada. Aguarde ficar apenas uma pessoa.");return}if(!state.templates.length){showFallback("Nenhum colaborador possui as três fotos faciais cadastradas. O responsável deve conferir a identidade.");return}
const descriptor=faces[0].descriptor,perEmployee=new Map();for(const t of state.templates){const distance=faceapi.euclideanDistance(descriptor,new Float32Array(t.descriptor)),current=perEmployee.get(t.employee_id);if(!current||distance<current.distance)perEmployee.set(t.employee_id,{template:t,distance})}
const ranked=[...perEmployee.values()].sort((a,b)=>a.distance-b.distance),best=ranked[0],margin=ranked.length>1?ranked[1].distance-best.distance:1;
if(best&&best.distance<=.48&&margin>=.055){const next=nextPunch(best.template.employee_id);if(!next){message(best.template.full_name+" concluiu as quatro marcações de hoje.");state.cooldownUntil=Date.now()+7000;state.pendingMatch=null;state.pendingCount=0;return}const wait=punchCooldown(best.template.employee_id);if(wait>0){state.pendingMatch=null;state.pendingCount=0;message("Próxima marcação liberada em "+waitLabel(wait)+". O intervalo mínimo é de 1 hora.");return}if(state.pendingMatch===best.template.employee_id)state.pendingCount++;else{state.pendingMatch=best.template.employee_id;state.pendingCount=1}if(state.pendingCount<2){message("Rosto identificado. Confirmando…");return}state.pendingMatch=null;state.pendingCount=0;await registerPunch(best.template.employee_id,"face_match",best.distance);return}
state.pendingMatch=null;state.pendingCount=0;showFallback("Não foi possível confirmar automaticamente. O responsável deve conferir a identidade.");
}catch(e){console.error(e);if(String(e.message||"").toLowerCase().includes("aguarde")||String(e.message||"").toLowerCase().includes("uma hora")){message(e.message,true);state.cooldownUntil=Date.now()+5000}else{message("Falha no reconhecimento. O responsável pode confirmar presencialmente.",true);showFallback("O reconhecimento apresentou uma falha. Faça a conferência presencial.")}}finally{state.scanning=false}}
function showFallback(text){$("fallbackPanel").classList.remove("hidden");message(text,true);state.cooldownUntil=Date.now()+4500}
async function registerPunch(employeeId,method,distance=null){
 const employee=state.employees.find(e=>e.id===employeeId);
 if(!employee)throw new Error("Colaborador não encontrado.");
 if(!state.locationReady)throw new Error("A localização do dispositivo é obrigatória antes de registrar o ponto.");
 const next=nextPunch(employeeId);
 if(!next){message(employee.full_name+" já concluiu as quatro marcações de hoje.");state.cooldownUntil=Date.now()+7000;return;}
 const wait=punchCooldown(employeeId);
 if(wait>0)throw new Error("Aguarde "+waitLabel(wait)+". O intervalo mínimo entre marcações é de 1 hora.");
 const date=today();
 if(employee.admission_date&&date<employee.admission_date)throw new Error("O colaborador ainda não está na data de admissão.");
 if(!Array.isArray(employee.work_days)||!employee.work_days.includes(new Date(date+"T12:00:00").getDay()))throw new Error("Hoje não faz parte da jornada cadastrada deste colaborador.");
 const previousLocation=state.location;
 let freshLocation;
 try{freshLocation=await getDeviceLocation();}catch(error){state.locationReady=false;toast(error.message||"Não foi possível confirmar a localização.",true);throw error;}
 const locationChanged=previousLocation&&(previousLocation.city!==freshLocation.city||previousLocation.uf!==freshLocation.uf);
 if(locationChanged&&!confirm("A localização mudou de "+previousLocation.city+"/"+previousLocation.uf+" para "+freshLocation.city+"/"+freshLocation.uf+". Confirmar este novo local para a marcação?"))throw new Error("Marcação bloqueada: confirme a nova localidade.");
 state.location=freshLocation;state.locationReady=true;localStorage.setItem("ponto-portaria-location",JSON.stringify(freshLocation));
 renderDeviceLocation("Localização capturada novamente nesta marcação.");
 const record={id:crypto.randomUUID(),employee_id:employeeId,work_date:date,punch_type:next.type,punched_at:new Date().toISOString(),match_method:method,match_distance:distance,created_by:state.user.id,offline_device_id:deviceId(),location_latitude:freshLocation.latitude,location_longitude:freshLocation.longitude,location_accuracy_m:freshLocation.accuracy,location_city:freshLocation.city,location_uf:freshLocation.uf,location_ibge_code:freshLocation.ibge,location_captured_at:freshLocation.capturedAt};
 let savedOffline=!navigator.onLine;
 if(savedOffline){await queueOfflinePunch(record);}
 else{
  const {error}=await db.from("attendance_punches").insert(record);
  if(error){
   if(error.code==="23505"){await loadData();throw new Error("Esta marcação já foi registrada. A próxima etapa será exibida automaticamente.");}
   const networkFailure=!navigator.onLine||!error.code||error.name==="TypeError"||/fetch|network|load failed/i.test(error.message||"");
   if(!networkFailure)throw error;
   await queueOfflinePunch(record);savedOffline=true;
  }else await loadData();
 }
 $("fallbackPanel").classList.add("hidden");$("fallbackForm").reset();
 message(next.label+" registrada: "+employee.full_name+(savedOffline?" · aguardando sincronização":""));
 $("cameraOverlay").classList.remove("hidden");$("cameraOverlayText").textContent=next.label+" registrada";
 state.cooldownUntil=Date.now()+2500;state.awaitingFaceClear=true;state.faceClearFrames=0;
 toast(savedOffline?next.label+" salva neste terminal. Sincronização pendente.":next.label+" registrada para "+employee.full_name+".");
}
async function confirmFallback(ev){ev.preventDefault();const employeeId=$("fallbackEmployee").value;if(!employeeId||!$("fallbackConfirm").checked)return;const b=$("fallbackSubmit");busy(b,true,"Confirmar e registrar ponto →");try{await registerPunch(employeeId,"manual_confirm",null)}catch(e){console.error(e);toast(e.message||"Não foi possível registrar o ponto.",true)}finally{busy(b,false,"Confirmar e registrar ponto →")}}
async function boot(){$("useDeviceLocation").addEventListener("click",async()=>{try{await useDeviceLocation();if(!state.stream)await startCamera();}catch(e){message(e.message||"Localização obrigatória não confirmada.",true);}});$("loginForm").addEventListener("submit",login);$("logout").addEventListener("click",logout);$("refresh").addEventListener("click",async()=>{try{if(navigator.onLine)await syncOfflineQueue();await loadData();}catch(e){toast(e.message,true)}});$("enableCamera").addEventListener("click",startCamera);$("fallbackForm").addEventListener("submit",confirmFallback);$("cameraOverlayText").textContent="Aguardando câmera";updateNetworkStatus();if("serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js").catch(e=>console.warn("Cache offline indisponível:",e));window.addEventListener("online",async()=>{updateNetworkStatus();if(!state.user)return;try{await gateProfile(state.user);subscribeRealtime();await syncOfflineQueue();await loadData();}catch(e){console.warn("Reconexão pendente:",e);toast("Conexão voltou, mas a sessão precisa ser validada.",true);}});window.addEventListener("offline",updateNetworkStatus);const {data:{session}}=await db.auth.getSession();if(session){try{if(navigator.onLine)await start(session.user,await gateProfile(session.user));else{const cached=await readSnapshot(session.user.id);if(!cached)throw new Error("Conecte à internet uma vez para preparar este terminal para uso offline.");await start(session.user,cached.profile,true);}}catch(e){$("loginMessage").textContent=e.message||"Acesso não autorizado.";}}}
document.addEventListener("DOMContentLoaded",()=>boot().catch(e=>{console.error(e);toast("Falha ao iniciar a Portaria.",true)}));

/* Alternância de tema persistente: claro / escuro */
function initThemeSwitch(){document.documentElement.dataset.theme="light";}
document.addEventListener("DOMContentLoaded",initThemeSwitch);
