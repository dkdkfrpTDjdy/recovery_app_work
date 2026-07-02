/**
 * 회수 방문 추천 엔진.
 *
 * 데이터 역할
 * - 방문주기일지: 전체 수요처/회수재고/최근회수/장기·미방·지연 상태의 기준 마스터
 * - MOVE 회수이력: 선택 매니저가 실제 반복 방문했는지 확률 계산용
 */
import type { Customer, LatLng, RouteResult, VisitHistory, VisitRecommendation } from "./types";
import { getHaversineDistance } from "./geocoder";
import { getTmapCarRoute, isTmapAvailable } from "./tmapClient";

const DAY_MS = 24 * 60 * 60 * 1000;
const HABIT_LOOKBACK_DAYS = 183;
const STALE_FIXED_VISIT_DAYS = 90;
const MIN_FIXED_PROBABILITY = 0.78;
const MIN_CANDIDATE_PROBABILITY = 0.55;
const weekdayKo = ["일", "월", "화", "수", "목", "금", "토"];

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

  const cycleWeeks = [1, 2, 3, 4].reduce((best, current) =>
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
  // 방문주기일지의 미방문일수는 SQL 실행일(GETDATE) 기준으로 계산되어
  // 스테이지 데이터가 과거 시점이면 과대 산정될 수 있다.
  // 따라서 앱에서는 최근회수일/최근입고일을 targetDate 기준으로 다시 계산한다.
  const d = toDate(customer.recentRecoveryDate || customer.lastVisitDateTime || customer.recentInboundDate);
  if (d) return Math.max(0, daysBetween(d, targetDate));
  if (Number.isFinite(customer.daysSinceRecovery)) return Math.max(0, Number(customer.daysSinceRecovery));
  return 9999;
};

const isFlagged = (value: unknown, keywords: string[]) => {
  const text = String(value ?? "").trim();
  return keywords.some((keyword) => text.includes(keyword));
};

const isNewDiaryCustomer = (customer: Customer, targetDate: Date): boolean => {
  const flag = String(customer.newCustomerFlag ?? "").trim();
  if (flag.includes("신규")) return true;
  const inbound = toDate(customer.recentInboundDate);
  if (!inbound) return false;
  const daysFromInbound = daysBetween(inbound, targetDate);
  const hasRecovery = Boolean(customer.recentRecoveryDate);
  return !hasRecovery && daysFromInbound >= 0 && daysFromInbound <= 31;
};

const getDiaryStatus = (customer: Customer, targetDate: Date) => {
  const expected = getExpectedRecoveryVolume(customer);
  const days = getDaysSinceRecovery(customer, targetDate);
  const demandType = String(customer.demandType ?? "").padStart(2, "0");
  const isDemandSite = demandType === "01" || demandType === "1" || demandType === "";

  // 방문주기일지에 이미 표시된 업무 딱지를 최우선으로 존중한다.
  // 단, 스테이지/과거 데이터는 SQL의 GETDATE 기준 미방문일수가 왜곡될 수 있으므로
  // 일수 자체는 targetDate 기준으로 재계산한다.
  const isNew = isDemandSite && isNewDiaryCustomer(customer, targetDate);
  const isLongUnvisited = isDemandSite && isFlagged(customer.nonVisitFlag, ["장기"]);
  const isAdviceUnvisited = isDemandSite && isFlagged(customer.nonVisitAdviceFlag, ["미방"]);
  const isDelayed = isDemandSite && isFlagged(customer.delayFlag, ["지연"]);

  if (isNew) {
    return { label: "신규", priority: 3, type: "NEW_CUSTOMER" as const, days, expected };
  }

  if (isLongUnvisited) {
    return { label: "장기 미방문", priority: 0, type: "ROUTE_OVERDUE" as const, days, expected };
  }

  if (isAdviceUnvisited) {
    return { label: "미방문 추천", priority: 1, type: "ROUTE_SMALL" as const, days, expected };
  }

  if (isDelayed) {
    return { label: "지연 수요처", priority: 2, type: "DELAY" as const, days, expected };
  }

  if (expected <= 0 || !isDemandSite) {
    return { label: "", priority: 5, type: "ROUTE_SMALL" as const, days, expected };
  }

  if (days > 90) {
    return { label: "장기 미방문", priority: 0, type: "ROUTE_OVERDUE" as const, days, expected };
  }
  if (days > 60) {
    return { label: "미방문 추천", priority: 1, type: "ROUTE_SMALL" as const, days, expected };
  }
  if (days > 30) {
    return { label: "지연 수요처", priority: 2, type: "DELAY" as const, days, expected };
  }

  return { label: "", priority: 5, type: "ROUTE_SMALL" as const, days, expected };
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
  allDiaryCustomers: Customer[],
  visitHistory: VisitHistory[],
  managerName: string,
  targetDate: Date,
): HabitPattern[] => {
  const targetWeekday = weekday(targetDate);
  const since = new Date(targetDate.getTime() - HABIT_LOOKBACK_DAYS * DAY_MS);
  const customerMap = new Map(allDiaryCustomers.map((customer) => [siteKey(customer), customer]));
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

    // 최근 3개월 동안 한 번도 방문하지 않은 패턴은 확정 방문으로 박지 않는다.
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

    const cycleLabel = cycleWeeks === 1 ? "매주" : cycleWeeks === 2 ? "2주 1회" : cycleWeeks === 3 ? "3주 1회" : "월 1회";
    const isFixed = probability >= MIN_FIXED_PROBABILITY && timeConfidence >= 0.6 && consistency >= 0.65;

    patterns.push({
      customer,
      cycleWeeks,
      expectedTimeSlot: topSlot,
      probability,
      score: probability * 100 + (isFixed ? 10 : 0),
      isFixed,
      reason: `${cycleLabel} ${weekdayKo[targetWeekday]}요일 ${topSlot} 반복 방문 패턴 / 확률 ${Math.round(probability * 100)}% / 최근 ${staleDays}일 전 방문`,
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
  const validCustomers = customers.filter((customer) => Number.isFinite(customer.lat) && Number.isFinite(customer.lng));
  void maxFixedHabitCount; // 확정 반복은 모두 포함한다. 기존 호출부 호환용 파라미터.
  const selectedKeys = new Set(selectedStops.map(siteKey));

  const habitPatterns = buildHabitPatterns(validCustomers, visitHistory, managerName, targetDate);

  // 확정 반복은 운영상 시간제약 고정 방문지이므로 건수 제한 없이 모두 포함한다.
  const fixedHabitRecommendations: VisitRecommendation[] = habitPatterns
    .filter((pattern) => pattern.isFixed)
    .map<VisitRecommendation>((pattern) => ({
      customer: pattern.customer,
      type: pattern.cycleWeeks === 1 ? "HABIT_WEEKLY" : pattern.cycleWeeks === 2 ? "HABIT_BIWEEKLY" : pattern.cycleWeeks === 3 ? "HABIT_THREE_WEEKLY" : "HABIT_MONTHLY",
      score: pattern.score,
      probability: pattern.probability,
      reason: pattern.reason,
      expectedWeekday: weekday(targetDate),
      expectedTimeSlot: pattern.expectedTimeSlot,
      cycleWeeks: pattern.cycleWeeks,
      daysSinceRecovery: getDaysSinceRecovery(pattern.customer, targetDate),
      isFixed: true,
      expectedRecoveryVolume: getExpectedRecoveryVolume(pattern.customer),
    }));

  const habitCandidateRecommendations: VisitRecommendation[] = habitPatterns
    .filter((pattern) => !pattern.isFixed)
    .slice(0, 6)
    .map<VisitRecommendation>((pattern) => ({
      customer: pattern.customer,
      type: "HABIT_CANDIDATE",
      score: pattern.score,
      probability: pattern.probability,
      reason: `확정 전 반복 후보: ${pattern.reason}`,
      expectedWeekday: weekday(targetDate),
      expectedTimeSlot: pattern.expectedTimeSlot,
      cycleWeeks: pattern.cycleWeeks,
      daysSinceRecovery: getDaysSinceRecovery(pattern.customer, targetDate),
      isFixed: false,
      expectedRecoveryVolume: getExpectedRecoveryVolume(pattern.customer),
    }));

  const fixedKeys = new Set(fixedHabitRecommendations.map((r) => siteKey(r.customer)));
  const plannedStops = [...selectedStops, ...fixedHabitRecommendations.map((r) => r.customer)];
  const prefilterLimit = Number(import.meta.env.VITE_TMAP_PREFILTER_LIMIT ?? 24);

  const routeCandidates = validCustomers
    .filter((customer) => {
      const key = siteKey(customer);
      if (selectedKeys.has(key) || fixedKeys.has(key)) return false;
      const status = getDiaryStatus(customer, targetDate);
      if (status.expected <= 0 && !status.label) return false;
      if (remainingCapacitySheets !== undefined && status.expected > Math.max(5, remainingCapacitySheets * 1.15)) return false;
      return Boolean(status.label) || status.days >= 30;
    })
    .map((customer) => {
      const anchor = nearestAnchor(customer, plannedStops, currentLocation);
      const straight = anchor ? straightKm(pointOf(customer), anchor) : 9999;
      const status = getDiaryStatus(customer, targetDate);
      return {
        customer,
        anchor,
        straight,
        elapsed: status.days,
        expected: status.expected,
        diaryStatus: status,
      };
    })
    .filter((item) => item.anchor)
    .sort((a, b) => {
      if (a.diaryStatus.priority !== b.diaryStatus.priority) return a.diaryStatus.priority - b.diaryStatus.priority;
      return a.straight - b.straight;
    })
    .slice(0, prefilterLimit);

  const routeRecommendations: VisitRecommendation[] = [];

  for (const item of routeCandidates) {
    const route = await getTrafficRouteOrFallback(item.anchor!, pointOf(item.customer));
    const overdueScore = clamp(item.elapsed / 120);
    const volumeScore = clamp(item.expected / 120);
    const routeScore = clamp(1 - route.minutes / 60);
    const flagScore = item.diaryStatus.priority === 0 ? 1 : item.diaryStatus.priority === 1 ? 0.82 : item.diaryStatus.priority === 2 ? 0.65 : 0.4;
    const capacityScore = remainingCapacitySheets === undefined
      ? 0.75
      : clamp(1 - Math.max(0, item.expected - remainingCapacitySheets) / Math.max(1, remainingCapacitySheets));

    const score = flagScore * 28 + overdueScore * 24 + volumeScore * 20 + routeScore * 20 + capacityScore * 8;
    const type = item.diaryStatus.type;

    routeRecommendations.push({
      customer: item.customer,
      type,
      score,
      probability: clamp(score / 100),
      reason: `${item.diaryStatus.label || "방문주기일지 후보"} / 회수재고 ${item.expected}장 / 조회 기준일 기준 최근 회수 후 ${item.elapsed}일 / 경유 약 ${route.minutes}분, ${route.distanceKm}km`,
      daysSinceRecovery: item.elapsed,
      addedMinutes: route.minutes,
      addedDistanceKm: route.distanceKm,
      expectedRecoveryVolume: item.expected,
    });
  }

  return [
    ...fixedHabitRecommendations,
    ...routeRecommendations.sort((a, b) => b.score - a.score).slice(0, maxCandidateCount),
    ...habitCandidateRecommendations,
  ];
};
