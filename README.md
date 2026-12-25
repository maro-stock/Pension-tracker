# 연금저축 포트폴리오 트래커

실제 보유 금액·수량·계좌 정보를 **절대 공개하지 않고**, **12.24 오전(시가) 매수 기준 = 가상 1,000만 원 출발**로 비례 환산하여 **70:20:10 연금저축 거치식 포트폴리오**와 **200일선 추세 참고 지표**를 실시간으로 추적하는 GitHub Pages 대시보드입니다.

- **배포 주소:** `https://maro-stock.github.io/Pension-tracker/`

---

## 주요 기능

- **단일 계좌 집중 뷰 (거치식 · 70:20:10):** 계좌를 1개로 단순화해 비교군과의 순수 수익률 비교를 직관적으로 제공
- **12.24 오전(시가) 기준 출발:** `2026-12-24` 시가를 `10,000,000원 (0.00%)` 출발선으로 삼아 당일(시가→종가) 변동까지 반영
- **비교군 2종**
  - `ACE 미국나스닥100` (367380) 100% 투자
  - `KODEX CD금리액티브` (459580) 안전자산 투자
- **리밸런싱 기준 & 200일선 추세 참고 모니터**
  - **정기/괴리 리밸런싱:** **연 1회** 또는 종목별 목표 비중 대비 **±5%p** 이상 괴리 시 조정 배지 표시
  - **시장 추세 참고 지표:** `ACE 미국나스닥100` 종가 vs 200일 이동평균선 & 이격도 실시간 표시 (**상승 추세** / **근접·관찰** / **하락 추세 구간**)
- **자동 시세 갱신 주기 (GitHub Actions)**
  - **평일 장중 (월~금, 09:05 ~ 15:35 KST):** **30분마다** 자동 갱신
  - **평일 장 마감 (월~금, 16:05 KST):** 마감 종가 확정 1회 추가 갱신

---

## 운용 및 추세 참고 설정 수정 방법

`data/config.json`의 `rebalanceRule` 값만 수정하면 화면과 지표 계산에 즉시 반영됩니다.

```json
"rebalanceRule": {
  "strategy": "trend_200ma",
  "strategyLabel": "200일선 추세 참고",
  "referenceCode": "367380",
  "maPeriod": 200,
  "confirmDays": 3,
  "cautionBandPct": 2.0,
  "weightDriftAlertPct": 5.0
}
```

- `maPeriod`: 이동평균 기간 (예: `200`, `120`)
- `confirmDays`: 하락 추세 구간 판단 연속 이탈 거래일 수 (예: `1`, `3`, `5`)
- `cautionBandPct`: 200일선 근접 주의 이격도 구간 (`%`)
- `weightDriftAlertPct`: 포트폴리오 목표 비중 대비 조정 배지 기준 (`%p`)

---

## 프라이버시 보호 원칙

이 저장소는 Public 저장소이므로 **코드와 데이터에 개인정보가 전혀 들어가지 않도록 설계**했습니다.

- 계좌번호·증권사명 미포함
- 실제 투자 금액 및 실제 보유 주수 미포함 (`12.24` 평가액 = `10,000,000`원으로 비례 축소)
- 비밀 배율 파일은 저장소 바깥(`%USERPROFILE%\.pension-tracker-secrets.json`)에만 보관

---

## 업데이트 반영 방법 (Git)

```powershell
cd D:\Gemini\03_1_Stock_pension
git add .
git commit -m "chore: align dashboard copy and rebalancing rules with blog post"
git push
```

*(GitHub Actions가 자동 커밋해 둔 시세 데이터 때문에 `[rejected]`가 뜨면 `git push --force`로 올려주세요.)*

---

## 추후 ISA 만기 이체 · 리밸런싱 기록 (`scripts/tune_local.mjs`)

```powershell
# 1. 최초 1회 비밀 배율 설정 (저장소 외부에만 저장됨)
node scripts/tune_local.mjs init

# 2. ISA 만기 추가 이체 반영 (실제 금액 자동 환산)
node scripts/tune_local.mjs isa-transfer --date 2028-03-15 --amount <실제금액> --note "ISA 만기 이체"

# 3. 리밸런싱 실행일 기록
node scripts/tune_local.mjs rebalance --date 2027-06-30 --note "목표 비중 리밸런싱"

# 4. 보유 수량/단가 재동기화
node scripts/tune_local.mjs sync
```
