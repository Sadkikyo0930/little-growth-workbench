/* V6-only service worker. Does NOT read or mutate localStorage or other project versions. */
const VERSION='20261226-v6-aurora-garage-v52';
const PREFIX='little-growth-v6-pwa-';
const CORE=PREFIX+'core-'+VERSION;
const RUNTIME=PREFIX+'runtime-'+VERSION;
const ROOT=new URL(self.registration.scope);
// 第二轮的入口、课程框架和重连提示单独保留。语音和插图仍使用有数量限制的运行时缓存。
// 只收录随网页发布的静态文件，不缓存身份、成绩、试卷接口或答题结果。
const R2_FILES=[
 './round2/index.html','./round2/main.js','./round2/voice.js','./round2/globals.css',
 './round2/endpoint.mjs','./round2/entry.js','./round2/grades.mjs','./round2/icon.webp',
 './round2/room/class.html','./round2/room/class.js','./round2/room/course.css'
];
const R2_PATHS=new Set(R2_FILES.map(file=>new URL(file,ROOT).pathname));
// 两轮车库和家长入口共用这些模块。带版本号和不带版本号的请求都要更新同一份预缓存。
const GARAGE_FILES=[
 './round2/garage-v2.mjs','./round2/aurora-v1.mjs','./round2/fragments-v1.mjs',
 './r5/catalog.mjs','./r5/fragment-client.mjs','./r5/fragment-contract.mjs',
 './r5/fragment-reward.mjs','./r5/member-fragments.mjs'
];
const GARAGE_PATHS=new Set(GARAGE_FILES.map(file=>new URL(file,ROOT).pathname));
const CORE_FILES=[
...R2_FILES,
'./','./index.html','./manifest.webmanifest','./app-icon.svg',
'./weekly-paper-rules.js','./weekly-exam.js','./clean-art.js','./chinese-attempt.js','./course-attempt.js','./chinese-classroom.js','./family-auto-sync.js','./family-progress-merge.mjs','./pwa.js',
'./chinese-classroom.css','./v6-home-clean.jpg','./v6-assessment-clean.jpg','./family-grades.html',
'./growth_background.png','./english-classroom-fixed.html',
'./science-classroom.html','./math-calendar-preview.html','./attempt-history.js','./science-course-quiz.js','./science-labs.js',
'./english-monthly-assessment.html','./phonics-v4-original.html',
/* 四科月末测评（MONTHLY-80 / CLOSEOUT 2026-12-10）：入口 tab、中心页、原卷页与 80% 判定模块。
   必须与 index.html 里的 ?v= 同步升版，否则家庭设备会拿旧模块跑旧规则。 */
'./monthly-assessment.html','./monthly-assessment-hub.html','./monthly-assessment-core.js',
'./monthly-assessment-data.js','./november-subject-schedule.js','./v6-monthly-hub-entry.mjs','./monthly-80-gate.mjs',
/* 2026-12-14（`7683883662` / `7683947141` / `7683950865`）：月测入口移到「测评」页 + 锁定原因解释层。
   两者必须与 index.html / hub 的 ?v= 同步升版并进预缓存，否则已装设备跑旧入口或点了仍无解释。 */
'./monthly-lock-notice.mjs','./monthly-30day-lock.mjs',
/* 三科朗读（7606070744 授权增量）：语音桥 + 朗读模块必须在首屏缓存内，否则离线时按钮点了没声。 */
'./v6-voice.js','./v6-monthly-audio.js',
/* PLAN-A 7608613057：身份入口 + 月测同步适配器 + 补测真实题库（此前漏打包导致 404）。 */
'./v6-family-boot.js','./v6-family-identity.mjs','./r5/monthly-records-client.mjs','./r5/monthly-sync-prod.mjs','./r5/transport-registry.mjs','./r5/assessment-client.mjs',
/* 页面侧 RPC 接线（M80-NO-REPEAT-OWNER 7643389344）：三个测评页直接 <script type=module> 引用本模块，
   不进预缓存则离线 503、不在网络优先则已装设备永远跑旧版（旧版是回环专用身份，会恒 ISOLATED_BASE_REQUIRED）。 */
'./r5/assessment-page-rpc.mjs',
/* 页面统一会话入口（SUPERVISOR-RELEASE-FINAL 7670120270）：三科/英语/hub/首页 best 共用；
   不进预缓存则离线缺模块，`__V6_R5_AUTH__` 永远为空 → 交卷恒 NO_AUTH。 */
'./r5/page-auth.mjs',
'./r5/release-flags.js',
/* 月测成绩镜像（SUPERVISOR-1419 7646214181）：交卷后写本机月测键 / 首页读云端 best。
   由 assessment-page-rpc.mjs import，不进预缓存则离线缺模块。 */
'./r5/monthly-best-mirror.mjs',
/* 碎片车库：新页面与模块。缺文件由 Promise.allSettled 容忍，不会阻断安装。 */
'./assemble-center.html','./fragment-reward.html',
...GARAGE_FILES,
'./r5/config.mjs','./r5/identity.mjs','./r5/rdb-client.mjs','./r5/reward-hook.mjs','./r5/weekly-goal.mjs',
/* 成绩上传策略与本机补救：必须和 family-auto-sync.js 一起更新，不能落后一个版本。 */
'./r5/attempt-upload-policy.mjs','./r5/attempt-recovery.mjs','./r5/sync-health.mjs',
/* 完成态派生计划（设备通道调用既有 /child/complete-course 前的纯计算）：必须随桥接器一起更新。 */
'./r5/completion-derive.mjs',
'./assets/cars/frag_common_01-thumb.png','./assets/cars/frag_rare_01-thumb.png'
];
self.addEventListener('install',event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(CORE);
  await Promise.allSettled(CORE_FILES.map(async file=>{
   const url=new URL(file,ROOT);
   const response=await fetch(url,{cache:'reload'});
   if(response.ok)await cache.put(url,response);
  }));
  await self.skipWaiting();
 })());
});
self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
  const names=await caches.keys();
  await Promise.all(names.filter(name=>name.startsWith(PREFIX)&&name!==CORE&&name!==RUNTIME).map(name=>caches.delete(name)));
  await self.clients.claim();
 })());
});
const inScope=url=>url.origin===ROOT.origin&&url.pathname.startsWith(ROOT.pathname);
async function store(cacheName,request,response){
 if(!response||!response.ok||response.type==='opaque')return;
 const cache=await caches.open(cacheName);
 await cache.put(request,response.clone());
 if(cacheName===RUNTIME){
  const keys=await cache.keys();
  if(keys.length>120)await Promise.all(keys.slice(0,keys.length-120).map(k=>cache.delete(k)));
 }
}
async function navigation(req){
 const path=new URL(req.url).pathname;
 const key=new URL(path,ROOT.origin);
 try{
  const response=await fetch(req);
  if(response.ok){
   if(R2_PATHS.has(path))await store(CORE,key,response).catch(()=>{});
   else await store(CORE,key,response);
  }
  return response;
 }catch(e){
  const cached=await caches.match(key,{ignoreSearch:true});
  if(cached)return cached;
  if(path===ROOT.pathname||path===ROOT.pathname+'index.html'){
   const fallback=await caches.match(new URL('./index.html',ROOT));
   if(fallback)return fallback;
  }
  return new Response('当前离线且本页尚未缓存。请联网打开一次课程后再尝试。',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});
 }
}
self.addEventListener('fetch',event=>{
 const req=event.request,url=new URL(req.url);
 if(req.method!=='GET'||!inScope(url))return;
 if(url.pathname.startsWith(ROOT.pathname+'round2/')&&req.headers.has('range'))return;
 if(req.mode==='navigate'){
  event.respondWith(navigation(req));
  return;
 }
 // Lessons and the question bank must refresh before the next quiz, not
 // after serving an old cached script or iframe from the previous deployment.
 // Preserve cached versions only as offline fallbacks.
 const freshLesson = (url.pathname.startsWith(ROOT.pathname+'round2/') && /\.(?:css|m?js|html)$/.test(url.pathname))
   || url.pathname.endsWith('/attempt-history.js')
   || url.pathname.endsWith('/math-calendar-preview.html')
   || url.pathname.endsWith('/english-classroom-fixed.html')
   || url.pathname.endsWith('/science-course-quiz.js')
   || url.pathname.endsWith('/science-labs.js')
   || url.pathname.endsWith('/science-classroom.html')
   || url.pathname.endsWith('/weekly-paper-rules.js')
   || url.pathname.endsWith('/weekly-exam.js')
   || /\/chinese-day[\w-]*-preview\.html$/.test(url.pathname)
   || url.pathname.endsWith('/chinese-day2-day3-preview.html')
   || url.pathname.endsWith('/chinese-daily-questions.js')
   || url.pathname.endsWith('/chinese-classroom.js')
   || url.pathname.endsWith('/chinese-attempt.js')
   || url.pathname.endsWith('/course-attempt.js')
   || url.pathname.endsWith('/english-classroom.html')
   || url.pathname.endsWith('/english-monthly-assessment.html')
   || url.pathname.endsWith('/v6-voice.js')
   || url.pathname.endsWith('/poem-audio.js')
   || url.pathname.endsWith('/poem-speech-check.js');
 // Cloud sync code must not be stuck behind an old cache-first script.
 // 上传策略与补救模块同理：它们决定「这条成绩要不要传」，落后一个版本就会
 // 用旧规则把新的高分挡在外面。
 const freshSync = url.pathname.endsWith('/family-auto-sync.js')
   || url.pathname.endsWith('/family-progress-merge.mjs')
   || url.pathname.endsWith('/r5-bridge.js')
   || url.pathname.endsWith('/pwa.js')
   || url.pathname.endsWith('/r5-parent-check.html')
   || /\/r5\/(attempt-upload-policy|attempt-recovery|sync-health)\.mjs$/.test(url.pathname)
   || /\/r5\/(reward-hook|weekly-goal|assessment-client|monthly-sync-prod|assessment-page-rpc|monthly-best-mirror|page-auth)\.mjs$/.test(url.pathname);
 // 月末测评判定同理：80% 规则与「低分不覆盖高分」都在模块里，落后一版就会按旧阈值放行/拦截。
 // 导航本身（mode==='navigate'）已走 network-first，这里补的是被页面 import/引用的模块与 JSON。
 const freshMonthly = url.pathname.endsWith('/monthly-80-gate.mjs')
   || url.pathname.endsWith('/v6-monthly-hub-entry.mjs')
   || url.pathname.endsWith('/monthly-lock-notice.mjs')
   || url.pathname.endsWith('/monthly-30day-lock.mjs')
   || url.pathname.endsWith('/monthly-assessment-core.js')
   || url.pathname.endsWith('/monthly-assessment-data.js')
   || url.pathname.endsWith('/november-subject-schedule.js')
   || url.pathname.endsWith('/monthly-assessment.html')
   || url.pathname.endsWith('/monthly-assessment-hub.html');
 const freshGarage=GARAGE_PATHS.has(url.pathname);
 if(freshLesson || freshSync || freshMonthly || freshGarage){
  event.respondWith((async()=>{
   const key=new URL(url.pathname,ROOT.origin);
   try{const fresh=await fetch(req,{cache:'no-store'});if(fresh.ok){
    if(freshGarage || R2_PATHS.has(url.pathname))await store(CORE,key,fresh).catch(()=>{});
    else await store(RUNTIME,key,fresh);
    return fresh
   }}
   catch(e){}
   // 车库脚本只回退至本版预缓存，避免读取旧版的碎片名称和组装目录。
   return await caches.match(key,freshGarage?{cacheName:CORE}:{ignoreSearch:true}) || new Response('同步脚本离线不可用',{status:503});
  })());
  return;
 }
 event.respondWith((async()=>{
  const cacheKey=new URL(url.pathname,ROOT.origin);
  const cached=await caches.match(cacheKey,{ignoreSearch:true});
  const fetchAndCache=async()=>{
   const response=await fetch(req);
   if(response.ok){
    if(R2_PATHS.has(url.pathname))await store(CORE,cacheKey,response).catch(()=>{});
    else await store(RUNTIME,cacheKey,response);
   }
   return response;
  };
  if(cached){
   event.waitUntil(fetchAndCache().catch(()=>{}));
   return cached;
  }
  try{return await fetchAndCache()}
  catch(e){return new Response('离线资源尚未缓存',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})}
 })());
});
