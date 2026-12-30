# 절세계좌 포트폴리오 트래커

실제 보유 금액·수량·계좌 정보를 **절대 공개하지 않고**, **총액 1,000만 원 기준으로 비례 환산**하여 **연금저축 (70:20:10)**과 **중개형 ISA (60:20:20)** 포트폴리오를 실시간으로 추적하는 GitHub Pages 대시보드입니다.

- **연금저축 바로가기:** `https://maro-stock.github.io/Pension-tracker/#pension`
- **중개형 ISA 바로가기:** `https://maro-stock.github.io/Pension-tracker/#isa`

---

## 계좌별 구성

| 구분 | 목표 비중 | 기준일 (오전 시가) | 비교군 | 리밸런싱 기준 |
| :--- | :---: | :---: | :--- | :--- |
| **연금저축** | `나스닥 70 : 배당다우 20 : 금 10` | `2026-12-24` | `ACE 미국나스닥100` 100%, `KODEX CD금리액티브` | 비중 괴리 `±5%p` · 연 1회(12월) |
| **중개형 ISA** | `나스닥 60 : 금 20 : CD금리 20` | `2026-12-30` | `ACE 미국나스닥100` 100%, `RISE CD금리액티브` | 매년 신규 납입 시 연 1회 (부족 비중 우선 매수) · `±5%p` 밴드 |

---

## 주요 기능

- **상단 탭 전환 & 직통 링크:** `#pension` / `#isa` (또는 `?tab=isa`) 주소로 블로그 글에서 원하는 계좌 탭을 바로 열 수 있음
- **비중 괴리 리밸런싱 모니터 (`±5%p` 점선 그래프):** 종목별 목표 비중 대비 괴리율(`%p`) 추이 실시간 시각화
- **차트 이벤트 표시 & 휠 확대/축소:** 투자 시작/추가 납입일 세로 점선·말풍선 배지, 마우스 휠 확대/축소, 드래그 이동, 더블클릭/`확대 초기화`
- **자동 시세 갱신 주기 (GitHub Actions):**
  - **평일 장중 (월~금, 09:05 ~ 15:35 KST):** **30분마다** 자동 갱신
  - **평일 장 마감 (월~금, 16:05 KST):** 마감 종가 확정 1회 추가 갱신

---

## 프라이버시 보호 원칙

- 계좌번호·성함·증권사명 미포함
- 실제 투자 금액 및 실제 보유 주수 미포함 (기준일 평가액 = `10,000,000`원으로 비례 환산)
- 비밀 배율 파일은 저장소 바깥(`%USERPROFILE%\.pension-tracker-secrets.json`)에만 보관

---

## 업데이트 반영 방법 (Git)

```powershell
cd D:\Gemini\03_1_Stock_pension
git add .
git commit -m "feat: add ISA (60:20:20) tracker tab and update 10M scaling wording"
git push
```

*(GitHub Actions가 자동 커밋해 둔 시세 데이터 때문에 `[rejected]`가 뜨면 `git push --force`로 올려주세요.)*

---

## 추후 추가 납입 · 리밸런싱 기록 (`scripts/tune_local.mjs`)

```powershell
# 1. 비밀 배율 설정 (저장소 외부에만 저장됨)
node scripts/tune_local.mjs init --tracker pension
node scripts/tune_local.mjs init --tracker isa

# 2. 추가 납입 반영 (실제 금액 자동 환산)
node scripts/tune_local.mjs deposit --tracker isa --date 2027-12-28 --amount <실제금액> --note "연말 추가 납입"

# 3. 리밸런싱 실행일 기록
node scripts/tune_local.mjs rebalance --tracker pension --date 2027-12-24 --note "연 1회 정기 리밸런싱"

# 4. 보유 수량/단가 재동기화
node scripts/tune_local.mjs sync --tracker isa
```
