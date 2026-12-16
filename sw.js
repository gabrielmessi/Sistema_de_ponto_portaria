const CACHE_NAME="ponto-portaria-offline-v10";
const APP_FILES=["./","./index.html","./style.css?v=20261215-visual-refresh-1","./script.js?v=20261215-five-minute-1","./manifest.webmanifest"];
const EXTERNAL_FILES=[
"https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2",
"https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.js",
"https://cdn.jsdelivr.net/gh/cgarciagl/face-api.js@0.22.2/weights/tiny_face_detector_model-weights_manifest.json",
"https://cdn.jsdelivr.net/gh/cgarciagl/face-api.js@0.22.2/weights/tiny_face_detector_model-shard1",
"https://cdn.jsdelivr.net/gh/cgarciagl/face-api.js@0.22.2/weights/face_landmark_68_tiny_model-weights_manifest.json",
"https://cdn.jsdelivr.net/gh/cgarciagl/face-api.js@0.22.2/weights/face_landmark_68_tiny_model-shard1",
"https://cdn.jsdelivr.net/gh/cgarciagl/face-api.js@0.22.2/weights/face_recognition_model-weights_manifest.json",
"https://cdn.jsdelivr.net/gh/cgarciagl/face-api.js@0.22.2/weights/face_recognition_model-shard1",
"https://cdn.jsdelivr.net/gh/cgarciagl/face-api.js@0.22.2/weights/face_recognition_model-shard2"
];
self.addEventListener("install",event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE_NAME);await cache.addAll(APP_FILES);await Promise.allSettled(EXTERNAL_FILES.map(async url=>{const response=await fetch(url,{mode:"cors"});if(response.ok)await cache.put(url,response);}));await self.skipWaiting();})()));
self.addEventListener("activate",event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key!==CACHE_NAME)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener("fetch",event=>{
 const request=event.request;
 if(request.method!=="GET")return;
 const url=new URL(request.url);
 if(url.origin===self.location.origin){
  event.respondWith((async()=>{
   const cache=await caches.open(CACHE_NAME);
   try{const fresh=await fetch(request,{cache:"no-store"});if(fresh.ok){await cache.put(request,fresh.clone());return fresh;}}catch{}
   const cached=await cache.match(request,{ignoreSearch:true});
   if(cached)return cached;
   if(request.mode==="navigate")return(await cache.match("./index.html"))||Response.error();
   return Response.error();
  })());
  return;
 }
 if(url.hostname.includes("jsdelivr.net")){
  event.respondWith((async()=>{
   const cache=await caches.open(CACHE_NAME);
   const cached=await cache.match(request);
   if(cached)return cached;
   const response=await fetch(request);
   if(response.ok||response.type==="opaque")await cache.put(request,response.clone());
   return response;
  })());
 }
});