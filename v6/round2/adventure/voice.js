
'use strict'
function controls(){
 const board=$('.board')
 if(!board)return
 if(st.card?.readOptions===false){
   const reader=$('[data-k=repeat]')
   if(reader)reader.innerHTML=ic('sound')+'听题目'
   return
 }
 const options=[...board.querySelectorAll('button')].filter(b=>/^(q\d|car\d+|guess\d|road\d|point\d|pred\d)$/.test(b.dataset.k))
 for(const [i,b] of options.entries()){
    const key=b.dataset.k
    const name=key.startsWith('car')?key.slice(3):/^(road|guess)/.test(key)?roads[i]:b.textContent.trim().replace(/\s+/g,' ')
    let orig=board.querySelector(`[data-k=sample${i}]`)
    if(orig){
      orig.parentElement.classList.add('voicePair')
      orig.className='playSample'
      orig.dataset.k='preview'+i
      orig.setAttribute('aria-label','听 '+name)
      continue
    }
    const container=document.createElement('div')
    container.className='voicePair'
    b.before(container)
    container.appendChild(b)
    container.insertAdjacentHTML('afterbegin',btn('preview'+i,ic('sound'),'playSample',`aria-label="听 ${name}"`))
    if(key.startsWith('road'))container.classList.add('onLane')
 }
 if(options.length){
   board.classList.add('withSamples')
   if(index<10)$('.inst').textContent=board.querySelector('[data-k^=q]')?'点小喇叭听，点下面的卡片作答。':$('.inst').textContent
 }
 const reader=$('[data-k=repeat]')
 if(reader)reader.innerHTML=ic('sound')+(options.length?'听题和选项':'再听一遍')
}
function light(el){
 document.querySelectorAll('.reading').forEach(b=>b.classList.remove('reading'))
 if(el&&el.isConnected)el.classList.add('reading')
}
function unmute(){
 if(mute){mute=false;const b=$('[data-k=mute]');if(b)b.outerHTML=soundSwitch()}
}
function choicesToHear(){
 return [...document.querySelectorAll('.playSample')].map((node,i)=>{
   const b=node.parentElement.querySelector('button:not(.playSample)'),k=b.dataset.k
   let name=node.getAttribute('aria-label').slice(2)
   if(index===7&&st.step===1)name='@letter-'+name
   else if((index===0||index===5)&&st.step===2)name='@'+wordFile(name)
   else if([2,6].includes(index))name=hanVoice(name.match(/[\u4e00-\u9fff]/)?.[0])
   else if(k.startsWith('car'))name+='号'
   return {name,node}
 })
}


const hanVoice=c=>({嘴:'嘴巴的嘴',飞:'飞翔的飞',白:'白色的白',水:'喝水的水',背:'后背的背',草:'小草的草',猫:'小猫的猫',走:'走路的走',球:'皮球的球',牛:'小牛的牛',跑:'跑步的跑',手:'小手的手',爱:'可爱的爱',灰:'灰色的灰',开:'开门的开'}[c]||c)
const syn=window.speechSynthesis
let ctx,source,utter,readerTimer,watchdog,readingJob=0
const voicesCache=new Map()
function prepareAudio(){
 try{
 const Context=window.AudioContext||window.webkitAudioContext
 if(Context&&!ctx)ctx=new Context()
 if(ctx&&ctx.state!=='running')ctx.resume().catch(()=>{})
 }catch{}
}
document.addEventListener('click',prepareAudio,true)
function cnVoice(){
 const v=(syn?.getVoices?.()||[]).filter(x=>/^(zh|cmn)[-_](hans[-_])?cn$/i.test(x.lang)||/^zh[-_]hans$/i.test(x.lang))
 const score=x=>Number(x.localService)*10+(/enhanced|premium|高质量|优质|增强/i.test(x.name)?5:0)+(/ting.?ting|婷婷|晓晓/i.test(x.name)?2:0)+Number(x.default)
 return v.sort((a,b)=>score(b)-score(a))[0]
}
try{cnVoice()}catch{}
function cancelReading(){
 ++readingJob
 clearTimeout(readerTimer);clearTimeout(watchdog);light(null)
 if(source){source.onended=null;try{source.stop()}catch{}source=null}
 if(utter){utter.onend=utter.onerror=utter.onstart=null;utter=null;try{syn.cancel()}catch{}}
 sound.onended=sound.onerror=sound.onplaying=null;sound.pause()
}
function readQueue(...lines){
 cancelReading()
 if(mute)return
 const id=readingJob
 const items=lines.flat().filter(Boolean).map(item=>typeof item==='string'?{name:item}:item).filter(x=>x.name)
 let pos=0
 function step(){
  if(id!==readingJob)return
  if(pos>=items.length){light(null);return}
  const {node,name,direct,onPlayed}=items[pos++]
  light(node||$('[data-k=repeat]'))
  let completed=false
  const current=()=>id===readingJob&&!completed
  function next(){
   if(!current())return
   completed=true;clearTimeout(watchdog);utter=null;source=null
   if(onPlayed)onPlayed()
   if(pos<items.length)readerTimer=setTimeout(step,250)
   else light(null)
  }
  function fail(){
   if(!current())return
   if(direct){
    cancelReading()
    notice('没有播完，请再点一次这张词卡')
    return
   }
   if(name[0]==='@'){notice('请再点一次单词旁的小喇叭');next();return}
   notice('请开启普通话语音，再点喇叭')
   if(items.slice(pos).some(x=>x.name.startsWith('@'))){while(pos<items.length&&!items[pos].name.startsWith('@'))pos++;next()}
   else cancelReading()
  }
  if(name.startsWith('@')){
   const url='a/'+name.slice(1)+'.mp3'+(/^@(lake|pine)-/.test(name)?'?v=9':'')
   if(direct){
    // Call play within the original tap, without awaiting a fetch or AudioContext.
    // Use the original MP3 via Web Audio if the media element fails to start.
    let switched=false
    const fallback=()=>{
     if(switched||!current())return
     switched=true
     sound.onplaying=sound.onerror=sound.onended=null
     sound.pause()
     clearTimeout(watchdog)
     watchdog=setTimeout(fail,5000)
     if(!ctx)return fail()
     Promise.resolve().then(()=>ctx.resume()).then(()=>fetch(url)).then(r=>{
      if(!r.ok)throw Error()
      return r.arrayBuffer()
     }).then(data=>ctx.decodeAudioData(data)).then(buf=>{
      if(!current())return
      source=ctx.createBufferSource()
      source.buffer=buf;source.connect(ctx.destination)
      source.onended=next;source.start(ctx.currentTime+.12)
     }).catch(fail)
    }
    try{
     sound.src=window.beeAudio?.[name]||url
     sound.muted=false
     sound.onended=()=>{
      if(current()&&!switched&&sound.ended&&sound.currentTime>.2){
       sound.onplaying=sound.onerror=sound.onended=null
       next()
      }
     }
     sound.onerror=fallback
     watchdog=setTimeout(fallback,3000)
     sound.play()?.catch(fallback)
    }catch{fallback()}
    return
   }
   const native=()=>{
     if(!current())return
     sound.src=url;sound.onended=next;sound.onerror=fail;sound.play().catch(fail)
   }
   watchdog=setTimeout(fail,7000)
   if(!ctx||ctx.state!=='running')return native()
   if(!voicesCache.has(url))voicesCache.set(url,fetch(url).then(r=>{if(!r.ok)throw Error();return r.arrayBuffer()}).then(buf=>ctx.decodeAudioData(buf)))
   voicesCache.get(url).then(buf=>{
    if(!current())return
    source=ctx.createBufferSource();source.buffer=buf;source.connect(ctx.destination);source.onended=next;source.start()
   }).catch(()=>{voicesCache.delete(url);native()})
   return
  }
  if(!syn||!window.SpeechSynthesisUtterance)return fail()
  try{
   const u=new SpeechSynthesisUtterance(name.replace(/^二个$/,'两个').replace(/\s+/g,'').replace(/(\d+)(个|根|捆|号|格|下|拍|辆|盏|天|颗|次|站)/g,(_,n,c)=>cnNumber(+n)+c))
   utter=u;u.lang='zh-CN'
   const voice=cnVoice()
   if(voice)u.voice=voice
   else if(syn.getVoices?.().length)return fail()
   u.rate=.9;u.pitch=1;u.volume=1
   u.onend=next;u.onerror=fail
   if(syn.paused)syn.resume()
   watchdog=setTimeout(()=>{if(current()){syn.cancel();fail()}},Math.max(8000,name.length*650+3000))
   syn.speak(u)
  }catch{fail()}
 }
 step()
}
function cnNumber(n){
 const ds='零一二三四五六七八九'
 return n===100?'一百':n<10?ds[n]:n<100?(n<20?'':ds[Math.floor(n/10)])+'十'+(ds[n%10]==='零'?'':ds[n%10]):String(n)
}
function speakText(msg){
 const nums=msg.replace(/\d+/g,x=>cnNumber(+x))
 return nums.split(/([a-zA-Z]+)/g).filter(x=>x&&/[a-zA-Z\u4e00-\u9fff]/.test(x)).map(x=>/^[a-zA-Z]+$/.test(x)?(x.length===1?'@letter-'+x.toLowerCase():'@'+wordFile(x.toLowerCase())):x)
}
function phonics(){
 const a=group()[[1,0,2][st.r]]
 return hanVoice(a[3])
}
function focusWord(){
 if(index===2||index===6)return phonics()
 if(index===7)return '@'+wordFile(st.vword)
 return '@'+beatListen()
}
function narration(){
 let {step,r}=st
 if(mode==='home')return [days[day][1],`今天的两个任务是${lessons[2*day][0]}，和${lessons[2*day+1][0]}。点一张卡片开始吧。`]
 if(mode==='ending')return [$('.award h2').textContent,$('.award p').textContent, ...[...document.querySelectorAll('.award button.gold')].map(b=>'点金色按钮，'+b.textContent)]
 if(index>=10)return windNarration()
 const options=choicesToHear(),title=$('#content h2').textContent
 const target=()=>({node:$('[data-k=hear]'),name:focusWord()})
 let intro=[]
 if(index===0||index===5){
   if(step===0)intro=['单词也会押韵。点一下四张卡片，听听它们结尾的声音。读起来像吗？']
   else if(step===1)intro=[r?'这个词要拍几下？':'听一个单词。有几个音节，就点几下小手。拍完点右边的，拍好了。',target()]
   else intro=['听听这个词。',target(),'哪个词和它押韵？']
 }else if(index===2||index===6){
   if(!step)intro=['点三张字卡听一听。每一对字，最后的韵母都是一样的。']
   else if(step===1)intro=[target(),'和哪个字的韵母一样？']
   else intro=[hanVoice(index===2?'嘴':'草')+'，和哪个字的韵母一样？']
 }else if(index===7){
   if(!step)intro=['有五个常见的元音字母。',...Array.from('aeiou',c=>'@letter-'+c),'点一下单词，看看哪个字母亮起来。']
   else if(step===1)intro=['听听这个词。',target(),'中间少了哪个元音字母？']
   else intro=['@word-cat','这个单词里有几个辅音字母？']
 }else if(index===1){
   if(!step)intro=['同一辆车，每次从同一个地方出发，一开始开得一样快。你猜，在哪种路面滑得最远？']
   else if(step===1)intro=['点不同的路面试一试。看小车滑出几格，哪一条彩条最长？']
   else intro=[title]
 }else if(index===9){
   if(!step)intro=['同一辆车，同一块斜板。你猜，从哪里松手，到坡底时速度最快？']
   else if(step===1)intro=['选一个起点，点松手。速度条越长，表示到坡底时越快。']
   else intro=[title]
 }else if(index===3){
   if(step===0)intro=['十根小棒能捆成一捆。点加一根，数到十，看看会发生什么。']
   else if(step<3)intro=[`请搭出${step===1?'三十四':'五十二'}根小棒。中间的按钮加一捆，右边的加一根。搭好后点数好了。`]
   else intro=['四捆和三根，合起来是多少根？']
 }else if(index===4){
   intro=[['四十六，左边的四表示四捆十，右边的六表示六个一。点交换位置，看看变成几。'],['请挂出五十二号门牌。点交换位置，再点挂好了。'],['六十四里面的六，表示多少？']][step]
 }else if(index===8){
   intro=[step<3?'把号码从小到大排好。先看十位，十位相同再比个位。':'选出比五十八更大的号码。']
 }
 if(options.length&&$('.board [data-k^=q]')&&(!r||step!==1))intro.unshift('点小喇叭再听，点下面的卡片作答。')
 return [...intro,...options.map(o=>({...o,name:o.name.replace(/\d+/g,n=>cnNumber(+n))}))]
}
function readPage(begin=false){
 if(mute)return
 const extra=begin&&mode==='course'?[lessons[index][1]]:[]
 readQueue(...extra,...narration())
}
function messageVoice(msg){
 if(!msg||mute)return
 if([2,6].includes(index)&&st.step===1){
   const b=$('.board .correct')
   const ch=b?.textContent.match(/[\u4e00-\u9fff]/)?.[0]
   return b?readQueue(phonics()+'，和'+hanVoice(ch)+'，韵母相同。'):readQueue('再听一遍。',phonics(),'注意结尾的声音。')
 }
 if(index===2&&msg.includes('ui'))return readQueue(msg.includes('都是')?'答对了。水和嘴，韵母相同。':'听听嘴巴的嘴，再听三个字的尾音。')
 if(index===6&&msg.includes('cǎo'))return readQueue('小草的草，听听最后的声音。')
 if(index===6&&msg.includes('ao'))return readQueue('猫和草的韵母相同。')
 if([0,5].includes(index)&&st.step===1&&st.model&&!st.ok)return readQueue('再听一遍，按分开的小段拍手试试。',focusWord())
 readQueue(speakText(msg))
}
function listenOption(i){
 unmute()
 if(index>=10)return readQueue(windPreview(i))
 const o=choicesToHear()[i]
 if(o)readQueue({...o,name:o.name.replace(/\d+/g,n=>cnNumber(+n))})
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelReading()})
window.addEventListener('pagehide',cancelReading)

