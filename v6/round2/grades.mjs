const slot=document.getElementById('lion-r2-report')
let generation=0, current
export function clearRound2(){
 generation++
 current?.abort()
 slot.replaceChildren()
 slot.hidden=true
}
window.addEventListener('pagehide',clearRound2)
window.addEventListener('r2-grades-reset',clearRound2)
function tag(root,name,text,cls){
 const node=document.createElement(name)
 if(cls)node.className=cls
 if(text!=null)node.textContent=text
 root.append(node);return node
}
const kinds={daily:'两科挑战',rest:'无任务日',weekly:'四科周测',final:'综合测评'}
export async function loadRound2(member,base){
 if(!member?.family_id||!member.token||!['parent','owner'].includes(member.role))return
 const id=generation
 let page=null,list,more,waiting=false
 async function next(){
  if(waiting||id!==generation)return
  waiting=true
  if(more)more.disabled=true
  const controller=current=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),12000)
  try{
   const res=await fetch(base+'/rpc/r5_r2_parent_report',{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal,
    headers:{authorization:'Bearer '+member.token,'content-type':'application/json'},
    body:JSON.stringify({p_family_id:member.family_id,p_before:page})})
   if(id!==generation)return
   if(res.status===404&&page===null)return
   if(!res.ok)throw Error('R2_GRADES')
   const raw=await res.json()
   if(id!==generation)return
   const state=Array.isArray(raw)?raw[0]:raw
   if(!state?.active){
    if(!state?.ready){clearRound2();return}
    slot.replaceChildren()
    slot.hidden=false
    tag(slot,'h2','第一轮已达标')
    tag(slot,'p','四科综合测评都达到了 80%。开启第二轮后，所有已绑定设备一起进入第 1 个学习日，第一轮成绩和赛车存档保留。','r2-state')
    const launch=tag(slot,'button','开启第二轮','r2-more')
    launch.type='button'
    const info=tag(slot,'p','','r2-meta')
    launch.onclick=async()=>{
     if(id!==generation||launch.disabled||!window.confirm('确定让全家设备一起开始第二轮吗？第一轮成绩保留。'))return
     launch.disabled=true
     info.textContent='正在核对第一轮成绩…'
     const ctrl=current=new AbortController()
     const timer=setTimeout(()=>ctrl.abort(),15000)
     try{
      const start=await fetch(base+'/rpc/r5_r2_parent_begin',{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',signal:ctrl.signal,
       headers:{authorization:'Bearer '+member.token,'content-type':'application/json'},
       body:JSON.stringify({p_family_id:member.family_id})})
      const data=await start.json()
      if(id!==generation)return
      if(!start.ok||!(Array.isArray(data)?data[0]:data)?.active)throw Error()
      slot.replaceChildren()
      tag(slot,'h2','第二轮已开启')
      tag(slot,'p','在已绑定的设备上重新打开工作台，就能继续学习。')
      tag(slot,'a','返回工作台').href='./index.html'
     }catch{
      if(id===generation){info.textContent='未能确认开启结果，请刷新成绩单查看。';launch.disabled=false}
     }finally{clearTimeout(timer)}
    }
    return
   }
   if(!Array.isArray(state.items))throw Error('R2_GRADES')
   if(!list){
    slot.replaceChildren()
    slot.hidden=false
    tag(slot,'h2','小狮子学堂 · 第二轮')
    tag(slot,'p','已完成 '+state.completed+' / 30 个学习日','r2-count')
    const line=state.mode==='rest'?'休息日，可用当天剩余时间':(kinds[state.mode]||'今日学习')+' · '+(state.passed?'已达标':state.locked?'本日未通过，机会已用完':'待达标')
    tag(slot,'p',line,'r2-state')
    tag(slot,'p','按交卷时间从新到旧排列，未达标的每一次也保留。周测补考只列本次作答的科目，已通过的科目保留。','r2-meta')
    list=tag(slot,'div',null,'r2-items')
    if(!state.items.length)tag(list,'p','还没有交卷记录。')
    more=tag(slot,'button','查看更早的成绩','r2-more');more.type='button';more.onclick=next
   }
   for(const item of state.items){
    const row=tag(list,'div',null,'r2-item')
    const title=tag(row,'div',null,'r2-line')
    tag(title,'strong',item.label)
    tag(title,'span',item.right+' / '+item.total+(item.passed?'　通过':'　未通过'),item.passed?'r2-yes':'r2-no')
    let text=item.date+'　正确率 '+Number((item.right*100/item.total).toFixed(1))+'%'
    tag(row,'div',text,'r2-meta')
    if(item.key==='w'){
     const labels={c:'语文',m:'数学',e:'英语',s:'科学'}
     tag(row,'div',Object.keys(labels).filter(k=>item.scores?.[k]).map(k=>labels[k]+' '+(item.scores?.[k]?.right??'—')+'/6').join('　'),'r2-scores')
    }
   }
   page=state.next;more.hidden=page==null;more.textContent='查看更早的成绩'
  }catch{
   if(id!==generation)return
   if(!more){slot.hidden=false;slot.replaceChildren();tag(slot,'p','第二轮成绩暂时没能读到。');more=tag(slot,'button','再试一次','r2-more');more.type='button';more.onclick=next}
   else more.textContent='重新读取'
  }finally{
   clearTimeout(timeout);waiting=false
   if(more)more.disabled=false
  }
 }
 await next()
}
