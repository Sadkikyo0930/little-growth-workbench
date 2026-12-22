const words={"tiger": "./listen/tiger.mp3", "guide-fin-in": "./listen/guide-fin-in.mp3", "rainbow": "./listen/rainbow.mp3", "paper": "./listen/paper.mp3", "tub": "./listen/tub.mp3", "spoon": "./listen/spoon.mp3", "train": "./listen/train.mp3", "stay": "./listen/stay.mp3", "sunset": "./listen/sunset.mp3", "enjoy": "./listen/enjoy.mp3", "banana": "./listen/banana.mp3", "joy": "./listen/joy.mp3", "run": "./listen/run.mp3", "coat": "./listen/coat.mp3", "guide-fin-en": "./listen/guide-fin-en.mp3", "boot": "./listen/boot.mp3", "bus": "./listen/bus.mp3", "cat": "./listen/cat.mp3", "farm": "./listen/farm.mp3", "food": "./listen/food.mp3", "jam": "./listen/jam.mp3", "car": "./listen/car.mp3", "grow": "./listen/grow.mp3", "boy": "./listen/boy.mp3", "map": "./listen/map.mp3", "apple": "./listen/apple.mp3", "in": "./listen/in.mp3", "day": "./listen/day.mp3", "guide-question": "./listen/guide-question.mp3", "pen": "./listen/pen.mp3", "pet": "./listen/pet.mp3", "potato": "./listen/potato.mp3", "bag": "./listen/bag.mp3", "noon": "./listen/noon.mp3", "peach": "./listen/peach.mp3", "me": "./listen/me.mp3", "tail": "./listen/tail.mp3", "guide-letter": "./listen/guide-letter.mp3", "snow": "./listen/snow.mp3", "paint": "./listen/paint.mp3", "guide-fin-an": "./listen/guide-fin-an.mp3", "bell": "./listen/bell.mp3", "sock": "./listen/sock.mp3", "he": "./listen/he.mp3", "no": "./listen/no.mp3", "deep": "./listen/deep.mp3", "bat": "./listen/bat.mp3", "guide-wrong": "./listen/guide-wrong.mp3", "guide-choose": "./listen/guide-choose.mp3", "duck": "./listen/duck.mp3", "honey": "./listen/honey.mp3", "see": "./listen/see.mp3", "guide-fin-ui": "./listen/guide-fin-ui.mp3", "guide-fin-ang": "./listen/guide-fin-ang.mp3", "green": "./listen/green.mp3", "lock": "./listen/lock.mp3", "coffee": "./listen/coffee.mp3", "egg": "./listen/egg.mp3", "star": "./listen/star.mp3", "week": "./listen/week.mp3", "stood": "./listen/stood.mp3", "we": "./listen/we.mp3", "look": "./listen/look.mp3", "sleepy": "./listen/sleepy.mp3", "dam": "./listen/dam.mp3", "sheep": "./listen/sheep.mp3", "neck": "./listen/neck.mp3", "hammer": "./listen/hammer.mp3", "guide-count": "./listen/guide-count.mp3", "beetle": "./listen/beetle.mp3", "guide-fin-eng": "./listen/guide-fin-eng.mp3", "book": "./listen/book.mp3", "read": "./listen/read.mp3", "guide-comma": "./listen/guide-comma.mp3", "tap": "./listen/tap.mp3", "guide-saved": "./listen/guide-saved.mp3", "sun": "./listen/sun.mp3", "picnic": "./listen/picnic.mp3", "guide-fin-ai": "./listen/guide-fin-ai.mp3", "guide-sort": "./listen/guide-sort.mp3", "bed": "./listen/bed.mp3", "guide-ready": "./listen/guide-ready.mp3", "draw": "./listen/draw.mp3", "elephant": "./listen/elephant.mp3", "guide-exclaim": "./listen/guide-exclaim.mp3", "net": "./listen/net.mp3", "panda": "./listen/panda.mp3", "chin": "./listen/chin.mp3", "soon": "./listen/soon.mp3", "tree": "./listen/tree.mp3", "red": "./listen/red.mp3", "guide-syl": "./listen/guide-syl.mp3", "monkey": "./listen/monkey.mp3", "boat": "./listen/boat.mp3", "ham": "./listen/ham.mp3", "leg": "./listen/leg.mp3", "hook": "./listen/hook.mp3", "goat": "./listen/goat.mp3", "cup": "./listen/cup.mp3", "guide-fin-ao": "./listen/guide-fin-ao.mp3", "guide-fin-ing": "./listen/guide-fin-ing.mp3", "show": "./listen/show.mp3", "fin": "./listen/fin.mp3", "dog": "./listen/dog.mp3", "basket": "./listen/basket.mp3", "puppy": "./listen/puppy.mp3", "hi": "./listen/hi.mp3", "rabbit": "./listen/rabbit.mp3", "play": "./listen/play.mp3", "rain": "./listen/rain.mp3", "guide-pass": "./listen/guide-pass.mp3", "chip": "./listen/chip.mp3", "guide-stop": "./listen/guide-stop.mp3", "guide-number": "./listen/guide-number.mp3", "park": "./listen/park.mp3", "moon": "./listen/moon.mp3", "cheese": "./listen/cheese.mp3", "hood": "./listen/hood.mp3", "ten": "./listen/ten.mp3", "bee": "./listen/bee.mp3", "shook": "./listen/shook.mp3", "hat": "./listen/hat.mp3", "guide-none": "./listen/guide-none.mp3", "seven": "./listen/seven.mp3", "tray": "./listen/tray.mp3", "cool": "./listen/cool.mp3", "pool": "./listen/pool.mp3", "behind": "./listen/behind.mp3", "guide-fin-ong": "./listen/guide-fin-ong.mp3", "sit": "./listen/sit.mp3", "guide-long": "./listen/guide-long.mp3", "pig": "./listen/pig.mp3", "fed": "./listen/fed.mp3", "window": "./listen/window.mp3", "feet": "./listen/feet.mp3", "ram": "./listen/ram.mp3", "swim": "./listen/swim.mp3", "she": "./listen/she.mp3", "guide-retry": "./listen/guide-retry.mp3", "guide-grid": "./listen/guide-grid.mp3", "chop": "./listen/chop.mp3", "slow": "./listen/slow.mp3", "so": "./listen/so.mp3", "on": "./listen/on.mp3", "umbrella": "./listen/umbrella.mp3", "leaf": "./listen/leaf.mp3", "be": "./listen/be.mp3", "guide-period": "./listen/guide-period.mp3", "road": "./listen/road.mp3", "under": "./listen/under.mp3", "led": "./listen/led.mp3", "guide-punc": "./listen/guide-punc.mp3", "wool": "./listen/wool.mp3", "butterfly": "./listen/butterfly.mp3", "seed": "./listen/seed.mp3", "rich": "./listen/rich.mp3", "tea": "./listen/tea.mp3", "guide-fin-ei": "./listen/guide-fin-ei.mp3", "sea": "./listen/sea.mp3", "guide-fin-iu": "./listen/guide-fin-iu.mp3", "happy": "./listen/happy.mp3", "zoo": "./listen/zoo.mp3", "guide-fin-ou": "./listen/guide-fin-ou.mp3", "toy": "./listen/toy.mp3"}
for(const word of ['beach','bean','eat','meat','meet','pea','seat','sleep'])words[word]='./listen/'+word+'.mp3'
const human=t=>({'.':'句号','!':'感叹号','?':'问号',',':'逗号'})[t]||t
// Keep a single audio context unlocked by the user's first tap, including iOS.
let saidError=false,turn=0,radio=true,ctx,source,media,timer,stopPending
const cache=new Map()
function unlock(){
 try{
  if(!ctx){
   const Engine=window.AudioContext||window.webkitAudioContext
   if(!Engine)return
   ctx=new Engine()
  }
  if(ctx.state!=='running')ctx.resume().catch(()=>{})
 }catch{}
}
function off(){
 turn++;clearTimeout(timer)
 if(stopPending){stopPending();stopPending=null}
 try{window.speechSynthesis?.cancel()}catch{}
 if(source){source.onended=null;try{source.stop()}catch{}source=null}
 if(media){media.onended=null;media.onerror=null;media.pause()}
}
const soundFile=k=>'./sounds/'+k+'.mp3'
const letter=c=>({src:soundFile('letter-'+c.toLowerCase()),rate:.92,recorded:true})
const onlyWord=q=>({src:q.wordAudio,rate:.87,recorded:true,word:true})
const guide={spell:soundFile('how'),fill:soundFile('fill'),syl:words['guide-syl'],long:words['guide-long'],count:words['guide-count']}
const syllableShared={sun:words.sun,ham:words.ham,sleep:'./listen/sleep.mp3',bee:words.bee,py:soundFile('letter-e'),y:soundFile('letter-e'),ey:soundFile('letter-e')}
function getURL(p){return p.src||(p.clip&&Object.hasOwn(words,p.clip)?words[p.clip]:null)}
function loadBuffer(url){
 if(cache.has(url))return cache.get(url)
 const task=fetch(url,{credentials:'same-origin'}).then(r=>{
  if(!r.ok)throw Error('clip')
  return r.arrayBuffer()
 }).then(data=>ctx.decodeAudioData(data))
 cache.set(url,task)
 task.catch(()=>{if(cache.get(url)===task)cache.delete(url)})
 if(cache.size>60)cache.delete(cache.keys().next().value)
 return task
}
function prepare(q){
 if(!ctx||!q.wordAudio)return
 const parts=[onlyWord(q),...narration(q)]
 for(const url of new Set(parts.map(getURL).filter(Boolean)))loadBuffer(url).catch(()=>{})
}
const banner=msg=>window.lionMessage?.(msg)
function unavailable(){if(!saidError){saidError=true;banner('系统朗读暂时不可用，内置录音仍可播放。')}}
const terms={'.':'period','?':'question','!':'exclaim',',':'comma'}
const chineseFinals=/^(?:ai|ei|ui|ao|ou|iu|an|en|in|ang|eng|ing|ong)$/
const hints={给:'送给的给',龟:'乌龟的龟',好:'美好的好',斗:'斗牛的斗',分:'十分的分',累:'劳累的累',看:'看见的看',臭:'臭味的臭',胖:'胖瘦的胖'}
function splitVoice(line,enLetters=false,pinyin=false){
 let s=line.replaceAll('○','圆形').replaceAll('△','三角形').replaceAll('☆','五角星').replaceAll('÷','除以').replaceAll('+','加').replaceAll('=','等于').replaceAll(' - ','减').replace(/(\d+):(00|30)/g,(_,n,m)=>n+(m==='00'?'点整':'点半')).replace(/___|[□＿]/g,'，空格，').replaceAll('×','乘').replaceAll('＋','加').replaceAll('−','减').replaceAll('＝','等于').replaceAll('|','，')
 let chunks=s.match(/[a-zA-Z][a-zA-Z ’'-]*[.!?]?|[^a-zA-Z]+/g)||[]
 return chunks.flatMap(x=>{
 let t=x.trim()
 if(!/[a-zA-Z0-9一-龥]/.test(t))return []
 if(!/[A-Za-z]/.test(t))return [{zh:t}]
 if(pinyin&&chineseFinals.test(t))return [{clip:'guide-fin-'+t,zh:'韵母 '+t}]
 if(enLetters||/^[a-z]$/i.test(t))return [...t.replace(/[^a-zA-Z]/g,'')].map(letter)
 return [{en:t,clip:t.toLowerCase().replace(/[.!?]$/,'')}]
 })
}
function choiceVoice(q,x){
 if(q.mode==='syl')return [{src:syllableShared[x]||soundFile('sy-'+x),rate:.9,recorded:true}]
 if(q.mode==='count')return [{src:soundFile('sy-num'+x),recorded:true}]
 if(q.mode==='long')return [{src:soundFile(x==='长音组'?'sy-long':'sy-short'),recorded:true}]
 if(Object.hasOwn(terms,x))return [{clip:'guide-'+terms[x],zh:human(x)}]
 if(q.sub==='c'&&chineseFinals.test(x))return [{clip:'guide-fin-'+x,zh:'韵母 '+x}]
 if(q.sub==='c'&&['c1','c2','c5','c8'].includes(q.lesson)&&Object.hasOwn(hints,x))return [{zh:hints[x]}]
 return splitVoice(x,q.sub==='e'&&(q.spellOptions||(q.lesson==='e3'&&q.prompt.includes('辅音')&&/^[a-z]{1,2}$/.test(x))||q.prompt.includes('□□')||q.mode==='spell'||q.mode==='fill'))
}
function instruction(q){
 if(q.id==='R1-m17')return splitVoice(q.prompt.replaceAll('□','正方形'));
 if(q.listen)return [...splitVoice(q.prompt),...splitVoice(q.listen)];
 if(q.wordAudio)return [{src:guide[q.mode],recorded:true,pause:280},onlyWord(q)]
 if(q.targetFinal)return [{zh:'这些字中，哪一个和下面的例子韵母相同？'},{clip:'guide-fin-'+q.targetFinal,zh:q.prompt}]
 if(q.lesson==='m14')return [{clip:'guide-grid',zh:'请找问号对应的数字。'},...q.prompt.split('\n').slice(1).map((s,i)=>({zh:'第'+(i+1)+'行，'+s.replace('？','问号').replaceAll('　','，')}))]
 const lead=q.mode==='punc'?[{clip:'guide-punc',zh:'选出句末的标点。'}]:[]
 return [...lead,...splitVoice(q.prompt,q.sub==='e'&&q.prompt.includes('□'),q.sub==='c')]
}
function narration(q){
 return [...instruction(q),...q.options.flatMap((x,i)=>[q.wordAudio?{src:soundFile('sy-op'+(i+1)),recorded:true,pause:100}:{zh:'第'+(i+1)+'项。'},...choiceVoice(q,x)])]
}
function explanation(q){return [...(q.wordAudio?[onlyWord(q)]:[]),{zh:'参考答案。'},...q.answer.split('|').flatMap(x=>choiceVoice(q,x)),...splitVoice(q.why,false,q.sub==='c')]}
function say(v,unable){
 off()
 if(!radio)return
 const parts=typeof v==='string'?splitVoice(v):v.slice(),token=turn
 function play(){
  if(token!==turn||!parts.length)return
  const p=parts.shift(),url=getURL(p),rate=p.rate||(p.en?.9:.96)
  let ended=false,started=false,nativeStarted=false,deadline
  const current=()=>!ended&&token===turn
  const clear=()=>{clearTimeout(deadline);stopPending=null}
  const go=()=>{
   if(!current())return
   ended=true;clear()
   timer=setTimeout(play,p.pause??(p.word?420:p.recorded?230:130))
  }
  const guard=(ms,fn)=>{clear();deadline=setTimeout(()=>{if(current())fn()},ms);stopPending=()=>clearTimeout(deadline)}
  function fail(){
   if(!current())return
   if(p.recorded){
    if(media){media.onended=null;media.onerror=null;media.pause()}
    banner(p.word?'请点「再听单词」播放英文。':'录音未播放，请点喇叭重听。')
    ended=true;clear();return
   }
   if(started)return
   started=true
   if(!window.speechSynthesis||!window.SpeechSynthesisUtterance){unavailable();unable?.();return go()}
   let u=new SpeechSynthesisUtterance(p.zh||p.en);u.lang=p.en?'en-GB':'zh-CN';u.rate=p.en?.77:.84
   const voice=speechSynthesis.getVoices?.().find(x=>x.lang.toLowerCase().replace('_','-')===u.lang.toLowerCase()&&/premium|enhanced|natural|tingting|serena|xiaoxiao/i.test(x.name));if(voice)u.voice=voice
   u.onend=go;u.onerror=()=>{if(current()){unavailable();unable?.()}go()}
   guard(Math.max(7000,u.text.length*550),go)
   try{speechSynthesis.speak(u)}catch{unable?.();go()}
  }
  function native(){
   if(!current()||nativeStarted)return
   nativeStarted=true
   try{
    if(!media)media=new Audio()
    media.onended=null;media.onerror=null
    media.src=url;media.playbackRate=rate
    media.onended=go;media.onerror=fail;guard(12500,fail)
    media.play()?.catch(fail)
   }catch{fail()}
  }
  if(!url)return fail()
  if(!ctx||ctx.state!=='running')return native()
  guard(6500,native)
  loadBuffer(url).then(buffer=>{
   if(!current()||nativeStarted)return
   if(ctx.state!=='running')return native()
   clear()
   source=ctx.createBufferSource()
   source.buffer=buffer
   source.playbackRate.value=rate
   source.connect(ctx.destination)
   source.onended=go
   source.start()
  }).catch(native)
 }
 play()
}
window.lionVoice={
 off,unlock,prepare,enable(x){radio=x;off()},
 read:q=>say(narration(q),()=>window.lionSubtitle?.(q)),
 auto:q=>say(q.wordAudio?[onlyWord(q),...narration(q)]:narration(q),()=>window.lionSubtitle?.(q)),
 hear:q=>say(instruction(q),()=>window.lionSubtitle?.(q)),
 word:q=>{if(q.wordAudio)say([onlyWord(q)])},
 choice:(q,x)=>say(choiceVoice(q,x)),explain:q=>say(explanation(q)),
 speak:s=>say(s),phase:k=>say([{clip:'guide-'+k,zh:'请看提示。'}])
}
window.addEventListener('pagehide',off)
