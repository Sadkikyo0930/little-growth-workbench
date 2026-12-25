(()=>{
'use strict'
const app=document.getElementById('trial'),tip=document.getElementById('tip'),voice=window.lionVoice
const sub={c:'语文',m:'数学',e:'英语',s:'科学',w:'四科'}
let state,actions=[],screen='boot',auto=true,active=false,frame=null,tt,lastView=0
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
function msg(t){clearTimeout(tt);tip.textContent=t;tip.hidden=false;tt=setTimeout(()=>tip.hidden=true,4200)}
window.lionMessage=msg
window.lionSubtitle=q=>{const b=document.getElementById('caption');if(q.listen&&b&&b.dataset.q===q.id){b.hidden=false;b.textContent='英语听力原文  '+q.listen}}
function button(t,fn,c='',attr=''){return '<button type="button" class="'+c+'" data-do="'+(actions.push(fn)-1)+'" '+attr+'>'+t+'</button>'}
function icon(n){const paths={sound:'M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8 M19 5q7 7 0 14',quiet:'M3 9h4l5-4v14l-5-4H3z M16 10l5 5m0-5-5 5',menu:'M3 5h18M3 12h18M3 19h18',check:'M4 12l5 5L20 6',flag:'M5 22V3c5-4 10 4 16 0v11c-6 4-11-4-16 0',lock:'M5 11h14v10H5z M8 11V7a4 4 0 1 1 8 0v4',book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2'}
 return '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[n]+'"/></svg>'}
function sound(){return button(icon(auto?'sound':'quiet'),el=>{auto=!auto;voice.off();el.innerHTML=icon(auto?'sound':'quiet');el.setAttribute('aria-pressed',auto);msg(auto?'自动朗读已打开':'自动朗读已关，仍可点喇叭听题')},'round','aria-label="自动朗读" aria-pressed="'+auto+'"')}
function listen(fn,title='听一听'){return button(icon('sound')+title,fn,'soft voice')}
function begin(id){screen=id;actions=[];frame=null;voice.off();tip.hidden=true}
function draw(s,type=''){app.innerHTML='<main class="'+type+'">'+s+'</main>';window.scrollTo(0,0)}
function head(t,back=home,label='回首页'){return '<header>'+button(label,back,'back')+'<b>'+esc(t)+'</b>'+sound()+'</header>'}
function meter(n,total){return '<div class="meter"><i style="width:'+100*n/total+'%"></i></div>'}
function line(t,subtext){return '<h1>'+esc(t)+'</h1><p class="note">'+esc(subtext)+'</p>'}
function foot(){return '<footer>第二轮 · 小狮子学堂<br>学习进度保存在家庭云端</footer>'}
const dateLabel=()=>state.date
const backV6=()=>location.assign('../index.html')
async function request(op='read',fields={},requestId=null){
 const {endpoint,routeHint}=await import('./endpoint.mjs')
 const device=localStorage.getItem('r5_device')
 if(!device)throw Error('LOGIN')
 const body=JSON.stringify(op==='read'||op==='history'?{op}:{op,revision:state.revision,rid:requestId||crypto.randomUUID(),...fields})
 // 网络中断或网关临时不可用时只补发一次。请求体和请求号保持不变。
 for(let i=0;i<2;i++){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),13000)
  let res,out
  try{
   res=await fetch(endpoint,{method:'POST',redirect:'error',headers:{'x-r5-device':device,'content-type':'application/json'},credentials:'omit',cache:'no-store',body,signal:controller.signal})
   out=await res.json().catch(()=>null)
  }catch(e){
   if(i===1)throw Error('NET')
  }finally{clearTimeout(timer)}
  const temporary=!res||[502,503,504].includes(res.status)||(res.ok&&!out)
  if(temporary&&i===0){await new Promise(f=>setTimeout(f,450));continue}
  if(!res)throw Error('NET')
  if([401,403,404].includes(res.status)&&typeof routeHint==='function')await routeHint(device,false)
  if(!res.ok||!out||out.error)throw Error(out?.error||(res.status===401?'LOGIN':'NET'))
  if(op==='read'&&typeof routeHint==='function'){
   if(out.welcome===true)await routeHint(device,false)
   else if(out.mode&&Array.isArray(out.entries))await routeHint(device,true)
  }
  state=out;lastView=Date.now()
  return out
 }
 throw Error('NET')
}
function fallback(e){
 begin('error');let login=e.message==='LOGIN'
 draw(head('小狮子学堂',backV6,'回工作台')+'<section class="box">'+line(login?'请先绑定这台设备':'暂时未能同步进度',login?'请家长在学习工作台确认设备授权。':'联网后重新读取，接着上次保存的位置答题。')+button(login?'回工作台':'重新连接',login?backV6:()=>sync(),'cta')+'</section>')
}
async function sync(note=''){
 try{await request()
  if(location.hash==='#records'){
   history.replaceState(null,'',location.pathname)
   if(!state.welcome)return await historyPage()
  }
  home()
  const r=state.fragmentReward
  if(r?.status==='OK'&&(r.normal||r.rare))msg('补领成功 · '+rewardText(r))
  else if(r?.status==='RETRY')msg('碎片暂未同步，可到我的车库补领。')
  else if(typeof note==='string'&&note)msg(note)}catch(e){fallback(e)}
}
async function run(fn){
 if(active)return
 active=true
 const t=setTimeout(()=>app.setAttribute('aria-busy','true'),300)
 try{await fn()}catch(e){if(['STALE','CONFLICT','CHECK'].includes(e.message))await sync('已重新读取进度，请从首页继续。');else fallback(e)}
 finally{active=false;clearTimeout(t);app.removeAttribute('aria-busy')}
}
app.addEventListener('click',e=>{const el=e.target.closest('[data-do]');if(!el||el.disabled)return;voice.unlock();const fn=actions[el.dataset.do];if(fn)run(()=>fn(el))})
async function historyPage(){
 const s=await request('history');begin('history')
 const best=(b)=>Object.keys(sub).slice(0,4).map(k=>sub[k]+' '+(b[k]??'—')+'/20').join('　')
 draw(head('学习记录')+line(dateLabel(),'只列出第二轮最近 80 份已交的试卷，未达标也会保留。')+
 '<section class="box"><h2>第一轮综合测评</h2><p>'+best(s.prior.best)+'</p><small>换轮时的各科最高分</small></section>'+
 (s.history.length?s.history.map(r=>'<section class="box"><div class="between"><b>'+esc(r.label)+'</b><strong class="'+(r.passed?'good':'warm')+'">'+r.right+' / '+r.total+'</strong></div><p class="note">'+r.date+' ・ '+(r.passed?'已达标':'未达标')+'</p>'+(r.key==='w'?scoreline(r):'')+'</section>').join(''):'<div class="box">还没有交卷记录。</div>')+foot(),'narrow')
}
// 车库沿用 V6 的家庭存档。只读余额，加载慢或失败都不阻塞上课。
const garageLink='<a class="garage" href="../assemble-center.html?from=round2">'+
 '<span class="garage-art">'+icon('flag')+'</span>'+
 '<span class="garage-copy"><b>我的车库</b><span class="garage-detail" aria-live="polite">正在查看碎片…</span></span>'+
 '<strong hidden></strong><span class="garage-arrow" aria-hidden="true">›</span></a>'
function drawHome(content,type){
 draw(content,type)
 showGarage(app.querySelector('.garage'))
}
async function showGarage(link){
 const detail=link.querySelector('.garage-detail')
 try{
  const device=localStorage.getItem('r5_device')
  // 第二轮只认已绑定的设备，不使用地址里的身份参数。
  const params=new URLSearchParams(location.search)
  if(!device||params.has('d')||params.has('family'))throw Error('DEVICE')
  const [{loadState,buildProgress},{vehicleOf}]=await Promise.all([
   import('../r5/fragment-client.mjs'),import('../r5/catalog.mjs')
  ])
  if(!link.isConnected)return
  if(device!==localStorage.getItem('r5_device'))throw Error('DEVICE')
  const snapshot=await loadState()
  if(!link.isConnected)return
  if(device!==localStorage.getItem('r5_device'))throw Error('DEVICE')
  const cars=buildProgress(snapshot)
  if(!cars.length)throw Error('CATALOG')
  const waiting=cars.filter(c=>!c.owned)
  if(!waiting.length){detail.textContent='碎片赛车都组装好啦！';return}
  // 先看能组装的车，再看还差最少碎片的车。价格和归属始终以云端为准。
  const car=waiting.filter(c=>c.rows.length&&c.rows.every(r=>
   snapshot.fragments[r.fragment_id]!=null&&Number.isSafeInteger(r.need)&&r.need>0&&
   Number.isSafeInteger(r.have)&&r.have>=0
  )).sort((a,b)=>a.missing-b.missing)[0]
  if(!car)throw Error('COST')
  const local=vehicleOf(car.vehicle_id)
  const name=local?.name||car.name||'赛车碎片'
  const row=car.rows[0]
  detail.textContent=name+(car.rows.length===1?' · '+row.have+'/'+row.need+' 片':'')
  const tag=link.querySelector('strong')
  tag.textContent=car.ready?'可以组装啦':'还差 '+car.missing+' 片'
  tag.hidden=false
  if(car.ready)link.classList.add('ready')
  if(local?.art?.thumb){
   const img=new Image()
   img.alt=''
   img.onload=()=>link.querySelector('.garage-art').replaceChildren(img)
   img.src='../'+local.art.thumb
  }
 }catch{detail.textContent='碎片未同步，点开重试'}
}
function home(){
 begin('home')
 if(state.welcome){
  const ready=state.ready
  return drawHome(head('第二轮',backV6,'回工作台')+garageLink+'<section class="box center"><img class="badge" src="./icon.webp" alt="">'+line(ready?'第一轮完成啦！':'先完成第一轮',ready?'请爸爸或妈妈在家长成绩单中确认开启。已绑定的设备会一起进入第二轮，第一轮成绩保留。':'学完第 30 天，次日开始综合测评。四科各答对至少 16 题后，就能进入第二轮。')+(ready?button('前往家长成绩单',()=>location.assign('../family-grades.html#lion-r2-report'),'cta')+button('回工作台',backV6,'bare full'):button('回工作台',backV6,'cta'))+'</section>'+foot(),'narrow')
 }
 const s=state,d=s.mode==='daily',w=s.mode==='weekly',monthly=s.mode==='final',passed=s.entries.filter(x=>x.passed).length
 const entry=s.entries[0]
 const title=d?'第 '+s.day+' 学习日':w?'第 '+s.week+' 次周测':'第二轮综合测评'
 const caption=d?'先听讲，动手练，再独立挑战。':w?
  '第 '+(s.week*6-5)+' 至 '+s.week*6+' 学习日 · 每科答对 5 题就达标。'+(entry.retained?.length?'已保留'+entry.retained.map(k=>sub[k]).join('、')+'的成绩。':'首次共 24 题，每科最多挑战三次。'):
  '每科 20 题，四科都要答对至少 16 题。'
 const banner='<header class="brand"><div class="title"><img src="./icon.webp" alt=""/>小狮子学堂</div><div class="group">'+sound()+button('回工作台',backV6,'back')+'</div></header>'
 const intro='<div class="intro"><div><div class="eyebrow">'+'第二轮'+' · '+dateLabel()+'</div>'+line(title,caption)+'</div>'+(d?'<div class="stamp"><b>'+s.completed+' <small>/ 30</small></b><small>完成学习日</small>'+meter(s.completed,30)+'</div>':'')+'</div>'
 const panels='<div class="lessons '+(w?'weekly':'')+'">'+s.entries.map(x=>card(x,d,w)).join('')+'</div>'
 const badge=s.gate?'已解锁':s.locked?'今日已锁定':w?'等待周测达标':passed+' / '+s.entries.length+' 达标'
 const gateText=s.gate?'已达标，今天可以赛车。':s.locked?nextHint(s):w?'已通过的科目不用重做，其他科目可以换卷。':monthly?'每科至少答对 16 题，已达标的科目会保留。':'两科各答对 8 题，今天就能解锁。'
 let gate='<section class="ticket '+(s.gate?'open':'')+'"><div class="flag">'+icon(s.gate?'flag':'lock')+'</div><div class="copy"><h2>赛车通行证 <small>'+badge+'</small></h2><p>'+gateText+'</p></div>'+(s.gate?button('查看通行证',race,'gold'):'')+'</section>'
 if(monthly)gate+='<div class="box">'+(s.summary?'<h2>综合测评全部达标！</h2><p>四科成绩已保存。</p>':'<b>综合测评已达标 '+passed+' / 4 科</b><p class="note">已达标的科目保留，只需继续未达标的科目。</p>'+meter(passed,4))+'</div>'
 let poems=s.poems.length?'<section class="box"><h2>古诗小书架</h2><p class="note">先看图背一背，再请家长听一听。</p>'+s.poems.map(p=>'<div class="poem">'+button(icon('book')+esc(p.title)+((p.due&&!p.review)?' · 今日复习':''),()=>lesson(p,'recall'),'bare')+button(s.gradedPoems[p.id]||'家长记录',()=>grade(p),'soft')+'</div>').join('')+'</section>':''
 const review=s.reviewTotal?'<section class="box"><div class="between"><h2>错题小练习</h2><b>'+s.reviewTotal+' 题</b></div><p class="note">'+(s.reviewCount?'今天可以复习 '+s.reviewCount+' 题。答对一题就收起一题，答错的明天再来。':'今天没有待复习的题，明天再来看看。')+' 复习不影响赛车通行证。</p>'+(s.reviewCount?button('开始复习',startReview,'soft full'):'')+'</section>':''
 drawHome(banner+intro+garageLink+panels+gate+review+poems+'<div class="between tools">'+button(icon('clock')+'学习记录',historyPage,'bare')+button('刷新进度',sync,'bare')+'</div>'+foot())
}
function nextHint(s){
 if(!s.settled)return '今天不能赛车，另一科还可以继续。两科做完后，明天正常前进。'
 if(s.mode==='weekly')return s.week===5?'今天不能赛车，明天开始综合测评。':'今天不能赛车，明天进入第 '+(s.week*6+1)+' 学习日。'
 return '今天不能赛车，明天'+(s.day%6===0?'进行第 '+s.day/6+' 次周测。':'进入第 '+(s.day+1)+' 学习日。')
}
async function startReview(){
 const r=await request('review')
 exam('review',r)
}
function feedback(q){
 begin('feedback')
 draw(head('错题小练习')+'<section class="box review">'+line(q.correct?'答对啦！':'再看一遍讲解',q.correct?'这道题已经收好。':'明天还可以再试一次。')+prompt(q)+
  '<p>你选了　'+esc(q.chosen.replaceAll('|',' · '))+'</p><p class="good">正确答案　'+esc(q.answer.replaceAll('|',' · '))+'</p><p>'+esc(q.why)+'</p>'+listen(()=>voice.explain(q),'听讲解')+'</section>'+
  (state.reviewCount?button('下一题 · 还有 '+state.reviewCount+' 题',startReview,'cta'):'')+button('回首页',home,'soft full')+foot(),'narrow')
 if(auto)voice.explain(q)
}
function card(x,d,w){
 const k=x.key,can=x.stage==='exam'
 const cta=x.passed?'查看成绩':x.locked?'查看错题':x.stage==='teach'?'开始上课':x.stage==='work'?'继续练习':x.count?'继续第 '+(x.count+1)+' 题':(d||w)?'开始 '+('ABC'[x.index])+' 卷':x.index?'再次挑战':'开始答题'
 const small=x.passed?'已达标':x.locked?'未达标':d?'第 '+x.lesson.n+' 课':w?x.total+' 题':'20 题'
 const text=d?x.lesson.focus:w?(x.index?'只做未通过的科目':'语文、数学、英语、科学'):'每科至少答对 16 题'
 const go=()=>x.passed||x.locked?missed(k,x.tries.length-1):can?startExam(k):lesson(x.lesson,x.stage)
 return '<article class="card '+k+'">'+button('<span class="art"></span><span class="tag">'+sub[k]+' · '+small+'</span>',go,'cover','aria-label="打开'+sub[k]+(d?'课':'测评')+'"')+
 '<div class="inside"><h2>'+esc(x.title)+'</h2><div class="focus">'+esc(text)+'</div>'+
 (d?'<div class="steps">'+['听讲','练习','挑战'].map((t,i)=>'<span class="'+(['teach','work','exam','pass','locked'].indexOf(x.stage)>i?(i===2&&x.locked?'now':'ok'):['teach','work','exam'][i]===x.stage?'now':'')+'">'+t+'</span>').join('')+'</div>':'')+
 (x.tries.length?'<div class="attempts">'+x.tries.map((r,i)=>r?button(((d||w)?'ABC'[i]+' ':'')+r.right+'/'+r.total,()=>missed(k,i),r.passed?'bare good':'bare warm'):'<small>'+x.count+' / '+x.total+' 题已保存</small>').join('')+'</div>':'')+
 button(cta,go,x.passed?'soft full':'cta')+
 (d&&x.stage!=='teach'?button('再听一次',()=>lesson(x.lesson,'teach'),'bare full'):'')+'</div></article>'
}
function grade(p){
 begin('grade')
 draw(head('家长记录')+line('《'+p.title+'》','听完孩子背诵后，记录这次的表现。不录音，不计入分数。')+
 '<section class="box options">'+['需要提示','独立背诵','熟练背诵'].map(grade=>button(grade,async()=>{await request('poem',{id:p.id,grade});home();msg('背诵情况已保存')},'wide '+(state.gradedPoems[p.id]===grade?'selected':''))).join('')+'</section>','narrow')
}
async function race(){
 const r=await request('race')
 if(!r.raceReady){home();msg(r.remaining===0?'今天的赛车时间已用完。':'进度有变化，请刷新后重试。');return}
 begin('ticket')
 draw(head('赛车通行证')+'<section class="prize"><div class="raceart"></div><div class="checkers"></div><div class="inside center"><div class="eyebrow">'+esc(r.date)+' · 已确认</div><h1>'+(r.mode==='rest'?'今天没有考试':'今天达标啦！')+'</h1><p>今日赛车剩余时间 '+Math.floor(r.remaining/60)+' 分 '+r.remaining%60+' 秒</p><p class="note">打开赛车后，会再核对一次资格和剩余时间。</p>'+button('去赛车入口',async()=>{const {racePath}=await import('./endpoint.mjs');location.assign(racePath)},'cta')+button('回学堂',home,'bare')+'</div></section>','narrow')
 if(auto)voice.speak((r.mode==='rest'?'今天没有考试。':'挑战成功！')+'今天的赛车通行证拿到啦。')
}
let queue=Promise.resolve()
function lesson(l,stage){
 begin('lesson')
 const nonce=crypto.randomUUID()
 const entry=state.entries.find(t=>t.lesson?.id===l.id)
 if(state.adventure===1&&state.mode==='daily'&&entry&&stage!=='recall'){
  const replay=!['teach','work'].includes(entry.stage)||(stage==='teach'&&entry.stage==='work')
  const both=state.entries.some(x=>x.key!==l.sub&&!['teach','work'].includes(x.stage))
  const params=new URLSearchParams({lesson:l.id,step:String(entry.resume||0),replay:replay?'1':'0',both:both?'1':'0',audio:auto?'on':'off',nonce})
  app.innerHTML='<iframe id="classroom" title="小狮子冒险课堂" allow="autoplay" src="./adventure/index.html?'+esc(params.toString())+'"></iframe>'
  frame={nonce,l,child:document.getElementById('classroom').contentWindow,stage,island:true,replay,token:0}
  window.scrollTo(0,0)
  return
 }
 const mode=l.sub==='s'&&l.n>1&&stage==='work'?'quiz':stage
 app.innerHTML='<iframe id="classroom" title="小狮子课堂" allow="autoplay" src="./room/class.html?lesson='+l.id+'&amp;stage='+mode+'&amp;audio='+(auto?'on':'off')+'&amp;nonce='+nonce+'"></iframe>'
 frame={nonce,l,child:document.getElementById('classroom').contentWindow,stage}
 window.scrollTo(0,0)
}
window.addEventListener('message',e=>{
 const m=e.data,f=frame
 if(!f||e.origin!==location.origin||e.source!==f.child||m?.source!=='lesson'||m.id!==f.l.id||m.nonce!==f.nonce)return
 queue=queue.then(async()=>{
  if(frame!==f)return
  if(m.type==='home')return f.uncertain?sync():home()
  if(f.island){
   if(f.replay)return
   if(m.type==='checkpoint'){
    if(!Number.isInteger(m.token)||m.token!==f.token+1)return
    f.pending??=crypto.randomUUID()
    try{
     await request('adventure',{key:f.l.sub,lesson:f.l.id,step:m.step,picks:m.picks,advance:m.advance},f.pending)
     f.token=m.token;f.pending=null;f.uncertain=false
    }catch(err){
     if(['CHECK','STALE','CONFLICT','LOGIN','DISABLED'].includes(err.message))throw err
     f.uncertain=true
    }
    if(f===frame)f.child.postMessage({source:'v6',nonce:f.nonce,id:f.l.id,token:m.token,saved:!f.uncertain},location.origin)
    return
   }
   if(m.type!=='complete')return
  }
  if(m.type==='recall'&&f.stage==='recall'){await request('recall',{id:f.l.id});return grade(f.l)}
  if(m.type==='taught'){await request('teach',{key:f.l.sub});return}
  if(m.type==='done'||f.island&&m.type==='complete'){
   const k=f.l.sub
   if(!f.island)await request('work',{key:k})
   const x=state.entries.find(t=>t.key===k)
   if(x.stage!=='exam')return home()
   begin('ready')
   draw(head(sub[k]+' · 独立挑战')+'<section class="box center"><img class="badge" src="./icon.webp" alt=""/>'+line('练习完成啦！','接下来有 10 道题，答对 8 道就达标。这门课最多 3 套，换设备也能接着答。')+
   button(x.count?'继续第 '+(x.count+1)+' 题':'开始 '+('ABC'[x.index])+' 卷',()=>startExam(k),'cta')+button('再听一遍课',()=>lesson(f.l,'teach'),'bare full')+'</section>','narrow')
   if(auto)voice.phase('ready')
  }
 }).catch(e=>sync('进度有更新，请从首页继续。'))
})
function scoreline(r){return '<p>'+Object.entries(r.scores).map(([k,v])=>sub[k]+' '+v.right+'/'+v.total).join('　')+'</p>'}
async function missed(key,index){const s=await request('missed',{key,index});result(key,s.result,false)}
async function startExam(key){const s=await request('next',{key});exam(key,s)}
function prompt(q){
 const s=esc(q.prompt)
 if(q.lesson==='m14'&&s.split('\n').length===5){
  const [desc,...lines]=s.split('\n')
  return '<h2 class="prompt">'+desc+'</h2><div class="sudoku">'+lines.flatMap(t=>t.trim().split(/\s+/)).map(c=>'<b class="'+(c==='？'?'blank':'')+'">'+c+'</b>').join('')+'</div>'
 }
 return '<h2 class="prompt">'+s+'</h2>'
}
function lookOnly(q){
 return q.sub==='c'&&['c4','c6','c9','c12'].includes(q.lesson)&&q.options?.every(o=>Array.from(o).length===1)
}
function hearingTools(q){
 if(lookOnly(q))return '<div class="group">'+listen(()=>voice.hear(q),'只听题目')+listen(()=>voice.phase('choose'),'听操作')+'</div>'
 return '<div class="group">'+(q.wordAudio?
   button(icon('sound')+'再听单词',()=>voice.word(q),'soft voice listen-word')+
   listen(()=>voice.read(q),'听题和选项'):
   listen(()=>voice.read(q),'听题和选项')+listen(()=>voice.hear(q),q.listen?'再听题和英文':'只听题目'))+listen(()=>voice.phase(q.kind==='排序'?'sort':q.kind==='填数'?'number':'choose'),'听操作')+'</div>'
}
function exam(k,r){
 begin('exam')
 const review=k==='review',q=r.question,number=q.kind==='填数',sort=q.kind==='排序',t=r.count+1,d=r.mode==='daily'
 let current='',order=[]
 const valid=()=>!!current&&(!sort||order.length===q.options.length)
 function reflect(){
  if(number||sort)document.getElementById('typed').textContent=(sort?order.map(i=>q.options[i]).join('　'):current)||(sort?'按顺序点选卡片':'填入数字')
  app.querySelectorAll('[data-opt]').forEach((b,i)=>{
   b.setAttribute('aria-pressed',sort?order.includes(i):current===q.options[i])
   if(sort)b.disabled=order.includes(i)
  })
  document.getElementById('submit').disabled=!valid()
 }
 function pick(i){
  if(sort){if(order.includes(i))return;order.push(i);current=order.map(j=>q.options[j]).join('|')}
  else current=q.options[i]
  reflect();if(auto&&!lookOnly(q))voice.choice(q,q.options[i])
 }
 function edit(clear){
  if(sort){if(clear)order=[];else order.pop();current=order.map(i=>q.options[i]).join('|')}
  else current=clear?'':current.slice(0,-1)
  reflect()
 }
 async function submit(){
  if(!valid())return
  voice.off()
  if(k==='review'){
   const r=await request('practice',{id:q.id,value:current})
   return feedback(r.feedback)
  }
  const res=await request('answer',{key:k,id:q.id,value:current})
  if(res.result)result(k,res.result,true)
  else exam(k,res)
 }
 const ctrl=(sort||number)?'<div class="typed" id="typed" aria-live="polite"></div>':''
 const opts=number?'<div class="keys">'+[1,2,3,4,5,6,7,8,9,'清空',0,'退格'].map(n=>button(n,()=>{if(typeof n!=='number')return edit(n==='清空');if(current.length>=3)return;current=(current==='0'?'':current)+n;reflect();if(auto)voice.speak(String(n))},typeof n==='number'?'key':'soft')).join('')+'</div>':
 '<div class="'+(sort?'sort':'picks')+'">'+q.options.map((o,i)=>'<div class="pick">'+button(esc(o),()=>pick(i),'option','data-opt="'+i+'" aria-pressed="false"')+(lookOnly(q)?'':button(icon('sound'),()=>voice.choice(q,o),'round','aria-label="听第 '+(i+1)+' 项"'))+'</div>').join('')+'</div>'+(sort?'<div class="group">'+button('撤销',()=>edit(false),'bare')+button('重新排',()=>edit(true),'bare')+'</div>':'')
 draw(head(sub[q.sub]+(review?' · 错题复习':d||k==='w'?(k==='w'?' · 周测 ':' · ')+'ABC'[r.index]+' 卷':' · 综合测评'),home,'退出答题')+
 (review?'<div class="between"><strong>待复习 '+r.reviewCount+' 题</strong><small>不计入考试成绩</small></div>':'<div class="between"><strong>第 '+t+' / '+r.total+' 题</strong><small>'+(r.count?'已保存 '+r.count+' 题':'提交后不能改答')+'</small></div>'+meter(t,r.total))+
 '<section class="box exam">'+hearingTools(q)+prompt(q)+'<p class="note" id="caption" data-q="'+esc(q.id)+'" hidden></p>'+ctrl+opts+button(review?'检查答案':t===r.total?'确认交卷':'确认答案',submit,'cta','id="submit" disabled')+
 (review?'<small>答错的题明天再复习。</small>':'<small>退出会保留已提交的答案，回来继续这道题。</small>')+'</section>','narrow')
 reflect();if(lookOnly(q)){if(auto)voice.hear(q)}else{voice.prepare(q);if(auto)voice.auto(q)}
}
function rewardText(r){
 if(r?.status==='INACTIVE')return '成绩已保存，碎片奖励暂未开启。'
 if(r?.status!=='OK'||![r.normal,r.rare,r.rolls].every(n=>Number.isSafeInteger(n)&&n>=0))
  return '成绩已保存，联网后可到我的车库补领。'
 const earned=[r.normal?'星星碎片 +'+r.normal:'',r.rare?'学习徽章碎片 +'+r.rare:''].filter(Boolean)
 if(earned.length)return earned.join(' · ')+'，已放进我的车库！'
 if(!r.rolls&&r.capped)return '当天的星星碎片已拿满，保底进度不变。'
 if(r.rolls>0)return '这次没抽到星星碎片，保底进度已保存。'
 return '碎片已核对，去我的车库看看吧。'
}
async function retryReward(){
 if(active||document.hidden)return
 if(screen==='home')return run(()=>sync())
 const box=app.querySelector('[data-reward]')
 if(!box||screen!=='result'||state?.fragmentReward?.status==='OK')return
 const current=state
 try{
  const device=localStorage.getItem('r5_device')
  const {checkFragments}=await import('./fragments-v1.mjs')
  const r=await checkFragments(device)
  if(current!==state||!box.isConnected)return
  current.fragmentReward=r
  box.textContent=rewardText(r)
 }catch{ /* 交卷已保存，下次回学堂再核对。 */ }
}
window.addEventListener('online',retryReward)
function result(k,r,fresh){
 begin('result')
 const s=state,d=s.mode==='daily',x=s.entries.find(y=>y.key===k)
 const again=!x.passed&&!x.locked&&x.stage==='exam'
 const note=s.gate?'今天的赛车通行证解锁啦！':s.locked?nextHint(s):x.passed?'这一科已经达标，成绩已保留。':k==='w'?'已通过的科目保留，下一套只做未达标的科目。':'先看看错在哪里，再挑战一次。'
 const reward=fresh&&d&&r.passed?'<p data-reward role="status">'+esc(rewardText(s.fragmentReward))+'</p>':''
 const retained=k==='w'&&r.combined?Object.keys(r.combined).filter(c=>!r.scores[c]).map(c=>sub[c]).join('、'):''
 const wrong=r.errors.map(q=>'<section class="box review"><div class="between"><b>第 '+q.position+' 题 · '+sub[q.sub]+'</b>'+(q.wordAudio?listen(()=>voice.word(q),'再听单词'):listen(()=>voice.hear(q),'听题'))+'</div>'+prompt(q)+
 '<p>这次选了　'+esc(q.chosen.replaceAll('|',' · '))+'</p><p class="good">正确答案　'+esc(q.answer.replaceAll('|',' · '))+'</p><p>'+esc(q.why)+'</p>'+listen(()=>voice.explain(q),'听讲解')+'</section>').join('')
 draw(head('挑战成绩')+'<section class="box center"><b>'+esc(r.label)+'</b><h1 class="'+(r.passed?'good':'warm')+'">'+r.right+' / '+r.total+' · '+(r.passed?'已达标':'再加把劲')+'</h1>'+(k==='w'?scoreline(r)+(retained?'<p>已保留 '+retained+' 的达标成绩。</p>':''):'')+'<p class="note">'+note+'</p>'+reward+
 (s.gate?button('查看通行证',race,'cta'):button('回首页',home,'cta'))+'</section>'+wrong+(again?button(x.count?'接着做':d||k==='w'?'换一套 · '+'ABC'[x.index]+' 卷（'+x.total+' 题）':'再次挑战',()=>startExam(k),'cta'):'')+(x.lesson?button('回课堂复习',()=>lesson(x.lesson,'teach'),'bare full'):'')+foot(),'narrow')
 if(fresh&&auto){if(s.locked)voice.speak(nextHint(s));else voice.phase(r.passed?'pass':'retry')}
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)voice.off();else if(Date.now()-lastView>2500)retryReward()})
window.addEventListener('pageshow',e=>{if(e.persisted)run(()=>sync())})
run(()=>sync())
})()
