'use strict'
const bayKeys=['m15','s8','c15','m16','c16','e16','e17','s9','c17','m17']
const bayDays=[
 ['山脚的纸桥','指南针指向海湾。小溪挡住了玩具赛车，快用积木和纸搭座小桥吧！'],
 ['荷塘边的比赛','一只蜻蜓落在荷叶尖上。小羊轻声念起诗来，远处的朋友已经跑向终点啦！'],
 ['花园的蓝门','蓝门上贴着两张说法不一样的纸条。找出哪里说不通，听听门里的英语暗号。'],
 ['把礼物运过桥','海湾工坊要送出四箱礼物。先说一说为什么，再让小赛车带着货箱过桥。'],
 ['灯塔下的庆典','还记得第一天的小赛车吗？把冒险讲给朋友听，再去小松鼠的店里挑礼物吧！']
]
const bayLessons=[
 ['看不见的方块','从上面看，积木都只有一个顶。点一点，把藏在下面的方块找出来。','积木桥墩搭好了，还缺一张结实的桥面。'],
 ['一张纸的力量','同样一张纸，折一折会怎样？在模拟小溪上试试吧。','小赛车过了溪，往荷花开着的地方去啦！'],
 ['小池','听小羊念一首诗。每听一句，就跟着读一句。','蜻蜓停在荷尖上，小伙伴们却跑了起来。'],
 ['谁跑在前面','终点的照片被风吹走了。听听大家的话，排出到达顺序。','找齐了三位选手，大家一起敲响花园的蓝门。'],
 ['哪里说不通','两张纸条说的是同一时刻。听清要求，有时找矛盾，有时找相符的说法。','蓝门里传来一串英语单词，原来单词也有开门和关门！'],
 ['开门还是关门','听单词，看末尾。把今天的单词送进开音节和闭音节两扇门。','门开了，小鸡领大家来到了海湾工坊。'],
 ['把原因说出来','小鸡问，为什么要穿外套？听一听，用英语把原因接上去。','工坊要送出礼物了。小赛车准备好了吗？'],
 ['小小造桥师','要让同一辆小车载着四箱礼物通过。试车、观察，再想办法改进。','小车带着四箱礼物，稳稳开到了灯塔下。'],
 ['讲好一个故事','小兔没能一起上山。选几张故事卡，把一路上的冒险讲给它听。','故事讲完啦。我们去给小兔挑一份礼物吧！'],
 ['小狮子去购物','先算两件礼物一共多少钱，再算付钱后该找回多少。','礼物送到了！听，朋友们在灯塔下面喊你的名字呢。']
]
const bayPaths=[cubeTrail,paperLab,poolPoem,finishLine,blueDoor,wordDoors,becauseGame,bridgeRace,storyStudio,bayShop]
function bayFinal(){
 const count=days.filter((_,i)=>lit(i)).length,missing=days.findIndex((_,i)=>!lit(i))
 const glow=days.map((_,i)=>`<i class="${lit(i)?'glow':''}">${i+1}</i>`).join('')
 render(`<section class="award last"><div class="post"><div class="art bayLast" role="img" aria-label="小狮子戴上星星奖章，和朋友们在灯塔下看烟花"></div></div><article><h2>${count===30?'三十盏灯，全亮啦！':'欢迎回到星光湾！'}</h2><p>小兔把星星奖章挂在小狮子胸前。小狮子说，第一天，我只想开快一点。现在呀，我还会搭桥，能带着朋友一起回家啦！</p><strong>这台设备已点亮 ${count} / 30 盏灯</strong><div class="bayMap" aria-hidden="true">${glow}</div>${missing<0?go('重游灯塔岛','d0','flag'):go('去第 '+(missing+1)+' 天','d'+missing,'flag')}${btn('d29',ic('again')+'再逛星光湾','link')}</article></section>`,'ending');readPage()
}
const bayQ=(title,q,answers,i,hint,why,art='')=>lq(title,q,answers,i,hint,why,art)
const bayExp=(kind,title,instruction,prop,...extra)=>({[kind]:true,experiment:true,title,instruction,prop,prompt:[title+'。',...extra,instruction]})
const baySum=a=>a.reduce((n,v)=>n+v,0)
function piles(arr,visible,labels=true){
 const colors=[['#f8ae44','#ffdd7d','#d58228'],['#53b4bd','#94e5e0','#268991'],['#fb8b6a','#ffd4ac','#db604b'],['#8798e9','#bfcfff','#6673ba']]
 return `<div class="bayPiles">${arr.map((h,i)=>{
 const [a,b,c]=colors[i],show=visible.includes(i)
 const cube=j=>`<g transform="translate(4 ${103-j*26})" stroke="#253d55" stroke-width="1.7" stroke-linejoin="round"><path fill="${a}" d="M0 0h40v26H0z"/><path fill="${c}" d="M40 0l14-9v26l-14 9z"/><path fill="${b}" d="M0 0l14-9h40L40 0Z"/><path d="M4 5h31" stroke="#fff" opacity=".55"/></g>`
 const top=`<rect x="6" y="62" width="51" height="51" rx="6" fill="${b}" stroke="#30465a" stroke-width="2"/><path d="M13 70h37" stroke="#fff" stroke-width="4"/>`
 const label=labels||show?h+' 块':'？'
 const body=svg('0 0 63 132',show?rep(h,cube):top)+`<b>${label}</b>`
 return labels?`<div>${body}</div>`:btn('pile'+i,body,'',`aria-label="查看第${i+1}摞"`)
 }).join('')}</div>`
}
function cubeTrail(){
 const rows=[2,1,3,2]
 const practice=bayExp('stacking','从上面看，再从侧面看','点开四个方块，看每一摞有多高。',piles(rows,st.seen,false),'从上面只能看到每一摞的顶。')
 const test=(a,hidden,opts)=>{
 const s=baySum(a),n=hidden?s-a.length:s
 const q=hidden?'从上面只看见每摞的顶，藏了几块？':'这几摞一共有几块？'
 return lq(hidden?'把顶上的拿走':'把每摞加起来',q,opts.map(String),opts.indexOf(n),hidden?'每摞拿走最上面一块，再把下面的加起来。':'每一摞都要数，从左到右加起来。',hidden?`总共${s}块，减去上面的${a.length}块，藏了${n}块。`:a.join('加')+'，一共'+s+'块。',piles(a,hidden?[]:a.map((_,i)=>i)),['从左到右，每摞分别有'+a.join('块、')+'块。',q])
 }
 return [practice,test([2,1],false,[2,3,4]),test([2,1],true,[1,2,3]),test([1,2,3],false,[3,5,6]),test([1,2,3],true,[2,3,6]),test(rows,false,[8,6,4]),test([3,2,2,1],true,[3,8,4]),test([4,1,4,1],true,[6,8,10])]
}
const bayCargo=(x,y)=>`<g transform="translate(${x} ${y})" stroke="#813d22" stroke-width="1.6"><rect width="21" height="18" rx="3" fill="#ffbc56"/><path d="M4 4l13 10M17 4 4 14" stroke="#b76328"/></g>`
function bridgeView(fold,n,bent,car=false,ride=''){
 const carShape=`<g class="bayCar ${ride}">${rep(n,i=>bayCargo(3+(i%2)*22,45-19*Math.floor(i/2)))}<path d="M0 64h52V38h20l14 20v24H0Z" fill="#ed5843" stroke="#642b27" stroke-width="2"/><path d="M57 42h13l10 15H57Z" fill="#ccf4ff"/><path d="M6 70h73" stroke="#fff2ba" stroke-width="4"/>${[18,69].map(x=>`<circle cx="${x}" cy="82" r="10" fill="#17324c"/><circle cx="${x}" cy="82" r="4" fill="white"/>`).join('')}</g>`
 return svg('0 0 340 154',`<rect width="340" height="154" rx="18" fill="#e1f5fb"/><path d="M0 129Q70 118 165 131T340 126V154H0Z" fill="#71c9e9"/><path d="M99 142h34m69-6h38" stroke="#fff" stroke-width="4" stroke-linecap="round"/>${[0,260].map(x=>`<rect x="${x}" y="97" width="80" height="55" rx="6" fill="#c58c5b"/><path d="M${x} 117h80m-80 18h80" stroke="#966445" stroke-width="3"/>`).join('')}<path d="M10 95H80Q170 ${bent?147:95} 260 95H330" stroke="#2e5169" stroke-width="7" fill="none"/><path d="M10 94H80Q170 ${bent?146:94} 260 94H330" stroke="white" stroke-width="3" fill="none"/>${fold?`<path d="M76 98${rep(10,()=> 'l9.4 12 9.4-12')}" fill="white" stroke="#34758f" stroke-width="2"/>`:''}${car?carShape:rep(n,i=>bayCargo(159+(i%2?11:-11),74-19*Math.floor(i/2)+(bent?24:0)))}`,'bayBridge')
}
function paperLab(){
 const folded=!!st.folded,cap=folded?5:2,n=st.num,fallen=n>cap
 const action=fallen?'折成波浪形':n===0?'放第一块':'再放一块'
 const note=fallen?'桥面弯了！上次稳稳托住 '+cap+' 块':'已经放了 '+n+' 块'
 const a=bayExp('testing','纸桥能托住几块？',fallen?(folded?'两次都试完了，比一比记录。':'平纸桥弯了。点下面的按钮，把纸折起来。'):folded?'换成波浪形纸桥，继续一块一块放。':'先试平纸桥，一块一块放到桥面弯下去。',bridgeView(folded,n,fallen)+`<div class="bayNote">${folded?'波浪桥':'平纸桥'} · ${note}</div>`+(fallen&&folded?'':btn('addLoad',action,'gold')),'模拟实验。纸一样，桥墩距离一样，每块积木一样重。')
 return [a,
 bayQ('记录哪一次？','放第六块时桥弯了，最多稳稳托住几块？',['6 块','5 块','4 块'],1,'最后一块放上去，桥就弯了。','记上一次稳稳托住的五块。'),
 bayQ('看模拟记录','平纸桥托住两块，波浪桥托住五块。哪座托住的积木更多？',['波浪桥','平纸桥','一样多'],0,'比较两个数。','五比二大。这次波浪桥托得更多。',example('平纸桥 2 块<br>波浪桥 5 块')),
 bayQ('只改变一件事','比较两种折法，什么应该保持一样？',['纸的形状','折的次数','纸的材料'],2,'要比较形状，纸要一样。','用同样的纸，桥墩距离也要一样。'),
 bayQ('怎样加积木？','想知道什么时候开始弯，怎么放？',['一把放完','一次一块'],1,'一把放完，看得出是哪一块让桥弯的吗？','每放一块就看一看。'),
 bayQ('换一组记录','甲桥能托七块，乙桥托一块，丙桥托四块。哪座托得最少？',['甲桥','乙桥','丙桥'],1,'找最小的数。','乙桥只能托一块。',example('甲 7　乙 1　丙 4')),
 bayQ('纸没换，怎么变了？','这次实验，为什么两座桥托住的数量不一样？',['纸的形状变了','积木变轻了','换了更厚的纸'],0,'回想一下，我们对纸做了什么？','纸的形状会影响它能托住的重量。')]
}
function poolPoem(){
 const lines=['泉眼无声惜细流','树阴照水爱晴柔','小荷才露尖尖角','早有蜻蜓立上头']
 const sense=['泉水静静地流，好像舍不得让水流得太快。','树荫倒映在水里，像是喜欢晴天的柔光。','小荷叶刚刚露出尖尖的小角。','蜻蜓早就停在上面啦。']
 const link=(i,ids)=>bayQ('诗句接龙',lines[i]+'，下一句是？',ids.map(v=>lines[v]),ids.indexOf(i+1),sense[i+1],lines[i]+'，'+lines[i+1]+'。',example(lines[i]+'，<br>？'))
 const fill=(i,j,o)=>{const word=lines[i][j],text=lines[i].replace(word,'□')
 return bayQ('荷叶遮住了哪个字？',text.replace('□','，空一格，')+'。填哪个字？',o.split(''),o.indexOf(word),sense[i],lines[i]+'。',example(text))}
 return [explore('《小池》 · 宋 · 杨万里',['小池，宋，杨万里。',lines.join('，')+'。','点一句，听一听，跟着读。'],lines.map((s,i)=>option(s,[s+'。',sense[i]],'<span>'+s+'</span>')),'verse'),
 link(0,[3,1,2,0]),link(2,[3,1,0,2]),
 bayQ('听听泉水','诗里的泉水流得怎么样？',['轰隆隆','很安静','像打雷'],1,'听听第一句，泉眼无声惜细流。','无声，泉水静静地流。'),
 fill(0,0,'泉河雨'),fill(1,3,'木山水'),fill(1,6,'风柔光'),
 bayQ('荷叶刚露出什么？','小荷才露出了什么？',['圆圆的果','尖尖的角','红红的花'],1,'听听第三句的最后三个字。','小荷才露尖尖角。'),
 bayQ('荷塘里的客人','谁早早停在荷叶尖上？',['蜻蜓','蝴蝶','小鸟'],0,'再想一想第四句，谁立上头？','早有蜻蜓立上头。'),
 bayQ('从头读一遍','第三句是哪一句？',[lines[1],lines[3],lines[2],lines[0]],2,'先写泉水，再写树阴，然后写谁？','一起读。'+lines.join('，')+'。')]
}
function bayOrder(title,q,items,mix,tip,explain,labels=['先','再','最后'],clip=''){
 const n=st.order.length,idx=mix.indexOf(n),opts=mix.map(i=>items[i])
 const path=`<div class="bayOrder">${items.map((it,i)=>`<b class="${i===n?'aim':''}">${i<n?it.label||it:labels[i]}</b>`).join('')}</div>`
 return {...bayQ(title,q,opts,idx,tip,explain,path),pineSort:true,afterClip:clip}
}
function finishLine(){
 const race=(a,b,c,mode,i)=>{
 const clue=[a+'比'+b+'先到，'+b+'比'+c+'先到。',b+'在'+a+'之后，'+b+'比'+c+'先到。',c+'在'+b+'之后，'+a+'比'+b+'先到。'][i%3]
 const order=[a,b,c],mix=[[2,0,1],[1,2,0],[2,1,0],[0,2,1]][i%4]
 const hint='先找最快的，再看谁在中间。',why='从先到后，'+order.join('、')+'。'
 return mode===3?bayOrder('排好领奖队伍',clue+'从先到后，依次点选。',order,mix,hint,why,['第 1','第 2','第 3']):bayQ('谁是第'+cnNumber(mode+1)+'名？',clue+'谁第'+cnNumber(mode+1)+'个到？',mix.map(j=>order[j]),mix.indexOf(mode),hint,why)
 }
 return [explore('看看谁先到','依次点开两条线索，再听听怎么连起来。',[['小兔 → 小羊','小兔比小羊先到。'],['小羊 → 小熊','小羊比小熊先到。'],['小兔 → 小羊 → 小熊','两条线索里都有小羊，小羊在中间。小兔第一，小羊第二，小熊第三。']].map(([s,t])=>option(s,t,'<span>'+s+'</span>')),'verse'),
 race('小猫','小狗','小熊',0,0),race('小兔','小羊','小鹿',1,1),race('小鸭','小猫','小熊',2,2),race('小熊','小羊','小鸭',3,3),race('小鹿','小兔','小羊',1,2),race('小羊','小鸭','小猫',3,0),race('小狮子','小鹿','小兔',3,1)]
}
function blueDoor(){
 const find=(fact,choices,i,why,conflict=true)=>bayQ(conflict?'哪句说不通？':'哪句说得对？',fact+(conflict?'哪一句不能同时是真的？':'哪一句符合刚才的话？'),choices,i,'再听一遍。'+fact,why)
 return [explore('同一扇门，同一时刻','点开两扇门。想一想，这两种情况能同时出现吗？',[0,1].map(i=>option(i?'关紧了':'开着缝',i?'门关得严严实实，不能同时又开着缝。':'门开着一条缝，光照进来了。',svg('0 0 104 110',`<path fill="#ffd86c" stroke="#844122" stroke-width="5" d="M12 105V45a40 40 0 0 1 80 0v60Z"/><path fill="#4d99cf" stroke="#184b71" stroke-width="3" d="M13 104V45Q15 3 52 6Q${i?'89 5 91 45V104':'64 8 67 43V97'}Z"/><circle fill="#ffc751" cx="${i?77:54}" cy="68" r="6"/>`,'bayDoor')+'<small>'+(i?'关紧了':'开着缝')+'</small>'))),
 find('口袋里只有一把钥匙。',['里面还有糖果','里面有一把钥匙','里面没放铅笔'],0,'只有一把钥匙，就不能同时还有糖。'),
 find('篮子里恰好五个苹果。',['超过五个','不到六个','只有四个'],1,'五个比六个少。',false),
 find('花瓶里的花全是黄的。',['有一朵黄花','有三朵黄花','有一朵红花'],2,'全是黄色，就没有红花。'),
 find('门口现在没有人。',['门口有一盆花','小文站在门口','门口没有小文'],1,'小文站在门口，就有人啦。'),
 find('小灯没有亮。',['小灯是灭的','小灯发着光','小灯亮着'],0,'没有亮，就是灭的。',false),
 find('小兔的两只脚都穿着袜子。',['袜子是白色的','左脚光着','右脚穿了袜子'],1,'两只都穿了，左脚就不会光着。'),
 find('红绳比蓝绳长。',['两根一样长','蓝绳更长','蓝绳更短'],2,'红绳更长，蓝绳就更短。',false),
 find('刚才的比赛，小兔比小熊先到。',['小兔晚到','一起到达','小熊后到'],2,'先后是一对。小兔先到，小熊后到。',false),
 find('盒子里的三辆车都是红的。',['里面有一辆蓝车','红车有三辆','没有黄色的车'],0,'都是红色，就不能同时有蓝车。')]
}
const bayVoice=i=>'@bay-'+i
function wordDoors(){
 const door=(w,open,reverse=false)=>{
 const labels=['开音节','闭音节']
 if(reverse)labels.reverse()
 return lq('把单词送回家','看末尾，听读音，选一扇门。',labels,labels.indexOf(open?'开音节':'闭音节'),'找找元音字母后面还有没有辅音字母。',open?'元音字母在末尾，读它的字母名，是开音节。':'元音后有辅音挡住，元音读短音，是闭音节。',focusCue(w,w),['@word-'+w,'它是开音节还是闭音节？'])
 }
 return [explore('听一听，看看词尾','点开四张卡，听听橙色的字母。在今天的例子里，元音在末尾，读字母名，像门开着。元音后面有辅音，读短音，像门关上了。',[term('he','他 · 开音节','e'),term('me','我 · 开音节','e'),term('hat','帽子 · 闭音节','a'),term('cat','猫 · 闭音节','a')]),
 wordPick('帽子',['me','hat','he'],1),gap('me','m _',['e','a','o'],0),door('we',true,true),door('sit',false,true),door('bag',false),door('so',true),door('bus',false,true),door('he',true),door('hat',false)]
}
const bayReasons=[
 ['I smile','I am happy','我笑了，因为我很开心。'],
 ['I wear a coat','it is cold','我穿外套，因为天冷。'],
 ['I sleep','I am tired','我睡觉，因为我累了。'],
 ['I drink water','I am thirsty','我喝水，因为我渴了。']
]
function becauseGame(){
 const part=(i,p)=>option(p===1?'because':bayReasons[i][p===0?0:1],bayVoice(p===1?0:2*i+(p===0?1:2)))
 const study=(i)=>option(bayReasons[i][0]+' because '+bayReasons[i][1]+'.',[bayVoice(9+i),bayReasons[i][2]],`<span>${bayReasons[i][0]} <em>because</em> ${bayReasons[i][1]}.</span><small>${bayReasons[i][2]}</small>`)
 const why=(i,p)=>lq('听句子，找原因','哪一段告诉你为什么？',p.map(x=>part(i,x)),p.indexOf(2),'再听一遍，原因在表示因为的词后面。',bayReasons[i][2],focusCue('再听句子','句子'),[bayVoice(9+i),'哪一段是原因？'])
 const join=(i,p)=>bayOrder('把原因接上去',bayReasons[i][2]+'按顺序点英文。',[0,1,2].map(x=>part(i,x)),p,'先说做了什么，再说因为，最后说原因。',bayReasons[i][2],['做什么','连接词','原因'],bayVoice(9+i))
 return [explore('小鸡的活动卡','点词卡，听听小鸡今天想做什么。',[['run','跑步'],['swim','游泳'],['read','阅读'],['draw','画画']].map(([w,h])=>term(w,h,w))),
 wordPick('画画',['read','run','draw'],2),gap('swim','swi _',['m','g','t'],0),gap('read','rea _',['n','d','s'],1),
 explore('听一听，为什么？',[bayVoice(0),'是因为的意思。它后面接着原因。点两句话，听一听。'],[study(0),study(1)],'stageRead'),
 why(0,[1,2,0]),{...lq('哪个词表示因为？',bayReasons[1][2],[linkWords[0],linkWords[1],part(1,1)],2,'要解释原因，用表示因为的词。',bayReasons[1][2],'<div class="pineEnglish">I wear a coat ___ it is cold.</div>'),afterClip:bayVoice(10)},
 why(3,[2,0,1]),join(2,[1,0,2]),join(3,[2,1,0])]
}
function bridgeRace(){
 const build=st.design||0,track=st.track||'',choices=['平纸桥','防滑垫','折叠桥']
 const control=track==='cross'?'':`<div class="row bayBuild">${choices.map((x,i)=>btn('build'+i,x,'soft',`aria-pressed="${build===i}"`)).join('')}</div>${btn('drive','载 4 箱试车','gold')}`
 const lab=bayExp('driving','四箱礼物一起过桥',track==='cross'?'看，小车带着四箱礼物过桥啦！':!st.tried?'先用平纸桥试车，看看哪里出了问题。':track==='dip'?'桥面弯了。选一种改法，再试车。':'改好啦，点试车看看效果。',bridgeView(build===2,4,track==='dip',true,track)+control,'模拟试车。车和货物都保持不变。')
 return [lab,
 bayQ('哪里需要改？','桥不弯，轮胎却打滑。可以先试什么？',['换个颜色','加防滑垫','放更多货'],1,'想办法让轮胎抓住桥面。','防滑垫帮助轮胎抓住桥面。'),
 bayQ('这次选哪座？','要运四箱，甲最多运三箱，乙最多运五箱。选哪座？',['甲桥','都可以','乙桥'],2,'先看看哪座能达到四箱。','三箱不够，五箱的可以。',example('甲 3 箱　乙 5 箱')),
 bayQ('比较模拟记录','甲运两箱，乙运七箱，能运的箱数差多少？',['5 箱','7 箱','9 箱'],0,'从七箱里去掉两箱。','七减二等于五。',example('甲 2 箱　乙 7 箱')),
 bayQ('谁运得最多？','甲运五箱，乙运两箱，丙运八箱。谁最多？',['甲桥','乙桥','丙桥'],2,'找最大的数字。','八比五和二都大。',example('甲 5　乙 2　丙 8')),
 bayQ('怎样公平地试？','想知道改造桥面有没有用，怎么比较？',['车和货都换','车和货不变'],1,'一次只改变一个地方。','车和货相同，只改桥面。'),
 bayQ('小工程师的笔记','为什么要记下每次改了什么？',['能回头找原因','让纸变厚','让车自己变快'],0,'想一想，要是下次又失败了呢？','记下做法和结果，才能比较。'),
 bayQ('再试一次','改完还过不去，怎么办？',['同时改所有地方','看哪里出问题再改','直接说过关了'],1,'先观察，看看是打滑还是桥弯了。','观察，改一处，再试。你也是造桥师啦！')]
}
function storyStudio(){
 const tell=(name,parts,order)=>bayOrder(name,'想一想，先发生了什么？按顺序点三张卡。',parts,order,'先找最早发生的事，再想想后来呢？',parts.join('，')+'。',['先','接着','最后'])
 const middle=(a,b,choices,i)=>bayQ('中间发生了什么？',a+'，后来'+b+'。中间最可能发生了什么？',choices,i,'想想怎样才能解决刚才的难题。',a+'，'+choices[i]+'，'+b+'。')
 const make=st.order.slice(0,3),pages=[
 ['小狮子和小羊','小兔和小松鼠'],['在小溪边捡到一辆玩具车','在灯塔下捡到一个小书包'],['问了问大家，找到了失主','请河马先生帮忙，把东西送回了家']]
 const n=make.length,story=make.map((k,i)=>pages[i][k]).join('，')
 const writer=bayExp('writer','我来编个新故事',n<3?['选一对朋友当主角。','他们遇到了什么？','你想怎么结尾？'][n]:'点讲给小兔听，完成你的故事。',`<div class="bayNote">${story||(n===0?'从前……':'')}${n===3?'。':''}</div><div class="bayPages">${n<3?pages[n].map((x,i)=>'<div class="bayChoose">'+btn('hearPart'+i,ic('sound'),'soft','aria-label="听 '+x+'"')+btn('author'+i,x,'soft')+'</div>').join(''):''}${n?btn('revise',ic('again')+'换个说法','link'):''}${n===3?btn('tell',ic('sound')+'讲给小兔听','gold'):''}</div>`,...(n===3?[story+'。']:n?[story+'。',...pages[n]]:pages[0]))
 writer.story=story;writer.pages=pages
 return [explore('故事的三个脚印','点开三张卡，听小狮子怎样把事情讲清楚。',['难题 · 小车过不了溪','办法 · 把纸折成桥','结果 · 小车过了溪'].map(s=>option(s,s.replace(' · ','，'),'<span>'+s+'</span>')),'verse'),
 tell('纸桥的故事',['小车过不了溪','大家折好纸桥','小车开到对岸'],[2,0,1]),
 middle('小花缺水','叶子挺起来了',['给花浇了水','关上书本','收起水壶没浇水'],0),
 tell('找回皮球',['皮球滚到床下','用长杆轻轻拨','皮球滚出来了'],[1,2,0]),
 tell('坏掉的小车',['小车轮子掉了','请大人装好轮子','小车又能跑了'],[0,2,1]),
 middle('小羊总是睡过头','能按时起床了',['把钟藏起来','定好了闹钟','睡得更晚了'],1),
 tell('一起看日出',['天还没亮','太阳露出一角','整轮太阳升起来了'],[2,1,0]),
 tell('海湾的来信',['小兔写好信','邮递员送信','小狮子收到信'],[1,0,2]),
 middle('小熊的钥匙丢了','它找回了钥匙',['吃了一块蛋糕','给花拍了照','沿着来路寻找'],2),writer]
}
function bayPrice(items,pay){
 return `<div class="baySale">${items.map(([name,value],i)=>`<div>${svg('0 0 82 68',i?'<path d="M10 23h62v39H10Z" fill="#23829b"/><rect x="5" y="17" width="72" height="14" rx="3" fill="#51b8be"/><path d="M41 61V18C1-4 39-3 41 18C43-3 81-4 41 18" stroke="#faad36" stroke-width="8" fill="none"/>':'<path d="M5 12Q22 4 41 14Q60 4 77 12V58Q58 51 41 61Q22 51 5 58Z" fill="#fffdf5" stroke="#28547d" stroke-width="4"/><path d="M41 15V60M14 25H32M14 35H30M51 25H68M51 35H68" stroke="#80bbcb" stroke-width="4"/>')}${name}<b>${value} 元</b></div>`).join('')}<div>付钱<b>${pay} 元</b></div></div>`
}
function bayShop(){
 const order=(a,b,pay)=>{
 const total=a+b,left=pay-total,stage=st.order.length
 const msg=stage?'该找回多少元？':'两件礼物一共多少元？'
 const n=stage?left:total,vals=[n,n+1,n-1],shift=(a+stage)%3
 const amounts=vals.slice(shift).concat(vals.slice(0,shift))
 return {...lq(stage?'再算找零':'先算总价',msg,amounts.map(x=>x+' 元'),amounts.indexOf(n),stage?'从付的钱里减去两件的总价。':'把书和礼盒的价钱加起来。',`${pay}元减去${total}元，找回${left}元。`,bayPrice([['故事书',a],['礼盒',b]],pay)+(stage?`<div class="bayNote">${a} ＋ ${b} ＝ ${total} 元</div>`:''),[stage?`付了${pay}元，两件一共${total}元。`:`故事书${a}元，礼盒${b}元。`,msg]),shopping:true,total}
 }
 return [explore('小松鼠教你算账','故事书三元，礼盒五元，付了十元。点开两张小票听一听。',[option('合计','先把三元和五元加起来，一共八元。','<small>两件合计</small><span>3 ＋ 5 ＝ 8</span>'),option('找零','用付的十元减去八元，找回两元。','<small>付十元，找回</small><span>10 − 8 ＝ 2</span>')],'verse'),
 order(4,3,10),order(7,6,20),order(4,6,20),order(7,12,20),
 bayQ('星星还剩几枚？','有二十枚星星，上午送出四枚，下午送出八枚。还剩几枚？',['12 枚','8 枚','16 枚'],1,'先从二十减四，再减八。','二十减四剩十六，再减八，还剩八枚。',example('20 − 4 − 8 ＝ ？')),
 bayQ('冒险相册','二十个空位，放入十四张照片，又拿出三张。现在空几个位置？',['3 个','6 个','9 个'],2,'拿出照片，空位会变多。','先空六个，拿出三张，多了三个空位，共九个。',example('20 − 14 ＋ 3 ＝ ？')),
 order(6,12,20),order(9,12,50)]
}
function bayTap(k,b,c){
 let i=+k.slice(-1)
 if(c.stacking&&k.startsWith('pile')){
  seen(i);paint()
  if(st.seen.length===4)windRight('每摞都有一个顶，把下面的也算上。二加一加三加二，一共八块。')
  else readQueue('这一摞有'+[2,1,3,2][i]+'块。再点一摞。')
  return true
 }
 if(c.testing&&k==='addLoad'){
  if(!st.folded&&st.num===3){st.folded=true;st.num=0;paint();readQueue('纸折成波浪形了，再来试一试。');return true}
  st.num++;paint()
  if(st.folded&&st.num===6)windRight('第六块让桥弯了。这次平纸桥稳托两块，波浪桥稳托五块。')
  else readQueue(st.num===3&&!st.folded?'第三块，桥弯了。平纸桥稳稳托住两块。点折成波浪形。':'第'+cnNumber(st.num)+'块，稳稳的。')
  return true
 }
 if(c.driving&&(k.startsWith('build')||k==='drive')){
  if(busy)return true
  if(k!=='drive'){
   if(!st.tried&&i!==0){wrong('先试原来的平纸桥，看看问题在哪里。',b);return true}
   st.design=i;st.track='';paint();readQueue(['用平纸桥试车。','垫子能防滑。试试看。','把纸折成波浪形，试试看。'][i]);return true
  }
  cancelReading();busy=true;const pass=st.design===2
  st.track=pass?'cross':'dip';paint()
  after(()=>{
   busy=false;st.tried=true
   if(pass)windRight('四箱都送到了！改变了桥面的形状，小车就稳稳过去了。')
   else {const hint='桥面弯了。选一种改法，再试车。';$('.inst').textContent=hint;st.card.prompt=[hint];const msg=st.design===1?'垫子能防滑，可桥面还是弯了。想想纸桥实验。':'桥面弯下去了。换个办法再试车。';tip(msg);readQueue(msg)}
  },1300);return true
 }
 if(c.writer){
  if(k.startsWith('hearPart')){unmute();readQueue({name:c.pages[st.order.length][i],node:b});return true}
  if(k==='tell'&&st.order.length===3){$('.bayPages').innerHTML='';$('.inst').textContent='点再听一遍，听自己的故事。';st.card.prompt=[c.story+'。'];windRight(c.story+'。这就是你编的故事！');return true}
  if(k==='revise'||k.startsWith('author')){
   if(k==='revise')st.order.pop()
   else if(st.order.length<3)st.order.push(i)
   paint();const n=st.order.length
   readQueue(st.card.story,n<3?st.card.instruction:'点讲给小兔听。',...(n<3?st.card.pages[n]:[]))
   return true
  }
 }
 if(c.shopping&&/^q\d$/.test(k)&&!st.order.length&&i===c.ans){
  st.order.push(i);paint();tip('一共 '+c.total+' 元。再算找零。',true);readPage();return true
 }
 return false
}
