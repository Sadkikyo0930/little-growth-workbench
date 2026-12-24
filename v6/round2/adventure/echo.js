
'use strict'
const echoKeys=['c6','e7','m7','s4','c7','m8','c8','e8','e9','s5']
const echoDays=[
 ['金车票的秘密','风车送来两张金车票！小狮子和小羊要去回声谷演影子戏。咦，车票上的字少了一横。'],
 ['气泡湖停车站','小火车停在湖边。给小鸭送完戏票，看看它是怎么把一张纸藏进水里，还能让纸保持干燥的。'],
 ['登楼找剧场','剧场藏在山的那一边。跟着小狮子登上高楼，看清山路，再给沿途的灯笼装上小灯泡。'],
 ['山谷传声筒','山谷把小羊的喊声送了回来！过桥前，试试用回声给剧场里的小演员发口令。'],
 ['月光影子戏','剧场的红幕拉开了。给小兔补好台词，再把它的影子变大，让最后一排的小鸭也看得见！']
]
const echoLessons=[
 ['横线躲在哪里','金车票上的字长得好像。看看横线在哪里，修好车票吧！','车票修好啦！车厢里有个男孩，正抱着一辆玩具车。'],
 ['男孩的玩具','男孩想和大家一起玩。听听他的单词，把小车厢连成一句话。','小火车开动了。窗外有个冒泡泡的湖！'],
 ['从两边分别拿走','十张戏票捆成一捆。帮小羊给小鸭一家分票吧。','戏票送到啦。小鸭拿着一个透明杯子走了过来。'],
 ['杯子里的空气','小鸭把一团干纸巾固定在杯底。你能带它潜水吗？','空气跑出来了！小鸭把印着高楼的地图交给了你。'],
 ['登鹳雀楼','站在楼下看不到剧场。跟王之涣读一首诗，听听他想了什么办法。','看见啦！通往剧场的路上，挂着好多小灯笼。'],
 ['拆开一捆十','十颗灯泡装成一捆。散的灯泡不够用时，怎么办呢？','灯笼照亮了山路。听，山谷里好像还有一只小狮子！'],
 ['山谷里的回声','小狮子喊了一声，山谷也跟着喊。帮小羊配对尾音相同的字吧。','找到回声啦！桥对面，小演员们在等你发口令。'],
 ['动作在哪里','小演员们不知道要做什么。把句子里表示动作的词找出来。','口令传到啦！快进剧场，小兔的台词还没写完呢。'],
 ['说完了吗','小兔演出时总漏掉几个词。听听哪句话说完整了。','台词准备好了。小兔举起玩偶，等着你来开灯。'],
 ['影子变大了','灯和白幕都固定好了。移动小兔，让它的影子长到九格高！','小兔变成了大兔子！最后一排的小鸭也看清啦。']
]
const echoPaths=[ticket,toys,()=>minusLab(false),dive,tower,()=>minusLab(true),echoes,actions,scriptLines,shadowLab]
function echoEnd(){
 render(`<section class="award last"><div class="post"><div class="art echoLast" role="img" aria-label="小狮子和小羊坐上烟花下的小火车"></div></div><article>${bulbs()}<h2>回声谷，晚安啦！</h2><p>小兔弯腰谢幕，掌声从最后一排响起。小火车钻进星光里，小狮子喊道，明天见！山谷轻轻地回答，明天见！</p><strong>回声谷 · 10 个任务全部完成</strong>${go('前往花灯湖','d15','flag')}${btn('d10',ic('again')+'再逛回声谷','link')}${btn('d0',ic('home')+'回到灯塔岛','link')}</article></section>`,'ending');readPage()
}
function ticket(){
 const match=(line,opts,n,hint,why)=>recognize(quizCard('修好金车票',line,opts.split(''),n,hint,why,`<div class="ticket">${ic('star')}<span>风车岛　→　回声谷</span>${ic('star')}</div>`),line)
 return [
 ...[[['木','一棵树'],['本','树根多一横'],['未','上短下长'],['末','上长下短']],[['口','里面没有横'],['日','里面一横'],['目','里面两横'],['白','上面多一撇']]].map(group=>explore('横线躲在哪里','点开每个字，仔细看横线的位置和长短。',group.map(([w,h])=>option(w,w+'。'+h,`<span>${w}</span><small>${h}</small>`)),'bigHan')),
 match('哪个字像一棵树，树根又多了一小横？','未木本',2,'看看竖线下面，靠近树根的地方。','本，书本的本。'),
 match('哪个字的两横，上面短，下面长？','未末本',0,'用小手比一比，上面那一横要短一点。','未，未来的未。'),
 match('小窗框里有两条横线，是哪一个字？','口目日',1,'只数方框里面的横线。','目，眼睛的目。'),
 match('在太阳的日字上面添一撇，变成哪个字？','目日白',2,'找一找，哪个字头顶有一小撇？','白，白云的白。'),
 match('这个月的最后一天，叫月什么？选出上横长、下横短的字。','末木未',0,'上面那横长，下面那横短。','末，月末的末。金车票印好啦！')]
}
function tower(){
 const lines=['白日依山尽','黄河入海流','欲穷千里目','更上一层楼']
 const meanings=['太阳挨着远山，慢慢落下去。','黄河奔腾着，向大海流去。','想把远处的风景看个够。','就再往上登一层楼。']
 return [explore('登鹳雀楼 · 王之涣',['登鹳雀楼。唐，王之涣。',lines.join('。')+'。点一句，跟着读一句。'],lines.map((s,i)=>option(s,[s+'。',meanings[i]],`<span>${s}</span>`)),'verse'),
 ...lines.map((s,i)=>{
 const next=(i+1)%4,opts=[[3,1,2],[2,3,0],[0,1,3],[2,0,1]][i]
 return quizCard(i===3?'再从头读一遍':'下一句是什么？',s+'。'+(i===3?'从头读，第一句是什么？':'下一句怎么接？'),opts.map(k=>lines[k]),opts.indexOf(next),meanings[next],lines[next]+'。'+meanings[next],example(s))
 }),
 quizCard('小狮子想看得更远','站在楼下看不见山那边的剧场。诗人会建议怎么做？',['闭上眼','登高一层','走到楼下'],1,'再想想这首诗的最后一句。','欲穷千里目，更上一层楼。站得更高，看得更远。')]
}
function echoes(){
 const sounds=[['帮','bāng','帮忙'],['声','shēng','声音'],['铃','líng','铃铛'],['钟','zhōng','时钟']]
 return [explore('听听山谷的尾音','点四个字，跟着读。最后的声音要轻轻送进鼻子里。',sounds.map(([w,p,z])=>option(w,`${z}的${w}。${w}。`,`<span>${w}</span><small>${p[0]}<em>${p.slice(1)}</em></small>`)),'bigHan'),
 ...[['帮','风糖红',1,'帮忙','糖果'],['声','等东星',0,'声音','等待'],['铃','灯松京',2,'铃铛','北京'],['钟','方红城',1,'时钟','红色'],['灯','风山铃',0,'灯光','大风'],['星','松方冰',2,'星星','冰块']].map(([w,opts,n,a,z])=>quizCard('谁的尾音一样？',a+'的'+w+'，和哪个字的韵母一样？',opts.split(''),n,'慢一点，听最后的声音。'+w+'。',`${z}的${opts[n]}。${w}，${opts[n]}，韵母一样。`,example(w)))]
}


function wordSet(sound,words){
 return explore('听一听，找相同的字母','点开四张词卡。先听英文，再听意思，留心橙色的字母。',words.map(([w,h])=>term(w,h,sound)))
}
function wordPick(zh,words,n){
 return quizCard('听意思找单词',`哪个单词表示${zh}？`,words.map(spokenWord),n,'点小喇叭再听一听，想想刚才的词卡。',['@word-'+words[n],zh+'。'])
}
function gap(w,mask,opts,n){
 return {...quizCard('车票上少了字母',['@word-'+w,'听单词，补上空格里的字母。'],opts.map(letters),n,['再听一遍。','@word-'+w],['拼对啦！','@word-'+w],focusCue(mask,w)),spelling:true}
}
const phrase=s=>s.toLowerCase().replace(/\./g,'').split(' ').map(w=>'@word-'+w)
function sentenceLesson(lines){
 return explore('听懂小演员的台词','点一句，听一听。先找谁，再听做什么。',lines.map(([s,z])=>option(s,[...phrase(s),z],`<span>${s}</span><small>${z}</small>`)),'stageRead')
}
function reorder(s,meaning,order){
 const words=s.split(' '),next=st.order.length
 const prop=`<div class="trainWords">${words.map((w,i)=>`<b class="${i===next?'now':''}">${i<next?w:i+1}</b>`).join('')}</div>`
 const opts=order.map(i=>option(words[i], '@word-'+words[i].toLowerCase()))
 const help=['先选谁在做。','接着选做什么。','最后选动作的对象。']
 return {...quizCard('把小车厢连起来',[meaning,'按顺序点词卡。'+(help[next]||'')],opts,order.indexOf(next),help[next]||'再想一想。',['连好啦。',...phrase(s),meaning],prop,meaning+'　'+(help[next]||'')),arrange:order}
}
function toys(){
 return [
 wordSet('oy',[['boy','男孩'],['toy','玩具'],['joy','快乐'],['enjoy','喜欢，享受']]),
 wordPick('玩具',['joy','toy','boy'],1),gap('boy','b __',['ay','oy','oo'],1),gap('joy','_ oy',['b','t','j'],2),
 sentenceLesson([['We play.','我们玩。我们，表示谁。玩，是动作。'],['We see snow.','我们看见雪。看见了什么？雪。'],['We eat meat.','我们吃肉。吃的是什么？肉。']]),
 reorder('We see snow','我们看见雪。',[1,2,0]),reorder('We eat meat','我们吃肉。',[2,0,1])]
}
function actions(){
 const pick=(s,z,n)=>quizCard(n?'找出动作':'谁在做？',[...phrase(s),z,n?'点出表示动作的词。':'点出做这个动作的人。'],s.split(' ').map(w=>option(w,phrase(w))),n,n?'想一想，大家在做什么？':'听听是谁在做这件事。',[...phrase(s.split(' ')[n]),n?'这就是动作。':'我们，是做动作的人。'],example(s+'.'))
 return [
 wordSet('ch',[['chin','下巴'],['chip','薯片'],['chop','切，剁'],['rich','富有的']]),
 wordPick('下巴',['chip','chop','chin'],2),gap('rich','ri __',['ch','sh','ck'],0),gap('chip','ch _ p',['o','i','a'],1),
 sentenceLesson([['We swim.','我们游泳。游泳是动作。'],['We run.','我们跑步。跑步是动作。'],['We eat meat.','我们吃肉。吃是动作。']]),
 pick('We run','我们跑步。',0),pick('We swim','我们游泳。',1),pick('We eat meat','我们吃肉。',1)]
}
function scriptLines(){
 const select=(choices,n,goal)=>quizCard('小兔说完整了吗？',`小兔想说，${goal}哪一句说完整了？`,choices.map(s=>option(s,phrase(s))),n,'谁在做？做什么？两个都要有。',[...phrase(choices[n]),goal+'意思说完整了。'])
 return [
 wordSet('ck',[['duck','鸭子'],['neck','脖子'],['sock','短袜'],['lock','锁']]),
 wordPick('短袜',['sock','duck','lock'],0),gap('duck','du __',['ch','ck','sh'],1),gap('neck','_ eck',['l','s','n'],2),
 sentenceLesson([['We','我们。谁呀？我们。还没说做什么。'],['We play.','我们玩。有谁，有动作，说完整啦。'],['We see snow.','我们看见雪。看见了什么也说清楚了。']]),
 select(['We','We run','We snow'],1,'我们跑步。'),select(['Snow','We','We swim'],2,'我们游泳。'),select(['We see snow','We snow','Snow'],0,'我们看见雪。')]
}
function minusLab(borrow){
 const boxes=(n,u)=>`<div class="store"><section><b>整捆　${n} 捆</b><div>${rep(n,()=>'<i>10</i>')}</div></section><section><b>散的　${u} 个</b><div>${rep(u,()=>'<i></i>')}</div></section></div>`
 const lab=(a,b)=>{
 const n=Math.floor(a/10),u=a%10,x=Math.floor(b/10),y=b%10
 const first=st.num===0,t=n-(first?0:borrow?1:x),s=u+(!first&&borrow?10:0)-(st.num===2?y:0)
 const instruction=st.num===2?"数一数，剩下几个十、几个一？":first?(borrow?`散的只有${cnNumber(u)}个，不够拿。拆开一捆，换成十个。`:`每捆十个。先拿走${cnNumber(x)}捆。`):`再从散的里面拿走${cnNumber(y)}个。`
 return {title:`${a} − ${b} ＝ ${st.num===2?a-b:'？'}`,instruction,prompt:[cnNumber(a)+'减'+cnNumber(b)+'。'+instruction],experiment:true,prop:boxes(t,s),buttons:go(first?borrow?'拆开一捆':`拿走 ${x} 捆`:`拿走 ${y} 个`,'takeOut'),why:`还剩${t===2?"两":cnNumber(t)}个十和${s===2?"两":cnNumber(s)}个一，就是${cnNumber(a-b)}。`}
 }
 const problem=([a,b,n])=>{
 const d=a-b,op=[d+10,d-1];op.splice(n,0,d)
 return quizCard('自己算一算',`${cnNumber(a)}减${cnNumber(b)}，等于多少？`,op.map(i=>option(String(i),cnNumber(i))),n,borrow?'散的如果不够，先拆一捆，别忘了整捆少了一捆。':'先减整捆，再减散的。',borrow?`拆开一捆，${cnNumber(10+a%10)}减${cnNumber(b)}，还剩${cnNumber(d%10)}个一。答案是${cnNumber(d)}。`:`先减${cnNumber(b-b%10)}，再减${cnNumber(b%10)}，剩下${cnNumber(d)}。`,example(`${a} − ${b} ＝ ？`))
 }
 return borrow?[lab(32,9),lab(50,5),problem([32,8,1]),problem([47,8,2]),problem([81,5,0]),problem([60,6,2])]:[lab(69,15),lab(45,24),problem([65,12,2]),problem([87,17,0]),problem([54,12,1]),problem([78,36,0])]
}


function glass(stage){
 const tilt=[0,0,33,61][stage],x=160,y=stage?115:47
 const air=[42,35,13,-15][stage]
 return svg('0 0 320 196',`<defs>
 <linearGradient id="lake" x2="0" y2="1"><stop stop-color="#91e1eb"/><stop offset="1" stop-color="#3596c0"/></linearGradient>
 <clipPath id="inside"><path transform="translate(${x} ${y}) rotate(${tilt})" d="M-40 42L-32 -38Q-32 -43 -26 -43H26Q32 -43 32 -38L40 42Z"/></clipPath>
 </defs>
 <rect width="320" height="196" fill="#e0f7f7"/>
 <path transform="translate(0 ${stage?0:34})" d="M0 55Q24 51 48 55T96 55T144 55T192 55T240 55T288 55T336 55V200H0Z" fill="url(#lake)"/>
 <g transform="translate(36 ${stage?48:82})" stroke="#975323" stroke-width="1.5" fill="#ffce46"><path d="M-21 -4Q-5 -1 4 -7C-10 -30 25 -34 20 -12Q24 17 -12 8Q-22 5 -21 -4Z"/><path fill="#fd8d3d" d="M19 -16l11 4 -11 2Z"/><circle cx="13" cy="-19" r="2" fill="#193550"/><path d="M-12 0q9 7 16 0" fill="none"/></g>
 <path d="M0 181Q32 159 97 185T213 180T320 175V196H0Z" fill="#238599"/>
 <path d="M22 182Q4 132 23 155L30 181Q40 117 49 142L40 183M288 180Q278 130 266 141L281 184Q300 112 302 147L297 183" fill="#1c7d72"/>
 <g><g clip-path="url(#inside)"><rect x="70" width="180" height="${y+air}" fill="#fff6cf"/><rect x="70" y="${y+air}" width="180" height="115" fill="#6fd0e7"/>
 <path d="M80 ${y+air}h160" stroke="#17668e" stroke-width="2"/></g>
 <g transform="translate(${x} ${y}) rotate(${tilt})" stroke="#164563" stroke-linecap="round">
 <path d="M-40 42L-32 -38Q-32 -43 -26 -43H26Q32 -43 32 -38L40 42" stroke-width="4" fill="none"/>
 <path d="M-25 -34l-5 56" stroke="#fff" stroke-width="5"/>
 <path d="M-23 -39H24L21 -24L8 -20L-7 -24L-18 -21Z" stroke="#7c8a95" fill="#fff" stroke-width="1.5"/>
 <path d="M-16 -34l10 5 14 -6 6 6" stroke="#bbcccf" fill="none"/></g></g>
 ${stage>1?rep(stage===2?3:5,i=>`<circle class="airOrb" style="animation-delay:-${i*.26}s" cx="${103-i*7}" cy="${stage===2?122-i*12:94-i*7}" r="${[5,7,4][i%3]}" fill="#c1f4fd" stroke="white" stroke-width="2"/>`):''}
 <text x="304" y="26" text-anchor="end" fill="#165175" font-size="15" font-weight="800">${['杯口朝下','直直压入水','斜一点','再斜一点'][stage]}</text>`,'tank')
}
function dive(){
 const captions=['纸巾塞紧在杯底。杯口碰到水了，直直往下压。','水只进来一点，纸还是干的。现在把杯子斜一点。','空气变成气泡跑出来了！再斜一点。','更多空气跑掉，水进得更多了。']
 const n=st.num
 return [
 {title:'纸巾潜水啦',prompt:[captions[n]],instruction:captions[n],prop:glass(n),experiment:true,buttons:go(['压进水里','斜一点','再斜一点','观察完了'][n],'pressCup')},
 quizCard('谁占了杯里的位置？','杯子直直压进水里，纸巾还是干的。是谁占着杯里的位置？',['空气','沙子','小石子'],0,'它看不见，跑进水里会变成气泡。','空气也占地方。水还没碰到纸巾。',glass(1)),
 quizCard('气泡从哪来？','把杯口斜过来，水里的泡泡是什么？',['水变的冰','杯里跑出的空气','纸屑'],1,'想想刚才杯子里有什么。','杯子倾斜，空气从杯口跑出来，变成了气泡。',glass(2)),
 quizCard('气泡多了几个？','小鸭第一次数到三个气泡，第二次数到五个。多了几个？',['三个','五个','两个'],2,'把前面三个一一配好，数数剩下几个。','五个比三个多两个。',`<div class="bubCount">${[3,5].map(n=>`<div>${rep(n,()=>'<i></i>')}</div>`).join('')}</div>`),
 quizCard('空气跑掉以后','把杯子留在水里，空气跑出来了，谁会占它原来的位置？',['湖水','小鸭','石头'],0,'看看杯子里面，蓝色的部分变多了。','空气跑出来，水就进去了。'),
 quizCard('换个空瓶试试','另一个开口的空瓶，看上去什么都没有。里面装着什么？',['没有东西','空气','牛奶'],1,'把瓶口朝下压进水里，再慢慢斜过来，也能看到气泡。','空瓶里也有空气。')]
}
function theatre(n){
 const h=[0,3,6,9,0][n],pos=[184,209,114,83,144][n],light=n!==0
 const bun=`<ellipse rx="3.3" ry="8" cx="-4" cy="-7" transform="rotate(-12 -4 -7)"/><ellipse rx="3.3" ry="8" cx="4" cy="-7" transform="rotate(12 4 -7)"/><ellipse rx="10" ry="8" cy="3"/><ellipse rx="7.7" ry="5.2" cy="10"/>`
 return svg('0 0 350 191',`<defs><linearGradient id="beam"><stop stop-color="#ffda62" stop-opacity=".87"/><stop offset="1" stop-color="#ffedb0" stop-opacity=".26"/></linearGradient></defs>
 <rect width="350" height="191" fill="#182d4c"/>
 <path d="M0 159H350V191H0" fill="#673d4d"/>
 <rect x="265" y="10" width="76" height="150" rx="6" fill="${light?'#fff4cc':'#4a5d79'}"/>
 ${light?'<path fill="url(#beam)" d="M20 85L304 10V160Z"/>':''}
 ${rep(11,i=>`<path stroke="${light?'#ccb583':'#8395ae'}" stroke-dasharray="3 3" d="M266 ${10+15*i}H340"/>`)}
 ${h?`<g transform="translate(303 85) scale(${h/2*.81} ${h/2})" fill="#253454">${bun}</g>`:''}
 <g transform="translate(20 85)"><path d="M-7 7h7v65h14v5h-29v-5h8" fill="#97a9be"/><rect x="-14" y="-13" width="14" height="26" rx="5" fill="#e06442"/><circle r="9" fill="${light?'#fffbee':'#9dafa9'}"/></g>
 <g transform="translate(${pos} ${n===4?27:85})"><rect x="-2" y="6" width="4" height="65" fill="#c77d43"/><g fill="#fffdf1" stroke="#604034" stroke-width=".6">${bun}</g><g fill="#ef9390"><ellipse cx="-4" cy="-7" rx="1.3" ry="5"/><ellipse cx="4" cy="-7" rx="1.3" ry="5"/><circle cy="5" r="1.5"/></g><circle cx="-4" cy="2" r="1.1"/><circle cx="4" cy="2" r="1.1"/></g>
 <g font-size="15" font-weight="800" fill="#fff4ca" text-anchor="middle"><text x="23" y="181">灯</text><text x="303" y="181">${light?h+' 格':'白幕'}</text><text x="145" y="181">${['还没开灯','离灯远','靠近灯','更靠近灯','移出光束'][n]}</text></g>`,'tank')
}
function shadowLab(){
 const n=st.num,lines=['先打开灯，看白幕上有什么。','小兔挡住光，影子高三格。把小兔往灯这边移。','影子高六格啦！再往灯这边移。','九格高！试试把小兔移出光束。','光没有被挡住，小兔的影子不见啦。']
 return [{title:'小兔登台啦',instruction:lines[n],prompt:[lines[n]],prop:theatre(n),experiment:true,buttons:go(['打开灯','靠近灯','再靠近灯','移出光束','好啦'][n],'moveBun')},
 {title:'导演，换个位置！',instruction:'点位置试一试，让影子正好六格高。',prompt:['现在轮到你当导演。点位置试一试，让影子正好六格高。'],prop:theatre(st.sel||1)+`<div class="row positions">${['靠近灯','在中间','靠近幕'].map((s,i)=>btn('spot'+i,s,'soft',(st.sel||1)==3-i?'aria-pressed="true"':'')).join('')}</div>`,experiment:true},
 quizCard('谁挡住了光？','为什么白幕上有小兔的影子？',['小兔挡光','小兔发光','白幕变黑'],0,'移开小兔，光就照到白幕上了。','光被小兔挡住，后面就有了影子。'),
 quizCard('影子长高了多少？','刚才影子高三格，现在高九格。长高了几格？',['三格','九格','六格'],2,'从九格里去掉原来的三格。','九减三等于六，长高了六格。',example('3 格　→　9 格')),
 quizCard('给小鸭看清楚','灯和白幕都不动。怎样把小兔的影子变大？',['靠近白幕','靠近灯','移出光束'],1,'想一想，九格高的时候，小兔离灯近还是远？','小兔越靠近这盏灯，挡住的光越多，影子就越大。'),
 quizCard('小兔退场了','灯还亮着，移走小兔玩偶，白幕上会怎样？',['兔影消失','兔影变大','兔影不变'],0,'没有小兔，还有谁能挡出兔子的形状呢？','小兔离开光束，兔影就消失了。演出成功！')]
}
function echoTap(k,b,c){
 if(c.arrange&&/^q\d$/.test(k)){
  const i=+k.slice(1)
  if(i!==c.ans){wrong(c.hint,b);return true}
  st.order.push(i);paint()
  if(st.order.length===c.opts.length){$(`[data-k=q${i}]`).classList.add('correct');windRight(c.why)}
  else readQueue(...c.opts[i].audio,st.card.hint)
  return true
 }
 if(k==='takeOut'||k==='pressCup'||k==='moveBun'){
  st.num++;paint()
  if(k==='takeOut'?st.num===2:k==='pressCup'?st.num===3:st.num===4)windRight(st.card.why||st.card.prompt)
  else {effect();readPage()}
  return true
 }
 if(/^spot\d$/.test(k)){
  st.sel=3-Number(k.slice(-1));paint()
  if(st.sel===2)windRight('刚好六格高！离灯近一点，影子就大一点。')
  else wrong(st.sel===3?'九格，太大了。离灯远一点试试。':'三格，太小了。靠近灯试试。')
  return true
 }
 return false
}

