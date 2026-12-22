export interface Coordinates {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;
const JAVA_ROAD_CIRCUITY_FACTOR = 1.28;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function haversineKm(from: Coordinates, to: Coordinates): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Number((EARTH_RADIUS_KM * c).toFixed(2));
}

export function estimateFallbackRoadRoute(
  from: Coordinates,
  to: Coordinates,
  avgSpeedKmh = 46
): {
  distanceKm: number;
  durationHours: number;
  geometry: [number, number][];
} {
  const straightKm = haversineKm(from, to);
  const distanceKm = Number(
    Math.max(1.5, straightKm * JAVA_ROAD_CIRCUITY_FACTOR).toFixed(1)
  );
  const durationHours = Number((distanceKm / Math.max(15, avgSpeedKmh)).toFixed(2));

  // Generate 5-point slightly curved fallback corridor polyline for readable Leaflet rendering
  const midLat = (from.lat + to.lat) / 2 + (to.lng - from.lng) * 0.04;
  const midLng = (from.lng + to.lng) / 2 - (to.lat - from.lat) * 0.04;
  const q1Lat = (from.lat + midLat) / 2;
  const q1Lng = (from.lng + midLng) / 2;
  const q3Lat = (midLat + to.lat) / 2;
  const q3Lng = (midLng + to.lng) / 2;

  return {
    distanceKm,
    durationHours,
    geometry: [
      [from.lat, from.lng],
      [Number(q1Lat.toFixed(5)), Number(q1Lng.toFixed(5))],
      [Number(midLat.toFixed(5)), Number(midLng.toFixed(5))],
      [Number(q3Lat.toFixed(5)), Number(q3Lng.toFixed(5))],
      [to.lat, to.lng],
    ],
  };
}

export function normalizeHourWib(hour: number): number {
  const mod = hour % 24;
  return Number((mod < 0 ? mod + 24 : mod).toFixed(2));
}

export function addHoursWib(startHourWib: number, deltaHours: number): number {
  return normalizeHourWib(startHourWib + deltaHours);
}

export function formatHourWib(hour: number): string {
  const normalized = normalizeHourWib(hour);
  const wholeHours = Math.floor(normalized);
  const minutes = Math.round((normalized - wholeHours) * 60);
  const adjustedHours = (wholeHours + Math.floor(minutes / 60)) % 24;
  const adjustedMinutes = minutes % 60;
  return `${String(adjustedHours).padStart(2, "0")}:${String(adjustedMinutes).padStart(2, "0")} WIB`;
}

export interface DockWindowEvaluation {
  isOpenOnArrival: boolean;
  waitHours: number;
  effectiveUnloadHourWib: number;
}

/**
 * Computes dock waiting hours for daytime (e.g. 07:00-17:00),
 * 24-hour (00:00-24:00), and overnight wholesale market windows (e.g. 22:00-12:00).
 */
export function computeDockWaitHours(
  arrivalHourWib: number,
  openHour: number,
  closeHour: number
): DockWindowEvaluation {
  const arrival = normalizeHourWib(arrivalHourWib);

  // 24-hour facility
  if ((openHour === 0 && closeHour === 24) || openHour === closeHour) {
    return {
      isOpenOnArrival: true,
      waitHours: 0,
      effectiveUnloadHourWib: arrival,
    };
  }

  // Standard daytime window (openHour < closeHour)
  if (openHour < closeHour) {
    if (arrival >= openHour && arrival < closeHour) {
      return {
        isOpenOnArrival: true,
        waitHours: 0,
        effectiveUnloadHourWib: arrival,
      };
    }
    const waitHours =
      arrival < openHour ? openHour - arrival : 24 - arrival + openHour;
    return {
      isOpenOnArrival: false,
      waitHours: Number(waitHours.toFixed(2)),
      effectiveUnloadHourWib: normalizeHourWib(openHour),
    };
  }

  // Overnight window (e.g., 22:00 to 12:00 next day)
  if (arrival >= openHour || arrival < closeHour) {
    return {
      isOpenOnArrival: true,
      waitHours: 0,
      effectiveUnloadHourWib: arrival,
    };
  }

  const waitHours = openHour - arrival;
  return {
    isOpenOnArrival: false,
    waitHours: Number(waitHours.toFixed(2)),
    effectiveUnloadHourWib: normalizeHourWib(openHour),
  };
}
