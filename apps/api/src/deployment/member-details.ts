const FIELDS = ['displayName', 'ageRange', 'gender', 'region', 'occupation'];
const AGE = ['under_18', '18_24', '25_34', '35_44', '45_54', '55_plus'];
const GENDER = ['male', 'female', 'non_binary', 'prefer_not_to_say'];
const REGION = ['台北市', '新北市', '桃園市', '台中市', '台南市', '高雄市', '基隆市', '新竹市', '嘉義市', '新竹縣', '苗栗縣', '彰化縣', '南投縣', '雲林縣', '嘉義縣', '屏東縣', '宜蘭縣', '花蓮縣', '台東縣', '澎湖縣', '金門縣', '連江縣'];
const JOBS = ['student', 'employed_full_time', 'employed_part_time', 'self_employed', 'unemployed', 'retired', 'homemaker', 'other'];
const nullable = (v: unknown, a: readonly string[]): v is string | null => v === null || (typeof v === 'string' && a.includes(v));
const BAD_CHARS = /[\p{Cc}\ud800-\udfff\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u; // under /u, the surrogate range only matches *lone* surrogates

export function parseDetails(body: unknown): { displayName: string; ageRange: string | null; gender: string | null; region: string | null; occupation: string | null } | null {
  if (typeof body !== 'object' || body === null || ![Object.prototype, null].includes(Object.getPrototypeOf(body))) return null;
  const b = body as Record<string, unknown>;
  const keys = Reflect.ownKeys(b);
  if (keys.length !== 5 || !FIELDS.every(f => keys.includes(f))) return null;
  const name = typeof b.displayName === 'string' ? b.displayName.trim() : '';
  const n = [...name].length;
  if (n < 1 || n > 30 || !/[^\s\p{Cf}\p{Mn}]/u.test(name) || BAD_CHARS.test(name)) return null;
  if (!nullable(b.ageRange, AGE) || !nullable(b.gender, GENDER) || !nullable(b.region, REGION) || !nullable(b.occupation, JOBS)) return null;
  return { displayName: name, ageRange: b.ageRange, gender: b.gender, region: b.region, occupation: b.occupation };
}
