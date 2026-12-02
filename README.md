# FC-01 물류센터 디지털 트윈

지게차, 무인지게차, AMR, 작업자가 움직이는 가상 물류센터를 브라우저에서 시뮬레이션합니다. Three.js 관제 화면에서 장비 상태, 안전 경보, 운영 지표와 최근 10분의 이력을 확인할 수 있습니다. 운영 조치는 규칙 기반으로 제안되며, 승인하면 시뮬레이션에 반영됩니다.

![FC-01 관제 화면](docs/screens/01_overview_alerts_ai.jpg)

## 로컬 실행

Node.js 24에서 확인했습니다.

```sh
cd app
npm ci
npm run dev
```

브라우저에서 `http://localhost:5173`을 엽니다. 테스트는 `npm test`, 프로덕션 빌드는 `npm run build`로 실행합니다.

## 프로젝트 자료

- [기능, 설계 및 한계](docs/PORTFOLIO.md)
- [물류센터·장비 조사 자료](research/)
- [지게차 도면 원본](anatomy-src/forklift-b20x/)

시뮬레이션은 합성 데이터를 사용합니다. 지게차 상세 도면과 빌드 도구에 포함된 Anatomy 코드는 [Anatomy MIT 라이선스](.claude/skills/anatomy/LICENSE)를 따릅니다.
