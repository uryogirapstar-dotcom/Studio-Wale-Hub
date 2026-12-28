export interface RewardState {
  coins: number;
  lastLoginDate: number;
  adWatchDate: string;
  dailyAdCount: number;
  lastAdWatchTime: number;
  milestonesClaimed: number;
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
};

function storageKey(guestId: string): string {
  return `swh_rewards_v1_${guestId || 'default'}`;
}

export function getUtcDateKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function loadRewardState(guestId: string): RewardState {
  try {
    const raw = window.localStorage.getItem(storageKey(guestId));
    if (!raw) return { ...DEFAULT_REWARD_STATE };
    const parsed = JSON.parse(raw) as Partial<RewardState>;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_REWARD_STATE };
    return {
      coins: Math.max(0, Math.round(Number(parsed.coins) || 0)),
      lastLoginDate: Math.max(0, Number(parsed.lastLoginDate) || 0),
      adWatchDate: typeof parsed.adWatchDate === 'string' ? parsed.adWatchDate : '',
      dailyAdCount: Math.max(0, Math.round(Number(parsed.dailyAdCount) || 0)),
      lastAdWatchTime: Math.max(0, Number(parsed.lastAdWatchTime) || 0),
      milestonesClaimed: Math.max(0, Math.round(Number(parsed.milestonesClaimed) || 0)),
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
