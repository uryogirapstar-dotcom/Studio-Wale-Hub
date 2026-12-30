export type CoinSource = 'ad' | 'daily' | 'milestone' | 'convert';

export interface CoinLedgerEntry {
  id: string;
  source: CoinSource;
  label: string;
  coins: number;
  createdAt: string;
}

export interface RewardState {
  coins: number;
  lastLoginDate: number;
  adWatchDate: string;
  dailyAdCount: number;
  lastAdWatchTime: number;
  milestonesClaimed: number;
  totalAdsWatched: number;
  totalAdCoinsEarned: number;
  coinHistory: CoinLedgerEntry[];
}

export const DAY_MS = 24 * 60 * 60 * 1000;
export const AD_COOLDOWN_MS = 30 * 1000;

export const DEFAULT_REWARD_STATE: RewardState = {
  coins: 0,
  lastLoginDate: 0,
  adWatchDate: '',
  dailyAdCount: 0,
  lastAdWatchTime: 0,
  milestonesClaimed: 0,
  totalAdsWatched: 0,
  totalAdCoinsEarned: 0,
  coinHistory: [],
};

function storageKey(guestId: string): string {
  return `swh_rewards_v1_${guestId || 'default'}`;
}

export function getUtcDateKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function sanitizeCoinHistory(raw: unknown): CoinLedgerEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: CoinLedgerEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<CoinLedgerEntry>;
    const source: CoinSource =
      obj.source === 'ad' ||
      obj.source === 'daily' ||
      obj.source === 'milestone' ||
      obj.source === 'convert'
        ? obj.source
        : 'ad';
    const coins = Math.max(0, Math.round(Number(obj.coins) || 0));
    const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().slice(0, 80) : 'Reward Coins';
    const id = typeof obj.id === 'string' && obj.id ? obj.id : `${source}_${entries.length}`;
    const createdAt = typeof obj.createdAt === 'string' && obj.createdAt ? obj.createdAt : new Date().toISOString();
    if (coins > 0) {
      entries.push({ id, source, label, coins, createdAt });
    }
    if (entries.length >= 30) break;
  }
  return entries;
}

export function loadRewardState(guestId: string): RewardState {
  try {
    const raw = window.localStorage.getItem(storageKey(guestId));
    if (!raw) return { ...DEFAULT_REWARD_STATE };
    const parsed = JSON.parse(raw) as Partial<RewardState>;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_REWARD_STATE };
    const coins = Math.max(0, Math.round(Number(parsed.coins) || 0));
    const dailyAdCount = Math.max(0, Math.round(Number(parsed.dailyAdCount) || 0));
    const totalAdsWatched = Math.max(
      dailyAdCount,
      Math.round(Number(parsed.totalAdsWatched) || 0),
    );
    const totalAdCoinsEarned = Math.max(0, Math.round(Number(parsed.totalAdCoinsEarned) || 0));
    return {
      coins,
      lastLoginDate: Math.max(0, Number(parsed.lastLoginDate) || 0),
      adWatchDate: typeof parsed.adWatchDate === 'string' ? parsed.adWatchDate : '',
      dailyAdCount,
      lastAdWatchTime: Math.max(0, Number(parsed.lastAdWatchTime) || 0),
      milestonesClaimed: Math.max(0, Math.round(Number(parsed.milestonesClaimed) || 0)),
      totalAdsWatched,
      totalAdCoinsEarned,
      coinHistory: sanitizeCoinHistory(parsed.coinHistory),
    };
  } catch {
    return { ...DEFAULT_REWARD_STATE };
  }
}

export function saveRewardState(guestId: string, state: RewardState): void {
  try {
    window.localStorage.setItem(storageKey(guestId), JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function appendCoinLedgerEntry(
  history: CoinLedgerEntry[],
  source: CoinSource,
  label: string,
  coins: number,
  nowMs: number = Date.now(),
): CoinLedgerEntry[] {
  const entry: CoinLedgerEntry = {
    id: `${source}_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    source,
    label,
    coins,
    createdAt: new Date(nowMs).toISOString(),
  };
  return [entry, ...history].slice(0, 30);
}

export function getAdsWatchedToday(state: RewardState, nowMs: number = Date.now()): number {
  return state.adWatchDate === getUtcDateKey(nowMs) ? state.dailyAdCount : 0;
}

export function getAdCooldownSecondsLeft(state: RewardState, nowMs: number = Date.now()): number {
  const remaining = AD_COOLDOWN_MS - (nowMs - state.lastAdWatchTime);
  return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
}

export function canClaimDailyReward(state: RewardState, nowMs: number = Date.now()): boolean {
  return nowMs - state.lastLoginDate >= DAY_MS;
}

export function getDailyRewardHoursLeft(state: RewardState, nowMs: number = Date.now()): number {
  const remaining = DAY_MS - (nowMs - state.lastLoginDate);
  return remaining > 0 ? Math.max(1, Math.ceil(remaining / (60 * 60 * 1000))) : 0;
}

export function getMilestoneStatus(completedOrders: number, milestonesClaimed: number) {
  const unlockedTotal = Math.floor(Math.max(0, completedOrders) / 10);
  const readyToClaim = unlockedTotal > milestonesClaimed;
  const progress = readyToClaim ? 10 : Math.max(0, completedOrders) % 10;
  return {
    readyToClaim,
    progress,
    remaining: readyToClaim ? 0 : 10 - progress,
  };
}
