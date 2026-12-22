// 设备绑定沿用 V6 配置。不从 URL、页面文字或本地成绩决定服务地址和资格。
import {R5_CONFIG} from '../r5/config.mjs'
const site=new URL(location.href),url=new URL(R5_CONFIG.base)
const test=site.protocol==='http:'&&site.hostname==='127.0.0.1'&&url.protocol==='http:'&&url.hostname===site.hostname
const live=site.origin==='https://sadkikyo0930.github.io'&&site.pathname.startsWith('/little-growth-workbench/v6/')&&url.protocol==='https:'&&!url.port&&/^[a-z0-9-]+\.service\.tcloudbase\.com$/.test(url.hostname)
if(!(test||live)||url.username||url.password||url.search||url.hash||!/^\/r5\/?$/.test(url.pathname))throw Error('R5_ENDPOINT')
export const endpoint=url.origin+'/r5/v1/child/round2'
export const racePath='/little-racing-v2/gate.html'


// 仅用来在断网时打开重连页面。它不是登录凭据，不能用于判分、开卷或申请赛车时间。
// 不多存一份设备令牌。换绑定、未开启第二轮或服务器拒绝时清除提示。
const hintKey='lion-r2-route-v1'
export async function routeHint(device,active){
 try{
  if(!device||device!==localStorage.getItem('r5_device'))return false
  if(active===false){localStorage.removeItem(hintKey);return false}
  if(active!==true&&!localStorage.getItem(hintKey))return false
  const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(hintKey+'|'+device))
  const tag=Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('')
  if(device!==localStorage.getItem('r5_device'))return false
  if(active===true)localStorage.setItem(hintKey,tag)
  return localStorage.getItem(hintKey)===tag
 }catch{return false}
}
