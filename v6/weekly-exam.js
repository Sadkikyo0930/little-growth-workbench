(function(){
'use strict';
const SUBJECTS={cn:'语文',ma:'数学',en:'英语',sc:'科学'};
const QUESTIONS={
cn:[
['“春眠不觉晓”的下一句是什么？',['处处闻啼鸟','低头思故乡','白日依山尽'],0,'《春晓》描写春天，下一句是“处处闻啼鸟”。'],
['哪一个字表示河流的“河”？',['何','河','可'],1,'“河”有三点水，通常与水有关。'],
['“山”字一共有几画？',['三画','四画','五画'],0,'山：竖、竖折、竖，一共三画。'],
['“床前明月光”的下一句是？',['疑是地上霜','举头望明月','处处闻啼鸟'],0,'这是李白《静夜思》中的句子。'],
['下面哪一组都是整体认读音节？',['zhi、chi、shi','ba、pa、ma','ai、ei、ui'],0,'zhi、chi、shi 都是整体认读音节。'],
['哪一个词描写的是天气？',['晴朗','书包','铅笔'],0,'晴朗是天空晴好、云少的天气。'],
['小松鼠把松果藏起来，是为了冬天有食物。它为什么藏松果？',['为冬天准备食物','为了装饰房子','为了送给河流'],0,'阅读时要找到表示原因的句子。'],
['“日”字加上一横可以变成哪个字？',['目','月','木'],0,'“目”比“日”多一条内部横线。'],
['“白日依山尽”出自哪首古诗？',['登鹳雀楼','咏鹅','春晓'],0,'这是王之涣的《登鹳雀楼》。'],
['“小明先穿鞋，再出门。”他先做什么？',['穿鞋','出门','吃饭'],0,'“先”表示第一步，“再”表示下一步。'],
['拼音“ong”属于哪一类韵母？',['后鼻韵母','单韵母','前鼻韵母'],0,'ong 是后鼻韵母。'],
['哪个词和“高兴”的意思最接近？',['开心','难过','害怕'],0,'高兴和开心都表示愉快。']
],
ma:[
['8＋5＝？',['12','13','14'],1,'先算8＋2＝10，再加3＝13。'],
['15－7＝？',['7','8','9'],1,'15－5＝10，再减2＝8。'],
['下面哪个数最大？',['17','19','16'],1,'十位相同时比较个位，9最大。'],
['5个苹果分给小红2个，还剩几个？',['2','3','4'],1,'用减法：5－2＝3。'],
['9＋6＝？',['14','15','16'],1,'9＋1凑成10，再加5是15。'],
['20比17多几？',['2','3','4'],1,'20－17＝3。'],
['一个正方形有几条边？',['3条','4条','5条'],1,'正方形有四条相等的边。'],
['10里面有几个一？',['1个','10个','100个'],1,'10个一组成一个十。'],
['排队时小红前面有3人，后面有4人，一共有几人？',['7人','8人','9人'],1,'前面3人＋自己1人＋后面4人＝8人。'],
['12＋4＝？',['15','16','17'],1,'12再往后数4个数是16。'],
['18－9＝？',['8','9','10'],1,'18减去9等于9。'],
['哪个算式结果等于11？',['6＋5','7＋5','8＋5'],0,'6＋5＝11。']
],
en:[
['选出“苹果”的英语单词。',['apple','table','pencil'],0,'apple 表示苹果，读作 apple。'],
['选出“我”的英语单词。',['you','I','we'],1,'I 表示“我”，是常见高频词。'],
['选出“太阳”的英语单词。',['sun','cat','run'],0,'sun 是太阳；cat 是猫；run 是跑。'],
['选出句子“I can run.”的中文意思。',['我会跑。','我有一支笔。','我喜欢苹果。'],0,'I can run. 表示“我会跑”。'],
['哪一个单词包含拼读块“at”？',['cat','cup','dog'],0,'cat 可以拆成 c + at。'],
['选出“我们”的英语单词。',['they','we','he'],1,'we 表示我们。'],
['选出“夜晚”的英语单词。',['night','light','right'],0,'night 是夜晚，含 ight 拼读块。'],
['选择正确的短句：我有一只猫。',['I have a cat.','I am a cat.','You can run.'],0,'I have a cat. 表示“我有一只猫”。'],
['选出“出去”的英语单词。',['out','our','on'],0,'out 表示出去；our 表示我们的。'],
['选出“我们的”的英语单词。',['out','our','are'],1,'our 表示“我们的”，不能与 out 混淆。'],
['选出含有“sh”拼读块的单词。',['ship','thin','cat'],0,'ship 中 sh 发 /ʃ/ 音。'],
['哪个单词的意思是“好的”？',['good','get','go'],0,'good 表示好的；get 表示得到。']
],
sc:[
['植物生长通常需要什么？',['阳光和水','塑料袋','遥控器'],0,'植物通常需要水、阳光、空气等。'],
['冰放在温暖的屋里会怎样？',['融化成水','变成木头','永远不变'],0,'冰吸热后会融化。'],
['我们用什么器官听声音？',['耳朵','鼻子','眼睛'],0,'耳朵主要帮助我们听见声音。'],
['白天照亮地球的主要自然光源是什么？',['太阳','月亮','电灯'],0,'太阳是地球最主要的自然光源。'],
['水烧开后冒出的水蒸气属于什么状态？',['气态','固态','粉末'],0,'水蒸气是气态水。'],
['哪种行为更节约水？',['刷牙时关水龙头','让水一直流','用水玩一整天'],0,'不需要用水时及时关水龙头。'],
['植物的根通常有什么作用？',['吸收水和固定植物','产生灯光','发出音乐'],0,'根帮助吸收水分并固定植物。'],
['雨后地面上的小水洼逐渐消失，主要因为什么？',['蒸发','变成石头','被太阳吃掉'],0,'液态水可以蒸发进入空气。'],
['磁铁通常能吸住哪一种东西？',['铁钉','纸片','木块'],0,'常见铁钉可被磁铁吸引。'],
['影子通常出现在什么情况下？',['有光且光被物体挡住','没有任何光','物体透明时一定有'],0,'光被不透明物体挡住后可形成影子。'],
['下雨时怎样做更安全？',['远离积水中的电线','触碰掉落电线','站在大树下避雷'],0,'远离电线与危险积水。'],
['哪一种动物通常是卵生？',['小鸡','小猫','小狗'],0,'鸡由卵孵化出来。']
]};
const $=id=>document.getElementById(id);
const screen=$('weeklyExam');if(!screen)return;
/* 2026-12-16（指令 7758291176）：正式考试日/卷周/已发布题库统一规则唯一事实源；
   规则脚本缺失时 fail-closed，不开放周测，绝不回落旧题库。 */
const RULES=window.V6WeeklyPaperRules;
if(!RULES||typeof RULES.officialExamOk!=='function')return;
// Retire the temporary English inspection page; formal English course and monthly exam remain intact.
if($('englishPreviewMenu'))$('englishPreviewMenu').remove();
if($('englishPreviewHomeBtn'))$('englishPreviewHomeBtn').parentElement.remove();

/* 2026-11-22 第二次周测：四科各6题，区别于首周题库。 */
const WEEK2_QUESTIONS={
cn:[
['听故事：小鹿看见乌云，先把晒着的衣服收回家。后来下雨了。小鹿为什么收衣服？',['因为快下雨了','因为要睡觉','因为衣服太新'],0,'乌云可能预示下雨，所以小鹿提前收好衣服。'],
['“河”和“海”都有哪个偏旁？',['三点水','提手旁','口字旁'],0,'河、海都与水有关，偏旁是三点水。'],
['“一去二三里”中的“三”一共有几画？',['两画','三画','四画'],1,'“三”是三条横线，共三画。'],
['“举头望明月”中的“望”最接近哪个意思？',['看','跑','听'],0,'望明月，就是抬头看月亮。'],
['下列哪个词语更适合形容秋天？',['落叶飘飘','烈日炎炎','冰天雪地'],0,'秋天树叶常变黄并飘落。'],
['句子“小猫躲在桌子下面”，小猫在哪里？',['桌子下面','桌子上面','窗户外面'],0,'“下面”表示位置在桌子底下。']
],
ma:[
['小明有9颗糖，妈妈又给他7颗，一共有几颗？',['15颗','16颗','17颗'],1,'9＋7＝16，可以先凑十。'],
['14－6＝？',['7','8','9'],1,'14－4＝10，再减2，得8。'],
['一个盒子里有12块积木，拿走3块又放回2块，现在有几块？',['10块','11块','12块'],1,'12－3＋2＝11。'],
['从左往右数，小蓝排第4，从右往左数排第3，队伍一共有几人？',['6人','7人','8人'],0,'4＋3－1＝6，自己只能数一次。'],
['哪个数比15大2？',['13','16','17'],2,'15＋2＝17。'],
['桌上有4个三角形和3个圆形，一共有几个图形？',['6个','7个','8个'],1,'4＋3＝7。']
],
en:[
['Which word means “小船”？',['ship','shop','sheep'],0,'ship 是船，shop 是商店，sheep 是羊。'],
['选择与“我们的”意思相同的英文词。',['out','our','are'],1,'our 的意思是我们的，out 是出去。'],
['Which word has the “ight” sound?',['light','lake','look'],0,'light 含固定拼读块 ight。'],
['选择“她有一只猫”的正确英文句子。',['She has a cat.','He can run.','I see a dog.'],0,'She has a cat. 表示她有一只猫。'],
['根据句意选词：I can ___ a kite.',['fly','apple','book'],0,'fly a kite 表示放风筝。'],
['Choose the word for “夜晚”。',['night','right','bright'],0,'night 是夜晚，right 是正确或右边。']
],
sc:[
['洗过的衣服晾在通风处更容易干，主要因为什么？',['水分蒸发得更快','衣服变成空气','风把衣服吃掉'],0,'空气流动可加快水的蒸发。'],
['下列哪种材料通常更容易被磁铁吸住？',['铁回形针','塑料尺','纸杯'],0,'磁铁可以吸引许多铁制物品。'],
['种子发芽后，通常先向下生长的是哪一部分？',['根','花朵','果实'],0,'根通常向下生长，帮助植物吸水。'],
['看到闪电后才听到雷声，主要是因为什么？',['光传播得比声音快','闪电没有声音','雷声从地里长出来'],0,'光传播得比声音快，所以往往先看见闪电。'],
['为什么雨后有时会出现彩虹？',['阳光经过空气中的小水滴','云变成七彩颜料','树叶发出彩光'],0,'阳光经过水滴发生折射和色散，能形成彩虹。'],
['下面哪个做法更有利于保护环境？',['把可回收物分类','随手乱扔电池','把垃圾倒入河里'],0,'分类回收可以减少资源浪费和环境污染。']
]};


/* 11月29日第三周：考察应用与理解，不与前两次重复试题。 */
const WEEK3_QUESTIONS={
cn:[
['听故事：小兔把一把伞借给忘记带伞的小熊，自己在屋檐下等雨停。小兔为什么等在屋檐下？',['因为把伞借给了小熊','因为要晒太阳','因为找不到书包'],0,'小兔把伞借走给朋友，所以自己先到屋檐下避雨。'],
['“清晨，树叶上挂满了露珠。”这句话中的“清晨”指什么时候？',['早上','中午','晚上'],0,'清晨就是一天刚开始的早晨。'],
['“远看山有色，近听水无声”出自哪首古诗？',['画','咏鹅','静夜思'],0,'这两句出自古诗《画》。'],
['“暖和”的反义词是哪一个？',['寒冷','温暖','舒服'],0,'暖和和寒冷表示相反的感觉。'],
['下面哪个字有“木”字旁？',['树','河','问'],0,'“树”左边是木字旁，通常和树木有关。'],
['故事中小猴先洗苹果，接着切苹果，最后和朋友分享。小猴第二步做什么？',['切苹果','洗苹果','分享苹果'],0,'按顺序听故事：先洗，再切，最后分享。']
],
ma:[
['有6辆红色玩具车和8辆蓝色玩具车，送走5辆后还剩几辆？',['8辆','9辆','10辆'],1,'先算6＋8＝14，再算14－5＝9。'],
['盒子里有16支彩笔，拿出7支，还剩几支？',['8支','9支','10支'],1,'16－7＝9。'],
['小朋友排队，小林前面有5人，后面有3人，一共有几人？',['8人','9人','10人'],1,'5＋1＋3＝9，别忘了算小林自己。'],
['先算9＋4，再减去3，结果是多少？',['9','10','11'],1,'9＋4＝13，再减去3是10。'],
['一根绳子比另一根长4厘米，短绳长7厘米，长绳有多长？',['10厘米','11厘米','12厘米'],1,'7＋4＝11厘米。'],
['有3个杯子，每个杯子里放2颗糖，一共有几颗糖？',['5颗','6颗','7颗'],1,'2＋2＋2＝6，数一数也可以。']
],
en:[
['Which word means “书”？',['book','look','cook'],0,'book 是书；look 是看；cook 是烹饪。'],
['选出“她可以跳”的正确英文句子。',['She can jump.','She has a pen.','He can run.'],0,'She can jump. 表示她可以跳。'],
['哪个词包含拼读块“ake”？',['cake','cat','cup'],0,'cake 是 c 加 ake，结尾 e 不单独发音。'],
['根据句意选择：We ___ happy.',['am','is','are'],2,'We are happy. 表示我们很开心。'],
['Which word means “明亮的”？',['bright','night','right'],0,'bright 表示明亮的，night 是夜晚。'],
['选出句子“I see a fish.”的正确中文意思。',['我看见一条鱼。','我有一只猫。','我想要一杯水。'],0,'I see a fish. 表示我看见一条鱼。']
],
sc:[
['杯子外壁出现小水珠，最可能是因为？',['空气里的水蒸气遇冷凝结','杯子在漏水','玻璃变成了水'],0,'空气中的水蒸气遇到冷杯壁，会凝结成水滴。'],
['同样一块湿布，放在阳光下和阴凉处，通常哪处干得更快？',['阳光下','阴凉处','完全一样'],0,'阳光提供热量，通常有利于水分蒸发。'],
['给植物浇水时，哪一种做法比较合适？',['按需要浇水，避免长期积水','每天让花盆装满水','永远不浇水'],0,'不同植物需水不同，积水也可能伤害根。'],
['用手电筒照积木，积木后面出现影子，影子为什么形成？',['积木挡住了光','积木发出了黑光','空气消失了'],0,'光沿直线传播，积木挡住一部分光形成影子。'],
['下面哪一种行为更安全？',['雷雨时进入室内','雷雨时摸金属栏杆','雷雨时站在孤立大树下'],0,'雷雨时进入安全建筑物内，远离树下和金属设施。'],
['从冰块变成液态水，水经历了什么变化？',['融化','凝结','燃烧'],0,'固态冰吸热转成液态水，称为融化。']
]};


/* 2026-12-16（指令 7758291176 / 7760575183）：2026-12-20（第 5 次正式周测，卷周 2026-12-13）真实新卷。
   出题范围严格限定为考试日之前已学内容：学习日 24（12/20 周日）是周测日、日常课锁定尚未学习，
   故只取学习日 17-23 及更早学过的课程（november-subject-schedule.js 与各科真实课程内容核对）：
   · 语文：学习日 18/20/21/23（语文第 10-13 课）《动物的家》借书登记、操场影子观察、邮局寄信、古诗复习；
   · 数学：学习日 17/19/20/23（数学第 10-13 课：几个几个数/方块分组、相同数量的几组/4×4数独、
     认识乘法/积木阵列、2和5的乘法启蒙/模拟购物）+ 更早学过的凑十/破十/20以内混合；
     不含数学第 17-24 课（立体方块计数/对称/人民币找零等，属学习日 24 之后课程）；
   · 英语：已学第 1-13 课拼读 at(L1)、ight(L6/7)、ing(L4/5/12)、sh(L11)、th(L10)、ake(L8/13)，
     不使用学习日 24（第 14 课）新内容；
   · 科学：学习日 15/19/22（科学第 5-7 课）磁铁小实验、天气观察站、漂浮与下沉。
   题目与选项顺序必须与服务端可信答案
   r5_weekly_answer_key_all() 的 '2026-12-13' 键逐字一致（隔离候选 SQL 见
   db/candidates/20261216_r5_weekly_dec_paper_20261213.sql）。 */
/* @weekly-dec-paper:begin */
const WEEK4_QUESTIONS={
cn:[
['《动物的家》故事中，小宇在书架上最初看到了什么？',['一个空空的位置','一把蓝色雨伞','一串脚印'],0,'小宇想借的《动物的家》一开始位置是空的，后来靠线索找回。'],
['小宇和小美在桌上发现了什么线索？',['借书卡','红色细线','银杏叶书签'],0,'桌上的借书卡写着名字，是重要的寻找线索。'],
['后来大家决定用什么办法方便管理借书？',['借书登记表','风筝飞行图','影子比赛表'],0,'故事结尾大家用借书登记表来登记借阅。'],
['小宇和小美在哪里观察影子？',['学校操场','博物馆','邮局'],0,'他们先在学校操场观察一天中影子的变化。'],
['按照老师的解释，影子是怎样形成的？',['身体挡住了阳光','影子从书包里跑出来','地上原本画着黑线'],0,'光被不透明物体挡住的地方会形成影子。'],
['小宇和妈妈到哪里给爷爷寄信？',['邮局','池塘边','博物馆'],0,'小宇把画装进信封，和妈妈到邮局寄给爷爷。']
],
ma:[
['4×4数独的每一行都要填入1、2、3、4且不能重复。第一行已经填了1、2、3，最后一格应该填几？',['4','2','3'],0,'1～4中已经出现1、2、3，缺少的数字就是4。'],
['计算8＋7时，先把8凑成10，再加5，结果是？',['14','15','16'],1,'8＋2＝10，7分成2和5，10＋5＝15。'],
['计算15－8时，可以先算10－8＝2，再算2＋5，结果是？',['6','7','8'],1,'15分成10和5，10－8＝2，2＋5＝7。'],
['每排有4辆赛车，3排一共有多少辆？',['10辆','11辆','12辆'],2,'3个4相加：4＋4＋4＝12，也可以用乘法三四十二。'],
['有2排赛车，每排5辆，一共有多少辆？',['7辆','10辆','12辆'],1,'2个5相加：5＋5＝10，也可以用乘法二五一十。'],
['小明有15张贴纸，送给同学7张，又得到3张，现在有多少张？',['10张','11张','12张'],1,'先算15－7＝8，再算8＋3＝11。']
],
en:[
['Which word has the "th" sound?',['thin','ship','cake'],0,'thin 开头 th 发清音，ship 是 sh，cake 是 ake。'],
['Choose the word that begins with "sh".',['shell','thin','lake'],0,'shell 以拼读块 sh 开头，thin 以 th 开头。'],
['Which word has the "ing" ending?',['sing','sight','make'],0,'sing 结尾是 ing，sight 含 ight，make 含 ake。'],
['Which word rhymes with "light"?',['night','lake','ship'],0,'light 和 night 都含 ight 拼读块，读音相押。'],
['Choose the word with the "ake" sound.',['cake','cat','can'],0,'cake 含 ake 拼读块，cat 和 can 含 at/an。'],
['Which word has the "at" sound?',['hat','hot','hit'],0,'hat 含 at 拼读块，hot 和 hit 分别是 ot、it。']
],
sc:[
['两个磁铁相同的磁极靠近时会怎样？',['互相排斥','变成水','一定粘住'],0,'相同磁极互相排斥，不同磁极互相吸引。'],
['什么工具能测量气温？',['温度计','尺子','放大镜'],0,'温度计可以测量气温，尺子量长度，放大镜帮助观察。'],
['想比较三天的天气，最好怎样做？',['每天同一时间记录','只记今天','只听别人猜'],0,'在同一时间记录云量、气温、风等，才方便比较。'],
['橡皮泥捏成小船后，可能怎样？',['比球形更容易浮起','一定变成木头','不受水影响'],0,'改变形状可以让同一团橡皮泥排开更多水，更容易浮起。'],
['为什么空塑料瓶常常能浮在水面上？',['里面有空气且整体密度较小','因为颜色鲜艳','因为名字叫瓶子'],0,'空瓶内有空气，整体密度比水小，所以容易浮。'],
['水边做浮沉实验时应注意什么？',['大人陪同并远离深水','独自去河边','趴在水池边'],0,'做水边实验要有大人陪同，并远离深水区域。']
]};
/* @weekly-dec-paper:end */
/* 2026-12-27 第 6 次正式周测：卷周 paper_week = '2026-12-20'（隔离候选，未授权不发布）。
   出题范围：考试日 12/27 前真实已学课程（学习日 24-29，不含学习日 30）：
   语文 学习日 25/27/28（第 14-16 课）；数学 学习日 24/26/27（第 14-16 课）；
   英语 学习日 24/25/28/29（第 14-17 课 at/an/ight/sh 复习）；科学 学习日 26/29（第 8-9 课）。
   题目与选项顺序必须与服务端可信答案 r5_weekly_answer_key_all() 的 '2026-12-20' 键
   逐字一致（隔离候选 SQL 见 db/candidates/20261216_r5_weekly_dec20_paper_20261220.sql）。 */
/* @weekly-dec20-paper:begin */
const WEEK5_QUESTIONS={
cn:[
['蓝色雨伞的伞柄上系着什么？',['一条黄色丝带','一条红色细绳','一片银杏叶'],0,'《校门口的蓝色雨伞》中，伞柄上系着黄色丝带，上面还写着“王奶奶”。'],
['如果小宇捡到雨伞后没有告诉老师，而是悄悄带回家，最可能出现什么结果？',['王奶奶很难找回自己的雨伞','乐乐马上就能借到蓝伞','雨伞会自己飞回学校'],0,'捡到别人的东西要交给老师保管、帮助寻找失主，否则失主很难找回。'],
['小宇是在哪里发现那张折好的留言纸的？',['书架角落','窗台上','失物盒里'],0,'故事里，小宇在书架角落发现一张折好的留言纸，纸上写着捡到一枚黄色树叶书签的消息；这张留言纸帮助大家找回了书签。'],
['故事里说书签“消失”了，结合下文，这里的“消失”最接近什么意思？',['被撕成了碎片','暂时找不到，其实还在某个地方','变成了别的东西'],1,'书签只是滑落后被同学放进失物盒，并不是真的没有了。'],
['故事里说种子会“旅行”，这里的“旅行”是指什么？',['种子自己走去远方','种子借着风飞到别处','种子坐车出门'],1,'蒲公英的种子带着白色绒毛，风一吹就飞到别的地方。'],
['几个星期后，小宇和妈妈回到河边，看见泥土里长出一株嫩绿的小苗。小宇接下来最合适的做法是？',['继续耐心观察小苗的变化，不急着下结论','马上拔起小苗，看它是不是那颗种子','只看一眼就确定它就是那颗旅行的种子'],0,'妈妈提醒小宇：只看一株小苗，还不能确定就是之前那颗种子。小宇蹲下来认真观察，明白发现大自然的秘密不仅要会观察，还要学会耐心等待。'],
],
ma:[
['5 + 5 + 5 = 5 × 几？',['2','3','4'],1,'3 个 5 相加，写成乘法就是 5×3。'],
['哪个乘法算式表示 4 个 4 相加？',['4×4','4+4','4×3'],0,'4 个 4 相加可以写成 4×4。'],
['4×4 图形数独中，某行已有 ○、△、□，还缺哪一个？',['○','☆','△'],1,'每行四种图形各出现一次，缺的是 ☆。'],
['4×4 图形数独中，每行每列的四种图形各出现几次？',['各 4 次','可以重复','各 1 次'],2,'图形数独每行每列四种图形各出现 1 次。'],
['4×4 数字数独中，某列已有 2、4、1，空格应填几？',['2','3','4'],1,'每列要填 1、2、3、4 各一次，已有 2、4、1，缺 3。'],
['4×4 数字数独中，下面哪一行符合“1、2、3、4 各出现一次”？',['1、2、2、4','1、3、3、4','1、2、3、4'],2,'每一行不能重复，1、2、3、4 各出现一次才正确。'],
],
en:[
['听录音，选出你听到的单词。',['hat','cat','pan'],1,'录音读的是 cat（猫），含有 at 拼读块，读作 /kæt/。','cat'],
['听录音，从下面三个词中选出你听到的单词。',['fan','pan','man'],2,'录音读的是 man（男人），含有 an 拼读块。','man'],
['听录音，选出你听到的单词（注意开头的发音）。',['ship','thin','hat'],0,'录音读的是 ship（船），sh 发 /ʃ/；thin 含 th，hat 含 at。','ship'],
['听录音，选出你听到的单词里含有的拼读块。',['at','ight','sh'],1,'录音读的是 night（夜晚），含有 ight 拼读块。','night'],
['“fish”的中文意思是？',['帽子','鱼','夜晚'],1,'fish 是“鱼”，和 ship 一样含有 sh，sh 发 /ʃ/。'],
['“I see a ship at night.”最接近哪个意思？',['我在早上看见一条鱼。','我晚上想去坐船。','我在夜晚看见一艘船。'],2,'see 是“看见”，ship 是“船”，at night 是“在夜晚”。'],
],
sc:[
['蝴蝶通常有几条腿？',['6 条','4 条','8 条'],0,'昆虫通常有 6 条腿，蝴蝶是昆虫。'],
['蜘蛛有 8 条腿。蜘蛛是不是昆虫？',['是','不是','有时是'],1,'昆虫通常有 6 条腿、身体分 3 部分；蜘蛛有 8 条腿，不是昆虫。'],
['昆虫的身体通常分成几个部分？',['2 部分','5 部分','3 部分'],2,'昆虫的身体通常分成 3 部分。'],
['实验结果和预测不一样时，应该怎样做？',['把数据改成和预测一样','记录真实结果并重新思考','不再做实验'],1,'尊重真实记录、重新思考，是科学探究的重要习惯。'],
['想知道光对植物的影响，除了光照外，其他条件应该怎样？',['尽量保持相同','全部改成不同','只看一盆植物'],0,'控制变量：除光照外其他条件尽量保持相同。'],
['科学观察时，下面哪种做法更合适？',['凭印象写下想看到的','只看一次就下结论','认真记录实际观察到的现象'],2,'科学观察要如实记录实际看到的现象。'],
]
};
/* @weekly-dec20-paper:end */

const ids=['cn','ma','en','sc'];
let practice=false,current=null,viewAttempt=null;
// 隔离测试钩子：只有本机页面可覆盖“今天”，生产域名永不生效（与 weeklyCfg 的隔离口径一致）。
function shToday(){
 const test=window.__V6_WEEKLY_TEST_TODAY__;
 if(test&&/^(localhost|127\.0\.0\.1)$/.test(location.hostname))return String(test);
 try{return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai'}).format(new Date())}catch(e){const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}}
function sunday(){const t=Date.parse(shToday()+'T12:00:00Z');return Number.isFinite(t)&&new Date(t).getUTCDay()===0}
function dayString(d){return d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0')+'-'+String(d.getUTCDate()).padStart(2,'0')}
/* 2026-12-15（Issue #15）/ 2026-12-16（指令 7758291176）：
   正式考试日、卷周映射、已发布可信题库统一由 v6/weekly-paper-rules.js 提供，
   与 family-auto-sync.js、family-sync.html 共用同一份规则，不再各自复制。 */
const FIRST_SUNDAY=RULES.FIRST_SUNDAY,SECOND_SUNDAY=RULES.SECOND_SUNDAY,THIRD_SUNDAY=RULES.THIRD_SUNDAY;
const OFFICIAL_FIRST_DATE=RULES.OFFICIAL_FIRST_DATE,OFFICIAL_SECOND_DATE=RULES.OFFICIAL_SECOND_DATE,OFFICIAL_THIRD_DATE=RULES.OFFICIAL_THIRD_DATE;
const PUBLISHED_WEEKLY_PAPERS=RULES.PUBLISHED_WEEKLY_PAPERS;
const OFFICIAL_ROUND_ANCHOR=RULES.OFFICIAL_ROUND_ANCHOR;
/* @weekly-round-logic:begin */
function paperWeekForExam(examDate){return RULES.paperWeekForExam(examDate)}
function roundNoForExam(examDate){return RULES.roundNoForExam(examDate)}
function weeklyPaperPublished(paperWeek){return RULES.weeklyPaperPublished(paperWeek)}
function bankOfPaper(paperWeek){return RULES.bankOfPaper(paperWeek)}
function officialExamOk(examDate,paperWeek){return RULES.officialExamOk(examDate,paperWeek)}
function isSundayDate(date){return RULES.isSundayDate(date)}
function monthDayText(date){
 const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date||''));
 return m?(Number(m[2])+'月'+Number(m[3])+'日'):(String(date||'')||'—');
}
// 题目顶部一律按“真实考试日期 + 第 N 次正式周测”渲染，不再从卷周反推（旧代码把所有非特判周显示成第一周）。
function examHeaderText(examDate){
 const n=roundNoForExam(examDate),d=monthDayText(examDate);
 return n?(d+' · 第 '+n+' 次正式周测'):d;
}
/* @weekly-round-logic:end */
function officialAllowed(){return sunday()&&shToday()>=OFFICIAL_FIRST_DATE}
function officialPaperWeek(){return paperWeekForExam(shToday())}
function store(){return state.weeklyExams||(state.weeklyExams={})}
/* 2026-12-15（Issue #15 需求 3）：卷周键从 key()（考试当天周日）改为 examDate-7，
   旧代码已把本机轮次存在旧键下（如 12/13 的轮次存在 '2026-12-13'）。
   这里只做“别名读取 + 补登记”，不删除、不改 attemptId/examDate/已答题目：
   命中旧键时把同一个对象也登记到新键，保证换键后旧进度仍然可继续。 */
function legacyWeekKey(examDate){
 const t=Date.parse(String(examDate)+'T12:00:00Z');
 if(!Number.isFinite(t))return String(examDate);
 const d=new Date(t);d.setUTCDate(d.getUTCDate()-d.getUTCDay());
 return dayString(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())));
}
/* 2026-12-16（指令 7758291176）：轮次身份必须核验，不再用“槽位有东西就返回”。
   碰撞场景：旧代码把 12/13 的轮次存在旧键 '2026-12-13'；新卷周规则下
   12/20 的卷周也恰好是 '2026-12-13'。旧轮次（examDate=2026-12-13）绝不能被
   当成 12/20 的轮次，也不能被覆盖；新轮次在槽位被占用时存到
   '2026-12-13@2026-12-20' 日期限定槽，旧键对象原样保留。 */
function roundSlotKey(paperWeek,examDate){return String(paperWeek)+'@'+String(examDate)}
function paperQuestionPools(paperWeek){
 const bank=bankOfPaper(paperWeek);
 if(bank==='week4')return WEEK4_QUESTIONS;
 if(bank==='week5')return WEEK5_QUESTIONS;
 if(bank==='week3')return WEEK3_QUESTIONS;
 if(bank==='week2')return WEEK2_QUESTIONS;
 if(bank==='base')return QUESTIONS;
 return null;
}
/* 2026-12-16 指令 7761876330：题目身份交由共享规则 paperIdentityOk 核验
   （新卷每科 idx 0..5 各一次且顺序与 build 一致；旧 base 卷保留合法历史兼容；
   空题/错题库/重复题/越界一律拒绝），这里再补一层题库池边界核验。 */
function questionsMatchPaper(questions,paperWeek){
 if(!RULES||typeof RULES.paperIdentityOk!=='function')return false;
 if(!RULES.paperIdentityOk(questions,paperWeek))return false;
 const pools=paperQuestionPools(paperWeek);
 if(!pools)return false;
 for(const q of questions){
  if(!pools[q.id]||!Number.isInteger(q.idx)||q.idx<0||q.idx>=pools[q.id].length)return false;
 }
 return true;
}
function roundBelongsTo(round,paperWeek,examDate){
 if(!round||typeof round!=='object'||!examDate)return false;
 if(round.examDate!==examDate)return false;
 if(round.week!==paperWeek)return false;
 if(paperWeek!==paperWeekForExam(examDate))return false;
 if(!isSundayDate(examDate)||!officialExamOk(examDate,paperWeek))return false;
 return questionsMatchPaper(round.questions,paperWeek);
}
/* 2026-12-16 指令 7760575183：兼容复习卷（旧键未完成、未发布周旧题试做）与正式卷区分：
   仅在考试日一致且不冒充正式身份时允许本机续做；声称正式已发布身份但题目/卷周核验
   失败（如 12/20 用 11 月题库）不返回、不降级为复习卷、不覆盖原槽。 */
function reviewRoundCompatible(round,examDate){
 if(!round||typeof round!=='object'||!examDate)return false;
 if(round.examDate!==examDate)return false;
 if(!Array.isArray(round.questions)||round.questions.length!==24)return false;
 if(officialExamOk(round.examDate,round.week))return false;
 return true;
}
function localRoundOf(paperWeek,examDate){
 if(!examDate||!isSundayDate(examDate)||paperWeek!==paperWeekForExam(examDate))return null;
 const s=store();
 const dk=roundSlotKey(paperWeek,examDate);
 const lk=legacyWeekKey(examDate);
 const slots=[dk,paperWeek,lk!==paperWeek?lk:null].filter(Boolean);
 const strictKey=slots.find(k=>s[k]&&roundBelongsTo(s[k],paperWeek,examDate));
 if(strictKey){
  const strict=s[strictKey];
  if(strictKey===lk){
   // 同一对象补登记到不与其它考试冲突的槽：优先原卷周键；被别的考试占用时用日期限定槽。
   const target=s[paperWeek]?dk:paperWeek;
   if(!s[target])s[target]=strict;
  }
  return strict;
 }
 // 2026-12-16 指令 7763224522：双槽被占时新轮次落在额外稳定槽（卷周@考试日#attempt_id），
 // 刷新后按卷周+考试日+题目身份读回，续做同一 attempt（旧槽一律不动）。
 const overflowStrict=overflowRoundSlots(paperWeek,examDate).filter(x=>roundBelongsTo(x.round,paperWeek,examDate));
 if(overflowStrict.length)return pickOverflowRound(overflowStrict);
 const reviewKey=slots.find(k=>s[k]&&reviewRoundCompatible(s[k],examDate));
 if(reviewKey){
  const review=s[reviewKey];
  if(reviewKey===lk){
   const target=s[paperWeek]?dk:paperWeek;
   if(!s[target])s[target]=review;
  }
  return review;
 }
 const overflowReview=overflowRoundSlots(paperWeek,examDate).filter(x=>reviewRoundCompatible(x.round,examDate));
 if(overflowReview.length)return pickOverflowRound(overflowReview);
 return null;
}
/* 2026-12-16 指令 7761876330：槽位写入保护（保留原对象，绝不覆盖非本合法轮次）。
   · exam 缺 examDate（身份未知的旧对象）永不占用/覆盖正式槽：只有它本来就是该槽对象时返回原槽，否则不落盘；
   · 普通槽为空 → 用普通槽；
   · 普通槽或日期限定槽已存同一合法轮次（roundBelongsTo 通过）→ 合法重考可归档后原地替换该槽；
   · 普通槽被其它考试/错题库对象/未知身份旧对象占用 → 改用日期限定槽（仅当其空或同一合法轮次）；
   · 两个槽都被非本合法轮次占用 → 2026-12-16 指令 7763224522：改用额外稳定槽
     '卷周@考试日#attempt_id'（仅当为空或同一 attempt），保留两个旧槽原对象，进度不丢。 */
function overflowRoundKey(paperWeek,examDate,attemptId){
 const aid=String(attemptId||'');
 return aid?roundSlotKey(paperWeek,examDate)+'#'+aid:null;
}
function overflowRoundSlots(paperWeek,examDate){
 const s=store(),prefix=roundSlotKey(paperWeek,examDate)+'#',out=[];
 Object.keys(s).forEach(k=>{
  if(k.indexOf(prefix)!==0)return;
  const r=s[k];
  if(r&&typeof r==='object')out.push({key:k,round:r});
 });
 return out;
}
function pickOverflowRound(list){
 const unfinished=list.filter(x=>!x.round.finishedAt);
 if(unfinished.length){
  unfinished.sort((a,b)=>(Date.parse(b.round.createdAt||'')||0)-(Date.parse(a.round.createdAt||'')||0));
  return unfinished[0].round;
 }
 const finished=list.slice().sort((a,b)=>(Date.parse(b.round.finishedAt||b.round.createdAt||'')||0)-(Date.parse(a.round.finishedAt||a.round.createdAt||'')||0));
 return finished.length?finished[0].round:null;
}
function roundSlotOf(exam){
 if(!exam||!exam.week)return null;
 const s=store(),wk=exam.week,ed=String(exam.examDate||'');
 if(!ed)return s[wk]===exam?wk:null;
 const dk=roundSlotKey(wk,ed);
 if(s[dk]===exam)return dk;
 if(s[wk]===exam)return wk;
 const isLegit=o=>!!o&&typeof o==='object'&&roundBelongsTo(o,wk,ed);
 if(isLegit(s[dk]))return dk;
 if(isLegit(s[wk]))return wk;
 if(!s[wk])return wk;
 if(!s[dk])return dk;
 const ok=overflowRoundKey(wk,ed,exam.attemptId);
 if(ok){
  if(s[ok]===exam)return ok;
  if(!s[ok])return ok;
  if(s[ok]&&s[ok].attemptId===exam.attemptId&&isLegit(s[ok]))return ok;
 }
 return null;
}
function putRound(exam){const k=roundSlotOf(exam);if(k)store()[k]=exam}
function saveExam(){if(!practice&&current)putRound(current);if(!practice)save()}

/* ---- 2026-11-22：正式周测支持同一周内多次挑战（每轮独立 attempt_id，成绩取四科最佳） ---- */
// 本机保留已交卷轮次，避免“再挑战”覆盖上一次的 21/24 与四科明细；云端另有完整历史。
const WEEKLY_LOCAL_HISTORY_MAX=24;
function weeklyHistory(){return state.weeklyAttempts||(state.weeklyAttempts={})}
/* 历史桶按考试日（examDate）归档：旧正式基线把已完成轮次写在 h[exam.week]（卷周桶，
   如 11/15 卷 → 11/22 考），条目里带真实 examDate。2026-12-16 指令 7760575183：
   · 读取时同时合并“新日期桶 h[examDate]”与“旧卷周桶 h[week]”，按实际 examDate + 卷周归属；
   · 只收 examDate 精确相等且 week 与本次卷周一致的条目，attempt_id 去重；
   · 不删除、不改写旧记录；相邻周/旧键复习卷不会串入本次正式成绩；
   · 缺 examDate 或同日期错题库的旧条目保留可查（weeklyAmbiguousAttempts），
     但永不赋予正式身份、不计入最佳成绩。 */
function historyBucket(week,examDate){return String(examDate||week)}
function archiveWeeklyAttempt(exam){
 if(practice||!exam||!exam.attemptId||!exam.finishedAt)return;
 const k=historyBucket(exam.week,exam.examDate||shToday());
 const h=weeklyHistory(),list=h[k]||(h[k]=[]);
 if(list.some(x=>x.attemptId===exam.attemptId))return;
 list.push({week:exam.week,attemptId:exam.attemptId,examDate:exam.examDate||shToday(),
  createdAt:exam.createdAt||null,finishedAt:exam.finishedAt,
  questions:(exam.questions||[]).map(q=>({id:q.id,idx:q.idx,bank:q.bank||''})),
  answers:exam.answers||{}});
 while(list.length>WEEKLY_LOCAL_HISTORY_MAX)list.shift();
}
function attemptBelongsToExam(a,week,examDate){
 if(!a||typeof a!=='object'||!examDate)return false;
 if(a.examDate!==examDate)return false;
 if(a.week&&a.week!==week)return false;
 if(week!==paperWeekForExam(examDate))return false;
 // 归档条目必须带该卷周正式题库身份与完整 24 题作答；同日期错题库/空题/重复题不计入正式成绩。
 if(!questionsMatchPaper(a.questions,week))return false;
 if(!RULES||typeof RULES.answersCompleteOk!=='function'||!RULES.answersCompleteOk(a.answers,a.questions))return false;
 return true;
}
function weeklyAttemptsOf(week,examDate){
 if(!examDate)return [];
 const h=weeklyHistory(),seen={},list=[];
 const keys=[String(examDate),String(week)].filter((k,i,arr)=>k&&arr.indexOf(k)===i);
 keys.forEach(k=>{(Array.isArray(h[k])?h[k]:[]).forEach(a=>{
  if(!attemptBelongsToExam(a,week,examDate))return;
  const aid=a.attemptId||'';
  if(aid){if(seen[aid])return;seen[aid]=1}
  list.push(a);
 })});
 if(!practice&&current&&current.week===week&&current.examDate===examDate&&current.finishedAt&&!list.some(x=>x.attemptId===current.attemptId))list.push(current);
 return list;
}
function weeklyAmbiguousAttempts(week,examDate){
 const h=weeklyHistory(),out=[],seen={};
 const keys=[String(examDate||''),String(week||'')].filter((k,i,arr)=>k&&arr.indexOf(k)===i);
 keys.forEach(k=>(Array.isArray(h[k])?h[k]:[]).forEach(a=>{
  if(!a||typeof a!=='object')return;
  if(attemptBelongsToExam(a,week,examDate))return;
  const missing=!a.examDate;
  const sameDateOtherIdentity=!!examDate&&a.examDate===examDate;
  if(!missing&&!sameDateOtherIdentity)return;
  const aid=a.attemptId||'';if(aid){if(seen[aid])return;seen[aid]=1}
  out.push(a);
 }));
 return out;
}
function weeklyBestLocal(week,examDate){
 const list=weeklyAttemptsOf(week,examDate),best={};ids.forEach(id=>{best[id]=0});
 list.forEach(a=>ids.forEach(id=>{
  const c=Object.values(a.answers||{}).filter(x=>x.subject===id&&x.correct).length;
  if(c>best[id])best[id]=c;
 }));
 return {best,count:list.length,total:ids.reduce((s,id)=>s+best[id],0),passed:ids.every(id=>best[id]>=5)};
}
// 本机历史 + 云端历史合并：换设备或清缓存后，仍按云端四科最佳展示。
function weeklyBestView(week,examDate){
 const local=weeklyBestLocal(week,examDate);
 const best={},count=local.count;
 ids.forEach(id=>{best[id]=local.best[id]||0});
 let cloud=false;
 const st=(weeklyMeta(week,examDate)||{}).status;
 if(st&&Array.isArray(st.subjects)&&st.subjects.length===4&&(!examDate||!st.exam_date||st.exam_date===examDate)){
  st.subjects.forEach(s=>{const id=ids.find(x=>SUBJECTS[x]===s.subject);if(id)best[id]=Math.max(best[id],Number(s.correct)||0)});
  cloud=true;
 }
 const total=ids.reduce((s,id)=>s+best[id],0);
 return {best,count:Math.max(count,Number(st&&st.round_count)||0),total,cloud,
  passed:ids.every(id=>best[id]>=5)};
}
function bestLineText(v){return '本周最佳（四科分别取最佳）：'+v.total+' / 24 · '+ids.map(id=>SUBJECTS[id]+' '+v.best[id]+'/6').join(' · ')+(v.cloud?' · 含云端历史':'')}
function bestNoteText(v){return v.passed?'✅ 本周四科测评已达标（再挑战不会降低该结果）':'⏳ 还有学科未达到每科 80%，可以当天继续挑战。'}
function retryWeekly(){
 if(practice||!current||!officialAllowed())return;
 // 未发布卷/身份不匹配不重开新一轮：旧题库复习卷不能变成“正式第 N 次”记录。
 if(!officialExamOk(current.examDate,current.week))return;
 archiveWeeklyAttempt(current);
 const week=current.week,fresh=build(week);
 fresh.examDate=shToday();
 putRound(fresh);
 current=fresh;practice=false;viewAttempt=null;
 saveExam();save();
 // 新一轮必须使用全新 attempt_id，不能复用上一轮云端状态。
 const prev=weeklyMeta(week,fresh.examDate)||{};
 saveWeeklyMeta(week,{seq:Number(prev.seq)||0,attemptId:fresh.attemptId,examDate:fresh.examDate,
  paperWeek:week,state:'LOCAL_PENDING',previousAttempt:prev.attemptId||null});
 $('weeklyResult').hidden=true;$('weeklyPlay').hidden=false;
 render();
 try{$('weeklyPlay').scrollIntoView({block:'start',inline:'nearest'})}catch(e){}
}

/* ---- 2026-11-22：正式周测云端闭环（题库日期 week ≠ 实际考试日期 examDate） ---- */
const WEEKLY_DEFAULT_GATEWAY='https://normal-goose-d5g4qyzr8bb389a4a.service.tcloudbase.com/r5';
function weeklyCfg(){
 const q=new URLSearchParams(location.search);
 const test=window.__R5_WEEKLY_TEST_CONFIG__||null;
 // 生产包禁止用 URL 切换家庭或网关；只有本机隔离试玩环境允许覆盖。
 const isolated=/^(localhost|127\.0\.0\.1)$/.test(location.hostname)&&!!(test||window.__R5_WEEKLY_ISOLATION__);
 return {
  base:(test&&test.base)||(isolated?q.get('r5base'):null)||WEEKLY_DEFAULT_GATEWAY,
  family:(test&&test.family)||(isolated?q.get('r5family'):null)||'little-growth-family-001',
  device:(test&&test.device)||localStorage.getItem('r5_device')||''
 };
}
/* 元数据同样带考试日身份：卷周相同的两场考试不会共用同步状态/节流序号。
   旧键（无 examDate）只在记录的 examDate 缺失或相等时回读，避免旧考试状态串到新考试。 */
function weeklyMetaKey(week,examDate){return 'v6-weekly-upload-v1:'+String(week)+(examDate?'@'+String(examDate):'')}
function weeklyMeta(week,examDate){
 try{
  const v=JSON.parse(localStorage.getItem(weeklyMetaKey(week,examDate))||'null');
  if(v)return v;
  if(examDate){
   const legacy=JSON.parse(localStorage.getItem(weeklyMetaKey(week))||'null');
   // 只有考试日与卷周身份一致的旧元数据才回读；缺 examDate 的旧键不再赋给任意一场考试。
   if(legacy&&legacy.examDate===examDate&&(!legacy.paperWeek||legacy.paperWeek===week))return legacy;
  }
 }catch(e){}
 return null;
}
function saveWeeklyMeta(week,meta){
 const ed=meta&&meta.examDate?meta.examDate:'';
 try{localStorage.setItem(weeklyMetaKey(week,ed),JSON.stringify(meta))}catch(e){}
}
function newAttemptId(){
 try{if(crypto&&crypto.randomUUID)return crypto.randomUUID()}catch(e){}
 return 'wk-'+Date.now()+'-'+Math.random().toString(36).slice(2,10);
}
function weeklyRounds(exam){
 const counts={cn:0,ma:0,en:0,sc:0};
 const rounds={cn:[],ma:[],en:[],sc:[]};
 for(let i=0;i<exam.questions.length;i++){
  const ref=exam.questions[i],ans=exam.answers[i];
  if(!ref||!ans)continue;
  const pool=ref.bank==='week4'?WEEK4_QUESTIONS:ref.bank==='week5'?WEEK5_QUESTIONS:ref.bank==='week3'?WEEK3_QUESTIONS:ref.bank==='week2'?WEEK2_QUESTIONS:QUESTIONS;
  const row=pool[ref.id][ref.idx];
  const idx=counts[ref.id]++;
  const chosenText=ans.chosen!==undefined?ans.chosen:ans.selected;
  const selected=Number.isInteger(ans.selected)?ans.selected:row[1].indexOf(chosenText);
  // correct/answer/chosen 仅作本机展示；服务端按 selected + 可信题库重新判题。
  rounds[ref.id].push({index:idx,selected,correct:!!ans.correct,chosen:chosenText,answer:row[1][row[2]],question:row[0]});
 }
 return ids.map(id=>({subject:{cn:'语文',ma:'数学',en:'英语',sc:'科学'}[id],answers:rounds[id]}));
}
async function weeklyPost(path,body){
 const cfg=weeklyCfg();
 const res=await fetch(String(cfg.base).replace(/\/$/,'')+path,{
  method:'POST',headers:{'content-type':'application/json','x-r5-device':cfg.device},
  body:JSON.stringify({family_id:cfg.family,...body}),cache:'no-store'});
 const text=await res.text();
 let json=null;try{json=JSON.parse(text)}catch(e){}
 if(!res.ok||!json||json.error)throw new Error((json&&json.error)||('HTTP_'+res.status));
 return json;
}
/* 同步前置校验：与 family-auto-sync / family-sync 同一规则。未发布卷、
   旧键复习卷、卷周/考试日不匹配的轮次一律不上传、不查询云端，也不写任何云端记录；
   本机成绩与 attempt_id 原样保留。 */
function weeklyExamUploadable(exam){
 if(!exam||!exam.finishedAt||!exam.attemptId)return false;
 if(!RULES||typeof RULES.officialExamOk!=='function'||typeof RULES.weeklyExamValid!=='function')return false;
 if(!officialExamOk(exam.examDate,exam.week))return false;
 return RULES.weeklyExamValid(exam);
}
async function uploadWeeklyExam(exam){
 if(practice||!exam||!exam.finishedAt||!exam.attemptId)return;
 if(!weeklyExamUploadable(exam)){
  const ed=exam.examDate||shToday();
  const m=weeklyMeta(exam.week,ed)||{};
  m.attemptId=exam.attemptId;m.examDate=ed;m.paperWeek=exam.week;
  m.state='PAPER_NOT_PUBLISHED';m.error='正式卷未发布或考试身份无效：成绩保留在本机，未上传云端';
  saveWeeklyMeta(exam.week,m);refreshWeeklySyncUi();return;
 }
 const cfg=weeklyCfg();if(!cfg.device)return;
 const ed=exam.examDate||shToday();
 const meta=weeklyMeta(exam.week,ed)||{};
 meta.seq=(Number(meta.seq)||0)+1;
 meta.attemptId=exam.attemptId;meta.examDate=ed;meta.paperWeek=exam.week;meta.state='SYNCING';
 saveWeeklyMeta(exam.week,meta);
 try{
  const out=await weeklyPost('/v1/child/weekly-assessment-upload',{
   attempt_id:exam.attemptId,exam_date:ed,paper_week:exam.week,
   at:exam.finishedAt,device_id:cfg.device,rounds:weeklyRounds(exam)});
  meta.state='SYNCED';meta.status=out.status;meta.syncedAt=new Date().toISOString();meta.duplicate=!!out.duplicate;
  saveWeeklyMeta(exam.week,meta);
  await refreshWeeklyStatus(exam);
 }catch(e){
  meta.state='SYNC_FAILED';meta.error=String(e&&e.message||e);saveWeeklyMeta(exam.week,meta);
 }
 refreshWeeklySyncUi();
}
async function refreshWeeklyStatus(exam){
 if(practice||!exam||!exam.attemptId)return;
 // 未发布/身份不匹配的轮次既不上传也不查询云端状态：本机复习卷没有云端记录。
 if(!weeklyExamUploadable(exam))return;
 const ed=exam.examDate||shToday();
 const meta=weeklyMeta(exam.week,ed)||{};
 if(meta.state==='SYNCING')return;
 const seq=Number(meta.seq)||0;
 try{
  const out=await weeklyPost('/v1/child/weekly-assessment',{exam_date:meta.examDate||ed});
  const latest=weeklyMeta(exam.week,ed)||{};
  if((Number(latest.seq)||0)!==seq)return;
  latest.status=out;latest.lastCheckedAt=new Date().toISOString();
  if(out.state==='NOT_STARTED'&&latest.state==='SYNCED')latest.state='SYNC_PENDING';
  saveWeeklyMeta(exam.week,latest);
 }catch(e){}
 refreshWeeklySyncUi();
}
function refreshWeeklySyncUi(){
 const box=$('weeklySync');if(!box||!current)return;
 const meta=weeklyMeta(current.week,current.examDate)||{};const st=meta.status;
 const reason=st&&st.state==='NOT_STARTED'?'本机已交卷，但云端还没有记录（未同步）'
  :st&&st.state==='BELOW_THRESHOLD'?'云端已记录：有学科未达到每科 80%'
  :st&&st.state==='PASSED'?'云端已确认本周测评通过 ✅'
  :meta.state==='PAPER_NOT_PUBLISHED'?'正式卷未发布：成绩保留在本机，未上传云端'
  :meta.state==='SYNC_FAILED'?'上传失败，本机成绩已保留，可安全重试'
  :meta.state==='SYNCING'?'正在上传云端…':'正在查询云端状态…';
 box.textContent=(meta.error?'（'+meta.error+'）':'')+reason+(meta.syncedAt?' · 最近同步：'+new Date(meta.syncedAt).toLocaleString('zh-CN'):'');
 const bl=$('weeklyBestLine'),bn=$('weeklyBestNote');
 if(bl&&!viewAttempt&&!practice){
  const v=weeklyBestView(current.week,current.examDate);
  bl.textContent=bestLineText(v);
  if(bn){bn.textContent=bestNoteText(v);bn.style.color=v.passed?'#0b6b3a':'#a8560b'}
 }
}

function build(week,examDate){
 const bank=bankOfPaper(week),picked={};
 if(bank==='week4'){ids.forEach(id=>{picked[id]=WEEK4_QUESTIONS[id].map((_,i)=>({id,idx:i,bank:'week4'}))});}
 else if(bank==='week5'){ids.forEach(id=>{picked[id]=WEEK5_QUESTIONS[id].map((_,i)=>({id,idx:i,bank:'week5'}))});}
 else if(bank==='week3'){ids.forEach(id=>{picked[id]=WEEK3_QUESTIONS[id].map((_,i)=>({id,idx:i,bank:'week3'}))});}
 else if(bank==='week2'){
  ids.forEach(id=>{picked[id]=WEEK2_QUESTIONS[id].map((_,i)=>({id,idx:i,bank:'week2'}))});
 }else{
  const weekSeed=Number(week.replace(/-/g,''));
  ids.forEach((id,index)=>{const pool=QUESTIONS[id];const start=(weekSeed+index*3)%pool.length;picked[id]=Array.from({length:6},(_,i)=>({id,idx:(start+i*2)%pool.length}))});
 }
 const ordered=[];for(let r=0;r<6;r++)ids.forEach(id=>ordered.push(picked[id][r]));
 return {week,examDate:examDate||shToday(),attemptId:newAttemptId(),createdAt:new Date().toISOString(),questions:ordered,answers:{},finishedAt:null};
}
function open(){
 if(!officialAllowed()){home();return}
 openScreen('weeklyExam');
 const week=officialPaperWeek(),completed=localRoundOf(officialPaperWeek(),shToday()),canStart=officialAllowed();
 const published=officialExamOk(shToday(),week),legacy=!!(completed&&!completed.finishedAt);
 const roundNo=roundNoForExam(shToday()),dayText=monthDayText(shToday());
 $('weeklyActions').hidden=false;$('weeklyPlay').hidden=true;$('weeklyResult').hidden=true;
 $('weeklyIntro').textContent=!canStart
  ?'正式测评从11月22日起每周日开放。'
  :published
   ?(shToday()===OFFICIAL_FIRST_DATE?'第一周四科综合测评 · 11月22日补测（24题，每科6题）。':dayText+' · 第 '+roundNo+' 次正式周测：四科各6题，共24题。')
   :(dayText+' · 第 '+roundNo+' 次正式周测的正式卷尚未发布（12 月新卷待发布）。本周不出新卷，也不会用 11 月旧题顶替正式卷；下方可试做已发布旧卷，试做不计分、不上传云端。'+(legacy?' 本机未完成的复习轮次已保留，可继续做，成绩只存本机。':''));
 $('weeklyStart').hidden=!canStart||(!published&&!legacy);
 $('weeklyStart').textContent=!published?(legacy?'继续本机未完成的复习卷':'本周正式卷未发布'):(completed?(completed.finishedAt?'查看本周成绩':'继续本周测评'):'开始本周测评');
 $('weeklyPreview').textContent='🔎 试做 11月15日（第一周）';
 $('weeklyPreviewSecond').textContent='🔎 试做 11月22日（第二周）';
 $('weeklyPreviewThird').textContent='🔎 试做 11月29日（第三周）';
 if(canStart&&completed&&completed.finishedAt){current=completed;practice=false;renderResult()}
}
function enter(preview,requestedWeek){
 if(!preview&&!officialAllowed()){open();return}
 practice=preview;viewAttempt=null;const week=preview?(requestedWeek||THIRD_SUNDAY):officialPaperWeek();
 const stored=preview?null:localRoundOf(week,shToday());
 // 正式卷未发布时只允许继续本机已有的未完成轮次（保留 attempt_id/examDate），不允许新开一轮旧题。
 if(!preview&&!officialExamOk(shToday(),week)&&!stored){open();return}
 current=preview?build(week,shToday()):(stored||build(week,shToday()));
 if(!practice&&current){
  if(!current.examDate)current.examDate=shToday();
  if(!current.attemptId)current.attemptId=newAttemptId();
 }
 saveExam();$('weeklyActions').hidden=true;
 current.finishedAt?renderResult():render();
}
function question(i){const ref=current.questions[i],pool=ref.bank==='week4'?WEEK4_QUESTIONS:ref.bank==='week5'?WEEK5_QUESTIONS:ref.bank==='week3'?WEEK3_QUESTIONS:ref.bank==='week2'?WEEK2_QUESTIONS:QUESTIONS;return {ref,row:pool[ref.id][ref.idx]}}
function answeredCount(){return Object.keys(current.answers).length}
function revealWeeklyNext(){
 const btn=$('weeklyNext');if(!btn||btn.hidden)return;
 requestAnimationFrame(()=>{
  try{btn.scrollIntoView({block:'center',inline:'nearest',behavior:'smooth'})}
  catch(e){btn.scrollIntoView()}
 });
}
function render(){const n=answeredCount();if(n>=current.questions.length){finish();return}
 const {ref,row}=question(n);$('weeklyPlay').hidden=false;$('weeklyResult').hidden=true;
 $('weeklyProgress').textContent=examHeaderText(current.examDate)+' · 第 '+(n+1)+' / '+current.questions.length+' 题'+(practice?' · 家长试做':(officialExamOk(current.examDate,current.week)?' · 本周正式测评':' · 复习卷（正式卷未发布）'));
 $('weeklyBar').style.width=Math.round(n/current.questions.length*100)+'%';$('weeklySubject').textContent=SUBJECTS[ref.id]+' · 知识挑战';$('weeklyQuestion').textContent=row[0];
 $('weeklyFeedback').textContent='';$('weeklyNext').hidden=true;
 // 听音题：题干只显示任务指令（row[0]），点击喇叭只播放 row[4] 的英语录音，不显示待听单词/答案文本；
 // 选项不提供朗读按钮，避免任何选项语音泄露正确答案。常规题保持题干与选项可点击朗读。
 const listen=isListeningRow(row)?row[4].trim():'';
 $('weeklyListen').style.display='inline-block';
 $('weeklyListen').setAttribute('aria-label',listen?'播放英语录音':'朗读题目');
 $('weeklyListen').title=listen?'播放英语录音（不会显示或提交答案）':'朗读题目';
 $('weeklyListen').onclick=()=>{if(listen)speakOption(listen,'en');else speakPrompt(row[0],ref.id)};
 const order=[0,1,2].sort((a,b)=>((a+n*7+ref.idx*3+Number(current.week.replace(/-/g,'')))%3)-((b+n*7+ref.idx*3+Number(current.week.replace(/-/g,'')))%3));
 $('weeklyOptions').innerHTML='';
 order.forEach(choice=>{
 const text=row[1][choice],wrap=document.createElement('div');
 wrap.style.cssText='display:flex;align-items:stretch;gap:8px;min-width:0';
 const option=document.createElement('button');option.type='button';option.className='opt weekly-choice';option.dataset.choice=String(choice);
 option.style.cssText='flex:1;min-width:0;text-align:left;min-height:56px;border:2px solid #b7d8ef;background:#f5fbff;border-radius:14px;padding:12px 16px;font-size:18px;color:#174d78;white-space:normal';
 option.textContent=text;option.onclick=()=>answerQuestion(n,choice);wrap.appendChild(option);
 const voice=document.createElement('button');voice.type='button';voice.className='weekly-option-audio';
 voice.setAttribute('aria-label','朗读选项：'+text);voice.title='朗读这个选项（不会提交答案）';voice.textContent='🔊';
 voice.style.cssText='flex:0 0 52px;min-height:56px;border:2px solid #b7d8ef;background:#ecf8ff;border-radius:14px;font-size:22px;touch-action:manipulation';
 voice.onclick=()=>speakOption(text,ref.id);
 // 拼音认读测评要求独立辨音，选项不提供朗读提示；听音题所有选项一律不提供语音，避免选项语音泄露正确答案。
 const isPinyinRecognition=ref.id==='cn'&&/拼音|音节|声母|韵母|认读/.test(row[0]);
 if(!isPinyinRecognition&&!listen)wrap.appendChild(voice);
 $('weeklyOptions').appendChild(wrap);
});
 if(n>0)requestAnimationFrame(()=>{try{$('weeklyPlay').scrollIntoView({block:'start',inline:'nearest',behavior:'smooth'})}catch(e){$('weeklyPlay').scrollIntoView()}});
}
// Play mixed Chinese/English prompts in language-specific utterances.
// iOS Safari can make crackling/garbled sounds when the Mandarin voice reads English words.
function speakOption(message,id){
 if(window.V6Voice){window.V6Voice.speakOption(message,id);return}
 if(!('speechSynthesis' in window))return;
 const synth=window.speechSynthesis;
 synth.cancel();
 const input=String(message||'');
 const hasChinese=/[\u3400-\u9fff]/.test(input);
 // Preserve whole natural English sentences as one utterance, so "means" is pronounced normally.
 let parts;
 if(!hasChinese){parts=[{text:input,lang:id==='en'?'en-US':'zh-CN'}]}
 else{
  const english=/[A-Za-z]+(?:[ \t'-]+[A-Za-z]+)*/g;
  parts=[];let pos=0,match;
  while((match=english.exec(input))!==null){
   if(match.index>pos)parts.push({text:input.slice(pos,match.index),lang:'zh-CN'});
   parts.push({text:match[0],lang:'en-US'});
   pos=match.index+match[0].length;
  }
  if(pos<input.length)parts.push({text:input.slice(pos),lang:'zh-CN'});
 }
 parts.filter(p=>p.text.trim()).forEach(p=>{
  const u=new SpeechSynthesisUtterance(p.text);
  u.lang=p.lang;
  u.rate=p.lang==='en-US'?.75:.82;
  synth.speak(u);
 });
}
function isListeningRow(row){return Array.isArray(row)&&typeof row[4]==='string'&&row[4].trim()!==''}
function speakPrompt(message,id){speakOption(message,id)}
function answerQuestion(index,choice){if(current.answers[index])return;const {ref,row}=question(index),ok=choice===row[2];
 current.answers[index]={subject:ref.id,selected:choice,correct:ok,question:row[0],chosen:row[1][choice],answer:row[1][row[2]],explanation:row[3]};
 saveExam();$('weeklyOptions').querySelectorAll('.weekly-choice').forEach(b=>{b.disabled=true;if(Number(b.dataset.choice)===row[2])b.style.background='#e2f7e9';else if(Number(b.dataset.choice)===choice&&!ok)b.style.background='#fff0e9'});
 $('weeklyFeedback').textContent=(ok?'🌟 恭喜你回答正确！ ':'💡 这道题再记住：')+row[3];
 speakOption(ok?'恭喜你回答正确':'哦哦，正确答案是：'+row[1][row[2]],ref.id);
 $('weeklyNext').hidden=false;$('weeklyNext').textContent=index+1===24?'查看四科成绩':'下一题 →';revealWeeklyNext();
}
function finish(){if(current.finishedAt){renderResult();return}current.finishedAt=new Date().toISOString();saveExam();renderResult();if(!practice&&current&&current.attemptId)Promise.resolve(uploadWeeklyExam(current)).catch(()=>{})}
function renderResult(target){const exam=target||current;if(!exam)return;const live=exam===current;
 const ans=Object.values(exam.answers||{}),score=ans.filter(a=>a.correct).length;
 $('weeklyActions').hidden=true;$('weeklyPlay').hidden=true;$('weeklyResult').hidden=false;
 const el=$('weeklyResult');el.replaceChildren();
 const h=document.createElement('h2');h.textContent='🏆 '+(exam.examDate?examHeaderText(exam.examDate):exam.week)+' · '+(practice?'家长试做结果':'本周四科测评报告');el.appendChild(h);
 const p=document.createElement('p');p.style.fontSize='23px';p.style.fontWeight='900';p.textContent='本轮成绩：'+score+' / 24（'+Math.round(score/24*100)+'分）';el.appendChild(p);
 const info=document.createElement('p');info.style.cssText='margin:0 0 10px;color:#5b7891;font-size:14px;line-height:1.6';
 const nth=weeklyAttemptsOf(exam.week,exam.examDate).findIndex(a=>a.attemptId===exam.attemptId)+1;
 info.textContent=(nth>0?'第 '+nth+' 次挑战 · ':'')+'交卷时间：'+(exam.finishedAt?new Date(exam.finishedAt).toLocaleString('zh-CN'):'—')+(live?'':' · 历史成绩查看');
 el.appendChild(info);
 if(!live){const back=document.createElement('button');back.type='button';back.textContent='← 返回本轮成绩';
  back.style.cssText='margin:0 0 12px;padding:8px 14px;border:1px solid #9bc9e4;border-radius:12px;background:#fff;color:#174d78;font-weight:800';
  back.onclick=()=>{viewAttempt=null;renderResult(current)};el.appendChild(back);}
 if(live){
  const sync=document.createElement('div');sync.id='weeklySync';sync.style.cssText='padding:10px 12px;margin:8px 0 10px;border-radius:12px;background:#f4f9ff;color:#315b82;font-size:14px;line-height:1.6';sync.textContent='正在查询云端状态…';el.appendChild(sync);
 }
 if(live&&!practice&&current&&current.attemptId){
  const retry=document.createElement('button');retry.type='button';retry.textContent='↻ 重新同步成绩（可安全重试）';
  retry.style.cssText='margin:0 0 12px;padding:9px 14px;border:1px solid #9bc9e4;border-radius:12px;background:#fff;color:#174d78;font-weight:800';
  retry.onclick=()=>{Promise.resolve(uploadWeeklyExam(current)).catch(()=>{})};el.appendChild(retry);
 }
 if(!practice){
  const best=weeklyBestView(exam.week,exam.examDate);
  if(best.count>=1){
   const bl=document.createElement('p');bl.id='weeklyBestLine';bl.style.cssText='margin:8px 0 4px;padding:10px 12px;border-radius:12px;background:#eef9f1;color:#0b6b3a;font-size:15px;font-weight:800;line-height:1.7';
   bl.textContent=bestLineText(best);
   el.appendChild(bl);
   const st=document.createElement('p');st.id='weeklyBestNote';st.style.cssText='margin:0 0 12px;font-size:14px;font-weight:800;color:'+(best.passed?'#0b6b3a':'#a8560b');
   st.textContent=bestNoteText(best);
   el.appendChild(st);
  }
 }
 if(live&&!practice&&officialAllowed()){
  const again=document.createElement('button');again.type='button';again.id='weeklyRetry';again.textContent='🔄 再挑战一次';
  again.style.cssText='display:block;width:100%;margin:14px 0 8px;padding:16px;border:0;border-radius:16px;background:linear-gradient(#ffdb64,#ff9c28);box-shadow:0 5px 0 #c87920;color:#65380c;font-size:20px;font-weight:1000';
  again.onclick=()=>retryWeekly();
  el.appendChild(again);
  const tip=document.createElement('p');tip.style.cssText='margin:0 0 16px;color:#5b7891;font-size:13px;line-height:1.6';
  tip.textContent='重新开始本周 24 题，使用新的答卷编号；每次成绩都会保存，最终按四科最佳判定是否达标。';
  el.appendChild(tip);
 }
 if(!practice){
  const all=weeklyAttemptsOf(exam.week,exam.examDate);
  if(all.length>1){
   const hs=document.createElement('h3');hs.textContent='📋 本周挑战记录（'+all.length+' 次）';el.appendChild(hs);
   all.forEach((a,i)=>{
    const c=Object.values(a.answers||{}).filter(x=>x.correct).length;
    const row=document.createElement('div');row.style.cssText='display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid #e3f0f9';
    const lab=document.createElement('div');lab.style.cssText='flex:1;min-width:0;font-size:14px;color:#315b82;line-height:1.5';
    lab.textContent='第 '+(i+1)+' 次 · '+(a.finishedAt?new Date(a.finishedAt).toLocaleString('zh-CN'):'')+' · '+c+'/24';
    row.appendChild(lab);
    if(a.attemptId===exam.attemptId){const now=document.createElement('span');now.textContent='当前查看';now.style.cssText='color:#0b6b3a;font-size:13px;font-weight:800';row.appendChild(now)}
    else{const btn=document.createElement('button');btn.type='button';btn.textContent='查看';btn.style.cssText='padding:6px 12px;border:1px solid #9bc9e4;border-radius:10px;background:#fff;color:#174d78;font-weight:800';btn.onclick=()=>{viewAttempt=a;renderResult(a)};row.appendChild(btn)}
    el.appendChild(row);
   });
  }
 }
 if(!practice){
  // 2026-12-16 指令 7760575183：缺 examDate / 身份不一致的旧历史保留可查，不计入正式最佳。
  const amb=weeklyAmbiguousAttempts(exam.week,exam.examDate);
  if(amb.length){
   const wrap=document.createElement('div');wrap.id='weeklyLegacyNote';wrap.style.cssText='margin:10px 0;padding:9px 12px;border-radius:12px;background:#f6f8fa;color:#5b7891;font-size:13px;line-height:1.7';
   const t=document.createElement('div');t.textContent='旧记录（缺考试日期或身份不一致，仅保留可查，不计入本周最佳）：'+amb.length+' 条';wrap.appendChild(t);
   amb.forEach((a,i)=>{const c=Object.values(a.answers||{}).filter(x=>x&&x.correct).length;const row=document.createElement('div');row.textContent='旧记录 '+(i+1)+' · '+(a.finishedAt?new Date(a.finishedAt).toLocaleString('zh-CN'):'时间未知')+' · '+c+'/24';wrap.appendChild(row)});
   el.appendChild(wrap);
  }
 }
 ids.forEach(id=>{const a=ans.filter(x=>x.subject===id),c=a.filter(x=>x.correct).length;const line=document.createElement('p');line.textContent=SUBJECTS[id]+'：'+c+' / 6 · '+Math.round(c/6*100)+'%';el.appendChild(line)});
 const wrong=ans.filter(x=>!x.correct);const sub=document.createElement('h3');sub.textContent='错题回顾（'+wrong.length+'题）';el.appendChild(sub);
 if(!wrong.length){const p=document.createElement('p');p.textContent='全部答对！继续保持！';el.appendChild(p)}
 wrong.forEach((x,i)=>{const p=document.createElement('p');p.style.cssText='padding:12px;border-bottom:1px solid #d6eaf6;line-height:1.8';p.textContent=(i+1)+'. 【'+SUBJECTS[x.subject]+'】'+x.question+'  你选：'+x.chosen+'。正确：'+x.answer+'。'+x.explanation;el.appendChild(p)});
 const b=document.createElement('button');b.type='button';b.className='primary';b.textContent='返回学习台';b.onclick=()=>openScreen('home');el.appendChild(b);
 if(live&&!practice&&current&&current.attemptId)Promise.resolve(refreshWeeklyStatus(current)).catch(()=>{});
}
const secondPreview=document.createElement('button');secondPreview.id='weeklyPreviewSecond';secondPreview.type='button';secondPreview.style.cssText='margin:8px;padding:10px 14px;border:1px solid #9bc9e4;border-radius:12px;background:white;color:#174d78;font-weight:800';
$('weeklyPreview').insertAdjacentElement('afterend',secondPreview);
const thirdPreview=document.createElement('button');thirdPreview.id='weeklyPreviewThird';thirdPreview.type='button';thirdPreview.style.cssText=secondPreview.style.cssText;
secondPreview.insertAdjacentElement('afterend',thirdPreview);
$('weeklyStart').onclick=()=>enter(false);$('weeklyPreview').onclick=()=>enter(true,FIRST_SUNDAY);secondPreview.onclick=()=>enter(true,SECOND_SUNDAY);thirdPreview.onclick=()=>enter(true,THIRD_SUNDAY);$('weeklyBack').onclick=()=>{if(practice&&current)current=null;openScreen('home')};$('weeklyNext').onclick=()=>render();
const openAssessmentByDay=()=>{if(officialAllowed())open();else home()};
$('goAssessment').onclick=openAssessmentByDay;
const nav=document.querySelector('[data-tab="assessment"]');if(nav)nav.onclick=openAssessmentByDay;
// The official homepage loads an additional INLINE script *after* this file.
// That script overwrites element.onclick with the old baseline home() route.
// Capture the real user click before the legacy onclick (including the
// illustrated home hotzone and bottom nav) and route only on an eligible day.
document.addEventListener('click',function(event){
 if(!officialAllowed())return;
 const target=event.target&&event.target.closest&&event.target.closest(
  '#goAssessment,[data-tab="assessment"],[data-art-tab="assessment"]');
 if(!target)return;
 event.preventDefault();
 event.stopImmediatePropagation();
 open();
},true);
// Assessment Sundays are reserved for the four-subject weekly exam.
// The daily-two-subject classroom is visibly locked and cannot be entered
// through the homepage or its existing lesson buttons; never delete records.
function monthlyExamDay(){
 const d=new Date(),tomorrow=new Date(d.getFullYear(),d.getMonth(),d.getDate()+1,12);
 return tomorrow.getMonth()!==d.getMonth();
}
function assessmentDayLocked(){return officialAllowed()||monthlyExamDay()}
function weeklyLessonLockMessage(){
 return monthlyExamDay()&&!officialAllowed()
   ? '今天是月末测评日，两科学习已锁定。请进入「测评」完成月末测评；普通课程在非测评日继续。'
   : '今天是周日综合测评日，两科学习已锁定。请进入「测评」完成四科周测；普通课程在非测评日继续。';
}
function updateWeeklyLessonLock(){
 const button=$('goLearning');
 if(!button)return;
 const locked=assessmentDayLocked();
 button.setAttribute('aria-disabled',locked?'true':'false');
 button.title=locked?weeklyLessonLockMessage():'进入今日学习';
 if(locked)button.setAttribute('aria-label','🔒 今日两科学习已锁定，今天进行四科周测');
 else button.setAttribute('aria-label','进入今日学习');
// REWORK-03: month-end scheduling entry; the 80% weekly gate and best-of rule are untouched.
if (monthlyExamDay()) {
  var link = document.getElementById('v6-monthly-hub-link');
  if (!link) {
    link = document.createElement('a'); link.id = 'v6-monthly-hub-link';
    link.href = './monthly-assessment-hub.html'; link.textContent = '📝 月末四科测评';
    link.style.cssText = 'display:inline-block;margin-left:8px;padding:10px 12px;border-radius:12px;background:#e6f5ff;color:#176f9b;font-weight:700';
    (button.parentElement || document.body).appendChild(link);
  }
}
}
// Capture BEFORE legacy inline onclick runs and before lesson onclick handlers.
document.addEventListener('click',function(event){
 if(!assessmentDayLocked())return;
 const target=event.target&&event.target.closest&&event.target.closest(
  '#goLearning,#novLesson button,#novLesson a,#novCalendar button');
 if(!target)return;
 event.preventDefault();
 event.stopImmediatePropagation();
 alert(weeklyLessonLockMessage());
},true);
// Guard programmatic course-completion notifications as well, so completing
// a previously open iframe on Sunday cannot mark the locked daily subject.
if(typeof v6MarkSubject==='function'){
 const originalMarkSubject=v6MarkSubject;
 v6MarkSubject=function(day,name){
  if(assessmentDayLocked())return;
  return originalMarkSubject(day,name);
 };
}
updateWeeklyLessonLock();
window.addEventListener('pageshow',updateWeeklyLessonLock);
document.addEventListener('visibilitychange',function(){if(!document.hidden)updateWeeklyLessonLock()});
// 首页直接使用原有图片上的“进入测评”透明热区，不再覆盖额外入口贴片。

})();
