import {skills,skillOf} from './skills.mjs'
export {subjects,stages,modeLabel,flags,validDay,shift,summary,exam,normalise,analyse,dayReport,reviewState,compareSkill,focusList}
export {skills}

const subjects={m:'数学',c:'语文',s:'科学',e:'英语'}
const stages={preschool:'大班基础',entry:'一年级上学期参考',later:'一年级后续参考',extra:'兴趣与拓展'}
const modeLabel={daily:'日常',weekly:'周测',final:'综合测评',review:'原题复习',transfer:'同类新题'}
const flags={ready:'表现稳定',watch:'重点跟踪',gather:'继续观察',none:'暂无记录'}
const dayMs=86400000
const validDay=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s)
const shift=(d,n)=>new Date(Date.parse(d)+dayMs*n).toISOString().slice(0,10)
const right=x=>x.correct===true
const summary=xs=>{
 const good=xs.filter(right).length
 return {right:good,total:xs.length,wrong:xs.length-good}
}
const nonempty=x=>typeof x==='string'&&!!x.trim()
const list=x=>Array.isArray(x)?x:[]
const exam=x=>['daily','weekly','final'].includes(x.mode)
const scoreOk=s=>s&&Number.isInteger(s.total)&&s.total>0&&s.total<=1000&&Number.isInteger(s.right)&&s.right>=0&&s.right<=s.total
const byTime=(a,b)=>a.date.localeCompare(b.date)||(a.id<b.id?-1:a.id>b.id?1:0)
function normalise(raw){
 if(!validDay(raw?.date)||!Array.isArray(raw.items))throw Error('INVALID_REPORT')
 const seen=new Set(),records=[],rows=[],history=new Map(),dedupe=new Set()
 let invalid=0
 for(const rec of raw.items){
  if(!nonempty(rec?.id)||!validDay(rec.date)||rec.date>raw.date||!Object.hasOwn(modeLabel,rec.mode)||![1,2].includes(rec.round)) {invalid++;continue}
  if(seen.has(rec.id))continue
  seen.add(rec.id)
  const scores={}
  for(const sub of Object.keys(subjects))if(scoreOk(rec.scores?.[sub]))scores[sub]=rec.scores[sub]
  const total=Object.values(scores).reduce((n,s)=>n+s.total,0)
  const qq=list(rec.questions)
  let detail=total>0&&qq.length===total&&qq.every(q=>nonempty(q?.id)&&nonempty(q.prompt)&&Object.hasOwn(scores,q.sub)&&typeof q.correct==='boolean')
  detail=detail&&new Set(qq.map(q=>q.id)).size===total&&Object.entries(scores).every(([sub,s])=>{
   const bag=summary(qq.filter(q=>q.sub===sub))
   return bag.right===s.right&&bag.total===s.total
  })
  if(!total){invalid++;continue}
  if(qq.length&&!detail)invalid++
  const missed=list(rec.missedPositions)
  const verifiedPositions=!detail&&rec.round===1&&rec.mode==='daily'&&Object.keys(scores).length===1&&
    missed.length>0&&missed.length===total-Object.values(scores)[0].right&&new Set(missed).size===missed.length&&missed.every(n=>Number.isInteger(n)&&n>=1&&n<=total)
  records.push({...rec,scores,total,missedPositions:verifiedPositions?missed.slice().sort((a,b)=>a-b):[],questions:detail?qq:[],detail})
 }
 records.sort(byTime)
 for(const [i,r] of records.entries()){
  r.index=i;r.rows=[]
  for(const [j,q] of r.questions.entries()){
   const qkey=r.round+'|'+q.sub+'|'+q.id
   const id=skillOf(q)
   const tag=Object.hasOwn(skills,id)&&skills[id].sub===q.sub?id:null
   // Do not count a reattempt of the same published question, or an exact
   // duplicate prompt/stimulus/choices from a second paper, as a new test.
   const fingerprint=JSON.stringify([q.sub,q.prompt.trim(),q.stimulus||'',list(q.options).map(String).sort(),String(q.answer??'')])
   const prev=history.get(qkey)||[]
   const independent=!prev.length&&!dedupe.has(fingerprint)&&r.mode!=='review'
   const item={...q,tag,qkey,index:rows.length,rec:i,pos:q.position||j+1,mode:r.mode,round:r.round,date:r.date,independent}
   if(!history.has(qkey))history.set(qkey,prev)
   prev.push(item);dedupe.add(fingerprint);rows.push(item);r.rows.push(item)
  }
 }
 const waiting=new Map(list(raw.pendingReview).filter(x=>nonempty(x?.id)&&validDay(x.due)).map(x=>[x.id,x.due]))
 const queue=list(raw.queue).filter(x=>nonempty(x?.skill)&&validDay(x.due)).sort((a,b)=>a.due.localeCompare(b.due))
 const problems=[]
 for(const [k,path] of history){
  const misses=path.filter(q=>!q.correct)
  if(!misses.length)continue
  const first=misses[0],last=path.at(-1)
  const due=last.round===2?waiting.get(last.id)||queue.find(x=>x.retry&&x.id===last.id)?.due:null
  const state=last.correct?'corrected':due?'scheduled':'unknown'
  problems.push({k,first,last,path,misses,state,due})
 }
 problems.sort((a,b)=>b.misses.at(-1).index-a.misses.at(-1).index)
 return {date:raw.date,raw,records,rows,problems,history,queue,waiting,invalid,partial:!!raw.next||!!raw.partial}
}
// Only count first encounters. A later correct response to an old problem
// is useful evidence about review, not independent evidence of transfer.
function analyse(model,span=30,end=model.date){
 if(!validDay(end)||end>model.date)throw Error('INVALID_DATE')
 let since=span?shift(end,1-span):'0001-01-01'
 const include=x=>x.date>=since&&x.date<=end
 const records=model.records.filter(include), rows=model.rows.filter(include)
 const exams=records.filter(exam),fresh=rows.filter(q=>q.independent)
 const byTag=new Map()
 for(const q of rows)if(q.tag){if(!byTag.has(q.tag))byTag.set(q.tag,[]);byTag.get(q.tag).push(q)}
 const levels=Object.entries(skills).map(([id,s])=>{
  const items=byTag.get(id)||[]
  const virgin=items.filter(q=>q.independent)
  const tests=virgin.filter(q=>q.mode==='transfer')
  const repeats=items.filter(q=>!q.independent)
  const counts=summary(virgin), dates=new Set(virgin.map(q=>q.date)).size
  const lastBad=virgin.filter(q=>!q.correct).at(-1)
  const recovered=lastBad&&virgin.some(q=>q.date>lastBad.date&&q.correct)
  const stable=dates>=2&&counts.total>=4&&counts.right*5>=counts.total*4&&(!lastBad||recovered)
  const status=!items.length?'none':stable?'ready':counts.wrong>=2&&!recovered?'watch':'gather'
  // A review correct on date A followed by a different, missed question on a later date.
  const repeat=items.find(x=>!x.independent&&x.correct&&model.history.get(x.qkey).some(z=>z.index<x.index&&!z.correct))
  const relapsed=!recovered&&repeat&&virgin.find(q=>!q.correct&&q.date>repeat.date)
  const evidence=virgin.filter(q=>{
   if(id!=='mStorySub'||q.correct||!/(剩|余|还有)/.test(q.prompt)||!/(走|拿|给|吃|去|用|送|掉)/.test(q.prompt))return false
   const numbers=q.prompt.normalize('NFKC').match(/[0-9]+/g)?.map(Number)
   return numbers?.length===2&&numbers[0]>numbers[1]&&numbers[0]-numbers[1]===Number(q.answer)&&numbers[1]===Number(q.chosen)
  })
  const pattern=evidence.length>=2&&!recovered?`有 ${evidence.length} 道问“还剩多少”的新题，第一次都选了拿走的数量。下次换个场景，再看能否分清“拿走”和“剩下”。`:''
  return {...s,id,items,virgin,tests,repeats,pattern,...counts,dates,status,lastBad,recovered,repeat,relapsed}
 })
 const priority={watch:0,gather:1,ready:2,none:3}
 levels.sort((a,b)=>priority[a.status]-priority[b.status]||b.wrong-a.wrong||b.total-a.total||b.items.length-a.items.length)
 const mistakes=model.problems.filter(p=>p.misses.some(include))
 const assessed=new Set(exams.map(e=>e.date)).size
 const active=new Set(records.map(e=>e.date)).size
 return {since,end,records,rows,exams,levels,assessed,active,mistakes,fresh,unmapped:rows.filter(x=>!x.tag).length,missing:records.filter(x=>!x.detail).length,include}
}
function dayReport(m,d){
 const items=m.records.filter(e=>e.date===d)
 const today=d===m.date?m.raw.today:list(m.raw.activity).find(x=>x.date===d)
 const submitted=items.filter(exam)
 let text,kind
 if(m.raw.active&&today&&m.date===d&&today.settled&&m.raw.locked){text='已完成，未全达标';kind='warn'}
 else if(m.raw.active&&today&&m.date===d&&m.raw.passed&&today.settled){text='任务已达标';kind='good'}
 else if(today?.started&&!submitted.length&&(!items.length||today.answered>0||today.studyCount>today.reviewed)){text='学习中';kind='ongoing'}
 else if(submitted.length){
  const modes=new Set(submitted.map(x=>x.mode))
  text=modes.size===1&&modes.has('weekly')?'周测已交卷':modes.size===1&&modes.has('final')?'测评已交卷':'已有交卷记录'
  kind='sent'
 } else if(items.length){text='有复习记录';kind='review'}
 else {text='暂未收到记录';kind='unknown'}
 return {items,submitted,today,text,kind,wrong:items.flatMap(i=>i.rows.filter(q=>!q.correct)),practice:items.filter(i=>!exam(i))}
}
function reviewState(p){
 if(p.state==='corrected')return p.last.mode==='review'?'复习答对':'重做答对'
 if(p.state==='scheduled')return '待复习'
 return '未见后续答对'
}
function compareSkill(model,span,key,end=model.date){
 const current=analyse(model,span,end).levels.find(s=>s.id===key)
 const previous=span?analyse(model,span,shift(end,-span)).levels.find(s=>s.id===key):null
 return {current,previous}
}
function focusList(period){
 const cards=[]
 for(const info of period.levels){
  if(info.relapsed)cards.push({tag:info.id,title:'原题改对了，换题还会错',body:info.pattern||info.name+'的原题重做时答对了。换一道同类新题后，又有一次没答对。'})
 }
 for(const info of period.levels){
  if(info.status==='watch'&&!cards.some(c=>c.tag===info.id))cards.push({tag:info.id,title:info.name+'值得跟踪',body:info.pattern||`${info.total} 道不同题目，第一次作答有 ${info.wrong} 道没答对。${info.stage==='extra'?'这项属于拓展，和入学要求分开看。':'原题重做和同类新题分开统计。'}`})
 }
 for(const info of period.levels){
  if(info.status==='ready'&&!cards.some(c=>c.tag===info.id))cards.push({tag:info.id,title:info.name+'表现稳定',body:`在 ${info.dates} 天里，${info.total} 道不同题目首次答对了 ${info.right} 道。`})
 }
 return cards
}

