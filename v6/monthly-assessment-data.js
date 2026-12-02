/* REWORK-03 / P0-2 — 2026-11 四科月测题库（隔离候选分支）
 * 语/数/科题目为本次授权新创作，逐题标注真实课程日、课次、知识点与解析；
 * 依据 v6/november-subject-schedule.js、v6/chinese-classroom.js、
 * v6/math-calendar-preview.html、v6/science-classroom.html、v6/chinese-daily-questions.js。
 * 英语沿用 V6 现有 v6/english-monthly-assessment.html（20题/100分），不复制、不改写。
 * 月测通过阈值 V6 未定义 => passGate 留空；80% 日闸门与周测取最佳规则不改。
 */
window.V6_MONTHLY_DATA = {
  version: 'rework03-20261202',
  month: '2026-11',
  pointsPerQuestion: 5,
  maxScore: 100,
  passGate: undefined,
  schedule: './november-subject-schedule.js',
  subjects: {
    cn: {
      name: '语文', id: 'cn', status: 'AUTHORED_FROM_REAL_COURSE',
      sources: ['v6/chinese-classroom.js','v6/chinese-daily-questions.js','v6/november-subject-schedule.js'],
      questions: [
        {day:2,lesson:1,point:'蒸发',q:'《消失的小水滴》里，窗台碟子的水到下午变少，主要因为什么？',choices:['一部分水蒸发进入空气','被云直接搬走','水变成了石头'],answer:0,explain:'故事中爸爸解释：太阳让一部分水变成看不见的水蒸气进入空气。'},
        {day:2,lesson:1,point:'凝结',q:'水蒸气升到高空遇冷后，会怎样？',choices:['变成铁块','凝结成小水滴','立刻消失'],answer:1,explain:'遇冷时水蒸气凝结成小水滴，这是云形成的关键一步。'},
        {day:2,lesson:1,point:'云的形成',q:'许多小水滴聚在一起，会形成什么？',choices:['云','饼干','树叶'],answer:0,explain:'课文中写到：许多小水滴聚在一起，就形成了云。'},
        {day:4,lesson:2,point:'信息素/合作',q:'《蚂蚁为什么排队？》中，蚂蚁靠什么告诉同伴食物在哪里？',choices:['沿路留下特殊气味','大声唱歌','画地图'],answer:0,explain:'蚂蚁留下信息素，同伴顺着气味找到食物，体现合作。'},
        {day:4,lesson:2,point:'合作',q:'蚂蚁们一起把饼干屑搬回蚁巢，说明蚂蚁会怎样？',choices:['只会独行','互相合作','不会交流'],answer:1,explain:'课文结论：有些蚂蚁能用信息素与同伴合作搬运食物。'},
        {day:6,lesson:3,point:'光照方向',q:'《会变长的影子》里，影子的长短变化与什么有关？',choices:['衣服颜色','光照方向','脚步声音'],answer:1,explain:'太阳位置变化使光照方向变化，影子的方向和长短也随之变化。'},
        {day:6,lesson:3,point:'观察方法',q:'想弄清楚影子一天的变化，最好的办法是？',choices:['只早上看一次','在不同时间比较','闭上眼睛猜'],answer:1,explain:'在不同时间观察并比较，才能发现影子随光照变化的规律。'},
        {day:7,lesson:4,point:'借阅规则',q:'《一本书的旅行》里，为什么要按时归还图书馆的书？',choices:['让别人也能借阅','因为书会消失','只能读一次'],answer:0,explain:'管理员说其他孩子也要借这本书，归还才能让知识传给下一个读者。'},
        {day:7,lesson:4,point:'爱护图书',q:'借来的书应该怎样对待？',choices:['轻拿轻放并爱护','随意涂画','撕掉书页'],answer:0,explain:'课文强调小心保护书页，读完再还回去。'},
        {day:9,lesson:5,point:'种子萌发条件',q:'《种子里的秘密》中，绿豆发芽通常需要什么？',choices:['适当的水、空气和温度','完全干燥','不透气的水底'],answer:0,explain:'湿润纸巾里的绿豆发芽，干燥盒子里的没有，说明需要水、空气和适宜温度。'},
        {day:9,lesson:5,point:'观察记录',q:'绿豆种子最初冒出来的部分是什么？',choices:['小根','花朵','果实'],answer:0,explain:'课文描述豆子裂开后先冒出一条小根。'},
        {day:11,lesson:6,point:'磁铁与材料',q:'《磁铁侦探社》里，普通磁铁可以吸住哪样物品？',choices:['铁钉','木筷','纸片'],answer:0,explain:'普通磁铁能吸引铁等一些材料；木筷和纸片通常不能被吸住。'},
        {day:11,lesson:6,point:'材料分类',q:'磁铁能够吸住所有金属吗？',choices:['一定能','不能','只吸黄金'],answer:1,explain:'课文实验：铝箔没有被磁铁吸住，说明不是所有金属都能被吸引。'},
        {day:13,lesson:7,point:'价格与剩余',q:'《超市里的小侦探》中，十元钱买两个三元苹果，还剩多少钱？',choices:['四元','六元','八元'],answer:0,explain:'10 - 3×2 = 4；两个苹果共六元。'},
        {day:13,lesson:7,point:'核对与质量',q:'安安结账前检查水果有没有碰伤，这是为了什么？',choices:['确认质量','让价格变高','多花钱'],answer:0,explain:'课文强调结账前检查水果质量。'},
        {day:11,lesson:6,point:'复韵母 ai',q:'“来 lái”中的韵母是哪一个？',choices:['ai','ao','eng'],answer:0,explain:'来 lái 由声母 l 和韵母 ai 组成。'},
        {day:6,lesson:3,point:'复韵母 ao',q:'“桃 táo”中能听到哪个复韵母？',choices:['ai','ao','ong'],answer:1,explain:'桃 táo 的韵母是 ao。'},
        {day:4,lesson:2,point:'古诗《画》',q:'“春去花还在”写到了哪个季节？',choices:['春天','冬天','秋天'],answer:0,explain:'诗句写春天过去后花仍然在，是《画》中的句子。'},
        {day:4,lesson:2,point:'古诗《画》',q:'哪一句写出“人来了，鸟也不害怕”？',choices:['人来鸟不惊','春去花还在','远看山有色'],answer:0,explain:'“人来鸟不惊”正对应题干描述。'},
        {day:2,lesson:1,point:'水循环顺序',q:'故事里水的变化顺序正确的是？',choices:['蒸发→凝结→降落','降落→蒸发→凝结','凝结→蒸发→降落'],answer:0,explain:'水先蒸发成水蒸气，遇冷凝结成小水滴，云中水滴长大后再降落。'}
      ]
    },
    ma: {
      name: '数学', id: 'ma', status: 'AUTHORED_FROM_REAL_COURSE',
      sources: ['v6/math-calendar-preview.html','v6/november-subject-schedule.js'],
      questions: [
        {day:2,lesson:1,point:'20以内加法摸底',q:'8 + 7 = ?',choices:['14','15','16'],answer:1,explain:'8+7=15，可用凑十法：8+2=10，再加5。'},
        {day:3,lesson:2,point:'凑十法入门',q:'计算 9 + 6 时，先把 6 分成哪两个数来凑十？',choices:['1 和 5','2 和 4','3 和 3'],answer:0,explain:'9 差 1 到 10，所以把 6 分成 1 和 5；9+1=10，10+5=15。'},
        {day:3,lesson:2,point:'十格填满10',q:'十格板已经放了 8 个，再放几个正好填满 10？',choices:['1','2','3'],answer:1,explain:'10-8=2。'},
        {day:5,lesson:3,point:'凑十法进阶',q:'7 + 5 = ?',choices:['11','12','13'],answer:1,explain:'7+3=10，剩下2，所以是12。'},
        {day:6,lesson:4,point:'20以内减法摸底',q:'14 - 6 = ?',choices:['7','8','9'],answer:1,explain:'14-4=10，再减2得8。'},
        {day:9,lesson:5,point:'破十法',q:'用破十法算 13 - 8：10 - 8 = 2，再加 3 得多少？',choices:['4','5','6'],answer:1,explain:'破十法：13 分成 10 和 3，10-8=2，2+3=5。'},
        {day:9,lesson:5,point:'数的分合',q:'10 可以分成 7 和几？',choices:['2','3','4'],answer:1,explain:'7+3=10，所以分成 7 和 3。'},
        {day:10,lesson:6,point:'平十法',q:'用平十法算 15 - 7：先减 5 得 10，再减 2 得多少？',choices:['7','8','9'],answer:1,explain:'15-5=10，10-2=8。'},
        {day:12,lesson:7,point:'三种十法综合',q:'12 - 4 = ?',choices:['7','8','9'],answer:1,explain:'12-2=10，10-2=8。'},
        {day:13,lesson:8,point:'20以内混合加减',q:'6 + 7 - 5 = ?',choices:['7','8','9'],answer:1,explain:'6+7=13，13-5=8。'},
        {day:16,lesson:9,point:'看图列式/应用题条件',q:'盒里有 9 支铅笔，拿走 4 支，还剩几支？',choices:['4','5','13'],answer:1,explain:'9-4=5。求剩余要用总数减去掉的部分。'},
        {day:16,lesson:9,point:'应用题条件',q:'求“两部分合起来一共多少”，需要知道什么？',choices:['两部分的数量','其中一部分的颜色','当天的天气'],answer:0,explain:'求一共要把两部分数量相加。'},
        {day:17,lesson:10,point:'几个几个数',q:'3 组，每组 2 个方块，一共多少个？',choices:['5','6','8'],answer:1,explain:'2+2+2=6，也就是 3 个 2。'},
        {day:19,lesson:11,point:'相同数量的几组',q:'4 组，每组 5 颗糖，一共多少颗？',choices:['9','15','20'],answer:2,explain:'5+5+5+5=20。'},
        {day:20,lesson:12,point:'认识乘法',q:'2 × 3 表示下面哪个算式？',choices:['2 + 3','3 + 3','2 + 2 + 2 + 2'],answer:1,explain:'2×3 可表示 2 个 3 相加，即 3+3=6。'},
        {day:23,lesson:13,point:'2和5的乘法启蒙/模拟购物',q:'一辆玩具车 5 元，买 2 辆一共要多少钱？',choices:['7 元','10 元','12 元'],answer:1,explain:'5×2=10 元。'},
        {day:24,lesson:14,point:'加减与乘法复习',q:'5 + 5 + 5 = 5 × 几？',choices:['2','3','4'],answer:1,explain:'3 个 5 相加就是 5×3。'},
        {day:26,lesson:15,point:'4×4图形数独/排除法',q:'4×4 图形数独每行每列四种图形各一次。某行已有 ○ △ □，还缺哪一个？',choices:['○','△','☆'],answer:2,explain:'用排除法去掉已有的 ○△□，剩下 ☆。'},
        {day:27,lesson:16,point:'4×4数字数独/找规律',q:'一行要填 1、2、3、4 各一次，已有 1、2、3，空格应填？',choices:['1','4','5'],answer:1,explain:'缺少的数字是 4。'},
        {day:30,lesson:17,point:'立体方块计数',q:'前排放 3 个方块，后排放 2 个方块，没有隐藏方块，一共几个？',choices:['4','5','6'],answer:1,explain:'3+2=5；计数时按层数清，避免重复或漏数。'}
      ]
    },
    sc: {
      name: '科学', id: 'sc', status: 'AUTHORED_FROM_REAL_COURSE',
      sources: ['v6/science-classroom.html','v6/science-course-quiz.js','v6/november-subject-schedule.js'],
      questions: [
        {day:1,lesson:1,point:'蒸发',q:'《水的旅行》中，湿衣服晒干后水主要去了哪里？',choices:['变成水蒸气进入空气','变成沙子','钻进衣架'],answer:0,explain:'水蒸发成为通常看不见的水蒸气进入空气。'},
        {day:1,lesson:1,point:'凝结',q:'冷杯子外壁的小水珠主要来自哪里？',choices:['杯子里漏出来','空气中的水蒸气遇冷','杯子自己长出来'],answer:1,explain:'空气中的水蒸气遇到冷杯壁凝结成小水珠。'},
        {day:5,lesson:2,point:'种子萌发条件',q:'《种子的秘密》中，种子发芽通常需要什么？',choices:['适量的水、空气和温度','玩具车','彩色纸'],answer:0,explain:'课文结论：多数种子萌发需要适当的水、空气和温度。'},
        {day:5,lesson:2,point:'观察植物',q:'种子先长出的部分常常是什么？',choices:['根','花','果实'],answer:0,explain:'种子萌发时通常先长出根。'},
        {day:5,lesson:2,point:'记录方法',q:'怎样记录种子的生长变化？',choices:['每天画图并标日期','只看一天','一直摇动盒子'],answer:0,explain:'连续记录才能比较变化。'},
        {day:8,lesson:3,point:'影子与光',q:'《影子的侦探》中，影子通常出现在物体的哪一侧？',choices:['背着光的一侧','光源正前方','物体内部'],answer:0,explain:'光沿直线传播，不透明物体挡住光后，影子在背光侧。'},
        {day:8,lesson:3,point:'光源距离',q:'手电筒靠近玩具时，影子可能怎样？',choices:['变大','一定消失','变成彩虹'],answer:0,explain:'光源靠近物体，投射的影子通常会变大。'},
        {day:12,lesson:4,point:'声音与振动',q:'《声音的旅行》中，拨动橡皮筋发声时它在做什么？',choices:['振动','发光','融化'],answer:0,explain:'物体振动产生声音；停止振动声音也会停止。'},
        {day:12,lesson:4,point:'声音传播',q:'声音可以通过下面哪一项传播？',choices:['空气','真空','影子'],answer:0,explain:'声音可通过空气、水和固体传播，不能在真空中传播。'},
        {day:12,lesson:4,point:'保护听力',q:'保护耳朵的好习惯是？',choices:['远离过大音量','经常掏耳朵','贴着喇叭听'],answer:0,explain:'避免过大音量是保护听力的基本做法。'},
        {day:15,lesson:5,point:'磁铁吸引材料',q:'《磁铁小实验》中，哪样物品通常能被磁铁吸住？',choices:['铁回形针','木筷','橡皮'],answer:0,explain:'普通磁铁能吸引铁制物品。'},
        {day:15,lesson:5,point:'磁极',q:'两个磁铁相同的磁极靠近时会怎样？',choices:['互相排斥','一定吸住','变成塑料'],answer:0,explain:'同名磁极相互排斥，异名磁极相互吸引。'},
        {day:19,lesson:6,point:'天气测量',q:'《天气观察站》中，测量气温用什么工具？',choices:['温度计','尺子','天平'],answer:0,explain:'温度计用于测量气温。'},
        {day:19,lesson:6,point:'连续观察',q:'想比较三天天气，最好怎样做？',choices:['每天同一时间记录','只在下雨时看','凭印象猜'],answer:0,explain:'同一时间记录才能公平比较。'},
        {day:22,lesson:7,point:'漂浮与形状',q:'《漂浮与下沉》中，橡皮泥捏成小船后可能怎样？',choices:['比球形更容易浮起','一定沉底','变成气体'],answer:0,explain:'改变形状可以排开更多水，橡皮泥小船更容易浮。'},
        {day:22,lesson:7,point:'实验安全与记录',q:'观察物体浮沉时应该怎样做？',choices:['逐个放入水中并记录','一次全倒进去','用手在水下推'],answer:0,explain:'逐个测试并记录结果，才能比较。'},
        {day:26,lesson:8,point:'昆虫特征',q:'《昆虫与小动物》中，蝴蝶通常有几条腿？',choices:['4 条','6 条','8 条'],answer:1,explain:'昆虫通常有 6 条腿，身体分 3 部分。'},
        {day:26,lesson:8,point:'昆虫辨识',q:'蜘蛛是不是昆虫？',choices:['是','不是','有时是'],answer:1,explain:'蜘蛛有 8 条腿，不是昆虫。'},
        {day:29,lesson:9,point:'科学态度',q:'《小小科学家挑战》中，实验结果与预测不同时应该怎样？',choices:['记录并重新思考','改数据迎合预测','不再实验'],answer:0,explain:'尊重记录、修正想法，是科学探究的重要习惯。'},
        {day:29,lesson:9,point:'控制变量',q:'想知道光对植物的影响，应尽量保持什么？',choices:['除光照外其他条件相似','所有条件都不同','只看一盆'],answer:0,explain:'控制变量才能把差异归因于光照。'}
      ]
    },
    en: {
      name: '英语', id: 'en', status: 'EXISTING_V6_PAPER',
      paper: './english-monthly-assessment.html',
      sources: ['v6/english-monthly-assessment.html'],
      questions: 20, maxScore: 100, passGate: undefined,
      note: '沿用 V6 现有英语月测，逐题元数据与成绩键 v6-english-monthly-exam-v1 不变。'
    }
  }
};
