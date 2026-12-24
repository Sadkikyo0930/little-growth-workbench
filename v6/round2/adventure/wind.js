
'use strict'
const windKeys=['c3','m4','c4','e4','e5','s3','c5','m5','m6','e6']
const windDays=[
 ['月光小帆船','灯塔亮了！小狮子和小羊坐船去风车岛，给停转的大风车送零件。'],
 ['蜜蜂带路','船靠岸了！果园的路牌被风吹乱了，跟着蜜蜂找回通往海边的路。'],
 ['海边的风车','海边飘来一阵茶香。喝完热茶，打开风车的小门，看看哪里卡住了。'],
 ['麦香小屋','风车转起来了！松鼠请你把磨好的面粉送到三间小屋，准备晚宴。'],
 ['月光晚宴','月亮又升起来了。数好餐具，找回汤勺，和岛上的朋友一起开饭吧！']
]
const windLessons=[
 ['静夜思','小羊想家了。陪它望着月亮，读一首李白的诗。','小羊记住了这首诗。快去船舱，帮它数一数零件！'],
 ['整十加减','每箱装十个零件。帮小狮子清点船上的货。','零件都到齐了，岸边有只小蜜蜂在招手！'],
 ['从图画到汉字','用图画猜汉字，帮蜜蜂修好果园的路牌。','路牌指向一棵小树。听，谁在树上嗡嗡叫？'],
 ['蜜蜂和小树','找出蜜蜂和小树英文名字里的双胞胎字母。','蜜蜂把你们带到了海边。小羊已经闻到茶香了！'],
 ['海边茶会','给茶会上的东西挂好英文标签，找出两种拼法。','茶会结束！带着零件去看看旁边的风车吧。'],
 ['齿轮转啊转','风车卡住了！试着装上齿轮，让它们一起转。','听，风车又转起来了！第一袋面粉磨好了。'],
 ['谁住在鼻音小屋','三间小屋的名字听起来很像，帮松鼠认清门牌。','门牌找对啦！现在要数一数小屋里的面粉。'],
 ['十和一分开算','把两批面粉合起来。十袋装一箱，散装的单独数。','面粉送齐了。明晚，大家要一起参加月光晚宴。'],
 ['跨越十位','餐具越送越多。每凑满十把勺子就装成一盒。','勺子分好了。小羊还想找一把大汤勺！'],
 ['月亮和勺子','听清两种不同的声音，帮小羊找回晚宴的汤勺。','热汤端上桌啦。大家围着转动的风车，一起赏月。']
]
function windEnd(){
 render(`<section class="award last"><div class="post"><div class="art windLast" role="img" aria-label="小羊和小狮子开车穿过花田"></div></div><article>${bulbs()}<h2>风车岛的晚宴开席啦！</h2><p>小羊举起汤勺说，今晚的月亮和船上的一样圆。小狮子笑了，这回，身边多了好多朋友！</p><strong>风车岛 · 10 个任务全部完成</strong>${go('前往回声谷','d10','flag')}${btn('d5',ic('again')+'再逛风车岛','link')}${btn('d0',ic('home')+'回到灯塔岛','link')}</article></section>`,'ending');readPage()
}
const audioList=a=>Array.isArray(a)?a:[a]
const option=(label,audio=label,html=label)=>({label,html,audio:audioList(audio)})
const quizCard=(title,prompt,opts,ans,hint,why,prop='',instruction='点小喇叭听，点下面的卡片作答。')=>({title,prompt:audioList(prompt),opts:opts.map(o=>typeof o==='string'?option(o):o),ans,hint,why,prop,instruction})
const explore=(title,prompt,cards,style='')=>({title,prompt:audioList(prompt),cards,style})
const term=(word,zh,sound)=>option(word,['@word-'+word,zh],`<span>${word.replace(sound,`<em>${sound}</em>`)}</span><small>${zh}</small>`)
const letters=s=>option(s,[...s].map(c=>'@letter-'+c))
const spokenWord=s=>option(s,'@word-'+s)
const focusCue=(label,audio)=>btn('cue',ic('sound')+label,'listenWord',`aria-label="再听 ${audio}"`)
const example=(text)=>`<div class="example">${text}</div>`
const poem=['床前明月光','疑是地上霜','举头望明月','低头思故乡']
const meaning=['床前洒满了明亮的月光。','月光白白的，好像地上结了一层霜。','抬起头，望着天上的月亮。','低下头，思念自己的家乡。']
function verse(){
 return [
 explore('和小羊一起读','静夜思，唐，李白。点亮每一行，听一遍，再跟着读一遍。',poem.map((line,i)=>option(line,[line+'。',meaning[i]],`<span>${line}</span>`)),'verse'),
 ...[0,2].map((i,j)=>quizCard('接着读下一句',poem[i]+'。下一句是什么？',[poem[3],poem[1],poem[0]],[1,0][j],j?'举头是抬起头，下一句会做什么动作？':'月光白白的，像地上的什么？',poem[i]+'，'+poem[i+1]+'。',example(poem[i]+'，<br>□□□□□。'))),
 quizCard('补上月光里的字','床前，空一个字，月光。空格里读什么？',['白','明','小'],1,'想想看，月亮照得亮亮的。','床前明月光。明，就是明亮的意思。',example('床 前 <em>？</em> 月 光')),
 quizCard('诗人低头想起了什么？','诗人低下头，想起了什么？',['故乡','帆船','小树'],0,'再听最后一句，低头思故乡。','李白想家了。我们再读一遍。'+poem.join('，')+'。')
 ]
}
const symbolsWind=[
 ['日','太阳圆圆的，像一个圈，中间加一点。','<circle cx="50" cy="48" r="23" fill="#ffd454"/><path d="M50 9v8m0 62v8M10 48h8m64 0h8M22 20l6 6m44 44 6 6m0-56-6 6M28 70l-6 6"/>'],
 ['山','中间高，两边低，三座山峰连在一起。','<path fill="#6cc6ac" d="M5 78 23 36 32 51 51 14 66 48 78 29 96 78Z"/><path fill="white" d="M40 36 51 14 61 36 52 32Z"/>'],
 ['木','树干直直的，上面是树枝，下面是树根。','<path fill="#85c755" d="M29 60C3 59 6 28 26 31 21 0 77 0 73 30 98 26 97 61 71 60Z"/><path stroke="#844623" d="M50 28V76M29 37 50 53 70 38M32 85 50 70 69 85"/>'],
 ['雨','横线下面，一点一点，像从云里落下来的雨滴。','<path fill="#a7dcfd" d="M22 50C0 48 3 24 25 24 32 2 67 4 73 24 97 24 97 50 75 50Z"/><path stroke="#1178cd" d="M27 60l-4 10m21-6-6 17m26-20-6 16m20-18-4 12"/>']
]
const pic=i=>svg('0 0 100 94',`<g stroke="#193c54" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${symbolsWind[i][2]}</g>`,'glyph')
// 认字题只读题干。字音留到答对后讲解。
function recognize(card,instruction){
 return {...card,instruction,readOptions:false}
}
function drawings(){
 const hints=['留意外面的一圈和中间的一笔。','找一找三条竖线，哪一条最高？','找一条长竖线，再看看两边的树枝。','注意横线下面的四个小点。']
 return [explore('点图画，变汉字','有些汉字，是照着东西的样子画出来的。点开四幅图，找找哪里像。',symbolsWind.map(([ch,ex],i)=>option(ch,[ch+'。'+ex],pic(i)+`<b>${st.seen.includes(i)?ch:'？'}</b>`)),'pictures'),
 ...[2,0,3,1].map((i,j)=>recognize(quizCard('给图画挂路牌','仔细看，哪一个字和图画最像？',[['山','雨','木'],['日','山','木'],['木','雨','日'],['山','日','雨']][j],[2,0,1,0][j],hints[i],'找到了！'+symbolsWind[i][0]+'。'+symbolsWind[i][1],pic(i)),'看看图画，点一下最像它的字。')),
 recognize(quizCard('听谜语猜一猜','一团红光会发热，能把干柴烧成灰。猜一个字。',['水','火','山'],1,'想一想，什么能把木柴烧成灰？','火。火字两旁的点，就像跳动的火苗。',example('一团红光会发热，<br>能把干柴烧成灰。')),'听完谜语，点一下你猜的字。')]
}
function bees(){
 let words=['bee','tree','feet','seed']
 return [explore('找找双胞胎字母',['听蜜蜂和小树的名字。它们都有两个一样的字母。','@letter-e','@letter-e','点四张卡听听，这两个字母一起发什么音。'],words.map((w,i)=>term(w,['蜜蜂','树','双脚','种子'][i],'ee'))),
 ...words.map((w,i)=>quizCard('把单词补完整',['@word-'+w,'听单词，缺了哪两个字母？'],[['ea','ee','ie'],['ee','ae','ea'],['ie','ea','ee'],['ea','ee','ae']][i].map(letters),[1,0,2,1][i],'想想双胞胎，两个字母应该长得一样。',['两个字母','@letter-e','@letter-e','放在一起，','@word-'+w],focusCue(w.replace('ee','_ _'), '单词'))),
 quizCard('哪个单词是小树？','听三个单词，选出小树。',['seed','feet','tree'].map(spokenWord),2,['听听小树的名字。','@word-tree'],['找到树了！','@word-tree'])]
}
function teaParty(){
 return [explore('海边的小茶桌',['茶和海的发音里，有和蜜蜂相似的声音。','@word-bee','这次换了一种拼法。点开词卡，看看橙色字母。'],['tea','sea','leaf','peach'].map((w,i)=>term(w,['茶','海','叶子','桃子'][i],'ea'))),
 ...['tea','tree','leaf','sea','seed'].map((w,i)=>{
 let ea=w.includes('ea'),help=ea?'想想茶会上的四张词卡。':'想想果园里的双胞胎字母。'
 return quizCard('这张标签怎么拼？',['@word-'+w,['茶','树','叶子','海','种子'][i]+'，应该补上哪两个字母？'],['ee','ea'].map(letters),ea?1:0,help,['这个词用','@letter-e',ea?'@letter-a':'@letter-e','再读一遍，','@word-'+w],focusCue(w.replace(/e[ae]/,'_ _'),'单词'))
 }),
 quizCard('哪个单词是茶？','找出表示茶的单词。',['sea','tea','peach'].map(spokenWord),1,['茶的名字，开头是字母','@letter-t'],['一杯茶，','@word-tea','茶会开始了！'])]
}
function moon(){
 return [explore('听听月亮和书',['两个圆圆的字母，','@letter-o','@letter-o','在月亮里读得长，','@word-moon','在书里读得短。','@word-book','分别点开听听看。'],['moon','book','spoon','look'].map((w,i)=>term(w,['月亮 · 长音','书 · 短音','勺子 · 长音','看 · 短音'][i],'oo'))),
 ...['look','spoon','food','book','boot','hook'].map((w,i)=>{
 let long=[1,2,4].includes(i)
 return quizCard('和谁的声音像？',['@word-'+w,'听中间的声音，像月亮的长音，还是书的短音？'],[option('长音',['长音','@word-moon'],'长音<small>moon</small>'),option('短音',['短音','@word-book'],'短音<small>book</small>')],long?0:1,['比较一下。','@word-moon','@word-book','再听。','@word-'+w],['@word-'+w,'和','@word-'+(long?'moon':'book'),long?'一样，是长音。':'一样，是短音。'],focusCue(w,'单词'))
 }),
 quizCard('帮小羊找到勺子','哪一个单词是勺子？',['book','moon','spoon'].map(spokenWord),2,['再听一遍勺子。','@word-spoon'],['@word-spoon','找到汤勺了，开饭啦！'])]
}


const house=(i)=>svg('0 0 100 84',`<g stroke="#183354" stroke-width="4" stroke-linejoin="round"><path fill="#ffefc4" d="M15 35h70v45H15Z"/><path fill="${['#ef6947','#38a9cb','#ffc639'][i]}" d="M4 40 50 4 96 40Z"/><path fill="#996142" d="M39 80V61a11 11 0 0 1 22 0v19Z"/></g>`,'hut')
function homes(){
 const names=['山','门','林'],words=['高山的山','大门的门','树林的林']
 return [explore('听听三间小屋','前鼻韵母，收尾时让舌尖轻轻碰一碰上牙背。点每间屋，听一对字，留意最后的声音。',words.map((w,i)=>option(names[i],[w+'。'+['蓝天的蓝','本子的本','金子的金'][i]+'。这两个字的韵母相同。'],house(i)+`<span>${names[i]}</span><small>${['shān','mén','lín'][i]}</small><em>${['an','en','in'][i]}</em>`)),'houses'),
 ...[['盘','盘子的盘',0],['针','指针的针',1],['金','金子的金',2],['饭','米饭的饭',0],['近','远近的近',2],['深','深浅的深',1]].map(([ch,word,ans])=>quizCard('它住在哪间小屋？',word+'，和哪个门牌的韵母一样？',names.map((n,i)=>option(n,words[i],`${house(i)}<b>${n}</b><small>${['an','en','in'][i]}</small>`)),ans,'再听听，'+word+'。只比较尾音，不用管声调。',word+'，和'+words[ans]+'，韵母一样。',focusCue(ch,word))) ]
}
function crates(n,unit=0){
 return `<div class="crates">${rep(Math.floor(n/10),()=>'<b>10</b>')}${rep(n%10,()=>'<i></i>')}${unit&&n===0?'空':''}</div>`
}
function tens(){
 return [[30,20],[60,-30],[50,30],[100,-50]].map(([a,d])=>{
 let n=st.num||0,sub=d<0,target=Math.abs(d)/10,ready=n===target
 return {title:`${a} ${sub?'−':'＋'} ${Math.abs(d)} ＝ ${ready?a+d:'？'}`,prompt:[`每箱十个。现在有${cnNumber(a)}个，${sub?'搬走':'搬来'}${cnNumber(Math.abs(d))}个。点下面的按钮，一次搬一箱。`],instruction:`每箱 10 个，请${sub?'搬走':'搬来'} ${Math.abs(d)} 个。`,prop:`<div class="cargo">${crates(a+(sub?-n:n)*10,1)}<b>已${sub?'搬走':'搬来'} ${n} 箱</b></div>`,action:sub?'搬走一箱':'搬来一箱',target,why:`${cnNumber(a/10)}个十，${sub?'减去':'加上'}${cnNumber(target)}个十，${sub?'还剩':'一共'}${cnNumber((a+d)/10)}个十，就是${cnNumber(a+d)}。`}
 }).concat([numberQuiz(70,-20,[40,60,50]),numberQuiz(40,40,[80,90,70])])
}
function numberQuiz(a,b,opts){
 const sum=a+b,t=`${a} ${b>0?'＋':'−'} ${Math.abs(b)} ＝ ？`
 const why=index===18?'先凑到'+cnNumber(Math.ceil(a/10)*10)+'。再加剩下的'+cnNumber(sum%10)+'。':index===17?'十位和十位相加，个位和个位相加。':'数一数有几个十。'
 return quizCard('自己算一算',cnNumber(a)+(b>0?'加':'减')+cnNumber(Math.abs(b))+'，等于多少？',opts.map(n=>option(String(n),cnNumber(n))),opts.indexOf(sum),why,'答对了。'+why+'答案是'+cnNumber(sum)+'。',example(t))
}
function combine(carry){
 const list=carry?[[36,8],[29,7],[43,7]]:[[21,13],[41,25],[16,23]]
 const rounds=[]
 for(const [a,b] of list){
 const tensA=Math.floor(a/10),ones=a%10,tensB=Math.floor(b/10),extra=b%10,total=a+b,gap=10-ones
 const title=a+' ＋ '+b+' ＝ ？'
 const grid=(t,n,more)=>`<div class="abacus"><div><small>十位</small>${crates(t*10)}</div><div><small>个位</small><div class="tenframe">${rep(10,i=>`<i class="${i<n?'full':i<n+more?'new':''}"></i>`)}</div></div></div>`
 if(carry){
 const added=Math.min(gap,st.num||0)
 rounds.push({title,prompt:[`${cnNumber(a)}加${cnNumber(b)}。个位已经有${cnNumber(ones)}把勺子。点加一把，把空格填满。`],instruction:`从 ${b} 把里拿出几把，刚好凑成十？`,prop:grid(tensA,ones,added)+`<div class="loose">还没放的勺子 <b>${b-added} 把</b></div>`,target:gap,action:'加一把',why:`放了${cnNumber(gap)}把，正好凑满十把。十个一可以换成一个十。`})
 rounds.push({title:'十把换成一盒',prompt:['十格都满了，点装盒，看看十位有什么变化。'],instruction:`${a} ＋ ${b}，凑成十就装盒。`,prop:(added?grid(tensA+1,0,total%10):grid(tensA,ones,gap))+`<div class="loose">${added?`${tensA+1} 盒，另有 ${total%10} 把`:`还剩 ${b-gap} 把没放`}</div>`,target:1,action:'装盒',why:'十位多了一盒。'+(total%10?'再放入剩下的'+cnNumber(total%10)+'把。':'刚好没有剩下。')})
 }else{
 rounds.push({title,prompt:[`${cnNumber(a)}加${cnNumber(b)}。先把整箱放在一起。点合并整箱，数数有几个十。`],instruction:`先把 ${tensA} 箱和 ${tensB} 箱合起来。`,prop:st.num?grid(tensA+tensB,ones,0)+`<div class="loose">还有 ${extra} 袋没放</div>`:`<div class="batch">${crates(a)}<b>＋</b>${crates(b)}</div>`,action:'合并整箱',target:1,why:`${cnNumber(tensA)}个十加${cnNumber(tensB)}个十，一共${cnNumber(tensA+tensB)}个十。`})
 rounds.push({title,prompt:[`再合并散装的。已经有${cnNumber(ones)}袋，再放入${cnNumber(extra)}袋。点加一袋。`],instruction:`再把 ${extra} 袋放进个位。`,prop:grid(tensA+tensB,ones,st.num||0)+`<div class="loose">还有 ${extra-(st.num||0)} 袋没放</div>`,action:'加一袋',target:extra,why:`${cnNumber(ones)}加${cnNumber(extra)}等于${cnNumber(total%10)}。个位合起来不到十，不用进位。`})
 }
 const opts=[total-10,total,total+1];if(a%3)opts.unshift(...opts.splice(-(a%3)))
 rounds.push(quizCard(title,'看一看十位和个位，合起来是多少？',opts.map(n=>option(String(n),cnNumber(n))),opts.indexOf(total),'先数十位，每一格代表十，再加上个位。',`${cnNumber(Math.floor(total/10))}个十和${cnNumber(total%10)}个一，合起来是${cnNumber(total)}。`,grid(Math.floor(total/10),total%10,0)))
 }
 rounds.push(carry?numberQuiz(45,8,[43,53,54]):numberQuiz(54,15,[69,59,79]))
 return rounds
}
function cog(i,x,y,r){
 const count=12,theta=Math.PI*2/count,phase=i%2?theta/2:0
 let path=''
 for(let k=0;k<count;k++)for(const [part,scale] of [[-.5,.875],[-.30,.875],[-.17,1.115],[.17,1.115],[.30,.875]]){
 const angle=(k+part)*theta+phase
 path+=(path?'L':'M')+(r*scale*Math.cos(angle)).toFixed(2)+' '+(r*scale*Math.sin(angle)).toFixed(2)
 }
 return `<g transform="translate(${x} ${y})"><g class="spin ${i%2?'other':''}"><path d="${path}Z" fill="${['#ffc446','#58bfcd','#f68565','#adb4ff','#83d79b'][i]}" stroke="#17395a" stroke-width="1.4" stroke-linejoin="round"/><circle cx="0" cy="${-r*.67}" r="${r*.13}" fill="#133657"/><circle r="${r*.41}" fill="#fffefa" stroke="#163952" stroke-width="1.7"/></g><text y="5" font-size="15" text-anchor="middle" fill="#14334b" font-weight="900">${i+1}</text></g>`
}
function machine(n,d,go){
 const r=Math.min(55,155/(n+.2))
 return svg('0 0 330 133',rep(n,i=>cog(i,165+(2*i+1-n)*r,66,r)),`machine ${go?'running':''} ${d<0?'reverse':''}`)
}
const dirs=[option('顺时针','顺时针','<b>↻</b>顺时针'),option('逆时针','逆时针','<b>↺</b>逆时针')]
function gears(){
 const n=st.wheels||2,d=st.dir||1
 return [{title:'让齿轮转起来',instruction:'盯着黑点，比较相邻齿轮的转向。',prompt:['从同一面看，顺时针就是像钟表的指针那样转。点转起来，盯住两个黑点。再加一个轮子，换个方向试试。'],lab:true,prop:machine(n,d,st.running)+`<div class="row lab">${btn('motor',st.running?'暂停':'转起来','gold')}${btn('extra',n===5?'回到两个':'加一轮','soft')}${btn('flip','换方向','soft')}</div><p class="labText">第一个轮子 ${d===1?'↻ 顺时针':'↺ 逆时针'}</p>`},
 ...[[2,1],[3,1],[4,-1],[5,-1]].map(([count,dir])=>{
 let ans=(dir===1?0:1)^(count%2===0?1:0)
 const msg=`第一个齿轮${dir===1?'顺时针':'逆时针'}转，第${cnNumber(count)}个怎么转？`
 return quizCard('猜猜最后一个怎么转',msg,dirs,ans,'每经过一次咬合，转向就反过来。试着从第一个开始数。',`换了${cnNumber(count-1)}次方向，最后一个${dirs[ans].label}转。看看黑点！`,machine(count,dir,false),`第一个${dir===1?'顺时针 ↻':'逆时针 ↺'}，第 ${count} 个呢？`)
 }),
 quizCard('从头到尾，转向变了几次？','五个齿轮排成一排，相邻的齿轮咬合。从第一个到最后一个，方向改变几次？',['3 次','4 次','5 次'],1,'从一到二，换一次。数一数中间有几个接触的地方。','五个轮子，四处咬合，改变四次方向。风车修好啦！',machine(5,1,false))]
}


function windPreview(i){
 if(st.card.readOptions===false)return []
 const node=$(`[data-k=preview${i}]`)
 return st.card.opts[i].audio.map(name=>({node,name}))
}
function windNarration(){
 let c=st.card
 let line=[...c.prompt]
 if(c.readOptions===false)return line
 if(c.opts&&st.step===1&&index!==15&&index<30&&!c.arrange)line.unshift('点小喇叭听，点卡片作答。')
 if(c.opts)line.push(...c.opts.flatMap((_,i)=>windPreview(i)))
 return line
}
function wordProgress(c){
 return '点词卡，听英文和中文。已听 '+st.seen.length+'/'+c.cards.length+' 张。'
}
function windPaint(){
 const path=[verse,tens,drawings,bees,teaParty,gears,homes,()=>combine(false),()=>combine(true),moon,...echoPaths,...lakePaths,...pinePaths,...bayPaths][index-10]()
 const c=st.card=path[st.step]
 if(index>=40&&c.spelling)c.title='单词少了字母'
 st.last=st.step===path.length-1
 let html=c.prop||'',action=c.buttons||''
 if(c.cards){
 if(st.step===0&&['e4','e7','e8','e9','e10','e11','e12','e13','e14','e15','e16','e17'].includes(keys[index]))c.instruction=wordProgress(c)
 html=`<div class="tiles study ${c.style}">${c.cards.map(({html,label},i)=>btn('study'+i,ic('sound')+html+(st.seen.includes(i)?ic('tick'):''),'word '+(st.seen.includes(i)?'heard':''),`aria-label="听 ${label}"`)).join('')}</div>`
 if(st.seen.length===c.cards.length)action=go('试一试','windNext')
 }
 if(c.opts){
 if(index>=20&&index<30&&c.readOptions!==false&&!c.arrange&&!c.spelling){
  const q=c.prompt.filter(x=>!x.startsWith('@')).join('')
  if(!q.includes('等于多少')&&!q.includes('怎么接')&&!q.includes('第一句是什么'))c.instruction=q
 }
 html+=`<div class="row picks ${c.images?"pinePics":""} ${c.opts.some(o=>o.label.length>=5)?'longPicks':''}">${c.opts.map((o,i)=>btn('q'+i,o.html,'pick',`aria-label="${o.label}"`)).join('')}</div>`
 }
 if(c.action)action=go(c.action,'doWind')
 if(c.lab&&st.ran&&st.flipped&&st.added)action=go('我来猜','windNext')
 show(`${st.last?'独立挑战':c.cards?'听一听':c.lab||c.experiment?'动手试试':c.action?'动手做':'试一试'} · ${st.step+1}/${path.length}`,c.title,c.instruction||`点开每张卡，听一听。已点 ${st.seen.length}/${c.cards.length} 张。`,html,action)
 $('.panel').classList.add('windPanel')
 if(index>=40)$('.panel').classList.add('pinePanel')
 if(index>=50)document.querySelector('.panel').classList.add('bayPanel')
 if(c.opts&&c.readOptions!==false)c.opts.forEach((o,i)=>$(`[data-k=preview${i}]`).setAttribute('aria-label','听 '+o.label))
}
function feedbackText(parts){
 return audioList(parts).map(x=>x.replace(/^@(?:word|letter)-/,'')).join('').replace(/。+/g,'。')
  .replace('这个词用ee再','这个词用 ee。再').replace('这个词用ea再','这个词用 ea。再')
}
function bringNextIntoView(){
 const el=$('#buttons button')
 if(el&&el.getBoundingClientRect().bottom>window.innerHeight-15)el.scrollIntoView({block:'end',behavior:'instant'})
}
function windRight(msg){
 effect();st.ok=true
 const label=st.last?'完成任务':'继续'
 $('#buttons').innerHTML=go(label,st.last?'finish':'windNext')
 const labelText=index>=20&&Array.isArray(msg)?msg.map(x=>x.replace(/^@word-/,'')).join(' '):feedbackText(msg)
 tip(ic('tick')+labelText,true)
 bringNextIntoView()
 readQueue(st.card.afterClip||'',...audioList(msg),'点金色按钮，'+label+'。')
}
function windTap(k,b){
 const c=st.card,i=+k.slice(-1)
 if(k==='repeat'&&st.ok&&c.afterClip){unmute();readQueue(c.afterClip,...audioList(c.why));return true}
 if(k==='cue'){
 unmute()
 readQueue({name:index===16?c.prompt[0].split('，')[0]:c.prompt[0],node:b});return true
 }
 if(k==='windNext'){
 cancelReading();st={step:st.step+1,r:0,num:0,seen:[],order:[]};window.scrollTo(0,0);paint();readPage();return true
 }
 if(k.startsWith('study')){
 if(c.style==='stageRead'){
  unmute()
  const parts=c.cards[i].audio
  const lastNew=!st.seen.includes(i)&&st.seen.length===c.cards.length-1
  const track=parts.map((name,n)=>({name,node:b,onPlayed:n===parts.length-2?()=>{
    if(st.seen.includes(i))return
    seen(i);b.classList.add('heard');b.insertAdjacentHTML('beforeend',ic('tick'))
    $('.inst').textContent='点每句话，听一听。已听 '+st.seen.length+'/'+c.cards.length+' 句。'
    if(lastNew){$('#buttons').innerHTML=go('试一试','windNext');bringNextIntoView()}
  }:undefined}))
  readQueue(...track,lastNew?'点金色按钮，试一试。':'')
  return true
 }
 if(st.step===0&&['e4','e7','e8','e9','e10','e11','e12','e13','e14','e15','e16','e17'].includes(keys[index])){
  unmute()
  const [name,meaning]=c.cards[i].audio
  const lastNew=!st.seen.includes(i)&&st.seen.length===c.cards.length-1
  readQueue({name,node:b,direct:true,onPlayed(){
   if(st.seen.includes(i))return
   seen(i)
   b.classList.add('heard')
   b.insertAdjacentHTML('beforeend',ic('tick'))
   $('.inst').textContent=wordProgress(c)
   if(lastNew){
    $('#buttons').innerHTML=go('试一试','windNext')
    bringNextIntoView()
   }
  }},{name:meaning,node:b},lastNew?'点金色按钮，试一试。':'')
  return true
 }
 unmute();seen(i);paint()
 bringNextIntoView()
 const node=$(`[data-k=${k}]`)
 readQueue(...c.cards[i].audio.map(name=>({name,node})),st.seen.length===c.cards.length?'点金色按钮，试一试。':'')
 return true
 }
 if(k==='pulseReplay'&&c.race&&st.ok){st.ok=false;paint();pulseStart();return true}
 if(index>=40&&pineListen(k,b,c))return true
 if(st.ok)return false
 if(index>=50&&bayTap(k,b,c))return true
 if(index>=40&&pineTap(k,b,c))return true
 if(index>=30&&lakeTap(k,b,c))return true
 if(index>=20&&echoTap(k,b,c))return true
 if(k==='doWind'){
 st.num++;paint()
 if(st.num>=c.target)windRight(c.why)
 else {effect();readQueue(c.action==='加一把'?`放了${cnNumber(st.num)}把。`:c.action==='加一袋'?`放了${cnNumber(st.num)}袋。`:`搬了${cnNumber(st.num)}箱。`)}
 return true
 }
 if(k==='motor'||k==='extra'||k==='flip'){
 if(k==='motor')st.running=!st.running
 else if(k==='extra'){st.wheels=st.wheels===5?2:(st.wheels||2)+1;st.added=true;st.running=true}
 else {st.dir=-(st.dir||1);st.flipped=true;st.running=true}
 st.ran=st.ran||st.running
 const n=st.wheels||2
 const msg=!st.running?'停下来了。':`第一个${st.dir===-1?'逆时针':'顺时针'}转。`+(n===2?'相邻的两个齿轮，方向相反。':`一共${cnNumber(n)}个齿轮，首尾转向${n%2?'相同':'相反'}。`)
 const oldMachine=$('.machine')
 paint()
 if(k==='motor'){
    $('.machine').replaceWith(oldMachine)
    oldMachine.classList.toggle('running',st.running)
 }
 tip(msg,true);bringNextIntoView();readQueue(msg,!st.added?'再点加一轮。':!st.flipped?'点换方向试试。':'点我来猜，试试你的发现。');return true
 }
 if(/^q\d$/.test(k)){
 if(i===c.ans){
 if(index>=40)pineReveal(c,i)
 if(index===30&&$('.radical')){$('.radical b').textContent=c.opts[i].label;$('.radical strong').textContent=c.why.match(/就是(.)/)?.[1]||''}
 b.classList.add('correct')
 $('.machine')?.classList.add('running')
 if(c.prop?.includes('listenWord')&&([13,14].includes(index)||c.spelling))$('[data-k=cue]').innerHTML=ic('sound')+c.prompt[0].slice(6)
 windRight(c.why)
 }else{
 tip(feedbackText(c.hint))
 readQueue(...audioList(c.hint));b.classList.remove('shake');void b.offsetWidth;b.classList.add('shake')
 }
 return true
 }
 return false
}

