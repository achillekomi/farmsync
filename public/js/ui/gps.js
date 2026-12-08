// The phone's position for proof photos. The GPS works without a network; a first fix
// can take a while on a cheap phone, so watching starts when the sheet opens and the
// latest fix is used when the photo is chosen. A refusal or no fix: no position, the
// photo is still kept (the owner sees "no position").
export function startGps() {
  const at = { coords: null, stop() {} };
  if (!navigator.geolocation) return at;
  try {
    const id = navigator.geolocation.watchPosition(
      (p) => (at.coords = p.coords),
      () => {},
      { enableHighAccuracy: true, timeout: 60000, maximumAge: 120000 }
    );
    at.stop = () => navigator.geolocation.clearWatch(id);
  } catch {
    /* no position */
  }
  return at;
}

// The columns kept with a proof photo: the phone's clock now, the file's own time (an
// old photo from the gallery shows), and the position when there is one.
export function proofFields(file, at, kind) {
  const out = { kind, captured_at: Date.now(), taken_at: file?.lastModified || null };
  if (at?.coords) Object.assign(out, { gps_lat: round5(at.coords.latitude), gps_lng: round5(at.coords.longitude), gps_accuracy: at.coords.accuracy != null ? Math.round(at.coords.accuracy) : null });
  return out;
}
const round5 = (n) => Math.round(n * 1e5) / 1e5;

// A link that opens the place on a map (online).
export const mapUrl = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;
