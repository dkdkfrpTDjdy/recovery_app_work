/**
 * Tmap 자동차 경로 API + Tmap JS 지도 SDK 클라이언트.
 * .env.local은 배포 ZIP에 포함하지 않는다.
 */
import type { LatLng, RouteResult } from "./types";

export const TMAP_APP_KEY = import.meta.env.VITE_TMAP_APP_KEY as string | undefined;
const TMAP_ENABLED = import.meta.env.VITE_TMAP_ENABLED === "true";

export const hasTmapKey = () => Boolean(TMAP_APP_KEY);
export const isTmapFeatureEnabled = () => TMAP_ENABLED;
export const isTmapAvailable = () => Boolean(TMAP_ENABLED && TMAP_APP_KEY);

const CACHE_PREFIX = "tmap_route_v3";
const CACHE_TTL_MS = 30 * 60 * 1000;

const roundCoord = (n: number) => Math.round(n * 100000) / 100000;

const makeRouteCacheKey = (from: LatLng, to: LatLng) => {
  return `${CACHE_PREFIX}:${roundCoord(from.lng)},${roundCoord(from.lat)}:${roundCoord(to.lng)},${roundCoord(to.lat)}`;
};

const getCachedRoute = (key: string): RouteResult | null => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as {
      savedAt: number;
      value: RouteResult;
    };

    if (Date.now() - parsed.savedAt > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }

    return parsed.value;
  } catch {
    return null;
  }
};

const setCachedRoute = (key: string, value: RouteResult) => {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({
        savedAt: Date.now(),
        value,
      })
    );
  } catch {
    // localStorage 캐시 실패는 기능 실패가 아니므로 무시한다.
  }
};

const extractRoutePath = (data: any): LatLng[] => {
  const path: LatLng[] = [];
  const features = Array.isArray(data?.features) ? data.features : [];

  for (const feature of features) {
    const geometry = feature?.geometry;
    if (!geometry) continue;

    if (geometry.type === "LineString" && Array.isArray(geometry.coordinates)) {
      for (const coord of geometry.coordinates) {
        if (Array.isArray(coord) && coord.length >= 2) {
          const lng = Number(coord[0]);
          const lat = Number(coord[1]);

          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            path.push({ lat, lng });
          }
        }
      }
    }
  }

  return path;
};

export const getTmapCarRoute = async (
  from: LatLng,
  to: LatLng
): Promise<RouteResult> => {
  if (!isTmapAvailable()) {
    throw new Error("Tmap API Key가 설정되지 않았습니다.");
  }

  const cacheKey = makeRouteCacheKey(from, to);
  const cached = getCachedRoute(cacheKey);
  if (cached) return cached;

  const response = await fetch(
    "https://apis.openapi.sk.com/tmap/routes?version=1&format=json",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        appKey: TMAP_APP_KEY!,
      },
      body: JSON.stringify({
        startX: String(from.lng),
        startY: String(from.lat),
        endX: String(to.lng),
        endY: String(to.lat),
        reqCoordType: "WGS84GEO",
        resCoordType: "WGS84GEO",
        searchOption: "0",
        trafficInfo: "Y",
      }),
    }
  );

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Tmap route error: ${response.status} ${text}`);
  }

  const data = await response.json();
  const properties = data?.features?.[0]?.properties;

  if (!properties) {
    throw new Error("Tmap 응답에서 경로 정보를 찾지 못했습니다.");
  }

  const totalTimeSeconds = Number(properties.totalTime ?? 0);
  const totalDistanceMeters = Number(properties.totalDistance ?? 0);

  const result: RouteResult = {
    minutes: Math.max(1, Math.round(totalTimeSeconds / 60)),
    distanceKm: Math.round((totalDistanceMeters / 1000) * 10) / 10,
    path: extractRoutePath(data),
    source: "tmap",
  };

  setCachedRoute(cacheKey, result);
  return result;
};

const isValidTmapV2 = (sdk: any) => {
  return Boolean(
    sdk?.Map &&
    sdk?.LatLng &&
    sdk?.Marker &&
    sdk?.Polyline
  );
};

let tmapScriptPromise: Promise<any> | null = null;

const waitForTmapV2 = (timeoutMs = 5000): Promise<any> => {
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const check = () => {
      const sdk = (window as any).Tmapv2;

      if (isValidTmapV2(sdk)) {
        resolve(sdk);
        return;
      }

      if (Date.now() - startedAt > timeoutMs) {
        const scriptUrl = [...document.scripts]
          .map((script) => script.src)
          .find((src) => src.includes("tmap/jsv2"));

        const detectedGlobals =
          ["Tmapv2", "tmapv2", "Tmapv3", "Tmap"]
            .filter((name) => Boolean((window as any)[name]))
            .join(", ") || "없음";

        const tmapv2Keys = sdk ? Object.keys(sdk).join(", ") : "없음";

        reject(
          new Error(
            [
              "Tmap JS V2 SDK 로드 실패.",
              `script=${scriptUrl || "없음"}`,
              `detected=${detectedGlobals}`,
              `Tmapv2 keys=${tmapv2Keys}`,
              "index.html의 jsv2 script, AppKey, 허용 도메인을 확인하세요.",
            ].join(" ")
          )
        );
        return;
      }

      window.setTimeout(check, 100);
    };

    check();
  });
};

export const loadTmapSdk = (): Promise<any> => {
  if (!TMAP_APP_KEY) {
    return Promise.reject(new Error("Tmap AppKey가 없습니다."));
  }

  const current = (window as any).Tmapv2;

  if (isValidTmapV2(current)) {
    return Promise.resolve(current);
  }

  if (!tmapScriptPromise) {
    tmapScriptPromise = waitForTmapV2();
  }

  return tmapScriptPromise;
};