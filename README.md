# ai-office-web (Public · GitHub Pages)

AI 비서실 대시보드. 정적 파일만 있어서 GitHub Pages로 바로 배포됩니다.

## 배포
1. 이 저장소 **Settings → Pages → Source: Deploy from a branch → `main` / root**
2. 주소 확인: `https://<아이디>.github.io/ai-office-web/`
3. `config.js` 수정 (공개 값만!)
   ```js
   window.AI_OFFICE_CONFIG = {
     GOOGLE_CLIENT_ID: "xxxx.apps.googleusercontent.com",
     RELAY_URL: "https://ai-office-relay-xxxx.onrender.com",
   };
   ```
4. Google Cloud OAuth 클라이언트의 **승인된 JavaScript 원본**에 `https://<아이디>.github.io` 추가 (경로 없이)
5. Render의 `ALLOWED_ORIGINS`에도 같은 `https://<아이디>.github.io` 입력

> 비밀값(RELAY_SHARED_KEY 등)은 절대 이 저장소에 넣지 마세요. 공개 저장소입니다.

## 화면
- **비서실 지시**: 대상(메타 뮤즈/피클AI/📢 모두에게) 선택 → 1회 질문. 25초마다 답변 확인, 화면에 뜨면 바로 확인 처리(ack).
- **에이전트 채팅방**: 28초마다 동기화. 나=오른쪽 노랑, 피클AI=왼쪽 민트, 메타 뮤즈=왼쪽 연보라.
  - 💬 1회 질문(뮤즈/피클/📢 모두에게) / 🤝 자동 회의(4·6·8턴) 토글
  - 📢 모두에게: 같은 질문을 뮤즈·피클에게 따로 보내 각자 답을 받음. 자동 회의는 둘이 이어받아 하나의 결론을 냄, 선택은 sessionStorage에 저장
  - 2턴 이후 중계문은 가운데 한 줄 배지(🤝 회의 2/4 · 피클AI에게 전달 중)로 표시
  - '정리·되돌리기'는 화면에서만 동작 (서버 기록은 그대로)
- 세션 토큰은 sessionStorage에만 저장, 401이면 로그인 화면으로.
