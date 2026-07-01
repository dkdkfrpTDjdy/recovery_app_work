/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Central coordinates for major Korean administrative districts
const REGION_COORDINATES: { [key: string]: { lat: number; lng: number } } = {
  // 서울 구별 좌표 (Seoul Districts)
  "강남구": { lat: 37.498, lng: 127.027 },
  "서초구": { lat: 37.483, lng: 127.032 },
  "송파구": { lat: 37.511, lng: 127.105 },
  "강동구": { lat: 37.530, lng: 127.123 },
  "마포구": { lat: 37.563, lng: 126.908 },
  "용산구": { lat: 37.531, lng: 126.979 },
  "성동구": { lat: 37.563, lng: 127.036 },
  "종로구": { lat: 37.573, lng: 126.979 },
  "중구": { lat: 37.563, lng: 126.997 },
  "서대문구": { lat: 37.579, lng: 126.936 },
  "동대문구": { lat: 37.574, lng: 127.039 },
  "영등포구": { lat: 37.526, lng: 126.896 },
  "관악구": { lat: 37.478, lng: 126.951 },
  "구로구": { lat: 37.495, lng: 126.887 },
  "금천구": { lat: 37.457, lng: 126.895 },
  "동작구": { lat: 37.512, lng: 126.939 },
  "양천구": { lat: 37.516, lng: 126.866 },
  "강서구": { lat: 37.550, lng: 126.849 },
  "은평구": { lat: 37.602, lng: 126.929 },
  "성북구": { lat: 37.589, lng: 127.016 },
  "강북구": { lat: 37.639, lng: 127.025 },
  "도봉구": { lat: 37.668, lng: 127.047 },
  "노원구": { lat: 37.654, lng: 127.056 },
  "중랑구": { lat: 37.606, lng: 127.092 },
  "광진구": { lat: 37.538, lng: 127.082 },

  // 경기도 주요 도시 (Gyeonggi Cities)
  "분당": { lat: 37.382, lng: 127.118 },
  "성남": { lat: 37.420, lng: 127.126 },
  "수원": { lat: 37.263, lng: 127.028 },
  "일산": { lat: 37.658, lng: 126.832 },
  "고양": { lat: 37.658, lng: 126.832 },
  "용인": { lat: 37.241, lng: 127.177 },
  "부천": { lat: 37.503, lng: 126.766 },
  "안산": { lat: 37.321, lng: 126.830 },
  "안양": { lat: 37.394, lng: 126.956 },
  "남양주": { lat: 37.636, lng: 127.216 },
  "화성": { lat: 37.199, lng: 126.831 },
  "평택": { lat: 36.992, lng: 127.085 },
  "의정부": { lat: 37.738, lng: 127.033 },
  "파주": { lat: 37.760, lng: 126.779 },
  "김포": { lat: 37.615, lng: 126.715 },
  "광명": { lat: 37.478, lng: 126.864 },
  "군포": { lat: 37.361, lng: 126.935 },
  "경기광주": { lat: 37.429, lng: 127.255 },
  "이천": { lat: 37.272, lng: 127.442 },
  "양주": { lat: 37.785, lng: 127.045 },
  "오산": { lat: 37.149, lng: 127.077 },
  "구리": { lat: 37.594, lng: 127.129 },
  "안성": { lat: 37.008, lng: 127.279 },
  "의왕": { lat: 37.344, lng: 126.968 },
  "하남": { lat: 37.539, lng: 127.214 },
  "포천": { lat: 37.894, lng: 127.200 },
  "동두천": { lat: 37.903, lng: 127.060 },
  "과천": { lat: 37.429, lng: 126.987 },
  "여주": { lat: 37.298, lng: 127.637 },

  // 인천 (Incheon)
  "부평구": { lat: 37.508, lng: 126.720 },
  "계양구": { lat: 37.537, lng: 126.737 },
  "서구": { lat: 37.545, lng: 126.675 },
  "연수구": { lat: 37.409, lng: 126.678 },
  "남동구": { lat: 37.447, lng: 126.731 },
  "미추홀구": { lat: 37.463, lng: 126.650 },
  "동구": { lat: 37.473, lng: 126.634 },
  "인천": { lat: 37.456, lng: 126.705 },

  // 부산 (Busan)
  "해운대구": { lat: 35.163, lng: 129.163 },
  "사하구": { lat: 35.104, lng: 128.974 },
  "부산진구": { lat: 35.160, lng: 129.057 },
  "동래구": { lat: 35.204, lng: 129.083 },
  "북구": { lat: 35.213, lng: 129.010 },
  "금정구": { lat: 35.242, lng: 129.092 },
  "수영구": { lat: 35.152, lng: 129.115 },
  "연제구": { lat: 35.176, lng: 129.079 },
  "사상구": { lat: 35.152, lng: 128.981 },
  "영도구": { lat: 35.081, lng: 129.074 },
  "부산": { lat: 35.179, lng: 129.075 },

  // 그 외 대도시 (Other Cities)
  "대전": { lat: 36.350, lng: 127.384 },
  "대구": { lat: 35.871, lng: 128.601 },
  "광주": { lat: 35.159, lng: 126.852 },
  "울산": { lat: 35.538, lng: 129.311 },
  "세종": { lat: 36.480, lng: 127.289 },
  "제주": { lat: 33.499, lng: 126.531 },
  "춘천": { lat: 37.881, lng: 127.729 },
  "원주": { lat: 37.342, lng: 127.920 },
  "강릉": { lat: 37.751, lng: 128.875 },
  "청주": { lat: 36.637, lng: 127.489 },
  "천안": { lat: 36.815, lng: 127.113 },
  "아산": { lat: 36.789, lng: 127.025 },
  "충주": { lat: 36.991, lng: 127.925 },
  "전주": { lat: 35.824, lng: 127.148 },
  "군산": { lat: 35.967, lng: 126.736 },
  "익산": { lat: 35.948, lng: 126.957 },
  "여수": { lat: 34.760, lng: 127.662 },
  "순천": { lat: 34.950, lng: 127.487 },
  "목포": { lat: 34.811, lng: 126.392 },
  "포항": { lat: 36.019, lng: 129.365 },
  "구미": { lat: 36.119, lng: 128.344 },
  "경주": { lat: 35.856, lng: 129.213 },
  "창원": { lat: 35.227, lng: 128.681 },
  "진주": { lat: 35.179, lng: 128.084 },
  "김해": { lat: 35.228, lng: 128.889 },
  "안동": { lat: 36.568, lng: 128.729 },
};

/**
 * Deterministic string hash function
 */
function stringHash(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  return Math.abs(hash);
}

/**
 * Geocodes an address string to Korea coordinates
 * If the address matches any of the registered locations above, we'll use it as central point
 * then calculate a deterministic offset based on the string hash so locations don't overlap.
 */
export function geocodeAddress(address: string): { lat: number; lng: number } {
  if (!address) {
    return { lat: 37.566, lng: 126.978 }; // Default Seoul point
  }

  // Find matching keyword in the address
  let baseCoords = { lat: 37.566, lng: 126.978 }; // Default: Seoul City Hall
  let found = false;

  // Search through keywords
  for (const keyword of Object.keys(REGION_COORDINATES)) {
    if (address.includes(keyword)) {
      baseCoords = REGION_COORDINATES[keyword];
      found = true;
      break;
    }
  }

  // If no detailed gu/districts found, look for province names
  if (!found) {
    if (address.includes("서울")) {
      baseCoords = { lat: 37.566, lng: 126.978 };
    } else if (address.includes("경기")) {
      baseCoords = { lat: 37.263, lng: 127.028 }; // Suwon
    } else if (address.includes("부산")) {
      baseCoords = { lat: 35.179, lng: 129.075 };
    } else if (address.includes("인천")) {
      baseCoords = { lat: 37.456, lng: 126.705 };
    } else if (address.includes("대구")) {
      baseCoords = { lat: 35.871, lng: 128.601 };
    } else if (address.includes("대전")) {
      baseCoords = { lat: 36.350, lng: 127.384 };
    } else if (address.includes("광주")) {
      baseCoords = { lat: 35.159, lng: 126.852 };
    } else if (address.includes("강원")) {
      baseCoords = { lat: 37.881, lng: 127.729 };
    } else if (address.includes("충북") || address.includes("충청북도")) {
      baseCoords = { lat: 36.637, lng: 127.489 };
    } else if (address.includes("충남") || address.includes("충청남도")) {
      baseCoords = { lat: 36.815, lng: 127.113 };
    } else if (address.includes("전북") || address.includes("전라북도")) {
      baseCoords = { lat: 35.824, lng: 127.148 };
    } else if (address.includes("전남") || address.includes("전라남도")) {
      baseCoords = { lat: 34.950, lng: 127.487 };
    } else if (address.includes("경북") || address.includes("경상북도")) {
      baseCoords = { lat: 36.019, lng: 129.365 };
    } else if (address.includes("경남") || address.includes("경상남도")) {
      baseCoords = { lat: 35.227, lng: 128.681 };
    } else if (address.includes("제주")) {
      baseCoords = { lat: 33.499, lng: 126.531 };
    }
  }

  // Calculate deterministic offset based on address string hash
  const hashVal = stringHash(address);
  // Spread coordinates slightly so pins are close but separated
  // 0.005 is approx 500m of latitude/longitude offset
  const latOffset = ((hashVal % 100) - 50) * 0.00015; 
  const lngOffset = (((hashVal >> 4) % 100) - 50) * 0.00015;

  return {
    lat: Number((baseCoords.lat + latOffset).toFixed(6)),
    lng: Number((baseCoords.lng + lngOffset).toFixed(6)),
  };
}

/**
 * Calculates Great-Circle distance between two points in km (Haversine Formula)
 */
export function getHaversineDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371; // Earth's Radius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const d = R * c;
  return Number(d.toFixed(2));
}

/**
 * Converts distance (km) to travel time (minutes)
 * Assumes average city speed of 40km/h (1km takes 1.5 minutes) with a 2-minute baseline overhead
 */
export function getEstimatedTravelTime(distanceKm: number): number {
  if (distanceKm <= 0) return 0;
  const speedKmh = 35; // conservative city transit speed
  const transitMinutes = (distanceKm / speedKmh) * 60;
  const baselineBuffer = 3; // buffer minutes for traffic, parking, etc.
  return Math.ceil(transitMinutes + baselineBuffer);
}
