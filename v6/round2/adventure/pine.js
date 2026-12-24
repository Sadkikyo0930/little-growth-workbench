
'use strict'
const pineKeys=['c12','e12','e13','s7','c13','m13','m14','e14','c14','e15']
const pineDays=[
 ['野餐篮里的地图','花灯漂到了对岸。小狮子和小羊打开野餐篮，发现一张松果山的地图。先读懂路牌，再带上好吃的出发！'],
 ['月光小渡船','地图上画着一条水路。小羊把朋友们请上船，抬头一看，月亮怎么和上回不一样了？'],
 ['泥地里的小脚印','雨停了，岸边留下一串小脚印。跟着脚印找找新朋友，再把野餐篮里的果子分给大家。'],
 ['雪屋的数字锁','越往山上走，雪下得越大。小松鼠带大家来到一间小木屋，门上有一把方格锁。'],
 ['温室里的红球','木屋后面竟有一间暖暖的温室！种下一颗种子，再找到藏着方向秘密的红球。']
]
const pineLessons=[
 ['汉字变身记','路牌掉了几笔。给汉字添一笔，或者把两个字拼起来，看看会变成什么。','路牌指向松果山。快检查一下野餐篮！'],
 ['野餐清单','小羊想一口气念完清单。快给它放上逗号，让它喘口气。','清单收好啦。湖边的小船正等着你们。'],
 ['一船好朋友','小船要出发啦！听听小羊把哪两样东西连在一起说。','大家都上船了。听，小羊在说月亮的故事。'],
 ['月亮变魔术','船长画了四张月相卡。这是他在不同日子看到的月亮。我们来翻一翻。','小船到岸了。一阵小雨把泥地打湿了。'],
 ['雨后的脚印','小羊说，有谁走过这里。先找找看，有什么线索能帮我们判断？','脚印通向松树下。小松鼠抱着一颗松果，正向你招手。'],
 ['分得一样多','给每位朋友分果子。大家一样多，一个也不剩，才算分好。','果子分好啦！小松鼠说，我知道一条上山的小路。'],
 ['迷你数独','门锁上有十六个小格。填好空格，帮大家打开木屋的门。','咔哒，门开啦！屋里有一条暖暖的围巾。'],
 ['下雪了，可是…','外面在下雪，小狮子却一点也不冷。听听英文里怎么说这个转折。','小狮子围上围巾，发现门后透进一束绿光。'],
 ['种子长大了','看看温室里的种子，帮小松鼠把生长日记排好顺序。','小苗长出叶子啦。花盆后面滚出来一颗小红球。'],
 ['小球在哪里','小松鼠会把球藏在箱子周围。听懂位置，就能找到去山顶的方向。','球里藏着一枚星星指南针！沿着它指的方向，去山顶看日出吧。']
]
const pinePaths=[pineHan,picnic,pineBoat,moonDeck,forestClues,shareFruit,pinePuzzle,snowStory,sproutStory,ballStory]
function pineEnd(){
 render(`<section class="award last"><div class="post"><div class="art pineLast" role="img" aria-label="小狮子和小羊举起星星指南针，从雪山看日出"></div></div><article>${bulbs()}<h2>山顶的太阳出来啦！</h2><p>小羊顺着指南针望去。看，是我们点亮的灯塔！山脚下，一条弯弯的公路，正通向熟悉的海湾。</p><strong>松果山 · 10 个任务全部完成</strong>${go('前往星光湾','d25','flag')}${btn('d20',ic('again')+'再逛松果山','link')}${btn('d0',ic('home')+'回到灯塔岛','link')}</article></section>`,'ending');readPage()
}
function pineHan(){
 const learn=[['人','一横','大','人字中间穿过一横，变成大小的大。'],['日','一竖','田','日字中间添一竖，变成田地的田。'],['木','木','林','两个木并排，组成树林的林。'],['人','人','从','一个人跟着另一个人，组成跟从的从。']]
 const guess=(label,ask,opts,i,hint,why)=>recognize(lq('修好指路牌',ask,opts.split(''),i,hint,why,`<div class="pineSign">${label} <span>＝</span> <b>?</b></div>`),ask)
 const word=(visible,sound,choices,i,hint)=>recognize(lq('补上路牌上的字',visible,choices.split(''),i,hint,sound,example(visible),sound+'。选出空格里缺的字。'),'听完整句话，找出空格里缺的字。')
 return [explore('点开四块小路牌','点开每块牌子，看看左边的字怎样变成右边的字。',learn.map(([a,b,t,msg])=>option(t,msg,`<small>${a} ＋ ${b}</small><span>${t}</span>`)),'bigHan'),
 guess('人 ＋ 一横','在人字中间穿过一横，会变成哪个字？','天大太',1,'只加一横，不能多一点。','大小的大。'),
 guess('日 ＋ 一竖','日字中间从上到下添一竖，变成什么字？','目白田',2,'这一竖把里面分成了四个小格。','田地的田。'),
 guess('木 ＋ 木','两个木并排站，合成一个什么字？','林森本',0,'只要两棵树，左右各一棵。','两个木，树林的林。'),
 guess('人 ＋ 人 ＋ 人','三个人，上面一个，下面两个，合成哪个字？','从众大',1,'先找下面并排的两个人，再看上面。','人多就是众。'),
 word('茂密的 □ 林','茂密的森林。','林本森',2,'三棵树，上面一棵，下面两棵。'),
 word('一 □ 故事书','一本故事书。','本木林',0,'树根那里多了一小横。'),
 word('稻 □ 里有青蛙','稻田里有青蛙。','目田日',1,'里面有四个小方格。')]
}
const pineSpeech=[
 ['I see pears, bananas and peaches.','我看见梨、香蕉和桃子。'],['I see stars, cars and trains.','我看见星星、汽车和火车。'],['I see goats, eggs and birds.','我看见山羊、鸡蛋和小鸟。'],
 ['I see boats and books.','我看见小船和书。'],['I see ducks and cats.','我看见鸭子和猫。'],['I like dogs and hats.','我喜欢小狗和帽子。'],
 ['I like cats and dogs.','我喜欢猫和狗。'],['It is snowing, but I am warm.','外面在下雪，可是我很暖和。'],['The box is big, but it is light.','箱子很大，可是很轻。'],['He is little, but he can jump high.','他个子小，却能跳得很高。'],
 ...['in','on','under','behind'].map((p,i)=>[`The ball is ${p} the box.`,`球在箱子${['里面','上面','下面','后面'][i]}。`])]
const pineVoice=i=>'@pine-'+i
function sentencePair(ids,tip){
 return explore('听一听，跟着说',tip,ids.map(i=>{const [s,z]=pineSpeech[i];return option(s,[pineVoice(i),z],`<span>${s.replace(/(,| and | but )/g,'<em>$1</em>')}</span><small>${z}</small>`)}),'stageRead')
}
function pineMarks(i,end=false){
 const [s,z]=pineSpeech[i],opts=i===0?['.',',','?']:i===1?[',','?','.']:['?','.',',']
 const name={'.':'句号',',':'逗号','?':'问号'},blank=end?s.slice(0,-1)+' □':s.replace(',',' □')
 const ask=end?'这句话说完了，要用什么标点？':'列举三样东西，第一样和第二样中间填什么？'
 return {afterClip:pineVoice(i),...lq('清单上的小停顿',ask,opts.map(m=>option(m,name[m],`<b>${m}</b><small>${name[m]}</small>`)),opts.indexOf(end?'.':','),end?'这是在告诉朋友一件事。':'东西还没说完，只要停一小下。',end?'说完一句话，用句号。':'列举三样东西，前两样之间用逗号。',`<div class="pineEnglish">${blank}</div>`,[ask,z])}
}
const sentenceChoice=(i,opts)=>lq('听懂了哪一句？',pineSpeech[i][1]+'选出意思相同的英语。',opts.map(n=>option(pineSpeech[n][0],pineVoice(n))),opts.indexOf(i),'点小喇叭，听听两个名字是不是都对。','说对啦。'+pineSpeech[i][1])
const linkWords=[option('and',pineVoice(14)),option('but',pineVoice(15))]
function pineJoin(i,contrast){
 const [s,z]=pineSpeech[i],word=contrast?'but':'and'
 const opts=i%2?linkWords:linkWords.slice().reverse()
 return {afterClip:pineVoice(i),...lq('给句子搭座桥',z,opts,opts.findIndex(x=>x.label===word),'想一想，是两样都要，还是后面的话转了个弯？',contrast?'后半句有转折，用表示可是的词。':'把两个朋友连在一起，用表示和的词。',`<div class="pineEnglish">${s.replace(' '+word+' ',' <b>___</b> ')}</div>`,[z,'空白处选哪个词？'])}
}
function picnic(){
 return [wordSet('ay',[['day','一天'],['play','玩耍'],['tray','托盘'],['stay','停留']]),wordPick('托盘',['day','stay','tray'],2),gap('play','pla _',['y','t','n'],0),gap('stay','_ tay',['p','s','t'],1),
 sentencePair([0,1],'听小羊一口气说三样东西。第一样后面用逗号，最后一样前面用表示和的词。'),pineMarks(0),pineMarks(1,true),pineMarks(2),sentenceChoice(2,[1,2,0])]
}
function pineBoat(){
 return [wordSet('oa',[['boat','小船'],['coat','外套'],['goat','山羊'],['road','道路']]),wordPick('山羊',['coat','goat','boat'],1),gap('boat','_ oat',['g','c','b'],2),gap('road','r __ d',['oa','ay','ee'],0),
 sentencePair([3,4],['听一听。',pineVoice(14),'意思是和。用它把两样东西连起来。']),sentenceChoice(4,[4,3,5]),pineJoin(3,false),sentenceChoice(5,[6,3,5])]
}
function snowStory(){
 return [wordSet('ow',[['snow','雪'],['grow','生长'],['slow','缓慢的'],['show','展示']]),wordPick('展示',['show','snow','slow'],0),gap('grow','_ row',['s','g','t'],1),gap('snow','sn __',['oa','oo','ow'],2),
 sentencePair([6,7],[pineVoice(14),'表示和。',pineVoice(15),'表示可是。听听哪句话的意思转了个弯。']),pineJoin(8,true),pineJoin(6,false),pineJoin(9,true),pineJoin(7,true)]
}


const moonNames=['新月','上弦月','满月','下弦月']
function phasePic(n){
 return svg('0 0 110 110',`<circle cx="55" cy="55" r="50" fill="#26385e" stroke="#829bc9" stroke-width="2"/>
 ${n===2?'<circle cx="55" cy="55" r="50" fill="#ffe7a5"/>':n===0?'':`<path d="M55 5A50 50 0 0 ${n===1?1:0} 55 105Z" fill="#ffe7a5"/>`}
 ${n?`<g fill="#d8a958" opacity=".35">${[1,3].map(side=>(n===side||n===2)?`<g transform="translate(55 55) scale(${side===1?1:-1} 1)"><circle cx="21" cy="-21" r="8"/><circle cx="30" cy="-8" r="4"/><circle cx="14" cy="26" r="11"/></g>`:'').join('')}</g>`:''}`,'phasePic')
}
function moonDeck(){
 const n=st.moon||0,explain=['亮的一面背向我们，几乎看不见。','能看见右边半个月亮。','亮的一面朝向我们，看起来像圆盘。','能看见左边半个月亮。']
 const card={title:'船长的月相册',instruction:'每翻一张，约过一周。看完一圈再回到新月。',experiment:true,deck:true,prompt:[moonNames[n]+'。'+explain[n],'这里选了四种有代表性的月相。点下一张，看看亮的部分怎么变。'],prop:`<div class="skyBook"><div>${phasePic(n)}<b>${moonNames[n]}</b></div><div>${moonNames.map((x,i)=>btn('phase'+i,phasePic(i)+x,'',`aria-label="看${x}" aria-pressed="${n===i}"`)).join('')}</div></div>`,buttons:go('下一张','moonNext')}
 const which=(ask,opts,answer,hint)=>lq('月相转一圈',ask,opts.map(i=>option(moonNames[i],moonNames[i],phasePic(i)+`<small>${moonNames[i]}</small>`)),opts.indexOf(answer),hint,'对啦，是'+moonNames[answer]+'。')
 return [card,
 lq('月亮真的变小了吗？','月相变化时，变化的是什么？',['月亮本身的大小','我们看到的亮面形状','月亮上的石头'],1,'想想那四张卡片，圆圈的大小变了吗？','月亮还是那个月亮。我们看到的亮面形状在变。'),
 which('哪张卡上的月亮像圆盘？',[1,2,0],2,'看看哪一张，整个圆盘都是亮的。'),
 which('从新月开始，下一张卡是什么？',[1,3,2],1,'先看到右边亮了一半。'),
 which('从满月开始，下一张卡是什么？',[0,1,3],3,'右边渐渐暗下去了，左边还亮着。'),
 which('从满月出发，往后翻两张卡，停在哪里？',[2,0,1],0,'第一张是下弦月，再往后翻一次。'),
 lq('做一名月亮观察员','想知道月亮怎么变，可以怎么记录？',['隔几天画一次','只看一眼','每次都画圆'],0,'要比一比不同日子看到的月亮。','隔几天画下看到的亮面，写上日期，过一阵再比较。')]
}
function forestClues(){
 const clue=(title,line,opts,i,hint,why)=>lq(title,line,opts,i,hint,why,'',[line,title])
 return [explore('小侦探看仔细','先说看到什么，再想可能发生了什么。点开两张卡片。',[
 option('脚印','我看到一串小脚印，通向松树。',`<small>我看到</small><span>泥地里有脚印</span>`),
 option('猜想','我猜，有小动物从这里走过。只看脚印，还不能肯定是哪只动物。',`<small>我猜想</small><span>小动物走过这里</span>`)],'stageLetters'),
 clue('哪条线索最有用？','小羊猜，有小动物刚从树下走过。',['树叶很绿','新鲜的脚印','树上有松果'],1,'看看地上，走路可能留下什么？','泥地里新鲜的脚印，说明可能有小动物走过。'),
 clue('什么最能说明起风了？','小狮子隔着关好的窗，看见外面的变化。',['旗子朝一边飘','门是红的','天空有云'],0,'哪一样会被风吹动？','旗子一直朝一边飘，外面很可能有风。'),
 clue('最可能发生了什么？','盘子里的饼干缺了一块，缺口有一排小牙印。',['被水泡过','被风吹走','有人咬过'],2,'什么会留下牙印？','饼干上的小牙印，支持有人咬过这个猜想。'),
 clue('哪条线索支持它？','小松鼠说，温室里的花可能该浇水了。',['花盆是蓝的','土干了，叶子垂着','窗边有把椅子'],1,'想想缺水的花可能是什么样。','土很干，叶子也垂着，花可能缺水了。'),
 clue('谁的猜想更有根据？','岸边有一把湿伞，路上还有许多小水坑。',['刚下过雨','要过生日','有人在唱歌'],0,'湿伞和水坑，可能都和什么有关？','刚下过雨，可以解释湿伞和路上的水坑。'),
 clue('现在能肯定是谁吗？','只看到一串小脚印，没看到动物。',['肯定是小兔','肯定是松鼠','还不能确定'],2,'别的动物也可能留下小脚印。','还要找更多线索。瞧，松树后面真的探出了一只小松鼠！')]
}
function shareFruit(){
 const pile=(n)=>rep(n,()=>'<i class="redFruit"></i>')
 const give=(total,people)=>{
 const counts=Array.from({length:people},(_,i)=>st.order.filter(x=>x===i).length),left=total-st.order.length
 const line=`把${cnNumber(total)}个苹果平均分到${lakeNum(people)}只篮子里。`
 return {experiment:true,give:true,counts,left,total,title:`${total} 个苹果，${people} 只篮子`,instruction:'点篮子放苹果，每次一个。分好后点检查。',prompt:[line,'可以一只篮子放一个，轮流分。放错了点撤回。'],prop:`<div class="fruitTop"><span>还剩 ${left} 个</span><div>${pile(left)}</div></div><div class="fruitBaskets">${counts.map((n,i)=>btn('basket'+i,`<div>${pile(n)}</div><strong>${n} 个</strong>`,'',`aria-label="第${i+1}篮 ${n}个"`)).join('')}</div>`,buttons:btn('fruitUndo',ic('again')+'撤回','soft')+go('检查','fruitDone')}
 }
 const ask=(t,k,nums,pack=false)=>lq(pack?'每袋一样多':'每人一样多',pack?`${t} 个苹果，每 ${k} 个装一袋，能装几袋？`:`${t} 个苹果平均分给 ${k} 人，每人几个？`,lakeValues(nums,pack?'袋':'个'),nums.indexOf(t/k),pack?'每拿走一组，就多装一袋。':'分一轮，每个人都要拿到一个。',`${cnNumber(t)}除以${cnNumber(k)}等于${cnNumber(t/k)}。`+(pack?`能装${lakeNum(t/k)}袋。`:`每人${lakeNum(t/k)}个。`),example(`${t} ÷ ${k} ＝ ？`))
 return [give(6,2),give(9,3),ask(8,2,[3,4,6]),ask(6,3,[2,3,4],true),ask(12,2,[5,4,6]),ask(20,5,[4,5,3],true),ask(15,3,[4,5,6]),ask(24,4,[4,8,6])]
}
function pinePuzzle(){
 const perm=['1234','3241','2413','4321','1432','4132'][st.step]
 const solution=[2,4,1,3,1,3,2,4,4,2,3,1,3,1,4,2].map(v=>Number(perm[v-1]))
 function puzzle(holes,kind,guide){
 const placed=st.order.length,selected=holes[placed]??holes.at(-1),values=solution.map((x,i)=>holes.slice(placed).includes(i)?0:x)
 const row=i=>Math.floor(i/4),col=i=>i%4,box=i=>Math.floor(i/8)*2+Math.floor(col(i)/2)
 const names=['横着的一行','竖着的一列','粗线里的小方块']
 const focus=[row,col,box][kind],block=values.map((v,i)=>focus(i)===focus(selected)?v:null).filter(i=>i!==null)
 return {experiment:true,puzzle:true,title:holes.length===1?'数字锁缺了谁？':`打开数字锁　${placed}/${holes.length}`,instruction:guide,holes,selected,solution,values,prompt:['每行、每列、每个粗线小方块都要有一到四，各一次。',guide,`看看${names[kind]}，${block.map(x=>x?cnNumber(x):'空格').join('，')}。金色的问号填几？`],prop:`<div class="pineGrid">${values.map((x,i)=>`<b class="${focus(i)===focus(selected)?'guide':''} ${i===selected&&!x?'aim':''} ${x&&holes.includes(i)?'entered':''}">${x||(i===selected?'？':'·')}</b>`).join('')}</div><div class="digitRow">${[1,2,3,4].map(x=>btn('digit'+x,x,'soft')).join('')}</div>`}
 }
 return [puzzle([0],0,'先横着看浅蓝色这一行。'),puzzle([7],1,'这次竖着看浅蓝色这一列。'),puzzle([10],2,'看看粗线围出的小方块。'),puzzle([13,3],0,'一行一行找，填好一格再看下一格。'),puzzle([4,6,13],1,'一列里不能有重复的数字。'),puzzle([1,7,8,14],2,'每个小方块都缺一个数字，依次填好。')]
}
function sproutStory(){
 const steps=[['播种','把种子埋进土里。'],['发芽','种子裂开，长出了小芽。'],['长叶','小芽从土里钻出来，展开了叶子。']]
 const chart=i=>svg('0 0 90 66',`<rect y="44" width="90" height="22" rx="7" fill="#ae7144"/><ellipse cx="44" cy="50" rx="9" ry="5" fill="#ffdd8e" transform="rotate(-25 44 50)"/>${i?`<path d="M44 49Q51 54 45 62M42 49Q31 38 45 ${i===1?34:10}" fill="none" stroke="#47843a" stroke-width="4" stroke-linecap="round"/>`:''}${i===2?'<path d="M41 30Q15 30 14 10Q41 8 41 30M43 20Q48 1 74 4Q72 24 43 20" fill="#60a53b"/>':''}`,'seedPlot')
 const sort=(title,items,ids,tip,pics=false)=>{
 const n=st.order.length
 return {...lq(title,'先做什么？再做什么？最后呢？',ids.map(k=>option(items[k],items[k],(pics?chart(k):'')+`<small>${items[k]}</small>`)),ids.indexOf(n),tip,'先'+items[0]+'，再'+items[1]+'，最后'+items[2]+'。',`<div class="orderPath">${items.map((s,j)=>`<b class="${j===n?'hereStep':''}">${j<n?s:['先','再','最后'][j]}</b>`).join('')}</div>`,title+'。按事情发生的顺序，一张一张点。'),pineSort:true}
 }
 return [explore('种子的生长日记','点开每幅图，听一听种子长大的故事。',steps.map(([s,z],i)=>option(s,z,chart(i)+`<span>${s}</span>`)),'seedCards'),
 sort('种子长大了',steps.map(s=>s[0]),[1,2,0],'种子先住进土里，发了芽，才会展开叶子。',true),
 lq('中间少了哪一步？','先拿来积木，最后拍下高塔的照片。',['收起照片','搭起高塔','打开窗户'],1,'照片里的高塔是怎么来的？','一块块搭好积木，才有高塔可以拍。'),
 sort('给小羊插花',['拿空瓶','装上水','插入花'],[2,0,1],'先得有瓶子，才有地方装水。花要插进水里。'),
 lq('哪一步要先做？','钥匙还在包里，门锁着。要进屋，第一步做什么？',['推开门','走进屋','取出钥匙'],2,'开锁先要有钥匙。','先拿到钥匙，再开锁，最后推开门。'),
 sort('寄一张明信片',['写好信','贴邮票','投进邮筒'],[2,1,0],'先把想说的话写下来，贴好邮票才能寄出去。'),
 sort('制作小陶碗',['捏碗形','入窑烧','取成品'],[1,0,2],'先要有碗的形状，烧好冷却以后才可以取出来。')]
}


const pinePlaces=['in','on','under','behind'],pineZh=['里面','上面','下面','后面']
function boxScene(i,mini=false){
 const ball=(x,y)=>`<g transform="translate(${x} ${y}) scale(${i===2?.76:1})"><circle r="20" fill="#eb4d38" stroke="#90313a" stroke-width="2"/><path d="M-18 -8Q0 9 18 -8" fill="none" stroke="#ffd55d" stroke-width="6"/><ellipse cx="-7" cy="-12" rx="6" ry="3" fill="white"/></g>`
 return svg('0 0 260 174',`<rect width="260" height="174" rx="19" fill="#dff2ee"/><rect y="144" width="260" height="30" fill="#9ac7bb"/><ellipse cx="130" cy="150" rx="96" ry="8" fill="#68a59d"/>
 ${i===3?ball(187,87):''}
 <g stroke="#754732" stroke-width="3" stroke-linejoin="round"><path d="M67 56H193L182 83H78Z" fill="#8c5335"/><path d="M67 56L78 83V136L67 117ZM193 56L182 83V136L193 117Z" fill="#ffc469"/>${i===0?ball(130,82):''}
 <path d="M78 83H182V136H78Z" fill="#e7a356" fill-opacity="${i===0?'.52':'1'}"/><path d="M78 91H182M78 128H182" stroke="#c77b3f"/><rect x="67" y="56" width="126" height="10" rx="3" fill="#ffe0a5" opacity="${i===0?0:1}"/>
 <path fill="#ba7a41" d="M81 136h10v22H81ZM169 136h10v22h-10Z"/></g>
 ${i===1?ball(130,35):i===2?ball(130,152):''}`,'pineBox'+(mini?' miniBox':''))
}
function ballStory(){
 const place=st.placed??1
 const listenTo=i=>lq('听英文，把球放好','听句子，选出对应的图。',[1,3,0,2].map(j=>option('图'+(1+[1,3,0,2].indexOf(j)),'第'+cnNumber([1,3,0,2].indexOf(j)+1)+'幅图',boxScene(j,true))),[1,3,0,2].indexOf(i),'再听听句子，注意小球和箱子的位置。',pineSpeech[i+10][1],focusCue('再听句子','位置句'),[pineVoice(i+10),'点一下对应的图。'])
 const choose=(i,opts)=>lq('小球藏在哪里？','看图选一个英文位置词。',opts.map(x=>spokenWord(pinePlaces[x])),opts.indexOf(i),'看看小球有没有被箱子挡住，再看箱口和箱底。',pineSpeech[10+i][1],boxScene(i))
 return [explore('小球在哪里？','点四张卡，听听小球在箱子的什么地方。',pinePlaces.map((w,i)=>option(w,['@word-'+w,'在'+pineZh[i]],`<span>${w}</span><small>在${pineZh[i]}</small>`))),
 {title:'给小球搬家',experiment:true,moveBall:true,prompt:['点四个位置词，让小球搬家。每个地方都试一试。'],instruction:`点四个位置词移动小球。已试 ${st.seen.length}/4 处。`,prop:boxScene(place)+`<div class="moveBall">${pinePlaces.map((w,i)=>btn('placeBall'+i,ic('sound')+w+(st.seen.includes(i)?ic('tick'):''),'soft',`aria-label="${w}" aria-pressed="${place===i}"`)).join('')}</div>`,buttons:st.seen.length===4?go('我来挑战','windNext'):''},
 gap('under','unde _',['l','r','s'],1),choose(0,[3,0,2]),choose(3,[3,1,2]),
 {...listenTo(1),images:true,readOptions:false},{...listenTo(2),images:true,readOptions:false},{...listenTo(3),images:true,readOptions:false},{...listenTo(0),images:true,readOptions:false}]
}
function pineListen(k,b,c){
 if(k.startsWith('placeBall')&&c.moveBall){
  unmute()
  const i=+k.slice(-1)
  st.placed=i;seen(i);paint()
  const node=$(`[data-k=${k}]`)
  readQueue({name:'@word-'+pinePlaces[i],node},{name:pineVoice(i+10),node},pineSpeech[i+10][1],st.seen.length===4?'点金色按钮，试一试。':'')
  if(st.seen.length===4)bringNextIntoView()
  return true
 }
 return false
}
function pineReveal(c,i){
 if(c.afterClip)$('[data-k=repeat]').innerHTML=ic('sound')+'听完整句'
 if($('.pineSign b'))$('.pineSign b').textContent=c.opts[i].label
 if($('.pineEnglish')){
  const label=c.opts[i].label
  $('.pineEnglish').textContent=$('.pineEnglish').textContent.replace(/ □|___/,label)
 }
}
function pineTap(k,b,c){
 if(c.pineSort&&/^q\d$/.test(k)){
  const i=+k.slice(-1)
  if(i!==c.ans){wrong(c.hint,b);return true}
  st.order.push(i);paint()
  if(st.order.length===3){$(`[data-k=q${i}]`).classList.add('correct');if(c.afterClip)pineReveal(c,i);windRight(c.why)}
  else readQueue(...c.opts[i].audio,'接下来呢？')
  return true
 }
 if(c.deck&&(k==='moonNext'||k.startsWith('phase'))){
  let last=st.moon||0
  seen(last);st.moon=k==='moonNext'?(last+1)%4:Number(k.slice(-1));seen(st.moon);paint()
  if(st.seen.length===4&&st.moon===0)windRight('新月，上弦月，满月，下弦月，又回到了新月。')
  else readQueue(st.card.prompt[0],st.seen.length===4?'回到新月看看。':'点下一张。')
  return true
 }
 if(c.give){
  if(k==='fruitDone'){
   if(c.left)wrong('还有'+cnNumber(c.left)+'个没分完。',b)
   else if(new Set(c.counts).size>1)wrong('数量不一样。点撤回，把苹果挪到少的篮子里。',b)
   else windRight(`每篮${lakeNum(c.counts[0])}个，一样多！${cnNumber(c.total)}除以${cnNumber(c.counts.length)}，等于${cnNumber(c.counts[0])}。`)
   return true
  }
  if(k==='fruitUndo'||k.startsWith('basket')){
   if(k==='fruitUndo')st.order.pop()
   else if(!c.left){wrong('苹果分完了，可以点检查，也可以撤回。',b);return true}
   else st.order.push(+k.slice(-1))
   paint();effect()
   readQueue(k==='fruitUndo'?'还剩'+cnNumber(st.card.left)+'个。':'这个篮子里有'+lakeNum(st.card.counts[+k.slice(-1)])+'个。',!st.card.left?'点检查。':'')
   return true
  }
 }
 if(c.puzzle&&k.startsWith('digit')){
  const n=+k.slice(-1)
  if(n!==c.solution[c.selected]){
   wrong(`${cnNumber(n)}已经有了。看看浅蓝色的格子，一、二、三、四，还缺几？`,b);return true
  }
  st.order.push(n);paint()
  if(st.order.length===c.holes.length)windRight(st.last?'密码全对了，木屋的门打开啦！':'填对了，横着看，竖着看，小方块里也不重复。')
  else readQueue('填对啦。',st.card.prompt.at(-1))
  return true
 }
 return false
}

