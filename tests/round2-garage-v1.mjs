// 在项目根目录运行 node tests/round2-garage-v1.mjs。使用 Playwright Chromium，拦截所有请求，仅用模拟存档。
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {FRAGMENT_PROGRAM} from '../v6/r5/catalog.mjs'
const {chromium}=createRequire(import.meta.url)('playwright')
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
try{
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'})
 const origin='http://127.0.0.1:43567',base=origin+'/v6/',home=base+'round2/index.html',garage=base+'assemble-center.html'
 const calls=[],errors=[],device='mock-device'
 const [normal,rare]=FRAGMENT_PROGRAM.vehicles
 const pieces={frag_common:11,frag_scholar:1},owned={}
 let mode='daily',gate=false,locked=false,caseId='ok',day=1
 function lesson(key,title,focus){
  return {key,title,stage:gate?'pass':locked?'locked':'teach',lesson:{id:key+'1',sub:key,n:1,focus},tries:[],total:10,passed:gate,locked,index:0,count:0}
 }
 function state(){
  if(mode==='welcome')return {welcome:true,ready:true}
  const entries=mode==='daily'?[lesson('c','山里的小路','读一读，认一认'),lesson('m','苹果分一分','把苹果分成两份')]:
   (mode==='weekly'?['w']:['c','m','e','s']).map(k=>({key:k,title:'测评',stage:'exam',tries:[],total:k==='w'?24:20,index:0}))
  return {mode,gate,locked,day,completed:day-1,date:'2026-12-25',week:1,entries,poems:[],reviewTotal:0,history:[],prior:{best:{}},revision:1}
 }
 await ctx.addInitScript(d=>{localStorage.setItem('r5_device',d);localStorage.setItem('r5_family','mock-family')},device)
 await ctx.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname
  if(url.origin!==origin){errors.push('Unexpected network origin');return route.abort()}
  if(path.startsWith('/v6/')){
   if(caseId==='missingModule'&&path.endsWith('/fragment-client.mjs'))return route.abort()
   if(path==='/v6/round2/room/class.html')return route.fulfill({contentType:'text/html',body:'<h1>Mock classroom</h1>'})
   if(path==='/v6/r5/config.mjs')return route.fulfill({contentType:'text/javascript',body:"export const R5_CONFIG={base:location.origin+'/r5',familyId:'mock-family'};export const isDebug=()=>false"})
   const file=new URL('..'+path,import.meta.url)
   const body=await readFile(file)
   const type={js:'text/javascript',mjs:'text/javascript',css:'text/css',webp:'image/webp',png:'image/png',html:'text/html'}[path.split('.').pop()]
   return route.fulfill({body,contentType:type})
  }
  if(path==='/favicon.ico')return route.fulfill({status:204})
  calls.push(path)
  if(req.headers()['x-r5-device']!==device)errors.push('Wrong device')
  if(path==='/r5/v1/child/round2'){
   const {op}=req.postDataJSON()
   if(op==='fragments'){
    assert.deepEqual(req.postDataJSON(),{op})
    if(caseId==='down'||caseId==='noRewards')return route.abort()
    return route.fulfill({json:{status:'OK',normal:0,rare:0,rolls:0,week:{days:2,claimed:false}}})
   }
   if(!['read','history'].includes(op))errors.push('Unexpected learning action '+op)
   return route.fulfill({json:state()})
  }
  if(path==='/r5/v1/racing/fragment/pending-list')return route.fulfill({json:{status:'OK'}})
  if(path==='/r5/v1/racing/save/get'){
   if(caseId==='down')return route.abort()
   if(caseId==='empty')return route.fulfill({json:{status:'OK',fragment_program:FRAGMENT_PROGRAM,fragment:{fragments:{},owned}}})
   if(caseId==='broken')return route.fulfill({json:{status:'OK'}})
   const fragment_program=caseId==='noCatalog'?null:FRAGMENT_PROGRAM
   return route.fulfill({json:{status:'OK',fragment_program,fragment:{fragments:pieces,owned}}})
  }
  errors.push('Unexpected endpoint '+path);return route.abort()
 })
 const page=await ctx.newPage()
 page.setDefaultTimeout(4000)
 page.on('pageerror',e=>errors.push(e.message))
 const link=page.getByRole('button',{name:/我的车库/})
 const warnings=[]
 page.on('console',m=>{if(['error','warning'].includes(m.type())&&caseId==='ok')warnings.push(m.text())})
 const paths=[]
 page.on('framenavigated',f=>{if(f===page.mainFrame())paths.push(f.url())})
 const check=async label=>{
  await page.locator('.garage').getByText(label,{exact:false}).first().waitFor()
  assert.equal(await link.count(),1)
  assert.equal(await page.locator('a[href*="assemble-center"]').count(),0)
  assert(await link.evaluate(a=>a.getBoundingClientRect().bottom<innerHeight && a.offsetHeight>=44 && a.scrollWidth<=a.clientWidth && document.documentElement.scrollWidth<=innerWidth))
 }
 const inspect=async id=>{
  if(process.env.PREVIEW_DIR)await page.screenshot({path:process.env.PREVIEW_DIR+'/'+id+'.png'})
 }
 await page.goto(home)
 await check('还差 1 片')
 assert.equal(await page.title(),'小狮子学堂 · 第二轮')
 assert.equal(page.url(),home)
 assert.match(await link.innerText(),/雷霆破晓\s+11\/12 片/)
 assert.match(await link.innerText(),/秋名疾影\s+1\/8 片/)
 assert.equal(await link.getAttribute('aria-expanded'),'false')
 assert.equal(await link.locator('img').count(),3)
 const preview=page.locator('.aurora-shuttle')
 const checkPreview=async()=>{
  await preview.waitFor()
  assert.equal(await preview.count(),1)
  assert.match(await preview.innerText(),/极光飞梭[\s\S]*10\s*片/)
  assert.equal(await preview.locator('button,[data-assemble]').count(),0)
  await page.waitForFunction(()=>document.querySelector('.aurora-shuttle img')?.naturalWidth>0)
  assert(await preview.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.getBoundingClientRect().right<=innerWidth))
 }
 await checkPreview()
 await page.waitForFunction(()=>[...document.querySelectorAll('.garage img')].every(i=>i.naturalWidth>0))
 await inspect('home')
 for(const [width,height] of [[320,568],[375,667],[430,932],[768,1024],[1024,768],[1366,900]]){
  await page.setViewportSize({width,height});await check('还差 1 片');await checkPreview()
  if([320,768,1366].includes(width))await inspect('home'+width)
 }
 await page.setViewportSize({width:390,height:844})
 assert.equal(await page.locator('.ticket button').count(),0)
 assert.deepEqual(calls,['/r5/v1/child/round2','/r5/v1/racing/save/get'])
 await preview.click()
 await page.locator('#garage-body').waitFor()
 assert.equal(await link.getAttribute('aria-expanded'),'true')
 assert.equal(page.url(),home)
 assert.equal(await page.locator('iframe').count(),0)
 assert.equal(await page.locator('.lessons .card').count(),2)
 assert.match(await page.locator('#wCommon').innerText(),/11\s*\/\s*12/)
 assert.match(await page.locator('#wRare').innerText(),/1\s*\/\s*8/)
 await page.getByText('本周达标 2 / 5 天').waitFor()
 await page.locator('#r2Claim:enabled').waitFor()
 await checkPreview()
 assert.equal(await page.locator('[data-assemble]').count(),0)
 await inspect('garage')
 caseId='noRewards'
 await page.locator('#r2Claim').click()
 await page.getByText('暂未核对成功',{exact:false}).waitFor()
 assert.match(await page.locator('#wCommon').innerText(),/11\s*\/\s*12/)
 caseId='ok'
 await page.locator('#r2Claim:enabled').waitFor()
 await page.evaluate(()=>window.dispatchEvent(new Event('online')))
 await page.getByText('已核对，没有漏领的碎片。').waitFor()
 await page.locator('#r2Claim:enabled').waitFor()
 console.log('PASS 补领断网仍保留原余额，重连自动核对')
 pieces.frag_common=12
 await page.locator('#r2Claim').click()
 await check('可以组装啦')
 await page.locator('#r2Claim:enabled').waitFor()
 await checkPreview()
 assert.equal(await page.locator('[data-assemble]').count(),1)
 await inspect('ready')
 await page.locator('[data-assemble="'+normal.vehicle_id+'"]').click()
 await page.locator('dialog[open]').waitFor()
 await page.getByText('将使用 12 片星星碎片',{exact:false}).waitFor()
 await inspect('confirm')
 await page.locator('#sheetCancel').click()
 assert.equal(await page.locator('dialog[open]').count(),0)
 assert.equal(calls.includes('/r5/v1/racing/fragment/assemble'),false)
 assert.deepEqual(paths,[home])
 console.log('PASS 手机和平板布局、碎片差额、往返更新、组装需确认')
 owned[normal.vehicle_id]=true;pieces.frag_common=0;pieces.frag_scholar=7
 await page.locator('#r2Claim').click()
 await check('还差 1 片')
 await page.locator('#r2Claim:enabled').waitFor()
 await link.click()
 assert.equal(await link.getAttribute('aria-expanded'),'false')
 assert.equal(await page.locator('#garage-body').isVisible(),false)
 assert.deepEqual(paths,[home])
 assert.match(await link.innerText(),/秋名疾影\s+7\/8 片/)
 await page.getByRole('button',{name:'学习记录'}).click()
 await page.getByRole('button',{name:'回首页'}).click();await check('还差 1 片')
 owned[rare.vehicle_id]=true
 await page.getByRole('button',{name:'刷新进度'}).click();await page.locator('.garage-car[data-owned]').nth(1).waitFor()
 assert.equal(await link.getByText('已合成',{exact:false}).count(),2)
 await checkPreview();await inspect('owned')
 // 旧车从赛车端同步归属。即使有星星结余，新车也只读自己的余额。
 delete owned[normal.vehicle_id];owned.frag_common={source:'fragment-assembly'}
 delete owned[rare.vehicle_id];pieces.frag_common=1;pieces.frag_scholar=2
 const acquired=page.locator('[data-owned="'+normal.vehicle_id+'"]')
 for(const [n,width] of [[0,390],[0,320],[0,768],[1,390],[9,320],[10,390],[11,390]]){
  await page.setViewportSize({width,height:width===320?568:844})
  if(n)pieces.frag_aurora_shuttle=n
  await page.goto(home)
  await acquired.waitFor()
  assert.match(await acquired.innerText(),/已合成/)
  assert.match(await acquired.innerText(),/保留 1 片/)
  assert.equal(await page.locator('#wRare').innerText(),'2/8 片')
  await checkPreview()
  assert.equal(await page.locator('.aurora-goal').innerText(),n+'/10 片')
  assert.equal(await page.locator('.aurora-track i').evaluate(x=>x.style.width),Math.min(100,n*10)+'%')
  if(n>=10)assert.match(await preview.innerText(),/已集齐/)
  assert.equal(await page.locator('[data-assemble]').count(),0)
  await inspect('aurora-'+width+'-'+n)
 }
 console.log('PASS 游戏端已合成，旧星星余额保留，极光飞梭从 0 到 10 片独立计数，不自动扣片')
 delete pieces.frag_aurora_shuttle
 delete owned.frag_common
 owned[normal.vehicle_id]=true
 delete owned[rare.vehicle_id];pieces.frag_scholar=0
 for(const setup of [['daily',false,true],['daily',true,false],['weekly',false,false],['final',false,false]]){
  ;[mode,gate,locked]=setup
  day=30
  await page.goto(home);await check('还差 8 片')
  assert.equal(await page.locator('.ticket button').count(),gate?1:0)
 }
 console.log('PASS 跳过已拥有车辆、学习记录、刷新、全组装、零片、锁定、达标、周测、综合测评')
 mode='welcome'
 await page.goto(home);await check('还差 8 片')
 await page.getByText('前往家长成绩单').waitFor()
 assert.equal(await page.locator('.lessons,.ticket').count(),0)
 await link.click()
 await page.getByRole('button',{name:'刷新碎片'}).waitFor()
 await inspect('welcome')
 assert.equal(page.url(),home)
 mode='daily'
 for(caseId of ['down','broken','empty','noCatalog','missingModule']){
  await page.goto(home);await check('碎片未同步，点开重试')
  assert.equal(await page.getByText('开始上课').count(),2)
  const balances=link.locator('.garage-list')
  assert.doesNotMatch(await (await balances.count()?balances:link).innerText(),/还差|0 片|组装好/)
  if(caseId==='down'){
   await page.getByText('开始上课').first().click()
   await page.locator('#classroom').waitFor()
   assert.match(await page.locator('#classroom').getAttribute('src'),/room\/class.html\?lesson=c1/)
   await page.goto(home)
  }
  await link.click()
  assert.equal(page.url(),home)
  if(caseId==='noCatalog')await page.getByText('暂时读不到最新碎片',{exact:false}).waitFor()
 }
 caseId='ok'
 await page.goto(garage+'?from=round2')
 assert.equal(await page.locator('#backLink').evaluate(a=>a.href),home)
 await checkPreview()
 await page.goto(garage+'?d=mock-device')
 await checkPreview()
 await page.locator('#pending .car').first().waitFor()
 await page.locator('#done').getByText('✓ 已合成').waitFor()
 assert.equal(await page.locator('.aurora-goal').innerText(),'0/10 片')
 await inspect('legacy')
 assert.equal(await page.locator('#pending [data-assemble]').count(),0)
 assert.equal(await page.locator('#backLink').evaluate(a=>a.href),base+'index.html?d=mock-device')
 assert.equal(await page.locator('#r2Rewards').isVisible(),false)
 await page.goto(garage+'?from=https://example.invalid/')
 assert.equal(await page.locator('#backLink').evaluate(a=>a.href),base+'index.html')
 await page.goto(home+'?d=ignored')
 await check('碎片未同步，点开重试')
 assert.deepEqual(errors,[])
 assert.deepEqual(warnings,[])
 console.log('PASS 等待家长确认、车库断网时仍可点进课堂、断网、无效响应、空目录、模块加载失败、旧入口、身份参数隔离。没有发片、扣片、赛车或外部请求')
}finally{await browser.close()}
