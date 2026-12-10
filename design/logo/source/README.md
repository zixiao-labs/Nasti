# Nasti 标志原稿

A「斜切 N」的黑白草图由 ImageGen 生成。OpenCV 提取阈值轮廓并简化直线边缘，得到标志母版。正式版沿用这条轮廓，在右竖笔的内侧边缘分色。字标由 [Geist Regular](https://github.com/vercel/geist-font/blob/main/fonts/Geist/ttf/Geist-Regular.ttf) 的字形转为路径，轮廓见[独立字标 SVG](../assets/nasti-wordmark.svg)。

[生成草图](../studies/monochrome/sketches/a-cut-n.png) · [A 方案提示词](../studies/monochrome/sketches/prompts.md#a) · [描摹母版](../studies/monochrome/a-cut-n.svg) · [选定的配色稿](../studies/color/lagoon.svg)

## 历史原稿 · Hot Path

先用内置图片生成功能制作试色与字标母稿，随后基于 C 方案轮廓调整填色与右侧镂空，并从字标母稿提取矢量轮廓。

### 钴蓝 × 珊瑚

[原稿](hot-path-cobalt-coral.png)

> Use case: logo-brand. Asset type: a single original raster color proof for the approved Nasti developer tool symbol, later vectorized. Input image 1 is the exact approved artwork and edit target. Change color only. Maintain the original silhouette, rounded-square open right notch, exact transparent-looking white N-shaped channel, center placement, proportion and contour, and exact isolated black left half-disc inside the right interruption. Fill the black main body with a rich restrained diagonal electric cobalt #244CE8 at top left into ultramarine #3423AD at bottom right. Color only the isolated half-disc in hot coral #FF754F, no other warm colors. Keep the ground and negative channel pure white. Clean flat 2D studio branding proof, restrained gradient, no lighting, no chrome, no texture, no outer glow, no shadow, no text, no additional elements, no third-party marks. One standalone symbol, not a presentation.

### 靛蓝 × 青绿

[原稿](hot-path-indigo-teal.png)

> Use case: logo-brand. Asset type: a single original raster alternate color proof for the approved Nasti developer tool symbol, for vectorization. Input image 1 is the exact approved artwork and edit target. Change color only. Keep original body silhouette, exact white N-shaped knockout, the open right notch, exact isolated left half-disc, proportion, composition. Main body has a bright periwinkle #645CF4 to deep indigo #312683 diagonal gradient. Isolated half-disc teal #38C9B8, occupying exactly the black half-disc from the reference. White background and negative space. Minimal flat 2D, no shadow, effects, texture, adornments, other brands or text. One centered symbol only.

### Nasti 字标

[原稿](nasti-wordmark.png)

> Use case: logo-brand. Asset type: one black raster wordmark for Nasti, to be traced as Bézier outlines. Center only the exact single word “Nasti” (Capital N followed by lowercase a s t i) at large size, spanning ~70% width of a wide landscape white canvas, generous margins. Pure black ink, pure white backdrop. Custom sharply rendered typographic wordmark for a precision developer tool. Clean contemporary slightly wide bold grotesk, moderate tight optical spacing with all letters cleanly separated, readable double-storey a, regular horizontal/vertical axes, conventional readable a and s, subtle rounded terminals on t, squared i dot with gently eased corners, and a simple direct diagonal on the capital N that gently echoes a routing trace. Preserve familiar letter construction, subtle customization only, confident weight. Edge-perfect black and white; no illustrations, no symbol, no stylization of letters into symbols, no gradients, no angle or perspective, no facial features, no labels or any text other than the exact word Nasti.
