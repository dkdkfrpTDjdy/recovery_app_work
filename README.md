# 회수경로 최적화 모바일 앱

## 핵심 변경

- 파일은 1개만 업로드합니다.
  - `담당자명, 업체코드, 작업장순번, 업체명, 작업장명, 방문일자, 방문일시, 방문시간, 회수량, 신주소, 경도, 위도` 형식의 방문이력 파일을 사용합니다.
- 앱 시작 시 `public/sample_jinsango.csv`를 자동으로 불러와 진상오 실제 샘플 데이터로 테스트합니다.
- OpenStreetMap/Leaflet을 사용하지 않습니다.
- Tmap App Key가 있으면 Tmap JS 지도와 Tmap 자동차 경로 API 결과 경로선을 표시합니다.
- Tmap App Key가 없으면 지도는 표시하지 않고 추천/일정은 직선거리 fallback으로만 계산합니다.

## 실행

```powershell
npm install
npm run dev
```

## Tmap 설정

프로젝트 루트에 `.env.local` 파일을 직접 만들고 App Key를 입력합니다.

`.env.local` 예시:

```env
VITE_TMAP_APP_KEY=발급받은_APP_KEY
VITE_TMAP_ENABLED=true
VITE_TMAP_PREFILTER_LIMIT=12
```

`.env`, `.env.local`, `.env.example` 파일은 ZIP에 포함하지 않았습니다.

## 추천 방식

1. 담당자별 실제 방문이력에서 같은 요일의 매주/2주/3주 반복 방문 후보를 먼저 추천합니다.
2. 부족한 자리는 최근 방문 후 오래 지난 작업장, 회수량이 작은 작업장, 현재 방문대상 주변에 있는 작업장을 Tmap 이동시간 기준으로 추천합니다.
3. `방문일시`는 SQL의 `INST_DATE` 입력시간 기준입니다. 실제 현장 도착시간이 아니라 입력시간 proxy로 해석해야 합니다.
