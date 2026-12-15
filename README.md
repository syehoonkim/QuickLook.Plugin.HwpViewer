![QuickLook icon](https://user-images.githubusercontent.com/1687847/29485863-8cd61b7c-84e2-11e7-97d5-eacc2ba10d28.png)

# QuickLook HWP Viewer Plugin

Windows용 [**QuickLook**](https://github.com/QL-Win/QuickLook)에서 한글 **HWP 및 HWPX 파일**을 미리 볼 수 있는 플러그인입니다.
파일 탐색기에서 HWP 파일을 선택한 뒤 **Space 키**를 누르면 문서 내용을 즉시 확인할 수 있습니다.

이 플러그인은 `v0.0.6`까지는 오픈소스 프로젝트 [**hwp.js**](https://github.com/hahnlee/hwp.js)를 기반으로 하였으나, 현재는 [**rhwp**](https://github.com/edwardkim/rhwp)를 이용하도록 변경되었습니다.

브라우저 엔진(WebView2) 위에서 HWP 문서를 렌더링합니다.

---

## ✨ 주요 기능

- 📄 HWP 및 HWPX 파일 미리보기 (QuickLook)
- 🖥️ WebView2 기반 렌더링
- ⚡ 서버 없이 로컬에서 동작

문서를 열면 창 너비에 맞춰 표시합니다. 마우스를 움직이면 하단에 배율과 맞춤 버튼이 나타납니다.

| 조작 | 동작 |
|---|---|
| Ctrl + 마우스 휠 | 마우스 위치를 기준으로 확대·축소 |
| − / + 버튼 또는 Ctrl + − / Ctrl + + | 화면 중앙을 기준으로 10~500% 범위에서 단계별 조절 |
| 배율 숫자 클릭 또는 Ctrl + 0 | 원래 크기(100%)로 복원 |
| 너비 맞춤 | 창 너비에 맞춰 각 페이지 표시 |
| 한 페이지 | 현재 페이지 전체가 보이도록 조절 |

두 맞춤 모드에서는 창 크기가 바뀌면 배율을 자동으로 조절합니다. 수동으로 지정한 배율은 창 크기를 바꿔도 유지됩니다.

---

## 📦 지원 환경

- Windows 10 / 11
- QuickLook (by Paddy Xu)
- Microsoft Edge WebView2 Runtime

---

## 설치 경로와 오류 해결

QuickLook이 실제로 불러온 `QuickLook.Plugin.Hwp.dll`과 같은 폴더에 `index.html`, `viewer.css`, `viewer.js`, `rhwp.js`, `rhwp_bg.wasm`이 있어야 합니다. 설치본이 여러 개여도 다른 폴더의 파일을 섞어 쓰지 않습니다. 파일 누락이나 버전 불일치가 표시되면 오류에 나온 경로를 확인하고 전체 `.qlplugin` 패키지를 다시 설치하세요.

## 로컬 빌드와 테스트

Visual Studio 개발자 PowerShell에서 .NET Framework 4.6.2 대상 지정 팩과 MSBuild를 사용합니다. 아래 명령은 저장소 루트 기준입니다. 일반 빌드는 기본 메타데이터를 사용하며 배포 빌드는 빌드 전에 `./Scripts/update-version.ps1`을 실행합니다.

```powershell
msbuild QuickLook.Plugin.HwpViewer.sln -restore -p:Configuration=Release
node ./Scripts/test-viewer.mjs
pwsh -File ./Scripts/pack-zip.ps1
pwsh -File ./Scripts/test-package.ps1
```

렌더링 테스트에는 Node.js와 Chrome이 필요합니다. Edge를 사용하려면 `test-viewer.mjs` 뒤에 실행 파일 경로를 지정하세요. 패키지 테스트는 임시 폴더에 압축을 풀어 경로 선택, 파일 누락·불일치 감지, 복구를 확인합니다.

## 라이선스

본 프로젝트는 **MIT License**에 따라 배포됩니다.

또한 본 프로젝트는 다음의 제3자 오픈소스 소프트웨어를 사용합니다.

- **rhwp**  
  Copyright © **Edward Kim**
  **MIT License**에 따라 라이선스됨  
  <https://github.com/edwardkim/rhwp>

---

## 🙏 감사의 말

- **hwp.js** 및 **rhwp** 개발자 및 기여자 분들께 감사드립니다.
- **QuickLook** 프로젝트를 유지·개발해주신 **Paddy Xu** 님께 감사드립니다.

---

# QuickLook HWP Viewer Plugin

A **QuickLook plugin for Windows** that previews **HWP and HWPX files**.
Select an HWP file in File Explorer and press **Space** to instantly preview the document.

This plugin was developed on top of [**hwp.js**](https://github.com/hahnlee/hwp.js), but currently is developed on top of [**rhwp**](https://github.com/edwardkim/rhwp).

This plugin renders HWP documents in a WebView2 (Chromium) environment.

---

## ✨ Features

- 📄 Preview HWP and HWPX files in QuickLook
- 🖥️ WebView2-based rendering
- ⚡ Works locally without any server

Move the pointer to show the zoom controls. Use Ctrl + mouse wheel to zoom at the pointer, or Ctrl + Plus/Minus to zoom around the center. Click the percentage or press Ctrl + 0 for 100%. Fit width and fit page follow the window size.

---

## 📦 Requirements

- Windows 10 / 11
- QuickLook (by Paddy Xu)
- Microsoft Edge WebView2 Runtime

---

## Installation paths

Keep the web files beside the loaded `QuickLook.Plugin.Hwp.dll`. If a file is missing or belongs to a different build, check the reported path and reinstall the complete `.qlplugin` package. The viewer never borrows files from another installation.

## License

This project is licensed under the **MIT License**.

This project makes use of the following third-party software:

- **rhwp**  
  Copyright © **Edward Kim**
  **MIT License**  
  <https://github.com/edwardkim/rhwp>

---

## 🙏 Acknowledgements

- Thanks to the contributors of **hwp.js** and **rhwp**
- Thanks to **Paddy Xu** for maintaining the **QuickLook** project

---
