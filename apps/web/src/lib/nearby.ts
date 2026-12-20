export type Coordinates = { lat: number; lng: number; at: number; accuracy: number };
let current: Coordinates | undefined;
export function rememberPosition(value?: Coordinates) { current = value; }
export function nearbyPosition() {
  if (current && Date.now()-current.at > 15*60000) current = undefined;
  return current;
}
export function locate(): Promise<Coordinates> {
  return new Promise((resolve,reject) => navigator.geolocation.getCurrentPosition(p => {
    if (p.coords.accuracy > 1000) { reject(new Error('accuracy')); return; }
    resolve({ lat:+p.coords.latitude.toFixed(5), lng:+p.coords.longitude.toFixed(5),
      at:Math.floor(p.timestamp), accuracy:Math.ceil(p.coords.accuracy) });
  },reject,{enableHighAccuracy:true, timeout:12000, maximumAge:30000}));
}
