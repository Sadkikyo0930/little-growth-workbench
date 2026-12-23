import {subjects,stages,modeLabel,flags,validDay,shift,summary,exam,normalise,analyse,dayReport,reviewState,compareSkill,focusList,skills} from './coach-model.mjs'
import {strategies} from './strategies.mjs'
import {defs,lion,plane,lamp,lens,icons,close} from './coach-art.mjs'
export {page,initial,install,step}


const h=x=>String(x??'').replace(/[<>"'&]/g,ch=>({'<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','&':'&amp;'}[ch]))
const shown=x=>x==null||x===''?'未记录':h(Array.isArray(x)?x.join('、'):String(x).replaceAll('|',' · '))
const chineseDay=d=>d.slice(5).replace('-',' 月 ')+' 日'
const stamp=d=>d.slice(5).replace('-','/')
const range=(from,to)=>from.slice(0,4)===to.slice(0,4)?`${stamp(from)} – ${stamp(to)}`:`${from} 至 ${to}`
const press=(act,title,cls='',active=false)=>`<button type="button" data-go="${h(act)}" class="${cls}"${active?' aria-current="true"':''}>${title}</button>`
const subtitle=(title,small='')=>`<div class="row"><h2>${title}</h2><span class="minor">${small}</span></div>`
const muted=(content,cls='')=>`<p class="muted ${cls}">${content}</p>`
const card=(title,body,icon=lamp)=>`<div class="call"><div class="line">${icon}<h3>${title}</h3></div>${body}</div>`
const empty=s=>`<p class="blank">${s}</p>`
const pct=z=>z?.total?Math.round(100*z.right/z.total)+'%':'—'
const fraction=s=>s?.total?s.right+'/'+s.total:'—'
const taskLabel=r=>h(r.label||modeLabel[r.mode])
const today=x=>x.date
const scheduleDate=(m,d)=>validDay(d)?(d<=m.date?'已到复习日':chineseDay(d)):'待确认'
const menu=(choices,selected,alias)=>`<nav class="switch">${choices.map(([id,label])=>press(alias+':'+id,label,'',String(selected)===String(id))).join('')}</nav>`
const topNames={week:'一周回顾',day:'学习日报',wrong:'错题本',map:'幼小衔接'}
const detailsTitle={plan:'学堂复习安排',skill:'能力跟踪',paper:'答题记录',question:'作答详情',evidence:'记录说明'}
const formatSkill=q=>q.tag?skills[q.tag].name:'知识点待归类'
const descriptor=x=>x.mode==='review'?'复习重做':x.mode==='transfer'?(x.independent?'同类换题':'换题重试'):x.independent?'首次作答':'重复题目'
const schoolStage=stage=>({preschool:'大班基础',entry:'入学适应',later:'后续学习',extra:'拓展观察'})[stage]
function initial(m){return {view:'week',date:m.date,weekEnd:m.date,span:30,stage:'preschool',filter:'all',subject:'all',limit:20,category:'all',nav:[]}}
function step(prev,action,m){
 const [verb,k]=action.split(':'),{nav,...prior}=prev
 if(verb==='back')return nav.length?{...nav.at(-1),nav:nav.slice(0,-1)}:initial(m)
 if(verb==='tab')return {...prior,view:k,date:k==='day'&&prev.view!=='day'?prev.weekEnd:prev.date,limit:20,nav:[],end:null}
 if(verb==='date'&&validDay(k)&&k<=m.date)return {...prev,view:'day',date:k,weekEnd:shift(m.date,-7*Math.floor((Date.parse(m.date)-Date.parse(k))/604800000))}
 if(verb==='days'&&[1,-1].includes(+k)){
  let d=shift(prev.weekEnd,7*Number(k));const end=d>m.date?m.date:d;return {...prev,weekEnd:end,date:prev.view==='day'?end:prev.date}
 }
 if(['filter','subject','stage','category'].includes(verb))return {...prev,[verb]:k,limit:20}
 if(verb==='span')return {...prev,span:+k,limit:20}
 if(verb==='more')return {...prev,limit:prev.limit+20}
 if(Object.hasOwn(detailsTitle,verb)||verb==='day')
  return {...prev,view:verb,ref:k,category:'all',...(verb==='skill'&&prev.view==='week'?{span:7,end:prev.weekEnd}:{}),date:verb==='day'?k:prev.date,limit:20,nav:[...nav.slice(-19),prior]}
 return prev
}
function tabs(active){return `<nav class="tabs" aria-label="工作台页面">${Object.entries(topNames).map(([id,name])=>press('tab:'+id,name,'',id===active)).join('')}</nav>`}
function calendar(m,v,active){
 const end=v.weekEnd,days=Array.from({length:7},(_,i)=>shift(end,i-6))
 const title=end===m.date?'近 7 天':'往期记录'
 return `<div class="weekline">${press('days:-1','上周','link')}<strong>${range(days[0],end)}</strong>${end<m.date?press('days:1','下周','link'):`<span>${title}</span>`}</div>
 <div class="calendar">${days.map(d=>{
  const a=dayReport(m,d)
  const name=a.kind==='warn'?'未达标':a.submitted.some(x=>x.mode==='weekly')?'周测':a.submitted.some(x=>x.mode==='final')?'测评':a.submitted.length?'已交卷':a.practice.length?'复习':a.kind==='ongoing'?'学习中':'未收到'
  return press('date:'+d,`<span>${'日一二三四五六'[new Date(d).getUTCDay()]}</span><b>${+d.slice(8)}</b><em>${name}</em>`,a.kind,d===active)
 }).join('')}</div>`
}
function questionLine(m,x,caption,positive=x.correct){
 const r=m.records[x.rec]
 return press('question:'+x.index,`<span class="line tight"><b>${subjects[x.sub]} · ${h(formatSkill(x))}</b><small>${stamp(x.date)}</small></span>
 <span class="txt">${h(x.prompt)}</span><span class="line tight"><small>${taskLabel(r)} · 第 ${Number(x.pos)} 题</small>
 <span class="${positive?'ok':'warn'}">${h(caption||(x.correct?'答对':'答错'))}</span></span>`,'item')
}
function focusItem(s){
 return press('skill:'+s.tag,`<span class="line">${icons[skills[s.tag].sub]}<strong>${h(s.title)}</strong></span><span class="desc">${h(s.body)}</span><span class="link">查看依据</span>`,'item feature')
}
function banner(title,note){return `<div class="hero">${plane}<h2>${title}</h2><p>${note}</p></div>`}
function stats(items){return `<div class="stats">${items.map(([num,title])=>`<div><b>${num}</b><span>${title}</span></div>`).join('')}</div>`}
function planHint(m) {
 const raw=m.raw
 if(!raw.active)return '第一轮可回看已保存的成绩和错题。第二轮开启后，才会按新规则安排换题。'
 if(!Array.isArray(raw.queue)||!Array.isArray(raw.pendingReview))return '暂未收到复习安排。'
 const r=m.waiting.size,t=m.queue.length
 return r||t?`原题待复习 ${r} 道，同类题 ${t} 道。孩子在学堂的「错题小练习」里完成。`:'目前没有待做的复习题。'
}
function weekPage(m,v){
 const w=analyse(m,7,v.weekEnd),now=v.weekEnd===m.date
 const cur=dayReport(m,v.weekEnd)
 let note=w.active?`${w.assessed} 天交卷 · ${w.missing?(w.rows.length?'能查到原题的错题有 '+w.mistakes.length+' 道。':'还没有完整题面。'):w.mistakes.length+' 道错题（去重）'}`:'这几天还没有收到交卷或复习记录。'
 if(cur.today?.started&&!cur.items.length&&now)note='已收到学习进度，暂时没有交卷记录。'
 const fresh=w.fresh.filter(x=>x.mode!=='transfer'),tests=w.fresh.filter(x=>x.mode==='transfer')
 const cards=focusList(w),good=cards.find(x=>w.levels.find(y=>y.id===x.tag).status==='ready')
 if(good&&cards.indexOf(good)>1)cards.splice(1,0,cards.splice(cards.indexOf(good),1)[0])
 let story=''
 const any=w.exams.filter(x=>x.mode==='daily').findLast?.(r=>w.exams.some(z=>z.index<r.index&&z.date===r.date&&z.day===r.day&&z.round===r.round&&z.mode==='daily'&&Object.keys(z.scores).some(k=>r.scores[k]?.right>z.scores[k].right)))
 if(any){
  const first=w.exams.find(z=>z.index<any.index&&z.mode==='daily'&&z.date===any.date&&z.day===any.day&&z.round===any.round&&Object.keys(z.scores).some(k=>any.scores[k]?.right>z.scores[k].right))
  const sub=Object.keys(first.scores).find(k=>any.scores[k]?.right>first.scores[k].right)
  story=press('day:'+any.date,`<span class="line">${icons[sub]}<strong>${subjects[sub]}有进步</strong></span><span class="desc">${chineseDay(any.date)}，当天两次交卷分别答对 ${fraction(first.scores[sub])} 和 ${fraction(any.scores[sub])}。点开可对照题目。</span>`,'item feature')
 }
 return `<div class="in">${calendar(m,v)}</div>`+banner(now?(cur.kind==='good'&&m.raw.mode==='weekly'?'今天周测已达标':'今天'+cur.text):'这 7 天的记录',note)+
 `<div class="in">${stats([[fraction(summary(fresh)),'新考题答对'],[fraction(summary(w.rows.filter(x=>x.mode==='review'||x.mode==='transfer'&&!x.independent))),'复习答对'],[fraction(summary(tests)),'换题答对']])}
 ${w.missing?muted('有 '+w.missing+' 次缺少完整题面，能力分析只使用可核实的逐题明细。','small'):''}
 ${subtitle('这一周的发现',press('evidence','统计说明','link'))}
 ${story+cards.slice(0,story?1:2).map(focusItem).join('')||muted(w.rows.length?'现有证据还不够判断长期表现。点日期可核对逐题记录。':'有逐题明细后，会在这里比较同类新题表现。')}
 ${w.unmapped?muted(w.unmapped+' 次作答暂未归类，仅保留作答记录。','small'):''}
 ${card('学堂复习安排 · 当前',`<p>${h(planHint(m))}</p>`+press('plan','查看复习安排','btn'))}
 ${subtitle('每天学了什么')}
 ${Array.from({length:7},(_,i)=>shift(v.weekEnd,-i)).map(date=>{
   const a=dayReport(m,date)
   return press('day:'+date,`<span>${chineseDay(date)}</span><span>${a.submitted.length?a.submitted.map(r=>Object.keys(r.scores).map(s=>subjects[s]).join('、')).filter((x,i,all)=>all.indexOf(x)===i).join(' · ').slice(0,18):a.text}</span>`,'mini')
 }).join('')}</div>`
}
function scoreLines(r){
 return Object.entries(r.scores).map(([k,s])=>`<span class="subscore">${subjects[k]} ${fraction(s)}</span>`).join('')
}
function activityLabel(a){
 const labels={teach:'待开始',work:'学习中',pass:'已达标',locked:'机会已用完',exam:'待完成'}
 const names={...subjects,w:'周测'}
 const list=Array.isArray(a.today?.entries)?a.today.entries:[]
 const parts=list.filter(x=>x&&Object.hasOwn(names,x.key)&&Object.hasOwn(labels,x.stage)).map(x=>{
  const state=x.stage==='exam'&&Number.isInteger(x.count)&&x.count>0?'已答 '+x.count+' 题':labels[x.stage]
  return names[x.key]+' · '+state
 })
 return parts.length?muted(parts.join('　'),'small'):''
}
function dayPage(m,v){
 const d=v.date,a=dayReport(m,d)
 const dayIndex=Math.floor((Date.parse(m.date)-Date.parse(d))/86400000/7)
 const status=a.submitted.length?`交卷 ${a.submitted.length} 次 · 卷面答错 ${a.submitted.reduce((n,r)=>n+Object.values(r.scores).reduce((count,t)=>count+t.total-t.right,0),0)} 次`:a.practice.length?`收到 ${a.practice.length} 次练习，暂未见本日交卷。`:a.today?.started?'有学习操作，尚未收到完整答卷。':'可能还没开始，也可能尚未同步。'
 return `<div class="in">${calendar(m,{...v,weekEnd:shift(m.date,-7*dayIndex)},d)}</div>`+banner(a.text,status)+`<div class="in">
 ${subtitle(chineseDay(d),a.submitted[0]?.mode==='daily'&&a.submitted[0]?.day?'第 '+Number(a.submitted[0].day)+' 学习日':a.submitted[0]?.mode==='weekly'?'周测日':'')}
 ${activityLabel(a)}
 ${a.today?.started&&Number.isInteger(a.today.answered)&&a.today.answered>0?muted('当天已收到 '+a.today.answered+' 次作答。','small'):''}
 ${a.submitted.map(r=>press('paper:'+r.index,`<span class="line tight"><b>${taskLabel(r)}</b><small>${h(r.device||'')}</small></span><span class="scores">${scoreLines(r)}</span><span class="link">${r.detail?'查看 '+r.total+' 道题':r.missedPositions.length?'错在第 '+r.missedPositions.join('、')+' 题 · 查看说明':'仅有成绩，查看说明'}</span>`,'item')).join('')||muted('当天暂无试卷。')}
 ${a.practice.length?subtitle('复习与换题',a.practice.length+' 次')+a.practice.map(r=>r.rows.map(q=>questionLine(m,q,descriptor(q)+' · '+(q.correct?'对':'错'))).join('')).join(''):''}
 ${a.wrong.length?subtitle('当日答错',a.wrong.length+' 次')+a.wrong.map(q=>questionLine(m,q)).join(''):''}
 ${muted('未达标的交卷同样显示。旧版分数可能只保留当时上传的有效记录。','small')}</div>`
}
function paperPage(m,v){
 const r=m.records[v.ref]
 if(!r)return empty('本次交卷记录不存在。')
 const rows=r.rows.filter(q=>v.category==='incorrect'?!q.correct:true)
 return `<div class="in">${subtitle(taskLabel(r),stamp(r.date))}<div class="scores">${scoreLines(r)}</div>
 ${r.detail?menu([['all','全部题目'],['incorrect','只看错题']],v.category,'category')+(rows.map(x=>questionLine(m,x)).join('')||empty('这套题全部答对。')):empty(r.missedPositions.length?'已核实第 '+r.missedPositions.join('、')+' 题答错。旧版没有完整题面和答案，不据此判断薄弱项。':'这次只保留了分数，无法恢复当时的题目和所选答案。')}</div>`
}
function wrongPage(m,v){
 const p=analyse(m,v.span)
 let problems=p.mistakes.filter(b=>(v.subject==='all'||b.last.sub===v.subject)&&(v.filter==='all'||v.filter===b.state||v.filter==='repeat'&&b.misses.length>1))
 const tabs=[['all','全部'],['scheduled','待复习'],['corrected','已改对'],['repeat','重复出错'],['unknown','待核实']]
 return `<div class="in">${spanMenu(v)}${menu([['all','四科'],...Object.entries(subjects)],v.subject,'subject')}${menu(tabs,v.filter,'filter')}
 ${subtitle('错题记录',problems.length+' 道')}
 ${muted('同一道题只列一次，按最近答错时间排列。复习结果看最新记录，点开可查每次作答。','small')}
 ${problems.slice(0,v.limit).map(b=>questionLine(m,b.misses.at(-1),reviewState(b),b.last.correct)).join('')||empty('这个范围没有能展示完整题面的错题。')}
 ${problems.length>v.limit?press('more','再看 20 道','btn soft'):''}
 ${positionsPage(p,v)}
 ${p.missing?muted('共 '+p.missing+' 次交卷缺少完整题面，不计入上方错题数。','small'):''}</div>`
}


function positionsPage(p,v){
 if(v.filter!=='all'&&v.filter!=='unknown')return ''
 const papers=p.exams.filter(r=>r.missedPositions.length&&(v.subject==='all'||r.scores[v.subject]))
 if(!papers.length)return ''
 return subtitle('旧记录 · 仅有题号')+papers.slice().reverse().slice(0,v.limit).map(r=>press('paper:'+r.index,
   '<span class="line tight"><b>'+taskLabel(r)+'</b><small>'+stamp(r.date)+'</small></span><span class="desc">答错了第 '+r.missedPositions.join('、')+' 题</span>','item')).join('')+(papers.length>v.limit?press('more','展开更多旧记录','btn soft'):'')
}
function spanMenu(v){return menu([[7,'7 天'],[30,'30 天'],[90,'90 天'],[0,'已载入全部']],v.span,'span')}
function mapPage(m,v){
 const a=analyse(m,v.span)
 const band=a.levels.filter(s=>s.stage===v.stage)
 const cnt=name=>band.filter(s=>s.status===name).length
 const overview=Object.keys(stages).map(k=>[k,schoolStage(k)])
 return `<div class="in">${subtitle('幼小衔接能力地图',press('evidence','怎么看','link'))}
 ${spanMenu(v)}
 ${menu(overview,v.stage,'stage')}
 <div class="band"><h3>${stages[v.stage]} · ${band.length} 项观察点</h3>
 <p>${({preschool:'以生活里的数量、故事、规律和观察为主。',entry:'一年级上学期会逐步学到的内容，无需在入学前学完。',later:'低年级后续的学习方向，具体顺序会随教材和教学进度变化。',extra:'兴趣和拓展分开看，答错不表示入学准备不足。'})[v.stage]}</p>
 ${stats([[cnt('ready'),'表现稳定'],[cnt('watch'),'重点跟踪'],[cnt('gather'),'继续观察'],[cnt('none'),'暂无记录']])}
 <p class="small">按不同题目首次作答统计。暂无记录的项目不算薄弱。</p></div>
 ${band.map(s=>press('skill:'+s.id,`<span class="line tight"><b>${h(s.name)}</b><span class="state ${s.status}">${flags[s.status]}</span></span>
 <span class="desc">${s.total?'新题首次答对 '+fraction(s)+' · '+s.dates+' 天有记录':s.items.length?'仅收到复习记录':h(s.goal)}</span>`,'item')).join('')}
 ${card('还需要线下观察','<p>整理物品、和同伴协作、表达需求、坚持完成任务等，没有办法仅靠手机答题判断。没有观察记录时，学堂不做推断。</p>')}
 <p class="small">参照《3–6 岁儿童学习与发展指南》、幼小科学衔接指导意见与义务教育课程标准。分项和阶段是学堂的观察建议，不代表入学门槛或同龄排名。</p></div>`
}
function skillPage(m,v){
 if(!Object.hasOwn(skills,v.ref))return empty('未能识别该项目。')
 const {current:s,previous:p}=compareSkill(m,v.span,v.ref,v.end||m.date)
 const waiting=m.queue.filter(q=>q.skill===s.id)
 const first=summary(s.virgin.filter(q=>exam(q))),trials=summary(s.tests)
 const own=s.repeats

 let advice=s.pattern||(s.relapsed?'有原题重做答对，后来另一道同类新题仍答错。':s.status==='watch'?'至少两道不同题目第一次答错，之后还没看到跨日新题答对的记录。':s.status==='ready'?'已有多天新题答对的记录，可以继续观察能否保持。':s.total?'不同题目的记录还不够稳定，暂不下结论。':'这个范围还没有可对比的新题。')
 const percent=(!s.total||!p?.total||s.total<4||p.total<4||s.dates<2||p.dates<2)?'两段都至少有 4 道不同新题、跨 2 天，才比较变化。':`前 ${v.span} 天新题首次答对率 ${pct(p)}，本期 ${pct(s)}。题目难度可能不同。`
 return `<div class="in">${subtitle(h(s.name),`<span class="state ${s.status}">${flags[s.status]}</span>`)}
 ${muted(subjects[s.sub]+' · '+stages[s.stage])}<p>${h(s.goal)}</p>
 ${v.end&&v.end!==m.date?muted('查看截至 '+v.end+' 的记录'):''}${spanMenu(v)}${stats([[fraction(first),'新考题答对'],[fraction(summary(own)),'重复题答对'],[fraction(trials),'换题答对']])}
 ${card('从答题里看到了什么',`<p>${advice}</p>`+muted(`共 ${s.total} 道新题，覆盖 ${s.dates} 天，首次答对 ${s.right} 道。`,'small'),lens)}
 ${p?`<div class="trend"><div><span>前 ${v.span} 天</span><b>${fraction(p)}</b></div><div><span>本期 ${v.span} 天</span><b>${fraction(s)}</b></div></div>${muted(percent,'small')}`:''}
 ${s.stage==='extra'?muted('兴趣拓展项目不纳入入学准备判断。','small'):''}
 ${strategies[s.id]?card(waiting.length?'学堂已安排练习':'适合的复习方式',`<p>${h(strategies[s.id])}</p>`+(waiting.length?press('plan','核对复习安排','link'):muted('仅为建议，暂未收到本项的待做换题。','small'))):''}
 ${subtitle('逐题依据',s.items.length+' 次作答')}
 ${s.items.slice().reverse().slice(0,v.limit).map(x=>questionLine(m,x,descriptor(x)+' · '+(rightLabel(x)))).join('')||empty('没有答题记录，暂时不能评估。')}
 ${s.items.length>v.limit?press('more','再看 20 条','btn soft'):''}
 ${press('evidence','查看判断规则','link')}</div>`
}
const rightLabel=x=>x.correct?'答对':'答错'
function questionPage(m,v){
 const x=m.rows[Number(v.ref)]
 if(!x)return empty('未找到这次作答。')
 const r=m.records[x.rec],path=m.history.get(x.qkey)
 const answer=shown
 const others=x.tag?m.rows.filter(z=>z.independent&&z.tag===x.tag&&z.id!==x.id):[]
 const original=x.originId?m.rows.find(z=>z.id===x.originId&&z.round===x.round&&z.sub===x.sub&&z.index<x.index):null
 const later=m.rows.filter(z=>z.mode==='transfer'&&z.originId===x.id&&z.round===x.round&&z.index>x.index)
 return `<div class="in">${subtitle(subjects[x.sub]+' · '+h(formatSkill(x)),stamp(x.date))}
 ${muted(taskLabel(r)+' · 第 '+Number(x.pos)+' 题'+(r.device?' · '+h(r.device):''))}
 <div class="box"><h3>${h(x.prompt)}</h3>${x.stimulus?muted('题目材料　'+h(x.stimulus)):''}
 ${x.options?.length&&Array.isArray(x.options)?muted('选项　'+x.options.map(answer).join('　'),'small'):''}
 <div class="responses"><span class="${x.correct?'ok':'warn'}">孩子选了 <b>${answer(x.chosen)}</b></span><span class="ok">正确答案 <b>${answer(x.answer)}</b></span></div>
 ${x.why?`<p>${h(x.why)}</p>`:''}</div>
 ${subtitle('同一道题的记录',path.length+' 次')}
 ${path.map(z=>press('question:'+z.index,`<span>${stamp(z.date)} · ${descriptor(z)}</span><span class="${z.correct?'ok':'warn'}">${answer(z.chosen)} · ${rightLabel(z)}</span>`,'mini',x.index===z.index)).join('')}
 ${original&&x.originId!==x.id?subtitle('换题前的原题')+questionLine(m,original):''}
 ${later.length?subtitle('之后的同类换题')+later.map(y=>questionLine(m,y)).join(''):''}
 ${x.tag?`${subtitle('同一能力的其他题目')}${others.filter(t=>!later.includes(t)&&t!==original).slice(-2).map(q=>questionLine(m,q)).join('')}${press('skill:'+x.tag,'查看这项能力的长期表现','btn soft')}`:muted('原题保留，暂时没有可靠的知识点分类。')}
 </div>`
}
function planPage(m){
 const pending=[...m.waiting].sort((a,b)=>a[1].localeCompare(b[1]))
 return `<div class="in">${subtitle('孩子在学堂自主复习')}
 ${muted(planHint(m))}
 ${m.raw.active?`<div class="call"><h3>练习不计入考试成绩</h3><p>原题答对后，如果题库里有合适且没做过的同类题，学堂会另选一天验证。不会增加正式试卷的题量，也不改变赛车资格。</p></div>`:''}
 ${m.queue.length?subtitle('同类题',m.queue.length+' 道')+m.queue.map(q=>Object.hasOwn(skills,q.skill)?
 press('skill:'+q.skill,`<span class="line tight"><strong>${h(skills[q.skill].name)}</strong><small>${scheduleDate(m,q.due)} · ${q.retry?'重试':'换题'}</small></span><span class="desc">${h(strategies[q.skill]||'同类练习')}</span>`,'item'):muted('未分类 · '+scheduleDate(m,q.due))).join(''):''}
 ${pending.length?subtitle('原题',pending.length+' 道')+pending.map(([id,d])=>{
  const x=m.rows.find(z=>z.round===2&&!z.correct&&z.id===id)
  return x?questionLine(m,x,scheduleDate(m,d)):muted('原题明细暂缺 · '+scheduleDate(m,d))
 }).join(''):''}
 ${subtitle('已经做过的换题')}
 ${m.rows.filter(q=>q.mode==='transfer').slice(-12).reverse().map(x=>questionLine(m,x)).join('')||empty('还没有收到换题作答。新题做完后才显示题目和答案。')}</div>`
}
function evidencePage(){
 return `<div class="in guide">
 <h2>先看证据，再看变化</h2>
 <p>日期按北京时间。周报覆盖连续 7 个自然日，学习日按实际进度推进。周测继续跟随学堂的安排。</p>
 <h3>每天学了没</h3><p>先看云端的学习动作和交卷记录。网络没同步，或早期只保留了最高分，都会让记录不完整。当天没收到记录时，不判定孩子没有学习。</p>
 <h3>不同题和重复题</h3><p>同一题号或题目材料、选项与答案相同的原题，在已载入档案中只算一次新题。新考题与学堂换题分开列，原题复习和重复试卷保留每一次。没有逐题明细的分数不用于判断能力。</p>
 <h3>学堂的观察规则</h3><p>跨至少 2 天、至少 4 道不同的新题、首次答对率达 80%，且最后一次错题后另一天有新题答对，标为“表现稳定”。若从未答错则无须补测。至少两道新题答错、之后还没在另一天答对新题，标为“重点跟踪”。其余有证据的项目先观察。</p>
 <p>这是工作台的初步提示，不是官方入学评分。答题结果不能证明孩子独立完成，也不能单凭选项认定粗心或不专心。</p>
 <h3>四个观察范围</h3><p>大班基础、入学适应和后续学习用于看下一步，兴趣拓展单独展示。入学还有身心、生活和社会准备，不能用答题得分代替。能力数量仅指学堂跟踪的项目。学校教材、进度可能不同。</p>
 <h3>资料依据</h3><p>教育部《3–6 岁儿童学习与发展指南》《关于大力推进幼儿园与小学科学衔接的指导意见》及义务教育数学、语文课程标准（2022 年版）。</p>
 </div>`
}
function page(m,v,preview=false){
 const nested=!!detailsTitle[v.view]||v.nav.length>0
 const section=({week:weekPage,day:dayPage,wrong:wrongPage,map:mapPage,plan:planPage,paper:paperPage,question:questionPage,evidence:evidencePage,skill:skillPage})[v.view]
 const head=nested?`${press('back','返回','link')}<h1>${detailsTitle[v.view]||topNames[v.view]}</h1>`:`${lion}<h1>家长工作台</h1>`
 const extra=preview?'示例数据':press('refresh','刷新','link')
 return `${defs}<div class="sheet"><header>${head}<small>${extra}</small></header>
 ${!nested?tabs(v.view):''}
 ${m.partial?`<div class="warn banner">当前为部分记录，统计可能变化。${press('older','加载更早记录','link')}</div>`:''}
 ${m.invalid?`<div class="warn banner">有 ${m.invalid} 条明细无法核实，已跳过不可靠的部分。</div>`:''}
 ${section(m,v)}
 <footer>${nested?press('back','返回上一页','btn soft'):''}
 ${preview?'小狮子学堂 · 演示数据，与正式学习记录隔离':'数据截至 '+h(m.date)+' · 仅供家长查看'}
 </footer></div>`
}
function install(root,m,preview=false,command=()=>{}){
 let v=initial(m)
 const go=(action,initialDraw=false)=>{
  if(['refresh','older'].includes(action))return command(action)
  if(!initialDraw)v=step(v,action,m)
  const scroll=action==='more'?root.querySelector('.sheet')?.getBoundingClientRect().top:null
  root.innerHTML=page(m,v,preview)
  if(!initialDraw){
   const top=root.querySelector('.sheet')
   if(scroll!=null)window.scrollBy(0,top.getBoundingClientRect().top-scroll)
   else top.scrollIntoView({block:'start'})
  }
 }
 root.onclick=e=>{
  const el=e.target.closest('button[data-go]')
  if(el&&root.contains(el))go(el.dataset.go)
 }
 go('',true)
 return ()=>{root.onclick=null;root.replaceChildren();m=null}
}

