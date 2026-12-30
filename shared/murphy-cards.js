// XHX Learn v4.4 专属个人语法资产引擎：
// 1) Murphy《English Grammar in Use (5th Ed.)》40 个核心单元（12 重灾旧债 + 28 高价值新单元）1 分钟左页精讲速查卡
// 2) 小海兄真实历史 8 大顽固病灶自动扫描雷达（融合 Murphy U1–43 红笔错题 + Andrea 6 节真课纠错 + 近 14 天实战输出）
import { addDays, shanghaiToday, wkClassify } from "./config.js";

export const MURPHY_UNIT_GUIDES = {
  // ===== 轨 1：U1–43 红笔重灾旧债 12 单元 =====
  3: {
    core: "进行时 (am/is/are doing) 表「此刻正在发生或暂时状态」；一般现在时 (do/does) 表「长期习惯、事实、反复发生」。第三人称单数务必加 -s/-es。",
    wrong: "Look! The water boils. / He phone his mom every Sunday.",
    right: "Look! The water is boiling. / He phones his mom every Sunday.",
    trap: "你的高频坑：口语常把日常习惯说成 I'm working 13 hours every day 或三单漏 -s（starts / stays / flows）。"
  },
  5: {
    core: "一般过去时用于「已结束的过去动作」，常见明确过去时间（yesterday / last week / ago / in 2024）。疑问和否定用 did / didn't + 动词原形。",
    wrong: "Did you went there yesterday? / I spend two hours and sleep late.",
    right: "Did you go there yesterday? / I spent two hours and slept late.",
    trap: "你的 U5 曾错 14 题：死记高频不规则过去式 took / slept / fell / threw / caught / spent / flew / felt，且 did 后绝不加过去式！"
  },
  10: {
    core: "have been doing 强调「动作持续了多久 / 过程本身」（How long?）；have done 强调「结果 / 完成了多少次或多少量」（How many / How much?）。",
    wrong: "I have been writing three emails today. / I have been knowing him for 5 years.",
    right: "I have written three emails today. / I have known him for 5 years.",
    trap: "你 10/17 测验 5 题错 4 题！看到具体数量（3 emails / twice）或状态动词（know / believe / have），铁律只用 have done。"
  },
  13: {
    core: "have done 连接过去与现在（没提具体过去时间，强调现在的结果）；did 只讲过去发生的事（有 yesterday / ago / when / last... 绝不能用 have done）。",
    wrong: "I have finished the task yesterday. / When have you arrived?",
    right: "I finished the task yesterday. / When did you arrive?",
    trap: "铁律：句子里只要出现 yesterday / last night / two days ago / When...?，立刻切一般过去时！"
  },
  14: {
    core: "未结束的时间段（today / this week / recently / so far）可用 have done；已彻底结束的时间段（yesterday / last month / in 2020）只能用一般过去时。",
    wrong: "I haven't seen Tom last week. / Did you drink coffee today?（现在才上午）",
    right: "I didn't see Tom last week. / Have you had coffee today?",
    trap: "判断时间窗口「现在关没关门」：今年还没过完用 this year + have done；去年关门了用 last year + did。"
  },
  17: {
    core: "表「拥有/状态」时 have 与 have got 互通（I don't have = I haven't got）；但表「动作」（吃早饭/洗澡/休息/开会）只能用 have，绝不能用 have got！",
    wrong: "I've got breakfast at 7:30 every day. / Have you a car?",
    right: "I have breakfast at 7:30 every day. / Do you have a car? (或 Have you got a car?)",
    trap: "口语最稳用美式/通用 do you have / I don't have，过去时一律用 had / didn't have（绝无 had got）。"
  },
  19: {
    core: "已和别人约好/敲定日程的个人安排用现在进行时（I'm meeting Andrea tonight）；火车/航班/会议/课程的固定时刻表用一般现在时（The train leaves at 8）。",
    wrong: "I will meet my friend at 7 tonight（已敲定）. / The flight is leaving at 9:30 tomorrow.",
    right: "I'm meeting my friend at 7 tonight. / The flight leaves at 9:30 tomorrow.",
    trap: "别什么将来都只会用 will！敲定的约会/会议用 be doing，固定时刻表用动词原形/三单。"
  },
  24: {
    core: "will be doing 表「将来某一刻正在进行」；will have done 表「到将来某时间点之前已经完成」（常配 by tomorrow / by next Friday）。",
    wrong: "By next Friday, I will finish the migration.",
    right: "By next Friday, I will have finished the migration. / At 10 tomorrow, I'll be attending a standup.",
    trap: "海外远程工作发延期/排期邮件神句：By the end of this week, we will have deployed the fix."
  },
  31: {
    core: "have to 偏外部规则/客观必须；must 偏说话人主观强烈要求。否定天差地别：don't have to =「不必」；mustn't =「严禁/千万别」！过去时只能用 had to。",
    wrong: "You mustn't come if you're busy（想说不必）. / Yesterday I must work late.",
    right: "You don't have to come if you're busy. / Yesterday I had to work late.",
    trap: "千万别把「不需要」说成 mustn't！且 must 没有过去式，过去必须做一律用 had to。"
  },
  39: {
    core: "与「现在事实相反」的虚拟：if 从句和 wish 后全部退回一般过去时（be 动词常用 were），主句用 would / could + 动词原形。",
    wrong: "If I have more time, I will travel more. / I wish I know his number.",
    right: "If I had more time, I would travel more. / I wish I knew his number.",
    trap: "口诀：假想现在的反面，时态往后退一步（do → did，can → could，will → would）。"
  },
  40: {
    core: "与「过去事实相反」的懊悔/假设：if 从句和 wish 后退回过去完成时 had + 过去分词；主句用 would have + 过去分词。",
    wrong: "If I knew about the bug yesterday, I would fix it. / I wish I didn't say that.",
    right: "If I had known about the bug yesterday, I would have fixed it. / I wish I hadn't said that.",
    trap: "你 U40 红笔 10 错：只要是后悔「过去已经发生的事」，前后半句都要带 had / would have + 过去分词！"
  },
  43: {
    core: "被动语态核心骨架永远是「be（随各时态变化）+ 过去分词」：情态 be done、进行 is/was being done、完成 has/have been done。",
    wrong: "The server is building now. / The bug has fixed already.",
    right: "The server is being built now. / The bug has been fixed already.",
    trap: "你的 U43 红笔 12 错：检查两个必选项——① be 形态对不对（being/been/be）② 动词是不是真过去分词（built/written/broken）。"
  },

  // ===== 轨 2：Unit 44–120 雅思高价值 28 单元 =====
  44: {
    core: "有些动词可带双宾语（give/ask/offer/pay/show），被动通常以「人」作主语更自然（I was given...）；born 永远用过去被动 was/were born；口语突发事故常用 get done。",
    wrong: "I born in 1993. / He was give two weeks to finish it.",
    right: "I was born in 1993. / He was given two weeks to finish it. / My phone got stolen.",
    trap: "雅思口语高频错：永远说 I was born in...，绝不说 I born 或 I am born。"
  },
  45: {
    core: "客观转述观点两大高分句型：① It is said/believed/reported that + 完整句；② 主语 + is said/expected/supposed to do。be supposed to 还可表「理应/按规定应该」。",
    wrong: "It is said he to be rich. / You suppose to arrive at 9.",
    right: "It is said that he is rich. / He is said to be rich. / You are supposed to arrive at 9.",
    trap: "雅思写作 Task 2 客观论证神句：It is widely believed that...；注意 be supposed to 不能漏 be 和 -d！"
  },
  46: {
    core: "have something done 表示「请别人替你做某事（花钱/委托服务）」或「遭遇不幸的事」。结构：have + 宾语(物) + 过去分词。",
    wrong: "I cut my hair yesterday（听起来像自己拿剪刀剪）. / I had repaired my car.",
    right: "I had my hair cut yesterday. / I had my car repaired. / He had his wallet stolen.",
    trap: "语序死记：物在前、过去分词在后！have [the bug] [fixed]，绝不是 have fixed the bug。"
  },
  47: {
    core: "转述别人过去说的话（He said that...），从句时态通常整体往后退一步（am→was, do→did, have done→had done, will→would, can→could）。",
    wrong: "She said she is tired and will go home.",
    right: "She said (that) she was tired and would go home.",
    trap: "口语讲经历、复述外教/同事原话时，主句是 said/told，后面从句记得跟着变过去时！"
  },
  48: {
    core: "say 不直接跟人（say to sb 或直接 say that...）；tell 后面必须跟人（tell sb that...）。转述命令/建议用 tell/ask sb (not) to do。",
    wrong: "He said me that he was busy. / The doctor told me don't stay up late.",
    right: "He told me that he was busy. / The doctor told me not to stay up late.",
    trap: "黄金区分：say + 内容；tell + 人 + 内容；否定祈使转述用 not to do。"
  },
  49: {
    core: "一般疑问句必须把助动词/be/情态动词提前到主语前（Do you...? / Where did he go?）；只有「who/what 本身作主语」时不用加 do/did（Who called you?）。",
    wrong: "Where you live? / Who did call you last night?",
    right: "Where do you live? / Who called you last night? / Who did you call last night?",
    trap: "问「谁打了电话（主语）」直接 Who called you?；问「你打给谁（宾语）」才用 Who did you call?"
  },
  50: {
    core: "礼貌问句与宾语从句（Do you know / Could you tell me / I don't know + 疑问词）后面必须恢复「陈述语序（主语 + 动词）」，绝不再倒装！",
    wrong: "Do you know where does he live? / Could you tell me what time is it?",
    right: "Do you know where he lives? / Could you tell me what time it is?",
    trap: "雅思口语与职场英文最易暴露中式语序的坑！看到 Do you know / I wonder，后面立刻取消倒装、还原三单 -s。"
  },
  53: {
    core: "enjoy / mind / suggest / avoid / finish / consider / stop（停止正在做的事）等高频动词后必须接动名词 -ing，绝不能接 to do！",
    wrong: "I enjoy to watch tech videos. / I suggest to deploy it tomorrow.",
    right: "I enjoy watching tech videos. / I suggest deploying it tomorrow. / Would you mind closing the window?",
    trap: "工作高频必背三连：suggest doing / avoid doing / finish doing。"
  },
  54: {
    core: "decide / hope / plan / manage / fail / promise / refuse / afford / offer 等动词后必须接不定式 to do；否定形式把 not 放在 to 前面（decide not to do）。",
    wrong: "We decided refactoring the service. / I promised to not be late.",
    right: "We decided to refactor the service. / I promised not to be late. / We managed to fix it.",
    trap: "manage to do =「设法成功做到」（极地道，海外面试排障复盘必用！）。"
  },
  55: {
    core: "want / ask / expect / allow / encourage / remind / advise 等动词接「某人做某事」时用 verb + sb + to do；绝不能用 want that sb do。",
    wrong: "My manager wants that I finish it today. / The system doesn't allow users upload large files.",
    right: "My manager wants me to finish it today. / The system doesn't allow users to upload large files.",
    trap: "中文常直译「我希望你…」，英语铁律 I want you to... / I'd like you to...（绝无 want that）。"
  },
  56: {
    core: "remember / regret / go on 后接 -ing 表「已经发生过的事」；接 to do 表「接下来要去做的事」。",
    wrong: "I remember to lock the door earlier（想说记得锁过）. / Please remember locking the door tonight.",
    right: "I remember locking the door earlier. / Please remember to lock the door tonight.",
    trap: "口诀：-ing 回头看（做过了），to do 往前看（待办任务）。"
  },
  57: {
    core: "try to do = 努力设法做；try doing = 试着做某种办法看管不管用。need to do = 人需要做；sth needs doing = 某物需要被处理（表被动）。",
    wrong: "The cache needs to clear. / Try to restart the server to see if it helps.",
    right: "The cache needs clearing (或 needs to be cleared). / Try restarting the server to see if it helps.",
    trap: "职场排障超地道表达：Try clearing the cache and see if the latency drops."
  },
  60: {
    core: "铁律：任何介词（in / on / at / for / about / of / without / before / after / by / instead of）后面只要跟动词，100% 必须变成 -ing！",
    wrong: "Thank you for help me. / She left without say goodbye. / Before deploy, run tests.",
    right: "Thank you for helping me. / She left without saying goodbye. / Before deploying, run tests.",
    trap: "雅思写作高频提分结构：By doing X, ... / Instead of doing X, ... / Without doing X, ...。"
  },
  61: {
    core: "used to do =「过去常常（现在不了）」；be/get used to + 名词/doing =「习惯于…」（这里的 to 是介词，后面必须加 -ing！）。",
    wrong: "I'm used to work remotely. / I used to living in Beijing.",
    right: "I'm used to working remotely. / I used to live in Beijing. / You'll soon get used to the pace.",
    trap: "你 Andrea 课上练过 used to！看到前面有 am/is/are/get，后面的动词必须加 -ing。"
  },
  69: {
    core: "可数名词单数不能裸奔（前面必须有 a/an/the/my 等）；不可数名词（advice / information / news / furniture / work / traffic / progress）绝不加 a/an 也不加 -s！",
    wrong: "He gave me a good advice and many useful informations.",
    right: "He gave me some good advice (a piece of advice) and a lot of useful information.",
    trap: "中国考生雅思写作必扣分黑名单：advice / information / equipment / feedback / progress 全是不可数！"
  },
  70: {
    core: "许多名词兼有可数（具体一件/一杯）与不可数（抽象材料/概念）两种含义，如 experience（经历 vs 经验）、paper（报纸/论文 vs 纸）、time（次数 vs 时间）、work（作品 vs 工作）。",
    wrong: "I have many working experiences in Java.",
    right: "I have a lot of experience in Java. / It was a great experience.",
    trap: "简历与面试生死句：说工作经验用不可数 experience（不加 s），说一次难忘经历才说 a memorable experience。"
  },
  72: {
    core: "a/an 表「泛指某一个（听者还不知道是哪一个）」；the 表「特指双方都知道的那个、或前文刚提过的那个、或独一无二的事物」。",
    wrong: "I stayed at hotel near station. Hotel was clean.",
    right: "I stayed at a hotel near the station. The hotel was clean.",
    trap: "首次提及用 a/an，第二次再提用 the；说话人心里默认“你懂我指哪个”（the station / the kitchen / the backend）用 the。"
  },
  73: {
    core: "the 用在语境唯一的事物（the sun / the internet / the government）、最高级（the best）、序数词（the first）以及“具体某一个”场所（the bank / the airport）。",
    wrong: "Internet changed world. / This is best solution.",
    right: "The internet changed the world. / This is the best solution.",
    trap: "固定搭配记牢：on the internet / in the morning / at the same time / the same as。"
  },
  75: {
    core: "谈论「泛指一类人或事物」时，复数名词和不可数名词前面绝对不加 the！只有特指「这一批/这里的」时才加 the。",
    wrong: "I'm afraid of the dogs. / The life is busy. / The children learn fast.",
    right: "I'm afraid of dogs. / Life is busy. / Children learn fast.（对比：The children in this class learn fast.）",
    trap: "雅思写作 Task 2 泛指概念（technology / education / remote workers / young people）千万别画蛇添足加 the！"
  },
  92: {
    core: "定语从句用来给名词加修饰：指人用 who/that，指物用 which/that；关系代词在从句里已经充当了主语或宾语，从句里绝不能再重复写 it / them / him！",
    wrong: "The bug which I fixed it yesterday came back. / The woman which lives next door is nice.",
    right: "The bug that/which I fixed yesterday came back. / The woman who lives next door is nice.",
    trap: "中国学生头号中式病句：定语从句末尾多写一个 it（the book that I bought it ❌）！"
  },
  93: {
    core: "当关系代词 who/which/that 在定语从句里作「宾语」（后面紧跟另一个主语）时，口语里通常直接省略更地道；作主语时不可省略。",
    wrong: "The engineer works on this service is away（缺主语关系词）.",
    right: "The engineer who works on this service is away. / The hotel (that) we stayed at was quiet.",
    trap: "口语提速利器：the hotel we stayed at / the movie I watched / the bug I fixed（省掉 that 超自然）。"
  },
  94: {
    core: "whose 表「谁的/其…的」（后接名词）；where 表「在那个地方」（相当于 in/at which，从句里不再写 there）。",
    wrong: "The city where I live there is peaceful. / A team which its culture is open.",
    right: "The city where I live is peaceful. / A team whose culture is open.",
    trap: "where 已经自带「在那里」的意思，从句末尾绝不能再加 there 或 in！"
  },
  95: {
    core: "逗号隔开的「非限定定语从句」只是补充额外信息：必须用 who/which（绝不能用 that，也不能省略！）。逗号 + which 还可指代前面整件事，是雅思写作 7.0 杀手锏！",
    wrong: "He missed the deadline, that caused a delay.",
    right: "He missed the deadline, which caused a delay. / My sister, who lives in Shanghai, is visiting us.",
    trap: "铁律：逗号后面永远不用 that！写作里多用「完整句, which allows/enables/reduces...」轻松拉高语法分。"
  },
  113: {
    core: "although / though / even though 是连词，后接「完整句子」，且绝不和 but 连用！despite / in spite of 是介词，后只接「名词或 -ing」（或 the fact that + 句子）。",
    wrong: "Although he was tired, but he kept coding. / Despite it rained, we went out.",
    right: "Although he was tired, he kept coding. / Despite the rain (Despite raining), we went out.",
    trap: "雅思写作最易犯的两个致命硬伤：although...but ❌ 与 despite + 完整句 ❌。"
  },
  114: {
    core: "in case =「以防万一（提前做准备）」，后面常接一般现在时表将来（绝不用 will）；注意区分 if（如果发生才做）与 in case（不管发不发生先防着）。",
    wrong: "Take an umbrella in case it will rain.",
    right: "Take an umbrella in case it rains. / We added a fallback in case the API fails.",
    trap: "后端面试超自然句型：We keep a rollback URL in case the new domain fails."
  },
  115: {
    core: "unless = if...not（除非/如果不）；as long as / provided (that) = 只要。这组条件连词后面和 if 一样，用「一般现在时表将来」（主将从现），绝不加 will！",
    wrong: "We can't ship unless the tests will pass. / You can work remotely as long as you will deliver on time.",
    right: "We can't ship unless the tests pass. / You can work remotely as long as you deliver on time.",
    trap: "unless 本身已含否定，后面别再套双重否定导致句意绕晕。"
  },
  116: {
    core: "as 作连词两大高频用法：① 表「正当…同时」（As I was walking home...）；② 表「因为（= because）」（As I was tired, I went to bed early.）。",
    wrong: "As a developer, so I read logs every day.",
    right: "As I was tired, I went to bed early. / As time goes by, speaking becomes more natural.",
    trap: "和 because 一样，as 表原因时绝对不能和 so 连用！"
  },
  119: {
    core: "during + 名词（在某段时间/活动期间）；for + 具体时长（多久）；while + 完整句子/doing（在…进行期间）。",
    wrong: "I fell asleep during I was watching the movie. / I stayed in Hong Kong during three days.",
    right: "I fell asleep while I was watching the movie. / I fell asleep during the movie. / I stayed in Hong Kong for three days.",
    trap: "三词秒分口诀：for 接数字时长，during 接名词，while 接主谓动作。"
  }
};

// 小海兄专属 8 大真实历史顽固病灶（有分子分母的诚实雷达：绝不靠无关听写自动变绿，未测就是未测！）
export const PERSONAL_DEFECT_RADAR = [
  {
    id: "past_ed",
    name: "过去式 -ed 与不规则动词",
    origin: "Murphy U5 红笔 14 错 + 听写漏尾音",
    debtUnit: 5,
    href: "grammar/index.html#debt-5",
    tagRe: /过去式|过去时|不规则|-ed|past simple|did|didn't/i,
    diffRe: /\b(went|took|slept|fell|threw|caught|spent|flew|felt|made|saw|found|had|did|[a-z]{3,}ed)\b/i,
    wkKey: "ed"
  },
  {
    id: "be_base_verb",
    name: "严禁 be + 动词原形",
    origin: "Andrea 外教 6 课高频纠错（I'm feel / I am work）",
    debtUnit: null,
    href: "speaking/index.html",
    tagRe: /be\s*\+\s*动词原形|be.*原形|系动词/i,
    diffRe: /\b(i'?m\s+(feel|work|like|go|want|think|live|have|need)|am\s+(feel|work|like|go|want|think)|is\s+(work|go|like|want))\b/i
  },
  {
    id: "habit_will",
    name: "个人日常作息默认用一般现在时",
    origin: "Andrea 第 4/5 课实测（描述日常习惯用一般现在时 / 过去用 used to）",
    debtUnit: null,
    href: "speaking/index.html",
    tagRe: /日常.*will|习惯.*will|used to|一般现在时.*习惯/i,
    diffRe: /\b(will|used to)\b/i
  },
  {
    id: "third_person_s",
    name: "三单漏 -s / has / does",
    origin: "Murphy U3 红笔 12 错（phones / flows / does）",
    debtUnit: 3,
    href: "grammar/index.html#debt-3",
    tagRe: /三单|第三人称|主谓一致|has\/have|does\/do/i,
    diffRe: /\b(has|does|goes|takes|makes|works|checks|stays|phones|flows)\b/i
  },
  {
    id: "perfect_vs_cont",
    name: "have done vs have been doing",
    origin: "Murphy U10 测验 5 题错 4 题 + 完成时混过去式",
    debtUnit: 10,
    href: "grammar/index.html#debt-10",
    tagRe: /完成时|have done|have been|present perfect|过去分词/i,
    diffRe: /\b(have|has)\s+(been|[a-z]+ed|done|gone|seen|written|known|taken|made|worked)\b/i
  },
  {
    id: "articles",
    name: "冠词 a / an / the 遗漏吞音",
    origin: "Murphy U1–43 书写纪律 + 精听弱读吞音",
    debtUnit: null,
    href: "grammar/index.html#unit-72",
    tagRe: /冠词|article|\ba\/an\b/i,
    diffRe: /\b(a|an|the)\b/i,
    wkKey: "articles"
  },
  {
    id: "collocation_ed_ing",
    name: "直译词对与 -ed/-ing 形容词",
    origin: "Andrea 第 3/6 课（stay at vs live at / tired vs tiring）",
    debtUnit: null,
    href: "speaking/index.html",
    tagRe: /搭配|介词|直译|collocation|-ed\/-ing|形容词/i,
    diffRe: /\b(stay|live|rent|lease|tired|tiring|bored|boring|interested|interesting)\b/i,
    wkKey: "prep"
  },
  {
    id: "conditional_wish",
    name: "虚拟语气与被动语态漏形态",
    origin: "Murphy U39/40/43 红笔累计 32 错",
    debtUnit: 40,
    href: "grammar/index.html#debt-40",
    tagRe: /虚拟|wish|conditional|被动|passive/i,
    diffRe: /\b(wish|would have|had known|were|been done|being done)\b/i
  }
];

function extractDiffText(orig, fix) {
  const a = String(orig || "").toLowerCase().replace(/[^a-z'\s-]/g, " ").split(/\s+/).filter(Boolean);
  const b = String(fix || "").toLowerCase().replace(/[^a-z'\s-]/g, " ").split(/\s+/).filter(Boolean);
  const cntA = new Map();
  const cntB = new Map();
  for (const w of a) cntA.set(w, (cntA.get(w) || 0) + 1);
  for (const w of b) cntB.set(w, (cntB.get(w) || 0) + 1);
  const diff = [];
  for (const [w, n] of cntA) {
    if ((cntB.get(w) || 0) < n) diff.push(w);
  }
  for (const [w, n] of cntB) {
    if ((cntA.get(w) || 0) < n) diff.push(w);
  }
  return diff.join(" ");
}

export function matchDefectFix(def, { ruleTag = "", orig = "", fix = "" }) {
  if (ruleTag && def.tagRe && def.tagRe.test(ruleTag)) return true;
  // 若已有明确 rule_tag 且属于其它语法类别，绝不靠词面误伤（例：过去式改 I go to the gym -> I went to the gym 绝不误命中冠词！）
  if (ruleTag && String(ruleTag).trim().length >= 2) {
    const diffOnly = extractDiffText(orig, fix);
    return !!(diffOnly && def.diffRe && def.diffRe.test(diffOnly) && !/\b(a|an|the)\b/i.test(def.diffRe.source));
  }
  const diffOnly = extractDiffText(orig, fix);
  if (diffOnly && def.diffRe && def.diffRe.test(diffOnly)) return true;
  if (def.id === "be_base_verb" && def.diffRe.test(String(orig || ""))) return true;
  return false;
}

export function computePersonalDefectStatus({
  diaries = [],
  speaks = [],
  sdRows = [],
  currMap = {},
  today = shanghaiToday()
} = {}) {
  const d14 = addDays(today, -13);
  const recentDiaries = (diaries || []).filter((d) => d.entry_date && d.entry_date >= d14);
  const recentSpeaks = (speaks || []).filter((s) => s.speak_date && s.speak_date >= d14);
  const recentSd = (sdRows || []).filter((r) => r.drill_date && r.drill_date >= d14);

  return PERSONAL_DEFECT_RADAR.map((def) => {
    let hits = 0;
    let testedOpportunities = 0;
    let lastSample = "";

    for (const d of recentDiaries) {
      let diaryTouched = false;
      for (const f of d.grammar_fixes || []) {
        if (matchDefectFix(def, { ruleTag: f.rule_tag || "", orig: f.original || "", fix: f.fix || "" })) {
          hits++;
          diaryTouched = true;
          if (!lastSample && f.original && f.fix) lastSample = `${f.original} → ${f.fix}`;
        }
      }
      if (diaryTouched) testedOpportunities++;
    }
    for (const s of recentSpeaks) {
      let speakTouched = false;
      for (const f of s.feedback?.fixes || []) {
        if (matchDefectFix(def, { ruleTag: f.rule_tag || "", orig: f.you_said || "", fix: f.better || "" })) {
          hits++;
          speakTouched = true;
          if (!lastSample && f.you_said && f.better) lastSample = `${f.you_said} → ${f.better}`;
        }
      }
      if (speakTouched) testedOpportunities++;
    }
    if (def.wkKey) {
      for (const r of recentSd) {
        for (const m of r.mistakes || []) {
          if (wkClassify(m.expected) === def.wkKey) {
            hits++;
            testedOpportunities++;
            if (!lastSample && m.expected) lastSample = `漏听「${m.expected}」`;
          }
        }
      }
    }

    const debtCleared = def.debtUnit ? currMap[`murphy_debt_${def.debtUnit}`]?.status === "done" : false;
    // 铁律：绝不靠“3 条无关无错听写”把未测结构标绿！没有独立验证样本就诚实显示「未测」；
    // 单过选择题销账只标「识别通过 · 待口语/日记验证」，绝不冒充已稳住！
    let status = "untested"; // red | recognition | untested | cured
    let statusLabel = "⚪ 未测（近14天无针对性样本）";
    if (hits > 0) {
      status = "red";
      statusLabel = `🔴 近14天复发 ${hits} 次`;
    } else if (debtCleared) {
      status = "recognition";
      statusLabel = "🟡 单元识别通过 · 待输出复测";
    }

    return {
      ...def,
      hits,
      opportunities: testedOpportunities,
      debtCleared,
      lastSample,
      status,
      statusLabel
    };
  });
}
