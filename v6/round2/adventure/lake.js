
'use strict'
const lakeKeys=['c9','m9','m10','e10','c10','e11','m11','s6','c11','m12']
const lakeDays=[
 ['花市开张啦','小火车离开回声谷，停在了花灯湖。小狮子和小羊摆起小花摊，想用卖花的钱办一场花灯会。'],
 ['公园里的大钟','小鹅寄来一张画着大钟的明信片。它几点到站呢？去公园找找这座钟，别错过接站时间！'],
 ['站台上的红围巾','火车进站了！戴红围巾的小鹅带来一封信。信上说，今晚有一位神秘歌手要来花灯湖。'],
 ['湖边的鼓手','小狮子把花灯排成队，敲起迎宾鼓。小鹅把翅膀贴在胸口，咦，我也藏着一面小鼓！'],
 ['白鹅的花灯夜','神秘歌手原来是鹅妈妈！她伸长脖子唱起歌来。和小鹅一起念首诗，再帮大家点亮最后几排花灯吧。']
]
const lakeLessons=[
 ['给汉字换衣服','招牌上的字都带着一个青。给它换个偏旁，看看意思怎么变。','小花摊挂好招牌了。第一位客人来啦！'],
 ['小小收银员','客人付了钱。你来把零钱找给客人吧！','零钱找对啦！小羊在花篮里发现了一张明信片。'],
 ['整点和半点','公园的大钟停了。一起把指针拨到约好的时间。','钟又走起来了！趁着还有时间，去公园逛逛吧。'],
 ['公园里的问号','小羊问了好多问题。听一听，哪句话在等你回答？','车站的铃声响了。快去接小鹅！'],
 ['谁在说话','信里有好几个我。听清楚，这句话是谁说的？','信读懂了。神秘歌手傍晚才到，小鹅先来帮忙。'],
 ['火车来啦','火车鸣笛，小鹅有点惊讶。听听它在提问，还是在感叹。','小鹅把火车画在了花灯上，轮到我们挂花灯啦。'],
 ['两个五个一起数','花灯好多呀！一次挂一组，比一个一个数快多了。','花灯挂好了！湖边传来咚咚的鼓声。'],
 ['心脏的小鼓点','心脏一下又一下地跳，把血液送到全身。来看看两颗模拟爱心谁跳得快。','小鹅听见了熟悉的歌声。快看湖面！'],
 ['咏鹅','鹅妈妈在水面上唱歌。小鹅想送她一首骆宾王的诗。','歌声飘过湖面。小鹅把最后几排花灯送到了船上。'],
 ['三和四的乘法','先数有几排，再数每排几盏。乘一乘，就知道一共有多少盏了。','花灯都亮了！快和小狮子坐上小船，去看湖上的星星。']
]
const lakePaths=[lakeChars,changeShop,parkTime,()=>lakeEnglish(0),letterClues,()=>lakeEnglish(1),()=>lanterns(false),heartLab,goosePoem,()=>lanterns(true)]
function lakeEnd(){
 render(`<section class="award last"><div class="post"><div class="art lakeLast" role="img" aria-label="小狮子、小羊和小鹅在满湖花灯中坐船"></div></div><article>${bulbs()}<h2>一湖星星，亮啦！</h2><p>小鹅问，星星怎么掉进湖里啦？小羊笑着指向水面。每一朵花灯里，都藏着你亲手点亮的光。</p><strong>花灯湖 · 10 个任务全部完成</strong>${go('前往松果山','d20','flag')}${btn('d15',ic('again')+'再逛花灯湖','link')}${btn('d0',ic('home')+'回到灯塔岛','link')}</article></section>`,'ending');readPage()
}
const lq=(title,question,opts,ans,hint,why,prop='',spoken=question)=>quizCard(title,spoken,opts,ans,hint,why,prop,question)
const lakeNum=n=>n===2?'两':cnNumber(n)
const lakeValues=(nums,unit='')=>nums.map(n=>option(n+unit,(unit?lakeNum(n):cnNumber(n))+unit))
function lakeChars(){
 const words=[['氵','清','三点水','清水'],['日','晴','日字旁','晴天'],['目','睛','目字旁','眼睛'],['忄','情','竖心旁','心情']]
 const swap=words.map(([r,w,rad,h])=>option(w,`${rad}，加上青，变成${h}的${w}。`,`<span>${w}</span><small>${rad} · ${h}</small>`))
 const parts=[['花瓶里的水真干净。','氵','忄','目','水','清'],['太阳出来了，天空没有云。','目','日','忄','太阳','晴']]
 return [
 explore('青的四件新衣','点开四个字，看看左边有什么不一样。',swap,'bigHan'),
 ...parts.map(([line,a,b,d,clue,w],j)=>recognize(lq('给青穿上偏旁',line+'选哪个偏旁？',[a,b,d],j,'找一找，哪个偏旁和'+clue+'有关系？','合起来就是'+w+'。',`<div class="radical"><b>？</b>＋ 青 ＝ <strong>□</strong></div>`),line+'选哪个偏旁？')),
 ...[['一双亮亮的眼睛','眼 □','晴情睛',2,'用眼睛看，找目字旁。'],['小羊今天心情好','心 □','清情晴',1,'想想心里的感觉，找竖心旁。'],['小溪的水清澈见底','□ 澈','清晴睛',0,'说的是水，看看谁带三点水。'],['下过雨，天放晴了','放 □','清睛晴',2,'太阳出来了，找日字旁。'],['小鹅热情地招呼客人','热 □','睛情清',1,'用心招呼朋友，找竖心旁。']].map(([line,word,opts,n,hint])=>recognize(lq('帮花摊补招牌',line+'。选出空格里缺的字。',opts.split(''),n,hint,word.replace(' ','').replace('□',opts[n])+'。'+hint,example(word)),line.replace(opts[n],'□')+'。选出空格里缺的字。'))]
}
function changeShop(){
 const trade=(price,paid,guide)=>{
 const target=paid-price,now=st.order.reduce((a,b)=>a+b,0)
 const help=`收了${cnNumber(paid)}元，花卖${cnNumber(price)}元。`+(guide?`从花的价钱开始往上数。${cnNumber(price)}加几等于${cnNumber(paid)}？`:'点零钱，再点交给客人。')
 return {title:'找给客人多少钱？',experiment:true,trade:target,price,paid,now,prompt:[help,'左边一元，中间五元，右边十元。'],instruction:guide?'花价加上找的钱，刚好等于收到的钱。':'点零钱放进托盘，拿错了可以撤回。',prop:`<div class="till"><div><span>花价<b>${price} 元</b></span><span>收到<b>${paid} 元</b></span></div><p>${st.order.map(v=>`<i>${v}</i>`).join('')||'等你放入零钱'}</p><b>已找 ${now} 元</b></div><div class="row coinRow">${[1,5,10].map(i=>btn('coin'+i,i+' 元','soft')).join('')}</div>`,buttons:btn('cashUndo',ic('again')+'撤回','soft')+go('交给客人','cashPass')}
 }
 const calc=(p,a,nums)=>lq('换你来收银',`一束花 ${p} 元，给了 ${a} 元。找几元？`,lakeValues(nums,'元'),nums.indexOf(a-p),'用收到的钱减去花的价钱。',`${cnNumber(a)}减${cnNumber(p)}，找${cnNumber(a-p)}元。`,example(`${a} − ${p} ＝ ？`))
 return [trade(7,10,true),trade(14,20,false),trade(9,20,false),calc(4,10,[4,6,14]),calc(26,50,[24,34,26]),calc(91,100,[19,11,9]),calc(64,100,[46,36,34])]
}
function dial(t){
 const polar=(v,r)=>[100+r*Math.sin(v*Math.PI/6),100-r*Math.cos(v*Math.PI/6)]
 const ticks=rep(12,i=>{const [x,y]=polar(i,70);return `<text x="${x}" y="${y+6}">${i||12}</text>`})
 return svg('0 0 200 200',`<circle cx="100" cy="100" r="96" fill="#1d6765" stroke="#173655" stroke-width="4"/><circle cx="100" cy="100" r="87" fill="#fff9e9" stroke="#f6bc50" stroke-width="4"/><g fill="#163552" text-anchor="middle" font-size="18" font-weight="900">${ticks}</g><g stroke-linecap="round"><path d="M100 104V57" transform="rotate(${t*15} 100 100)" stroke="#193d6c" stroke-width="9"/><path d="M100 108V41" transform="rotate(${t%2*180} 100 100)" stroke="#df5027" stroke-width="5"/></g><circle cx="100" cy="100" r="6" fill="#ffc73c" stroke="#143753" stroke-width="3"/>`,'parkDial')
}
const speakTime=t=>cnNumber(Math.floor(t/2)%12||12)+'点'+(t%2?'半':'整')
const showTime=t=>(Math.floor(t/2)%12||12)+(t%2?':30':':00')
function parkTime(){
 const tune=(initial,goal,guide)=>{
 const now=st.clock??initial
 const hint=guide?'红色长针指十二是整点，指六是半点。':'先看短针走过几，再看长针。'
 return {experiment:true,clock:goal,now,title:'拨到 '+speakTime(goal),instruction:hint,prop:dial(now)+`<div class="row moves">${btn('backHalf','退半小时','soft')}${btn('addHalf','进半小时','soft')}</div>`,buttons:go('拨好了','verifyClock'),prompt:[hint,'现在是'+speakTime(now)+'。点左边退半小时，点右边进半小时。请拨到'+speakTime(goal)+'。']}
 }
 const ask=(t,opts)=>lq('公园的钟几点了？','看一看，长针和短针分别指向哪里？',opts.map(x=>option(showTime(x),speakTime(x))),opts.indexOf(t),t%2?'长针指六。短针刚走过几，就是几点半。':'长针指十二。看看短针指向几。','现在是'+speakTime(t)+'。',dial(t))
 return [tune(8,9,true),tune(9,12,false),ask(16,[14,16,17]),ask(5,[5,6,4]),ask(23,[22,1,23]),lq('小鹅几点到？','小鹅十点半到站。长针应该指向几？',lakeValues([10,6,12]),1,'半点的时候，长针指向钟面最下方。','长针指六，短针在十和十一中间。'),tune(18,21,false)]
}


function lakeEnglish(train){
 const samples=[
 ['The car is red.','车是红色的。平静地告诉别人，用句号。'],['Is the car red?','车是红色的吗？在问别人，用问号。'],['It is hot.','天气很热。'],['Is it cold?','天气冷吗？'],['Is the park big?','公园大吗？'],['The star is bright.','星星很亮。'],
 ['Is the train here?','火车到了吗？想听到回答，用问号。'],['How fast!','真快呀！发出感叹，用感叹号。'],['How loud!','好响呀！'],['Is it raining?','下雨了吗？'],['How pretty!','真漂亮呀！'],['Is it bright?','它亮吗？']]
 const listen=explore('听听语气有什么不同','分别点两张卡，跟着读一读。',samples.slice(train*6,train*6+2).map(([s,zh],i)=>option(s,['@lake-'+(train*6+i),zh],`<span>${s.slice(0,-1)}<em>${s.slice(-1)}</em></span><small>${zh}</small>`)),'stageRead')
 const punctuation=i=>{
 const [s,zh]=samples[i],marks=[['.','?','!'],['!','?','.'],['?','.','!']][i%3],names={'?':'问号','!':'感叹号','.':'句号'},last=s.slice(-1)
 const clue={'?':'想请别人回答，这是在提问。','!':'小鹅好惊讶，听听它的语气。','.':'只是告诉你一件事，不用回答。'}[last]
 return lq('句子后面放什么？','点句子再听一遍，选一个标点。',marks.map(m=>option(m,names[m],`<b>${m}</b><small>${names[m]}</small>`)),marks.indexOf(last),clue,zh+'用'+names[last]+'。',focusCue(s.slice(0,-1)+' ___','这一句'),['@lake-'+i,zh,'句子后面放什么标点？'])
 }
 const intro=train?[wordSet('ai',[['train','火车'],['rain','雨'],['tail','尾巴'],['paint','画画']]),wordPick('画画',['tail','train','paint'],2),gap('tail','t __ l',['ai','ee','oy'],0),gap('rain','_ ain',['p','r','t'],1)]:[wordSet('ar',[['park','公园'],['car','汽车'],['farm','农场'],['star','星星']]),wordPick('公园',['car','park','farm'],1),gap('farm','_ arm',['f','c','m'],0),gap('star','st __',['oy','ai','ar'],2)]
 return [...intro,listen,...(train?[8,9,11,10]:[3,2,5,4]).map(punctuation)]
}
function letterClues(){
 const a=['小鹅','小羊','小狮子']
 const demo=explore('谁说的“我”？','点开两张纸条，听听谁在说话。说话的人说我，指的就是自己。',[['小羊','我来接你。'],['小鹅','我戴着红围巾。']].map(([who,line])=>option(who,[who+'说，'+line,'这里的我，指的是'+who+'。'],`<small>${who}说</small><span>“${line}”</span>`)),'stageLetters')
 const ask=(line,q,opts,n,hint,why)=>lq(q,line,opts,n,hint,why,'',[line,q])
 return [demo,
 ask('小鹅对小羊说，“我带来一封信。”','谁带来了信？',a,0,'听听是谁在说我。','小鹅在说话。我指的是小鹅。'),
 ask('小狮子说，“小羊，帮我告诉小鹅，我在桥边等它。”','谁在桥边等？',a,2,'谁请小羊帮忙传话？','说我在桥边的是小狮子。'),
 ask('小鹅说，“小羊帮我找到了小狮子送的帽子。”','谁找到了帽子？',a,1,'送帽子和找帽子是两件事。','小羊找到的。小狮子送的。'),
 ask('小羊问，“谁要画笔？”小鹅说，“小狮子画花灯，我替他拿。”','谁要用画笔？',a,2,'画笔要给画花灯的朋友。','小鹅帮忙拿，画画的是小狮子。'),
 ask('信纸被吹得满屋飞。小鹅说，“我想关窗。”','小鹅为什么关窗？',['风很大','天黑了','肚子饿'],0,'什么能把信纸吹起来呢？','风从窗户吹进来，纸就飞起来了。'),
 ask('木桥中间少了两块板。小羊说，“我想绕道走。”','为什么要绕道？',['想画画','桥坏了','想吃饭'],1,'看看桥面，少了什么？','木桥坏了，大家决定绕道走。')]
}
function lanternGrid(n,size,lit){
 return `<div class="strings" style="--group:${size}">${rep(n,i=>`<div class="${i<lit?'litRow':''}">${rep(size,()=>'<i></i>')}</div>`)}</div>`
}
function lanterns(big){
 const light=(size,n)=>{
 const k=st.num
 return {title:`每排 ${size} 盏，挂 ${n} 排`,experiment:true,groups:n,size,instruction:'点按钮挂一排，跟着小狮子一起数。',prompt:[`每排${lakeNum(size)}盏，一共${cnNumber(n)}排。点挂一排，听听一共挂了多少盏。`],prop:lanternGrid(n,size,k)+`<div class="groupSum">${k?Array(k).fill(size).join(' ＋ ')+' ＝ '+k*size:'等待点亮'}</div>`,buttons:go('挂一排','hang')}
 }
 const count=(n,size,nums,remove=false)=>{
 const result=(n-Number(remove))*size
 const line=`有${cnNumber(n)}排花灯，每排${lakeNum(size)}盏。`+(remove?'送走一整排，还剩几盏？':'一共有几盏？')
 return lq(remove?'送一排给小鹅':'花灯有多少？',line,lakeValues(nums,'盏'),nums.indexOf(result),remove?'先看看送走一排后还剩几排。':'每一排一样多，可以一排一排地加。',`${cnNumber(n-Number(remove))}排，每排${lakeNum(size)}盏。${cnNumber(n-Number(remove))}乘${cnNumber(size)}等于${cnNumber(result)}。`,n<6?lanternGrid(n,size,n):'')
 }
 const formula=(n,size)=>lq('给花灯配算式',`有 ${n} 排，每排 ${size} 盏。哪个算式能算出总数？`,[[n,size+1],[n,size],[n-1,size]].map(([a,b])=>option(`${a} × ${b}`,cnNumber(a)+'乘'+cnNumber(b))),1,'先数排数，再看看每排有几盏。',`${cnNumber(n)}乘${cnNumber(size)}等于${cnNumber(n*size)}。`,lanternGrid(n,size,n))
 const multiply=(n,size,nums)=>lq('自己算一算','一共是多少？',lakeValues(nums),nums.indexOf(n*size),`想想${cnNumber(n)}个${cnNumber(size)}加在一起。`,`${cnNumber(n)}乘${cnNumber(size)}等于${cnNumber(n*size)}。`,example(`${n} × ${size} ＝ ？`),cnNumber(n)+'乘'+cnNumber(size)+'，等于多少？')
 return big?[light(3,3),light(4,4),count(4,3,[7,12,16]),formula(3,4),count(4,4,[12,16,8],true),multiply(5,4,[16,9,20]),count(6,4,[20,24,28]),multiply(8,3,[24,21,32])]:[light(2,4),light(5,3),count(3,2,[6,5,8]),formula(4,2),count(3,5,[15,5,10],true),multiply(7,2,[9,14,12]),count(8,5,[40,35,13]),multiply(9,5,[14,40,45])]
}
function heartLab(){
 const pulse=(tag,n)=>`<div class="pulse"><b>${tag}</b>${svg('0 0 52 50','<path d="M26 46C5 32 -2 20 4 10Q14 -3 26 10Q38 -3 48 10C54 20 47 32 26 46" fill="currentColor"/>')}<span>${rep(n,()=>'<i></i>')}</span><strong>0 次</strong></div>`
 const race={title:'四秒钟，谁跳得快？',experiment:true,race:true,instruction:'两颗模拟爱心一起开始，一起停。',prompt:['这是两颗模拟爱心。点开始观察，看看四秒内，谁跳得多。'],prop:`<div class="pulseBox">${pulse('甲',4)}${pulse('乙',8)}<div><i></i></div></div>`,buttons:go('开始观察','pulseOn')}
 const compare=(a,b,fast)=>lq('模拟记录',`同样长的时间里，哪个跳得更${fast?'快':'慢'}？`,['甲','乙','一样快'],a===b?2:(a>b)===fast?0:1,'先比次数，时间一样，跳得多的更快。',`甲跳了${cnNumber(a)}次，乙跳了${cnNumber(b)}次。`+(a===b?'一样快。':`${a>b?'甲':'乙'}更快。`),example(`甲 ${a} 次　乙 ${b} 次`),`同样长的时间里，甲跳了${cnNumber(a)}次，乙跳了${cnNumber(b)}次。谁更${fast?'快':'慢'}？`)
 return [race,compare(4,8,true),compare(10,6,false),compare(5,5,true),
 lq('怎么比才公平？','想用跳动次数比快慢，怎么计时？',['甲多两秒','一样长','乙多两秒'],1,'想想两颗爱心刚才是怎么开始和停下的。','时间一样长，才能直接比较跳动次数。'),
 lq('换个办法比一比','都跳六下。甲用了三秒，乙用了六秒，谁更快？',['甲','乙','一样快'],0,'同样的次数，谁先跳完？','甲只用三秒就跳完，所以甲更快。'),
 lq('身体里的小鼓手','是谁一下又一下地跳，把血液送到身体各处？',['耳朵','胃','心脏'],2,'想想胸口的那面小鼓。','心脏就像小水泵。刚才屏幕上的次数只是模拟的。')]
}


function goosePoem(){
 const lines=['鹅，鹅，鹅','曲项向天歌','白毛浮绿水','红掌拨清波']
 const meaning=['诗人一连喊了三声鹅。','白鹅弯着脖子，朝着天空唱歌。','白色的羽毛浮在碧绿的水面上。','红色的脚掌拨动清清的水波。']
 const recite=explore('咏鹅 · 骆宾王',['咏鹅。唐，骆宾王。',lines.join('。')+'。点一句，跟着念一句。'],lines.map((w,i)=>option(w,[w+'。',meaning[i]],`<span>${w}</span>`)),'verse')
 const order=(n,ids)=>{
 const chunks=n===2?['白毛','浮','绿水']:['红掌','拨','清波'],i=st.order.length
 return {...lq('把诗句排好队','按顺序点三张卡，拼回第'+cnNumber(n+1)+'句。',ids.map(k=>chunks[k]),ids.indexOf(i),'想想这句的画面。'+meaning[n],lines[n]+'。'+meaning[n],`<div class="trainWords">${chunks.map((t,j)=>`<b class="${j===i?'now':''}">${j<i?t:j+1}</b>`).join('')}</div>`,['接在这句后面。'+lines[n-1]+'。','按顺序点三张卡，拼回下一句。']),poemSort:true}
 }
 return [recite,lq('数一数','开头一连念了几次鹅？',['两次','三次','四次'],1,'边念边伸出手指，念一次伸一根。','鹅，鹅，鹅。刚好三次。'),
 lq('白鹅怎么唱歌？','曲项向天歌，白鹅弯着哪里？',['脖子','翅膀','脚掌'],0,'白鹅用什么把头高高抬起来？',meaning[1]),
 lq('下一句是什么？','曲项向天歌。接下来怎么念？',[lines[3],lines[0],lines[2]],2,'先看看白鹅的羽毛，再看水下的脚掌。',lines[2]+'。'+meaning[2]),
 order(2,[1,2,0]),order(3,[2,0,1]),
 lq('谁拨动了水波？','诗里，白鹅用什么拨水？',['白毛','红掌','脖子'],1,'再念一遍最后一句。','红掌拨清波。是红红的脚掌。')]
}
function pulseStart(){
 if(st.running)return
 cancelReading()
 const active=st
 st.running=true
 const rows=[...document.querySelectorAll('.pulse')],button=$('[data-k=pulseOn]')
 button.disabled=true;button.textContent='一起数一数'
 const progress=$('.pulseBox>div:last-child i')
 const at=performance.now()
 function update(){
  if(st!==active||mode!=='course')return
  const ms=Math.min(4000,performance.now()-at)
  progress.style.width=ms/40+'%'
  rows.forEach((row,j)=>{
   const n=Math.floor(ms/(j?500:1000))
   if(n>Number(row.dataset.n||0)){
    row.dataset.n=n;row.querySelector('strong').textContent=n+' 次'
    row.querySelectorAll('span i').forEach((dot,i)=>dot.classList.toggle('litDot',i<n))
    row.classList.remove('pulseTick');void row.offsetWidth;row.classList.add('pulseTick')
   }
  })
  if(ms<4000)frame=requestAnimationFrame(update)
  else{
   st.running=false
   windRight('四秒到。甲跳了四次，乙跳了八次。你发现了什么？')
   $('#buttons').insertAdjacentHTML('afterbegin',btn('pulseReplay',ic('again')+'再看','soft'))
  }
 }
 frame=requestAnimationFrame(update)
}
function lakeTap(k,b,c){
 if(c.poemSort&&/^q\d$/.test(k)){
  const i=+k.slice(-1)
  if(c.ans!==i){wrong(c.hint,b);return true}
  st.order.push(i);paint()
  if(st.order.length===3){$(`[data-k=q${i}]`).classList.add('correct');windRight(c.why)}
  else readQueue(...c.opts[i].audio,'接下来呢？')
  return true
 }
 if(k==='pulseOn'){pulseStart();return true}
 if(c.clock!=null){
  if(k==='verifyClock'){
   if(c.now===c.clock)windRight('对啦，'+speakTime(c.now)+'。长针指'+(c.now%2?'六。':'十二。'))
   else wrong('现在是'+speakTime(c.now)+'，再试试，目标是'+speakTime(c.clock)+'。',b)
   return true
  }
  if(k==='addHalf'||k==='backHalf'){
   st.clock=(c.now+(k==='addHalf'?1:23))%24;paint();effect()
   readQueue(speakTime(st.clock)+'。'+(st.clock===c.clock?'点拨好了，检查一下。':''))
   return true
  }
 }
 if(c.trade!=null){
  if(k==='cashPass'){
   if(c.now===c.trade)windRight(`${cnNumber(c.paid)}减${cnNumber(c.price)}等于${cnNumber(c.now)}，零钱刚刚好！`)
   else wrong(c.now<c.trade?'还有钱要找。再放一点吧。':'找多了，点撤回，拿掉最后一份零钱。',b)
   return true
  }
  if(k.startsWith('coin')||k==='cashUndo'){
   if(k==='cashUndo')st.order.pop()
   else if(c.now>=c.trade){wrong(c.now===c.trade?'可以交给客人检查啦。':'已经多了，先撤回一次。',b);return true}
   else st.order.push(Number(k.slice(4)))
   paint();effect();readQueue('已经放了'+cnNumber(st.card.now)+'元。')
   return true
  }
 }
 if(k==='hang'){
  st.num++;paint()
  const count=st.num*c.size
  if(st.num===c.groups)windRight(`${cnNumber(st.num)}排，每排${lakeNum(c.size)}盏。${cnNumber(st.num)}乘${cnNumber(c.size)}等于${cnNumber(count)}。`)
  else {effect();readQueue(cnNumber(count)+'盏。')}
  return true
 }
 return false
}

