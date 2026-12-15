import type { ArcadeBonusMode } from '@/type';

/** 【补充说明】用途：水果机概率模型的维护入口；使用场景：开奖、规则说明和离线配平脚本；使用说明：修改后须重新生成fruitMachineOdds.ts并通过逐门精确RTP测试，不按注单或历史输赢调整。 */
export const FRUIT_MATH_SETTINGS = { version: 1, luckChanceBps: 3000, targetReturnPercent: 96 } as const;

/** 【补充说明】MA68K商品说明确认火车为5–8灯；转两圈和双汽笛后的720ms起步是本试玩的声光编排，动画和试听共用。 */
/** 【补充说明】本试玩现按用户要求固定3节，覆盖上述原机灯数；动画和试听均读取lights，不再随机长度。 */
export const FRUIT_TRAIN = { lights: 3, laps: 2, introMs: 720 } as const;

/** 【补充说明】怀旧节目合集的试玩规则，并非声称某一原机统一标准；权重、说明、语音与 UI 名称共用此表。BAR 射灯由普通 BAR 触发，不参与 LUCK 抽奖。 */
/** 【补充说明】weight现为整数票数，总计1000：400票=40%，112票=11.2%，1票=0.1%；UI百分比由票数派生，抽奖不用浮点权重。 */
export const ARCADE_PROGRAMS: Record<ArcadeBonusMode, { label: string; weight: number; description: string; voice: string }> = {
  train: { label: '开火车', weight: 400, description: '先语音报奖、鸣两声汽笛，再让固定3盏灯成串绕盘移动，减速后一起停下。停点按固定权重选择，按最终亮灯累计派奖；LUCK不计奖、不连锁触发。', voice: '开火车啦！' },
  luckyLight: { label: '幸运送灯', weight: 400, description: '灯光快速再跑一圈，最后只点亮一个大图标格；按固定权重选取，高倍率格更少见。', voice: '幸运送灯，好运来啦！' },
  smallFour: { label: '小四喜', weight: 112, description: '本试玩版随机点亮四个不同的普通小图标格，不含BAR，每格按2倍计奖；仅对已下注图案派奖。', voice: '小四喜来啦！' },
  bigFour: { label: '大四喜', weight: 20, description: '点亮分散在四边的四个大苹果，每格5倍，苹果累计返回20倍积分。', voice: '大四喜来啦！' },
  bigThree: { label: '大三元', weight: 20, description: '大西瓜、大双星、大双7各点亮一格，分别按对应倍率派奖。', voice: '大三元来啦！' },
  smallThree: { label: '小三元', weight: 20, description: '大橙子、大芒果、大铃铛各点亮一格，分别按对应倍率派奖。', voice: '小三元来啦！' },
  scatter: { label: '天女散花', weight: 20, description: '随机点亮5个不同计奖格，逐个打点，同一图案多格分别计奖。', voice: '天女散花，送好运啦！' },
  sixLuck: { label: '六六大顺', weight: 1, description: '随机选择起点，沿盘面依次点亮6个相邻计奖格，经过LUCK时跳过。', voice: '六六大顺来啦！' },
  fourSeas: { label: '纵横四海', weight: 1, description: '盘面上、右、下、左四边各随机点亮一个计奖格，共4格。', voice: '纵横四海来啦！' },
  eightTreasures: { label: '天龙八部', weight: 1, description: '八种图案各点亮一个大图标，共8格，每种图案都有一格参与计奖。', voice: '天龙八部来啦！' },
  nineLamps: { label: '九莲宝灯', weight: 1, description: '随机选择起点，沿盘面依次点亮9个相邻计奖格，经过LUCK时跳过。', voice: '九莲宝灯，大奖来啦！' },
  smallSlam: { label: '小满贯', weight: 1, description: '点亮全部8个小图标格，两个小BAR分别按50、25倍，其余小图标按2倍累计派奖。', voice: '小满贯来啦！' },
  fortune: { label: '财神赐福', weight: 1, description: '随机点亮8个不同计奖格，逐个打点并累计派奖。', voice: '财神赐福，恭喜发财！' },
  lightning: { label: '霹雳闪电', weight: 1, description: '随机点亮一个计奖格，该格原本的派奖翻倍；未下注该图案不派奖。', voice: '霹雳闪电，奖励翻倍！' },
  grandSlam: { label: '大满贯', weight: 1, description: '点亮全部22个计奖格，按已下注图案的各格倍率累计派奖，LUCK不计奖。', voice: '大满贯！恭喜恭喜！' },
  barShoot: { label: 'BAR牵BAR', weight: 0, description: '普通开奖命中100倍大BAR，再送一个小BAR；本试玩在50倍、25倍小BAR中等概率选择。命中任一小BAR则送100倍大BAR。保留原奖，两格分别计奖，追加不连锁触发。', voice: 'BAR送灯，继续中大奖！' },
};
