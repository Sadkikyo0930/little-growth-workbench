/* RESUME-09-A / P0-2 — 英语指定日真实题目（隔离候选）
 * 来源逐题标注：v6/english-daily-phonics.js lessons[lesson-1]（真实 17 课拼读），
 * 课次映射：v6/november-subject-schedule.js 排课中英语 lesson N 对应的 day。
 * 目的：英语指定日不再仅把月测 URL 加 learningDay 参数冒充；用真实按日课程内容作答。
 * 不改 V6 现有英语月测题库与成绩键；不写生产。
 */
window.V6_ENGLISH_DAY_BANK = {
  version: 'resume09-20261203', month: '2026-11',
  source: 'v6/english-daily-phonics.js + v6/november-subject-schedule.js',
  days: {
    '1': {lesson:1, source:'v6/english-daily-phonics.js#lesson-1', questions:[
      {day:1,lesson:1,point:'拼读块识别',q:'Which word has the “at” chunk?',choices:["sun", "red", "cat"],answer:2,explain:'常见韵尾 at，换开头也能拼读'},
      {day:1,lesson:1,point:'拼读块拼读',q:'Read the chunk: at',choices:["AT", "zz", "qq"],answer:0,explain:'Lesson 1 真实拼读块：at。常见韵尾 at，换开头也能拼读'},
      {day:1,lesson:1,point:'迁移拼读',q:'Which word starts with the same sound family as at?',choices:["apple", "pat", "zebra"],answer:1,explain:'pat 是第 1 课的迁移词。'}
    ]},
    '3': {lesson:2, source:'v6/english-daily-phonics.js#lesson-2', questions:[
      {day:3,lesson:2,point:'拼读块识别',q:'Which word has the “an” chunk?',choices:["cat", "sun", "man"],answer:2,explain:'an 常出现在很多短单词结尾'},
      {day:3,lesson:2,point:'拼读块拼读',q:'Read the chunk: an',choices:["AN", "zz", "qq"],answer:0,explain:'Lesson 2 真实拼读块：an。an 常出现在很多短单词结尾'},
      {day:3,lesson:2,point:'迁移拼读',q:'Which word starts with the same sound family as an?',choices:["apple", "can", "zebra"],answer:1,explain:'can 是第 2 课的迁移词。'}
    ]},
    '4': {lesson:3, source:'v6/english-daily-phonics.js#lesson-3', questions:[
      {day:4,lesson:3,point:'拼读块识别',q:'Which word has the “ag” chunk?',choices:["cat", "sun", "bag"],answer:2,explain:'看见 ag，尝试拼读新单词'},
      {day:4,lesson:3,point:'拼读块拼读',q:'Read the chunk: ag',choices:["AG", "zz", "qq"],answer:0,explain:'Lesson 3 真实拼读块：ag。看见 ag，尝试拼读新单词'},
      {day:4,lesson:3,point:'迁移拼读',q:'Which word starts with the same sound family as ag?',choices:["apple", "rag", "zebra"],answer:1,explain:'rag 是第 3 课的迁移词。'}
    ]},
    '7': {lesson:4, source:'v6/english-daily-phonics.js#lesson-4', questions:[
      {day:7,lesson:4,point:'拼读块识别',q:'Which word has the “ing” chunk?',choices:["cat", "sun", "sing"],answer:2,explain:'ing 是一个常见拼读块，注意 ng 的鼻音'},
      {day:7,lesson:4,point:'拼读块拼读',q:'Read the chunk: ing',choices:["ING", "zz", "qq"],answer:0,explain:'Lesson 4 真实拼读块：ing。ing 是一个常见拼读块，注意 ng 的鼻音'},
      {day:7,lesson:4,point:'迁移拼读',q:'Which word starts with the same sound family as ing?',choices:["apple", "wing", "zebra"],answer:1,explain:'wing 是第 4 课的迁移词。'}
    ]},
    '8': {lesson:5, source:'v6/english-daily-phonics.js#lesson-5', questions:[
      {day:8,lesson:5,point:'拼读块识别',q:'Which word has the “ing” chunk?',choices:["cat", "sun", "king"],answer:2,explain:'复习 ing，试读没有练过的新词'},
      {day:8,lesson:5,point:'拼读块拼读',q:'Read the chunk: ing',choices:["ING", "zz", "qq"],answer:0,explain:'Lesson 5 真实拼读块：ing。复习 ing，试读没有练过的新词'},
      {day:8,lesson:5,point:'迁移拼读',q:'Which word starts with the same sound family as ing?',choices:["apple", "bring", "zebra"],answer:1,explain:'bring 是第 5 课的迁移词。'}
    ]},
    '10': {lesson:6, source:'v6/english-daily-phonics.js#lesson-6', questions:[
      {day:10,lesson:6,point:'拼读块识别',q:'Which word has the “ight” chunk?',choices:["cat", "sun", "night"],answer:2,explain:'igh 常读长元音，后面接 t'},
      {day:10,lesson:6,point:'拼读块拼读',q:'Read the chunk: ight',choices:["IGHT", "zz", "qq"],answer:0,explain:'Lesson 6 真实拼读块：ight。igh 常读长元音，后面接 t'},
      {day:10,lesson:6,point:'迁移拼读',q:'Which word starts with the same sound family as ight?',choices:["apple", "sight", "zebra"],answer:1,explain:'sight 是第 6 课的迁移词。'}
    ]},
    '11': {lesson:7, source:'v6/english-daily-phonics.js#lesson-7', questions:[
      {day:11,lesson:7,point:'拼读块识别',q:'Which word has the “ight” chunk?',choices:["cat", "sun", "light"],answer:2,explain:'复习 ight，先自己读再听确认'},
      {day:11,lesson:7,point:'拼读块拼读',q:'Read the chunk: ight',choices:["IGHT", "zz", "qq"],answer:0,explain:'Lesson 7 真实拼读块：ight。复习 ight，先自己读再听确认'},
      {day:11,lesson:7,point:'迁移拼读',q:'Which word starts with the same sound family as ight?',choices:["apple", "might", "zebra"],answer:1,explain:'might 是第 7 课的迁移词。'}
    ]},
    '14': {lesson:8, source:'v6/english-daily-phonics.js#lesson-8', questions:[
      {day:14,lesson:8,point:'拼读块识别',q:'Which word has the “ake” chunk?',choices:["cat", "sun", "make"],answer:2,explain:'a_e 常形成长元音 /eɪ/'},
      {day:14,lesson:8,point:'拼读块拼读',q:'Read the chunk: ake',choices:["AKE", "zz", "qq"],answer:0,explain:'Lesson 8 真实拼读块：ake。a_e 常形成长元音 /eɪ/'},
      {day:14,lesson:8,point:'迁移拼读',q:'Which word starts with the same sound family as ake?',choices:["apple", "bake", "zebra"],answer:1,explain:'bake 是第 8 课的迁移词。'}
    ]},
    '15': {lesson:9, source:'v6/english-daily-phonics.js#lesson-9', questions:[
      {day:15,lesson:9,point:'拼读块识别',q:'Which word has the “sh” chunk?',choices:["cat", "sun", "ship"],answer:2,explain:'sh 两个字母常对应一个声音'},
      {day:15,lesson:9,point:'拼读块拼读',q:'Read the chunk: sh',choices:["SH", "zz", "qq"],answer:0,explain:'Lesson 9 真实拼读块：sh。sh 两个字母常对应一个声音'},
      {day:15,lesson:9,point:'迁移拼读',q:'Which word starts with the same sound family as sh?',choices:["apple", "wish", "zebra"],answer:1,explain:'wish 是第 9 课的迁移词。'}
    ]},
    '17': {lesson:10, source:'v6/english-daily-phonics.js#lesson-10', questions:[
      {day:17,lesson:10,point:'拼读块识别',q:'Which word has the “th” chunk?',choices:["cat", "sun", "thin"],answer:2,explain:'先学清音 th；this 的 th 是另一种读音'},
      {day:17,lesson:10,point:'拼读块拼读',q:'Read the chunk: th',choices:["TH", "zz", "qq"],answer:0,explain:'Lesson 10 真实拼读块：th。先学清音 th；this 的 th 是另一种读音'},
      {day:17,lesson:10,point:'迁移拼读',q:'Which word starts with the same sound family as th?',choices:["apple", "moth", "zebra"],answer:1,explain:'moth 是第 10 课的迁移词。'}
    ]},
    '18': {lesson:11, source:'v6/english-daily-phonics.js#lesson-11', questions:[
      {day:18,lesson:11,point:'拼读块识别',q:'Which word has the “sh” chunk?',choices:["cat", "sun", "shell"],answer:2,explain:'复习 sh，并与 th 区分'},
      {day:18,lesson:11,point:'拼读块拼读',q:'Read the chunk: sh',choices:["SH", "zz", "qq"],answer:0,explain:'Lesson 11 真实拼读块：sh。复习 sh，并与 th 区分'},
      {day:18,lesson:11,point:'迁移拼读',q:'Which word starts with the same sound family as sh?',choices:["apple", "shop", "zebra"],answer:1,explain:'shop 是第 11 课的迁移词。'}
    ]},
    '21': {lesson:12, source:'v6/english-daily-phonics.js#lesson-12', questions:[
      {day:21,lesson:12,point:'拼读块识别',q:'Which word has the “ing” chunk?',choices:["cat", "sun", "sing"],answer:2,explain:'组合复习：ing 与 ight'},
      {day:21,lesson:12,point:'拼读块拼读',q:'Read the chunk: ing',choices:["ING", "zz", "qq"],answer:0,explain:'Lesson 12 真实拼读块：ing。组合复习：ing 与 ight'},
      {day:21,lesson:12,point:'迁移拼读',q:'Which word starts with the same sound family as ing?',choices:["apple", "bring", "zebra"],answer:1,explain:'bring 是第 12 课的迁移词。'}
    ]},
    '22': {lesson:13, source:'v6/english-daily-phonics.js#lesson-13', questions:[
      {day:22,lesson:13,point:'拼读块识别',q:'Which word has the “ake” chunk?',choices:["cat", "sun", "make"],answer:2,explain:'组合复习：ake 与 ight'},
      {day:22,lesson:13,point:'拼读块拼读',q:'Read the chunk: ake',choices:["AKE", "zz", "qq"],answer:0,explain:'Lesson 13 真实拼读块：ake。组合复习：ake 与 ight'},
      {day:22,lesson:13,point:'迁移拼读',q:'Which word starts with the same sound family as ake?',choices:["apple", "rake", "zebra"],answer:1,explain:'rake 是第 13 课的迁移词。'}
    ]},
    '24': {lesson:14, source:'v6/english-daily-phonics.js#lesson-14', questions:[
      {day:24,lesson:14,point:'拼读块识别',q:'Which word has the “at” chunk?',choices:["sun", "red", "cat"],answer:2,explain:'混合拼读练习：at、an、ag'},
      {day:24,lesson:14,point:'拼读块拼读',q:'Read the chunk: at',choices:["AT", "zz", "qq"],answer:0,explain:'Lesson 14 真实拼读块：at。混合拼读练习：at、an、ag'},
      {day:24,lesson:14,point:'迁移拼读',q:'Which word starts with the same sound family as at?',choices:["apple", "pat", "zebra"],answer:1,explain:'pat 是第 14 课的迁移词。'}
    ]},
    '25': {lesson:15, source:'v6/english-daily-phonics.js#lesson-15', questions:[
      {day:25,lesson:15,point:'拼读块识别',q:'Which word has the “an” chunk?',choices:["cat", "sun", "man"],answer:2,explain:'混合拼读练习，先读后听'},
      {day:25,lesson:15,point:'拼读块拼读',q:'Read the chunk: an',choices:["AN", "zz", "qq"],answer:0,explain:'Lesson 15 真实拼读块：an。混合拼读练习，先读后听'},
      {day:25,lesson:15,point:'迁移拼读',q:'Which word starts with the same sound family as an?',choices:["apple", "ran", "zebra"],answer:1,explain:'ran 是第 15 课的迁移词。'}
    ]},
    '28': {lesson:16, source:'v6/english-daily-phonics.js#lesson-16', questions:[
      {day:28,lesson:16,point:'拼读块识别',q:'Which word has the “ight” chunk?',choices:["cat", "sun", "night"],answer:2,explain:'复习易混淆字母组合'},
      {day:28,lesson:16,point:'拼读块拼读',q:'Read the chunk: ight',choices:["IGHT", "zz", "qq"],answer:0,explain:'Lesson 16 真实拼读块：ight。复习易混淆字母组合'},
      {day:28,lesson:16,point:'迁移拼读',q:'Which word starts with the same sound family as ight?',choices:["apple", "sight", "zebra"],answer:1,explain:'sight 是第 16 课的迁移词。'}
    ]},
    '29': {lesson:17, source:'v6/english-daily-phonics.js#lesson-17', questions:[
      {day:29,lesson:17,point:'拼读块识别',q:'Which word has the “sh” chunk?',choices:["cat", "sun", "ship"],answer:2,explain:'本月拼读小测：听、辨、迁移'},
      {day:29,lesson:17,point:'拼读块拼读',q:'Read the chunk: sh',choices:["SH", "zz", "qq"],answer:0,explain:'Lesson 17 真实拼读块：sh。本月拼读小测：听、辨、迁移'},
      {day:29,lesson:17,point:'迁移拼读',q:'Which word starts with the same sound family as sh?',choices:["apple", "shell", "zebra"],answer:1,explain:'shell 是第 17 课的迁移词。'}
    ]},
  }
};
