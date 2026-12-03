/* RESUME-09-C / P0-2 — 英语指定日真实课程题（隔离候选）
 * 来源：v6/english-daily-phonics.js 真实 17 课（chunk/例词/迁移词/讲解）+ 真实排课 lesson↔day；
 * 组合音 audioKey 来自真实 v6/english-phonics-audio.js（engine 播放），无 key 时用语音朗读。
 * 题型为真实课程三步：听音辨块 / 听词辨块 / 迁移拼读；干扰项为其它真实拼读块（不同字母组合），
 * 选项按 day 确定性洗牌，答案位置不固定（修复旧版固定 2/0/1、仅大小写辨识、无听音的阻断）。
 * 题量 6 题/日（复用 V6 周测每科 6 题既有题量），80% 达标线不变（需答对 5/6）。
 * 不写 v6-english-monthly-exam-v1（与补课/月测分离冲突），交卷走独立补课记录。
 */
window.V6_ENGLISH_DAY_BANK = {
  version: 'resume09c-20261203', month: '2026-11',
  source: 'v6/english-daily-phonics.js + v6/november-subject-schedule.js + v6/english-phonics-audio.js',
  days: {
 "1": {
  "lesson": 1,
  "source": "v6/english-daily-phonics.js#lesson-1",
  "questions": [
   {
    "day": 1,
    "lesson": 1,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /at/",
    "audioKey": "at",
    "choices": [
     "at",
     "an",
     "ag"
    ],
    "answer": 0,
    "explain": "Lesson 1 真实拼读块 at。常见韵尾 at，换开头也能拼读",
    "source": "v6/english-daily-phonics.js#lesson-1"
   },
   {
    "day": 1,
    "lesson": 1,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /at/ 组合的例词",
    "listen": "cat",
    "audioKey": null,
    "choices": [
     "man",
     "cat",
     "fan"
    ],
    "answer": 1,
    "explain": "例词 cat 来自 Lesson 1，包含真实拼读块 at。",
    "source": "v6/english-daily-phonics.js#lesson-1"
   },
   {
    "day": 1,
    "lesson": 1,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 1 的迁移词",
    "listen": "pat",
    "audioKey": null,
    "choices": [
     "rag",
     "can",
     "pat"
    ],
    "answer": 2,
    "explain": "pat 是 Lesson 1 的迁移词。常见韵尾 at，换开头也能拼读",
    "source": "v6/english-daily-phonics.js#lesson-1"
   },
   {
    "day": 1,
    "lesson": 1,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /at/ 组合的例词",
    "listen": "hat",
    "audioKey": null,
    "choices": [
     "man",
     "fan",
     "hat"
    ],
    "answer": 2,
    "explain": "例词 hat 来自 Lesson 1，包含真实拼读块 at。",
    "source": "v6/english-daily-phonics.js#lesson-1"
   },
   {
    "day": 1,
    "lesson": 1,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /at/ 组合的例词",
    "listen": "bat",
    "audioKey": null,
    "choices": [
     "bat",
     "fan",
     "man"
    ],
    "answer": 0,
    "explain": "例词 bat 来自 Lesson 1，包含真实拼读块 at。",
    "source": "v6/english-daily-phonics.js#lesson-1"
   },
   {
    "day": 1,
    "lesson": 1,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /at/？",
    "listen": "组合音 /at/",
    "audioKey": "at",
    "choices": [
     "an",
     "ag",
     "at"
    ],
    "answer": 2,
    "explain": "拼读块 at 出自 Lesson 1。常见韵尾 at，换开头也能拼读",
    "source": "v6/english-daily-phonics.js#lesson-1"
   }
  ]
 },
 "3": {
  "lesson": 2,
  "source": "v6/english-daily-phonics.js#lesson-2",
  "questions": [
   {
    "day": 3,
    "lesson": 2,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /an/",
    "audioKey": "an",
    "choices": [
     "at",
     "an",
     "ag"
    ],
    "answer": 1,
    "explain": "Lesson 2 真实拼读块 an。an 常出现在很多短单词结尾",
    "source": "v6/english-daily-phonics.js#lesson-2"
   },
   {
    "day": 3,
    "lesson": 2,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /an/ 组合的例词",
    "listen": "man",
    "audioKey": null,
    "choices": [
     "man",
     "cat",
     "hat"
    ],
    "answer": 0,
    "explain": "例词 man 来自 Lesson 2，包含真实拼读块 an。",
    "source": "v6/english-daily-phonics.js#lesson-2"
   },
   {
    "day": 3,
    "lesson": 2,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 2 的迁移词",
    "listen": "can",
    "audioKey": null,
    "choices": [
     "pat",
     "rag",
     "can"
    ],
    "answer": 2,
    "explain": "can 是 Lesson 2 的迁移词。an 常出现在很多短单词结尾",
    "source": "v6/english-daily-phonics.js#lesson-2"
   },
   {
    "day": 3,
    "lesson": 2,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /an/ 组合的例词",
    "listen": "fan",
    "audioKey": null,
    "choices": [
     "hat",
     "cat",
     "fan"
    ],
    "answer": 2,
    "explain": "例词 fan 来自 Lesson 2，包含真实拼读块 an。",
    "source": "v6/english-daily-phonics.js#lesson-2"
   },
   {
    "day": 3,
    "lesson": 2,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /an/ 组合的例词",
    "listen": "pan",
    "audioKey": null,
    "choices": [
     "hat",
     "pan",
     "cat"
    ],
    "answer": 1,
    "explain": "例词 pan 来自 Lesson 2，包含真实拼读块 an。",
    "source": "v6/english-daily-phonics.js#lesson-2"
   },
   {
    "day": 3,
    "lesson": 2,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /an/？",
    "listen": "组合音 /an/",
    "audioKey": "an",
    "choices": [
     "ag",
     "at",
     "an"
    ],
    "answer": 2,
    "explain": "拼读块 an 出自 Lesson 2。an 常出现在很多短单词结尾",
    "source": "v6/english-daily-phonics.js#lesson-2"
   }
  ]
 },
 "4": {
  "lesson": 3,
  "source": "v6/english-daily-phonics.js#lesson-3",
  "questions": [
   {
    "day": 4,
    "lesson": 3,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /ag/",
    "audioKey": "ag",
    "choices": [
     "an",
     "ag",
     "at"
    ],
    "answer": 1,
    "explain": "Lesson 3 真实拼读块 ag。看见 ag，尝试拼读新单词",
    "source": "v6/english-daily-phonics.js#lesson-3"
   },
   {
    "day": 4,
    "lesson": 3,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ag/ 组合的例词",
    "listen": "bag",
    "audioKey": null,
    "choices": [
     "bag",
     "hat",
     "cat"
    ],
    "answer": 0,
    "explain": "例词 bag 来自 Lesson 3，包含真实拼读块 ag。",
    "source": "v6/english-daily-phonics.js#lesson-3"
   },
   {
    "day": 4,
    "lesson": 3,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 3 的迁移词",
    "listen": "rag",
    "audioKey": null,
    "choices": [
     "pat",
     "rag",
     "can"
    ],
    "answer": 1,
    "explain": "rag 是 Lesson 3 的迁移词。看见 ag，尝试拼读新单词",
    "source": "v6/english-daily-phonics.js#lesson-3"
   },
   {
    "day": 4,
    "lesson": 3,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ag/ 组合的例词",
    "listen": "tag",
    "audioKey": null,
    "choices": [
     "tag",
     "cat",
     "hat"
    ],
    "answer": 0,
    "explain": "例词 tag 来自 Lesson 3，包含真实拼读块 ag。",
    "source": "v6/english-daily-phonics.js#lesson-3"
   },
   {
    "day": 4,
    "lesson": 3,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ag/ 组合的例词",
    "listen": "flag",
    "audioKey": null,
    "choices": [
     "cat",
     "hat",
     "flag"
    ],
    "answer": 2,
    "explain": "例词 flag 来自 Lesson 3，包含真实拼读块 ag。",
    "source": "v6/english-daily-phonics.js#lesson-3"
   },
   {
    "day": 4,
    "lesson": 3,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /ag/？",
    "listen": "组合音 /ag/",
    "audioKey": "ag",
    "choices": [
     "an",
     "ag",
     "at"
    ],
    "answer": 1,
    "explain": "拼读块 ag 出自 Lesson 3。看见 ag，尝试拼读新单词",
    "source": "v6/english-daily-phonics.js#lesson-3"
   }
  ]
 },
 "7": {
  "lesson": 4,
  "source": "v6/english-daily-phonics.js#lesson-4",
  "questions": [
   {
    "day": 7,
    "lesson": 4,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /ing/",
    "audioKey": "ing",
    "choices": [
     "at",
     "ing",
     "an"
    ],
    "answer": 1,
    "explain": "Lesson 4 真实拼读块 ing。ing 是一个常见拼读块，注意 ng 的鼻音",
    "source": "v6/english-daily-phonics.js#lesson-4"
   },
   {
    "day": 7,
    "lesson": 4,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ing/ 组合的例词",
    "listen": "sing",
    "audioKey": null,
    "choices": [
     "hat",
     "cat",
     "sing"
    ],
    "answer": 2,
    "explain": "例词 sing 来自 Lesson 4，包含真实拼读块 ing。",
    "source": "v6/english-daily-phonics.js#lesson-4"
   },
   {
    "day": 7,
    "lesson": 4,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 4 的迁移词",
    "listen": "wing",
    "audioKey": null,
    "choices": [
     "pat",
     "can",
     "wing"
    ],
    "answer": 2,
    "explain": "wing 是 Lesson 4 的迁移词。ing 是一个常见拼读块，注意 ng 的鼻音",
    "source": "v6/english-daily-phonics.js#lesson-4"
   },
   {
    "day": 7,
    "lesson": 4,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ing/ 组合的例词",
    "listen": "ring",
    "audioKey": null,
    "choices": [
     "ring",
     "hat",
     "cat"
    ],
    "answer": 0,
    "explain": "例词 ring 来自 Lesson 4，包含真实拼读块 ing。",
    "source": "v6/english-daily-phonics.js#lesson-4"
   },
   {
    "day": 7,
    "lesson": 4,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ing/ 组合的例词",
    "listen": "king",
    "audioKey": null,
    "choices": [
     "hat",
     "king",
     "cat"
    ],
    "answer": 1,
    "explain": "例词 king 来自 Lesson 4，包含真实拼读块 ing。",
    "source": "v6/english-daily-phonics.js#lesson-4"
   },
   {
    "day": 7,
    "lesson": 4,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /ing/？",
    "listen": "组合音 /ing/",
    "audioKey": "ing",
    "choices": [
     "an",
     "at",
     "ing"
    ],
    "answer": 2,
    "explain": "拼读块 ing 出自 Lesson 4。ing 是一个常见拼读块，注意 ng 的鼻音",
    "source": "v6/english-daily-phonics.js#lesson-4"
   }
  ]
 },
 "8": {
  "lesson": 5,
  "source": "v6/english-daily-phonics.js#lesson-5",
  "questions": [
   {
    "day": 8,
    "lesson": 5,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /ing/",
    "audioKey": "ing",
    "choices": [
     "an",
     "ing",
     "at"
    ],
    "answer": 1,
    "explain": "Lesson 5 真实拼读块 ing。复习 ing，试读没有练过的新词",
    "source": "v6/english-daily-phonics.js#lesson-5"
   },
   {
    "day": 8,
    "lesson": 5,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ing/ 组合的例词",
    "listen": "king",
    "audioKey": null,
    "choices": [
     "king",
     "hat",
     "cat"
    ],
    "answer": 0,
    "explain": "例词 king 来自 Lesson 5，包含真实拼读块 ing。",
    "source": "v6/english-daily-phonics.js#lesson-5"
   },
   {
    "day": 8,
    "lesson": 5,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 5 的迁移词",
    "listen": "bring",
    "audioKey": null,
    "choices": [
     "pat",
     "bring",
     "can"
    ],
    "answer": 1,
    "explain": "bring 是 Lesson 5 的迁移词。复习 ing，试读没有练过的新词",
    "source": "v6/english-daily-phonics.js#lesson-5"
   },
   {
    "day": 8,
    "lesson": 5,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ing/ 组合的例词",
    "listen": "sing",
    "audioKey": null,
    "choices": [
     "sing",
     "cat",
     "hat"
    ],
    "answer": 0,
    "explain": "例词 sing 来自 Lesson 5，包含真实拼读块 ing。",
    "source": "v6/english-daily-phonics.js#lesson-5"
   },
   {
    "day": 8,
    "lesson": 5,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ing/ 组合的例词",
    "listen": "ring",
    "audioKey": null,
    "choices": [
     "cat",
     "hat",
     "ring"
    ],
    "answer": 2,
    "explain": "例词 ring 来自 Lesson 5，包含真实拼读块 ing。",
    "source": "v6/english-daily-phonics.js#lesson-5"
   },
   {
    "day": 8,
    "lesson": 5,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /ing/？",
    "listen": "组合音 /ing/",
    "audioKey": "ing",
    "choices": [
     "an",
     "ing",
     "at"
    ],
    "answer": 1,
    "explain": "拼读块 ing 出自 Lesson 5。复习 ing，试读没有练过的新词",
    "source": "v6/english-daily-phonics.js#lesson-5"
   }
  ]
 },
 "10": {
  "lesson": 6,
  "source": "v6/english-daily-phonics.js#lesson-6",
  "questions": [
   {
    "day": 10,
    "lesson": 6,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /ight/",
    "audioKey": "ight",
    "choices": [
     "ight",
     "an",
     "at"
    ],
    "answer": 0,
    "explain": "Lesson 6 真实拼读块 ight。igh 常读长元音，后面接 t",
    "source": "v6/english-daily-phonics.js#lesson-6"
   },
   {
    "day": 10,
    "lesson": 6,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ight/ 组合的例词",
    "listen": "night",
    "audioKey": null,
    "choices": [
     "cat",
     "night",
     "hat"
    ],
    "answer": 1,
    "explain": "例词 night 来自 Lesson 6，包含真实拼读块 ight。",
    "source": "v6/english-daily-phonics.js#lesson-6"
   },
   {
    "day": 10,
    "lesson": 6,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 6 的迁移词",
    "listen": "sight",
    "audioKey": null,
    "choices": [
     "sight",
     "pat",
     "can"
    ],
    "answer": 0,
    "explain": "sight 是 Lesson 6 的迁移词。igh 常读长元音，后面接 t",
    "source": "v6/english-daily-phonics.js#lesson-6"
   },
   {
    "day": 10,
    "lesson": 6,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ight/ 组合的例词",
    "listen": "light",
    "audioKey": null,
    "choices": [
     "cat",
     "hat",
     "light"
    ],
    "answer": 2,
    "explain": "例词 light 来自 Lesson 6，包含真实拼读块 ight。",
    "source": "v6/english-daily-phonics.js#lesson-6"
   },
   {
    "day": 10,
    "lesson": 6,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ight/ 组合的例词",
    "listen": "bright",
    "audioKey": null,
    "choices": [
     "hat",
     "cat",
     "bright"
    ],
    "answer": 2,
    "explain": "例词 bright 来自 Lesson 6，包含真实拼读块 ight。",
    "source": "v6/english-daily-phonics.js#lesson-6"
   },
   {
    "day": 10,
    "lesson": 6,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /ight/？",
    "listen": "组合音 /ight/",
    "audioKey": "ight",
    "choices": [
     "ight",
     "an",
     "at"
    ],
    "answer": 0,
    "explain": "拼读块 ight 出自 Lesson 6。igh 常读长元音，后面接 t",
    "source": "v6/english-daily-phonics.js#lesson-6"
   }
  ]
 },
 "11": {
  "lesson": 7,
  "source": "v6/english-daily-phonics.js#lesson-7",
  "questions": [
   {
    "day": 11,
    "lesson": 7,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /ight/",
    "audioKey": "ight",
    "choices": [
     "an",
     "at",
     "ight"
    ],
    "answer": 2,
    "explain": "Lesson 7 真实拼读块 ight。复习 ight，先自己读再听确认",
    "source": "v6/english-daily-phonics.js#lesson-7"
   },
   {
    "day": 11,
    "lesson": 7,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ight/ 组合的例词",
    "listen": "light",
    "audioKey": null,
    "choices": [
     "cat",
     "hat",
     "light"
    ],
    "answer": 2,
    "explain": "例词 light 来自 Lesson 7，包含真实拼读块 ight。",
    "source": "v6/english-daily-phonics.js#lesson-7"
   },
   {
    "day": 11,
    "lesson": 7,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 7 的迁移词",
    "listen": "might",
    "audioKey": null,
    "choices": [
     "might",
     "can",
     "pat"
    ],
    "answer": 0,
    "explain": "might 是 Lesson 7 的迁移词。复习 ight，先自己读再听确认",
    "source": "v6/english-daily-phonics.js#lesson-7"
   },
   {
    "day": 11,
    "lesson": 7,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ight/ 组合的例词",
    "listen": "night",
    "audioKey": null,
    "choices": [
     "hat",
     "night",
     "cat"
    ],
    "answer": 1,
    "explain": "例词 night 来自 Lesson 7，包含真实拼读块 ight。",
    "source": "v6/english-daily-phonics.js#lesson-7"
   },
   {
    "day": 11,
    "lesson": 7,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ight/ 组合的例词",
    "listen": "bright",
    "audioKey": null,
    "choices": [
     "bright",
     "cat",
     "hat"
    ],
    "answer": 0,
    "explain": "例词 bright 来自 Lesson 7，包含真实拼读块 ight。",
    "source": "v6/english-daily-phonics.js#lesson-7"
   },
   {
    "day": 11,
    "lesson": 7,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /ight/？",
    "listen": "组合音 /ight/",
    "audioKey": "ight",
    "choices": [
     "ight",
     "at",
     "an"
    ],
    "answer": 0,
    "explain": "拼读块 ight 出自 Lesson 7。复习 ight，先自己读再听确认",
    "source": "v6/english-daily-phonics.js#lesson-7"
   }
  ]
 },
 "14": {
  "lesson": 8,
  "source": "v6/english-daily-phonics.js#lesson-8",
  "questions": [
   {
    "day": 14,
    "lesson": 8,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /ake/",
    "audioKey": "ake",
    "choices": [
     "ake",
     "an",
     "at"
    ],
    "answer": 0,
    "explain": "Lesson 8 真实拼读块 ake。a_e 常形成长元音 /eɪ/",
    "source": "v6/english-daily-phonics.js#lesson-8"
   },
   {
    "day": 14,
    "lesson": 8,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ake/ 组合的例词",
    "listen": "make",
    "audioKey": null,
    "choices": [
     "cat",
     "make",
     "hat"
    ],
    "answer": 1,
    "explain": "例词 make 来自 Lesson 8，包含真实拼读块 ake。",
    "source": "v6/english-daily-phonics.js#lesson-8"
   },
   {
    "day": 14,
    "lesson": 8,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 8 的迁移词",
    "listen": "bake",
    "audioKey": null,
    "choices": [
     "bake",
     "pat",
     "can"
    ],
    "answer": 0,
    "explain": "bake 是 Lesson 8 的迁移词。a_e 常形成长元音 /eɪ/",
    "source": "v6/english-daily-phonics.js#lesson-8"
   },
   {
    "day": 14,
    "lesson": 8,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ake/ 组合的例词",
    "listen": "cake",
    "audioKey": null,
    "choices": [
     "cat",
     "hat",
     "cake"
    ],
    "answer": 2,
    "explain": "例词 cake 来自 Lesson 8，包含真实拼读块 ake。",
    "source": "v6/english-daily-phonics.js#lesson-8"
   },
   {
    "day": 14,
    "lesson": 8,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ake/ 组合的例词",
    "listen": "lake",
    "audioKey": null,
    "choices": [
     "hat",
     "cat",
     "lake"
    ],
    "answer": 2,
    "explain": "例词 lake 来自 Lesson 8，包含真实拼读块 ake。",
    "source": "v6/english-daily-phonics.js#lesson-8"
   },
   {
    "day": 14,
    "lesson": 8,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /ake/？",
    "listen": "组合音 /ake/",
    "audioKey": "ake",
    "choices": [
     "ake",
     "an",
     "at"
    ],
    "answer": 0,
    "explain": "拼读块 ake 出自 Lesson 8。a_e 常形成长元音 /eɪ/",
    "source": "v6/english-daily-phonics.js#lesson-8"
   }
  ]
 },
 "15": {
  "lesson": 9,
  "source": "v6/english-daily-phonics.js#lesson-9",
  "questions": [
   {
    "day": 15,
    "lesson": 9,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /sh/",
    "audioKey": null,
    "choices": [
     "an",
     "at",
     "sh"
    ],
    "answer": 2,
    "explain": "Lesson 9 真实拼读块 sh。sh 两个字母常对应一个声音",
    "source": "v6/english-daily-phonics.js#lesson-9"
   },
   {
    "day": 15,
    "lesson": 9,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /sh/ 组合的例词",
    "listen": "ship",
    "audioKey": null,
    "choices": [
     "hat",
     "ship",
     "cat"
    ],
    "answer": 1,
    "explain": "例词 ship 来自 Lesson 9，包含真实拼读块 sh。",
    "source": "v6/english-daily-phonics.js#lesson-9"
   },
   {
    "day": 15,
    "lesson": 9,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 9 的迁移词",
    "listen": "wish",
    "audioKey": null,
    "choices": [
     "wish",
     "can",
     "pat"
    ],
    "answer": 0,
    "explain": "wish 是 Lesson 9 的迁移词。sh 两个字母常对应一个声音",
    "source": "v6/english-daily-phonics.js#lesson-9"
   },
   {
    "day": 15,
    "lesson": 9,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /sh/ 组合的例词",
    "listen": "shop",
    "audioKey": null,
    "choices": [
     "cat",
     "shop",
     "hat"
    ],
    "answer": 1,
    "explain": "例词 shop 来自 Lesson 9，包含真实拼读块 sh。",
    "source": "v6/english-daily-phonics.js#lesson-9"
   },
   {
    "day": 15,
    "lesson": 9,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /sh/ 组合的例词",
    "listen": "fish",
    "audioKey": null,
    "choices": [
     "fish",
     "cat",
     "hat"
    ],
    "answer": 0,
    "explain": "例词 fish 来自 Lesson 9，包含真实拼读块 sh。",
    "source": "v6/english-daily-phonics.js#lesson-9"
   },
   {
    "day": 15,
    "lesson": 9,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /sh/？",
    "listen": "组合音 /sh/",
    "audioKey": null,
    "choices": [
     "sh",
     "at",
     "an"
    ],
    "answer": 0,
    "explain": "拼读块 sh 出自 Lesson 9。sh 两个字母常对应一个声音",
    "source": "v6/english-daily-phonics.js#lesson-9"
   }
  ]
 },
 "17": {
  "lesson": 10,
  "source": "v6/english-daily-phonics.js#lesson-10",
  "questions": [
   {
    "day": 17,
    "lesson": 10,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /th/",
    "audioKey": null,
    "choices": [
     "at",
     "an",
     "th"
    ],
    "answer": 2,
    "explain": "Lesson 10 真实拼读块 th。先学清音 th；this 的 th 是另一种读音",
    "source": "v6/english-daily-phonics.js#lesson-10"
   },
   {
    "day": 17,
    "lesson": 10,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /th/ 组合的例词",
    "listen": "thin",
    "audioKey": null,
    "choices": [
     "thin",
     "hat",
     "cat"
    ],
    "answer": 0,
    "explain": "例词 thin 来自 Lesson 10，包含真实拼读块 th。",
    "source": "v6/english-daily-phonics.js#lesson-10"
   },
   {
    "day": 17,
    "lesson": 10,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 10 的迁移词",
    "listen": "moth",
    "audioKey": null,
    "choices": [
     "can",
     "moth",
     "pat"
    ],
    "answer": 1,
    "explain": "moth 是 Lesson 10 的迁移词。先学清音 th；this 的 th 是另一种读音",
    "source": "v6/english-daily-phonics.js#lesson-10"
   },
   {
    "day": 17,
    "lesson": 10,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /th/ 组合的例词",
    "listen": "three",
    "audioKey": null,
    "choices": [
     "three",
     "cat",
     "hat"
    ],
    "answer": 0,
    "explain": "例词 three 来自 Lesson 10，包含真实拼读块 th。",
    "source": "v6/english-daily-phonics.js#lesson-10"
   },
   {
    "day": 17,
    "lesson": 10,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /th/ 组合的例词",
    "listen": "bath",
    "audioKey": null,
    "choices": [
     "cat",
     "bath",
     "hat"
    ],
    "answer": 1,
    "explain": "例词 bath 来自 Lesson 10，包含真实拼读块 th。",
    "source": "v6/english-daily-phonics.js#lesson-10"
   },
   {
    "day": 17,
    "lesson": 10,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /th/？",
    "listen": "组合音 /th/",
    "audioKey": null,
    "choices": [
     "at",
     "th",
     "an"
    ],
    "answer": 1,
    "explain": "拼读块 th 出自 Lesson 10。先学清音 th；this 的 th 是另一种读音",
    "source": "v6/english-daily-phonics.js#lesson-10"
   }
  ]
 },
 "18": {
  "lesson": 11,
  "source": "v6/english-daily-phonics.js#lesson-11",
  "questions": [
   {
    "day": 18,
    "lesson": 11,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /sh/",
    "audioKey": null,
    "choices": [
     "at",
     "sh",
     "an"
    ],
    "answer": 1,
    "explain": "Lesson 11 真实拼读块 sh。复习 sh，并与 th 区分",
    "source": "v6/english-daily-phonics.js#lesson-11"
   },
   {
    "day": 18,
    "lesson": 11,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /sh/ 组合的例词",
    "listen": "shell",
    "audioKey": null,
    "choices": [
     "shell",
     "cat",
     "hat"
    ],
    "answer": 0,
    "explain": "例词 shell 来自 Lesson 11，包含真实拼读块 sh。",
    "source": "v6/english-daily-phonics.js#lesson-11"
   },
   {
    "day": 18,
    "lesson": 11,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 11 的迁移词",
    "listen": "shop",
    "audioKey": null,
    "choices": [
     "pat",
     "can",
     "shop"
    ],
    "answer": 2,
    "explain": "shop 是 Lesson 11 的迁移词。复习 sh，并与 th 区分",
    "source": "v6/english-daily-phonics.js#lesson-11"
   },
   {
    "day": 18,
    "lesson": 11,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /sh/ 组合的例词",
    "listen": "ship",
    "audioKey": null,
    "choices": [
     "hat",
     "cat",
     "ship"
    ],
    "answer": 2,
    "explain": "例词 ship 来自 Lesson 11，包含真实拼读块 sh。",
    "source": "v6/english-daily-phonics.js#lesson-11"
   },
   {
    "day": 18,
    "lesson": 11,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /sh/ 组合的例词",
    "listen": "wish",
    "audioKey": null,
    "choices": [
     "hat",
     "wish",
     "cat"
    ],
    "answer": 1,
    "explain": "例词 wish 来自 Lesson 11，包含真实拼读块 sh。",
    "source": "v6/english-daily-phonics.js#lesson-11"
   },
   {
    "day": 18,
    "lesson": 11,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /sh/？",
    "listen": "组合音 /sh/",
    "audioKey": null,
    "choices": [
     "an",
     "at",
     "sh"
    ],
    "answer": 2,
    "explain": "拼读块 sh 出自 Lesson 11。复习 sh，并与 th 区分",
    "source": "v6/english-daily-phonics.js#lesson-11"
   }
  ]
 },
 "21": {
  "lesson": 12,
  "source": "v6/english-daily-phonics.js#lesson-12",
  "questions": [
   {
    "day": 21,
    "lesson": 12,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /ing/",
    "audioKey": "ing",
    "choices": [
     "at",
     "an",
     "ing"
    ],
    "answer": 2,
    "explain": "Lesson 12 真实拼读块 ing。组合复习：ing 与 ight",
    "source": "v6/english-daily-phonics.js#lesson-12"
   },
   {
    "day": 21,
    "lesson": 12,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ing/ 组合的例词",
    "listen": "sing",
    "audioKey": null,
    "choices": [
     "sing",
     "hat",
     "cat"
    ],
    "answer": 0,
    "explain": "例词 sing 来自 Lesson 12，包含真实拼读块 ing。",
    "source": "v6/english-daily-phonics.js#lesson-12"
   },
   {
    "day": 21,
    "lesson": 12,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 12 的迁移词",
    "listen": "bring",
    "audioKey": null,
    "choices": [
     "can",
     "bring",
     "pat"
    ],
    "answer": 1,
    "explain": "bring 是 Lesson 12 的迁移词。组合复习：ing 与 ight",
    "source": "v6/english-daily-phonics.js#lesson-12"
   },
   {
    "day": 21,
    "lesson": 12,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ing/ 组合的例词",
    "listen": "ring",
    "audioKey": null,
    "choices": [
     "ring",
     "cat",
     "hat"
    ],
    "answer": 0,
    "explain": "例词 ring 来自 Lesson 12，包含真实拼读块 ing。",
    "source": "v6/english-daily-phonics.js#lesson-12"
   },
   {
    "day": 21,
    "lesson": 12,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ing/ 组合的例词",
    "listen": "wing",
    "audioKey": null,
    "choices": [
     "cat",
     "wing",
     "hat"
    ],
    "answer": 1,
    "explain": "例词 wing 来自 Lesson 12，包含真实拼读块 ing。",
    "source": "v6/english-daily-phonics.js#lesson-12"
   },
   {
    "day": 21,
    "lesson": 12,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /ing/？",
    "listen": "组合音 /ing/",
    "audioKey": "ing",
    "choices": [
     "at",
     "ing",
     "an"
    ],
    "answer": 1,
    "explain": "拼读块 ing 出自 Lesson 12。组合复习：ing 与 ight",
    "source": "v6/english-daily-phonics.js#lesson-12"
   }
  ]
 },
 "22": {
  "lesson": 13,
  "source": "v6/english-daily-phonics.js#lesson-13",
  "questions": [
   {
    "day": 22,
    "lesson": 13,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /ake/",
    "audioKey": "ake",
    "choices": [
     "at",
     "ake",
     "an"
    ],
    "answer": 1,
    "explain": "Lesson 13 真实拼读块 ake。组合复习：ake 与 ight",
    "source": "v6/english-daily-phonics.js#lesson-13"
   },
   {
    "day": 22,
    "lesson": 13,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ake/ 组合的例词",
    "listen": "make",
    "audioKey": null,
    "choices": [
     "hat",
     "cat",
     "make"
    ],
    "answer": 2,
    "explain": "例词 make 来自 Lesson 13，包含真实拼读块 ake。",
    "source": "v6/english-daily-phonics.js#lesson-13"
   },
   {
    "day": 22,
    "lesson": 13,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 13 的迁移词",
    "listen": "rake",
    "audioKey": null,
    "choices": [
     "pat",
     "can",
     "rake"
    ],
    "answer": 2,
    "explain": "rake 是 Lesson 13 的迁移词。组合复习：ake 与 ight",
    "source": "v6/english-daily-phonics.js#lesson-13"
   },
   {
    "day": 22,
    "lesson": 13,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ake/ 组合的例词",
    "listen": "cake",
    "audioKey": null,
    "choices": [
     "cake",
     "hat",
     "cat"
    ],
    "answer": 0,
    "explain": "例词 cake 来自 Lesson 13，包含真实拼读块 ake。",
    "source": "v6/english-daily-phonics.js#lesson-13"
   },
   {
    "day": 22,
    "lesson": 13,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ake/ 组合的例词",
    "listen": "lake",
    "audioKey": null,
    "choices": [
     "hat",
     "lake",
     "cat"
    ],
    "answer": 1,
    "explain": "例词 lake 来自 Lesson 13，包含真实拼读块 ake。",
    "source": "v6/english-daily-phonics.js#lesson-13"
   },
   {
    "day": 22,
    "lesson": 13,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /ake/？",
    "listen": "组合音 /ake/",
    "audioKey": "ake",
    "choices": [
     "an",
     "at",
     "ake"
    ],
    "answer": 2,
    "explain": "拼读块 ake 出自 Lesson 13。组合复习：ake 与 ight",
    "source": "v6/english-daily-phonics.js#lesson-13"
   }
  ]
 },
 "24": {
  "lesson": 14,
  "source": "v6/english-daily-phonics.js#lesson-14",
  "questions": [
   {
    "day": 24,
    "lesson": 14,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /at/",
    "audioKey": "at",
    "choices": [
     "at",
     "an",
     "ag"
    ],
    "answer": 0,
    "explain": "Lesson 14 真实拼读块 at。混合拼读练习：at、an、ag",
    "source": "v6/english-daily-phonics.js#lesson-14"
   },
   {
    "day": 24,
    "lesson": 14,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /at/ 组合的例词",
    "listen": "cat",
    "audioKey": null,
    "choices": [
     "man",
     "fan",
     "cat"
    ],
    "answer": 2,
    "explain": "例词 cat 来自 Lesson 14，包含真实拼读块 at。",
    "source": "v6/english-daily-phonics.js#lesson-14"
   },
   {
    "day": 24,
    "lesson": 14,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 14 的迁移词",
    "listen": "pat",
    "audioKey": null,
    "choices": [
     "rag",
     "can",
     "pat"
    ],
    "answer": 2,
    "explain": "pat 是 Lesson 14 的迁移词。混合拼读练习：at、an、ag",
    "source": "v6/english-daily-phonics.js#lesson-14"
   },
   {
    "day": 24,
    "lesson": 14,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /at/ 组合的例词",
    "listen": "hat",
    "audioKey": null,
    "choices": [
     "fan",
     "hat",
     "man"
    ],
    "answer": 1,
    "explain": "例词 hat 来自 Lesson 14，包含真实拼读块 at。",
    "source": "v6/english-daily-phonics.js#lesson-14"
   },
   {
    "day": 24,
    "lesson": 14,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /at/ 组合的例词",
    "listen": "bat",
    "audioKey": null,
    "choices": [
     "bat",
     "fan",
     "man"
    ],
    "answer": 0,
    "explain": "例词 bat 来自 Lesson 14，包含真实拼读块 at。",
    "source": "v6/english-daily-phonics.js#lesson-14"
   },
   {
    "day": 24,
    "lesson": 14,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /at/？",
    "listen": "组合音 /at/",
    "audioKey": "at",
    "choices": [
     "an",
     "ag",
     "at"
    ],
    "answer": 2,
    "explain": "拼读块 at 出自 Lesson 14。混合拼读练习：at、an、ag",
    "source": "v6/english-daily-phonics.js#lesson-14"
   }
  ]
 },
 "25": {
  "lesson": 15,
  "source": "v6/english-daily-phonics.js#lesson-15",
  "questions": [
   {
    "day": 25,
    "lesson": 15,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /an/",
    "audioKey": "an",
    "choices": [
     "an",
     "ag",
     "at"
    ],
    "answer": 0,
    "explain": "Lesson 15 真实拼读块 an。混合拼读练习，先读后听",
    "source": "v6/english-daily-phonics.js#lesson-15"
   },
   {
    "day": 25,
    "lesson": 15,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /an/ 组合的例词",
    "listen": "man",
    "audioKey": null,
    "choices": [
     "cat",
     "man",
     "hat"
    ],
    "answer": 1,
    "explain": "例词 man 来自 Lesson 15，包含真实拼读块 an。",
    "source": "v6/english-daily-phonics.js#lesson-15"
   },
   {
    "day": 25,
    "lesson": 15,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 15 的迁移词",
    "listen": "ran",
    "audioKey": null,
    "choices": [
     "ran",
     "pat",
     "rag"
    ],
    "answer": 0,
    "explain": "ran 是 Lesson 15 的迁移词。混合拼读练习，先读后听",
    "source": "v6/english-daily-phonics.js#lesson-15"
   },
   {
    "day": 25,
    "lesson": 15,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /an/ 组合的例词",
    "listen": "fan",
    "audioKey": null,
    "choices": [
     "cat",
     "hat",
     "fan"
    ],
    "answer": 2,
    "explain": "例词 fan 来自 Lesson 15，包含真实拼读块 an。",
    "source": "v6/english-daily-phonics.js#lesson-15"
   },
   {
    "day": 25,
    "lesson": 15,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /an/ 组合的例词",
    "listen": "pan",
    "audioKey": null,
    "choices": [
     "hat",
     "cat",
     "pan"
    ],
    "answer": 2,
    "explain": "例词 pan 来自 Lesson 15，包含真实拼读块 an。",
    "source": "v6/english-daily-phonics.js#lesson-15"
   },
   {
    "day": 25,
    "lesson": 15,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /an/？",
    "listen": "组合音 /an/",
    "audioKey": "an",
    "choices": [
     "an",
     "ag",
     "at"
    ],
    "answer": 0,
    "explain": "拼读块 an 出自 Lesson 15。混合拼读练习，先读后听",
    "source": "v6/english-daily-phonics.js#lesson-15"
   }
  ]
 },
 "28": {
  "lesson": 16,
  "source": "v6/english-daily-phonics.js#lesson-16",
  "questions": [
   {
    "day": 28,
    "lesson": 16,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /ight/",
    "audioKey": "ight",
    "choices": [
     "ight",
     "at",
     "an"
    ],
    "answer": 0,
    "explain": "Lesson 16 真实拼读块 ight。复习易混淆字母组合",
    "source": "v6/english-daily-phonics.js#lesson-16"
   },
   {
    "day": 28,
    "lesson": 16,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ight/ 组合的例词",
    "listen": "night",
    "audioKey": null,
    "choices": [
     "cat",
     "hat",
     "night"
    ],
    "answer": 2,
    "explain": "例词 night 来自 Lesson 16，包含真实拼读块 ight。",
    "source": "v6/english-daily-phonics.js#lesson-16"
   },
   {
    "day": 28,
    "lesson": 16,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 16 的迁移词",
    "listen": "sight",
    "audioKey": null,
    "choices": [
     "can",
     "pat",
     "sight"
    ],
    "answer": 2,
    "explain": "sight 是 Lesson 16 的迁移词。复习易混淆字母组合",
    "source": "v6/english-daily-phonics.js#lesson-16"
   },
   {
    "day": 28,
    "lesson": 16,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ight/ 组合的例词",
    "listen": "light",
    "audioKey": null,
    "choices": [
     "hat",
     "light",
     "cat"
    ],
    "answer": 1,
    "explain": "例词 light 来自 Lesson 16，包含真实拼读块 ight。",
    "source": "v6/english-daily-phonics.js#lesson-16"
   },
   {
    "day": 28,
    "lesson": 16,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /ight/ 组合的例词",
    "listen": "bright",
    "audioKey": null,
    "choices": [
     "bright",
     "hat",
     "cat"
    ],
    "answer": 0,
    "explain": "例词 bright 来自 Lesson 16，包含真实拼读块 ight。",
    "source": "v6/english-daily-phonics.js#lesson-16"
   },
   {
    "day": 28,
    "lesson": 16,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /ight/？",
    "listen": "组合音 /ight/",
    "audioKey": "ight",
    "choices": [
     "ight",
     "at",
     "an"
    ],
    "answer": 0,
    "explain": "拼读块 ight 出自 Lesson 16。复习易混淆字母组合",
    "source": "v6/english-daily-phonics.js#lesson-16"
   }
  ]
 },
 "29": {
  "lesson": 17,
  "source": "v6/english-daily-phonics.js#lesson-17",
  "questions": [
   {
    "day": 29,
    "lesson": 17,
    "point": "听音辨块",
    "mode": "listen-chunk",
    "q": "先听组合发音，再选出这个拼读块",
    "listen": "组合音 /sh/",
    "audioKey": null,
    "choices": [
     "sh",
     "an",
     "at"
    ],
    "answer": 0,
    "explain": "Lesson 17 真实拼读块 sh。本月拼读小测：听、辨、迁移",
    "source": "v6/english-daily-phonics.js#lesson-17"
   },
   {
    "day": 29,
    "lesson": 17,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /sh/ 组合的例词",
    "listen": "ship",
    "audioKey": null,
    "choices": [
     "cat",
     "ship",
     "hat"
    ],
    "answer": 1,
    "explain": "例词 ship 来自 Lesson 17，包含真实拼读块 sh。",
    "source": "v6/english-daily-phonics.js#lesson-17"
   },
   {
    "day": 29,
    "lesson": 17,
    "point": "迁移拼读",
    "mode": "transfer",
    "q": "听迁移词发音，选出 Lesson 17 的迁移词",
    "listen": "shell",
    "audioKey": null,
    "choices": [
     "shell",
     "pat",
     "can"
    ],
    "answer": 0,
    "explain": "shell 是 Lesson 17 的迁移词。本月拼读小测：听、辨、迁移",
    "source": "v6/english-daily-phonics.js#lesson-17"
   },
   {
    "day": 29,
    "lesson": 17,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /sh/ 组合的例词",
    "listen": "shop",
    "audioKey": null,
    "choices": [
     "cat",
     "hat",
     "shop"
    ],
    "answer": 2,
    "explain": "例词 shop 来自 Lesson 17，包含真实拼读块 sh。",
    "source": "v6/english-daily-phonics.js#lesson-17"
   },
   {
    "day": 29,
    "lesson": 17,
    "point": "听词辨块",
    "mode": "listen-word",
    "q": "听单词发音，选出含有 /sh/ 组合的例词",
    "listen": "fish",
    "audioKey": null,
    "choices": [
     "hat",
     "cat",
     "fish"
    ],
    "answer": 2,
    "explain": "例词 fish 来自 Lesson 17，包含真实拼读块 sh。",
    "source": "v6/english-daily-phonics.js#lesson-17"
   },
   {
    "day": 29,
    "lesson": 17,
    "point": "组合辨析",
    "mode": "listen-chunk",
    "q": "哪一课学的拼读块读作 /sh/？",
    "listen": "组合音 /sh/",
    "audioKey": null,
    "choices": [
     "sh",
     "an",
     "at"
    ],
    "answer": 0,
    "explain": "拼读块 sh 出自 Lesson 17。本月拼读小测：听、辨、迁移",
    "source": "v6/english-daily-phonics.js#lesson-17"
   }
  ]
 }
}
};
