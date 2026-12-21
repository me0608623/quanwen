import { sessionOwner } from './session-owner';

export type Coordinates = { lat: number; lng: number; at: number; accuracy: number };
let current: { owner: string | null; position: Coordinates } | undefined;
let generation = 0;

export function rememberPosition(value?: Coordinates) {
  generation++;
  current = value ? { owner: sessionOwner(), position: value } : undefined;
}

export function nearbyPosition() {
  if (current && (current.owner !== sessionOwner() || Date.now() - current.position.at > 15 * 60000)) {
    current = undefined;
  }
  return current?.position;
}

// A pending browser prompt can resolve after the user disables location or
// signs out. Check the owner too, since another tab can change it.
export async function updateNearbyPosition() {
  const owner = sessionOwner();
  const request = ++generation;
  const stillCurrent = () => generation === request && owner === sessionOwner();
  try {
    const position = await locate();
    if (!stillCurrent()) return false;
    rememberPosition(position);
    return true;
  } catch (error) {
    if (!stillCurrent()) return false;
    throw error;
  }
}

export function locate(): Promise<Coordinates> {
  return new Promise((resolve,reject) => navigator.geolocation.getCurrentPosition(p => {
    if (p.coords.accuracy > 1000) { reject(new Error('accuracy')); return; }
    resolve({ lat:+p.coords.latitude.toFixed(5), lng:+p.coords.longitude.toFixed(5),
      at:Math.floor(p.timestamp), accuracy:Math.ceil(p.coords.accuracy) });
  },reject,{enableHighAccuracy:true, timeout:12000, maximumAge:30000}));
}
