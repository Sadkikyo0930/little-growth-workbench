// 学习端车名与赛车端的云存档键不同。只合并服务器已确认的归属，不写本机余额。
export const AURORA_ITEM='frag_aurora_shuttle'
export const AURORA_NEED=10
export const AURORA_VEHICLE='frag_car_aurora_01'
const AURORA_RACE='frag_aurora'
const THUNDER='frag_car_common_01'
export function garageSnapshot(state){
 const owned={...state.owned}
 for(const [id,alias] of [[THUNDER,'frag_common'],['frag_car_rare_01','frag_rare'],[AURORA_VEHICLE,AURORA_RACE]]){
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
// 只信任本次设备 / 家长快照中的唯一配方。旧目录、预告或读档失败时仍可查看进度。
export function auroraRecipe(state){
 const program=state?.mode==='member'?state.raw?.program:state?.raw?.fragment_program
 if(!program||program!==state.program||program.catalog_only||!Array.isArray(program.vehicles))return null
 const bag=state.fragments
 if(!Number.isSafeInteger(bag?.[AURORA_ITEM])||bag[AURORA_ITEM]<0)return null
 const entries=program.vehicles.filter(isAuroraEntry)
 if(entries.length!==1)return null
 const v=entries[0]
 return v.vehicle_id===AURORA_VEHICLE&&v.drivable===true&&v.placeholder===false&&
  v.active!==false&&v.enabled!==false&&v.assemblable!==false&&(!v.status||v.status==='active')&&
  Object.keys(v.cost||{}).length===1&&v.cost[AURORA_ITEM]===AURORA_NEED?v:null
}
function isAuroraEntry(v){
 return v?.vehicle_id===AURORA_VEHICLE||v?.vehicle_id===AURORA_RACE||Object.hasOwn(v?.cost||{},AURORA_ITEM)
}
export function garageVehicles(state){
 const recipe=auroraRecipe(state)
 return (state.program?.vehicles||[]).filter(v=>v&&(v===recipe||!isAuroraEntry(v)))
}
export function canAssembleAurora(state){
 return !!auroraRecipe(state)&&!garageSnapshot(state).owned[AURORA_VEHICLE]&&auroraProgress(state)>=AURORA_NEED
}
export function showAurora(panel,state){
 const n=auroraProgress(state)
 const hint=panel.querySelector('small')
 const goal=panel.querySelector('.aurora-goal')
 const bar=panel.querySelector('.aurora-track')
 const owned=!!state?.owned?.[AURORA_VEHICLE]
 const valid=n!==null&&!owned
 const waiting=state&&!state.owned?.[THUNDER]&&!Object.hasOwn(state.fragments||{},AURORA_ITEM)
 hint.textContent=owned?(n?'保留 '+n+' 片':'已入车库'):valid?(n>=AURORA_NEED?(canAssembleAurora(state)?'可以组装啦':'已集齐，等待开放组装'):'还差 '+(AURORA_NEED-n)+' 片'):
  waiting?'新车预告':'等待同步'
 goal.textContent=owned?'✓ 已合成':valid?n+'/'+AURORA_NEED+' 片':'目标 '+AURORA_NEED+' 片'
 panel.classList.toggle('collected',owned||valid&&n>=AURORA_NEED)
 bar.hidden=!valid
 bar.firstElementChild.style.width=(valid?Math.min(100,n*100/AURORA_NEED):0)+'%'
 return owned?null:n
}
