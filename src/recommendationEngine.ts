/**
 * 회수 방문 추천 엔진.
 *
 * 핵심 원칙
 * 1. 확정 방문: 같은 요일/같은 시간대/1·2·3주 주기 패턴이 매우 뚜렷하고 최근 90일 이내 실제 방문이 있는 업체만 고정 추천한다.
 * 2. 후보 방문: 담당자에게 할당된 방문주기/재고 데이터에서 회수재고가 있고 장기 미방문·미방문·지연 상태인 업체를 후보로 둔다.
 * 3. 동선 삽입: 확정 방문지를 anchor로 보고 후보지를 Tmap 이동시간/거리 기준으로 사이사이에 삽입한다.
 * 4. 적재 고려: 남은 차량 적재 여력이 작으면 예상 회수량이 큰 후보는 감점하거나 제외한다.
 */
import type { Customer, LatLng, RouteResult, VisitHistory, VisitRecommendation } from "./types";
import { getHaversineDistance } from "./geocoder";
import { getTmapCarRoute, isTmapAvailable } from "./tmapClient";

const DAY_MS = 24 * 60 * 60 * 1000;
const HABIT_LOOKBACK_DAYS = 183;
const STALE_FIXED_VISIT_DAYS = 90;
const MIN_FIXED_PROBABILITY = 0.78;
const MIN_CANDIDATE_PROBABILITY = 0.55;

export const siteKey = (x: { customerCode: string; worksiteSeq: string }) => `${x.customerCode}-${x.worksiteSeq}`;

const toDate = (value?: string | null): Date | null => {
  if (!value) return null;
  const d = new Date(value.includes("T") ? value : value.replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d;
};

const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));
const daysBetween = (a: Date, b: Date) => Math.floor((b.getTime() - a.getTime()) / DAY_MS);
const weeksBetween = (a: Date, b: Date) => daysBetween(a, b) / 7;
const weekday = (d: Date) => d.getDay();
const pointOf = (customer: Customer): LatLng => ({ lat: customer.lat, lng: customer.lng });
const straightKm = (a: LatLng, b: LatLng): number => getHaversineDistance(a.lat, a.lng, b.lat, b.lng);

const estimateRouteFallback = (from: LatLng, to: LatLng): RouteResult => {
  const km = straightKm(from, to);
  return {
    distanceKm: Math.round(km * 10) / 10,
    minutes: Math.max(1, Math.round((km / 25) * 60)),
    path: [from, to],
    source: "fallback",
  };
};

export const getTrafficRouteOrFallback = async (from: LatLng, to: LatLng): Promise<RouteResult> => {
  if (!isTmapAvailable()) return estimateRouteFallback(from, to);
  try {
    const result = await getTmapCarRoute(from, to);
    if (!result.path || result.path.length === 0) result.path = [from, to];
    return result;
  } catch (err) {
    console.warn("[Tmap 호출 실패: fallback 사용]", err);
    return estimateRouteFallback(from, to);
  }
};

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
};

const getHourSlot = (d: Date): string | undefined => {
  const hour = d.getHours();
  if (hour < 1 && d.getMinutes() === 0) return undefined;
  return `${String(hour).padStart(2, "0")}:00~${String(hour + 1).padStart(2, "0")}:00`;
};

const inferCycleWeeks = (visitDates: Date[]) => {
  if (visitDates.length < 3) return { cycleWeeks: null as number | null, consistency: 0 };

  const sorted = [...visitDates].sort((a, b) => a.getTime() - b.getTime());
  const intervals = sorted
    .slice(1)
    .map((d, i) => weeksBetween(sorted[i], d))
    .filter((x) => x >= 0.6 && x <= 4.2);

  const med = median(intervals);
  if (!med) return { cycleWeeks: null as number | null, consistency: 0 };

  const cycleWeeks = [1, 2, 3].reduce((best, current) =>
    Math.abs(current - med) < Math.abs(best - med) ? current : best,
  1);

  const matched = intervals.filter((x) => Math.abs(x - cycleWeeks) <= 0.55).length;
  const consistency = intervals.length > 0 ? matched / intervals.length : 0;

  if (consistency < 0.5) return { cycleWeeks: null as number | null, consistency };
  return { cycleWeeks, consistency };
};

const countExpectedCycleSlots = (first: Date, last: Date, cycleWeeks: number) => {
  const diffWeeks = Math.max(0, weeksBetween(first, last));
  return Math.max(1, Math.floor(diffWeeks / cycleWeeks) + 1);
};

const getDaysSinceRecovery = (customer: Customer, targetDate: Date): number => {
  if (Number.isFinite(customer.daysSinceRecovery)) return Math.max(0, Number(customer.daysSinceRecovery));
  const d = toDate(customer.recentRecoveryDate || customer.lastVisitDateTime);
  if (!d) return 9999;
  return Math.max(0, daysBetween(d, targetDate));
};

const getExpectedRecoveryVolume = (customer: Customer) => {
  const fromStock = Number(customer.expectedRecoveryVolume ?? customer.recoveryStock ?? 0);
  const fromRecent = Number(customer.recoveryVolume ?? 0);
  return Math.max(0, Math.round(Math.max(fromStock, fromRecent)));
};

interface HabitPattern {
  customer: Customer;
  cycleWeeks: number;
  expectedTimeSlot: string;
  probability: number;
  score: number;
  reason: string;
  isFixed: boolean;
}

const buildHabitPatterns = (
  managerCustomers: Customer[],
  visitHistory: VisitHistory[],
  managerName: string,
  targetDate: Date,
): HabitPattern[] => {
  const targetWeekday = weekday(targetDate);
  const since = new Date(targetDate.getTime() - HABIT_LOOKBACK_DAYS * DAY_MS);
  const customerMap = new Map(managerCustomers.map((customer) => [siteKey(customer), customer]));
  const bySite = new Map<string, VisitHistory[]>();

  for (const visit of visitHistory) {
    if (visit.managerName !== managerName) continue;
    const key = siteKey(visit);
    if (!customerMap.has(key)) continue;

    const d = toDate(visit.visitDateTime || visit.visitDate);
    if (!d || d < since || d > targetDate) continue;

    if (!bySite.has(key)) bySite.set(key, []);
    bySite.get(key)!.push(visit);
  }

  const patterns: HabitPattern[] = [];

  for (const [key, visits] of bySite.entries()) {
    const customer = customerMap.get(key);
    if (!customer) continue;

    const parsed = visits
      .map((visit) => ({ visit, date: toDate(visit.visitDateTime || visit.visitDate) }))
      .filter((x): x is { visit: VisitHistory; date: Date } => Boolean(x.date));

    const sameWeekday = parsed.filter((x) => weekday(x.date) === targetWeekday);
    if (sameWeekday.length < 3) continue;

    const visitDates = sameWeekday.map((x) => x.date).sort((a, b) => a.getTime() - b.getTime());
    const { cycleWeeks, consistency } = inferCycleWeeks(visitDates);
    if (!cycleWeeks) continue;

    const firstVisit = visitDates[0];
    const lastVisit = visitDates[visitDates.length - 1];
    const staleDays = daysBetween(lastVisit, targetDate);

    // 사용자가 지적한 핵심 조건: 최근 3개월 동안 방문이 없으면 확정 방문으로 박지 않는다.
    if (staleDays > STALE_FIXED_VISIT_DAYS) continue;

    const elapsedWeeks = weeksBetween(lastVisit, targetDate);
    const cycleIndex = elapsedWeeks / cycleWeeks;
    const nearestCycle = Math.round(cycleIndex);
    const dueAlignment = Math.abs(cycleIndex - nearestCycle);
    const isDue = nearestCycle >= 1 && dueAlignment <= 0.35;
    if (!isDue) continue;

    const slotCounts = new Map<string, number>();
    for (const d of visitDates) {
      const slot = getHourSlot(d);
      if (!slot) continue;
      slotCounts.set(slot, (slotCounts.get(slot) ?? 0) + 1);
    }

    const [topSlot, topSlotCount = 0] = [...slotCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
    if (!topSlot) continue;

    const timeConfidence = topSlotCount / visitDates.length;
    const expectedSlots = countExpectedCycleSlots(firstVisit, lastVisit, cycleWeeks);
    const attendanceRate = clamp(visitDates.length / expectedSlots);
    const sampleScore = clamp(visitDates.length / 8);
    const recencyScore = clamp(1 - staleDays / STALE_FIXED_VISIT_DAYS);
    const dueScore = clamp(1 - dueAlignment / 0.35);

    const probability = clamp(
      attendanceRate * 0.25 +
      consistency * 0.25 +
      timeConfidence * 0.25 +
      sampleScore * 0.1 +
      recencyScore * 0.1 +
      dueScore * 0.05,
    );

    if (probability < MIN_CANDIDATE_PROBABILITY) continue;

    const cycleLabel = cycleWeeks === 1 ? "매주" : cycleWeeks === 2 ? "2주 1회" : "3주 1회";
    const isFixed = probability >= MIN_FIXED_PROBABILITY && timeConfidence >= 0.6 && consistency >= 0.65;

    patterns.push({
      customer,
      cycleWeeks,
      expectedTimeSlot: topSlot,
      probability,
      score: probability * 100 + (isFixed ? 10 : 0),
      isFixed,
      reason: `${cycleLabel} ${topSlot} 반복 방문 패턴 / 확률 ${Math.round(probability * 100)}% / 최근 ${staleDays}일 전 방문`,
    });
  }

  return patterns.sort((a, b) => b.score - a.score);
};

const nearestAnchor = (candidate: Customer, plannedStops: Customer[], currentLocation?: LatLng): LatLng | null => {
  if (plannedStops.length === 0) return currentLocation ?? null;

  let best = plannedStops[0];
  let bestKm = straightKm(pointOf(candidate), pointOf(best));

  for (const stop of plannedStops.slice(1)) {
    const km = straightKm(pointOf(candidate), pointOf(stop));
    if (km < bestKm) {
      best = stop;
      bestKm = km;
    }
  }

  return pointOf(best);
};

interface GenerateArgs {
  customers: Customer[];
  visitHistory: VisitHistory[];
  managerName: string;
  targetDate: Date;
  selectedStops: Customer[];
  currentLocation?: LatLng;
  remainingCapacitySheets?: number;
  maxFixedHabitCount?: number;
  maxCandidateCount?: number;
}

export const generateSmartRecommendations = async ({
  customers,
  visitHistory,
  managerName,
  targetDate,
  selectedStops,
  currentLocation,
  remainingCapacitySheets,
  maxFixedHabitCount = 8,
  maxCandidateCount = 12,
}: GenerateArgs): Promise<VisitRecommendation[]> => {
  const managerCustomers = customers.filter((customer) => customer.managerName === managerName);
  const selectedKeys = new Set(selectedStops.map(siteKey));

  const habitPatterns = buildHabitPatterns(managerCustomers, visitHistory, managerName, targetDate);

  const fixedHabitRecommendations: VisitRecommendation[] = habitPatterns
    .filter((pattern) => pattern.isFixed)
    .slice(0, maxFixedHabitCount)
    .map<VisitRecommendation>((pattern) => ({
      customer: pattern.customer,
      type: pattern.cycleWeeks === 1 ? "HABIT_WEEKLY" : pattern.cycleWeeks === 2 ? "HABIT_BIWEEKLY" : "HABIT_THREE_WEEKLY",
      score: pattern.score,
      probability: pattern.probability,
      reason: pattern.reason,
      expectedWeekday: weekday(targetDate),
      expectedTimeSlot: pattern.expectedTimeSlot,
      cycleWeeks: pattern.cycleWeeks,
      daysSinceRecovery: getDaysSinceRecovery(pattern.customer, targetDate),
      isFixed: true,
      expectedRecoveryVolume: getExpectedRecoveryVolume(pattern.customer),
    }))
    .filter((rec) => !selectedKeys.has(siteKey(rec.customer)));

  const fixedKeys = new Set(fixedHabitRecommendations.map((rec) => siteKey(rec.customer)));

  const habitCandidateRecommendations: VisitRecommendation[] = habitPatterns
    .filter((pattern) => !pattern.isFixed)
    .slice(0, 6)
    .map<VisitRecommendation>((pattern) => ({
      customer: pattern.customer,
      type: "HABIT_CANDIDATE",
      score: pattern.score,
      probability: pattern.probability,
      reason: `확정 기준 미달 후보 / ${pattern.reason}`,
      expectedWeekday: weekday(targetDate),
      expectedTimeSlot: pattern.expectedTimeSlot,
      cycleWeeks: pattern.cycleWeeks,
      daysSinceRecovery: getDaysSinceRecovery(pattern.customer, targetDate),
      isFixed: false,
      expectedRecoveryVolume: getExpectedRecoveryVolume(pattern.customer),
    }))
    .filter((rec) => !selectedKeys.has(siteKey(rec.customer)) && !fixedKeys.has(siteKey(rec.customer)));

  const plannedStops = [...selectedStops, ...fixedHabitRecommendations.map((rec) => rec.customer)];
  const plannedKeys = new Set([...selectedKeys, ...fixedKeys]);
  const prefilterLimit = Number(import.meta.env.VITE_TMAP_PREFILTER_LIMIT ?? 25);

  const routeCandidates = managerCustomers
    .filter((customer) => {
      const key = siteKey(customer);
      if (plannedKeys.has(key)) return false;

      const expected = getExpectedRecoveryVolume(customer);
      const days = getDaysSinceRecovery(customer, targetDate);
      const hasStock = expected > 0;
      const flagged = Boolean(customer.nonVisitFlag || customer.nonVisitAdviceFlag || customer.delayFlag);

      if (!hasStock && !flagged) return false;
      if (days < 30 && !flagged) return false;

      return true;
    })
    .map((customer) => {
      const anchor = nearestAnchor(customer, plannedStops, currentLocation);
      const straight = anchor ? straightKm(pointOf(customer), anchor) : 9999;
      return {
        customer,
        anchor,
        straight,
        elapsed: getDaysSinceRecovery(customer, targetDate),
        expected: getExpectedRecoveryVolume(customer),
      };
    })
    .filter((item) => item.anchor)
    .sort((a, b) => a.straight - b.straight)
    .slice(0, prefilterLimit);

  const routeRecommendations: VisitRecommendation[] = [];

  for (const item of routeCandidates) {
    const route = await getTrafficRouteOrFallback(item.anchor!, pointOf(item.customer));
    const isLong = item.customer.nonVisitFlag === "장기" || item.elapsed >= 90;
    const isDelay = item.customer.delayFlag === "지연";

    const urgencyScore = isLong ? 1 : isDelay ? 0.75 : clamp(item.elapsed / 90);
    const stockScore = clamp(item.expected / 120);
    const routeScore = clamp(1 - route.minutes / 60);

    let capacityScore = 1;
    let capacityPenalty = 1;

    if (typeof remainingCapacitySheets === "number" && Number.isFinite(remainingCapacitySheets)) {
      if (remainingCapacitySheets <= 0) {
        capacityScore = 0;
        capacityPenalty = 0.1;
      } else if (item.expected > remainingCapacitySheets * 1.1) {
        capacityScore = clamp(remainingCapacitySheets / Math.max(item.expected, 1));
        capacityPenalty = isLong ? 0.45 : 0.2;
      } else {
        capacityScore = 1;
      }
    }

    const baseScore = urgencyScore * 35 + stockScore * 25 + routeScore * 30 + capacityScore * 10;
    const score = Math.round(baseScore * capacityPenalty * 10) / 10;

    if (score < 18) continue;

    const type = isLong ? "ROUTE_OVERDUE" : isDelay ? "DELAY" : "ROUTE_SMALL";
    const capacityText = typeof remainingCapacitySheets === "number"
      ? ` / 잔여 적재 ${Math.max(0, Math.round(remainingCapacitySheets)).toLocaleString()}장 기준`
      : "";

    routeRecommendations.push({
      customer: item.customer,
      type,
      score,
      probability: clamp(score / 100),
      reason: `${type === "ROUTE_OVERDUE" ? "장기 미방문" : type === "DELAY" ? "지연 수요처" : "동선 후보"} / 최근 회수 후 ${item.elapsed}일 / 예상 ${item.expected.toLocaleString()}장 / 경유 ${route.minutes}분, ${route.distanceKm}km${capacityText}`,
      daysSinceRecovery: item.elapsed,
      addedMinutes: route.minutes,
      addedDistanceKm: route.distanceKm,
      isFixed: false,
      expectedRecoveryVolume: item.expected,
    });
  }

  routeRecommendations.sort((a, b) => b.score - a.score);

  return [
    ...fixedHabitRecommendations,
    ...routeRecommendations.slice(0, maxCandidateCount),
    ...habitCandidateRecommendations,
  ];
};
