const SUPABASE_URL="https://hdecwcuzqlhdrkevwfia.supabase.co";
const SUPABASE_PUBLISHABLE_KEY="sb_publishable_EUgV9O6gu1zZg2bh6fgVnw_jfzhS-PW";
const db=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
const $=id=>document.getElementById(id);
const state={user:null,profile:null,employees:[],templates:[],punches:[],channel:null,stream:null,scanTimer:null,scanning:false,models:null,cooldownUntil:0,pendingMatch:null,pendingCount:0,awaitingFaceClear:false,faceClearFrames:0,offlineStart:false,location:null,locationReady:false,padObserver:null,padManualRequired:false,padRetryAwaitingFaceClear:false,cameraStarting:false,padInitializing:false};
const FACE_MODEL_URL="https://cdn.jsdelivr.net/gh/cgarciagl/face-api.js@0.22.2/weights";
const LIVENESS_ORIGIN="https://liveness-5ie.pages.dev";
function setPadObserverStatus(text,error=false){
 const el=$("livenessStatus");if(!el)return;
 el.textContent=text;el.classList.toggle("error",error);
}
async function initPadObserver(){
 if(state.padObserver)return state.padObserver;
 if(state.padInitializing)return null;
 state.padInitializing=true;
 const streamAtStart=state.stream;
 let landmarker=null,engine=null;
 try{
  setPadObserverStatus("Preparando validação facial…");
  /* Carregamento em sequência (não em paralelo) para reduzir o pico de memória no Safari/iPad */
  const {FaceLandmarker,FilesetResolver}=await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14");
  const {PadEngine}=await import(LIVENESS_ORIGIN+"/pad-engine.js?v=20261217-4");
  const vision=await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
  const options={baseOptions:{modelAssetPath:"https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",delegate:"GPU"},runningMode:"VIDEO",numFaces:1,outputFaceBlendshapes:true,outputFacialTransformationMatrixes:true};
  landmarker=await FaceLandmarker.createFromOptions(vision,options);
  engine=new PadEngine();
  await engine.initialize(()=>setPadObserverStatus("Preparando validação facial…"));
  if(!state.stream||state.stream!==streamAtStart){engine.dispose();landmarker.close?.();return null;}
  state.padObserver={engine,landmarker,meshTriangles:buildFaceMeshTriangles(FaceLandmarker.FACE_LANDMARKS_TESSELATION),raf:0,lastVideoTime:-1,lastPadAt:0,busy:false,lastResult:null,challenge:null,challengeDone:false,blinkStarted:false};
  setLivenessChallengeUI("Aguardando rosto","Centralize o rosto para receber um desafio aleatório.",0,"Não iniciado");
  setPadObserverStatus("Validação facial pronta. Posicione o rosto para continuar.");
  startPadObserverLoop();
  return state.padObserver;
 }catch(error){
  /* Libera tudo o que foi criado antes da falha, para não deixar memória presa */
  try{engine?.dispose?.();}catch(e){console.warn("Falha ao liberar o motor PAD:",e);}
  try{landmarker?.close?.();}catch(e){console.warn("Falha ao liberar o MediaPipe:",e);}
  throw error;
 }finally{
  state.padInitializing=false;
 }
}
function updatePadObserverStatus(result){
 if(!result||result.ignored)return;
 if(state.padObserver)state.padObserver.lastResult=result;
 const temporal=result.evidenceTemporal;
 const count=temporal?.samples||0;
 const verdict=temporal?.verdict;
 if(verdict==="sinais-convergentes-experimentais"){
  setPadObserverStatus("Validação facial concluída. Aguarde a confirmação da identidade.");
 }else if(verdict==="divergencia-entre-modelos"){
  setPadObserverStatus("Não foi possível concluir a validação automaticamente. Solicite conferência presencial.");
 }else{
  setPadObserverStatus("Analisando validação facial…");
 }
}
function getPadPunchDecision(){
 const observer=state.padObserver;
 if(observer&&!observer.challengeDone)return "pending";
 if(!observer||!observer.engine?.models?.length)return "unavailable";
 const result=observer.lastResult;
 if(!result||result.samples<8||observer.engine.history.length<8)return "pending";
 const directions=result.evidenceTemporal?.models;
 if(!directions)return "inconclusive";
 const v2=directions.v2?.direction,v1se=directions.v1se?.direction;
 if(result.verdict==="classe-1-predominante"&&v2==="classe-1"&&v1se==="classe-1")return "live";
 if(result.verdict==="classes-0-2-predominantes"&&v2==="classes-0-2"&&v1se==="classes-0-2")return "spoof";
 return "inconclusive";
}
function setLivenessChallengeUI(title,description,progress,result){
 const titleEl=$("livenessChallengeTitle"),textEl=$("livenessChallengeText"),bar=$("livenessChallengeProgress"),resultEl=$("livenessChallengeResult");
 if(titleEl)titleEl.textContent=title;if(textEl)textEl.textContent=description;if(bar)bar.style.width=progress+"%";if(resultEl)resultEl.textContent=result;
}
function chooseLivenessChallenge(observer){
 observer.challenge=Math.random()>.5?"blink":"smile";observer.challengeDone=false;observer.blinkStarted=false;
 setLivenessChallengeUI(observer.challenge==="blink"?"Piscar os olhos":"Sorrir",observer.challenge==="blink"?"Pisque naturalmente uma vez.":"Faça um sorriso breve.",0,"Aguardando ação");
 setPadObserverStatus("Siga a instrução exibida na tela.");
}
function checkLivenessChallenge(observer,result){
 if(!observer.challenge||observer.challengeDone||!result.faceBlendshapes?.[0])return;
 const categories=result.faceBlendshapes[0].categories,score=name=>categories.find(x=>x.categoryName===name)?.score??0;
 let progress=0;
 if(observer.challenge==="blink"){const blink=(score("eyeBlinkLeft")+score("eyeBlinkRight"))/2;if(blink>.55)observer.blinkStarted=true;if(observer.blinkStarted&&blink<.25)progress=100;}
 else{progress=Math.min(100,Math.round(score("mouthSmileLeft")*100));if(progress>=65)progress=100;}
 setLivenessChallengeUI(observer.challenge==="blink"?"Piscar os olhos":"Sorrir",observer.challenge==="blink"?"Pisque naturalmente uma vez.":"Faça um sorriso breve.",progress,progress===100?"Concluído":"Aguardando ação");
 if(progress===100){observer.challengeDone=true;setPadObserverStatus("Movimento confirmado. Aguarde a conclusão da validação.");}
}
function buildFaceMeshTriangles(connections){
 if(!Array.isArray(connections)||!connections.length)return [];
 const adjacency=Array.from({length:478},()=>new Set());
 for(const edge of connections){
  const a=Number(edge.start),b=Number(edge.end);
  if(Number.isInteger(a)&&Number.isInteger(b)&&a>=0&&b>=0&&a<478&&b<478&&a!==b){adjacency[a].add(b);adjacency[b].add(a);}
 }
 const triangles=[];
 for(let a=0;a<478;a++){
  const neighbors=Array.from(adjacency[a]).filter(b=>b>a).sort((x,y)=>x-y);
  for(let i=0;i<neighbors.length;i++){
   const b=neighbors[i];
   for(let j=i+1;j<neighbors.length;j++){const d=neighbors[j];if(adjacency[b].has(d))triangles.push([a,b,d]);}
  }
 }
 return triangles;
}
function drawFaceMeshConnections(ctx,points,connections,width,height,color,lineWidth){
 if(!Array.isArray(connections)||!connections.length)return;
 ctx.beginPath();
 for(const edge of connections){const a=points[edge.start],b=points[edge.end];if(!a||!b)continue;ctx.moveTo(a.x*width,a.y*height);ctx.lineTo(b.x*width,b.y*height);}
 ctx.strokeStyle=color;ctx.lineWidth=lineWidth;ctx.stroke();
}
function drawFaceMeshLine(ctx,points,ids,width,height,color,lineWidth){
 ctx.beginPath();let started=false;
 for(const id of ids){const p=points[id];if(!p)continue;if(!started){ctx.moveTo(p.x*width,p.y*height);started=true;}else ctx.lineTo(p.x*width,p.y*height);}
 ctx.strokeStyle=color;ctx.lineWidth=lineWidth;ctx.stroke();
}
function drawLivenessLandmarks(result,observer){
 const video=$("faceVideo"),canvas=$("livenessOverlay");if(!video||!canvas)return;
 const width=video.videoWidth||640,height=video.videoHeight||480;
 if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
 const ctx=canvas.getContext("2d");if(!ctx)return;
 ctx.clearRect(0,0,width,height);
 const points=result.faceLandmarks?.[0],stage=canvas.closest(".camera-stage");
 if(!points||points.length<468){stage?.classList.remove("has-detected-face");if(stage)delete stage.dataset.projectionStartedAt;return;}
 if(!stage?.classList.contains("has-detected-face")){stage?.classList.add("has-detected-face");if(stage)stage.dataset.projectionStartedAt=String(performance.now());}
 const now=performance.now(),started=Number(stage?.dataset.projectionStartedAt||now);
 const reveal=Math.max(0,Math.min(1,(now-started)/920)),ease=1-Math.pow(1-reveal,3);
 const faceLandmarkerClass=observer?.landmarker?.constructor;
 const mesh=observer?.meshTriangles?.length?observer.meshTriangles:(observer.meshTriangles=buildFaceMeshTriangles(faceLandmarkerClass?.FACE_LANDMARKS_TESSELATION));
 if(!mesh?.length)return;
 const outline=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
 const contour=outline.map(i=>points[i]).filter(Boolean);if(contour.length<20)return;
 let minX=width,maxX=0,minY=height,maxY=0;
 for(const p of contour){const x=p.x*width,y=p.y*height;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
 const faceW=maxX-minX,faceH=maxY-minY;if(faceW<8||faceH<8)return;
 const cx=(minX+maxX)/2,cy=(minY+maxY)/2;
 const vertices=points.map(p=>({x:p.x*width,y:p.y*height,z:(p.z||0)*width*.96}));
 const yaw=Math.max(-1,Math.min(1,(points[1].x-(points[33].x+points[263].x)/2)/Math.max(.001,Math.abs(points[263].x-points[33].x)*.30)));
 ctx.save();ctx.lineJoin="round";ctx.lineCap="round";
 ctx.beginPath();contour.forEach((p,i)=>{const x=p.x*width,y=p.y*height;if(!i)ctx.moveTo(x,y);else ctx.lineTo(x,y);});ctx.closePath();ctx.clip();
 const aura=ctx.createRadialGradient(cx-faceW*(.10+yaw*.05),cy-faceH*.20,faceW*.04,cx,cy,faceW*.76);
 aura.addColorStop(0,"rgba(51,177,218,"+(.26*ease)+")");aura.addColorStop(.42,"rgba(17,91,132,"+(.30*ease)+")");aura.addColorStop(1,"rgba(1,9,20,0)");
 ctx.fillStyle=aura;ctx.fillRect(minX,minY,faceW,faceH);
 const light={x:-.38,y:-.48,z:.79};
 const ordered=mesh.map(t=>({t,depth:(vertices[t[0]].z+vertices[t[1]].z+vertices[t[2]].z)/3})).sort((a,b)=>a.depth-b.depth);
 for(const item of ordered){
  const a=vertices[item.t[0]],b=vertices[item.t[1]],d=vertices[item.t[2]];if(!a||!b||!d)continue;
  const ux=b.x-a.x,uy=b.y-a.y,uz=b.z-a.z,vx=d.x-a.x,vy=d.y-a.y,vz=d.z-a.z;
  let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
  if(nz<0){nx=-nx;ny=-ny;nz=-nz;}
  const normalLength=Math.hypot(nx,ny,nz)||1;
  const diffuse=Math.max(0,Math.min(1,(nx*light.x+ny*light.y+nz*light.z)/normalLength));
  const depthTone=Math.max(0,Math.min(1,.5-item.depth*2.2));
  const specular=Math.pow(Math.max(0,1-Math.abs((a.x+b.x+d.x)/3-(cx-faceW*.22))/faceW),5)*.12;
  const alpha=(.27+diffuse*.18+specular*.48)*ease;
  const red=Math.round(3+diffuse*9+depthTone*3),green=Math.round(20+diffuse*34+depthTone*8),blue=Math.round(34+diffuse*50+depthTone*12);
  ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.lineTo(d.x,d.y);ctx.closePath();
  ctx.fillStyle="rgba("+red+","+green+","+blue+","+alpha+")";ctx.fill();
  ctx.strokeStyle="rgba(125,211,235,"+((.026+diffuse*.035)*ease)+")";ctx.lineWidth=.52;ctx.stroke();
 }
 ctx.globalCompositeOperation="screen";
 const cheekLight=ctx.createRadialGradient(cx-faceW*(.28+yaw*.04),cy+faceH*.02,1,cx-faceW*.12,cy,faceW*.48);
 cheekLight.addColorStop(0,"rgba(166,239,255,"+(.15*ease)+")");cheekLight.addColorStop(.32,"rgba(78,192,229,"+(.14*ease)+")");cheekLight.addColorStop(1,"rgba(25,108,151,0)");
 ctx.fillStyle=cheekLight;ctx.fillRect(minX,minY,faceW,faceH);
 const bridge=ctx.createLinearGradient(cx-faceW*.04,cy-faceH*.20,cx+faceW*.08,cy+faceH*.28);
 bridge.addColorStop(0,"rgba(160,238,255,0)");bridge.addColorStop(.48,"rgba(158,234,255,"+(.17*ease)+")");bridge.addColorStop(1,"rgba(70,177,215,0)");
 ctx.fillStyle=bridge;ctx.fillRect(cx-faceW*.18,cy-faceH*.26,faceW*.36,faceH*.62);
 ctx.globalCompositeOperation="source-over";
 const lm=faceLandmarkerClass;
 drawFaceMeshConnections(ctx,points,lm?.FACE_LANDMARKS_LEFT_EYE,width,height,"rgba(156,218,235,"+(.26*ease)+")",.62);
 drawFaceMeshConnections(ctx,points,lm?.FACE_LANDMARKS_RIGHT_EYE,width,height,"rgba(191,245,255,"+(.36*ease)+")",.72);
 drawFaceMeshConnections(ctx,points,lm?.FACE_LANDMARKS_LEFT_EYEBROW,width,height,"rgba(105,184,207,"+(.10*ease)+")",.50);
 drawFaceMeshConnections(ctx,points,lm?.FACE_LANDMARKS_RIGHT_EYEBROW,width,height,"rgba(113,211,240,"+(.16*ease)+")",.58);
 drawFaceMeshConnections(ctx,points,lm?.FACE_LANDMARKS_LIPS,width,height,"rgba(150,210,226,"+(.23*ease)+")",.56);
 drawFaceMeshLine(ctx,points,[168,6,197,195,5,4,1,19,94,2,164],width,height,"rgba(164,231,247,"+(.28*ease)+")",.82);
 // Pontos de referência visuais: pequenos, nítidos e com contraste suficiente.
 ctx.fillStyle="rgba(190,244,255,"+(.88*ease)+")";
 for(let i=0;i<Math.min(points.length,468);i++){
  const p=points[i];if(!p)continue;
  ctx.beginPath();ctx.arc(p.x*width,p.y*height,Math.max(.85,Math.min(1.35,faceW/330)),0,Math.PI*2);ctx.fill();
 }
 ctx.shadowColor="rgba(69,171,199,.14)";ctx.shadowBlur=7;
 ctx.beginPath();contour.forEach((p,i)=>{const x=p.x*width,y=p.y*height;if(!i)ctx.moveTo(x,y);else ctx.lineTo(x,y);});
 ctx.closePath();ctx.strokeStyle="rgba(139,207,225,"+(.17*ease)+")";ctx.lineWidth=.62;ctx.stroke();ctx.shadowBlur=0;
 if(reveal<1){
  const scanY=minY-faceH*.08+faceH*1.16*reveal,beam=ctx.createLinearGradient(0,scanY-19,0,scanY+19);
  beam.addColorStop(0,"rgba(70,171,202,0)");beam.addColorStop(.5,"rgba(151,218,234,"+(.075*ease)+")");beam.addColorStop(1,"rgba(70,171,202,0)");
  ctx.fillStyle=beam;ctx.fillRect(minX,scanY-19,faceW,38);
 }
 ctx.restore();
}
function startPadObserverLoop(){
 const observer=state.padObserver;if(!observer||!state.stream)return;
 const loop=()=>{
  const video=$("faceVideo");
  if(!state.stream||state.padObserver!==observer)return;
  if(video.readyState>=2&&video.currentTime!==observer.lastVideoTime){
   observer.lastVideoTime=video.currentTime;
   const now=performance.now();
   try{
    const result=observer.landmarker.detectForVideo(video,now);
    const face=result.faceLandmarks?.[0];
    drawLivenessLandmarks(result,observer);
    if(!face){
     if(observer.challenge){observer.challenge=null;observer.challengeDone=false;observer.blinkStarted=false;setLivenessChallengeUI("Aguardando rosto","Centralize o rosto para receber um desafio aleatório.",0,"Não iniciado");}
     if(observer.engine.history.length)observer.engine.reset();
     observer.lastResult=null;
     setPadObserverStatus("Posicione o rosto no centro da câmera.");
    }else{
     if(!observer.challenge)chooseLivenessChallenge(observer);
     checkLivenessChallenge(observer,result);
     if(!observer.busy&&now-observer.lastPadAt>=300){
     observer.busy=true;observer.lastPadAt=now;
     observer.engine.analyze(video,face).then(updatePadObserverStatus).catch(error=>{
      console.error("PAD experimental na Portaria:",error);
      setPadObserverStatus("Não foi possível concluir a validação. A conferência presencial é necessária.",true);
     }).finally(()=>{observer.busy=false;});
     }
    }
   }catch(error){
    console.error("MediaPipe PAD na Portaria:",error);
    setPadObserverStatus("Não foi possível concluir a validação. A conferência presencial é necessária.",true);
   }
  }
  observer.raf=requestAnimationFrame(loop);
 };
 observer.raf=requestAnimationFrame(loop);
}
function stopPadObserver(){
 const observer=state.padObserver;
 if(observer){cancelAnimationFrame(observer.raf);observer.engine.dispose();observer.landmarker.close?.();}
 state.padObserver=null;
 setPadObserverStatus("Câmera encerrada.");
}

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
async function renderOfflineQueueReview(){
 const panel=$("offlineReview"),list=$("offlineReviewList"),button=$("retryBlockedOffline");if(!panel||!list)return;
 let queue=[];try{queue=await getQueued()}catch(error){console.error(error);panel.classList.remove("hidden");list.textContent=error.message||"Não foi possível ler a fila offline.";if(button)button.disabled=true;return}
 const blocked=queue.filter(item=>item.blocked);panel.classList.toggle("hidden",blocked.length===0);
 if(button){button.disabled=!blocked.some(item=>!item.created_by||item.created_by===state.user?.id);button.textContent="Tentar sincronizar novamente"}
 list.innerHTML=blocked.map(item=>{const employee=state.employees.find(e=>e.id===item.employee_id),step=PUNCH_FLOW.find(s=>s.type===item.punch_type),when=item.punched_at?new Date(item.punched_at).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"}):item.work_date||"Data não informada",other=item.created_by&&item.created_by!==state.user?.id;return '<article class="offline-review-item"><div><b>'+esc(employee?.full_name||"Colaborador")+'</b><small>'+esc(when)+' · '+esc(step?.label||item.punch_type||"Marcação")+'</small><p>'+esc(other?"Marcação vinculada a outra sessão da Portaria.":item.sync_error||"Aguardando conferência.")+'</p></div><span class="tag">Revisar</span></article>'}).join("")||'<p class="empty">Nenhuma marcação bloqueada.</p>';
}
async function retryBlockedOfflineQueue(){
 const button=$("retryBlockedOffline");if(button)button.disabled=true;
 try{const queue=await getQueued(),retryable=queue.filter(item=>item.blocked&&(!item.created_by||item.created_by===state.user?.id));if(!retryable.length){toast("Não há marcações desta sessão liberadas para nova tentativa.",true);return}for(const item of retryable)await putQueued({...item,blocked:false,sync_error:null});await syncOfflineQueue();await renderOfflineQueueReview()}
 catch(error){toast(error.message||"Não foi possível reprocessar a fila.",true)}
 finally{if(button)button.disabled=false}
}
async function syncOfflineQueue(){
 if(!navigator.onLine||!state.user){await renderOfflineQueueReview();return}
 const storedQueue=await getQueued();for(const item of storedQueue){if(item.created_by&&item.created_by!==state.user.id&&!item.blocked)await putQueued({...item,blocked:true,sync_error:"A marcação pertence a outra sessão da Portaria."})}
 const queue=storedQueue.filter(q=>!q.blocked&&(!q.created_by||q.created_by===state.user.id));if(!queue.length){await updatePendingCount();await renderOfflineQueueReview();return}
 let syncedAny=false,hasConflicts=false;
 for(let offset=0;offset<queue.length;offset+=100){const batch=queue.slice(offset,offset+100),{data,error}=await db.rpc("gate_sync_offline_punches",{p_punches:batch.map(({id,employee_id,work_date,punch_type,punched_at,match_method,match_distance,offline_device_id,location_latitude,location_longitude,location_accuracy_m,location_city,location_uf,location_ibge_code,location_captured_at})=>({id,employee_id,work_date,punch_type,punched_at,match_method,match_distance,offline_device_id,location_latitude,location_longitude,location_accuracy_m,location_city,location_uf,location_ibge_code,location_captured_at}))});if(error)throw error;const results=Array.isArray(data)?data:(data&&data.results||[]);
  for(const item of results){if(item.status==="synced"||item.status==="already_synced"){await removeQueued(item.id);syncedAny=true}else{const current=batch.find(q=>q.id===item.id);if(current)await putQueued({...current,blocked:true,sync_error:item.message||"Conflito ao sincronizar"});if(item.status==="conflict"||item.status==="rejected")hasConflicts=true}}
 }
 await updatePendingCount();if(syncedAny)toast("Marcações offline sincronizadas.");if(hasConflicts)toast("Há marcações offline que precisam de conferência.",true);await renderOfflineQueueReview();
}
async function getDeviceLocation(){
 if(!navigator.geolocation)throw new Error("Este dispositivo não oferece geolocalização.");
 const position=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,timeout:15000,maximumAge:0}));
 const latitude=position.coords.latitude,longitude=position.coords.longitude,accuracy=position.coords.accuracy;
 if(!Number.isFinite(latitude)||latitude < -90||latitude > 90||!Number.isFinite(longitude)||longitude < -180||longitude > 180)throw new Error("As coordenadas recebidas são inválidas.");
 if(!Number.isFinite(accuracy)||accuracy<=0||accuracy>150)throw new Error("A precisão da localização está baixa (acima de 150 m). Vá para um local com melhor sinal e tente novamente.");
 const useNearbyCache=()=>{const saved=JSON.parse(localStorage.getItem("ponto-portaria-location")||"null");if(!saved?.city||!saved?.uf||!saved?.ibge||!Number.isFinite(saved.latitude)||!Number.isFinite(saved.longitude))return null;const rad=x=>x*Math.PI/180,dLat=rad(latitude-saved.latitude),dLon=rad(longitude-saved.longitude),a=Math.sin(dLat/2)**2+Math.cos(rad(saved.latitude))*Math.cos(rad(latitude))*Math.sin(dLon/2)**2,distance=6371000*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));return distance<=1500?{city:saved.city,uf:saved.uf,ibge:saved.ibge}:null};
 let city="",uf="",ibge="",usedCache=false;
 if(navigator.onLine){
  try{
   const response=await fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat="+encodeURIComponent(latitude)+"&lon="+encodeURIComponent(longitude)+"&zoom=10&addressdetails=1",{headers:{Accept:"application/json"},signal:AbortSignal.timeout(12000)});if(!response.ok)throw new Error("Consulta de município indisponível.");
   const data=await response.json(),address=data.address||{};city=address.city||address.town||address.municipality||address.village||address.county||"";uf=address["ISO3166-2-lvl4"]?.split("-").pop()||address.state_code||"";
   if(!uf&&address.state){const states={"Acre":"AC","Alagoas":"AL","Amapá":"AP","Amazonas":"AM","Bahia":"BA","Ceará":"CE","Distrito Federal":"DF","Espírito Santo":"ES","Goiás":"GO","Maranhão":"MA","Mato Grosso":"MT","Mato Grosso do Sul":"MS","Minas Gerais":"MG","Pará":"PA","Paraíba":"PB","Paraná":"PR","Pernambuco":"PE","Piauí":"PI","Rio de Janeiro":"RJ","Rio Grande do Norte":"RN","Rio Grande do Sul":"RS","Rondônia":"RO","Roraima":"RR","Santa Catarina":"SC","São Paulo":"SP","Sergipe":"SE","Tocantins":"TO"};uf=states[address.state]||""}
   if(!city||!uf)throw new Error("O serviço de geolocalização não identificou município e UF.");
   const ibgeResponse=await fetch("https://servicodados.ibge.gov.br/api/v1/localidades/municipios?nome="+encodeURIComponent(city),{signal:AbortSignal.timeout(12000)});if(!ibgeResponse.ok)throw new Error("Consulta de validação do IBGE indisponível.");
   const cities=await ibgeResponse.json(),match=cities.find(item=>item.nome?.toLocaleLowerCase("pt-BR")===city.toLocaleLowerCase("pt-BR")&&(item.microrregiao?.mesorregiao?.UF?.sigla===uf||item["regiao-imediata"]?.["regiao-intermediaria"]?.UF?.sigla===uf));if(!match)throw new Error("O município não foi confirmado na base do IBGE.");ibge=String(match.id).padStart(7,"0");
  }catch(error){const fallback=useNearbyCache();if(!fallback)throw new Error("Não foi possível consultar Nominatim/IBGE e não há localidade em cache compatível com este GPS. Tente novamente quando os serviços estiverem disponíveis.");({city,uf,ibge}=fallback);usedCache=true}
 }else{const fallback=useNearbyCache();if(!fallback)throw new Error("Sem internet e sem localidade validada a até 1,5 km deste terminal. Conecte-se para confirmar o município.");({city,uf,ibge}=fallback);usedCache=true}
 if(!city||!uf||!ibge)throw new Error("Não foi possível validar município, UF e código IBGE. A marcação ficará bloqueada até a localização ser confirmada.");
 return {latitude,longitude,accuracy,city,uf,ibge,capturedAt:new Date().toISOString(),locationSource:usedCache?"cache_validado_proximo":"consulta_online"};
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
function setMobileCameraView(view){
 const app=$("app");if(!app)return;
 app.classList.remove("mobile-camera-mode","mobile-manual-mode");
 if(!window.matchMedia("(max-width: 600px)").matches)return;
 if(view==="camera")app.classList.add("mobile-camera-mode");
 if(view==="manual")app.classList.add("mobile-manual-mode");
}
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
async function logout(){document.body.classList.remove("ponto-app-active");$("app").classList.remove("mobile-camera-mode","mobile-manual-mode");stopCamera();if(state.channel)await db.removeChannel(state.channel);await db.auth.signOut();state.user=null;$("app").classList.add("hidden");$("login").classList.remove("hidden")}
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
  await renderOfflineQueueReview();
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
  await renderOfflineQueueReview();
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
function renderRecent(){$("recentList").innerHTML=state.punches.filter(p=>p.work_date===today()||p.local_pending).slice().sort((a,b)=>new Date(b.punched_at)-new Date(a.punched_at)).map(p=>{const e=state.employees.find(x=>x.id===p.employee_id),step=PUNCH_FLOW.find(x=>x.type===p.punch_type),dateLabel=p.work_date!==today()?new Date(p.punched_at).toLocaleDateString("pt-BR",{timeZone:"America/Sao_Paulo"})+" · ":"";return '<div class="recent-item"><div><b>'+esc(e?.full_name||"Colaborador")+'</b><small>'+dateLabel+new Date(p.punched_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit",timeZone:"America/Sao_Paulo"})+(p.local_pending?(p.blocked?" · pendente: "+esc(p.sync_error||"conferência"):" · aguardando sincronização"):"")+'</small></div><span class="tag">'+esc(step?.label||p.punch_type)+'</span></div>'}).join("")||'<div class="empty">Nenhuma marcação registrada hoje.</div>'}
function subscribeRealtime(){if(state.channel)db.removeChannel(state.channel);state.channel=db.channel("portaria-punches-live").on("postgres_changes",{event:"*",schema:"public",table:"attendance_punches"},()=>loadData().catch(e=>console.error(e))).subscribe()}
async function loadFaceModels(){if(!window.faceapi)throw new Error("O módulo facial não carregou. Atualize a página.");if(state.models)return;await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL),faceapi.nets.faceLandmark68TinyNet.loadFromUri(FACE_MODEL_URL),faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODEL_URL)]);state.models=true}
async function startCamera(){if(state.stream||state.cameraStarting)return;if(!state.locationReady){message("Confirme a localização do dispositivo antes de iniciar a câmera.",true);return;}state.cameraStarting=true;try{message("Carregando reconhecimento facial…");await loadFaceModels();const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:"user",width:{ideal:640},height:{ideal:480}}});state.stream=stream;$("faceVideo").srcObject=stream;await $("faceVideo").play();$("cameraOverlay").classList.add("hidden");$("enableCamera").classList.add("hidden");message("Câmera ativa. Posicione o rosto e execute o desafio de vivacidade.");setMobileCameraView("camera");state.scanTimer=setInterval(scanFrame,1250);initPadObserver().catch(error=>{console.error("Inicialização da validação facial:",error);setPadObserverStatus("Não foi possível iniciar a validação facial. A conferência presencial é necessária.",true);})}catch(e){console.error(e);$("cameraOverlay").classList.remove("hidden");$("cameraOverlayText").textContent="Não foi possível iniciar a câmera";message(e.message||"Permita o acesso à câmera para iniciar o reconhecimento.",true);showFallback("Não foi possível abrir a câmera. O responsável pode fazer a conferência presencial.");$("enableCamera").classList.remove("hidden")}finally{state.cameraStarting=false}}
function stopCamera(){if(state.scanTimer)clearInterval(state.scanTimer);state.scanTimer=null;stopPadObserver();if(state.stream)state.stream.getTracks().forEach(t=>t.stop());state.stream=null;state.scanning=false}
async function scanFrame(){if(state.scanning||!state.stream||Date.now()<state.cooldownUntil||$("faceVideo").readyState<2)return;state.scanning=true;try{const faces=await faceapi.detectAllFaces($("faceVideo"),new faceapi.TinyFaceDetectorOptions({inputSize:320,scoreThreshold:.55})).withFaceLandmarks(true).withFaceDescriptors();const visualVideo=$("faceVideo");drawLivenessLandmarks({faceLandmarks:faces.length?[faces[0].landmarks.positions.map(p=>({x:p.x/(visualVideo.videoWidth||640),y:p.y/(visualVideo.videoHeight||480),z:0}))]:[]});if(!faces.length){if(state.awaitingFaceClear){state.faceClearFrames++;if(state.faceClearFrames>=3){state.awaitingFaceClear=false;state.faceClearFrames=0;state.padManualRequired=false;state.padRetryAwaitingFaceClear=false;state.pendingMatch=null;state.pendingCount=0;$("cameraOverlay").classList.add("hidden");$("cameraOverlayText").textContent="Aguardando próximo colaborador";message("Pronto. A próxima marcação será liberada quando o colaborador voltar.");}else message("Marcação registrada. Afaste-se da câmera para liberar a próxima etapa.");}else if(state.padRetryAwaitingFaceClear){state.faceClearFrames++;if(state.faceClearFrames>=3){state.padRetryAwaitingFaceClear=false;state.faceClearFrames=0;state.pendingMatch=null;state.pendingCount=0;const observer=state.padObserver;if(observer){observer.engine.reset();observer.lastResult=null;observer.challenge=null;observer.challengeDone=false;observer.blinkStarted=false;setLivenessChallengeUI("Novo desafio","Centralize o rosto para receber um novo desafio.",0,"Aguardando ação");setPadObserverStatus("Pronto para uma nova tentativa de validação.");}message("Falha anterior encerrada. Pode tentar novamente.");}else message("Afaste o rosto da câmera para reiniciar a tentativa de validação.");}else message("Aguardando um rosto no enquadramento.");return}if(state.awaitingFaceClear){state.faceClearFrames=0;message("Marcação registrada. Afaste-se completamente da câmera e volte para a próxima etapa.");return}if(state.padRetryAwaitingFaceClear){state.faceClearFrames=0;message("Afaste-se da câmera para reiniciar a tentativa de validação.");return}if(state.padManualRequired){message("Validação PAD exige conferência presencial. Conclua a confirmação manual.");return}if(faces.length>1){message("Mais de uma pessoa detectada. Aguarde ficar apenas uma pessoa.");return}if(!state.templates.length){showFallback("Nenhum colaborador possui as três fotos faciais cadastradas. O responsável deve conferir a identidade.");return}
const descriptor=faces[0].descriptor,perEmployee=new Map();for(const t of state.templates){const distance=faceapi.euclideanDistance(descriptor,new Float32Array(t.descriptor)),current=perEmployee.get(t.employee_id);if(!current||distance<current.distance)perEmployee.set(t.employee_id,{template:t,distance})}
const ranked=[...perEmployee.values()].sort((a,b)=>a.distance-b.distance),best=ranked[0],margin=ranked.length>1?ranked[1].distance-best.distance:1;
if(best&&best.distance<=.48&&margin>=.055){if(state.pendingMatch!==best.template.employee_id){state.pendingMatch=best.template.employee_id;state.pendingCount=0;if(state.padObserver){state.padObserver.engine.reset();state.padObserver.lastResult=null;state.padObserver.challenge=null;state.padObserver.challengeDone=false;state.padObserver.blinkStarted=false;setLivenessChallengeUI("Novo desafio","Identidade diferente detectada. Execute o novo desafio.",0,"Aguardando ação");}}state.pendingCount++;if(state.pendingCount<2){message("Rosto identificado. Confirmando…");return}const padDecision=getPadPunchDecision();if(padDecision==="pending"){message("Identidade reconhecida. Verificando vivacidade ("+(state.padObserver?.engine?.history?.length||0)+"/8 amostras)…");return}if(padDecision==="spoof"){state.padManualRequired=true;state.pendingMatch=null;state.pendingCount=0;showFallback("PAD detectou padrão compatível com apresentação não viva. Marcação automática rejeitada; faça conferência presencial antes de qualquer registro.");return}if(padDecision!=="live"){state.padRetryAwaitingFaceClear=true;state.faceClearFrames=0;state.pendingMatch=null;state.pendingCount=0;showFallback(padDecision==="unavailable"?"A validação de vivacidade está indisponível. Afaste-se da câmera para uma nova tentativa; se persistir, faça conferência presencial.":"A validação de vivacidade ficou inconclusiva. Afaste-se da câmera para reiniciar a tentativa; se persistir, faça conferência presencial.");return}state.pendingMatch=null;state.pendingCount=0;await registerPunch(best.template.employee_id,"face_match",best.distance);return}
state.pendingMatch=null;state.pendingCount=0;showFallback("Não foi possível confirmar automaticamente. O responsável deve conferir a identidade.");
}catch(e){console.error(e);if(String(e.message||"").toLowerCase().includes("5 minutos")||String(e.message||"").toLowerCase().includes("aguarde")){message(e.message,true);state.cooldownUntil=Date.now()+5000}else{message("Falha no reconhecimento. O responsável pode confirmar presencialmente.",true);showFallback("O reconhecimento apresentou uma falha. Faça a conferência presencial.")}}finally{state.scanning=false}}
function showFallback(text){$("fallbackReason").textContent=text;$("fallbackPanel").classList.remove("hidden");const isPhone=window.matchMedia("(max-width: 600px)").matches;if(isPhone){$("manualFallbackButton").classList.remove("hidden");setMobileCameraView("camera");}else setMobileCameraView("manual");message(text,true);state.cooldownUntil=Date.now()+4500}
async function registerPunch(employeeId,method,distance=null){
 const employee=state.employees.find(e=>e.id===employeeId);
 if(!employee)throw new Error("Colaborador não encontrado.");
 if(!state.locationReady)throw new Error("A localização do dispositivo é obrigatória antes de registrar o ponto.");
 const next=nextPunch(employeeId);
 if(!next){message(employee.full_name+" já concluiu as quatro marcações de hoje.");state.cooldownUntil=Date.now()+7000;return;}
 const date=today();
 const nowMs=Date.now();
 const tooSoon=(state.punches||[]).some(p=>p.employee_id===employeeId&&p.punched_at&&Math.abs(nowMs-new Date(p.punched_at).getTime())<5*60*1000);
 if(tooSoon)throw new Error("Aguarde completar 5 minutos entre uma marcação e outra.");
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
   if(error.code==="23514")throw new Error(error.message||"Aguarde completar 5 minutos entre uma marcação e outra.");
   const networkFailure=!navigator.onLine||!error.code||error.name==="TypeError"||/fetch|network|load failed/i.test(error.message||"");
   if(!networkFailure)throw error;
   await queueOfflinePunch(record);savedOffline=true;
  }else await loadData();
 }
 $("fallbackPanel").classList.add("hidden");$("fallbackForm").reset();$("manualFallbackButton").classList.add("hidden");setMobileCameraView("camera");
 message(next.label+" registrada: "+employee.full_name+(savedOffline?" · aguardando sincronização":""));
 $("cameraOverlay").classList.remove("hidden");$("cameraOverlayText").textContent=next.label+" registrada";
 state.cooldownUntil=Date.now()+2500;state.awaitingFaceClear=true;state.faceClearFrames=0;
 toast(savedOffline?next.label+" salva neste terminal. Sincronização pendente.":next.label+" registrada para "+employee.full_name+".");
}
async function confirmFallback(ev){ev.preventDefault();const employeeId=$("fallbackEmployee").value;if(!employeeId||!$("fallbackConfirm").checked)return;const b=$("fallbackSubmit");busy(b,true,"Confirmar e registrar ponto →");try{await registerPunch(employeeId,"manual_confirm",null)}catch(e){console.error(e);toast(e.message||"Não foi possível registrar o ponto.",true)}finally{busy(b,false,"Confirmar e registrar ponto →")}}
async function boot(){$("retryBlockedOffline")?.addEventListener("click",retryBlockedOfflineQueue);$("useDeviceLocation").addEventListener("click",async()=>{try{await useDeviceLocation();if(!state.stream)await startCamera();}catch(e){message(e.message||"Localização obrigatória não confirmada.",true);}});$("loginForm").addEventListener("submit",login);$("logout").addEventListener("click",logout);$("refresh").addEventListener("click",async()=>{try{if(navigator.onLine)await syncOfflineQueue();await loadData();}catch(e){toast(e.message,true)}});$("enableCamera").addEventListener("click",startCamera);$("fallbackForm").addEventListener("submit",confirmFallback);$("manualFallbackButton").addEventListener("click",()=>{if(window.matchMedia("(max-width: 600px)").matches){$("fallbackPanel").classList.remove("hidden");setMobileCameraView("manual");}});$("returnToCamera").addEventListener("click",()=>{$("fallbackPanel").classList.add("hidden");setMobileCameraView("camera");if(state.stream&&!state.padObserver&&!state.padInitializing){initPadObserver().catch(error=>{console.error("Nova tentativa de inicialização PAD:",error);setPadObserverStatus("Validação PAD continua indisponível. A conferência presencial é necessária.",true);});}message("Câmera ativa. Posicione o rosto para continuar.");});$("cameraOverlayText").textContent="Aguardando câmera";updateNetworkStatus();if("serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"}).catch(e=>console.warn("Cache offline indisponível:",e));window.addEventListener("online",async()=>{updateNetworkStatus();if(!state.user)return;try{await gateProfile(state.user);subscribeRealtime();await syncOfflineQueue();await loadData();}catch(e){console.warn("Reconexão pendente:",e);toast("Conexão voltou, mas a sessão precisa ser validada.",true);}});window.addEventListener("offline",updateNetworkStatus);const {data:{session}}=await db.auth.getSession();if(session){try{if(navigator.onLine)await start(session.user,await gateProfile(session.user));else{const cached=await readSnapshot(session.user.id);if(!cached)throw new Error("Conecte à internet uma vez para preparar este terminal para uso offline.");await start(session.user,cached.profile,true);}}catch(e){$("loginMessage").textContent=e.message||"Acesso não autorizado.";}}}
document.addEventListener("DOMContentLoaded",()=>boot().catch(e=>{console.error(e);toast("Falha ao iniciar a Portaria.",true)}));

/* Alternância de tema persistente: claro / escuro */
function initThemeSwitch(){document.documentElement.dataset.theme="light";}
document.addEventListener("DOMContentLoaded",initThemeSwitch);
