# DWG 看图（手机网页版）
在手机浏览器里打开 DWG/DXF，测量、手写、打字。图纸只在手机里处理，不上传。

- `viewer/` 源码，`docs/` 打包好的网页，`npm install && npm run build` 重新打包到 `dist/`。
- 看图引擎：[mlightcad](https://github.com/mlightcad)（MIT，见 LICENSE-mlightcad.txt）。DWG 解析：[libredwg-web](https://github.com/mlightcad/libredwg-web) 0.9.16 / [GNU LibreDWG](https://www.gnu.org/software/libredwg/)（GPL-3.0）。唯一改动是把 wasm 初始内存从 1 GB 改为 64 MB，见 `vite.config.ts`。
- 字体：Arimo、Noto Sans SC（SIL OFL 1.1）。
- 本项目按 GPL-3.0 发布，见 LICENSE。
