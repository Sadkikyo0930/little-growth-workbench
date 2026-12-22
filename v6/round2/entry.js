// 从当前设备向服务器核实轮次。只调整进入学堂的路径，绝不在本地决定成绩或赛车资格。
;(()=>{
 const root=document.getElementById('home')
 if(!root||document.getElementById('lion-r2-launch'))return
 const growth=document.getElementById('growth')
 const records=document.createElement('a')
 records.href='./round2/index.html#records'
 records.id='lion-r2-records'
 records.textContent='第二轮 · 看学习记录　›'
 records.style.cssText='display:block;padding:14px 18px;margin:10px 12px;border-radius:16px;font:700 16px system-ui;background:#e5f6ee;color:#145646;text-decoration:none'
 const link=document.createElement('a')
 link.href='./round2/index.html'
 link.id='lion-r2-launch'
 link.style.cssText='display:flex;align-items:center;gap:12px;margin:12px;padding:12px 16px;border-radius:18px;background:#e5f6ee;color:#145646;text-decoration:none;font:700 16px/1.55 system-ui;box-shadow:0 2px 5px #143f3a14'
 const selector='#goLearning,#goAssessment,[data-tab="assessment"],[data-art-tab="assessment"],#v6-monthly-hub-link'
 const readDevice=()=>{try{return localStorage.getItem('r5_device')||''}catch{return ''}}
 let activeDevice='',lastDevice='',generation=0,pending=null,queued=null,abort=null
 const afterLegacy=()=>queueMicrotask(labels)
 const originals=new Map()
 const reset=()=>{
  activeDevice=''
  link.remove()
  records.remove()
  root.removeAttribute('data-lion-round')
  for(const [el,attrs] of originals)for(const [k,v] of Object.entries(attrs)){
   if(v==null)el.removeAttribute(k)
   else el.setAttribute(k,v)
  }
  originals.clear()
 }
 function labels(){
  if(!activeDevice)return
  root.dataset.lionRound='2'
  for(const el of document.querySelectorAll(selector)){
   if(el.id==='v6-monthly-hub-link')continue
   if(!originals.has(el))originals.set(el,Object.fromEntries(['aria-disabled','aria-label','title'].map(k=>[k,el.getAttribute(k)])))
   const label=el.id==='goLearning'?'进入第二轮今日学习':'查看第二轮当天的学习与测评'
   el.removeAttribute('aria-disabled')
   el.setAttribute('aria-label',label)
   el.title=label
  }
 }
 function render(device,state,reconnect=false){
  if(!(state.active===true||state.ready===true)){reset();return}
  if(state.active!==true)reset()
  activeDevice=state.active===true?device:''
  link.innerHTML='<img alt="" width="46" height="46" src="./round2/icon.webp"><span style="flex:1">小狮子学堂 · 第二轮<br><small>'+(reconnect?'暂时连不上，点这里重试':activeDevice?'继续上课和答题':'第一轮已达标，等待家长确认')+'</small></span>进入 ›'
  if(!link.isConnected)root.prepend(link)
  if(reconnect)records.remove()
  else if(activeDevice&&!records.isConnected)growth?.prepend(records)
  labels()
 }
 function update(){
  const stamp=++generation,device=readDevice()
  abort?.abort()
  if(device!==lastDevice){reset();queued=null;lastDevice=device}
  if(!device){pending=null;return}
  labels()
  const controller=abort=new AbortController()
  const timer=setTimeout(()=>controller.abort(),5500)
  pending=(async()=>{
   let hint
   try{
    const {endpoint,routeHint}=await import('./endpoint.mjs')
    hint=routeHint
    if(stamp!==generation||device!==readDevice())return
    const res=await fetch(endpoint,{method:'POST',credentials:'omit',redirect:'error',cache:'no-store',signal:controller.signal,headers:{'x-r5-device':device,'content-type':'application/json'},body:JSON.stringify({op:'probe'})})
    const state=res.ok?await res.json():null
    if(stamp!==generation||device!==readDevice())return
    if(res.ok&&state&&typeof state.active==='boolean'&&typeof state.ready==='boolean'){
     if(hint)await hint(device,state.active)
     if(stamp===generation&&device===readDevice())render(device,state)
    }else if([401,403,404].includes(res.status)){
     reset()
     if(hint)await hint(device,false)
    }else throw Error('暂时无法确认轮次')
   }catch{
    // 本地标志仅决定去哪里重连。课堂会重新校验设备和进度，不在离线时出题。
    if(stamp===generation&&device===readDevice()&&(activeDevice===device||(hint&&await hint(device)))){
     if(stamp===generation&&device===readDevice())render(device,{active:true},true)
    }
   }finally{
    clearTimeout(timer)
    if(stamp===generation){
     pending=null
     const waiting=queued
     queued=null
     if(waiting&&device===readDevice()&&waiting.isConnected){
      if(activeDevice===device)location.assign(link.href)
      else waiting.click()
     }
    }
   }
  })()
 }
 // 旧周测在 document 捕获阶段会抢先开卷。仅在已换轮或等候确认时从 window 处理点击。
 window.addEventListener('click',e=>{
  const target=e.target?.closest?.(selector)
  if(!target)return
  const device=readDevice()
  if(device!==lastDevice)update()
  if(!device||(!activeDevice&&!pending))return
  e.preventDefault()
  e.stopImmediatePropagation()
  if(activeDevice===device)location.assign(link.href)
  else if(pending)queued=target
 },true)
 window.addEventListener('pageshow',e=>{if(e.persisted)update();afterLegacy()})
 document.addEventListener('DOMContentLoaded',afterLegacy,{once:true})
 window.addEventListener('pagehide',()=>{queued=null;abort?.abort();++generation;pending=null})
 document.addEventListener('visibilitychange',()=>{if(document.hidden)queued=null;else{update();afterLegacy()}})
 window.addEventListener('online',update)
 window.addEventListener('storage',e=>{if(e.key==='r5_device'||!e.key)update()})
 update()
})()
