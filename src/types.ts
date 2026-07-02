/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface PalletItemStock {
  itemCode: string;
  itemName: string;
  palletType: string;
  stockVolume: number;
  recoveryStock: number;
  inboundVolume: number;
  outboundVolume: number;
  recentInboundDate?: string;
  recentRecoveryDate?: string | null;
}

export type AssignmentSource = "cycle_diary" | "history" | "manual";

export type RecommendationType =
  | "HABIT_WEEKLY"
  | "HABIT_BIWEEKLY"
  | "HABIT_THREE_WEEKLY"
  | "HABIT_MONTHLY"
  | "HABIT_CANDIDATE"
  | "ROUTE_OVERDUE"
  | "ROUTE_SMALL"
  | "DELAY"
  | "NEW_CUSTOMER"
  | "DEPOT_RETURN"
  | "MANUAL"
  | "FALLBACK";

export interface Customer {
  id: string;
  managerName: string;
  customerCode: string;
  worksiteSeq: string;
  companyName: string;
  storeName: string;
  fullName: string;
  recentShipmentDate: string;
  recentInboundDate?: string;
  recentRecoveryDate: string | null;
  shipmentVolume: number;
  recoveryVolume: number;
  totalRecoveryVolume: number;
  recoveryStock: number;
  expectedRecoveryVolume: number;
  visitCount: number;
  lastVisitDateTime: string;
  address: string;
  oldAddress?: string;
  lat: number;
  lng: number;
  coordinateSource?: "db" | "geocoded" | "manual";
  areaName?: string;
  cycleName?: string;
  sectionName?: string;
  nonVisitName?: string;
  demandType?: string;
  managementType?: string;
  daysSinceRecovery?: number;
  nonVisitFlag?: string;
  nonVisitAdviceFlag?: string;
  delayFlag?: string;
  newCustomerFlag?: string;
  runFlag?: string;
  palletItems?: PalletItemStock[];
  assignmentSource?: AssignmentSource;
  isTarget: boolean;
  isRecommended: boolean;
  serviceTime: number;
  visitOrder?: number;
  recommendedType?: RecommendationType;
  recommendationReason?: string;
  expectedWeekday?: number;
  expectedTimeSlot?: string;
  timeLocked?: boolean;
  isDepot?: boolean;
  completedAt?: string;
}

export interface VisitHistory {
  id: string;
  managerName: string;
  customerCode: string;
  worksiteSeq: string;
  companyName: string;
  storeName: string;
  fullName: string;
  visitDate: string;
  visitDateTime: string;
  visitTime: string;
  weekdayNo?: number;
  weekdayName?: string;
  weekNo?: number;
  timeBasis?: string;
  recoveryVolume: number;
  inboundVolume?: number;
  itemCode?: string;
  itemName?: string;
  palletType?: string;
  moveCode?: string;
  moveSeq?: string;
  costAmount?: number;
  vehicleNo?: string;
  address: string;
  lat: number;
  lng: number;
}

export interface VisitRecommendation {
  customer: Customer;
  type: RecommendationType;
  score: number;
  probability: number;
  reason: string;
  expectedWeekday?: number;
  expectedTimeSlot?: string;
  cycleWeeks?: number;
  daysSinceRecovery?: number;
  addedMinutes?: number;
  addedDistanceKm?: number;
  isFixed?: boolean;
  expectedRecoveryVolume?: number;
}

export interface RouteStop {
  customer: Customer;
  arrivalTime: string;
  departureTime: string;
  travelTimeFromPrev: number;
  distanceFromPrev: number;
  waitMinutes?: number;
  expectedTimeSlot?: string;
  timeWindowStatus?: "early_wait" | "on_time" | "late";
}

export interface RouteResult {
  minutes: number;
  distanceKm: number;
  path?: LatLng[];
  source: "tmap" | "fallback";
}

export interface RouteSegment {
  from: Customer;
  to: Customer;
  minutes: number;
  distanceKm: number;
  path: LatLng[];
  source: "tmap" | "fallback";
}

export interface LatLng {
  lat: number;
  lng: number;
}
