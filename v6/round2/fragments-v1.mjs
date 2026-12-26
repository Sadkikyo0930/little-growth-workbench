// 只提交核对请求。已保存的达标试卷是补领依据，设备上不另存成绩、余额或发奖队列。
import {endpoint} from './endpoint.mjs'
export async function checkFragments(device) {
 const params=new URLSearchParams(location.search)
 if(params.has('d')||params.has('family')||!device||device!==localStorage.getItem('r5_device'))throw Error('DEVICE')
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),11000)
 try{
  const res=await fetch(endpoint,{method:'POST',redirect:'error',credentials:'omit',cache:'no-store',
   headers:{'content-type':'application/json','x-r5-device':device},signal:ctrl.signal,body:JSON.stringify({op:'fragments'})})
  const r=await res.json()
  if(device!==localStorage.getItem('r5_device'))throw Error('DEVICE')
  if(res.status===403&&r?.error==='NOT_READY')return {status:'NOT_READY'}
  if(!res.ok)throw Error('NET')
  if(r?.status==='INACTIVE')return r
  if(r?.status!=='OK'||(r.aurora!==undefined&&![0,1].includes(r.aurora))||![r.normal,r.rare,r.rolls,r.week?.days].every(n=>Number.isSafeInteger(n)&&n>=0)
   ||typeof r.week?.claimed!=='boolean'||r.normal>r.rolls||r.week.days>7)throw Error('RETRY')
  return r
 }finally{clearTimeout(timer)}
}
