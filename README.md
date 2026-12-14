# 시약관리 앱

- 앱 주소: https://tgtg-create.github.io/reagent-app/ (Windows는 Edge/Chrome, Android는 Chrome에서 열고 '앱 설치')
- 안드로이드 APK: https://tgtg-create.github.io/reagent-app/reagent-app.apk (휴대폰에서 받아 설치. 웹앱 내용은 자동 업데이트)
- 서버: sjfgl401@gmail.com 계정의 Apps Script '시약관리 서버' + 구글 시트 '시약관리 DB'
- 푸시 알림: sjfgl401 계정의 Firebase 프로젝트 'reagent-app-lab' (웹 설정값은 서버가 자동으로 가져옴, VAPID 키 불필요)
- 연구실 비밀번호는 이 저장소에 두지 않습니다. Apps Script 코드 맨 위 `SECRET` 값이며, 구성원은 처음 가입할 때 입력합니다.
- 고칠 때: 앱 화면은 이 저장소에 올리면 자동 반영, 서버는 Apps Script에서 '배포 관리 → 새 버전'으로 배포(주소 유지).

아래는 처음 설치할 때의 안내입니다 (이미 완료됨).

---

# 시약관리 앱 설치 안내서

앱은 세 부분으로 되어 있습니다.

| 부분 | 어디에 | 하는 일 |
|---|---|---|
| 서버 (`apps-script/Code.gs`) | **sjfgl401@gmail.com** 구글 드라이브의 구글 시트 | 데이터 저장, 명세서 글자 인식, 알림 발송 |
| 앱 화면 (`index.html`, `app.js` 등) | 웹 주소 하나 (GitHub Pages 등) | Windows·Android에 설치해서 쓰는 화면 |
| 푸시 알림 (선택) | sjfgl401 계정의 Firebase | 앱이 꺼져 있어도 휴대폰·PC에 알림 |

---

## 1단계. 서버 만들기 (약 10분, sjfgl401 계정으로 로그인한 상태에서)

1. [구글 시트](https://sheets.new)를 새로 만들고 이름을 `시약관리 DB`로 바꿉니다.
2. 메뉴 **확장 프로그램 → Apps Script**를 엽니다.
3. 기본으로 있는 `Code.gs` 내용을 모두 지우고, 함께 드린 `apps-script/Code.gs` 내용을 붙여 넣습니다.
4. 맨 위의 `SECRET = 'change-me'`를 연구실 비밀번호로 바꿉니다 (예: `'sejong-lab-2026'`).
   `ADMINS`에는 이미 `tglim@sejong.ac.kr`이 들어 있습니다.
5. 왼쪽 **서비스 옆 +** → **Drive API** 선택 → **추가** (명세서 글자 인식에 필요).
6. 위쪽 함수 선택 칸에서 `권한승인_테스트`를 고르고 **실행** → 권한 승인 창에서 sjfgl401 계정 선택 →
   "확인되지 않은 앱" 경고가 나오면 **고급 → (안전하지 않음)으로 이동 → 허용**.
   시트에 `사용자`, `주문`, `시약` 등의 탭이 생기면 성공입니다.
7. 오른쪽 위 **배포 → 새 배포** → 톱니바퀴에서 **웹 앱** 선택
   - 실행 사용자: **나 (sjfgl401@gmail.com)**
   - 액세스 권한: **모든 사용자**
   → **배포**. 나오는 **웹 앱 URL**(`https://script.google.com/macros/s/…/exec`)을 복사해 둡니다.

> 나중에 `Code.gs`를 고치면 **배포 → 배포 관리 → 연필 → 버전: 새 버전 → 배포**를 해야 반영됩니다. 이렇게 하면 URL은 그대로입니다.

## 2단계. 앱 화면 연결

`config.js` 파일을 열어 1단계의 URL과 비밀번호를 넣습니다.

```js
window.APP_CONFIG = {
  url: 'https://script.google.com/macros/s/…/exec',
  key: 'sejong-lab-2026'
};
```

이렇게 해두면 연구실원은 이메일과 성/이름만 입력하면 됩니다.

## 3단계. 앱 주소 만들기 (웹에 올리기)

앱 폴더(`index.html`, `app.js`, `config.js`, `sw.js`, `manifest.json`, 아이콘 3개)를 HTTPS 주소에 올려야 설치할 수 있습니다. 무료인 **GitHub Pages**를 추천합니다.

1. GitHub에서 **공개(Public)** 저장소를 하나 만듭니다 (예: `reagent-app`).
2. 앱 폴더의 파일을 올립니다 (`apps-script` 폴더와 이 안내서는 올리지 않아도 됩니다).
3. 저장소 **Settings → Pages → Branch: main / (root) → Save**.
4. 잠시 뒤 `https://<아이디>.github.io/reagent-app/` 주소가 생깁니다.

> 공개 저장소에는 화면 코드와 서버 주소·비밀번호만 들어가고, 실제 데이터는 sjfgl401 구글 드라이브에만 저장됩니다.

## 4단계. 각자 기기에 설치

- **Windows**: Edge 또는 Chrome으로 앱 주소 열기 → 주소창 오른쪽 **앱 설치** 아이콘 (또는 메뉴 → 앱 → 이 사이트를 앱으로 설치). 시작 메뉴와 작업 표시줄에 고정할 수 있습니다.
- **Android**: Chrome으로 앱 주소 열기 → 메뉴(⋮) → **앱 설치** (또는 홈 화면에 추가).
- **Android APK**: 휴대폰 Chrome에서 https://tgtg-create.github.io/reagent-app/reagent-app.apk 받기 → 파일 열기 → '이 출처 허용' 켜고 설치. 서명 키(reagent.jks)는 저장소에 없고 별도 보관하며, APK를 다시 만들 때 같은 키로 서명해야 기존 설치 위에 업데이트됩니다.
- 처음 열면 **잔디와 같은 이메일**, 성, 이름을 입력해 가입합니다. 같은 이메일로 PC와 휴대폰에 들어가면 같은 정보가 보입니다.
- 교수님(`tglim@sejong.ac.kr`)이 가입하면 **관리자** 탭이 보입니다. 여기서 구매 담당자를 지정하고, 졸업생을 탈퇴시킬 수 있습니다.

## 5단계. 앱 푸시 알림 켜기 (Firebase, 약 15분)

이 단계 전에도 알림은 **이메일**로 갑니다. 아래를 마치면 휴대폰·PC에 앱 알림으로 바뀝니다.

1. sjfgl401 계정으로 [Firebase 콘솔](https://console.firebase.google.com) → **프로젝트 만들기** (이름 예: `reagent-app`, 애널리틱스는 꺼도 됨).
2. 프로젝트 개요 → **웹 앱 추가(`</>`)** → 이름 입력 → 나오는 `firebaseConfig` 값을 `Code.gs`의 `FIREBASE_CONFIG`에 넣습니다.
   ```js
   const FIREBASE_CONFIG = { apiKey: '…', authDomain: '…', projectId: '…', storageBucket: '…', messagingSenderId: '…', appId: '…' };
   ```
3. `Code.gs`의 `FIREBASE_PROJECT`, `FIREBASE_APP_ID`만 채우면 됩니다 (웹 설정값과 발송 권한은 스크립트 소유자 권한으로 자동 처리, VAPID 키·서비스 계정 키 불필요).
4. **프로젝트 설정 → 서비스 계정 → 새 비공개 키 생성** → JSON 파일이 내려받아집니다.
   Apps Script 왼쪽 **톱니바퀴(프로젝트 설정) → 스크립트 속성 → 속성 추가**: 이름 `FCM_SERVICE_ACCOUNT`, 값에 JSON 파일 내용 전체를 붙여 넣습니다. (이 키는 코드에 넣지 마세요.)
5. Apps Script를 **새 버전으로 다시 배포**합니다 (1단계 끝의 안내 참고).
6. 각자 앱의 첫 화면에서 **알림 켜기**를 누르고 허용합니다.

## 자주 묻는 것

- **누가 알림을 받나요?** 구입 희망을 등록하면 구매 담당자에게, 구매 담당자가 '주문 완료'를 누르거나 물품이 납품되면 주문한 사람에게 갑니다.
- **명세서 인식이 틀리면?** Cat. No가 명세서에 그대로 보이면 자동으로 처리되고, 제품명만 비슷하면 "이 물품인가요?"로 확인을 받습니다. 못 찾으면 납품 대기 목록에서 '받았어요'를 누르면 됩니다. 원본 사진은 드라이브 `시약관리_납품서` 폴더에 남습니다.
- **보관온도는 어떻게 찾나요?** PubChem 공개 DB의 보관 조건을 읽고, 항체·혈청·효소처럼 PubChem에 없는 품목은 품목명으로 추정합니다. 틀리면 검색 결과의 '위치·온도 수정'으로 고치면 그 값이 우선합니다.
- **데이터는 어디 있나요?** sjfgl401 구글 드라이브의 `시약관리 DB` 시트에 탭별로 저장됩니다. 시트에서 바로 보고 엑셀로 받을 수 있습니다.
- **보안 수준은?** 비밀번호 없이 이메일로 들어가는 방식이라, 앱 주소와 연구실 비밀번호를 아는 사람은 다른 사람 이메일로 들어갈 수 있습니다. 연구실 내부용으로는 충분하지만, 필요하면 구글 로그인 방식으로 바꿀 수 있습니다.
