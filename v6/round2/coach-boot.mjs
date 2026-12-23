import {style} from './coach-style.mjs'
import {normalise,validDay} from './coach-model.mjs'
import {install} from './coach-ui.mjs'
export {loadReport,mount}

const parent=m=>m?.token&&m.family_id&&['owner','parent'].includes(m.role)
async function loadReport(member,base,{previous=null,request=fetch,signal,batch=8}={}){
 if(!parent(member)||previous&&previous.family_id!==member.family_id)throw Error('PRIVATE')
 let data=previous&&previous.next?{...previous,items:previous.items.slice()}:null
 for(let i=0;i<batch;i++){
  const before=data?.next??null
  const reply=await request(base+'/rpc/r5_coach_report',{
   method:'POST',credentials:'omit',cache:'no-store',redirect:'error',signal,
   headers:{'content-type':'application/json',authorization:'Bearer '+member.token},
   body:JSON.stringify({p_family_id:member.family_id,p_before:before})
  })
  if(!reply.ok)throw Error([401,403].includes(reply.status)?'PRIVATE':reply.status===404?'NOT_READY':'NETWORK')
  const body=await reply.json()
  const r=Array.isArray(body)?body[0]:body
  if(!r||r.family_id!==member.family_id)throw Error('PRIVATE')
  if(!validDay(r.date)||!Array.isArray(r.items)||data&&data.date!==r.date)throw Error('CHANGED')
  if(r.next!=null&&(typeof r.next!=='string'||!r.next||before&&r.next>=before))throw Error('INVALID_CURSOR')
  if(!data)data={...r,items:[]}
  data.items.push(...r.items)
  data.next=r.next??null
  if(!r.next)break
 }
 return data
}
function mount(host,button,base,currentMember,verified) {
 const shadow=host.shadowRoot||host.attachShadow({mode:'open'})
 let seq=0,controller,clean,raw=null
 const styleNode=document.createElement('style')
 styleNode.textContent=style
 const container=document.createElement('div')
 shadow.replaceChildren(styleNode,container)
 function clear(){
  ++seq
  controller?.abort()
  clean?.()
  clean=null
  raw=null
  container.replaceChildren()
  host.hidden=true
  button.textContent='家长工作台'
 }
 function dispose(){
  clear()
  button.onclick=null
  button.hidden=true
  window.removeEventListener('r2-grades-reset',dispose)
  window.removeEventListener('pagehide',dispose)
  window.removeEventListener('storage',stored)
 }
 function stored(e){
  if(!e.key||/auth|login|identity|session|token|member|logout/i.test(e.key))clear()
 }
 function notice(text,retry=false){
  const box=document.createElement('div')
  box.className='sheet in'
  const message=document.createElement('p')
  message.setAttribute('role','status')
  message.textContent=text
  box.appendChild(message)
  if(retry){
   const again=document.createElement('button')
   again.type='button';again.className='link';again.textContent='重新读取'
   again.onclick=()=>open('refresh')
   box.appendChild(again)
  }
  const pad=document.createElement('div')
  pad.style.height='14px'
  box.appendChild(pad)
  container.replaceChildren(box)
 }
 async function open(command){
  const id=++seq
  controller?.abort()
  clean?.()
  clean=null
  if(command!=='older')raw=null
  const ctrl=controller=new AbortController()
  const timer=setTimeout(()=>ctrl.abort(),24000)
  host.hidden=false
  button.textContent='收起工作台'
  notice('正在读取家庭学习记录…')
  try{
   const m=await currentMember()
   if(id!==seq)return
   if(!parent(m)||m.family_id!==verified.family_id||!verified.uid||m.uid!==verified.uid)throw Error('PRIVATE')
   const next=await loadReport(m,base,{previous:raw,signal:ctrl.signal})
   if(id!==seq||ctrl.signal.aborted){if(id===seq)throw Error('NETWORK');return}
   const model=normalise(next)
   raw=next
   clean=install(container,model,false,open)
   host.scrollIntoView({block:'start'})
  }catch(e){
   if(id!==seq)return
   raw=null
   notice(({PRIVATE:'请重新确认家长身份。',NOT_READY:'工作台尚未启用，原有成绩单仍可查看。',CHANGED:'数据日期有变化，请刷新后查看。'})[e.message]||'暂时没有读到工作台数据，请联网后再试。原有成绩单仍可查看。',true)
  }finally{clearTimeout(timer)}
 }
 window.addEventListener('r2-grades-reset',dispose)
 window.addEventListener('pagehide',dispose)
 window.addEventListener('storage',stored)
 button.onclick=()=>host.hidden?open('refresh'):clear()
 button.hidden=false
 return dispose
}

