// XHX Learn v4.0 核心铁面数据引擎：统一习惯总账、外教 A2 12 课、Murphy 蓝皮书、微日记/金句续算、欧路 OpenAPI 桥接、3 档生活节奏与周报生成
import { shanghaiToday, weekdayMon0, addDays, mondayOf, getApiBase } from "./config.js";
import { isSignedIn, getAccessToken } from "./auth.js";
import { sbGet, sbUpsert, sbPost, isMissingTableError } from "./supabase.js";

// ---------- 1. 历史连胜与客观基线（绝不断裂用户心理锚点） ----------
export const BASELINE_STREAKS = {
  baseDate: "2026-12-27", // 欧路 379 天 & 每日听力 884 天已包含 2026-12-27 当日
  goldenBaseDate: "2026-12-27", // 语雀真实全量导出共 415 个去重打卡日（2024-12-12 至 2026-12-27），12-28 起按站内微日记/手动金句精确顺延
  eudicDays: 379,
  listeningTotalDays: 884,
  goldenSentenceDays: 415,
  officialBaselineDate: "2026-07-12",
  officialBaselineBand: 4.25
};

export const EUDIC_CORE_BOOK_NAME = "01_核心高频与实战词";

export const STAGE1_NORTH_STAR = {
  badge: "🎯 现阶段唯一目标（90 天 Stage 1）",
  text: "从 IELTS 4.25 → 5.5：清空外教 A2 12 课 · 每日微日记/开口激活 8,490 词 · 语法错密减半。凡不直接服务此目标的折腾，一律靠边。"
};

// ---------- 2. 外教 Andrea A2 听力 12 课真实进度清单（1–4 为 Andrea 课上已练，第 5 课为 9/7 待交作业，6–12 为后续通关） ----------
export const A2_LISTENING_LESSONS = [
  { key: "a2_01", num: 1, title: "What are your roommates like?", title_cn: "室友性格与相处（Andrea 8/7 课上已练）", url: "https://test-english.com/listening/a2/what-are-your-roommates-like-a2-english-listening-test/", retell_en: "Summarize how the speakers described their roommates, and describe one teammate or roommate you get along well with.", key_facts_en: "Andrea Lesson 2 (2026-08-07) material. Speakers talk about roommates' personalities (shy, tidy, hard-working, friendly). Check present simple for habits/facts ('get along well') and avoiding be + base verb." },
  { key: "a2_02", num: 2, title: "Checking into a hotel", title_cn: "酒店入住与问路（Andrea 8/14 课上已练）", url: "https://test-english.com/listening/a2/checking-into-a-hotel-a2-english-listening-test/", retell_en: "Summarize the hotel check-in conversation, and tell a short story about a hotel you stayed at recently.", key_facts_en: "Andrea Lesson 3 (2026-08-14) material. Receptionist & guest check-in, wake-up call, check-out time, nearby pharmacy ('There's one not far from here'). Strictly check 'stay at a hotel' (NOT 'live at a hotel')." },
  { key: "a2_03", num: 3, title: "Do your kids help with household chores?", title_cn: "家务分工（Andrea 8/22 课上已练）", url: "https://test-english.com/listening/a2/do-your-kids-help-with-household-chores-a2-english-listening-test/", retell_en: "Summarize what the parents said about kids doing household chores, and share how chores and daily routines work in your home.", key_facts_en: "Andrea Lesson 4 (2026-08-22) material. Household chores (washing the dishes, sweeping, mopping, making the bed, laundry). Strictly check present simple for daily routines (NOT 'will' for habits!)." },
  { key: "a2_04", num: 4, title: "What do you have to do at home?", title_cn: "家里必须做的事（Andrea 8/28 课上已练）", url: "https://test-english.com/listening/a2/what-do-you-have-to-do-at-home-a2-english-listening-test/", retell_en: "Summarize what the teenagers have to do at home, and mention 2 responsibilities you have every week or every other week.", key_facts_en: "Andrea Lesson 5 (2026-08-28) material. Teenagers discussing obligations at home ('have to'), frequency ('every other week'). Check 'have to', 'used to' for past habits, and avoiding 'will' for routines." },
  {
    key: "a2_05", num: 5, title: "Have you ever…? (Experiences) ⭐ Andrea 9/7 留的作业", title_cn: "人生经历（现在完成时 vs 过去时 · Andrea 待检查作业！）",
    url: "https://test-english.com/listening/a2/have-you-ever-experiences-a2-english-listening-test/",
    retell_en: "Give a short 60-second oral summary of the 'Have you ever...?' dialogue (Andrea's Sep 7 homework!), then share one memorable experience of your own using present perfect + past simple.",
    key_facts_en: "Sally quizzes John with 'Have you ever...?': (1) John was on TV last year watching a football match with his dad, cheering after a goal; (2) He met actor Nicholas Cage at a shopping mall ~3 years ago who was friendly and took a selfie with him; (3) He broke his leg at age 10 falling off his bike onto stones; (4) Favorite mountain is Snowdon in Wales (warm & sunny; Scottish mountains were in the rain; never climbed an English mountain); (5) Sent Valentine's Day cards this year and last year.",
    fact_questions: [
      { id: "f1", q_cn: "John 是在做什么的时候上电视的？（可中文简答）", keywords: ["足球", "football", "match", "game", "看球", "爸", "dad", "欢呼", "cheer"], answer_cn: "去年和爸爸看足球比赛时被镜头拍到（进球后欢呼）" },
      { id: "f2", q_cn: "John 偶遇了哪位名人？合影时对方态度怎么样？", keywords: ["尼古拉斯", "凯奇", "nicholas", "nicolas", "cage", "友善", "友好", "nice", "friendly", "自拍", "selfie", "合影", "拍"], answer_cn: "演员 Nicholas Cage，在商场非常友善并停下来和他拍了自拍" },
      { id: "f3", q_cn: "John 最喜欢爬哪座山？为什么喜欢它？", keywords: ["snowdon", "斯诺登", "威尔士", "wales", "晴", "太阳", "暖", "warm", "sunny"], answer_cn: "威尔士的 Snowdon，因为那天温暖晴朗（苏格兰的山都在下雨）" }
    ]
  },
  {
    key: "a2_06", num: 6, title: "Shopping for clothes", title_cn: "买衣服对话",
    url: "https://test-english.com/listening/a2/shopping-for-clothes-a2-english-listening-test/",
    retell_en: "Summarize what happened in the 'Shopping for clothes' listening lesson in 45-60 seconds, and mention how you usually shop for clothes.",
    key_facts_en: "Customer Doris wants a jacket: tries a medium blue jacket (too small), ends up taking a large black jacket; grey cardigan doesn't have her size so she takes a brown cardigan; total after discount is £76 paid in cash.",
    fact_questions: [
      { id: "f1", q_cn: "顾客 Doris 试穿蓝色中号夹克后，最后选了什么颜色和尺码的夹克？", keywords: ["黑", "black", "大", "large", "l"], answer_cn: "大号黑色夹克（large black jacket，蓝色中号太小）" },
      { id: "f2", q_cn: "灰色开衫没尺码后，她最终买了什么颜色的开衫（cardigan）？", keywords: ["棕", "褐", "咖", "brown"], answer_cn: "棕色开衫（brown cardigan）" },
      { id: "f3", q_cn: "打折后一共付了多少钱，用什么方式付款？", keywords: ["76", "现金", "cash"], answer_cn: "折后 £76，用现金（cash）付款" }
    ]
  },
  {
    key: "a2_07", num: 7, title: "New Year's resolutions (Be going to)", title_cn: "新年计划（be going to）",
    url: "https://test-english.com/listening/a2/new-years-resolutions-a2-english-listening-test/",
    retell_en: "Retell the New Year's resolutions mentioned in the audio, then share 2 real plans you are going to follow this year.",
    key_facts_en: "Three speakers' New Year's resolutions: Sally will go to parent-and-baby swimming every morning and make new friends; John will tidy/work in the garden to keep fit and stop eating burgers to eat more vegetables; Darren got a new bike for Christmas to cycle 100 miles/week and start photography classes at local college.",
    fact_questions: [
      { id: "f1", q_cn: "谁打算每天早上去游泳并顺便结交新朋友？（Sally / John / Darren）", keywords: ["sally", "莎莉"], answer_cn: "Sally（参加亲子早泳班顺便认识新朋友）" },
      { id: "f2", q_cn: "John 打算通过哪两件事保持健康？", keywords: ["花园", "园艺", "garden", "汉堡", "burger", "蔬菜", "vegetable", "健康"], answer_cn: "整理花园锻炼身体，并戒掉汉堡多吃蔬菜" },
      { id: "f3", q_cn: "Darren 圣诞节收到了什么礼物，并打算在当地学院报什么课？", keywords: ["自行车", "单车", "bike", "cycle", "骑", "摄影", "拍照", "photo"], answer_cn: "收到新自行车打算多骑行，并报摄影课（photography classes）" }
    ]
  },
  {
    key: "a2_08", num: 8, title: "Talking about films", title_cn: "聊电影与观后感",
    url: "https://test-english.com/listening/a2/talking-about-films-listening-test/",
    retell_en: "Summarize the films discussed in the audio, and briefly describe one movie or show you watched recently.",
    key_facts_en: "Speaker discusses movie genres: admits there are terrible sci-fi films; prefers older action films with real stunts over modern CGI; does not like watching horror films alone; enjoys documentaries about important topics.",
    fact_questions: [
      { id: "f1", q_cn: "说话人为什么更喜欢老动作片而不是现代动作片？", keywords: ["特效", "电脑", "cg", "computer", "graphic", "特技", "实拍", "stunt", "老"], answer_cn: "更喜欢老动作片的实拍特技，觉得现代电脑特效（CG）太多" },
      { id: "f2", q_cn: "他对科幻片（sci-fi）的看法是不是「从没看过烂片」？", keywords: ["不是", "烂", "差", "糟", "terrible", "bad", "也有"], answer_cn: "不是，他明确提到市面上有不少拍得很糟（terrible）的科幻片" },
      { id: "f3", q_cn: "他喜欢独自看恐怖片还是和别人一起看？", keywords: ["一起", "别人", "朋友", "不独自", "not alone", "with"], answer_cn: "不喜欢独自看恐怖片，更愿意和别人一起看" }
    ]
  },
  {
    key: "a2_09", num: 9, title: "Future plans", title_cn: "未来打算与安排",
    url: "https://test-english.com/listening/a2/future-plans-listening-test/",
    retell_en: "Retell the speakers' future plans from the lesson, and share your own plan for the next few months.",
    key_facts_en: "Speakers (Rebecca, Sarah, Paul, Greg) discuss post-lockdown future plans: Rebecca and Greg will study drama; Sarah will study care work at the local college while keeping her current job; Paul will continue his job and work with computers in the future.",
    fact_questions: [
      { id: "f1", q_cn: "哪两位说话人打算去学戏剧（drama）？（Rebecca / Sarah / Paul / Greg）", keywords: ["rebecca", "greg"], answer_cn: "Rebecca 和 Greg" },
      { id: "f2", q_cn: "Sarah 打算在当地学院学什么专业？", keywords: ["护理", "护工", "照护", "care"], answer_cn: "护理工作（care work），并继续做现有工作" },
      { id: "f3", q_cn: "Paul 未来打算从事和什么相关的工作？", keywords: ["电脑", "计算机", "it", "computer"], answer_cn: "与电脑/计算机相关的工作（work with computers）" }
    ]
  },
  {
    key: "a2_10", num: 10, title: "If I were a millionaire (Second conditional)", title_cn: "如果我是百万富翁（虚拟条件）",
    url: "https://test-english.com/listening/a2/if-i-were-a-millionaire-second-conditional-a2-english-listening-test/",
    retell_en: "Summarize what the speakers would do if they were millionaires, and answer what you would do with two clear 'If I had..., I would...' sentences.",
    key_facts_en: "Emma, Louise, and Duncan answer 'If I were a millionaire': Emma would give money to charity and buy a big country house; Louise would stop working and study something creative (jewelry/fashion design); Duncan would go travelling around the world, give money to family, buy a horse, and save some for later.",
    fact_questions: [
      { id: "f1", q_cn: "Emma 如果成为百万富翁会做哪两件事？", keywords: ["慈善", "捐", "charity", "乡下", "乡村", "大房", "house", "country"], answer_cn: "捐钱给慈善机构，并在乡下买栋大房子" },
      { id: "f2", q_cn: "Louise 辞职后打算去学什么方向的课程？", keywords: ["珠宝", "首饰", "服装", "时尚", "设计", "创意", "jewel", "fashion", "creative"], answer_cn: "学珠宝制作或服装设计等有创意的专业" },
      { id: "f3", q_cn: "Duncan 除了把钱分给家人和存一部分，还打算做什么？", keywords: ["旅行", "旅游", "环游", "马", "travel", "horse", "喜马拉雅"], answer_cn: "环游世界旅行，还会买一匹马" }
    ]
  },
  {
    key: "a2_11", num: 11, title: "The city where I live", title_cn: "我居住的城市",
    url: "https://test-english.com/listening/a2/the-city-where-i-live-listening-test/",
    retell_en: "Retell what the speaker said about their city, then describe one thing you like and one thing you dislike about your city (Hefei).",
    key_facts_en: "Tom talks about living in Brighton for 3 years (1 year shared house + 2 years own flat): likes the events (festivals, shows, sports); dislikes crime/theft (bikes, bag, phones stolen); gets around by skateboard and bus after his bike was stolen; favourite place to eat is a little café on the beach by the sea (coffee & bacon roll).",
    fact_questions: [
      { id: "f1", q_cn: "Tom 在 Brighton 一共住了几年？他最喜欢这座城市的什么？", keywords: ["3", "三", "活动", "节日", "演出", "赛事", "event", "festival", "show"], answer_cn: "一共住了 3 年（合租 1 年 + 公寓 2 年）；最喜欢丰富的节日、演出和体育活动" },
      { id: "f2", q_cn: "Tom 最讨厌这座城市的什么问题？自行车被偷后他现在怎么出行？", keywords: ["偷", "盗", "犯罪", "治安", "crime", "stolen", "滑板", "公交", "skateboard", "bus"], answer_cn: "讨厌盗窃/治安问题；现在改用滑板（有时带滑板上公交车）" },
      { id: "f3", q_cn: "他最喜欢去哪里吃早餐/喝咖啡？", keywords: ["海边", "海滩", "咖啡", "cafe", "café", "beach", "sea", "培根", "bacon"], answer_cn: "海边海滩上的小咖啡馆（上班前喝咖啡吃培根卷）" }
    ]
  },
  {
    key: "a2_12", num: 12, title: "What were you doing at the time of the murder?", title_cn: "案发时你在做什么（过去进行时）",
    url: "https://test-english.com/listening/a2/what-were-you-doing-at-the-time-of-the-murder-past-tenses-a2-english-listening-test/",
    retell_en: "Retell the mystery story using past simple and past continuous ('was doing... when...').",
    key_facts_en: "Detective interviews Mrs Lucille Carrington about her husband James's murder: killed with a knife while sleeping; Lucille says she was staying with her friend Joanna and went out alone on June 5 afternoon to buy medicine; neighbour Mrs Box saw a woman in a brown coat arguing with a man in the house; Lucille claims it was James's lover who killed him.",
    fact_questions: [
      { id: "f1", q_cn: "James Carrington 是被什么凶器杀害的？", keywords: ["刀", "knife"], answer_cn: "一把刀（knife，刺中心脏，当时他吃了安眠药正在睡觉）" },
      { id: "f2", q_cn: "邻居 Mrs Box 看到屋里穿棕色外套的女子和男子当时在干什么？", keywords: ["吵", "争吵", "argu"], answer_cn: "正在争吵（arguing）" },
      { id: "f3", q_cn: "Lucille 声称案发时她和谁在一起，并怀疑谁是凶手？", keywords: ["朋友", "joanna", "情人", "小三", "lover"], answer_cn: "声称和朋友 Joanna 在一起，怀疑是丈夫的情人（James's lover）杀了她丈夫" }
    ]
  }
];

// ---------- 2.5 Murphy 蓝皮书 Units 1–43 旧债重灾 12 单元快测销账清单（来自真实红笔扫描记录） ----------
export const MURPHY_DEBT_12_UNITS = [
  { unit: 3, redCount: 12, group: "时态重灾", title: "Present continuous vs present simple 1", mistakes: "进行时(暂时/此刻) vs 一般现在时(习惯/永久) 混用；三单漏 -s (phones / starts / stays)" },
  { unit: 5, redCount: 14, group: "时态重灾", title: "Past simple (一般过去时)", mistakes: "不规则过去式 took/slept/fell/threw/caught/spent/flew；did 疑问句后忘还原动词原形" },
  { unit: 10, redCount: 11, group: "完成时重灾", title: "have been doing vs have done", mistakes: "10/17 测验 5 题错 4 题：多久用 been doing，多少/结果用 done；状态动词只用 have done" },
  { unit: 13, redCount: 9, group: "待复习旧债", title: "Present perfect and past 1", mistakes: "有明确过去时间(yesterday/ago/when)必须用过去式，不能用 have done" },
  { unit: 14, redCount: 10, group: "待复习旧债", title: "Present perfect and past 2", mistakes: "unfinished time(today/this week) vs finished time(last week/in 2020) 判断" },
  { unit: 17, redCount: 10, group: "待复习旧债", title: "have and have got", mistakes: "否定与疑问结构混淆（don't have vs haven't got；have breakfast 不能用 have got）" },
  { unit: 19, redCount: 10, group: "待复习旧债", title: "Present tenses for the future", mistakes: "已排定日程用进行时(I'm meeting...)，时刻表/日程表用一般现在时(The train leaves...)" },
  { unit: 24, redCount: 8, group: "待复习旧债", title: "will be doing and will have done", mistakes: "将来某时刻正在做 vs 将来某时刻前已完成（雅思写作与工作排期常用）" },
  { unit: 31, redCount: 8, group: "待复习旧债", title: "have to and must", mistakes: "don't have to(不必) vs mustn't(禁止) 极易混淆；过去时只能用 had to" },
  { unit: 39, redCount: 10, group: "虚拟重灾", title: "if I knew... I wish I knew...", mistakes: "与现在事实相反虚拟，if 从句与 wish 后都要退回一般过去时" },
  { unit: 40, redCount: 10, group: "虚拟重灾", title: "if I had known... I wish I had known...", mistakes: "与过去事实相反虚拟，退回 had + 过去分词；主句 would have done" },
  { unit: 43, redCount: 12, group: "被动重灾", title: "Passive 2 (be done / been done / being done)", mistakes: "被动语态各时态助动词漏掉或过去分词写错（is being built / has been cleaned）" }
];

// ---------- 3. Murphy 蓝皮书（English Grammar in Use）Units 1-43 已完，Unit 44+ 雅思高价值顺序 ----------
export const MURPHY_TOP_9_RULES = [
  { id: 1, title: "第三人称单数漏 -s / has / does", sample: "he phones / the river flows / does it take" },
  { id: 2, title: "have done vs have been doing 分不清", sample: "强调结果用 have done，强调持续用 have been doing" },
  { id: 3, title: "have/has 后接过去分词", sample: "have known / written / seen（绝不用 have knew/wrote）" },
  { id: 4, title: "高频不规则过去式", sample: "took, slept, fell, threw, caught, spent, flew, made, felt" },
  { id: 5, title: "状态动词不用进行时", sample: "know, consist, believe, understand" },
  { id: 6, title: "It's ... since + 过去时 / for + 时间段", sample: "It's a year since they got married" },
  { id: 7, title: "高频过去分词易错", sample: "forgotten, known, worn, woken, stolen, chosen" },
  { id: 8, title: "虚拟语气与 wish 时态回退", sample: "if I knew / if I had known / I wish I knew" },
  { id: 9, title: "冠词与完整句书写纪律", sample: "a/an/the 别吞掉，句首大写、完整主谓" },
  { id: 10, title: "【Andrea实测】严禁 be + 动词原形", sample: "绝不说 I'm feel / I am work → I feel / We get along well" },
  { id: 11, title: "【Andrea实测】描述个人日常作息默认用一般现在时", sample: "I work 13 hours every day（日常作息）/ I used to rent a car（过去习惯），勿习惯性乱加 will" },
  { id: 12, title: "【Andrea实测】高频直译词对与 -ed/-ing", sample: "stay at vs live at a hotel · rent vs lease · tired(人累) vs tiring(事累 Work is tiring)" }
];

export const MURPHY_HIGH_VALUE_UNITS = [
  { unit: 44, group: "被动语态", title: "Passive 3 (was born / I was given / get done)", ielts: "✍️" },
  { unit: 45, group: "被动语态", title: "It is said that / He is said to / supposed to", ielts: "✍️" },
  { unit: 46, group: "被动语态", title: "Have something done", ielts: "🗣✍️" },
  { unit: 47, group: "间接引语", title: "Reported speech 1 (He said that...)", ielts: "🗣" },
  { unit: 48, group: "间接引语", title: "Reported speech 2 (tell/ask sb to do)", ielts: "🗣" },
  { unit: 49, group: "疑问句", title: "Questions 1 (语序与助动词)", ielts: "🗣" },
  { unit: 50, group: "疑问句", title: "Questions 2 (Do you know where...? 宾语从句语序)", ielts: "🗣✍️" },
  { unit: 53, group: "-ing / to 不定式", title: "Verb + -ing (enjoy / avoid / mind / suggest)", ielts: "🗣✍️" },
  { unit: 54, group: "-ing / to 不定式", title: "Verb + to... (decide / hope / manage / fail)", ielts: "🗣✍️" },
  { unit: 55, group: "-ing / to 不定式", title: "Verb (+ object) + to... (want / expect / allow)", ielts: "✍️" },
  { unit: 56, group: "-ing / to 不定式", title: "remember / regret / go on + -ing vs to", ielts: "✍️" },
  { unit: 57, group: "-ing / to 不定式", title: "try / need / help + -ing vs to", ielts: "🗣✍️" },
  { unit: 60, group: "-ing / to 不定式", title: "Preposition + -ing (in/for/about/without doing)", ielts: "✍️" },
  { unit: 61, group: "-ing / to 不定式", title: "be/get used to doing（区分 used to do）", ielts: "🗣✍️" },
  { unit: 69, group: "冠词与名词", title: "Countable and uncountable 1", ielts: "✍️" },
  { unit: 70, group: "冠词与名词", title: "Countable and uncountable 2", ielts: "✍️" },
  { unit: 72, group: "冠词与名词", title: "a/an and the", ielts: "🗣✍️" },
  { unit: 73, group: "冠词与名词", title: "the 1（特指与泛指）", ielts: "✍️" },
  { unit: 75, group: "冠词与名词", title: "the 3（泛指复数不加 the）", ielts: "✍️" },
  { unit: 92, group: "定语从句", title: "Relative clauses 1: who / that / which", ielts: "✍️" },
  { unit: 93, group: "定语从句", title: "Relative clauses 2: 省略关系代词", ielts: "🗣✍️" },
  { unit: 94, group: "定语从句", title: "Relative clauses 3: whose / whom / where", ielts: "✍️" },
  { unit: 95, group: "定语从句", title: "Relative clauses 4: 非限定定语从句（逗号 + which）", ielts: "✍️" },
  { unit: 113, group: "高分连接词", title: "although / though / even though / in spite of / despite", ielts: "✍️" },
  { unit: 114, group: "高分连接词", title: "in case", ielts: "🗣✍️" },
  { unit: 115, group: "高分连接词", title: "unless / as long as / provided", ielts: "✍️" },
  { unit: 116, group: "高分连接词", title: "as (as I walked / as I was tired)", ielts: "✍️" },
  { unit: 119, group: "高分连接词", title: "for / during / while", ielts: "🗣✍️" }
];

// ---------- 4. 30 天声音时间胶囊固定基准题（含精准中文题译 + 3 条中文路标，不给英文全文照念！） ----------
export const VOICE_CAPSULE_PROMPT = {
  prompt_id: "baseline_intro_v1",
  badge_cn: "⏳ 30 天声音时间胶囊 · 固定基准题",
  prompt_en: "In about 60 seconds, tell me a little about yourself, what you have been working on lately, and how your English study is going.",
  prompt_cn: "用大约 60 秒说说：① 简单介绍自己；② 最近在忙什么；③ 最近的英语学习进展如何。",
  guide_cn: "每 30 天用同一道题裸录 60 秒（只给中文路标与起手句，不给完整英文稿照念，保证 30 天 A/B 对比真实有效）。",
  cues_short: [
    { t: "① 我是谁", s: "职业 / 现状" },
    { t: "② 最近忙啥", s: "陪产 / 项目" },
    { t: "③ 英语近况", s: "进步与卡点" }
  ],
  target_words: ["lately", "focus on", "improve"],
  idea_cues_cn: [
    "① 我是谁：1 句话介绍职业与当下状态",
    "② 最近忙啥：讲 1 件工作或家庭里的具体事（如陪产假/项目）",
    "③ 英语近况：最近哪块感觉顺了、哪块还卡"
  ],
  starter_en: "Hi, I'm a backend developer, and lately I've been focusing on..."
};

export const DISTRACTION_TAGS = ["无（按计划完成）", "加班耗空", "带娃/家庭突发", "投资系统", "海外卡/香港", "Claude/GCP折腾", "简历/求职", "刷短视频", "睡眠不足<6h"];

// ---------- 5. 本地 + Supabase 优雅双写层（建表前后均零报错） ----------
const LS_HABITS = "ailearn_v4_habits_v1";
const LS_CURR = "ailearn_v4_curriculum_v1";
const LS_DIARY = "ailearn_v4_diary_v1";
const LS_CAPSULES = "ailearn_v4_capsules_v1";
const LS_BENCH = "ailearn_v4_benchmarks_v1";
const LS_ITALKI = "ailearn_v41_italki_v1";
const LS_EVENTS = "ailearn_v41_events_v1";
const LS_PENDING = "ailearn_today_pending_v1";

// ---------- 5.0 每日模式「棘轮锁」协议（禁降档防偷懒，随时允许一键向上升档！存在 daily_habit_logs.note 中零改表同步） ----------
export const MODE_RANK = { fallback: 1, iron: 2, deep: 3 };

export function parseModeLock(habit) {
  const note = String(habit?.note || "");
  const m = note.match(/\[MODE_LOCK:(fallback|iron|deep)(?:@([0-9:]+))?\]/);
  if (!m) return { locked: false, mode: habit?.day_mode || "iron", rank: 0, lockedAt: "" };
  return { locked: true, mode: m[1], rank: MODE_RANK[m[1]] || 2, lockedAt: m[2] || "" };
}

export function setModeLockNote(note, mode) {
  const clean = String(note || "").replace(/\s*\[MODE_LOCK:[^\]]*\]/g, "").trim();
  const hhmm = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(new Date());
  const tag = `[MODE_LOCK:${mode}@${hhmm}]`;
  return clean ? `${clean} ${tag}` : tag;
}

export function clearModeLockNote(note) {
  return String(note || "").replace(/\s*\[MODE_LOCK:[^\]]*\]/g, "").trim();
}

export function saveTodayPendingSummary(items = [], { locked = false, mode = "iron" } = {}) {
  const payload = {
    date: shanghaiToday(),
    count: Array.isArray(items) ? items.length : 0,
    labels: (items || []).slice(0, 6).map((x) => x.short || x.title || ""),
    locked: !!locked,
    mode
  };
  writeLs(LS_PENDING, payload);
  try {
    window.dispatchEvent(new CustomEvent("ailearn:pending-updated", { detail: payload }));
  } catch {}
  return payload;
}

export function loadTodayPendingSummary() {
  const raw = readLs(LS_PENDING, null);
  if (!raw || raw.date !== shanghaiToday()) return null;
  return raw;
}

const missingTables = new Set();

function readLs(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "null");
    return v != null ? v : fallback;
  } catch {
    return fallback;
  }
}
function writeLs(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}

export async function loadHabitLogs(days = 28) {
  const local = readLs(LS_HABITS, {});
  const since = addDays(shanghaiToday(), -(days - 1));
  if (isSignedIn() && !missingTables.has("daily_habit_logs")) {
    try {
      const rows = await sbGet("daily_habit_logs", `log_date=gte.${since}&order=log_date.desc&limit=${days + 5}`);
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const prev = local[r.log_date];
          if (!prev || String(r.updated_at || "") >= String(prev.updated_at || "")) {
            local[r.log_date] = r;
          }
        }
        writeLs(LS_HABITS, local);
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("daily_habit_logs");
    }
  }
  return local;
}

export async function saveHabitLog(patch = {}, date = shanghaiToday()) {
  const all = readLs(LS_HABITS, {});
  const prev = all[date] || {
    log_date: date,
    day_mode: "iron",
    eudic_done: false,
    eudic_words: 0,
    listening_done: false,
    listening_min: 0,
    italki_done: false,
    italki_teacher: "Andrea",
    italki_notes: "",
    murphy_unit: null,
    sleep_level: 2,
    distraction_tag: "",
    note: ""
  };
  const next = { ...prev, ...patch, log_date: date, updated_at: new Date().toISOString() };
  all[date] = next;
  writeLs(LS_HABITS, all);

  if (isSignedIn() && !missingTables.has("daily_habit_logs")) {
    try {
      await sbUpsert("daily_habit_logs", next, "log_date");
      return { ...next, synced: true };
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("daily_habit_logs");
    }
  }
  return { ...next, synced: false };
}

export async function loadCurriculumProgress() {
  const local = readLs(LS_CURR, {});
  if (isSignedIn() && !missingTables.has("curriculum_progress")) {
    try {
      const rows = await sbGet("curriculum_progress", "select=*&limit=200");
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const prev = local[r.item_key];
          if (!prev || String(r.updated_at || "") >= String(prev.updated_at || "")) {
            local[r.item_key] = r;
          }
        }
        writeLs(LS_CURR, local);
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("curriculum_progress");
    }
  }
  return local;
}

export async function saveCurriculumItem(item) {
  if (!item || !item.item_key) return null;
  const all = readLs(LS_CURR, {});
  const prev = all[item.item_key] || {};
  const next = {
    item_key: item.item_key,
    kind: item.kind || prev.kind || "a2_listening",
    title: item.title || prev.title || item.item_key,
    status: item.status || prev.status || "todo",
    accuracy: item.accuracy !== undefined ? item.accuracy : (prev.accuracy ?? null),
    steps_json: item.steps_json !== undefined ? item.steps_json : (prev.steps_json || {}),
    notes: item.notes !== undefined ? item.notes : (prev.notes || ""),
    completed_at:
      (item.status || prev.status) === "done"
        ? prev.completed_at || new Date().toISOString()
        : null,
    updated_at: new Date().toISOString()
  };
  all[next.item_key] = next;
  writeLs(LS_CURR, all);
  if (next.status === "done") {
    try {
      window.dispatchEvent(new CustomEvent("ailearn:task-completed", { detail: { activity: next.kind, itemKey: next.item_key } }));
    } catch {}
  }

  if (isSignedIn() && !missingTables.has("curriculum_progress")) {
    try {
      await sbUpsert("curriculum_progress", next, "item_key");
      return { ...next, synced: true };
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("curriculum_progress");
    }
  }
  return { ...next, synced: false };
}

export async function loadDiaryEntries(limit = 200) {
  const local = readLs(LS_DIARY, []);
  if (isSignedIn() && !missingTables.has("diary_entries")) {
    try {
      const rows = await sbGet("diary_entries", `select=*&order=created_at.desc&limit=${limit}`);
      if (Array.isArray(rows) && rows.length) {
        writeLs(LS_DIARY, rows);
        return rows;
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("diary_entries");
    }
  }
  return Array.isArray(local) ? local : [];
}

export function isSentenceOnlyEntry(e) {
  return e?.model_used === "manual_sentence" || e?.model_used === "auto_sentence";
}

export function cacheLocalDiaryEntry(entry) {
  if (!entry) return;
  const list = readLs(LS_DIARY, []);
  const next = [entry, ...list.filter((x) => !(entry.id && x.id === entry.id))].slice(0, 200);
  writeLs(LS_DIARY, next);
  if (isSentenceOnlyEntry(entry) || Number(entry.shadow_score || 0) >= 75 || entry.shadowed === true) {
    try {
      window.dispatchEvent(new CustomEvent("ailearn:task-completed", {
        detail: { activity: isSentenceOnlyEntry(entry) ? "golden_sentence" : "micro_diary" }
      }));
    } catch {}
  }
}

export function computeGoldenSentenceDay(entries = []) {
  const uniqueDates = new Set(
    (entries || [])
      .filter((e) => {
        if (!e || !e.entry_date || e.entry_date <= BASELINE_STREAKS.goldenBaseDate) return false;
        if (isSentenceOnlyEntry(e)) return true;
        return Number(e.shadow_score || 0) >= 75 || e.shadowed === true;
      })
      .map((e) => e.entry_date)
  );
  const today = shanghaiToday();
  const doneToday = uniqueDates.has(today);
  const totalDays = BASELINE_STREAKS.goldenSentenceDays + uniqueDates.size;
  return {
    totalDays,
    nextDayNum: totalDays + 1,
    doneToday
  };
}

const LS_DAILY_SENTS = "ailearn_daily_sentences_v1";

export function readCachedDailySentences(todayStr = shanghaiToday()) {
  const cached = readLs(LS_DAILY_SENTS, null);
  if (cached && cached.today === todayStr && cached.pack?.items?.length) return cached;
  return null;
}

export async function fetchDailySentencesPack({ force = false, provider = "" } = {}) {
  const today = shanghaiToday();
  if (!force) {
    const localHit = readCachedDailySentences(today);
    if (localHit && !isSignedIn()) return localHit;
  }
  const apiBase = getApiBase();
  if (!apiBase || !isSignedIn()) return readCachedDailySentences(today) || { ok: false, unauthenticated: true };
  const token = await getAccessToken();
  const method = force ? "POST" : "GET";
  const url = `${apiBase}/api/sentences/daily${!force && provider ? `?provider=${encodeURIComponent(provider)}` : ""}`;
  const resp = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(force ? { "Content-Type": "application/json" } : {})
    },
    ...(force ? { body: JSON.stringify({ force: true, provider }) } : {}),
    cache: "no-store"
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.ok === false) {
    throw new Error(data.error || `获取今日金句失败 (HTTP ${resp.status})`);
  }
  writeLs(LS_DAILY_SENTS, data);
  return data;
}

export async function ackDailySentencesPack(payload = {}) {
  const apiBase = getApiBase();
  if (!apiBase || !isSignedIn()) return { ok: false, unauthenticated: true };
  const token = await getAccessToken();
  const resp = await fetch(`${apiBase}/api/sentences/daily/ack`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload || {})
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.ok === false) {
    throw new Error(data.error || `提交听读打卡失败 (HTTP ${resp.status})`);
  }
  const prev = readLs(LS_DAILY_SENTS, null);
  if (prev && data.pack) {
    writeLs(LS_DAILY_SENTS, { ...prev, pack: data.pack });
  }
  return data;
}

export async function loadVoiceCapsules(limit = 20) {
  const local = readLs(LS_CAPSULES, []);
  if (isSignedIn() && !missingTables.has("voice_capsules")) {
    try {
      const rows = await sbGet("voice_capsules", `select=*&order=created_at.desc&limit=${limit}`);
      if (Array.isArray(rows)) {
        writeLs(LS_CAPSULES, rows);
        return rows;
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("voice_capsules");
    }
  }
  return Array.isArray(local) ? local : [];
}

export async function loadExternalBenchmarks(limit = 20) {
  const baseline = {
    id: "seed-425",
    test_date: BASELINE_STREAKS.officialBaselineDate,
    kind: "ielts_blind",
    source: "IELTS 官方机考熟悉测试（仅听+读两科均分，非四科总分）",
    scope: "LR_mean",
    overall_band: BASELINE_STREAKS.officialBaselineBand,
    notes: "历史起点基线（仅测 Listening + Reading 两科均分，口语/写作待补基线）"
  };
  let list = readLs(LS_BENCH, [baseline]);
  if (isSignedIn() && !missingTables.has("external_benchmarks")) {
    try {
      const rows = await sbGet("external_benchmarks", `select=*&order=test_date.desc,created_at.desc&limit=${limit}`);
      if (Array.isArray(rows) && rows.length) {
        list = rows;
        writeLs(LS_BENCH, rows);
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("external_benchmarks");
    }
  }
  if (!list.some((r) => r.test_date === baseline.test_date && r.kind === "ielts_blind")) {
    list = [...list, baseline];
  }
  return list.sort((a, b) => String(b.test_date || "").localeCompare(String(a.test_date || "")));
}

export async function saveExternalBenchmark(row) {
  const payload = {
    test_date: row.test_date || shanghaiToday(),
    kind: row.kind || "ielts_blind",
    source: String(row.source || "").trim() || "外部限时盲测",
    listening_score: row.listening_score != null && row.listening_score !== "" ? Number(row.listening_score) : null,
    reading_score: row.reading_score != null && row.reading_score !== "" ? Number(row.reading_score) : null,
    writing_score: row.writing_score != null && row.writing_score !== "" ? Number(row.writing_score) : null,
    speaking_score: row.speaking_score != null && row.speaking_score !== "" ? Number(row.speaking_score) : null,
    overall_band: row.overall_band != null && row.overall_band !== "" ? Number(row.overall_band) : null,
    notes: String(row.notes || "").trim()
  };
  const list = readLs(LS_BENCH, []);
  writeLs(LS_BENCH, [{ id: `local-${Date.now()}`, ...payload }, ...list]);

  if (isSignedIn() && !missingTables.has("external_benchmarks")) {
    try {
      await sbPost("external_benchmarks", payload);
      return { ok: true, synced: true };
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("external_benchmarks");
    }
  }
  return { ok: true, synced: false };
}

// ---------- 5.5 Andrea 外教约课计划与课后复盘 CRUD ----------
export async function loadItalkiLessons(limit = 25) {
  const local = readLs(LS_ITALKI, []);
  if (isSignedIn() && !missingTables.has("italki_lessons")) {
    try {
      const rows = await sbGet("italki_lessons", `select=*&order=lesson_date.desc,created_at.desc&limit=${limit}`);
      if (Array.isArray(rows)) {
        writeLs(LS_ITALKI, rows);
        return rows;
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("italki_lessons");
    }
  }
  return Array.isArray(local) ? local : [];
}

export async function saveItalkiLesson(row) {
  const payload = {
    lesson_date: row.lesson_date || shanghaiToday(),
    lesson_time: String(row.lesson_time || "20:00").trim(),
    teacher: String(row.teacher || "Andrea").trim(),
    status: row.status || "scheduled",
    prep_topic: String(row.prep_topic || "").trim(),
    prep_a2_num: row.prep_a2_num ? Number(row.prep_a2_num) : null,
    lesson_url: String(row.lesson_url || "").trim(),
    teacher_summary: String(row.teacher_summary || "").trim(),
    corrections_json: Array.isArray(row.corrections_json) ? row.corrections_json : [],
    extracted_words: Array.isArray(row.extracted_words) ? row.extracted_words : [],
    my_notes: String(row.my_notes || "").trim(),
    updated_at: new Date().toISOString()
  };
  const list = readLs(LS_ITALKI, []);
  const localItem = { id: row.id || `local-${Date.now()}`, ...payload };
  const nextList = [localItem, ...list.filter((x) => x.id !== localItem.id)].sort((a, b) =>
    String(b.lesson_date || "").localeCompare(String(a.lesson_date || ""))
  );
  writeLs(LS_ITALKI, nextList);

  if (isSignedIn() && !missingTables.has("italki_lessons")) {
    try {
      if (row.id && Number.isFinite(Number(row.id))) {
        const { sbPatch } = await import("./supabase.js");
        const r = await sbPatch("italki_lessons", `id=eq.${Number(row.id)}`, payload, { returnRows: true });
        return { ok: true, synced: true, row: (Array.isArray(r) && r[0]) || localItem };
      } else {
        const r = await sbPost("italki_lessons", payload, { prefer: "return=representation" });
        const saved = (Array.isArray(r) && r[0]) || localItem;
        writeLs(LS_ITALKI, [saved, ...list.filter((x) => x.id !== localItem.id && x.id !== saved.id)]);
        return { ok: true, synced: true, row: saved };
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("italki_lessons");
    }
  }
  return { ok: true, synced: false, row: localItem };
}

// ---------- 5.6 轻量高信号学习行为轨迹记录（只记开练时段、开始/完成，供周报习惯建议） ----------
export function shanghaiHourNow() {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", hour12: false }).format(new Date())) || 0;
}

export async function trackStudyEvent(eventType, meta = {}, durationSec = 0) {
  const today = shanghaiToday();
  const hour = shanghaiHourNow();
  const page = meta?.page || location.pathname.replace(/^\/|\/$/g, "") || "today";
  const ev = {
    event_date: today,
    hour_cst: hour,
    page: String(page).slice(0, 40),
    event_type: String(eventType || "page_view").slice(0, 40),
    duration_sec: Math.max(0, Math.round(Number(durationSec) || 0)),
    meta: meta || {}
  };
  try {
    const list = readLs(LS_EVENTS, []);
    list.unshift({ ...ev, at: new Date().toISOString() });
    writeLs(LS_EVENTS, list.slice(0, 200));
  } catch {}
  if (!isSignedIn() || missingTables.has("study_events")) return;
  try {
    await sbPost("study_events", ev);
  } catch (err) {
    if (isMissingTableError(err)) missingTables.add("study_events");
  }
}

export async function loadStudyEvents(days = 14) {
  const local = readLs(LS_EVENTS, []);
  const since = addDays(shanghaiToday(), -(days - 1));
  if (isSignedIn() && !missingTables.has("study_events")) {
    try {
      const rows = await sbGet("study_events", `event_date=gte.${since}&page=not.in.(ai_billing,ai_budget_cfg,eudic_snapshot)&order=created_at.desc&limit=300`);
      if (Array.isArray(rows)) {
        writeLs(LS_EVENTS, rows);
        return rows;
      }
    } catch (err) {
      if (isMissingTableError(err)) missingTables.add("study_events");
    }
  }
  return Array.isArray(local)
    ? local.filter((e) => (!e.event_date || e.event_date >= since) && e.page !== "ai_billing" && e.page !== "ai_budget_cfg" && e.page !== "eudic_snapshot")
    : [];
}

const LS_EUDIC_AUTOSYNC = "ailearn_eudic_autosync_v1";

export function isAutoSyncEudicEnabled() {
  try {
    const v = localStorage.getItem(LS_EUDIC_AUTOSYNC);
    return v === null ? true : v !== "0";
  } catch {
    return true;
  }
}

export function setAutoSyncEudicEnabled(on) {
  try {
    localStorage.setItem(LS_EUDIC_AUTOSYNC, on ? "1" : "0");
  } catch {}
  return !!on;
}

// ---------- 6. 欧路 OpenAPI 前端安全客户端（v4.3 支持每日快照拉取 + 全站自动同步带原句与来源日志） ----------
export async function pushToEudic(words, categoryName = EUDIC_CORE_BOOK_NAME, contextLine = "", source = "站内同步") {
  const arr = Array.isArray(words) ? words : [words];
  const items = arr
    .map((w) => {
      if (typeof w === "object" && w && w.word) {
        return { word: String(w.word).trim(), context_line: String(w.context_line || contextLine || "").trim(), star: w.star || 3 };
      }
      return { word: String(w || "").trim(), context_line: String(contextLine || "").trim(), star: 3 };
    })
    .filter((x) => x.word);
  if (!items.length) return { ok: false, message: "没有可推送的词汇" };
  if (!isSignedIn()) {
    window.dispatchEvent(new CustomEvent("ailearn:auth-required"));
    return { ok: false, message: "请先登录个人账号" };
  }
  const token = await getAccessToken();
  const resp = await fetch(`${getApiBase()}/api/eudic/push`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      items,
      words: items.map((x) => x.word),
      context_line: String(contextLine || "").trim(),
      category_name: categoryName,
      source
    })
  });
  return resp.json().catch(() => ({ ok: false, message: `HTTP ${resp.status}` }));
}

export async function fetchEudicSnapshot(forceRefresh = false) {
  if (!isSignedIn()) return null;
  try {
    const token = await getAccessToken();
    const resp = await fetch(
      `${getApiBase()}${forceRefresh ? "/api/eudic/snapshot/refresh" : "/api/eudic/snapshot"}`,
      {
        method: forceRefresh ? "POST" : "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store"
      }
    );
    return await resp.json();
  } catch (e) {
    return { ok: false, error: e.message || "网络异常" };
  }
}

export async function fetchEudicCoreWords(limit = 30) {
  if (!isSignedIn()) return { ok: false, configured: false, words: [] };
  try {
    const token = await getAccessToken();
    const resp = await fetch(`${getApiBase()}/api/eudic/core-words?limit=${limit}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    return await resp.json();
  } catch {
    return { ok: false, configured: false, words: [] };
  }
}

// ---------- 7. 铁面单指令排课引擎（支持 3 档生活状态：保底 15m / 工作日 2 盏灯 / 充裕精力加餐） ----------
export function getNextTodoA2(currMap = {}) {
  return A2_LISTENING_LESSONS.find((l) => currMap[l.key]?.status !== "done") || null;
}

export function getNextTodoDebt(currMap = {}) {
  return MURPHY_DEBT_12_UNITS.find((u) => currMap[`murphy_debt_${u.unit}`]?.status !== "done") || null;
}

export function getNextTodoMurphy(currMap = {}) {
  return MURPHY_HIGH_VALUE_UNITS.find((u) => currMap[`murphy_${u.unit}`]?.status !== "done") || null;
}

export function buildTodayIronSchedule({
  today = shanghaiToday(),
  mode = "iron", // 'fallback' | 'iron' | 'deep'
  currMap = {},
  status = {}, // { a2DoneToday, epDoneToday, drillDoneToday, readDoneToday, speakDoneToday, diaryDoneToday, murphyDoneToday, italkiDoneToday, reviewDoneToday, writeDoneToday }
  upcomingItalki = null
} = {}) {
  const wd = weekdayMon0(today); // 0=Mon ... 6=Sun
  const nextA2 = getNextTodoA2(currMap);
  const nextDebt = getNextTodoDebt(currMap);
  const nextMurphy = getNextTodoMurphy(currMap);
  const a2RetellPayload = nextA2
    ? encodeURIComponent(JSON.stringify({
        a2_key: nextA2.key,
        a2_num: nextA2.num,
        source: `外教 A2 第 ${nextA2.num} 课`,
        title: `${nextA2.title} (${nextA2.title_cn})`,
        prompt_en: nextA2.retell_en,
        key_facts_en: nextA2.key_facts_en || "",
        cues: ["先用 1 句话交代听力场景和人物", "讲 2 个你听到的具体细节", "加 1 句你自己的真实观点或经历"]
      }))
    : "";
  const hasItalkiToday = !!(upcomingItalki && upcomingItalki.status === "scheduled" && upcomingItalki.lesson_date === today);

  if (mode === "fallback") {
    return {
      mode: "fallback",
      modeLabel: "🛡️ 15 分钟保底红线（香港出行 / 宝宝突发 / 睡眠<6h）",
      headline: "今天只守 1 条最小输出底线，点亮即今日安心收官，绝不追债、绝不内疚",
      coreTasks: [
        {
          id: "fb_diary_or_drill",
          slot: "今日唯一红线（二选一 · 5–10m）",
          title: "📝 写 3 句微日记并跟读 ≥75 分（或 5m 靶向听写）",
          desc: "记录今天哪怕 3 句真实感受（卡词写 [中文]），红笔改错后跟读 1 遍；不方便打字就点右侧进 5 分钟听写补刀。",
          passRule: "通关线：完成微日记跟读 ≥75 分，或 5m 靶向听写 ≥60 分（或 1 轮口语）即今日收官",
          minutes: 10,
          href: "diary/index.html",
          altHref: "listening/practice.html?mode=quick",
          altLabel: "改做 5m 听写",
          cta: "去写 3 句微日记 →",
          passed: !!(status.diaryDoneToday || status.drillDoneToday || status.speakDoneToday)
        }
      ],
      deepTasks: []
    };
  }

  // 工作日 2 盏核心硬灯（聚焦 4 周核心：A2 剩余课 + 核心旧债 + 陌生听写/阅读 + 独立输出；EP365 与 U44+ 留在资料库不抢主灯）
  // 严格区分「原技能通关」与「当日保底替代」，绝不冒充原课已完成！
  const anyListenToday = !!(status.a2DoneToday || status.drillDoneToday || status.epDoneToday);
  const anyOutputToday = !!(status.speakDoneToday || status.diaryDoneToday || status.italkiDoneToday);
  const a2Substituted = !status.a2DoneToday && (status.drillDoneToday || status.epDoneToday);
  const a2ListenTitle = nextA2
    ? `🎧 外教 A2 第 ${nextA2.num} 课：${nextA2.title}`
    : "🎧 外教 A2 12 课已全清！转入陌生 B1 听力实战";
  const a2ListenDesc = nextA2
    ? `打开原题盲听 → 回站答 2 道中文/英文事实核验题（证明听懂）→ 再 60s 英语独立复述（${nextA2.title_cn}）。`
    : "A2 12 课已全部清空，不再循环旧课！今天直接做 1 套未见过的 B1 靶向精听 + 事实口头复述。";
  const a2ListenHref = nextA2 ? `listening/index.html#a2-${nextA2.num}` : "listening/practice.html";
  const a2ListenCta = nextA2 ? "去攻克本课 A2 →" : "进入陌生 B1 精听 →";
  const a2ListenRule = a2Substituted
    ? `⚡ 今日听力灯已由「${status.drillDoneToday ? "5m 靶向听写" : "EP 精听"}」代为保底（注意：${nextA2 ? `外教 A2 第 ${nextA2.num} 课仍待结课` : "今日 B1 听写已达标"}，绝不代填 A2 进度）`
    : (nextA2
        ? "通关线：答对本课 2 道事实核验题（听懂）+ 60s 英语复述（≥25 词 & Band ≥4.5）；忙时可用右侧 5m 听写仅保今日灯"
        : "通关线：完成 1 套陌生听写 ≥75 分 + 至少 1 句真实跟读打分");

  const grammarLampTitle = nextDebt
    ? `📘 核心旧债清仓 · Unit ${nextDebt.unit}（${nextDebt.group}）`
    : (nextMurphy ? `📘 蓝皮书新单元 · Unit ${nextMurphy.unit}` : "📘 蓝皮书旧债全清 · 5m 无提示微日记");
  const grammarLampDesc = nextDebt
    ? `先死磕基础旧债（暂停 U44+ 顺推）：1 分钟看懂 Unit ${nextDebt.unit}（${nextDebt.title}）左页卡 → 6 题快测 ≥5/6 识别通关，再写 3 句微日记练迁移！`
    : (nextMurphy
        ? `旧债已全部销账！现在正式推进 Unit ${nextMurphy.unit}（${nextMurphy.title}）8 题真考 ≥6/8。`
        : "全部旧债与进阶单元已清仓！直接去写微日记检验无提示输出。");
  const grammarLampHref = nextDebt
    ? `grammar/index.html#debt-${nextDebt.unit}`
    : (nextMurphy ? `grammar/index.html#unit-${nextMurphy.unit}` : "diary/index.html");

  const byWeekday = [
    // Mon (0)
    [
      {
        id: "mon_a2",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: a2ListenTitle,
        desc: a2ListenDesc,
        passRule: a2ListenRule,
        substituted: a2Substituted,
        minutes: 20,
        href: a2ListenHref,
        altHref: "listening/practice.html?mode=quick",
        altLabel: "⚡ 5m 靶向听写",
        cta: a2ListenCta,
        passed: anyListenToday
      },
      {
        id: "mon_retell",
        slot: "硬任务 ② · 独立输出激活（15m）",
        title: nextA2 ? `🎙️ A2 第 ${nextA2.num} 课 · 60 秒无稿复述` : "🎙️ 60 秒无稿实战口语 + 事实复述",
        desc: nextA2
          ? "合上原文用 45–60 秒讲出刚听到的事实与你自己的真实经历，再拿 Whisper 跟读验真。"
          : "合上材料用 60 秒独立讲清今天听到的内容或最近工作里的一个真实问题。",
        passRule: status.diaryDoneToday && !status.speakDoneToday
          ? "⚡ 今日输出灯已由「微日记跟读」代为保底（口语无稿复述仍可补练，绝不代填 A2 复述）"
          : "通关线：完成 1 轮 ≥12 词口语评估（Band ≥4.0）；或写 1 篇微日记跟读 ≥75 分保今日灯",
        substituted: !status.speakDoneToday && !!status.diaryDoneToday,
        minutes: 15,
        href: nextA2 ? `speaking/index.html?retell=${a2RetellPayload}` : "speaking/index.html",
        altHref: "diary/index.html",
        altLabel: "📝 改写微日记",
        cta: nextA2 ? "开麦复述 A2 →" : "开麦练口语 →",
        passed: anyOutputToday
      }
    ],
    // Tue (1)
    [
      {
        id: "tue_dict",
        slot: "硬任务 ① · 起床第一件事（15m）",
        title: "⚡ 陌生靶向精听 · 3 句听写 + 真人跟读",
        desc: "专练「第一次听陌生材料抓漏音」：基于欧路核心词与你的真实错词动态生成，按实际空数严判（EP365 留资料库按需加餐）。",
        passRule: "通关线：听写 ≥75 分（挖空只按空判）+ 至少 1 句真实跟读录音打分（或完成外教 A2）",
        minutes: 15,
        href: "listening/practice.html",
        altHref: "listening/practice.html?mode=quick",
        altLabel: "⚡ 5m 极速版",
        cta: "开始陌生精听 →",
        passed: anyListenToday
      },
      {
        id: "tue_murphy",
        slot: "硬任务 ② · 桌旁地基（20m）",
        title: grammarLampTitle,
        desc: grammarLampDesc,
        passRule: status.diaryDoneToday && !status.murphyDoneToday
          ? "⚡ 今日第 2 灯已由「微日记跟读」保底（语法旧债单元仍待实测销账）"
          : "通关线：旧债 6 题答对 ≥5 题自动识别通关，或完成 1 篇微日记跟读 ≥75 分",
        substituted: !status.murphyDoneToday && !!status.diaryDoneToday,
        minutes: 20,
        href: grammarLampHref,
        altHref: "diary/index.html",
        altLabel: "📝 写 3 句微日记",
        cta: nextDebt ? `去清 Unit ${nextDebt.unit} 旧债 →` : "去推进蓝皮书 →",
        passed: !!(status.murphyDoneToday || status.diaryDoneToday)
      }
    ],
    // Wed (2)
    [
      {
        id: "wed_read",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: "📖 陌生短阅读 · 原文定位 + 同义替换",
        desc: "首答独立做完理解与同义替换题，错题再点长难句主干染色拆解，不逼已读懂的人瞎点按钮。",
        passRule: "通关线：站内阅读测验首次得分 ≥70 分（外链仅记阅读暴露，不送假分）",
        minutes: 20,
        href: "reading/reading.html",
        cta: "开始陌生短阅读 →",
        passed: !!status.readDoneToday
      },
      {
        id: "wed_andrea",
        slot: "硬任务 ② · 真人/实战开口（20m）",
        title: hasItalkiToday
          ? `👩‍🏫 今日已约 Andrea 课 (${upcomingItalki.lesson_time || ""})：${upcomingItalki.prep_topic || "课前预演与复盘"}`
          : "🎙️ 60 秒无稿日常 / 极简工作站会口语",
        desc: hasItalkiToday
          ? "上完 Andrea 课花 3 分钟贴入老师总结/纠错，AI 自动拆解并带例句推送欧路核心本。"
          : "不背稿！直接回答 1 个生活或后端站会短题，重点盯住过去式 -ed 与严禁 be+原形。",
        passRule: "通关线：完成 1 轮口语评估（≥12 词 & Band ≥4.0）或保存今日 Andrea 复盘",
        minutes: 20,
        href: hasItalkiToday ? "speaking/index.html#andrea-capture" : "speaking/index.html",
        altHref: "speaking/index.html#andrea-capture",
        altLabel: "📅 约课 / 复盘",
        cta: hasItalkiToday ? "进入 Andrea 复盘 →" : "开麦练 1 轮 →",
        passed: anyOutputToday
      }
    ],
    // Thu (3)
    [
      {
        id: "thu_a2",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: a2ListenTitle,
        desc: a2ListenDesc,
        passRule: a2ListenRule,
        substituted: a2Substituted,
        minutes: 20,
        href: a2ListenHref,
        altHref: "listening/practice.html?mode=quick",
        altLabel: "⚡ 5m 靶向听写",
        cta: a2ListenCta,
        passed: anyListenToday
      },
      {
        id: "thu_murphy",
        slot: "硬任务 ② · 桌旁地基（20m）",
        title: grammarLampTitle,
        desc: grammarLampDesc,
        passRule: status.diaryDoneToday && !status.murphyDoneToday
          ? "⚡ 今日第 2 灯已由「微日记跟读」保底（语法旧债单元仍待实测销账）"
          : "通关线：旧债 6 题答对 ≥5 题自动识别通关，或完成 1 篇微日记跟读 ≥75 分",
        substituted: !status.murphyDoneToday && !!status.diaryDoneToday,
        minutes: 20,
        href: grammarLampHref,
        altHref: "diary/index.html",
        altLabel: "📝 写微日记",
        cta: nextDebt ? `去清 Unit ${nextDebt.unit} 旧债 →` : "去推进蓝皮书 →",
        passed: !!(status.murphyDoneToday || status.diaryDoneToday)
      }
    ],
    // Fri (4)
    [
      {
        id: "fri_dict",
        slot: "硬任务 ① · 起床第一件事（15–20m）",
        title: "⚡ 陌生靶向听写 + 真人跟读验真",
        desc: "攻克本周积累的欧路核心词与漏听词尾，挖空/手写严判 + 至少 1 句真人跟读拿 Whisper 实测分。",
        passRule: "通关线：听写 ≥75 分 + 真实跟读打分（或 5m 极速 ≥60 分保底）",
        minutes: 20,
        href: "listening/practice.html",
        altHref: "listening/englishpod.html",
        altLabel: "资料库：EP365",
        cta: "进入陌生精听 →",
        passed: anyListenToday
      },
      {
        id: "fri_speak",
        slot: "硬任务 ② · 输出激活（15m）",
        title: "🎙️ 60 秒无稿日常 / 极简 Java 站会",
        desc: "用 3–5 句简单准确的英文讲清昨天干了啥、今天干啥，拿红笔纠错并用 Whisper 跟读 i+1 版过 ≥75 分。",
        passRule: "通关线：完成 ≥12 词口语评估（Band ≥4.0）或微日记跟读 ≥75 分",
        minutes: 15,
        href: "speaking/index.html",
        altHref: "diary/index.html",
        altLabel: "📝 写微日记",
        cta: "开麦练口语 →",
        passed: anyOutputToday
      }
    ],
    // Sat (5)
    [
      {
        id: "sat_read",
        slot: "硬任务 ① · 起床第一件事（20m）",
        title: "📖 陌生短阅读 · 同义替换 + 证据定位",
        desc: "专治长难句与同义替换，答错再拆句，标星生词自动带原句推送欧路核心本。",
        passRule: "通关线：站内阅读测验首次得分 ≥70 分",
        minutes: 20,
        href: "reading/reading.html",
        cta: "去练陌生短阅读 →",
        passed: !!status.readDoneToday
      },
      {
        id: "sat_diary",
        slot: "硬任务 ② · 真实输出（15m）",
        title: "📝 5 分钟真实英语微日记 + Whisper 跟读",
        desc: "写 4–6 句这周真实发生的事（允许 [中文] 占位），AI 红笔治时态错并完成 ≥75 分真人跟读。",
        passRule: "通关线：提交微日记并完成第 3 步 Whisper 跟读 ≥75 分（或完成 1 轮口语）",
        minutes: 15,
        href: "diary/index.html",
        altHref: "speaking/index.html",
        altLabel: "🎙️ 练口语",
        cta: "写今日微日记 →",
        passed: anyOutputToday
      }
    ],
    // Sun (6) — 严禁 1 篇微日记同时点亮两盏周日灯！清仓归清仓，独立开口/周报归开口！
    [
      {
        id: "sun_review",
        slot: "硬任务 ① · 错词与微写作清零（20m）",
        title: "🧠 本周到期错词清仓 + 靶向造句",
        desc: "把这周攒下的错词听音清仓或用 3 个到期词造句（只有首稿真正用对的词才推进 SRS）。",
        passRule: "通关线：完成一轮错词 SRS 复习或微写作 ≥60 分（日记不代替错词清仓）",
        minutes: 20,
        href: "review/index.html",
        altHref: "review/index.html?tab=write",
        altLabel: "✍️ 靶向微写作",
        cta: "开始周日清仓 →",
        passed: !!(status.reviewDoneToday || status.writeDoneToday)
      },
      {
        id: "sun_andrea_report",
        slot: "硬任务 ② · 独立开口校准 + 周报（15–25m）",
        title: hasItalkiToday
          ? `👩‍🏫 今日 Andrea 课 (${upcomingItalki.lesson_time || ""}) + AI 铁面周报`
          : "🎙️ 1 轮独立口语校准 + 本周铁面战报",
        desc: hasItalkiToday
          ? "上完 Andrea 课沉淀老师纠错并推欧路；顺手进战报页生成本周铁面周报。"
          : "不看稿录 1 段 60 秒周总结口语（留真实样本），再去战报页核验本周唯一杠杆调整。",
        passRule: "通关线：完成 1 轮独立口语评估（≥12 词 & Band ≥4.0）或今日 Andrea 课复盘",
        minutes: 20,
        href: hasItalkiToday ? "speaking/index.html#andrea-capture" : "speaking/index.html",
        altHref: "english/index.html#weekly-matrix",
        altLabel: "📊 看本周战报",
        cta: hasItalkiToday ? "进入 Andrea 复盘 →" : "录本周口语样本 →",
        passed: !!(status.speakDoneToday || status.italkiDoneToday)
      }
    ]
  ];

  const coreTasks = (byWeekday[wd] || byWeekday[0]).map((t) => ({ ...t }));
  if (hasItalkiToday && wd !== 2 && wd !== 6 && coreTasks.length >= 2) {
    coreTasks[1] = {
      id: "today_italki_booked",
      slot: `硬任务 ② · 今日已约外教课 (${upcomingItalki.lesson_time || ""})`,
      title: `👩‍🏫 Andrea 1v1 课：${upcomingItalki.prep_topic || "课前预演与课后复盘"}`,
      desc: "系统已识别你今天的约课排期：课前可做 60s 复述热身，下课花 3 分钟贴入老师总结一键入欧路！",
      passRule: "通关线：保存今日 Andrea 课后复盘或勾选外教出席",
      minutes: 30,
      href: "speaking/index.html#andrea-capture",
      altHref: nextA2 ? `speaking/index.html?retell=${a2RetellPayload}` : "speaking/index.html",
      altLabel: "课前 60s 预演",
      cta: "进入 Andrea 复盘 →",
      passed: !!status.italkiDoneToday
    };
  }

  // 🚀 充裕精力加餐档（周末/精力好可选；陪产假绝不默认高强度深潜！）
  const nextA2Second = nextA2
    ? (A2_LISTENING_LESSONS.find((l) => l.key !== nextA2.key && currMap[l.key]?.status !== "done") || null)
    : null;
  const deepTasks = mode === "deep"
    ? [
        ...(nextA2Second
          ? [{
              id: "deep_a2_sprint",
              slot: "🚀 充裕加餐块 ①（25m · 精力好可选，做完必休 5m）",
              title: `🎧 加速清 A2：再拿 1 课（第 ${nextA2Second.num} 课 ${nextA2Second.title}）`,
              desc: "趁整块精力多拿下 1 课外教 A2（2 道事实核验 + 60 秒独立复述），加速清空剩余课。",
              passRule: "加餐目标：答对 2 道事实核验 + 完成 60s 独立复述",
              minutes: 25,
              href: `listening/index.html#a2-${nextA2Second.num}`,
              cta: "再冲 1 课 A2 →",
              passed: false
            }]
          : []),
        {
          id: "deep_read_grammar",
          slot: "🚀 充裕加餐块 ②（25m · 切换模态防疲劳）",
          title: nextDebt ? `📖 加餐精读 1 篇 + 再销 1 个旧债（Unit ${nextDebt.unit}）` : "📖 加餐精读 1 篇 + 语法靶向 8 题",
          desc: "做 1 篇陌生短文理解与同义替换，再清 1 个高频红笔旧债单元。",
          passRule: "加餐目标：阅读测验 ≥70 分 + 语法旧债 ≥5/6",
          minutes: 25,
          href: "reading/reading.html",
          altHref: nextDebt ? `grammar/index.html#debt-${nextDebt.unit}` : "grammar/index.html",
          altLabel: "去清旧债",
          cta: "开始加餐阅读 →",
          passed: false
        },
        {
          id: "deep_capsule_or_ep",
          slot: "🚀 充裕加餐块 ③（20m · 输出/资料库）",
          title: "⏳ 录 1 条「30 天声音时间胶囊」或资料库 EnglishPod",
          desc: "趁安静整块时间录下本月 60 秒无稿基准口语存进时间胶囊（下月同屏 A/B 对比听进步），或按需刷 1 集 EP。",
          passRule: "加餐目标：存档 1 条声音胶囊，或完成 1 集 EP 3 句听写",
          minutes: 20,
          href: "speaking/index.html?capsule=1",
          altHref: "listening/englishpod.html",
          altLabel: "资料库 EP365",
          cta: "录声音时间胶囊 →",
          passed: false
        }
      ]
    : [];

  return {
    mode,
    modeLabel: mode === "deep"
      ? "🚀 充裕精力加餐档（精力好可选 · 每块 25m 必休 5m · 陪产不强制）"
      : "🎯 工作日铁面档（2 盏核心灯 · 35–45 分钟）",
    headline: mode === "deep"
      ? "精力充沛日：先稳稳点亮 2 盏核心主灯，有余力再按需挑下方 1–2 个加餐块"
      : "起床后碰任何杂事（Claude/海外卡/投资系统/工作群）前，先点亮下面 2 盏绿灯",
    coreTasks,
    deepTasks
  };
}

// ---------- 8. 一键生成周日铁面复盘 Markdown（彻底替代 Obsidian 手工表，直接发给教练复盘） ----------
export function buildWeeklyCoachReportMarkdown({
  today = shanghaiToday(),
  weekDays = [],
  coreCount = 0,
  eudicCount = 0,
  listenCount = 0,
  italkiCount = 0,
  a2Done = 0,
  murphyDone = 0,
  diaryCount = 0,
  avgErrorDensity = null,
  distractions = [],
  latestBench = null
} = {}) {
  const mon = mondayOf(today);
  const sun = addDays(mon, 6);
  const hdr = `| 项目 | 一 | 二 | 三 | 四 | 五 | 六 | 日 |`;
  const sep = `| --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: |`;
  const row = (name, fn) => `| ${name} | ${weekDays.map((d) => (fn(d) ? "✅" : (d.date > today ? "·" : "❌"))).join(" | ")} |`;

  return [
    `# XHX Learn 每周铁面战报（${mon} ~ ${sun}）`,
    "",
    `> 核心提分达标：**${coreCount} / 7 天** ｜ 外教 1v1：**${italkiCount} 节** ｜ 微日记：**${diaryCount} 篇** ｜ 欧路保温：**${eudicCount}/7** ｜ 每日听力保温：**${listenCount}/7**`,
    `> 里程碑进度：外教 A2 **${a2Done}/12 课** ｜ Murphy 蓝皮书 Unit 44+ **${murphyDone} 单元** ｜ 近 7 天语法错误密度：**${avgErrorDensity != null ? `${avgErrorDensity} 次/百词` : "待积累"}** ｜ 外部盲测基线：**${latestBench ? `${latestBench.overall_band} (${latestBench.test_date})` : "4.25 (2026-07-12)"}**`,
    "",
    hdr,
    sep,
    row("🎧 精听 / A2 听力", (d) => d.listening),
    row("🎙️ 开口 / 外教 1v1", (d) => d.speaking || d.italki),
    row("📝 5m 英语微日记", (d) => d.diary),
    row("📖 主动阅读", (d) => d.reading),
    row("📘 Murphy 蓝皮书", (d) => d.murphy),
    row("🛡️ 保温：欧路 40 词", (d) => d.eudic),
    row("🛡️ 保温：每日听力", (d) => d.extListen),
    "",
    `**本周逃避 / 分心审计（未亮灯原因）**：${distractions.length ? distractions.join("；") : "暂无记录"}`,
    "",
    `请根据以上真实数据，按《学习路线校验机制》信号闸门帮我复盘本周，并给出下周唯一最该调整的 1 个动作。`
  ].join("\n");
}
