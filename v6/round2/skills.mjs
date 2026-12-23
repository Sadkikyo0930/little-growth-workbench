// 从答题证据识别主知识点，不把年级或年龄设为硬门槛。
// preschool 和 entry 为大班、入学适应的观察参考。later 为低年级后续观察，并不代表必学时点。
// extra 为拓展，不折算入学准备分数。任何阶段都不能由点选题推断口语、自理、专注或社交能力。
const groups = {
 preschool: [
  ['mWithin10','10 以内加减','借助实物或图示算一算 10 以内的加减。'],
  ['mStoryAdd','合起来有多少','在 10 以内的生活情境中理解数量增加或合并。'],
  ['mStorySub','拿走后剩多少','在 10 以内的生活情境中理解数量减少。'],
  ['mPattern','简单规律','观察重复或变化的规律，接着往下排。'],
  ['cOrder','事情的顺序','听读短故事，按发生的先后给事件排序。'],
  ['cDetail','故事人物和细节','听读短故事后，找出人物、地点或直接说出的信息。'],
  ['cCause','故事里的因果','根据上下文判断发生的原因或可能的结果。'],
  ['sObserve','观察与记录','观察常见现象，选择恰当的记录或比较方法。']
 ],
 entry: [
  ['mWithin20','20 以内加减','计算 20 以内的加减法，退位减法另记。'],
  ['mOrder20','20 以内数的认识','辨认 20 以内的数，比较先后和大小。'],
  ['mShape','图形与分类','辨认常见图形，按特征分类。'],
  ['mDiff','比较多少','比较两组数量，辨认谁多、谁少或相差多少。'],
  ['cRime','复韵母','在汉字读音中辨认复韵母。'],
  ['cNasal','鼻韵母','辨认鼻韵母，区分不同韵尾。'],
  ['cPinyin','拼音与音节','辨认拼音组成和常见音节。'],
  ['cPhoto','看图识字','把形象、特征与相应汉字联系起来。'],
  ['cGlyph','汉字辨认','根据字形和上下文辨认常用字。'],
  ['cPoem','古诗理解与接句','辨认诗句顺序和诗中意思。答对不等于能独立背诵。'],
  ['cWord','理解词义','在句子里辨认词语的含义和反义关系。'],
  ['sData','读懂观察记录','根据记录比较多少、排序或找出差距。']
 ],
 later: [
  ['mCount','整十与零散计数','把十个一组和零散的数量合起来计数。'],
  ['mPlace','十位与个位','辨认十位和个位，理解同一个数字在不同位置的含义。'],
  ['mCompare','100 以内数的比较','比较两位数的大小，按要求排列。'],
  ['mTens','整十数加减','把整十数看作几个十来相加或相减。'],
  ['mAdd','两位数不进位加法','十位和个位分别相加，理解不进位加法。'],
  ['mCarry','两位数进位加法','理解个位凑满十要向十位进一。'],
  ['mSub','两位数不退位减法','先分清数位，再算不退位减法。'],
  ['mBorrow','退位减法','个位不够减时，从一个十里拆出十个一。'],
  ['mChange','付款与找零','在买东西的情境中，找出付款、价钱与零钱的关系。'],
  ['mClock','钟面和时间','分清时针、分针，读懂整点和半点。'],
  ['mTwo','两步计算','先找出中间的数量，再算出最后的结果。'],
  ['cPart','偏旁与字义','借助偏旁理解和辨认汉字。'],
  ['cEvidence','根据线索推断','从故事中找到能支持判断的线索。'],
  ['cConflict','前后是否一致','比较两句话，找出一致或互相矛盾的信息。']
 ],
 extra: [
  ['mGroups','每组一样多','找到组数和每组数量，通过重复相加理解总数。'],
  ['mShare','平均分与分组','分清每份多少和能分成几份。'],
  ['mGrid','数独规则','根据行、列或小宫格的限制找缺少的数或图形。'],
  ['mSpace','立体计数','判断各摞方块总数或被遮住的数量。'],
  ['mLogic','排序推理','结合位置线索推断名次或队伍总人数。'],
  ['eWord','英语词义','把听到或看到的英语词与意思对应。'],
  ['eSpell','英语拼写','根据发音、词义或字母提示拼出单词。'],
  ['eSyllable','辨认音节','听辨单词的音节个数或音节顺序。'],
  ['eVowel','元音与辅音','在单词里认出元音、辅音字母或音节类型。'],
  ['eSound','英语拼读组合','辨认词中的字母组合和对应的声音。'],
  ['eSentence','英语句子','理解简单英语句意、语序及动作关系。'],
  ['ePlace','英语方位','根据物品的位置选择合适的英语方位词。'],
  ['ePunct','英语标点','根据语气或列举关系选标点。'],
  ['eJoin','英语连接词','根据并列、转折或原因关系选连接词。'],
  ['eHear','听词辨认','根据听到的发音辨认单词。'],
  ['sForce','滑行与阻力','在条件相同时比较路面和滑行的变化。'],
  ['sSlope','坡道与速度','比较起点与小车运动的关系。'],
  ['sGear','齿轮转向','根据相邻齿轮的转向关系推断方向。'],
  ['sAir','空气占据空间','联系杯中空气和水的现象进行判断。'],
  ['sLight','光与影子','判断光源、物体与影子间的关系。'],
  ['sMoon','月相变化','观察月亮的形状和周期变化。'],
  ['sHeart','心跳节奏','在同样时间内比较心跳的节奏。'],
  ['sBridge','桥的承重','比较桥的结构、承重和改进方法。'],
  ['sMagnet','认识磁铁','辨认磁铁与材料、磁极之间的现象。'],
  ['sPlant','植物的生长','辨认植物的生长条件和过程。'],
  ['sWater','水的变化','联系温度和生活现象辨认水的变化。'],
  ['sFloat','浮与沉','根据物品特征和情境判断浮沉现象。'],
  ['sLife','认识生物','辨认动植物或身体器官的基本特征。'],
  ['sSafety','实验和环境常识','识别安全或爱护环境的做法。作答不能证明生活中能独立做到。'],
  ['sWeather','天气现象','识别风、雨等自然现象及其变化。'],
  ['sSound','声音与振动','观察发声时物体的变化，了解声音怎样传播。']
 ]
}
export const skills = Object.freeze(Object.fromEntries(Object.entries(groups).flatMap(([stage,rows])=>
 rows.map(([id,name,goal])=>[id,Object.freeze({sub:id[0],stage,name,goal})]))))
const lessons={
 m:'mCount mPlace mCompare mTens mAdd mCarry mSub mBorrow mChange mClock mGroups mGroups mShare mGrid mSpace mLogic mTwo'.split(' '),
 c:'cRime cRime cPoem cPhoto cNasal cGlyph cPoem cNasal cPart cDetail cPoem cGlyph cEvidence cOrder cPoem cConflict cCause'.split(' '),
 e:'eSyllable eSyllable eVowel eSound eSound eSound eSentence eSentence eSentence ePunct ePunct ePunct eJoin eJoin ePlace eVowel eJoin'.split(' '),
 s:'sForce sSlope sGear sAir sLight sHeart sMoon sBridge sBridge'.split(' ')
}
// 同一课里可能混有通用词汇、读表、观察方法题。按实际任务优先分开记。
function secondSkill(sub,lesson,p){
 if(typeof lesson!=='string'||!/^[mces][1-9]\d?$/.test(lesson)||lesson[0]!==sub)return null
 const focus=lessons[sub][Number(lesson.slice(1))-1]
 if(!focus)return null
 if(sub==='e'){
  if(/补一个字母|依次拼出|看意思补拼写|听单词,补字母/.test(p))return 'eSpell'
  if(/试着读.+选出它的意思|找到英文标签|哪个词用来表示|选出表示.+的词/.test(p))return 'eWord'
  if(/听单词.*(音节|拍)|拍数相同|音节更多|拍[一二三]下/.test(p))return 'eSyllable'
  if(/选出能填进句子的词/.test(p))return 'eSentence'
 }else if(sub==='c'){
  if(lesson==='c10'&&/哪个原因/.test(p))return 'cCause'
  if(lesson==='c17'&&/发生的顺序/.test(p))return 'cOrder'
  if(lesson==='c17'&&/合适的题目/.test(p))return 'cDetail'
 }else if(sub==='s'){
  const task=p.split('。').filter(Boolean).pop()||''
  if(/相差多少|从.+到.+排[列序]|滑行的距离最短|哪一个滑得更远|它滑了多远|坡底速度最慢|哪一个到坡底更快|气泡个数|几个气泡|几次纸|几次变湿|影子更大|承重[更较最]|多托了|稳托多少|能托住最多|能运更|能运的货|运货能力最/.test(task))return 'sData'
  if(/怎样记录|做记录|哪条观察|观察变化可以|怎样复核|猜错后|公平|只换什么|应固定什么|记下每次|换纸又换折法|砝码要一样重|怎样处理这次|想分清哪项/.test(task))return 'sObserve'
 }
 return focus
}

// 第一轮有些记录只有题干。只识别题干中明确提出的任务，不根据旧题号、选项或得分倒推。
function arithmetic(a,b,plus,story=false){
 const result=plus?a+b:a-b
 if(result<0||Math.max(a,b,result)>100)return null
 if(Math.max(a,b,result)<=10)return story?(plus?'mStoryAdd':'mStorySub'):'mWithin10'
 if(!plus&&a%10<b%10)return 'mBorrow'
 if(Math.max(a,b,result)<=20)return 'mWithin20'
 if(!(a%10||b%10))return 'mTens'
 if(!plus)return 'mSub'
 return a%10+b%10>=10?'mCarry':'mAdd'
}
function mathSkill(p){
 if(/数独|一行要填.+各一次/.test(p))return 'mGrid'
 if(/立体[积方]|方块.*(叠|层|遮|挡|隐藏)/.test(p))return 'mSpace'
 if(/平均分|平分给|每人分得/.test(p))return 'mShare'
 if(/乘法|×|每(排|组|个杯子)|元,买\d+辆/.test(p))return 'mGroups'
 if(/排队|排第|第二名|到达顺序/.test(p))return 'mLogic'
 if(/^\d+(?:、\d+){2,}、\?$|找规律|规律重复/.test(p))return 'mPattern'
 if(/钟面|时针|分针|几时|几点/.test(p))return 'mClock'
 if(/(拿走|送给).+又(放回|得到)|和\d+.+送走|先算.+再减去|^\d+[+-]\d+[+-]\d+|各买.+找回/.test(p))return 'mTwo'
 if(/找零|找回|找钱|找给/.test(p))return 'mChange'
 if(/比.+(多|少|大|长|短)|相差多少/.test(p))return 'mDiff'
 if(/哪个数最大|10里面有几个一/.test(p))return 'mOrder20'
 if(/几条边|图形有\d+条边/.test(p))return 'mShape'
 if(/十格板|^10可以分成/.test(p))return 'mWithin10'
 if(/算式结果等于1\d\?$/.test(p))return 'mWithin20'
 const op=p.match(/^(?:计算|用[破平]十法算)?(\d{1,2})([+-])(\d{1,2})(?:=|时|:|\?|$)/)
 if(op)return arithmetic(Number(op[1]),Number(op[3]),op[2]==='+')
 // 题面虽是生活故事，数量超出 10 时按实际运算记，避免把退位等误当大班基础。
 const nums=p.match(/\d+/g)?.map(Number)
 if(nums?.length===2){
  if(/还剩|剩下|借走|开走/.test(p))return arithmetic(...nums,false,true)
  if(/一共|合起来|又(给|开|送来|放进|赢得|得到|捡到)/.test(p))return arithmetic(...nums,true,true)
 }
 if(/两部分合起来/.test(p))return 'mStoryAdd'
 return null
}
function chineseSkill(p){
 p=p.normalize('NFD').replace(/[\u0300-\u036f]/g,'')
 if(/偏旁|字旁|部首/.test(p))return 'cPart'
 if(/一横|几画|笔画|哪一个字|哪个字/.test(p))return 'cGlyph'
 if(/鼻韵母|[aeio]ng?.*韵母|含有[aeio]ng?\?/i.test(p))return 'cNasal'
 if(/复韵母|[aeiu][iou].*韵母|含有[aeiu][iou]\?/i.test(p))return 'cRime'
 if(/拼音|认读音节|声母|韵母/.test(p))return 'cPinyin'
 if(/意思|反义词|描写的是|适合形容|指的?什么|最接近/.test(p))return 'cWord'
 if(/古诗|下一句|诗句|诗里|诗中|诗名|诗人|首诗|哪一句.*写|写到了哪个季节|《(画|池上|悯农|古朗月行|赠汪伦)》/.test(p))return 'cPoem'
 if(/先做|第二步|顺序|接着做/.test(p))return 'cOrder'
 if(/线索.*支持|更有根据|什么证据/.test(p))return 'cEvidence'
 if(/谁.*(说|解释|告诉)/.test(p))return 'cDetail'
 if(/为什么|为了|主要因为|最可能出现什么结果|最合适的做法/.test(p))return 'cCause'
 if(/哪里|谁|什么线索|按照老师|用什么办法|系着什么|什么时候|什么地方|什么颜色|叫什么|看[到见]了什么|发现了什么|故事[里中]|做了什么|去做什么|正在做什么|后来大家|除了.+还表达|过了多久|请来|用什么方式|写在什么|里面\?|^妈妈说|^讲解员说/.test(p))return 'cDetail'
 return null
}
function englishSkill(p){
 if(/拼读块|sound|ending|rhymes|beginswith/i.test(p))return 'eSound'
 if(/听录音.+听到的单词/.test(p))return 'eHear'
 if(/英语句|句子|短句|句意|英文句|[a-z]\..*意思/i.test(p))return 'eSentence'
 if(/英语单词|英文词|wordmeans|wordfor|单词的意思|中文意思/i.test(p))return 'eWord'
 if(/拼写|补一个字母/.test(p))return 'eSpell'
 return null
}
function scienceSkill(p){
 if(/安全|节约水|保护环境|水边.+注意|应避免|保护耳朵/.test(p))return 'sSafety'
 if(/实验结果|观察.*时|怎样记录|记录结果|比较三天|测量气温|植物的影响|首先可以怎样做|科学家.*习惯|观察小动物/.test(p))return 'sObserve'
 if(/蝴蝶|器官|昆虫|蜘蛛|卵生/.test(p))return 'sLife'
 if(/声音|发声|鼓声/.test(p))return 'sSound'
 if(/浮|橡皮泥|沉下/.test(p))return 'sFloat'
 if(/光源|影子/.test(p))return 'sLight'
 if(/闪电|彩虹|很多云|风能让/.test(p))return 'sWeather'
 if(/蒸气|冰块|水洼|水珠|水滴|衣服.*干|湿布|蒸发|冰放|水更快变干/.test(p))return 'sWater'
 if(/磁铁|磁极/.test(p))return 'sMagnet'
 if(/浇水|植物|种子/.test(p))return 'sPlant'
 return null
}
const legacy={m:mathSkill,c:chineseSkill,s:scienceSkill,e:englishSkill}
export function skillOf(q){
 if(!q||typeof q!=='object'||typeof q.sub!=='string'||!Object.hasOwn(lessons,q.sub))return null
 const {sub,id,lesson,skill}=q
 if(id!=null&&typeof id!=='string')return null
 if(skill!=null)return typeof skill==='string'&&Object.hasOwn(skills,skill)&&skills[skill].sub===sub?skill:null
 const p=typeof q.prompt==='string'&&q.prompt.length<=1500?q.prompt.normalize('NFKC').replace(/\s/g,'').replace(/[−—]/g,'-'):''
 if(typeof id==='string'&&id.startsWith('R2-')){
  const daily=id.match(/^R2-D\d+-([MCES])-/)
  if(daily&&daily[1].toLowerCase()!==sub)return null
  return secondSkill(sub,lesson,p)
 }
 if(!id&&lesson!=null)return secondSkill(sub,lesson,p)
 if(!p||lesson!=null||(/^R\d+-/.test(id)&&!/^R1-/.test(id)))return null
 const week=id?.match(/^R1-W\d+-([mces])-/)
 if(week&&week[1]!==sub)return null
 return legacy[sub](p)
}
