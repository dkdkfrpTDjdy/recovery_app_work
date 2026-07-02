/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  FileCheck,
  LocateFixed,
  MapPinned,
  Navigation,
  Plus,
  RefreshCw,
  Route,
  Search,
  Share2,
  Trash2,
  Truck,
  Upload,
  User,
} from "lucide-react";
import type {
  Customer,
  LatLng,
  PalletItemStock,
  RecommendationType,
  RouteSegment,
  RouteStop,
  VisitHistory,
  VisitRecommendation,
} from "./types";
import {
  generateSmartRecommendations,
  getTrafficRouteOrFallback,
  siteKey,
} from "./recommendationEngine";
import { isTmapAvailable, loadTmapSdk } from "./tmapClient";

const today = () => new Date().toISOString().slice(0, 10);
const weekdayKo = ["일", "월", "화", "수", "목", "금", "토"];

type ActiveTab = "recommend" | "route" | "pickup" | "diary";

const normalizeHeader = (value: unknown): string => {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/[()（）\[\]{}_-]/g, "")
    .toLowerCase();
};

const getCellByHeader = (row: Record<string, unknown>, candidates: string[]) => {
  const normalizedCandidates = new Set(candidates.map(normalizeHeader));
  for (const [key, value] of Object.entries(row)) {
    if (normalizedCandidates.has(normalizeHeader(key))) return value;
  }
  return "";
};

const parseDate = (val: unknown): string => {
  if (val === null || val === undefined || val === "") return "";
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  if (typeof val === "number") {
    const date = new Date((val - 25569) * 86400 * 1000);
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const raw = String(val).trim();
  if (!raw) return "";
  const normalized = raw.replace(/\./g, "-").replace(/\//g, "-").replace(/\s+.*/, "");
  const match = normalized.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  return normalized;
};

const maxDateString = (values: Array<string | undefined | null>) => {
  const valid = values
    .filter((value): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value)))
    .sort();
  return valid[valid.length - 1] || "";
};

const diffDaysByDateString = (from?: string | null, to?: string | null) => {
  if (!from || !to) return 9999;
  const a = new Date(`${from}T12:00:00`);
  const b = new Date(`${to}T12:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 9999;
  return Math.max(0, Math.floor((b.getTime() - a.getTime()) / (24 * 60 * 60 * 1000)));
};

const parseDateTime = (val: unknown, fallbackDate?: string, fallbackTime?: string): string => {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    const hh = String(val.getHours()).padStart(2, "0");
    const mm = String(val.getMinutes()).padStart(2, "0");
    const ss = String(val.getSeconds()).padStart(2, "0");
    return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
  }
  if (typeof val === "number") {
    const date = new Date((val - 25569) * 86400 * 1000);
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    const ss = String(date.getSeconds()).padStart(2, "0");
    return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
  }
  const raw = String(val ?? "").trim();
  if (raw) {
    const normalized = raw.replace(/\./g, "-").replace(/\//g, "-");
    const match = normalized.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
    if (match) {
      const hh = (match[4] ?? "00").padStart(2, "0");
      const mm = (match[5] ?? "00").padStart(2, "0");
      const ss = (match[6] ?? "00").padStart(2, "0");
      return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")} ${hh}:${mm}:${ss}`;
    }
  }
  if (fallbackDate) return `${fallbackDate} ${fallbackTime || "00:00:00"}`;
  return "";
};

const parseNumber = (val: unknown): number => {
  if (val === null || val === undefined || val === "") return 0;
  const num = Number(String(val).replace(/,/g, "").replace(/%/g, "").trim());
  return Number.isFinite(num) ? num : 0;
};

const parseCoordinate = (val: unknown): number | null => {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(String(val).replace(/,/g, "").trim());
  return Number.isFinite(num) ? num : null;
};

const isValidKoreaWgs84 = (lng: number | null, lat: number | null): boolean => {
  if (lng === null || lat === null) return false;
  return lng >= 124 && lng <= 132 && lat >= 32 && lat <= 39;
};

const getTmapObject = (sdk?: any) => sdk || (window as any).Tmapv2 || (window as any).tmapv2;

const createTmapLatLng = (lat: number, lng: number, sdk?: any) => {
  const Tmapv2 = getTmapObject(sdk);
  if (!Tmapv2?.LatLng) throw new Error("Tmapv2.LatLng 객체를 찾지 못했습니다.");
  try {
    return new Tmapv2.LatLng(lat, lng);
  } catch {
    return Tmapv2.LatLng(lat, lng);
  }
};

const createNumberedMarkerHtml = (order: number) => `
  <div style="width:30px;height:30px;border-radius:9999px;background:#047857;color:white;border:3px solid white;box-shadow:0 4px 10px rgba(15,23,42,.35);display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:900;font-family:Arial,sans-serif;">${order}</div>
`;

const minutesToClock = (start: string, offset: number) => {
  const [h, m] = start.split(":").map(Number);
  const total = h * 60 + m + offset;
  const hh = Math.floor((total % (24 * 60)) / 60);
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
};

const clockToMinutes = (time: string) => {
  const [hh, mm] = String(time || "00:00").split(":").map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return 0;
  return hh * 60 + mm;
};

const parseTimeSlotStart = (slot?: string) => {
  const start = String(slot || "").split("~")[0]?.trim();
  const [hh, mm] = String(start || "").split(":").map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return hh * 60 + mm;
};

const parseTimeSlotEnd = (slot?: string) => {
  const end = String(slot || "").split("~")[1]?.trim();
  const [hh, mm] = String(end || "").split(":").map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return hh * 60 + mm;
};

const getBrowserLocation = (): Promise<LatLng | undefined> => {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(undefined);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(undefined),
      { enableHighAccuracy: true, timeout: 5000, maximumAge: 5 * 60 * 1000 },
    );
  });
};

const routeLabel = (type?: RecommendationType) => {
  switch (type) {
    case "HABIT_WEEKLY": return "확정 반복";
    case "HABIT_BIWEEKLY": return "확정 반복";
    case "HABIT_THREE_WEEKLY": return "확정 반복";
    case "HABIT_MONTHLY": return "확정 반복";
    case "HABIT_CANDIDATE": return "반복 후보";
    case "ROUTE_OVERDUE": return "장기 미방문";
    case "ROUTE_SMALL": return "미방문 추천";
    case "DELAY": return "지연 수요처";
    case "NEW_CUSTOMER": return "신규";
    case "DEPOT_RETURN": return "지점 복귀";
    case "MANUAL": return "수동 추가";
    default: return "방문 대상";
  }
};


const isFixedHabitType = (type?: RecommendationType) =>
  type === "HABIT_WEEKLY" ||
  type === "HABIT_BIWEEKLY" ||
  type === "HABIT_THREE_WEEKLY" ||
  type === "HABIT_MONTHLY";

const isHabitCandidateType = (type?: RecommendationType) => type === "HABIT_CANDIDATE";

const badgeClass = (type?: RecommendationType) => {
  if (isFixedHabitType(type)) return "bg-violet-100 text-violet-700 ring-1 ring-violet-200";
  if (type === "HABIT_CANDIDATE") return "bg-sky-100 text-sky-700 ring-1 ring-sky-200";
  if (type === "ROUTE_OVERDUE") return "bg-rose-100 text-rose-700 ring-1 ring-rose-200";
  if (type === "NEW_CUSTOMER") return "bg-emerald-100 text-emerald-700 ring-1 ring-emerald-200";
  if (type === "DELAY") return "bg-orange-100 text-orange-700 ring-1 ring-orange-200";
  if (type === "DEPOT_RETURN") return "bg-cyan-100 text-cyan-700 ring-1 ring-cyan-200";
  if (type === "MANUAL") return "bg-slate-100 text-slate-700 ring-1 ring-slate-200";
  return "bg-amber-100 text-amber-700 ring-1 ring-amber-200";
};

const inferPalletType = (itemCode: string, itemName: string) => {
  const text = `${itemCode} ${itemName}`.toUpperCase();
  if (text.includes("11A") || itemCode.includes("B0111")) return "11A";
  if (text.includes("12A") || itemCode.includes("B0112")) return "12A";
  if (text.includes("13A") || itemCode.includes("B0113")) return "13A";
  if (text.includes("14A") || itemCode.includes("B0114")) return "14A";
  if (text.includes("15A") || itemCode.includes("B0115")) return "15A";
  if (text.includes("18A") || itemCode.includes("B0118")) return "18A";
  return "기타";
};

const PALLET_TYPES = [
  { code: "11A", label: "11A", equivalent: 1.0 },
  { code: "12A", label: "12A", equivalent: 1.0 },
  { code: "13A", label: "13A", equivalent: 1.1 },
  { code: "14A", label: "14A", equivalent: 1.2 },
  { code: "15A", label: "15A", equivalent: 1.35 },
  { code: "18A", label: "18A", equivalent: 1.6 },
  { code: "기타", label: "기타", equivalent: 1.0 },
];

const VEHICLES = [
  { id: "1t", label: "1톤", capacity: 45 },
  { id: "1.4t", label: "1.4톤", capacity: 65 },
  { id: "2.5t", label: "2.5톤", capacity: 115 },
  { id: "3.5t", label: "3.5톤", capacity: 155 },
  { id: "5t", label: "5톤", capacity: 230 },
];

const readWorkbookRows = async (file: File): Promise<Record<string, unknown>[]> => {
  if (file.name.toLowerCase().endsWith(".csv") || file.type.includes("csv")) {
    const text = await file.text();
    const workbook = XLSX.read(text, { type: "string", cellDates: true, raw: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: true });
  }

  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data, { type: "array", cellDates: true, raw: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: true });
};

const parseCycleDiaryRows = (rows: Record<string, unknown>[], sourceLabel: string) => {
  const bySite = new Map<string, { base: Customer; items: PalletItemStock[] }>();
  let skipped = 0;
  let invalidCoord = 0;
  let maxDataDate = "";

  rows.forEach((row) => {
    const customerCode = String(getCellByHeader(row, ["업체코드", "DEMD_CODE", "수요처코드", "P코드"])).trim();
    const worksiteSeq = String(getCellByHeader(row, ["순번", "DEMD_NUMB", "작업장순번", "업장순번"])).trim();
    const companyName = String(getCellByHeader(row, ["업체명", "DEMD_NAME", "수요처명", "회사명"])).trim();
    const storeName = String(getCellByHeader(row, ["업장명", "POST_NAME", "작업장명", "우편명"])).trim();
    const address = String(getCellByHeader(row, ["신주소", "CHRG_ADDR", "출고처주소1", "주소", "도로명주소"])).trim();
    const oldAddress = String(getCellByHeader(row, ["구주소", "CHRG_ADR2", "출고처주소2"])).trim();
    const lng = parseCoordinate(getCellByHeader(row, ["경도", "LONG_TUDE", "LNG", "LONGITUDE"]));
    const lat = parseCoordinate(getCellByHeader(row, ["위도", "LATI_TUDE", "LAT", "LATITUDE"]));

    if (!customerCode || !worksiteSeq || !companyName) {
      skipped += 1;
      return;
    }
    if (!isValidKoreaWgs84(lng, lat)) {
      invalidCoord += 1;
      return;
    }

    const itemCode = String(getCellByHeader(row, ["품목코드", "ITEM_CODE"])).trim();
    const itemName = String(getCellByHeader(row, ["품목명", "ITEM_NAME", "SHOT_NAME", "DEMD_ITEM_TYPE"])).trim();
    const recoveryStock = parseNumber(getCellByHeader(row, ["회수재고", "BACK_VOLM"]));
    const stockVolume = parseNumber(getCellByHeader(row, ["총재고", "STOC_VOLM"]));
    const inboundVolume = parseNumber(getCellByHeader(row, ["이동입고총수량", "MS00_VOLM", "입고량"]));
    const outboundVolume = parseNumber(getCellByHeader(row, ["이동출고총수량", "MD00_VOLM", "출고량"]));
    const recentInboundDate = parseDate(getCellByHeader(row, ["최근입고일", "MS01_LAST_DATE"]));
    const recentOutboundDate = parseDate(getCellByHeader(row, ["최근출고일", "MD01_LAST_DATE"]));
    const recentRecoveryDate = parseDate(getCellByHeader(row, ["최근회수일", "RS06_LAST_DATE"]));
    const recentRecoveryInboundDate = parseDate(getCellByHeader(row, ["최근회수입고일", "RS01_LAST_DATE"]));
    maxDataDate = maxDateString([maxDataDate, recentInboundDate, recentOutboundDate, recentRecoveryDate, recentRecoveryInboundDate]);
    const daysSinceRecovery = parseNumber(getCellByHeader(row, ["미방문일수", "NONN_VIST_DATE", "RS06_LAST_MI90"]));
    const recentRecoveryVolume = parseNumber(getCellByHeader(row, ["최근회수량", "RS06_LAST"]));

    const key = `${customerCode}-${worksiteSeq}`;
    const fullName = storeName || companyName || key;
    const item: PalletItemStock = {
      itemCode,
      itemName,
      palletType: inferPalletType(itemCode, itemName),
      stockVolume,
      recoveryStock,
      inboundVolume,
      outboundVolume,
      recentInboundDate,
      recentRecoveryDate,
    };

    if (!bySite.has(key)) {
      bySite.set(key, {
        base: {
          id: key,
          managerName: "방문주기일지",
          customerCode,
          worksiteSeq,
          companyName,
          storeName,
          fullName,
          recentShipmentDate: recentInboundDate,
          recentInboundDate,
          recentRecoveryDate: recentRecoveryDate || null,
          shipmentVolume: inboundVolume,
          recoveryVolume: recentRecoveryVolume,
          totalRecoveryVolume: 0,
          recoveryStock,
          expectedRecoveryVolume: Math.max(0, recoveryStock),
          visitCount: parseNumber(getCellByHeader(row, ["방문일수", "RS06_DATE_CNTT"])),
          lastVisitDateTime: recentRecoveryDate ? `${recentRecoveryDate} 00:00:00` : "",
          address: address || oldAddress,
          oldAddress,
          lat: lat!,
          lng: lng!,
          coordinateSource: "db",
          areaName: String(getCellByHeader(row, ["권역명", "AREA_NAME"])).trim(),
          cycleName: String(getCellByHeader(row, ["주기명", "CYCL_NAME"])).trim(),
          sectionName: String(getCellByHeader(row, ["구간명", "SECT_NAME"])).trim(),
          nonVisitName: String(getCellByHeader(row, ["미방문사유", "NONE_NAME"])).trim(),
          demandType: String(getCellByHeader(row, ["업체유형", "DEMD_TYPE"])).trim(),
          managementType: String(getCellByHeader(row, ["관리유형", "MNGT_TYPE"])).trim(),
          daysSinceRecovery,
          nonVisitFlag: String(getCellByHeader(row, ["장기미방문", "NONN_VIST"])).trim(),
          nonVisitAdviceFlag: String(getCellByHeader(row, ["미방문추천", "NONN_VIST_ADVT"])).trim(),
          delayFlag: String(getCellByHeader(row, ["지연수요처", "DLAY_DEMD"])).trim(),
          newCustomerFlag: String(getCellByHeader(row, ["신규수요처", "신규", "NEW_DEMD"])).trim(),
          runFlag: String(getCellByHeader(row, ["운영수요처", "RUNN_DEMD"])).trim(),
          palletItems: [],
          assignmentSource: "cycle_diary",
          isTarget: false,
          isRecommended: false,
          serviceTime: recoveryStock <= 10 ? 10 : recoveryStock <= 40 ? 20 : 30,
        },
        items: [],
      });
    }

    const current = bySite.get(key)!;
    current.items.push(item);
    current.base.shipmentVolume += inboundVolume;
    current.base.recoveryStock += bySite.get(key)!.items.length === 1 ? 0 : recoveryStock;
    current.base.expectedRecoveryVolume = Math.max(current.base.expectedRecoveryVolume, current.base.recoveryStock);
    current.base.recoveryVolume = Math.max(current.base.recoveryVolume, recentRecoveryVolume);
    current.base.serviceTime = current.base.expectedRecoveryVolume <= 10 ? 10 : current.base.expectedRecoveryVolume <= 40 ? 20 : 30;
  });

  const customers = [...bySite.values()].map(({ base, items }) => ({
    ...base,
    palletItems: items,
    expectedRecoveryVolume: Math.max(0, items.reduce((sum, item) => sum + item.recoveryStock, 0)),
    recoveryStock: Math.max(0, items.reduce((sum, item) => sum + item.recoveryStock, 0)),
    shipmentVolume: Math.max(0, items.reduce((sum, item) => sum + item.inboundVolume, 0)),
  }));

  const effectiveDataDate = maxDataDate || today();
  for (const customer of customers) {
    const basisDate = customer.recentRecoveryDate || customer.recentInboundDate || "";
    const days = diffDaysByDateString(basisDate, effectiveDataDate);
    customer.daysSinceRecovery = days;

    const demandType = String(customer.demandType ?? "").padStart(2, "0");
    const hasRecoveryStock = Number(customer.recoveryStock ?? 0) > 0;
    const isDemandSite = demandType === "01" || demandType === "1";

    const inboundDays = diffDaysByDateString(customer.recentInboundDate || "", effectiveDataDate);
    const isNewCustomer = isDemandSite && !customer.recentRecoveryDate && inboundDays >= 0 && inboundDays < 31;
    customer.newCustomerFlag = customer.newCustomerFlag || (isNewCustomer ? "신규" : "");

    if (hasRecoveryStock && isDemandSite && days > 90) {
      customer.nonVisitFlag = "장기";
      customer.nonVisitAdviceFlag = "";
      customer.delayFlag = "지연";
    } else if (hasRecoveryStock && isDemandSite && days > 60) {
      customer.nonVisitFlag = "";
      customer.nonVisitAdviceFlag = "미방";
      customer.delayFlag = "지연";
    } else if (hasRecoveryStock && isDemandSite && days > 30) {
      customer.nonVisitFlag = "";
      customer.nonVisitAdviceFlag = "";
      customer.delayFlag = "지연";
    } else {
      customer.nonVisitFlag = "";
      customer.nonVisitAdviceFlag = "";
      customer.delayFlag = "";
    }
  }

  customers.sort((a, b) => {
    const area = String(a.areaName ?? "").localeCompare(String(b.areaName ?? ""), "ko-KR");
    if (area !== 0) return area;
    return a.fullName.localeCompare(b.fullName, "ko-KR");
  });

  return {
    customers,
    maxDataDate,
    message: `${sourceLabel} · 방문주기일지 ${rows.length.toLocaleString()}행 / 업체 ${customers.length.toLocaleString()}개 / 데이터기준 ${maxDataDate || "확인불가"} / 제외 ${skipped.toLocaleString()}건 / 좌표오류 ${invalidCoord.toLocaleString()}건`,
  };
};

const parseRecoveryHistoryRows = (rows: Record<string, unknown>[], sourceLabel: string) => {
  const histories: VisitHistory[] = [];
  let skipped = 0;

  rows.forEach((row, idx) => {
    const managerName = String(getCellByHeader(row, ["회수매니저명", "입력자명", "USER_NAME", "매니저명"])).trim();
    const customerCode = String(getCellByHeader(row, ["출고처코드", "DELV_CODE", "업체코드", "수요처코드"])).trim();
    const worksiteSeq = String(getCellByHeader(row, ["출고처순번", "DELV_NUMB", "순번", "작업장순번"])).trim();
    const companyName = String(getCellByHeader(row, ["출고처명", "DEMD_NAME", "업체명"])).trim();
    const storeName = String(getCellByHeader(row, ["우편명", "POST_NAME", "업장명"])).trim();
    const visitDateTime = parseDateTime(getCellByHeader(row, ["완료일", "ENDD_DATE", "이동입력일", "INST_DATE", "회수일시"]));
    const visitDate = visitDateTime.slice(0, 10);
    const recoveryVolume = parseNumber(getCellByHeader(row, ["완료수량", "ENDD_VOLM", "회수량", "최근회수량"]));
    const itemCode = String(getCellByHeader(row, ["품목코드", "ITEM_CODE"])).trim();
    const itemName = String(getCellByHeader(row, ["품목명", "ITEM_NAME", "SHOT_NAME"])).trim();
    const address = String(getCellByHeader(row, ["출고처주소1", "신주소", "주소"])).trim();
    const lng = parseCoordinate(getCellByHeader(row, ["경도", "LONG_TUDE", "LNG", "LONGITUDE"]));
    const lat = parseCoordinate(getCellByHeader(row, ["위도", "LATI_TUDE", "LAT", "LATITUDE"]));

    if (!managerName || !customerCode || !worksiteSeq || !visitDateTime) {
      skipped += 1;
      return;
    }

    const fullName = storeName || companyName || `${customerCode}-${worksiteSeq}`;
    histories.push({
      id: `${managerName}-${customerCode}-${worksiteSeq}-${visitDateTime}-${idx}`,
      managerName,
      customerCode,
      worksiteSeq,
      companyName: companyName || fullName,
      storeName,
      fullName,
      visitDate,
      visitDateTime,
      visitTime: visitDateTime.slice(11, 19),
      recoveryVolume,
      itemCode,
      itemName,
      palletType: inferPalletType(itemCode, itemName),
      moveCode: String(getCellByHeader(row, ["이동코드", "MOVE_CODE"])).trim(),
      moveSeq: String(getCellByHeader(row, ["이동순번", "MOVE_NUMB"])).trim(),
      costAmount: parseNumber(getCellByHeader(row, ["운반비용", "COST_MONY", "청구금액", "PRDT_MONY"])),
      vehicleNo: `${String(getCellByHeader(row, ["차량번호1", "CARS_NUM1"])).trim()} ${String(getCellByHeader(row, ["차량번호2", "CARS_NUM2"])).trim()}`.trim(),
      address,
      lat: lat ?? 0,
      lng: lng ?? 0,
    });
  });

  const dates = histories.map((h) => h.visitDate).filter(Boolean).sort();
  const managerNames = Array.from(new Set(histories.map((h) => h.managerName))).sort((a, b) => a.localeCompare(b, "ko-KR"));

  return {
    histories,
    managerNames,
    minVisitDate: dates[0],
    maxVisitDate: dates[dates.length - 1],
    message: `${sourceLabel} · 회수이력 ${histories.length.toLocaleString()}건 / 매니저 ${managerNames.length.toLocaleString()}명 / 제외 ${skipped.toLocaleString()}건`,
  };
};

function TmapRoutePanel({ stops, segments }: { stops: Customer[]; segments: RouteSegment[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const overlaysRef = useRef<any[]>([]);
  const [mapError, setMapError] = useState<string | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    if (!isTmapAvailable()) {
      setMapError("Tmap Key 미설정: 지도 없이 추천/구간표만 표시합니다.");
      return;
    }

    let cancelled = false;
    loadTmapSdk()
      .then((Tmapv2) => {
        if (cancelled || !containerRef.current) return;
        const center = stops[0]
          ? createTmapLatLng(stops[0].lat, stops[0].lng, Tmapv2)
          : createTmapLatLng(37.5665, 126.9780, Tmapv2);
        if (!mapRef.current) {
          mapRef.current = new Tmapv2.Map(containerRef.current, {
            center,
            width: "100%",
            height: "100%",
            zoom: 12,
          });
        }
        setMapError(null);
      })
      .catch((err) => setMapError(err.message || "Tmap 지도 로드 실패"));

    return () => {
      cancelled = true;
    };
  }, [stops]);

  useEffect(() => {
    if (!isTmapAvailable() || !mapRef.current) return;
    const Tmapv2 = getTmapObject();
    if (!Tmapv2?.Marker || !Tmapv2?.Polyline) return;

    overlaysRef.current.forEach((overlay) => overlay.setMap?.(null));
    overlaysRef.current = [];

    stops.forEach((stop, idx) => {
      const marker = new Tmapv2.Marker({
        position: createTmapLatLng(stop.lat, stop.lng, Tmapv2),
        map: mapRef.current,
        title: `${idx + 1}. ${stop.fullName}`,
        iconHTML: createNumberedMarkerHtml(idx + 1),
        iconSize: new Tmapv2.Size(30, 30),
        offset: new Tmapv2.Point(15, 30),
      });
      overlaysRef.current.push(marker);
    });

    segments.forEach((segment) => {
      const path = segment.path.length > 0 ? segment.path : [
        { lat: segment.from.lat, lng: segment.from.lng },
        { lat: segment.to.lat, lng: segment.to.lng },
      ];
      const polyline = new Tmapv2.Polyline({
        path: path.map((p) => createTmapLatLng(p.lat, p.lng, Tmapv2)),
        strokeColor: segment.source === "tmap" ? "#0f766e" : "#f97316",
        strokeWeight: 6,
        strokeOpacity: 0.88,
        map: mapRef.current,
      });
      overlaysRef.current.push(polyline);
    });

    if (stops[0] && typeof mapRef.current.setCenter === "function") {
      mapRef.current.setCenter(createTmapLatLng(stops[0].lat, stops[0].lng, Tmapv2));
    }
  }, [stops, segments]);

  return (
    <section className="overflow-hidden rounded-[2rem] border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-3">
        <div>
          <h2 className="flex items-center gap-1 text-sm font-black text-slate-800">
            <MapPinned className="h-4 w-4 text-emerald-600" /> Tmap 경로 지도
          </h2>
          <p className="text-[11px] text-slate-400">실제 경로선은 Tmap API 응답 기반</p>
        </div>
        <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-500">{segments.length}구간</span>
      </div>
      <div className="relative h-[360px] w-full bg-slate-100">
        <div ref={containerRef} className="h-full w-full" />
        {mapError && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/70 p-5 text-center text-white">
            <div>
              <MapPinned className="mx-auto mb-3 h-8 w-8 text-emerald-300" />
              <p className="text-sm font-bold">{mapError}</p>
              <p className="mt-2 text-xs text-slate-200">Tmap 키가 없으면 지도 대신 추천/구간표만 확인됩니다.</p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export default function App() {
  const [inquiryDate, setInquiryDate] = useState<string>(today());
  const [startTime, setStartTime] = useState<string>("09:00");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [visitHistory, setVisitHistory] = useState<VisitHistory[]>([]);
  const [selectedManager, setSelectedManager] = useState<string>("");
  const [managerSearchTerm, setManagerSearchTerm] = useState<string>("");
  const [customerSearchTerm, setCustomerSearchTerm] = useState<string>("");
  const [cycleInfo, setCycleInfo] = useState<string>("");
  const [historyInfo, setHistoryInfo] = useState<string>("");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [smartRecommendations, setSmartRecommendations] = useState<VisitRecommendation[]>([]);
  const [isRecommendationLoading, setIsRecommendationLoading] = useState(false);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [routeSegments, setRouteSegments] = useState<RouteSegment[]>([]);
  const [isRouteLoading, setIsRouteLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("recommend");
  const [vehicleId, setVehicleId] = useState("2.5t");
  const [pickupCounts, setPickupCounts] = useState<Record<string, Record<string, number>>>({});
  const [manualSearch, setManualSearch] = useState("");
  const [completedStopIds, setCompletedStopIds] = useState<Set<string>>(new Set());
  const [branchName, setBranchName] = useState("[센터] 김포");
  const [branchLat, setBranchLat] = useState("37.6525616");
  const [branchLng, setBranchLng] = useState("126.6519769");
  const [operationNote, setOperationNote] = useState<string | null>(null);

  const managerNames = useMemo(() => {
    const names = Array.from(new Set<string>(visitHistory.map((h) => h.managerName))).sort((a, b) => a.localeCompare(b, "ko-KR"));
    return names;
  }, [visitHistory]);

  const visibleManagers = useMemo(() => {
    const term = managerSearchTerm.trim().toLowerCase();
    if (!term) return managerNames;
    return managerNames.filter((name) => name.toLowerCase().includes(term));
  }, [managerNames, managerSearchTerm]);

  const targetStops = useMemo(() => {
    return customers
      .filter((customer) => customer.isTarget)
      .sort((a, b) => (a.visitOrder ?? 9999) - (b.visitOrder ?? 9999));
  }, [customers]);

  const targetStopIds = useMemo(() => targetStops.map((s) => s.id).join("|"), [targetStops]);

  const routeSummary = useMemo(() => {
    const minutes = routeSegments.reduce((sum, s) => sum + s.minutes, 0);
    const distance = Math.round(routeSegments.reduce((sum, s) => sum + s.distanceKm, 0) * 10) / 10;
    return { minutes, distance };
  }, [routeSegments]);

  const selectedVehicle = VEHICLES.find((vehicle) => vehicle.id === vehicleId) ?? VEHICLES[2];

  const pickupEquivalent = useMemo(() => {
    return Object.values(pickupCounts).reduce<number>((siteSum, siteCounts) => {
      const rowSum = PALLET_TYPES.reduce<number>((sum, type) => sum + (siteCounts[type.code] ?? 0) * type.equivalent, 0);
      return siteSum + rowSum;
    }, 0);
  }, [pickupCounts]);

  const remainingCapacity = Math.max(0, selectedVehicle.capacity - pickupEquivalent);
  const capacityRate = selectedVehicle.capacity > 0 ? Math.round((pickupEquivalent / selectedVehicle.capacity) * 100) : 0;

  const getSitePickupEquivalent = (customerId: string) => {
    const siteCounts = pickupCounts[customerId] ?? {};
    return PALLET_TYPES.reduce<number>((sum, type) => sum + (siteCounts[type.code] ?? 0) * type.equivalent, 0);
  };

  const fixedRecommendations = smartRecommendations.filter((rec) => rec.isFixed);
  const candidateRecommendations = smartRecommendations.filter((rec) => !rec.isFixed);

  const diarySearchResults = useMemo(() => {
    const term = customerSearchTerm.trim().toLowerCase();
    if (!term) return customers.slice(0, 80);
    return customers
      .filter((customer) =>
        customer.fullName.toLowerCase().includes(term) ||
        customer.customerCode.toLowerCase().includes(term) ||
        customer.worksiteSeq.toLowerCase().includes(term) ||
        customer.address.toLowerCase().includes(term),
      )
      .slice(0, 80);
  }, [customers, customerSearchTerm]);

  const manualSearchResults = useMemo(() => {
    const term = manualSearch.trim().toLowerCase();
    if (!term) return [];
    return customers
      .filter((customer) =>
        customer.fullName.toLowerCase().includes(term) ||
        customer.companyName.toLowerCase().includes(term) ||
        customer.storeName.toLowerCase().includes(term) ||
        customer.address.toLowerCase().includes(term),
      )
      .slice(0, 8);
  }, [customers, manualSearch]);

  const itinerary: RouteStop[] = useMemo(() => {
    let offset = 0;
    const routeStartMinute = clockToMinutes(startTime);

    return targetStops.map((customer, idx) => {
      const segment = idx === 0 ? undefined : routeSegments[idx - 1];
      if (segment) offset += segment.minutes;

      let waitMinutes = 0;
      let timeWindowStatus: RouteStop["timeWindowStatus"] | undefined;
      const slotStart = customer.timeLocked ? parseTimeSlotStart(customer.expectedTimeSlot) : null;
      const slotEnd = customer.timeLocked ? parseTimeSlotEnd(customer.expectedTimeSlot) : null;

      if (slotStart !== null) {
        const desiredOffset = slotStart - routeStartMinute;
        if (offset < desiredOffset) {
          waitMinutes = desiredOffset - offset;
          offset = desiredOffset;
          timeWindowStatus = "early_wait";
        } else if (slotEnd !== null && routeStartMinute + offset > slotEnd) {
          timeWindowStatus = "late";
        } else {
          timeWindowStatus = "on_time";
        }
      }

      const arrivalTime = minutesToClock(startTime, offset);
      offset += customer.serviceTime;
      const departureTime = minutesToClock(startTime, offset);
      return {
        customer,
        arrivalTime,
        departureTime,
        travelTimeFromPrev: segment?.minutes ?? 0,
        distanceFromPrev: segment?.distanceKm ?? 0,
        waitMinutes,
        expectedTimeSlot: customer.expectedTimeSlot,
        timeWindowStatus,
      };
    });
  }, [targetStops, routeSegments, startTime]);

  const handleCycleDiaryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rows = await readWorkbookRows(file);
      const parsed = parseCycleDiaryRows(rows, file.name);
      if (parsed.customers.length === 0) {
        throw new Error("방문주기일지에서 유효한 업체를 찾지 못했습니다. 업체코드, 순번, 업체명, 위도, 경도 컬럼을 확인하세요.");
      }
      setCustomers(parsed.customers);
      setCompletedStopIds(new Set());
      setPickupCounts({});
      setOperationNote(null);
      setCycleInfo(parsed.message);
      if (parsed.maxDataDate) setInquiryDate(parsed.maxDataDate);
      setSmartRecommendations([]);
      setRouteSegments([]);
      setUploadError(null);
    } catch (err: any) {
      console.error(err);
      setUploadError(err.message || "방문주기일지 업로드 실패");
    } finally {
      e.target.value = "";
    }
  };

  const handleRecoveryHistoryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rows = await readWorkbookRows(file);
      const parsed = parseRecoveryHistoryRows(rows, file.name);
      if (parsed.histories.length === 0) {
        throw new Error("회수이력에서 유효한 방문이력을 찾지 못했습니다. 회수매니저명, 출고처코드, 출고처순번, 완료일 컬럼을 확인하세요.");
      }
      setVisitHistory(parsed.histories);
      setHistoryInfo(parsed.message);
      if (parsed.maxVisitDate) setInquiryDate(parsed.maxVisitDate);
      const firstManager = parsed.managerNames[0] || "";
      setSelectedManager(firstManager);
      setManagerSearchTerm(firstManager);
      setSmartRecommendations([]);
      setUploadError(null);
    } catch (err: any) {
      console.error(err);
      setUploadError(err.message || "회수이력 업로드 실패");
    } finally {
      e.target.value = "";
    }
  };

  const buildRouteSegments = async (stops: Customer[]) => {
    if (stops.length < 2) {
      setRouteSegments([]);
      return;
    }
    setIsRouteLoading(true);
    try {
      const segments: RouteSegment[] = [];
      for (let i = 0; i < stops.length - 1; i += 1) {
        const from = stops[i];
        const to = stops[i + 1];
        const route = await getTrafficRouteOrFallback({ lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng });
        segments.push({
          from,
          to,
          minutes: route.minutes,
          distanceKm: route.distanceKm,
          path: route.path || [{ lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng }],
          source: route.source,
        });
      }
      setRouteSegments(segments);
    } finally {
      setIsRouteLoading(false);
    }
  };

  useEffect(() => {
    buildRouteSegments(targetStops);
  }, [targetStopIds]);

  const getStraightDistanceKm = (a: LatLng, b: LatLng) => {
    const R = 6371;
    const dLat = ((b.lat - a.lat) * Math.PI) / 180;
    const dLng = ((b.lng - a.lng) * Math.PI) / 180;
    const lat1 = (a.lat * Math.PI) / 180;
    const lat2 = (b.lat * Math.PI) / 180;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };

  const findBestInsertOrder = (candidate: Customer, orderedStops: Customer[]) => {
    if (orderedStops.length === 0) return 1;
    if (orderedStops.length === 1) return 2;

    let bestIndex = orderedStops.length;
    let bestExtraDistance = Number.POSITIVE_INFINITY;

    for (let i = 0; i <= orderedStops.length; i += 1) {
      const prev = orderedStops[i - 1];
      const next = orderedStops[i];
      let extraDistance = 0;

      if (prev && next) {
        const original = getStraightDistanceKm({ lat: prev.lat, lng: prev.lng }, { lat: next.lat, lng: next.lng });
        const inserted =
          getStraightDistanceKm({ lat: prev.lat, lng: prev.lng }, { lat: candidate.lat, lng: candidate.lng }) +
          getStraightDistanceKm({ lat: candidate.lat, lng: candidate.lng }, { lat: next.lat, lng: next.lng });
        extraDistance = inserted - original;
      } else if (prev) {
        extraDistance = getStraightDistanceKm({ lat: prev.lat, lng: prev.lng }, { lat: candidate.lat, lng: candidate.lng });
      } else if (next) {
        extraDistance = getStraightDistanceKm({ lat: candidate.lat, lng: candidate.lng }, { lat: next.lat, lng: next.lng });
      }

      if (extraDistance < bestExtraDistance) {
        bestExtraDistance = extraDistance;
        bestIndex = i;
      }
    }

    return bestIndex + 1;
  };

  const insertCustomerAtBestPosition = (orderedStops: Customer[], candidate: Customer) => {
    if (orderedStops.some((stop) => stop.id === candidate.id)) return orderedStops;
    const insertOrder = findBestInsertOrder(candidate, orderedStops);
    const insertIndex = Math.max(0, insertOrder - 1);
    return [...orderedStops.slice(0, insertIndex), candidate, ...orderedStops.slice(insertIndex)];
  };

  const runSmartRecommendation = async (capacityOverride?: number, selectedStopsOverride?: Customer[], completedIdsOverride?: Set<string>): Promise<VisitRecommendation[]> => {
    if (customers.length === 0) {
      setRecommendationError("방문주기일지를 먼저 업로드하세요.");
      return [];
    }
    if (!selectedManager) {
      setRecommendationError("회수이력 업로드 후 회수매니저를 선택하세요.");
      return [];
    }

    setIsRecommendationLoading(true);
    setRecommendationError(null);
    try {
      const targetDate = new Date(`${inquiryDate}T12:00:00`);
      const currentLocation = await getBrowserLocation();
      const effectiveCompletedIds = completedIdsOverride ?? completedStopIds;
      const baseSelectedStops = selectedStopsOverride ?? targetStops;
      const activeCustomers = customers.filter((customer) => !effectiveCompletedIds.has(customer.id) && !customer.isDepot);
      const activeSelectedStops = baseSelectedStops.filter((customer) => !effectiveCompletedIds.has(customer.id) && !customer.isDepot);
      const results = await generateSmartRecommendations({
        customers: activeCustomers,
        visitHistory,
        managerName: selectedManager,
        targetDate,
        selectedStops: activeSelectedStops,
        currentLocation,
        remainingCapacitySheets: capacityOverride,
      });
      setSmartRecommendations(results);
      const recMap = new Map(results.map((rec) => [rec.customer.id, rec]));
      setCustomers((prev) => prev.map((customer) => {
        const rec = recMap.get(customer.id);
        if (!rec) return { ...customer, isRecommended: false };
        return {
          ...customer,
          isRecommended: true,
          recommendedType: rec.type,
          recommendationReason: rec.reason,
        };
      }));
      setActiveTab("recommend");
      return results;
    } catch (err: any) {
      console.error(err);
      setRecommendationError(err.message || "추천 계산 중 오류가 발생했습니다.");
      return [];
    } finally {
      setIsRecommendationLoading(false);
    }
  };

  const isFixedHabitRecommendation = (rec: VisitRecommendation) => isFixedHabitType(rec.type) && Boolean(rec.expectedTimeSlot);

  const recommendationSlotStart = (rec: VisitRecommendation) => parseTimeSlotStart(rec.expectedTimeSlot) ?? 9999;

  const withRecommendationMeta = (customer: Customer, rec?: VisitRecommendation): Customer => {
    if (!rec) return customer;
    const timeLocked = rec.type.startsWith("HABIT") && Boolean(rec.expectedTimeSlot);
    return {
      ...customer,
      recommendedType: rec.type,
      recommendationReason: rec.reason,
      expectedWeekday: rec.expectedWeekday,
      expectedTimeSlot: rec.expectedTimeSlot,
      timeLocked,
    };
  };

  const pickNearestRec = (pool: VisitRecommendation[], last?: Customer) => {
    if (pool.length === 0) return undefined;
    if (!last) return [...pool].sort((a, b) => b.score - a.score)[0];
    return [...pool].sort((a, b) => {
      const ad = getStraightDistanceKm({ lat: last.lat, lng: last.lng }, { lat: a.customer.lat, lng: a.customer.lng });
      const bd = getStraightDistanceKm({ lat: last.lat, lng: last.lng }, { lat: b.customer.lat, lng: b.customer.lng });
      if (ad !== bd) return ad - bd;
      return b.score - a.score;
    })[0];
  };

  const buildTimeAwareRecommendationRoute = (recommendations: VisitRecommendation[]) => {
    const unique = Array.from(new Map<string, VisitRecommendation>(recommendations.map((rec) => [rec.customer.id, rec])).values());

    // 확정 반복은 후보가 아니라 시간제약 고정 방문지다.
    // 자동 경로 설정 시 모든 확정 반복을 먼저 포함하고, 반복 후보는 기본 자동 경로에 넣지 않는다.
    const fixedHabitRecs = unique
      .filter(isFixedHabitRecommendation)
      .sort((a, b) => recommendationSlotStart(a) - recommendationSlotStart(b) || b.score - a.score);
    const fixedWithoutSlot = unique
      .filter((rec) => isFixedHabitType(rec.type) && !rec.expectedTimeSlot)
      .sort((a, b) => b.score - a.score);
    const otherRecs = unique
      .filter((rec) => !isFixedHabitType(rec.type) && !isHabitCandidateType(rec.type))
      .sort((a, b) => b.score - a.score);

    const route: Customer[] = [];
    const used = new Set<string>();

    const pushRec = (rec: VisitRecommendation) => {
      if (used.has(rec.customer.id)) return;
      used.add(rec.customer.id);
      route.push(withRecommendationMeta(rec.customer, rec));
    };

    const appendNearestGroup = (group: VisitRecommendation[]) => {
      let pool = [...group].filter((rec) => !used.has(rec.customer.id));
      while (pool.length > 0) {
        const picked = pickNearestRec(pool, route[route.length - 1]);
        if (!picked) break;
        pushRec(picked);
        pool = pool.filter((rec) => rec.customer.id !== picked.customer.id);
      }
    };

    if (fixedHabitRecs.length === 0 && fixedWithoutSlot.length === 0) {
      let freeRoute: Customer[] = [];
      for (const rec of otherRecs) freeRoute = insertCustomerAtBestPosition(freeRoute, withRecommendationMeta(rec.customer, rec));
      return freeRoute;
    }

    // 시간창이 없는 확정 반복도 확정 반복이므로 일반 후보보다 먼저 포함한다.
    for (const rec of fixedWithoutSlot) pushRec(rec);

    const grouped = new Map<number, VisitRecommendation[]>();
    for (const rec of fixedHabitRecs) {
      const slot = recommendationSlotStart(rec);
      if (!grouped.has(slot)) grouped.set(slot, []);
      grouped.get(slot)!.push(rec);
    }

    const orderedSlots = [...grouped.keys()].sort((a, b) => a - b);
    let currentMinute = clockToMinutes(startTime);

    orderedSlots.forEach((slot, idx) => {
      const group = grouped.get(slot) ?? [];

      // 첫 반복 시간창 전에는 일반 후보를 넣지 않는다.
      // 같은 시간창의 확정 반복 방문지는 모두 먼저 처리한다.
      appendNearestGroup(group);
      currentMinute = Math.max(currentMinute, slot) + group.length * 25;

      const nextSlot = orderedSlots[idx + 1];
      if (typeof nextSlot === "number" && Number.isFinite(nextSlot)) {
        const availableGap = nextSlot - currentMinute;
        const safeInsertCount = Math.max(0, Math.min(2, Math.floor((availableGap - 20) / 45)));
        for (let i = 0; i < safeInsertCount; i += 1) {
          const available = otherRecs.filter((rec) => !used.has(rec.customer.id));
          const picked = pickNearestRec(available, route[route.length - 1]);
          if (!picked) break;
          pushRec(picked);
          currentMinute += 45;
        }
      }
    });

    // 확정 반복을 모두 포함한 뒤에만 일반 미방문/미회수 후보를 뒤에 붙인다.
    for (const rec of otherRecs) pushRec(rec);

    return route;
  };

  const setRouteByRecommendations = () => {
    if (smartRecommendations.length === 0) return;

    const orderedStops = buildTimeAwareRecommendationRoute(smartRecommendations);
    const orderMap = new Map(orderedStops.map((customer, index) => [customer.id, index + 1]));
    const recMap = new Map(smartRecommendations.map((rec) => [rec.customer.id, rec]));

    setCustomers((prev) => prev.map((customer) => {
      const order = orderMap.get(customer.id);
      if (!order) {
        return {
          ...customer,
          isTarget: false,
          visitOrder: undefined,
          timeLocked: undefined,
          expectedTimeSlot: undefined,
          expectedWeekday: undefined,
        };
      }
      const rec = recMap.get(customer.id);
      return {
        ...withRecommendationMeta(customer, rec),
        isTarget: true,
        visitOrder: order,
        isRecommended: true,
      };
    }));

    setActiveTab("route");
  };

  const addRecommendation = (recommendation: VisitRecommendation) => {
    addCustomerToRoute(withRecommendationMeta(recommendation.customer, recommendation));
  };

  const addCustomerToRoute = (customer: Customer, manual = false) => {
    setCustomers((prev) => {
      const currentStops = prev
        .filter((c) => c.isTarget)
        .sort((a, b) => (a.visitOrder ?? 9999) - (b.visitOrder ?? 9999));
      const insertOrder = findBestInsertOrder(customer, currentStops);

      return prev.map((c) => {
        if (c.id === customer.id) {
          return {
            ...c,
            isTarget: true,
            isRecommended: true,
            visitOrder: c.isTarget ? c.visitOrder : insertOrder,
            recommendedType: manual ? "MANUAL" : customer.recommendedType,
            recommendationReason: manual ? "사용자 수동 추가" : customer.recommendationReason,
            expectedWeekday: manual ? undefined : customer.expectedWeekday,
            expectedTimeSlot: manual ? undefined : customer.expectedTimeSlot,
            timeLocked: manual ? false : customer.timeLocked,
          };
        }
        if (!c.isTarget || c.id === customer.id) return c;
        if ((c.visitOrder ?? 9999) >= insertOrder && !customer.isTarget) return { ...c, visitOrder: (c.visitOrder ?? 0) + 1 };
        return c;
      });
    });
    setActiveTab("route");
  };

  const removeTarget = (id: string) => {
    setCustomers((prev) => {
      const remaining = prev
        .filter((c) => c.isTarget && c.id !== id)
        .sort((a, b) => (a.visitOrder ?? 9999) - (b.visitOrder ?? 9999));
      const orderMap = new Map(remaining.map((c, i) => [c.id, i + 1]));
      return prev.map((c) => {
        if (c.id === id) return { ...c, isTarget: false, visitOrder: undefined };
        if (orderMap.has(c.id)) return { ...c, visitOrder: orderMap.get(c.id) };
        return c;
      });
    });
  };

  const updatePickupCount = (customerId: string, palletType: string, value: number) => {
    setPickupCounts((prev) => ({
      ...prev,
      [customerId]: {
        ...(prev[customerId] ?? {}),
        [palletType]: Math.max(0, value),
      },
    }));
  };

  const createBranchCustomer = (): Customer | null => {
    const lat = Number(branchLat);
    const lng = Number(branchLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !isValidKoreaWgs84(lng, lat)) return null;
    return {
      id: "__DEPOT_RETURN__",
      managerName: selectedManager || "지점",
      customerCode: "P0304",
      worksiteSeq: "1",
      companyName: branchName || "[센터] 김포",
      storeName: branchName || "[센터] 김포",
      fullName: branchName || "[센터] 김포",
      recentShipmentDate: "",
      recentInboundDate: "",
      recentRecoveryDate: null,
      shipmentVolume: 0,
      recoveryVolume: 0,
      totalRecoveryVolume: 0,
      recoveryStock: 0,
      expectedRecoveryVolume: 0,
      visitCount: 0,
      lastVisitDateTime: "",
      address: "경기 김포시 양촌읍 김포한강4로278번길 7",
      lat,
      lng,
      coordinateSource: "db",
      assignmentSource: "cycle_diary",
      isTarget: true,
      isRecommended: true,
      serviceTime: 20,
      recommendedType: "DEPOT_RETURN",
      recommendationReason: "적재량 도달로 지점 복귀 후 하차",
      isDepot: true,
    };
  };

  const insertBranchReturnFirst = () => {
    const depot = createBranchCustomer();
    if (!depot) {
      setOperationNote("센터 복귀가 필요합니다.");
      return;
    }
    setCustomers((prev) => {
      const withoutOldDepot = prev.filter((customer) => customer.id !== depot.id);
      return [
        ...withoutOldDepot.map((customer) => customer.isTarget ? { ...customer, visitOrder: (customer.visitOrder ?? 9999) + 1 } : customer),
        { ...depot, visitOrder: 1 },
      ];
    });
    setOperationNote("적재량이 찼습니다. 다음 목적지는 센터 복귀입니다. 지점에서 하차 완료 후 재추천하세요.");
    setActiveTab("route");
  };

  const completeDepotUnload = async () => {
    setPickupCounts({});
    setCustomers((prev) => {
      const remaining = prev
        .filter((customer) => customer.id !== "__DEPOT_RETURN__")
        .sort((a, b) => (a.visitOrder ?? 9999) - (b.visitOrder ?? 9999));
      const orderMap = new Map(remaining.filter((customer) => customer.isTarget).map((customer, index) => [customer.id, index + 1]));
      return remaining.map((customer) => orderMap.has(customer.id) ? { ...customer, visitOrder: orderMap.get(customer.id) } : customer);
    });
    setOperationNote("지점 하차 완료");
    await runSmartRecommendation(selectedVehicle.capacity, targetStops.filter((customer) => customer.id !== "__DEPOT_RETURN__"), completedStopIds);
  };

  const addBestFittingNextStop = async (capacityAfterPickup: number, remainingStops: Customer[], completedIds: Set<string>) => {
    const results = await runSmartRecommendation(capacityAfterPickup, remainingStops, completedIds);
    const picked = results
      .filter((rec) => !rec.isFixed && rec.type !== "HABIT_CANDIDATE" && !remainingStops.some((stop) => stop.id === rec.customer.id))
      .filter((rec) => (rec.expectedRecoveryVolume ?? rec.customer.expectedRecoveryVolume ?? 0) <= Math.max(0, capacityAfterPickup) + 1)
      .sort((a, b) => b.score - a.score)[0];

    if (!picked) {
      setOperationNote(`잔여 적재량 ${Math.max(0, capacityAfterPickup).toFixed(0)}장에 맞는 다음 후보가 없습니다. 지점 복귀를 검토하세요.`);
      if (capacityAfterPickup <= 5) insertBranchReturnFirst();
      return;
    }

    addCustomerToRoute(withRecommendationMeta(picked.customer, picked));
    setOperationNote(`수거 완료 처리했습니다. 잔여 적재량 ${Math.max(0, capacityAfterPickup).toFixed(0)}장 기준으로 ${picked.customer.fullName}을 다음 후보로 추가했습니다.`);
  };

  const completePickupStop = async (customer: Customer) => {
    if (customer.isDepot || customer.id === "__DEPOT_RETURN__") {
      await completeDepotUnload();
      return;
    }

    const actual = getSitePickupEquivalent(customer.id);
    const completedIds = new Set(completedStopIds);
    completedIds.add(customer.id);
    setCompletedStopIds(completedIds);
    setSmartRecommendations((prev) => prev.filter((rec) => rec.customer.id !== customer.id));

    const remainingStops = targetStops.filter((stop) => stop.id !== customer.id);
    setCustomers((prev) => {
      const orderMap = new Map(remainingStops.map((stop, index) => [stop.id, index + 1]));
      return prev.map((item) => {
        if (item.id === customer.id) {
          return { ...item, isTarget: false, isRecommended: false, visitOrder: undefined, completedAt: new Date().toISOString(), recommendationReason: `수거완료 ${actual.toFixed(0)}장` };
        }
        if (orderMap.has(item.id)) return { ...item, visitOrder: orderMap.get(item.id) };
        return item;
      });
    });

    const capacityAfterPickup = Math.max(0, selectedVehicle.capacity - pickupEquivalent);
    if (capacityAfterPickup <= 5) {
      insertBranchReturnFirst();
      return;
    }

    await addBestFittingNextStop(capacityAfterPickup, remainingStops, completedIds);
  };

  const copySummary = () => {
    const lines = [
      `[${selectedManager}] ${inquiryDate} 회수 방문 일정`,
      `총 ${targetStops.length}곳 / 이동 ${routeSummary.minutes}분 / ${routeSummary.distance}km / 적재율 ${capacityRate}%`,
      ...itinerary.map((s, idx) => `${idx + 1}. ${s.arrivalTime}-${s.departureTime} [${routeLabel(s.customer.recommendedType)}] ${s.customer.fullName} (${s.customer.customerCode}-${s.customer.worksiteSeq})`),
    ];
    navigator.clipboard?.writeText(lines.join("\n"));
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-emerald-900/20 bg-gradient-to-r from-emerald-700 to-teal-700 px-4 py-4 text-white shadow-lg">
        <div className="mx-auto flex max-w-[560px] items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-black tracking-tight">회수경로 최적화</h1>
            <p className="text-xs text-emerald-100">방문주기일지 · 방문이력 · Tmap 동선 · 적재량</p>
          </div>
          <div className="rounded-2xl bg-white/15 px-3 py-2 text-right text-[11px] font-bold">
            {selectedManager || "매니저 선택"}<br />{targetStops.length}곳 선택
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[560px] space-y-3 px-3 pb-28 pt-3">
        <section className="grid grid-cols-1 gap-3 rounded-[2rem] bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <label className="block cursor-pointer rounded-3xl border-2 border-dashed border-emerald-200 bg-emerald-50 p-4 text-center hover:border-emerald-500">
            <Upload className="mx-auto mb-2 h-7 w-7 text-emerald-700" />
            <div className="text-sm font-black text-emerald-900">1번 방문주기일지 업로드</div>
            <div className="mt-1 text-[11px] text-emerald-700">회수재고, 최근회수일, 장기/미방/지연, 주소, 위도/경도</div>
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleCycleDiaryUpload} />
          </label>

          <label className="block cursor-pointer rounded-3xl border-2 border-dashed border-violet-200 bg-violet-50 p-4 text-center hover:border-violet-500">
            <Upload className="mx-auto mb-2 h-7 w-7 text-violet-700" />
            <div className="text-sm font-black text-violet-900">2번 회수이력 업로드</div>
            <div className="mt-1 text-[11px] text-violet-700">회수매니저명, 출고처코드, 출고처순번, 완료일, 완료수량</div>
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleRecoveryHistoryUpload} />
          </label>

          {cycleInfo && <div className="rounded-2xl bg-emerald-50 p-3 text-[11px] leading-relaxed text-emerald-800"><FileCheck className="mr-1 inline h-3 w-3" />{cycleInfo}</div>}
          {historyInfo && <div className="rounded-2xl bg-violet-50 p-3 text-[11px] leading-relaxed text-violet-800"><FileCheck className="mr-1 inline h-3 w-3" />{historyInfo}</div>}
          {uploadError && <div className="rounded-2xl bg-red-50 p-3 text-xs text-red-700"><AlertCircle className="mr-1 inline h-4 w-4" />{uploadError}</div>}
        </section>

        <section className="rounded-[2rem] bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs font-black text-slate-500">조회 기준일
              <input type="date" value={inquiryDate} onChange={(e) => setInquiryDate(e.target.value)} className="mt-1 w-full rounded-2xl border border-slate-200 px-3 py-2 text-sm" />
            </label>
            <label className="text-xs font-black text-slate-500">출발 시각
              <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className="mt-1 w-full rounded-2xl border border-slate-200 px-3 py-2 text-sm" />
            </label>
          </div>

          <h2 className="mb-2 mt-4 flex items-center gap-1 text-sm font-black"><User className="h-4 w-4 text-emerald-700" /> 회수매니저</h2>
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input value={managerSearchTerm} onChange={(e) => setManagerSearchTerm(e.target.value)} placeholder=" 회수매니저명 검색" className="w-full rounded-2xl border border-slate-200 py-2 pl-9 pr-3 text-sm" />
          </div>
          <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
            {visibleManagers.map((name) => (
              <button key={name} onClick={() => { setSelectedManager(name); setManagerSearchTerm(name); }} className={`shrink-0 rounded-2xl px-4 py-2 text-sm font-black ${selectedManager === name ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-700"}`}>{name}</button>
            ))}
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[11px]">
            <div className="rounded-2xl bg-slate-50 p-3"><b className="text-base text-slate-900">{customers.length}</b><br />방문주기 업체</div>
            <div className="rounded-2xl bg-slate-50 p-3"><b className="text-base text-slate-900">{visitHistory.filter((v) => v.managerName === selectedManager).length}</b><br />선택 매니저 이력</div>
            <div className="rounded-2xl bg-slate-50 p-3"><b className="text-base text-slate-900">{targetStops.length}</b><br />방문대상</div>
          </div>
        </section>

        <section className="rounded-[2rem] bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <button onClick={() => runSmartRecommendation()} disabled={customers.length === 0 || !selectedManager || isRecommendationLoading} className="w-full rounded-3xl bg-emerald-700 px-4 py-3 text-sm font-black text-white shadow-sm disabled:bg-slate-300">
            {isRecommendationLoading ? <><RefreshCw className="mr-1 inline h-4 w-4 animate-spin" />추천 계산 중...</> : <><Navigation className="mr-1 inline h-4 w-4" />스마트 추천 실행</>}
          </button>
          {recommendationError && <div className="mt-2 rounded-2xl bg-red-50 p-3 text-xs text-red-700">{recommendationError}</div>}
          <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[11px]">
            <div className="rounded-2xl bg-violet-50 p-3 text-violet-700"><b>{fixedRecommendations.length}</b><br />확정 반복</div>
            <div className="rounded-2xl bg-amber-50 p-3 text-amber-700"><b>{candidateRecommendations.length}</b><br />후보 추천</div>
            <div className="rounded-2xl bg-slate-50 p-3 text-slate-700"><b>{remainingCapacity.toFixed(0)}</b><br />잔여 11A환산</div>
          </div>
          {smartRecommendations.length > 0 && (
            <button onClick={setRouteByRecommendations} className="mt-2 w-full rounded-2xl bg-violet-100 px-3 py-2 text-xs font-black text-violet-700">
              추천 {smartRecommendations.length}곳 전체 경로 설정
            </button>
          )}
        </section>

        <div className="sticky top-[73px] z-20 rounded-3xl bg-white p-1 shadow-sm ring-1 ring-slate-200">
          <div className="grid grid-cols-4 gap-1 text-xs font-black">
            <button onClick={() => setActiveTab("recommend")} className={`rounded-2xl py-2 ${activeTab === "recommend" ? "bg-emerald-700 text-white" : "text-slate-500"}`}>추천</button>
            <button onClick={() => setActiveTab("route")} className={`rounded-2xl py-2 ${activeTab === "route" ? "bg-emerald-700 text-white" : "text-slate-500"}`}>경로</button>
            <button onClick={() => setActiveTab("pickup")} className={`rounded-2xl py-2 ${activeTab === "pickup" ? "bg-emerald-700 text-white" : "text-slate-500"}`}>수거입력</button>
            <button onClick={() => setActiveTab("diary")} className={`rounded-2xl py-2 ${activeTab === "diary" ? "bg-emerald-700 text-white" : "text-slate-500"}`}>방문주기</button>
          </div>
        </div>

        {activeTab === "recommend" && (
          <section className="space-y-3">
            <section className="rounded-[2rem] bg-white p-4 shadow-sm ring-1 ring-slate-200">
              <h2 className="mb-3 flex items-center gap-1 text-sm font-black"><Plus className="h-4 w-4 text-emerald-700" /> 수동 추가</h2>
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input value={manualSearch} onChange={(e) => setManualSearch(e.target.value)} placeholder="업체명/주소 대략 검색" className="w-full rounded-2xl border border-slate-200 py-2 pl-9 pr-3 text-sm" />
              </div>
              {manualSearchResults.map((customer) => (
                <div key={customer.id} className="mt-2 flex items-center justify-between gap-2 rounded-2xl bg-slate-50 p-3">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-black">{customer.fullName}</div>
                    <div className="truncate text-[11px] text-slate-400">{customer.address}</div>
                  </div>
                  <button onClick={() => addCustomerToRoute(customer, true)} className="rounded-xl bg-slate-900 px-3 py-2 text-xs font-black text-white">추가</button>
                </div>
              ))}
            </section>

            {smartRecommendations.length === 0 ? (
              <div className="rounded-[2rem] bg-white p-5 text-center text-sm text-slate-500 shadow-sm ring-1 ring-slate-200">
                방문주기일지와 회수이력을 업로드한 뒤 스마트 추천을 실행하세요.
              </div>
            ) : (
              smartRecommendations.map((rec) => {
                const isAdded = targetStops.some((stop) => stop.id === rec.customer.id);
                return (
                  <div key={`${rec.type}-${rec.customer.id}`} className="rounded-[1.75rem] bg-white p-4 shadow-sm ring-1 ring-slate-200">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="mb-1 flex flex-wrap items-center gap-1.5">
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${badgeClass(rec.type)}`}>{routeLabel(rec.type)}</span>
                          {rec.isFixed && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black text-emerald-700">고정</span>}
                          <span className="text-[10px] font-bold text-slate-400">점수 {Math.round(rec.score)}</span>
                          <span className="text-[10px] font-bold text-slate-400">확률 {Math.round(rec.probability * 100)}%</span>
                        </div>
                        <h3 className="truncate text-sm font-black text-slate-900">{rec.customer.fullName}</h3>
                        <p className="text-[11px] text-slate-400">{rec.customer.customerCode}-{rec.customer.worksiteSeq} · 회수재고 {rec.expectedRecoveryVolume ?? rec.customer.expectedRecoveryVolume}장</p>
                      </div>
                      <button onClick={() => addRecommendation(rec)} disabled={isAdded} className={`shrink-0 rounded-2xl px-3 py-2 text-xs font-black ${isAdded ? "bg-slate-200 text-slate-500" : "bg-emerald-700 text-white"}`}>
                        {isAdded ? <><CheckCircle2 className="mr-1 inline h-3 w-3" />완료</> : <><Plus className="mr-1 inline h-3 w-3" />추가</>}
                      </button>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-600">{rec.reason}</p>
                    <p className="mt-1 truncate text-[11px] text-slate-400">{rec.customer.address}</p>
                  </div>
                );
              })
            )}
          </section>
        )}

        {activeTab === "route" && (
          <section className="space-y-3">
            <TmapRoutePanel stops={targetStops} segments={routeSegments} />
            <section className="rounded-[2rem] bg-white p-4 shadow-sm ring-1 ring-slate-200">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-1 text-sm font-black"><Route className="h-4 w-4 text-emerald-700" /> 방문 일정</h2>
                <button onClick={copySummary} disabled={itinerary.length === 0} className="rounded-2xl bg-slate-900 px-3 py-2 text-xs font-black text-white disabled:bg-slate-300"><Share2 className="mr-1 inline h-3 w-3" />복사</button>
              </div>
              <div className="mb-3 rounded-2xl bg-slate-50 p-3 text-xs text-slate-600">
                총 {targetStops.length}곳 · 이동 {routeSummary.minutes}분 · {routeSummary.distance}km {isRouteLoading && "· 경로 계산 중"}
              </div>
              {itinerary.length === 0 ? (
                <div className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-500">추천 결과나 수동 추가로 방문대상을 넣으세요.</div>
              ) : itinerary.map((stop, idx) => (
                <div key={stop.customer.id} className="mb-2 rounded-2xl border border-slate-100 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="mb-1 flex flex-wrap items-center gap-1">
                        <span className="text-[11px] font-black text-emerald-700">{idx + 1}번 · {stop.arrivalTime}~{stop.departureTime}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${badgeClass(stop.customer.recommendedType)}`}>{routeLabel(stop.customer.recommendedType)}</span>
                      </div>
                      <div className="truncate text-sm font-black text-slate-900">{stop.customer.fullName}</div>
                      <div className="text-[11px] text-slate-400">이전지점에서 {stop.travelTimeFromPrev}분 / {stop.distanceFromPrev}km · 예상 {stop.customer.expectedRecoveryVolume}장</div>
                      {stop.customer.timeLocked && stop.expectedTimeSlot && (
                        <div className="mt-1 text-[11px] font-black text-violet-700">
                          시간고정 {stop.expectedTimeSlot}
                          {stop.waitMinutes && stop.waitMinutes > 0 ? ` · 대기 ${stop.waitMinutes}분` : ""}
                        </div>
                      )}
                      {stop.timeWindowStatus === "late" && (
                        <div className="mt-1 text-[11px] font-bold text-red-600">
                          주의: 반복 방문 시간대를 초과했습니다. 순서를 조정해야 합니다.
                        </div>
                      )}
                      {stop.customer.recommendationReason && <div className="mt-1 text-[11px] text-slate-500">{stop.customer.recommendationReason}</div>}
                    </div>
                    <button onClick={() => removeTarget(stop.customer.id)} className="rounded-xl bg-red-50 p-2 text-red-600"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
              ))}
            </section>
          </section>
        )}

        {activeTab === "pickup" && (
          <section className="space-y-3">
            <section className="rounded-[2rem] bg-white p-4 shadow-sm ring-1 ring-slate-200">
              <h2 className="mb-3 flex items-center gap-1 text-sm font-black"><Truck className="h-4 w-4 text-emerald-700" /> 수거입력 / 적재량</h2>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-black text-slate-500">보유 차량
                  <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className="mt-1 w-full rounded-2xl border border-slate-200 px-3 py-2 text-sm">
                    {VEHICLES.map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{vehicle.label} · {vehicle.capacity}장 기준</option>)}
                  </select>
                </label>
                <div className="rounded-2xl bg-slate-50 p-3 text-xs text-slate-600">
                  <b className={capacityRate > 100 ? "text-red-600" : "text-slate-900"}>{capacityRate}%</b><br />
                  적재 {pickupEquivalent.toFixed(1)} / {selectedVehicle.capacity}장
                </div>
              </div>
              {capacityRate > 100 && <div className="mt-2 rounded-2xl bg-red-50 p-3 text-xs text-red-700">적재량 초과입니다. 다음 목적지는 지점 복귀로 잡아야 합니다.</div>}
              {operationNote && <div className="mt-2 rounded-2xl bg-cyan-50 p-3 text-xs font-bold text-cyan-800">{operationNote}</div>}
              <div className="mt-3 grid grid-cols-3 gap-2">
                <label className="text-[11px] font-black text-slate-500">지점명
                  <input value={branchName} onChange={(e) => setBranchName(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-2 py-2 text-xs" />
                </label>
                <label className="text-[11px] font-black text-slate-500">지점 위도
                  <input value={branchLat} onChange={(e) => setBranchLat(e.target.value)} placeholder="37.x" className="mt-1 w-full rounded-xl border border-slate-200 px-2 py-2 text-xs" />
                </label>
                <label className="text-[11px] font-black text-slate-500">지점 경도
                  <input value={branchLng} onChange={(e) => setBranchLng(e.target.value)} placeholder="126.x" className="mt-1 w-full rounded-xl border border-slate-200 px-2 py-2 text-xs" />
                </label>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button onClick={() => runSmartRecommendation(remainingCapacity, targetStops, completedStopIds)} className="rounded-2xl bg-amber-100 px-3 py-2 text-xs font-black text-amber-700">
                  잔여 {remainingCapacity.toFixed(0)}장 기준 후보 재계산
                </button>
                <button onClick={insertBranchReturnFirst} className="rounded-2xl bg-cyan-100 px-3 py-2 text-xs font-black text-cyan-700">
                  지점 복귀 추가
                </button>
              </div>
            </section>

            {targetStops.map((customer, idx) => (
              <section key={customer.id} className="rounded-[1.75rem] bg-white p-4 shadow-sm ring-1 ring-slate-200">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-black text-emerald-700">{idx + 1}번 수거지</div>
                    <h3 className="truncate text-sm font-black">{customer.fullName}</h3>
                    <p className="text-[11px] text-slate-400">방문주기일지 예상 {customer.expectedRecoveryVolume}장</p>
                  </div>
                  <span className={`rounded-full px-2 py-1 text-[10px] font-black ${badgeClass(customer.recommendedType)}`}>{routeLabel(customer.recommendedType)}</span>
                </div>
                {customer.isDepot || customer.id === "__DEPOT_RETURN__" ? (
                  <div className="rounded-2xl bg-cyan-50 p-3 text-xs text-cyan-800">
                    <div className="font-black">지점 복귀 / 하차</div>
                    <p className="mt-1">현재 적재 {pickupEquivalent.toFixed(1)}장을 지점에서 하차한 뒤 다시 출발합니다.</p>
                    <button onClick={completeDepotUnload} className="mt-2 w-full rounded-2xl bg-cyan-700 px-3 py-2 text-xs font-black text-white">지점 하차 완료 / 적재량 초기화</button>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-4 gap-2">
                      {PALLET_TYPES.map((type) => (
                        <label key={type.code} className="text-[11px] font-black text-slate-500">{type.label}
                          <input type="number" min="0" value={pickupCounts[customer.id]?.[type.code] ?? ""} onChange={(e) => updatePickupCount(customer.id, type.code, Number(e.target.value))} className="mt-1 w-full rounded-xl border border-slate-200 px-2 py-2 text-sm" />
                        </label>
                      ))}
                    </div>
                    <button onClick={() => completePickupStop(customer)} className="mt-3 w-full rounded-2xl bg-emerald-700 px-3 py-2 text-xs font-black text-white">
                      수거완료 / 잔여 적재량 기준 다음 목적지 추천
                    </button>
                  </>
                )}
              </section>
            ))}
          </section>
        )}

        {activeTab === "diary" && (
          <section className="space-y-2">
            <div className="relative rounded-[2rem] bg-white p-3 shadow-sm ring-1 ring-slate-200">
              <Search className="absolute left-6 top-5 h-4 w-4 text-slate-400" />
              <input value={customerSearchTerm} onChange={(e) => setCustomerSearchTerm(e.target.value)} placeholder="방문주기일지 업체명, 코드, 주소 검색" className="w-full rounded-2xl border border-slate-200 py-2 pl-9 pr-3 text-sm" />
            </div>

            {diarySearchResults.map((customer) => (
              <div key={customer.id} className="rounded-[1.75rem] bg-white p-4 shadow-sm ring-1 ring-slate-200">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="mb-1 flex flex-wrap gap-1">
                      {customer.newCustomerFlag && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black text-emerald-700">신규</span>}
                      {customer.nonVisitFlag && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-black text-rose-700">장기</span>}
                      {customer.nonVisitAdviceFlag && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black text-amber-700">미방</span>}
                      {customer.delayFlag && <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-black text-orange-700">지연</span>}
                      {customer.areaName && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-black text-slate-600">{customer.areaName}</span>}
                      {customer.cycleName && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-black text-slate-600">{customer.cycleName}</span>}
                    </div>
                    <h3 className="truncate text-sm font-black text-slate-900">{customer.fullName}</h3>
                    <p className="text-[11px] text-slate-400">{customer.customerCode}-{customer.worksiteSeq} · 회수재고 {customer.recoveryStock}장 · 최근회수 {customer.recentRecoveryDate || "없음"}</p>
                    <p className="mt-1 truncate text-[11px] text-slate-400">{customer.address}</p>
                  </div>
                  <button onClick={() => addCustomerToRoute(customer, true)} className="shrink-0 rounded-2xl bg-slate-900 px-3 py-2 text-xs font-black text-white">추가</button>
                </div>
                {customer.palletItems && customer.palletItems.length > 0 && (
                  <div className="mt-2 flex gap-1 overflow-x-auto text-[10px] text-slate-500">
                    {customer.palletItems.slice(0, 8).map((item, idx) => (
                      <span key={`${item.itemCode}-${idx}`} className="shrink-0 rounded-full bg-slate-50 px-2 py-1">{item.palletType} {item.recoveryStock}장</span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </section>
        )}
      </main>

      <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto grid max-w-[560px] grid-cols-4 gap-2 text-xs font-black">
          <button onClick={() => setActiveTab("recommend")} className={`rounded-2xl py-2 ${activeTab === "recommend" ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-600"}`}><Navigation className="mx-auto h-4 w-4" />추천</button>
          <button onClick={() => setActiveTab("route")} className={`rounded-2xl py-2 ${activeTab === "route" ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-600"}`}><Route className="mx-auto h-4 w-4" />경로</button>
          <button onClick={() => setActiveTab("pickup")} className={`rounded-2xl py-2 ${activeTab === "pickup" ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-600"}`}><Truck className="mx-auto h-4 w-4" />수거입력</button>
          <button onClick={() => setActiveTab("diary")} className={`rounded-2xl py-2 ${activeTab === "diary" ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-600"}`}><ClipboardList className="mx-auto h-4 w-4" />방문주기</button>
        </div>
      </nav>
    </div>
  );
}
