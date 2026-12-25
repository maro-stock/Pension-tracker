# 연금저축 포트폴리오 트래커

실제 보유 금액·수량·계좌 정보를 **절대 공개하지 않고**, **12.24 리밸런싱 시점 = 가상 1,000만 원 출발**로 비례 환산하여 두 개의 연금저축 계좌와 비교군(나스닥100 100%, CD금리 안전자산)을 실시간으로 추적하는 GitHub Pages 대시보드입니다.

- **배포 주소:** `https://maro-stock.github.io/Pension-tracker/`

---

## 주요 기능

- **12.24 이후 실시간 누적 추적 전용:** `2026-12-24` 오전 매수(시가)를 출발선으로 삼아 12.24 당일(시가→종가) 변동까지 반영
- **가상 1,000만 원 단일 기준:** 계좌 1 · 계좌 2 · 비교군 2종 모두 동일 출발선(`10,000,000원`, `0.00%`)에서 시작
- **계좌 1 (세액공제 X · 거치식):** 3년 주기 ISA 만기 이체 계좌
- **계좌 2 (세액공제 O · 매월 적립식):** 매월 25일 비율 환산 자동 적립 시뮬레이션 (추후 실제 납입액으로 쉽게 튜닝 가능)
- **비교군 2종**
  - `ACE 미국나스닥100` (367380) 100% 투자
  - `KODEX CD금리액티브` (459580) 안전자산 투자
- **목표 비중(70:20:10) 점검:** 현재 비중과 목표 비중의 괴리율이 3%p 이상 벌어지면 **리밸런싱** 배지 표시
- **자동 시세 갱신 주기 (GitHub Actions)**
  - **평일 장중 (월~금, 09:05 ~ 15:35 KST):** **30분마다** 자동 갱신
  - **평일 장 마감 (월~금, 16:05 KST):** 마감 종가 확정 1회 추가 갱신

---

## 프라이버시 보호 원칙

이 저장소는 Public 저장소이므로 **코드와 데이터에 개인정보가 전혀 들어가지 않도록 설계**했습니다.

- 계좌번호·증권사명 미포함
- 실제 투자 금액 및 실제 보유 주수 미포함 (`12.24` 평가액 = `10,000,000`원으로 비례 축소)
- 실제 월 적립 금액 미기재 (역산 방지를 위해 비율 환산값만 저장)
- 비밀 배율 파일은 저장소 바깥(`%USERPROFILE%\.pension-tracker-secrets.json`)에만 보관

---

## 업데이트 반영 방법 (Git)

```powershell
cd D:\Gemini\03_1_Stock_pension
git add .
git commit -m "feat: switch to live-only tracking from 12.24 with virtual 10M baseline"
git push
```

푸시 후 GitHub Actions가 자동으로 최신 시세를 수집해 페이지를 재배포합니다.

---

## 나중에 실제 내역으로 튜닝하는 방법

### 방법 1: 저장소에서 직접 수정
- `data/config.json`의 `accounts.stock2.monthlyOverrides`에 원하는 달의 가상 적립금을 추가/수정하면 다음 자동 실행 때 즉시 반영됩니다.
```json
"monthlyOverrides": {
  "2027-01": { "virtualAmount": 120000, "note": "추가 납입" }
}
```
- 계좌 1에 ISA 만기 자금을 추가 이체한 경우 `accounts.stock1.transactions`에 `{ "date": "2028-03-15", "type": "deposit", "virtualAmount": 3000000, "note": "ISA 만기 이체" }` 형태로 추가하면 됩니다.

### 방법 2: 내 PC 전용 환산 도우미 (`scripts/tune_local.mjs`)
실제 금액을 입력하면 저장소 바깥에 보관된 비밀 배율로 자동 환산해 `data/config.json`에는 **환산값만** 기록합니다.

```powershell
# 1. 최초 1회 비밀 배율 설정 (저장소 외부에만 저장됨)
node scripts/tune_local.mjs init

# 2. 특정 월 실제 적립금 반영
node scripts/tune_local.mjs deposit --month 2027-01 --amount <실제금액> --note "추가 납입"

# 3. ISA 만기 추가 이체 반영
node scripts/tune_local.mjs isa-transfer --date 2028-03-15 --amount <실제금액> --note "ISA 만기 이체"

# 4. 보유 수량/평단 전체 재동기화
node scripts/tune_local.mjs sync --account stock1
```
