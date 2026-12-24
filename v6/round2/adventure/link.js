// 无账号、无设备凭据、无独立存档。只有外层 V6 拥有提交权限。
function joinLesson(params){
 const id=params.get('lesson'),nonce=params.get('nonce'),i=keys.indexOf(id)
 const replay=params.get('replay')==='1',resume=replay?0:Number(params.get('step'))
 if(i<0||!nonce||!Number.isInteger(resume)||resume<0||resume>17)return
 const post=(type,fields={})=>parent.postMessage({source:'lesson',type,nonce,id,...fields},location.origin)
 const original=app.onclick
 let picks=[],waiting=null,timer,serial=0
 const visit=e=>{if(e)original(e)}
 const back=()=>{stop();post('home')}
 function award(){
  stop()
  const both=params.get('both')==='1'
  const n=day*2
  record.marks=Array.from({length:n},(_,i)=>i).concat(both?[n,n+1]:[i])
  const title=replay?'又练习了一遍！':both?'今天的两节课都学完啦！':'第一颗星到手！'
  const text=both?lessons[n+1][2]:index%2===0?lessons[index][2]:'还有一个任务，带上星星去找小伙伴吧！'
  const cont=()=>go(replay?'回到学堂':'去独立挑战','leave','flag')
  render(`<section class="award"><div class="post">${art(day)}<div class="burst"></div></div><article>${bulbs(true)}<h2>${title}</h2><p>${text}</p>${both&&day%5===4?go(day===29?'去看烟花':'点亮'+island(),'celebrate','lamp'):''}${cont()}${btn('home',ic('home')+'回学堂','link')}</article></section>`,'ending')
  readPage()
 }
 function finaleHere(){
  finale()
  const area=app.querySelector('article')
  area.querySelectorAll('button').forEach(b=>b.remove())
  const label=area.querySelector('strong')
  if(day===29&&label)label.textContent='30 个学习日 · 60 节课'
  area.insertAdjacentHTML('beforeend',go(replay?'回到学堂':'去独立挑战','leave','flag'))
  readPage()
 }
 function recordChoice(k){
  if(replay||st.ok||busy)return
  const c=st.card
  let value
  if(/^q\d$/.test(k)||/^spot\d$/.test(k))value=Number(k.slice(-1))
  else if(k==='count'&&st.taps)value=st.taps-1
  else if(k==='countWood')value=st.num
  else if(k==='checkQ'&&st.order.length===3)value=st.order.slice()
  else if(k==='placeCheck')value=Number(st.swap)
  else if(k==='cashPass')value=c.now
  else if(k==='verifyClock')value=c.now
  else if(k==='fruitDone')value=c.counts.slice()
  else if(/^digit\d$/.test(k))value=Number(k.slice(-1))-1
  if(value!==undefined)picks.push(value)
 }
 function send(){
  const w=waiting
  app.setAttribute('aria-busy','true')
  post('checkpoint',w.payload)
  clearTimeout(timer)
  timer=setTimeout(()=>{if(waiting===w)notice('正在保存，稍等一下。')},800)
 }
 function saveBefore(k,advance,afterSave){
  if(replay||(!advance&&!picks.length))return afterSave()
  waiting={payload:{token:++serial,step:st.step,picks:picks.slice(),advance},afterSave}
  send()
 }
 window.addEventListener('message',e=>{
  const m=e.data
  if(e.source!==parent||e.origin!==location.origin||!waiting||m?.source!=='v6'||m.id!==id||m.nonce!==nonce||m.token!==waiting.payload.token)return
  clearTimeout(timer);app.removeAttribute('aria-busy');$('#toast').className=''
  if(!m.saved){
   waiting.failed=true
   const box=document.createElement('section')
   box.className='connection'
   box.innerHTML='<div><h2>进度还没确认</h2><p>连上网，再点一次保存。回学堂会从上次保存的环节开始。</p>'+go('再试一次','resend')+btn('back','回学堂','link')+'</div>'
   app.appendChild(box)
   return
  }
  const then=waiting.afterSave
  waiting=null;picks=[]
  then()
 })
 app.onclick=e=>{
  const b=e.target.closest('[data-k]')
  if(!b||b.disabled)return
  const k=b.dataset.k
  if(waiting){
   if(waiting.failed&&k==='resend'){waiting.failed=false;app.querySelector('.connection')?.remove();send()}
   else if(waiting.failed&&k==='back'){waiting=null;back()}
   return
  }
  if(k==='home'){
   if(mode==='ending')return back()
   const lastRound=!(index<10&&st.step===1&&[0,2,5,6,7].includes(index))||st.r+1===(index===7?4:[2,6].includes(index)?3:engData().beats.length)
   return saveBefore(k,!!st.ok&&lastRound,back)
  }
  if(mode==='ending'){
   if(k==='leave'){stop();post(replay?'home':'complete')}
   if(k==='celebrate')finaleHere()
   return
  }
  if(busy&&k!=='repeat'&&k!=='mute')return
  if(k==='finish')return saveBefore(k,true,award)
  const nextRound=['beatNext','roundNext'].includes(k)&&st.r+1===(index===7?4:[2,6].includes(index)?3:engData().beats.length)
  if(nextRound||['windNext','next'].includes(k)||/^(guess|pred)\d$/.test(k))return saveBefore(k,true,()=>visit(e))
  recordChoice(k)
  visit(e)
  // Limit a transaction even on very long runs of retries. Restart only this segment after a partial save.
  if(picks.length>=80&&!st.ok)saveBefore(k,false,()=>{start(i,st.step);notice('已经保存，再试试这一小关。')})
 }
 mute=params.get('audio')==='off'
 start(i,resume)
 $('.lesson header [data-k=home]').setAttribute('aria-label','回学堂')
}
