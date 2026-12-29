# 单开包静态美术

按皮肤：目前只有 `daylight/`。`clear` 开包舞台与稀有度走槽位整块换掉，不声明 `settle` 域。

| 文件 | 类型 | 职责 |
|------|------|------|
| `pack-sealed.png` | RGBA 色键 | 封缄外壳叠层（外缘+卡心窗透明） |
| `pack-bg.png` | 不透明整幅 | 揭示/展出纸感底 |
| `photo-frame.svg` | 透明矢量 | 几何相框 |
| `rarity-seal.svg` | 透明矢量 mask | 常规稀有度火漆引子 |
| `rarity-seal-xr.svg` | 透明矢量 mask | XR 六角异形章 |

叠层禁止带纸色底垫。位图：绿幕 `#00FF00` → `python scripts/chroma_key_green.py`（勿对硬边壳用 rembg）。  
**日光旧版静态预览**仅供本地走查。运行 `pnpm dev:web` 后访问 `/devpages/settle-legacy.html`。

规范：`docs/features/皮肤主题.md` 的资源分层约定。
