import { z } from 'zod';
import { validDistrict } from './districts';

const point = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const near = point.extend({
  address: z.string().trim().max(120),
  radiusKm: z.union([z.literal(1),z.literal(3),z.literal(5)]),
}).strict().refine(v => v.lat >= 10 && v.lat <= 27 && v.lng >= 114 && v.lng <= 124, '請填寫店家經緯度');
export const areaShape = {
  region: z.array(z.string().max(20)).max(30).optional(),
  districts: z.array(z.string().max(41).refine(id => {
    const [city,town,...rest] = id.split('/');
    return !rest.length && validDistrict(city,town);
  },'請選擇有效行政區')).max(368).optional(),
  near: near.optional(),
};
export const areaSchema = z.object(areaShape).strict();
export type Area = z.infer<typeof areaSchema>;
const location = point.extend({ at: z.number().int(), accuracy: z.number().min(0).max(1000) }).strict();
export type Position = z.infer<typeof location>;

// Device-reported proximity is for matching only. Do not persist the viewer's coordinates.
export function readPosition(raw?: string): Position | undefined {
  if (!raw || raw.length > 200) return;
  try {
    const parsed = location.safeParse(JSON.parse(raw));
    if (parsed.success && fresh(parsed.data)) return parsed.data;
  } catch { return; }
}
function fresh(p: Position) {
  const age = Date.now() - p.at;
  return age >= -30000 && age <= 15 * 60000;
}
export function withinRadius(shop: NonNullable<Area['near']>, viewer?: Position) {
  if (!viewer || !fresh(viewer) || viewer.accuracy > shop.radiusKm * 1000) return false;
  const rad = Math.PI / 180;
  const a = Math.sin((shop.lat-viewer.lat)*rad/2)**2 + Math.cos(shop.lat*rad) *
    Math.cos(viewer.lat*rad)*Math.sin((shop.lng-viewer.lng)*rad/2)**2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1,a))) <= shop.radiusKm;
}
