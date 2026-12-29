import type { ChallengeDefinition, ChallengeId, ChallengeRecord, MedalTier } from "../types";

export const CHALLENGES_STORAGE_KEY = "orne_pluie_challenges_v1";

export const CHALLENGES: ChallengeDefinition[] = [
  {
    id: "t1_t3_sprint",
    code: "CH-01",
    tag: "赛段冲刺 · SECTOR",
    title: "暴雨 T1–T3 重刹冲刺",
    subtitle: "210 km/h 滚动起跑杀入 T1 发夹弯，连切 T2–T3 湿滑 S 弯冲向计时龙门",
    goalSummary: "1,060m 暴雨赛段计时（目标 ≤ 20.50s 摘金）",
    kind: "sector_time",
    direction: "forward",
    weather: "storm",
    compound: "inter",
    difficulty: "pro",
    laps: 1,
    startS: 460,
    startLat: -1.8,
    rollingSpeedKmh: 210,
    targetFinishS: 1520,
    aiCount: 0,
    playerGridSlot: 1,
    initialWingHealthPct: 100,
    goldTarget: 20.5,
    silverTarget: 23.5,
    bronzeTarget: 27.5,
    goldLabel: "≤ 20.50s",
    silverLabel: "≤ 23.50s",
    bronzeLabel: "≤ 27.50s",
  },
  {
    id: "slicks_gamble",
    code: "CH-02",
    tag: "末圈策略 · SLICKS",
    title: "最后一圈软胎豪赌",
    subtitle: "阴雨湿滑赛道冒死换上红标 Soft 干胎！避开深水洼防打滑，1 圈绝杀半雨胎头车",
    goalSummary: "P2 滚动起步 · 1 圈内反超 P1 夺冠",
    kind: "race_position",
    direction: "forward",
    weather: "drizzle",
    compound: "soft",
    difficulty: "pro",
    laps: 1,
    startS: 3825,
    startLat: -2.4,
    rollingSpeedKmh: 195,
    aiCount: 4,
    playerGridSlot: 2,
    initialWingHealthPct: 100,
    aiCompounds: "inter",
    goldTarget: 1,
    silverTarget: 2,
    bronzeTarget: 3,
    goldLabel: "P1 夺冠",
    silverLabel: "P2 完赛",
    bronzeLabel: "P3 登台",
  },
  {
    id: "night_damaged_p1",
    code: "CH-03",
    tag: "夜雨防守 · SURVIVAL",
    title: "午夜暴雨残翼守 P1",
    subtitle: "午夜暴雨灯塔光柱下，左侧前翼已碰撞弯折（62% 耐久），下压力锐减死守 1 圈冠军！",
    goalSummary: "P1 领跑起步 · 残翼顶住 3 台后车夜雨强攻",
    kind: "race_position",
    direction: "forward",
    weather: "night_storm",
    compound: "wet",
    difficulty: "pro",
    laps: 1,
    startS: 3845,
    startLat: 1.4,
    rollingSpeedKmh: 185,
    aiCount: 3,
    playerGridSlot: 1,
    initialWingHealthPct: 62,
    forceRealisticRules: true,
    aiCompounds: "wet",
    goldTarget: 1,
    silverTarget: 2,
    bronzeTarget: 3,
    goldLabel: "守住 P1",
    silverLabel: "保住 P2",
    bronzeLabel: "守住 P3",
  },
  {
    id: "p8_rain_comeback",
    code: "CH-04",
    tag: "末位逆转 · COMEBACK",
    title: "P8 末位暴雨大逆转",
    subtitle: "发车格最后一位静态五灯起跑！在满屏尾流盲雾中连续晚刹超车，2 圈杀穿全场",
    goalSummary: "P8 静态发车 · 2 圈暴雨冲进前三/夺冠",
    kind: "race_position",
    direction: "forward",
    weather: "storm",
    compound: "wet",
    difficulty: "pro",
    laps: 2,
    startS: 3898,
    startLat: -2.6,
    rollingSpeedKmh: 0,
    aiCount: 7,
    playerGridSlot: 8,
    initialWingHealthPct: 100,
    goldTarget: 1,
    silverTarget: 3,
    bronzeTarget: 5,
    goldLabel: "P1 夺冠",
    silverLabel: "前 3 登台",
    bronzeLabel: "前 5 完赛",
  },
  {
    id: "reverse_dusk_hotlap",
    code: "CH-05",
    tag: "逆向飞驰 · REVERSE",
    title: "逆向奥恩黄昏飞驰圈",
    subtitle: "反向征战 3.944 km Circuit d'Orne！所有弯角与高低坡度全面反转，刷新黄昏单圈",
    goalSummary: "逆向赛道 1 圈排位飞驰（目标 ≤ 60.00s 摘金）",
    kind: "hotlap_time",
    direction: "reverse",
    weather: "wet_dusk",
    compound: "inter",
    difficulty: "pro",
    laps: 1,
    startS: 3785,
    startLat: 0,
    rollingSpeedKmh: 215,
    aiCount: 0,
    playerGridSlot: 1,
    initialWingHealthPct: 100,
    goldTarget: 60.0,
    silverTarget: 66.0,
    bronzeTarget: 75.0,
    goldLabel: "≤ 01:00.00",
    silverLabel: "≤ 01:06.00",
    bronzeLabel: "≤ 01:15.00",
  },
];

export const CHALLENGE_MAP: Record<ChallengeId, ChallengeDefinition> = CHALLENGES.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<ChallengeId, ChallengeDefinition>
);

const MEDAL_RANK: Record<MedalTier, number> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
};

export function evaluateChallengeMedal(def: ChallengeDefinition, value: number): MedalTier {
  if (value <= def.goldTarget) return "gold";
  if (value <= def.silverTarget) return "silver";
  if (value <= def.bronzeTarget) return "bronze";
  return "none";
}

export function loadChallengeRecords(): Partial<Record<ChallengeId, ChallengeRecord>> {
  try {
    const raw = localStorage.getItem(CHALLENGES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<ChallengeRecord>>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Partial<Record<ChallengeId, ChallengeRecord>> = {};
    for (const def of CHALLENGES) {
      const rec = parsed[def.id];
      if (!rec || typeof rec !== "object") continue;
      const medal = rec.bestMedal;
      const val = rec.bestValue;
      const attempts = rec.attempts;
      if (
        (medal === "none" || medal === "bronze" || medal === "silver" || medal === "gold") &&
        typeof val === "number" &&
        Number.isFinite(val)
      ) {
        out[def.id] = {
          bestMedal: medal,
          bestValue: val,
          attempts: typeof attempts === "number" && Number.isFinite(attempts) ? attempts : 1,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveChallengeAttempt(
  id: ChallengeId,
  value: number,
  medal: MedalTier
): { records: Partial<Record<ChallengeId, ChallengeRecord>>; isNewBest: boolean } {
  const records = loadChallengeRecords();
  const prev = records[id];
  const isBetterVal = !prev || value < prev.bestValue;
  const isBetterMedal = !prev || MEDAL_RANK[medal] > MEDAL_RANK[prev.bestMedal];
  const isNewBest = isBetterVal || isBetterMedal;

  records[id] = {
    bestMedal: isBetterMedal ? medal : prev!.bestMedal,
    bestValue: isBetterVal ? value : prev!.bestValue,
    attempts: (prev?.attempts ?? 0) + 1,
  };

  try {
    localStorage.setItem(CHALLENGES_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // ignore storage quota errors
  }

  return { records, isNewBest };
}
