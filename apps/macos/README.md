# Karakeep macOS 客户端

这是一个轻量的原生 macOS 封装，使用 `WKWebView` 加载 Karakeep 网页端，支持：

- 首次启动和菜单中配置 Karakeep 服务器地址
- 登录状态持久化
- 网页文件上传、附件下载
- 常用快捷键（刷新、后退、前进、缩放、全屏）
- 外部链接默认在系统浏览器中打开

构建：

```bash
cd apps/macos
./build.sh
```

产物位于 `apps/macos/dist/karakeep-macos.dmg`（未经过 Apple Developer ID 公证，首次打开需要在 Finder 中右键 → 打开）。
