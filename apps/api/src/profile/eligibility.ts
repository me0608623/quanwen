import { withinRadius, type Area, type Position } from './area';

export function rewardFloor(points: number) {
  return points >= 200 ? 90 : points >= 100 ? 70 : points >= 50 ? 50 : 0;
}

export interface AudienceCriteria extends Area {
  ageRange?: string[];
  gender?: string[];
  region?: string[];
  occupation?: string[];
  industry?: string[];
  education?: string[];
  // Phase 7.3: 最低信譽分要求
  minReputationScore?: number;
  // Phase G.6: 需符合的興趣標籤（OR — 受試者只要有任一標籤即通過）
  requiredTagIds?: string[];
  // 'any'（預設）= 任一即可；'all' = 全部要符合
  tagMatchMode?: 'any' | 'all';
}

type RespondentProfilePartial = {
  ageRange?: string | null;
  gender?: string | null;
  region?: string | null;
  district?: string | null;
  occupation?: string | null;
  industry?: string | null;
  education?: string | null;
  reputationScore?: number | null;
};

export function matchAudience(
  criteria: AudienceCriteria,
  profile: RespondentProfilePartial,
  profileTagIds?: Set<string>,
  position?: Position,
): boolean {
  if (criteria.districts?.length && !criteria.districts.includes(profile.region + '/' + profile.district))
    return false;
  if (criteria.near && !withinRadius(criteria.near, position)) return false;
  const checks: [keyof AudienceCriteria, string | null | undefined][] = [
    ['ageRange', profile.ageRange],
    ['gender', profile.gender],
    ['region', profile.region],
    ['occupation', profile.occupation],
    ['industry', profile.industry],
    ['education', profile.education],
  ];

  for (const [field, profileValue] of checks) {
    const allowed = criteria[field];
    if (!Array.isArray(allowed) || allowed.length === 0) continue; // 無限制
    if (!profileValue) return false; // 有限制但 profile 未填
    if (!allowed.includes(profileValue)) return false;
  }

  // Phase 7.4: 最低信譽分檢查
  if (typeof criteria.minReputationScore === 'number' && criteria.minReputationScore > 0) {
    const rep = profile.reputationScore ?? 60;
    if (rep < criteria.minReputationScore) return false;
  }

  // Phase G.6: 興趣標籤過濾
  if (Array.isArray(criteria.requiredTagIds) && criteria.requiredTagIds.length > 0) {
    const tags = profileTagIds ?? new Set<string>();
    const mode = criteria.tagMatchMode ?? 'any';
    if (mode === 'all') {
      if (!criteria.requiredTagIds.every((id) => tags.has(id))) return false;
    } else {
      if (!criteria.requiredTagIds.some((id) => tags.has(id))) return false;
    }
  }

  return true;
}
