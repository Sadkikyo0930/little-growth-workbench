
'use strict'
const $=s=>document.querySelector(s),app=$('#app'),rep=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('')
const paths={
sound:'<path d="M3 9h4l5-5v16l-5-5H3z" fill="currentColor"/><path d="M16 8q4 4 0 8m3-11q7 7 0 14"/>',
mute:'<path d="M3 9h4l5-5v16l-5-5H3z" fill="currentColor"/><path d="m16 9 5 6m0-6-5 6"/>',
home:'<path d="M2 11 12 3l10 8M5 10v11h5v-7h4v7h5V10"/>',
tick:'<path d="m4 12 5 5L20 6" stroke-width="3.4"/>',
play:'<path d="M7 4v16l13-8Z" fill="currentColor"/>',
again:'<path d="M3 5v6h6M3 11a9 9 0 1 1 2 7"/>',
star:'<path d="m12 2 3 6.4 7 1-5 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5-5 7-1Z" fill="currentColor"/>',
flag:'<path d="M4 22V3q4-2 8 0t9 0v11q-5 2-9 0t-8 0" /><path d="M5 3h4v5h-4zm4 5h4v6H9zm4-4h4v5h-4zm4 5h4v5h-4z" fill="currentColor" stroke="none"/>',
lamp:'<path d="m7 21 2-12h6l2 12M5 21h14M7 9h10M9 9V5h6v4M7 5l5-4 5 4M2 6l3 1m14 0 3-1M9 17l7-3"/>',
swap:'<path d="M3 7h17l-4-4M21 17H4l4 4"/>',
ear:'<path d="M5 10a7 7 0 1 1 12 5c-2 2-1 6-5 6-2 0-3-1-3-3M9 10a3 3 0 1 1 5 2l-2 2"/>'
}
const svg=(view,b,css='')=>`<svg aria-hidden="true" class="${css}" viewBox="${view}" xmlns="http://www.w3.org/2000/svg">${b}</svg>`
const ic=k=>svg("0 0 24 24",`<g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">${paths[k]}</g>`,'ic')
const btn=(key,label,cl='',more='')=>`<button type="button" data-k="${key}" class="${cl}" ${more}>${label}</button>`
const keys=['e1','s1','c1','m1','m2','e2','c2','e3','m3','s2']
const lessons=[
['果酱和小羊','帮小羊找到押韵的出发口令。','果酱篮装好了，开车去海边试试路！'],
['赛车为什么会停','四条路都通往森林，哪条滑得最远？','找到了最滑的路！小白兔在桥边等我们。'],
['白兔背上的水壶','小兔的路牌散了，帮它找回同韵母的字。','水壶还给了小兔。桥那边还缺几捆木棒！'],
['一捆有多少','小白兔要修桥，帮它捆好木棒。','木桥修好了！今晚就住在森林小屋。'],
['十位和个位','小屋的两块门牌弄反了，帮小羊找到房间。','房门开了！小羊想听一个睡前故事。'],
['红色小床','读出小床的晚安口令，哄小羊睡觉。','晚安，小羊！花园里有只小猫在等你。'],
['小猫追球','皮球滚进花园，用相同韵母找到它。','小猫抱住了球，球里藏着一张字母地图！'],
['元音侦探','找出单词里的元音字母，读懂地图。','地图上画着一条小路，直通山顶灯塔！'],
['给号码排队','山脚下堵车了，给三辆赛车排好队。','赛道空出来了，去试试山顶的大滑坡吧！'],
['斜坡上的小车','从斜坡松手，让赛车把星光送到塔下。','赛车滑到坡底，带来的星光照亮了海湾！']]
const days=[
['海风起跑线','灯塔岛的五盏航标灯熄灭了！小狮子和小羊开着 8 号车，邀请你一起去点亮它们。'],
['小兔的木桥','桥板松了，小白兔也迷了路。找回水壶，捆好木棒，帮大家过桥吧！'],
['森林晚安屋','天黑了，两块门牌却挂反了。找到小羊的房间，和它说声晚安。'],
['花园里的线索','一颗皮球从花丛里蹦了出来。跟着小猫，找出通往灯塔的秘密地图！'],
['山顶灯塔赛','最后一站！山脚的发车区挤满了赛车，排好队，再试试大斜坡。']]
keys.push(...windKeys,...echoKeys,...lakeKeys,...pineKeys,...bayKeys)
lessons.push(...windLessons,...echoLessons,...lakeLessons,...pineLessons,...bayLessons)
days.push(...windDays,...echoDays,...lakeDays,...pineDays,...bayDays)
const chapter=()=>Math.floor(day/5)*5
const islandNames=['灯塔岛','风车岛','回声谷','花灯湖','松果山','星光湾']
const island=()=>islandNames[chapter()/5]
const subjects={e:'英语',s:'科学',c:'语文',m:'数学'}
const sound=new Audio(),fx=new Audio()
let mute=false,timers=[],frame=0,toastT,day=0,index=0,mode='',st={},busy=false
const saveKey='lion.island.first5.v1'
const lessonParams=window.parent!==window&&new URLSearchParams(location.search).has('nonce')?new URLSearchParams(location.search):null
let record={marks:[],d:0}
if(!lessonParams)try{let old=JSON.parse(localStorage.getItem(saveKey));if(Array.isArray(old?.marks)&&Number.isInteger(old.d)&&old.d>=0&&old.d<days.length)record=old}catch{}
day=record.d
function save(){if(lessonParams)return;record.d=day;try{localStorage.setItem(saveKey,JSON.stringify(record))}catch{notice('此窗口无法保存，关闭后会重新开始。')}}
function done(i){return record.marks.includes(i)}
const lit=i=>done(i*2)&&done(i*2+1),lights=()=>[0,1,2,3,4].filter(i=>lit(i+chapter())).length
const after=(fn,ms)=>timers.push(setTimeout(fn,ms))
function stop(){cancelReading();fx.pause();timers.forEach(clearTimeout);timers=[];cancelAnimationFrame(frame);busy=false;clearTimeout(toastT);$('#toast').className=''}
function notice(s){let n=$('#toast');n.innerText=s;n.className='up';clearTimeout(toastT);toastT=setTimeout(()=>n.className='',2400)}
const wordFile=w=>['rabbit','apple','banana'].includes(w)?w:'word-'+w
function effect(k='click'){if(!mute){fx.src='a/'+k+'.mp3';fx.volume=.42;fx.play().catch(()=>{})}}

const soundSwitch=()=>btn('mute',ic(mute?'mute':'sound'),'round',`aria-label="${mute?'开启声音':'关闭声音'}"`)
const replay=(k='repeat',name='再听')=>btn(k,ic('ear')+name,'link')
const go=(txt='下一步',key='next',ico='play')=>btn(key,ic(ico)+txt,'gold')
const art=d=>`<div class="art a${d}" role="img" aria-label="${days[d][0]}"></div>`
const bulbs=(half=false)=>`<div class="bulbs" aria-label="已点亮 ${lights()} 盏灯">${rep(5,j=>{let i=j+chapter();return `<span class="${lit(i)?'on':half&&(done(i*2)||done(i*2+1))?'half':''}">${ic('star')}</span>`})}</div>`
function render(html,name){mode=name;app.className=name;app.innerHTML=html;window.scrollTo(0,0)}
function home(d=day,read=false){
 stop();day=d;save();
 let count=lights()
 render(`<section class="postcard"><div class="hero">${art(d)}<div class="edge"></div></div>
 <div class="mast"><div class="logo">${badge()}<h1>小狮子成长冒险记</h1></div>${soundSwitch()}</div>
 <div class="chapters" role="group" aria-label="选择章节">${[0,5,10,15,20,25].map(i=>btn("d"+(i===chapter()?day:i),islandNames[i/5]+`<small>${i+1}–${i+5} 天</small>`,"",`aria-pressed="${i===chapter()}"`)).join("")}</div>
 <section class="desk">
 <nav aria-label="学习日">${rep(5,j=>{let i=j+chapter();return btn('d'+i,`<b>${lit(i)?ic('star'):i+1}</b><small>第${i+1}天</small>`,`${i===d?'here':''} ${lit(i)?'lit':''}`,`aria-pressed="${i===d}" aria-label="第${i+1}天"`)})}</nav>
 <div class="story"><div class="bar"><h2>${days[d][0]}</h2>${replay('repeat','听今天的课')}</div><p>${days[d][1]}</p></div>
 <div class="tasks">${[d*2,d*2+1].map(i=>{let sub=keys[i][0];return btn('l'+i,`<span class="subject ${sub}">${symbols(sub)}</span><span class="taskText"><small>${subjects[sub]} · 任务${i%2+1}</small><b>${lessons[i][0]}</b></span><i class="action ${done(i)?'solved':''}">${ic(done(i)?'tick':'play')}</i>`,'task',`aria-label="${lessons[i][0]}${done(i)?'，已完成':''}"`)}).join('')}</div>
 <div class="foot">${ic("lamp")}<b>${island()}</b><span>已点亮 ${count} / 5</span>${bulbs()}${count===5?btn("final","看结局","link"):''}</div>
 </section></section>`,'home')
 if(read)readPage()
}
function badge(){return `<span class="logoMark">${ic('lamp')}</span>`}
function symbols(k){
 let body={e:`<path d="M4 9l17-3v21L4 31z" fill="#fff9ea"/><path d="m21 6 16 4v21l-16-4z" fill="#c1edf6"/><path d="M21 6v21" stroke="#73add3" stroke-width="2"/><text x="13" y="23" text-anchor="middle" font-size="14" font-weight="900" fill="#1e63ac">A</text><text x="29" y="23" text-anchor="middle" font-size="14" font-weight="900" fill="#1e63ac">a</text>`,
 c:`<path d="M6 31l4-10L28 3l9 9-18 18-12 3" fill="#ffde69"/><path d="M6 34l4-13 9 9z" fill="#fff6d3"/><path d="M6 34l2-6 4 4" fill="#182f48"/><path d="m26 5 9 9" stroke="#fff" stroke-width="4"/>`,
 m:`<g fill="#fff"><rect x="13" y="3" width="14" height="14" rx="3"/><rect x="4" y="19" width="14" height="14" rx="3"/><rect x="21" y="19" width="14" height="14" rx="3"/></g><path d="M18 9h5m-2-3v6m-13 14h6" stroke="#ef6928" stroke-width="2.4"/><circle cx="28" cy="26" r="3" fill="#f77938"/>`,
 s:`<path d="M14 4h12M17 5v9L7 30q-2 4 3 4h20q5 0 3-4L23 14V5" fill="none" stroke="white" stroke-width="3.5" stroke-linecap="round"/><path d="M15 21h10l6 10H9" fill="#ffde44"/><circle cx="28" cy="12" r="2.5" fill="#fdf0bd"/>`}[k]
 return svg('0 0 40 38',body)
}
function start(i,step=0){
 stop();index=i;day=i>>1;save();st={step,r:0,taps:0,seen:[],order:[],num:0,swap:false,sel:0};let sub=keys[i][0]
 render(`<section class="lesson"><header>${btn('home',ic('home'),'round',`aria-label="回到${island()}"`)}<div><small>第 ${day+1} 天　·　${subjects[sub]}</small><h1>${lessons[i][0]}</h1></div>${soundSwitch()}</header>
 <div class="playArea"><aside>${art(day)}<div class="goal"><b>${ic('flag')} 第 ${i%2+1} 个任务</b><p>${lessons[i][1]}</p></div></aside>
 <div class="panel"><div class="bar"><div id="step"></div>${replay('repeat','听讲解')}</div><div id="content"></div>
 <div id="feedback" role="status"></div><div id="buttons"></div></div></div></section>`,'course')
 paint();readPage(true)
}
function show(label,title,info,board,buttons='',feedback=''){
 $('#step').innerHTML=label
 $('#content').innerHTML=`<h2>${title}</h2><p class="inst">${info}</p><div class="board">${board}</div>`
 $('#buttons').innerHTML=buttons;tip(feedback);controls()
}
function tip(t='',good=false){let el=$('#feedback');if(el){el.innerHTML=t;el.className=good?'yes':''}}
function right(t,next='继续',k='next'){
 effect();tip(ic('tick')+t,true);messageVoice(t);st.ok=true;$('#buttons').innerHTML=go(next,k)
 if(index===3)document.querySelectorAll('.add button').forEach(el=>el.disabled=true)
 if(index===4&&st.step===1)$('[data-k=swap]').disabled=true
}
function wrong(t,b){
 tip(t);messageVoice(t);if(b){b.classList.remove('shake');void b.offsetWidth;b.classList.add('shake')}
}
function quiz(q,choices,n,hint,why,pass='完成任务'){
 st.ans=n;st.hint=hint;st.why=why;st.pass=pass
 let b=choices.map((v,i)=>btn('q'+i,v,'pick')).join('')
 show('独立挑战',q,'选一选，想好了就点一下。',`<div class="row picks">${b}</div>`)
}
function paint(){if(index>=10)return windPaint();[rhyme,track,pinyin,bundles,place,rhyme,pinyin,vowel,queue,slope][index]()}
function advance(){st.ok=false;st.swap=false;if(index===3)st.num=0;st.step++;st.r=0;st.seen=[];st.taps=0;st.sel=0;st.order=[];paint()}
function finish(){
 stop();let first=!done(index);if(first)record.marks.push(index);save()
 let both=lit(day),all=lights()===5,other=index^1
 const lead=!first?'再挑战成功！':both?`第 ${day+1} 站，点灯成功！`:'第一颗星到手！'
 const msg=!first?'你又完成了一次「'+lessons[index][0]+'」。每个任务只收集一颗星。':both?lessons[day*2+1][2]:index%2===0?lessons[index][2]:'还有一个任务，集齐两颗星就能点亮今天的灯。'
 render(`<section class="award"><div class="post">${art(day)}<div class="burst"></div></div><article>${bulbs(true)}<h2>${lead}</h2><p>${msg}</p>
 ${all?go(chapter()===25?'去看烟花':chapter()===20?'登上山顶':chapter()===15?'去看花灯':chapter()===10?'看影子戏':chapter()?'参加晚宴':'点亮灯塔','final','lamp'):both?go(day<chapter()+4&&!lit(day+1)?'去第 '+(day+2)+' 天':'去下一站','daynext','flag'):go(lessons[other][0],'l'+other)}
 ${btn('home',ic('home')+'回到'+island(),'link')}</article></section>`,'ending')
 readPage()
}
function finale(){
 stop();if(chapter()===25)return bayFinal();if(chapter()===20)return pineEnd();if(chapter()===15)return lakeEnd();if(chapter()===10)return echoEnd();if(chapter())return windEnd()
 render(`<section class="award last"><div class="post">${art(4)}<div class="burst"></div></div><article>${bulbs()}<h2>灯塔岛，亮起来了！</h2><p>五盏灯照亮了回家的航线。小羊挥着小旗说，下一次冒险，我还要和你一起去！</p><strong>5 个学习日　·　10 个任务全部完成</strong>${go('前往风车岛','d5','flag')}${btn('home',ic('home')+'重温冒险','link')}</article></section>`,'ending');readPage()
}


const eng=[
 {family:['jam','ham','ram','dam'],gloss:['果酱','火腿','公羊','水坝'],beats:['jam','rabbit','apple','ham'],seg:['jam','rab · bit','ap · ple','ham'],count:[1,2,2,1]},
 {family:['bed','red','fed','led'],gloss:['床','红色的','喂过','带领过'],beats:['bed','banana','red'],seg:['bed','ba · na · na','red'],count:[1,3,1]}]
const engData=()=>eng[index===0?0:1]
const listButtons=(arr,labels)=>`<div class="tiles">${arr.map((w,i)=>btn("w"+i,`${ic("sound")}<span>${w[0]}<em>${w.slice(1)}</em></span><small>${labels[i]}</small>${st.seen.includes(i)?ic('tick'):''}`,'word '+(st.seen.includes(i)?'heard':''))).join('')}</div>`
function rhyme(){
 let {step,r,taps,seen}=st,{family,gloss,beats,seg,count}=engData()
 if(!step)return show('听一听 · '+seen.length+'/4','找到相同的小尾巴','点四张词卡听一听，橙色的部分读起来像吗？',listButtons(family,gloss),seen.length===4?go("一起拍手"):'',seen.length===4?'每个词都只用拍一下。':'')
 if(step===1){
 let w=beats[r],yes=st.ok,model=st.model
 let picture=svg('0 0 90 88','<g stroke="#79411c" stroke-width="3" stroke-linecap="round"><g transform="translate(18,-6) rotate(17 45 44)"><path fill="#f8a347" d="M31 76Q16 69 16 49V26a5 5 0 0 1 10 0V14a5 5 0 0 1 10 0V8a5 5 0 0 1 10 0v7a5 5 0 0 1 10 0v30l7-6q10-5 9 6L54 74Z"/></g><g transform="rotate(-22 40 48)"><path fill="#ffce5c" d="M26 79Q9 73 9 54V32a5 5 0 0 1 10 0V20a5 5 0 0 1 10 0V14a5 5 0 0 1 10 0v7a5 5 0 0 1 10 0v29l7-7q10-5 9 6L47 80Z"/><path d="M19 30v17m10-27v23m10-23v22m7 25q0-8 6-15" fill="none"/></g><path d="m8 12-4-5m12 0-1-5m57 9 6-4" stroke="#de6410" stroke-width="4"/></g>','hands')
 show(`拍手数音节 · ${r+1}/${beats.length}`,'这个词拍几下？','听完单词，点小手打拍子，再点「拍好了」。',`<div class="beats">${btn("hear",ic('sound')+`<b>${yes||model?seg[r]:w}</b>`,'listenWord')}<div class="beans">${rep(3,i=>`<i class="${i<taps?'filled':''}"></i>`)}</div>${btn('clap',picture+`<strong>拍手　${taps} 下</strong>`,'clap',yes?'disabled':'')}</div>`,yes?go(r+1===beats.length?'挑战口令':'下一个词','beatNext'):btn('clearBeat',ic('again')+'重拍','soft')+go('拍好了','count','tick'),yes?`${seg[r]}，正好 ${count[r]} 拍！`:model?'看中间的分隔点，一小段拍一下。':'')
 }else{
 const root=family[0],arr=index===0?['bed','ram','pen']:['red','sun','jam']
 st.ans=index===0?1:0;st.why=`${root} 和 ${arr[st.ans]} 的尾音相同。`;st.hint='先听蓝色单词，再点每张卡的小喇叭比较尾音。';st.pass='完成任务';st.listen=arr
 show('独立挑战',`谁和 ${root} 押韵？`,'点喇叭先听，再点单词选出你的口令。',`<div class="earTest">${btn('hear',ic('sound')+root,'listenWord')}<div class="row">${arr.map((w,i)=>`<div>${btn('sample'+i,ic('sound'),'round',`aria-label="听 ${w}"`)}${btn('q'+i,w,'pick')}</div>`).join('')}</div></div>`)
 }
}
function beatListen(){let a=engData();return wordFile(st.step===1?a.beats[st.r]:a.family[0])}
const finals=[
 [['白','bái','ai','爱','ài','开','kāi'],['背','bèi','ei','飞','fēi','飞','fēi'],['水','shuǐ','ui','灰','huī','嘴','zuǐ']],
 [['猫','māo','ao','猫','māo','跑','pǎo'],['走','zǒu','ou','手','shǒu','手','shǒu'],['球','qiú','iu','球','qiú','牛','niú']]]
const group=()=>finals[index===2?0:1]
function pinyin(){
 let a=group(),r=st.r
 if(!st.step)return show('听韵母 · '+st.seen.length+'/3','听听它们的尾音','点卡片，听一个韵母相同的例子。',`<div class="row han">${a.map(([ch,py,f,ex],i)=>btn('f'+i,`${ic("sound")}<span>${py}</span><b>${ch}</b><em>${f}</em><small>${st.seen.includes(i)?ch+' · '+(ch===ex?a[i][5]:ex):'听一听'}</small>`,st.seen.includes(i)?'heard':'')).join('')}</div>`,st.seen.length===3?go("帮它找朋友"):'',st.seen.length===3?'同一个韵母，可以有不同的声调。':'')
 if(st.step===1){
 let t=a[[1,0,2][r]],order=[[2,1,0],[0,2,1],[1,0,2]][r]
 let friends=index===6?[['跑','pǎo'],['走','zǒu'],['牛','niú']]:a
 st.ans=order.indexOf([1,0,2][r]);st.hint=`${t[3]} 的韵母是 ${t[2]}。再看看下边的拼音。`;st.why=t[3]+' 和 '+friends[[1,0,2][r]][0]+' 的韵母都是 '+t[2]+'。'
 show('听音配对 · '+(r+1)+'/3','它和谁的韵母一样？','点上面的字听发音，再点下面的朋友。',`<div class="match">${btn('hear',`${ic("sound")} ${t[3]} <small>${t[4]}</small>`,'listenWord')}<div class="row han">${order.map(i=>btn('q'+order.indexOf(i),`<span>${friends[i][1]}</span><b>${friends[i][0]}</b>`,'pick')).join('')}</div></div>`)
 }else if(index===2)quiz('“嘴” zuǐ 和谁同韵？',['飞 fēi','白 bái','水 shuǐ'],2,'嘴的韵母是 ui，找一找谁也有 ui。','水和嘴的韵母都是 ui。')
 else quiz('“草” cǎo 和谁同韵？',['猫 māo','走 zǒu','球 qiú'],0,'看看 cǎo 最后两个字母。','猫和草的韵母都是 ao。')
}
const animal=['cat','pen','pig','sun'],zh=['小猫','钢笔','小猪','太阳']
function vowel(){
 let {r,step,seen}=st
 if(!step)return show('探索字母 · '+seen.length+'/4','找出藏起来的元音','点开地图上的词，听一听哪个字母亮了。',`<div class="tiles">${animal.map((w,i)=>btn('v'+i,`${ic('sound')}<span>${w[0]}<em>${w[1]}</em>${w[2]}</span><small>${zh[i]}</small>`,'word vowel '+(seen.includes(i)?'heard':''))).join('')}</div>`,seen.length===4?go('开始侦查'):'','常见的元音字母有 a、e、i、o、u。')
 if(step===1){
 let words=['sun','cat','pig','pen'],mix=[['s','n','u'],['a','c','t'],['p','i','g'],['n','e','p']],w=words[r];st.vword=w
 st.ans=mix[r].indexOf(w[1]);st.why=`${w} 的元音字母是 ${w[1]}。`;st.hint='再听听中间的声音，对照 a、e、i、o、u 找一找。'
 show('元音侦探 · '+(r+1)+'/4','补上丢失的元音字母','点一下单词听读音，再把字母送回去。',`<div class="match">${btn('hear',ic('sound')+w[0]+' _ '+w[2],'listenWord')}<div class="row picks">${mix[r].map((v,i)=>btn('q'+i,v,'pick')).join('')}</div></div>`)
 }else quiz('cat 有几个辅音字母？',['1 个','2 个','3 个'],1,'先拿走元音字母 a，数数剩下的字母。','c 和 t 是两个辅音字母。')
}
function roundNext(){
 st.ok=false;st.r++;st.model=false;st.taps=0
 const last=index===7?4:index===2||index===6?3:engData().beats.length
 if(st.r===last)advance();else paint()
 readPage()
}
function autoWord(){readQueue({name:focusWord(),node:$('[data-k=hear]')})}
function choose(i,b){
 if(st.ok)return
 cancelReading()
 if(i!==st.ans){wrong(st.hint,b);return}
 b.classList.add("correct")
 let more=[2,6,7].includes(index)&&st.step===1
 if(index===7&&more)$('[data-k=hear]').innerHTML=ic('sound')+st.vword
 right(st.why,more?(st.r===(index===7?3:2)?'独立挑战':'下一题'):st.pass,more?'roundNext':'finish')
}


const sticks=(n,units=false)=>`<div class="sticks ${units?'singles':''}">${rep(n,()=>units?'<i></i>':`<span>${'<i></i>'.repeat(10)}</span>`)}</div>`
const flag=n=>`<strong class="target">${ic('flag')} ${n}</strong>`
function bundles(){
 let n=st.num,step=st.step,t=step===0?10:step===1?34:52
 if(step>2)return quiz('4 捆和 3 根是多少？',['34','43','47'],1,'一捆是 10 根，4 捆先算成 40。','40 加上 3 就是 43。')
 let bn=Math.floor(n/10),one=n%10
 show(step===0?'先捆一捆':'修桥备料 · '+step+'/2',step?`搭出小旗上的数量`:'数满十根，捆成一捆',step?'可以加一捆，也可以加一根。':'点「加一根」，看看第十根进来时会发生什么。',`<div class="counter">${flag(t)}<b>已有 ${n} 根</b></div><div class="wood"><div>${sticks(bn)}<small>${bn} 捆十</small></div><div>${sticks(one,true)}<small>${one} 个一</small></div></div><div class="row add">${btn('undo',ic('again')+'撤回','soft',!st.order.length?'disabled':'')}${step?btn('ten','＋ 一捆','soft'):''}${btn('one','＋ 一根','gold')}</div>`,step?go('数好了','countWood','tick'):'')
 if(!step&&n===10)right('10 个一，刚好换成一捆十！','试试搭 34')
}
function place(){
 if(st.step===2)return quiz('64 里面的 6 表示多少？',['6','60','4'],1,'左边是十位，十位的 6 代表六捆。','6 个十是 60，4 个一是 4。')
 let nums=st.step?[2,5]:[4,6];if(st.swap)nums.reverse()
 let [a,b]=nums
 show(st.step?'自己试试':'门牌实验室',st.step?'请挂出五十二号门牌':'交换 46 的两个数字','左边放整捆，右边放单根。看看木棒怎么变。',`<div class="place">${nums.map((n,i)=>`<div><small>${i?'个位':'十位'}</small><b>${n}</b>${sticks(n,i===1)}<strong>${i?n:n*10} 根</strong></div>`).join('')}</div>${btn('swap',ic('swap')+'交换位置','soft swap')}`,st.step?go('挂好了','placeCheck','tick'):st.swap?go("帮小羊找门牌"):'',st.step?'':st.swap?'4 跑到了个位，40 根变成了 4 根。':'十位是 4，表示 40 根。')
}
function queue(){
 let nums=[[52,32,37],[64,46,42],[21,31,23]][st.step]
 if(!nums)return quiz('选出比 58 更大的号码',['48','55','61'],2,'先比十位，哪个十位比 5 大？','6 个十比 5 个十多。')
 let s=st.order
 show('出发顺序 · '+(st.step+1)+'/3','从小到大点赛车','先看十位，十位相同再比个位。',`<div class="lineup">${rep(3,i=>`<strong>${s[i]??'?'}</strong>`+(i<2?'<i>＜</i>':''))}</div><div class="row cars">${nums.map((n,i)=>btn('car'+n,car(['#e94f31','#1575cb','#12a972'][i],n)+`<b>${n}</b>`,'racer',s.includes(n)?'disabled':'')).join('')}</div>`,btn("undo",ic('again')+"撤回",'soft',s.length?'':'disabled')+btn('checkQ','确认顺序','gold',s.length===3?'':'disabled'))
}
function car(color='#e9412e',n=8){
 return svg('0 0 110 60',`<ellipse cx="55" cy="53" rx="51" ry="5" fill="#102b4340"/><g stroke="#152e48" stroke-width="2.5" stroke-linejoin="round"><path d="m7 14 16 1 5 13-16 2z" fill="${color}"/><path d="M4 40Q6 23 24 23L35 9Q39 4 48 5h14q7 0 11 7l10 13q17 0 21 10l3 10q-51 7-102 0Z" fill="${color}"/><path d="M32 23l11-13h19q5 0 13 14Z" fill="#b2effe"/><path d="M52 10v14"/><path d="M42 39h26" stroke="white" stroke-width="5"/><path d="M94 31h7l3 6H94Z" fill="#fff5ac"/>${[24,82].map(x=>`<g class="tire" style="transform-origin:${x}px 45px"><circle cx="${x}" cy="45" r="13" fill="#132b45"/><circle cx="${x}" cy="45" r="8" fill="#d4ecf8"/><path d="M${x-6} 45h12m-6-6v12"/><circle cx="${x}" cy="45" r="3" fill="#ffc844"/></g>`).join('')}</g><circle cx="54" cy="35" r="12" fill="#fffdf0"/><text x="54" y="41" font-size="16" font-weight="1000" fill="#142d48" text-anchor="middle">${n}</text>`,'car')
}
const roads=['冰面','柏油路','草地','沙地'],distance=[8,6,4,2],heights=['低','中','高']
function track(){
 let r=st.r,s=st.seen
 if(st.step===0)return show('先猜一猜','小车在哪儿滑得最远？','同一辆车，从同一起点出发，一开始跑得一样快。',`<div class="tiles roads">${roads.map((x,i)=>btn('guess'+i,`<i class="surface road${i}">${car()}</i><b>${x}</b>`)).join('')}</div>`,'','选一条路试试，猜错了也没关系。')
 if(st.step===2)return quiz('想早点停下，选哪条路？',['冰面','沙地','柏油路'],1,'阻力越大，滑出去的格子越少。','沙地上只滑了 2 格，很快就停下了。')
 show('换路面 · '+s.length+'/4','看看能滑出几格','点一条路让小车滑出去。起点和出发速度都不变。',`<div class="lanes">${roads.map((x,i)=>btn('road'+i,`<span>${x}</span><div class="lane road${i}"><div class="distance" style="width:${s.includes(i)?distance[i]*12.5:0}%"></div><div class="auto" style="left:${s.includes(i)?distance[i]*12.5:0}%">${car()}</div></div><b>${s.includes(i)?distance[i]+' 格':ic('play')}</b>`)).join('')}<div class="ruler">${rep(9,i=>`<span>${i}</span>`)}</div></div>`,s.length===4?go('独立挑战'):'',s.length===4?(st.guess===0?'猜对啦！':'发现了！')+'冰面 8 格，沙地 2 格。阻力越大，滑得越近。':s.length?`${roads[r]}滑了 ${distance[r]} 格。再试试没跑过的路。`:'')
}
function race(i){
 if(busy)return
 busy=true;st.r=i;const self=$(`[data-k=road${i}]`),bar=self.querySelector('.distance'),auto=self.querySelector('.auto')
 const d=distance[i],total=d*370
 auto.classList.add('moving');tip('出发！');effect('run')
 animate(total,t=>{
  let x=d*(2*t-t*t)*12.5;auto.style.left=bar.style.width=x+'%';self.querySelector('b').innerText=Math.floor(x*.08+.001)+' 格'
 },()=>{if(!st.seen.includes(i))st.seen.push(i);track();readQueue(roads[i]+'，滑了'+cnNumber(d)+'格。',st.seen.length===4?'四条路都试过啦。冰面滑了八格，沙地只有两格。阻力越大，滑得越近。':'换一条路再试试。')})
}
function animate(ms,move,end){
 const t0=performance.now();busy=true
 function step(t){let f=Math.max(0,Math.min(1,(t-t0)/ms));move(f);if(f<1)frame=requestAnimationFrame(step);else{busy=false;fx.pause();end()}}
 frame=requestAnimationFrame(step)
}
function slope(){
 let s=st.seen,i=st.sel
 if(st.step===0)return show('先猜一猜','从哪儿松手，到坡底最快？','同一辆车、同一块斜板。只改变松手的位置。',ramp(2)+`<div class="row smallPicks">${heights.map((h,j)=>btn('pred'+j,h+'处','pick')).join('')}</div>`)
 if(st.step===2)return quiz('怎样比较才公平？',['每次都换车','只换起点','用力推一次'],1,'让其他条件保持相同，从静止开始。','斜板和小车都不变，只换松手的位置。','送出星光')
 show(`斜坡实验 · ${s.length}/3`,'选好起点，松手！','车到坡底时，速度条越长，车速越快。',ramp(i)+`<div class="row heights">${heights.map((h,j)=>btn('point'+j,`${h}处<small><i style="width:${s.includes(j)?Math.sqrt((j+1)/3)*100:0}%"></i></small>${s.includes(j)?ic('tick'):''}`,i===j?'selected':'')).join('')}</div>`,btn('release',ic('play')+"松手",s.length===3?'soft':'gold')+(s.length===3?go('挑战'):""),s.length===3?(st.guess===2?'猜对了！':'看速度条！')+'起点越高，到达坡底时越快。':s.length?'再试试别的高度，比一比速度条。':'')
}
const coordinates=t=>`translate(${269-213*t},${152-106*t}) rotate(26.46)`
function ramp(i){
 let t=(i+1)/3
 return `<div class="ramp">${svg('0 0 340 174',`<rect width="340" height="174" fill="#bfeafb"/><circle cx="292" cy="39" r="22" fill="#ffda50"/><path d="M0 104Q46 67 121 100T231 89Q296 55 340 95V174H0" fill="#71be87"/><path d="M0 131Q48 83 170 125T340 109V174H0" fill="#b5dd72"/><path d="M0 152H340v22H0Z" fill="#bf905b"/><path d="M23 30V153H270Z" fill="#f3c679" stroke="#9e5c32" stroke-width="3"/><path d="M22 29L270 152H340" stroke="#153753" stroke-width="7" fill="none" stroke-linejoin="round"/>${[1,2,3].map((v,j)=>`<circle cx="${269-71*v}" cy="${152-106*v/3}" r="5" fill="${j===i?'#ffb21a':'white'}" stroke="#1d4d65" stroke-width="2"/><text x="${246-71*v}" y="${180-106*v/3}" font-size="15" font-weight="bold" fill="#613c2d">${heights[j]}</text>`).join('')}<path d="M306 150v-50h25l-7 9 7 10h-25" stroke="#334a65" stroke-width="3" fill="#ff5630"/><g id="rampcar" transform="${coordinates(t)}"><g transform="translate(-32 -36) scale(.58)">${car().split('>').slice(1).join('>').slice(0,-6)}</g></g>`)}</div>`
}
function release(){
 let i=st.sel,g=$('#rampcar'),p=(i+1)/3
 tip('小车从'+heights[i]+'处滑下来……');effect('run')
 animate(1850*Math.sqrt(p),f=>g.setAttribute('transform',coordinates((1-f*f)*p)),()=>{
 g.setAttribute('transform','translate(273,150)');if(!st.seen.includes(i))st.seen.push(i)
 let v=$(`[data-k=point${i}] small i`);v.style.width=Math.sqrt(p)*100+'%'
 tip('到坡底啦！看看速度条。',true)
 busy=true;after(()=>{busy=false;let nxt=heights.findIndex((_,j)=>!st.seen.includes(j));if(nxt!==-1)st.sel=nxt;slope();readQueue(st.seen.length===3?'速度条越长，速度越快。起点越高，到达坡底就越快。':'试试'+heights[st.sel]+'处。再点松手。')},740)
 })
}


function seen(i){if(!st.seen.includes(i))st.seen.push(i)}
app.onclick=e=>{
 const b=e.target.closest('[data-k]');if(!b||b.disabled)return
 let k=b.dataset.k,i=+k.slice(-1),step=st.step
 if(k==='home')return home()
 if(k==='mute'){
  mute=!mute;b.outerHTML=soundSwitch()
  if(mute){cancelReading();fx.pause()}else readPage()
  return
 }
 if(mode==='course'&&index>=10&&windTap(k,b))return
 if(k==='repeat'){unmute();readPage();return}
 if(k.startsWith('preview'))return listenOption(i)
 if(busy)return
 if(/^d\d+$/.test(k))return home(+k.slice(1),true)
 if(/^l\d+$/.test(k))return start(+k.slice(1))
 if(k==='daynext')return home([1,2,3,4,5].map(n=>chapter()+(day+n)%5).find(n=>!lit(n)),true)
 if(k==='final')return finale()
 if(k==='next'){cancelReading();window.scrollTo(0,0);advance();readPage();return}
 if(k==='finish')return finish()
 if(k==='hear'){if(mute){mute=false;$('[data-k=mute]').outerHTML=soundSwitch()}autoWord();return}

 if(k==='beatNext'||k==='roundNext')return roundNext()
 if(st.ok)return
 if(/^q\d$/.test(k))return choose(i,b)
 if(/^w\d$/.test(k)){unmute();seen(i);paint();return readQueue({name:'@'+wordFile(engData().family[i]),node:$('[data-k='+k+']')},engData().gloss[i])}
 if(/^f\d$/.test(k)){unmute();seen(i);paint();const [a,,,c,,d]=group()[i];return readQueue({name:hanVoice(a)+'，'+hanVoice(a===c?d:c)+'。',node:$('[data-k='+k+']')})}
 if(/^v\d$/.test(k)){unmute();seen(i);paint();return readQueue({name:'@'+wordFile(animal[i]),node:$('[data-k='+k+']')},zh[i],'@letter-'+animal[i][1])}
 if(k==='clap'){
  if(st.taps>=3)return wrong('已经拍了三下，点重拍就能重新数。',b)
  cancelReading();st.taps++;effect();paint();return
 }
 if(k==='clearBeat'){st.taps=0;paint();return autoWord()}
 if(k==='count'){
  if(!st.taps)return wrong('先点一下面前的小手。',b)
  if(st.taps===engData().count[st.r]){st.ok=true;effect();paint();readQueue('对啦，'+cnNumber(st.taps)+'拍！');return}
  st.model=true;st.taps=0;paint();autoWord();return wrong('再听一遍，按分开的小段拍手试试。')
 }
 if(k==='one'||k==='ten'){
  const plus=k==='one'?1:10
  if(st.num+plus>99)return wrong('小车装满啦，撤回几个再试试。',b)
  st.num+=plus;st.order.push(plus);effect();paint();if(!st.ok)readQueue(cnNumber(st.num)+'根。');return
 }
 if(k==='undo'){st.ok=false;let v=st.order.pop();if(index===3)st.num-=v||0;paint();readQueue(index===3?'还剩'+cnNumber(st.num)+'根。':'撤回了。');return}
 if(k==='countWood'){
  let target=step===1?34:52,n=st.num
  if(n!==target)return wrong(n>target?'木棒多了，点撤回再数数。':`还差 ${target-n} 根。先凑整捆，再添单根。`,b)
  return right(`${Math.floor(n/10)} 捆和 ${n%10} 根，正好 ${n} 根！`,step===1?'再装一车':'挑战')
 }
 if(k==='swap'){st.ok=false;st.swap=!st.swap;effect();paint();readQueue(step?(st.swap?'五十二':'二十五'):(st.swap?'六十四。四换到个位，只表示四根。':'四十六。四在十位，表示四十根。'));return}
 if(k==='placeCheck'){if(!st.swap)return wrong('五十二有 5 捆，左边应该是 5。',b);return right('5 放在十位，2 放在个位。','独立挑战')}
 if(k.startsWith('car')){st.order.push(+k.slice(3));effect();paint();readQueue(cnNumber(+k.slice(3))+'号。',st.order.length===3?'排好了，点确认顺序。':'');return}
 if(k==='checkQ'){
 let [a,c,d]=st.order
 if(a<c&&c<d)return right('三个号码，从小到大排好啦！',step===2?'独立挑战':'下一队')
 let [x,y]=a>c?[a,c]:[c,d];st.order=[];paint();return wrong(`${x} 比 ${y} 大，要排在它后面。再排一次吧！`)
 }
 if(k.startsWith('guess')){st.guess=i;advance();cancelReading();return race(i)}
 if(k.startsWith('road')){cancelReading();return race(i)}
 if(k.startsWith('pred')){st.guess=i;advance();st.sel=i;slope();readQueue(heights[i]+'处，点松手，让小车滑下去。');return}
 if(k.startsWith('point')){st.sel=i;slope();readQueue(heights[i]+'处，点松手，让小车滑下去。');return}
 if(k==='release'){cancelReading();return release()}
}
document.addEventListener('visibilitychange',()=>{if(document.hidden){sound.pause();fx.pause()}})
function windLink(){if(['#wind','#echo','#lake','#pine','#bay'].includes(location.hash)){home(location.hash==='#bay'?25:location.hash==='#pine'?20:location.hash==='#lake'?15:location.hash==='#wind'?5:10);history.replaceState(null,'',location.pathname+location.search)}else home()}
if(lessonParams)joinLesson(lessonParams)
else{window.addEventListener('hashchange',windLink);windLink()}

