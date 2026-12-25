# 연금저축 포트폴리오 트래커

실제 보유 금액·수량·계좌 정보를 **절대 공개하지 않고**, **가상 1,000만 원 기준**으로 비례 환산하여 두 개의 연금저축 계좌와 비교군(나스닥100 100%, CD금리 안전자산)을 실시간으로 추적하는 GitHub Pages 대시보드입니다.

- **배포 주소:** `https://maro-stock.github.io/Pension-tracker/`

---

## 주요 기능

- **계좌 1 (세액공제 X · 거치식):** 3년 주기 ISA 만기 이체 계좌를 가상 1,000만 원 기준으로 추적
- **계좌 2 (세액공제 O · 매월 적립식):** 매월 25일 비율 환산 자동 적립 시뮬레이션 (추후 실제 납입액으로 쉽게 튜닝 가능)
- **비교군 2종**
  - `ACE 미국나스닥100` (367380) 100% 투자
  - `KODEX CD금리액티브` (459580) 안전자산 투자
- **목표 비중(70:20:10) 점검:** 현재 비중과 목표 비중의 괴리율이 3%p 이상 벌어지면 **리밸런싱** 배지 표시
- **단위 즉시 전환:** 상단에서 `가상 1,000만 원` ↔ `지수 100pt` 즉시 전환
- **자동 시세 갱신:** GitHub Actions가 평일 장중(09:05~15:35 KST, 30분 간격) 및 장 마감(16:05 KST)에 시세를 자동 업데이트

---

## 프라이버시 보호 원칙

이 저장소는 Public 저장소이므로 **코드와 데이터에 개인정보가 전혀 들어가지 않도록 설계**했습니다.

- 계좌번호·증권사명 미포함
- 실제 투자 금액 및 실제 보유 주수 미포함 (초기 매수원금 = `10,000,000`원으로 비례 축소)
- 실제 월 적립 금액 미기재 (역산 방지를 위해 비율 환산값만 저장)
- 비밀 배율 파일은 저장소 바깥(`%USERPROFILE%\.pension-tracker-secrets.json`)에만 보관

---

## 최초 업로드 및 GitHub Pages 켜기

### 1) GitHub에 파일 올리기

**방법 A — Git 명령어 (Git 설치 시)**
```powershell
git init
git branch -M main
git add .
git commit -m "feat: initial pension tracker dashboard"
git remote add origin https://github.com/maro-stock/Pension-tracker.git
git push -u origin main
```

**방법 B — GitHub 웹사이트 업로드 (설치 없이)**
1. [maro-stock/Pension-tracker](https://github.com/maro-stock/Pension-tracker) 저장소 열기
2. **Add file → Upload files** 클릭
3. 이 폴더의 아래 파일/폴더를 모두 드래그 앤 드롭 후 **Commit changes**:
   - `index.html`, `README.md`, `.gitignore`
   - `assets/`, `data/`, `scripts/`
   - `.github/` *(웹 업로드 시 숨김 폴더가 안 올라가면 **Add file → Create new file**로 파일명을 `.github/workflows/update-and-deploy.yml`로 입력해 붙여넣기)*

### 2) GitHub Pages 활성화
1. 저장소 상단 **Settings → Pages** 이동
2. **Build and deployment → Source**를 **`GitHub Actions`**로 선택

### 3) 첫 실시간 시세 갱신 실행
1. 저장소 상단 **Actions** 탭 이동
2. 왼쪽에서 **Update & Deploy Pension Dashboard** 선택
3. 우측 **Run workflow** 버튼 클릭
4. 완료(초록 체크)되면 `https://maro-stock.github.io/Pension-tracker/`에서 실시간 데이터로 확인!

*(Workflow가 `data/dashboard.json`을 자동 커밋하려면 **Settings → Actions → General → Workflow permissions**가 **Read and write permissions**로 되어 있는지 확인하세요.)*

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
