// 学习端车名与赛车端的云存档键不同。只合并服务器已确认的归属，不写本机余额。
export const AURORA_ITEM='frag_aurora_shuttle'
export const AURORA_NEED=10
const THUNDER='frag_car_common_01'
export function garageSnapshot(state){
 const owned={...state.owned}
 for(const [id,alias] of [[THUNDER,'frag_common'],['frag_car_rare_01','frag_rare']]){
  const grant=owned[id]||owned[alias]||state.save?.owned?.[id]||state.save?.owned?.[alias]
  if(grant)owned[id]=grant
 }
 return {...state,owned}
}

// 新车只看独立的碎片流水。没有任何流水时不能把读档失败当成零片。
export function auroraProgress(state){
 if(!state?.fragments||!state?.owned)return null
 const bag=state.fragments
 if(!state.owned[THUNDER]&&!Object.hasOwn(bag,AURORA_ITEM))return null
 if(!Object.hasOwn(bag,AURORA_ITEM)){
  return Number.isSafeInteger(bag.frag_common)&&bag.frag_common>=0?0:null
 }
 const value=bag[AURORA_ITEM]
 return Number.isSafeInteger(value)&&value>=0?value:null
}
export function showAurora(panel,state){
 const n=auroraProgress(state)
 const hint=panel.querySelector('small')
 const goal=panel.querySelector('.aurora-goal')
 const bar=panel.querySelector('.aurora-track')
 const valid=n!==null
 const waiting=state&&!state.owned?.[THUNDER]&&!Object.hasOwn(state.fragments||{},AURORA_ITEM)
 hint.textContent=valid?(n>=AURORA_NEED?'已集齐，等待开放组装':'还差 '+(AURORA_NEED-n)+' 片'):
  waiting?'新车预告':'等待同步'
 goal.textContent=valid?n+'/'+AURORA_NEED+' 片':'目标 '+AURORA_NEED+' 片'
 panel.classList.toggle('collected',valid&&n>=AURORA_NEED)
 bar.hidden=!valid
 bar.firstElementChild.style.width=(valid?Math.min(100,n*100/AURORA_NEED):0)+'%'
 return n
}
