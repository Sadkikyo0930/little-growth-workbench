// 第二轮首页的车库。只展示已绑定设备的云端快照，不在浏览器保存余额。
import {loadState,buildProgress,assembleVehicle} from '../r5/fragment-client.mjs?v=aurora3'
import {garageSnapshot,showAurora,AURORA_VEHICLE} from './aurora-v1.mjs?v=aurora3'
import {vehicleOf} from '../r5/catalog.mjs'
const markup=`
 <button type="button" class="garage-toggle" aria-expanded="false" aria-controls="garage-body">
  <span class="garage-top"><b>我的车库</b><span><span class="garage-action">补领与组装</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span></span>
  <span class="garage-list" aria-live="polite">正在查看碎片…</span>
  <span class="aurora-shuttle">
   <img src="../assets/cars/aurora-shuttle-v1.webp" width="96" height="64" alt="">
   <span class="aurora-title"><b>极光飞梭</b><small>等待同步</small><span class="aurora-track" aria-hidden="true" hidden><i></i></span></span>
   <span class="aurora-goal" aria-live="polite">目标 10 片</span>
  </span>
 </button>
 <div id="garage-body" hidden>
  <div class="garage-build"></div>
  <div class="garage-info"></div>
  <div class="garage-goal">每周有 5 天各达标两科，就能领 1 片学习徽章。</div>
  <div class="garage-check"><div><b id="r2Week"></b><p role="status" id="r2Status"></p></div>
   <button type="button" class="soft" id="r2Claim">核对补领</button></div>
 </div>
 <dialog class="garage-confirm" aria-labelledby="garage-question" aria-describedby="garage-cost">
  <h2 id="garage-question"></h2><p id="garage-cost"></p>
  <div class="group"><button type="button" class="soft" id="sheetCancel" autofocus>先不组装</button>
   <button type="button" id="sheetOk">确定组装</button></div>
 </dialog>`
function summary(r){
 if(r.status==='NOT_READY')return '开启第二轮后可核对奖励。'
 if(r.status==='INACTIVE')return '奖励暂未开启，已攒的碎片仍在车库。'
 const earned=[r.normal?'星星碎片 +'+r.normal:'',r.aurora===1?'极光飞梭碎片 +1':'',r.rare?'学习徽章碎片 +'+r.rare:''].filter(Boolean)
 const result=earned.length?'补领成功，'+earned.join('，')+'。':
  r.rolls?'已补抽 '+r.rolls+' 次，这次没有新碎片。':r.capped?'当天的星星碎片已拿满。':'已核对，没有漏领的碎片。'
 return result+(r.waiting?'徽章今日已达上限，已保留学习记录。':'')
}
export function mountGarage(root,{welcome}){
 const device=localStorage.getItem('r5_device'),family=localStorage.getItem('r5_family')
 const valid=()=>{
  const params=new URLSearchParams(location.search)
  return root.isConnected&&device&&localStorage.getItem('r5_device')===device&&
    localStorage.getItem('r5_family')===family&&!params.has('d')&&!params.has('family')
 }
 root.innerHTML=markup
 const get=s=>root.querySelector(s)
 const toggle=get('.garage-toggle'),list=get('.garage-list'),body=get('#garage-body'),build=get('.garage-build')
 const claim=get('#r2Claim'),status=get('#r2Status'),week=get('#r2Week'),info=get('.garage-info')
 const dialog=get('dialog'),ok=get('#sheetOk'),cancel=get('#sheetCancel')
 let pending=null,busy=false,seq=0,dirty=false
 const isOpen=()=>!body.hidden
 function clear(){
  ++seq
  status.textContent=''
  showAurora(get('.aurora-shuttle'),null)
  list.textContent='碎片未同步，点开重试'
  build.replaceChildren()
  info.textContent=''
  week.textContent=''
  if(dialog.open)dialog.close()
  pending=null
  dirty=true
 }
 function paint(snapshot){
  const state=garageSnapshot(snapshot)
  const cars=buildProgress(state),prog=state.program
  if(!cars.length||cars.some(car=>!car.rows.length||car.rows.some(r=>
    (!car.owned&&state.fragments[r.fragment_id]==null)||!Number.isSafeInteger(r.have)||r.have<0||
    !Number.isSafeInteger(r.need)||r.need<=0)))throw Error('CATALOG')
  showAurora(get('.aurora-shuttle'),state)
  list.replaceChildren()
  build.replaceChildren()
  for(const car of cars){
   const local=vehicleOf(car.vehicle_id),name=local?.name||car.name||'碎片赛车'
   const item=document.createElement('span')
   item.className='garage-car'+(car.tier==='rare'?' rare':'')
   item.innerHTML='<span class="garage-photo"></span><span class="garage-name"></span><span class="garage-count"></span><span class="garage-bar"><i></i></span><span class="garage-hint"></span>'
   if(local?.art?.thumb){
    const img=new Image()
    img.alt=''
    img.src='../'+local.art.thumb
    item.firstChild.append(img)
   }
   item.querySelector('.garage-name').textContent=name
   const count=item.querySelector('.garage-count')
   count.textContent=car.owned?'✓ 已合成':car.rows.map(r=>r.have+'/'+r.need+' 片').join(' · ')
   if(!car.owned)count.setAttribute('aria-label',car.rows.map(r=>r.name+' '+r.have+' 片'+(car.owned?'':'，需要 '+r.need+' 片')).join('，'))
   if(!car.owned&&car.rows.length===1){
    const id=car.rows[0].fragment_id
    const star=id===prog.common_fragment_id,medal=id===prog.rare_fragment_id
    if(star&&!list.querySelector('#wCommon'))count.id='wCommon'
    if(medal&&!list.querySelector('#wRare'))count.id='wRare'
    if(star||medal)count.insertAdjacentHTML('afterbegin',star?
     '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#ffc440" stroke="#a95809" d="M12 2 15 8.4 22 9.3 17 14.2 18.2 21 12 17.7 5.8 21 7 14.2 2 9.3 9 8.4Z"/></svg>':
     '<svg viewBox="0 0 24 24" aria-hidden="true"><path stroke="#5f4386" fill="#9773bf" d="M3 2h7l6 10H9zM14 2h7l-6 10H8z"/><circle cx="12" cy="15" r="7" stroke="#7c4a16" fill="#ffca57"/><circle cx="12" cy="15" r="4" stroke="#d98b1a"/></svg>')
   }
   item.querySelector('i').style.width=(car.owned?100:car.ratio*100)+'%'
   const hint=item.querySelector('.garage-hint')
   hint.textContent=car.owned?(car.rows[0].have?'保留 '+car.rows[0].have+' 片':'已入车库'):car.ready?'可以组装啦':'还差 '+car.missing+' 片'
   if(car.owned)item.dataset.owned=car.vehicle_id
   if(car.owned||car.ready)item.classList.add('ready')
   if(car.vehicle_id!==AURORA_VEHICLE)list.append(item)
   if(!car.ready||car.owned)continue
   const btn=document.createElement('button')
   btn.type='button'
   btn.dataset.assemble=car.vehicle_id
   btn.disabled=busy
   btn.textContent='组装「'+name+'」'
   btn.onclick=()=>{
    if(!valid()){clear();return}
    if(busy||pending||!btn.isConnected||dirty)return
    pending={id:car.vehicle_id,name,state}
    get('#garage-question').textContent='组装「'+name+'」吗？'
    get('#garage-cost').textContent='将使用 '+car.rows.map(r=>r.need+' 片'+r.name).join('、')+'。组装后，赛车永久加入车库，碎片不能退回。'
    dialog.showModal()
   }
   build.append(btn)
  }
  const {daily:d,pity_points:p}=state
  const extra=['今日掉落 '+d.normal+'/'+d.cap]
  if(prog.pity_target)extra.push('保底进度 '+p+'/'+prog.pity_target)
  if(prog.drop_percent_status==='active'&&Number.isFinite(prog.drop_percent))extra.push('掉落率 '+prog.drop_percent+'%')
  info.textContent=extra.join('　')
  dirty=false
 }
 function lock(value){
  busy=value
  claim.disabled=value
  for(const b of build.children)b.disabled=value||dirty
 }
 // 如果加载首页时就展开了车库，只采用最新一次读取的结果。
 async function refresh(){
  const ticket=++seq
  try{
   if(!valid())throw Error('DEVICE')
   const state=await loadState()
   if(ticket!==seq||!root.isConnected)return
   if(!valid())throw Error('DEVICE')
   paint(state)
  }catch(err){
   if(ticket!==seq||!root.isConnected)return
   if(!valid()||!list.children.length||err?.code==='DEVICE')clear()
   dirty=true
   for(const b of build.children)b.disabled=true
   status.textContent=(!valid()?'请重新打开已绑定的学习平台。':
    (list.children.length?'显示上次读取的进度。':'')+'暂时读不到最新碎片，请联网重试。')
  }
 }
 async function check(){
  if(busy||pending||!root.isConnected)return
  if(!valid()){clear();status.textContent='请重新打开已绑定的学习平台。';return}
  lock(true)
  try{
   if(!welcome){
    status.textContent='正在核对已达标的日卷…'
    const {checkFragments}=await import('./fragments-v1.mjs?v=aurora3')
    if(!valid())throw Error('DEVICE')
    const reward=await checkFragments(device)
    if(!valid())return
    week.textContent=reward.status==='OK'?(reward.week.claimed?'本周徽章已领取':'本周达标 '+reward.week.days+' / 5 天'):''
    status.textContent=summary(reward)
   }else status.textContent='开启第二轮后可核对学习奖励。'
  }catch{
   week.textContent=''
   status.textContent='暂未核对成功，联网后可再次补领。'
  }finally{
   if(root.isConnected)await refresh()
   lock(false)
  }
 }
 toggle.onclick=()=>{
  body.hidden=!body.hidden
  toggle.setAttribute('aria-expanded',String(isOpen()))
  get('.garage-action').textContent=isOpen()?'收起':'补领与组装'
  if(isOpen())check()
 }
 claim.onclick=check
 if(welcome)claim.textContent='刷新碎片'
 cancel.onclick=()=>dialog.close()
 dialog.oncancel=e=>{if(busy)e.preventDefault()}
 dialog.onclose=()=>{pending=null}
 ok.onclick=async()=>{
  if(!pending||busy||!dialog.open)return
  if(!valid()){clear();status.textContent='绑定已变化，请刷新后再试。';return}
  const {id,name,state}=pending
  lock(true)
  ok.disabled=cancel.disabled=true
  ok.textContent='组装中…'
  let text='暂未确认组装结果，请核对车库。'
  try{
   const r=await assembleVehicle(id,state)
   if(r.status==='ASSEMBLED')text='组装完成！「'+name+'」已加入车库。'
   else if(['ALREADY_OWNED','ALREADY_ASSEMBLED'].includes(r.status))text='这辆车已经在车库里啦。'
   else if(r.status==='INSUFFICIENT_FRAGMENTS')text='碎片还不够，继续攒一攒吧。'
  }catch{ /* 超时后只读取车库，绝不自动重发扣片请求。 */ }
  dialog.close()
  ok.disabled=cancel.disabled=false
  ok.textContent='确定组装'
  status.textContent=valid()?text:'请重新打开已绑定的学习平台。'
  await refresh()
  lock(false)
 }
 refresh()
 return {isOpen,reconnect:check,forget:clear}
}
