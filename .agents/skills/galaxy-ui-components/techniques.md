# Galaxy CSS 技法百科全书（techniques.md）

> 由 galaxy 仓库（uiverse.io 镜像，3823 个纯 HTML/CSS 组件）提炼。每个技法 = 核心原理 + 配方 CSS + 1–2 个仓库真实示例路径（写组件前可 `read` 佐证细节）。
> 搜索命令：`galaxy-search.sh [CATEGORY] KEYWORD...`；路径基准：$GALAXY_UI_LIB。

## 用法
被 SKILL.md 工作流调用：按需挑选 2–4 个技法组合成新组件。示例文件路径是"活的佐证"——需要精修时 read 对应文件。

## 目录（10 大类）
1. [按钮](#1-按钮) 6. [输入框/表单](#6-输入框表单)
2. [卡片](#2-卡片) 7. [通知/提示](#7-通知提示)
3. [加载器](#3-加载器) 8. [通用视觉技法](#8-通用视觉技法)
4. [开关/复选框](#4-开关复选框) 9. [无障碍与降级](#9-无障碍与降级)
5. [微交互细节](#5-微交互细节) 10. [组合范式](#10-组合范式)

---

## 条目模板（每个技法必须包含）

```markdown
### <编号>.<序> <技法名>
- **原理**：一两句，讲清为什么好看/怎么实现。
- **配方**：（可运行的纯 CSS 片段，≤20 行）
  ```css
  /* … */
  ```
- **佐证**：`<分类>/<作者>_<slug>.html`（read 此文件看完整实现）
- **变体**：（可选，1 句）

---

# 1. 按钮

## 1.1 hover 填充反转（伪元素滑入）
- **原理**：隐藏一个 `::before` 圆形色块，hover 时宽度撑满覆盖背景；配合前景元素的位移/颜色过渡，形成"墨水流过"的动感，成本极低观感强。
- **配方**（与 0x-Sarthak 同款）：
  ```css
  .cta { position: relative; padding: 11.5px 18px; overflow: hidden;
    border: 3px solid #552da8; border-radius: 50px; background: #552da8;
    color: #fff; cursor: pointer; transition: all .2s ease; }
  .cta::before { content: ""; position: absolute; top: 0; right: 0; display: block;
    width: 45px; height: 45px; border-radius: 50px; background: #fff;
    transition: all .8s ease; }
  .cta:hover::before { width: 100%; background: #1c1c1c; }
  .cta span { position: relative; }
  .cta svg { position: relative; transform: translateX(-5px); transition: all .5s ease; }
  .cta:hover svg { transform: translateX(0); }
  .cta:active { transform: scale(.95); }
  ```
- **佐证**：`Buttons/0x-Sarthak_hungry-penguin-30.html`（含箭头 SVG x 轴位移动画）
- **变体**：`clip-path: inset(0 100% 0 0)` 到 `inset(0)` 的扫入；`:active` 弹簧缩放。

## 1.2 neumorphism 软浮雕（内阴影版）
- **原理**：同色背景上，`box-shadow: inset` 给出内凹光影，元素"嵌入"页面；hover 时背景反转 + 字距展开 + 上移，形成"按压弹出"的仪式感。
- **配方**：
  ```css
  .neu-btn {
    background: #e0e5ec; border: none; border-radius: 15px;
    padding: 1em 2em; font-weight: bold; letter-spacing: .2em;
    box-shadow: inset 2px 5px 10px rgba(0,0,0,.2);
    transition: .4s ease-in-out;
  }
  .neu-btn:hover {
    letter-spacing: .5em; transform: translateY(-.8em);
    background: #171717; color: #fff;
  }
  ```
- **佐证**：`Buttons/Praashoo7_brown-quail-45.html`（inset 阴影 + hover 字距/位移）
- **变体**：外凸版见 8.2。

## 1.3 玻璃拟态按钮（backdrop-blur）
- **原理**：半透明白底 + `backdrop-filter: blur()` + 细亮边框，内容悬浮于模糊背景之上，现代感强。
- **配方**：
  ```css
  .glass-btn {
    padding: 12px 24px; border-radius: 12px;
    background: rgba(255,255,255,.15); border: 1px solid rgba(255,255,255,.4);
    backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
    color: #fff; transition: background .3s, transform .3s;
  }
  .glass-btn:hover { background: rgba(255,255,255,.3); transform: translateY(-2px); }
  ```
- **佐证**：`Buttons/SanthoshSJ-Dev_slimy-lionfish-25.html`；`Buttons/cybrejon_old-termite-43.html`
- **注意**：无背景内容时看不出效果——必须叠在渐变/图片上。

## 1.4 3D 按压
- **原理**：静态时多层实色阴影模拟厚度，`hover`/`active` 时压缩阴影高度并轻微下移，像物理按键。
- **配方**：
  ```css
  .press { position: relative; padding: 14px 28px; border: none; cursor: pointer;
    background: #4a6cf7; color: #fff; border-radius: 10px;
    box-shadow: 0 6px 0 #2e46b8, 0 8px 12px rgba(0,0,0,.25);
    transition: box-shadow .08s, transform .08s; }
  .press:active { transform: translateY(4px); box-shadow: 0 2px 0 #2e46b8; }
  ```
- **佐证**：`Buttons/Spacious74_plastic-bulldog-78.html`；`Buttons/Pradeepsaranbishnoi_jolly-robin-0.html`
- **变体**：配合 `letter-spacing`/图标移动做出"激活"反馈。

## 1.5 渐变边框与发光
- **原理**：`border-image`/双层背景（`background-clip: padding-box, border-box`）做渐变描边；hover 叠加 `box-shadow` 光晕。
- **配方**：
  ```css
  .glow { padding: 12px 26px; border-radius: 12px; color: #fff;
    background: linear-gradient(#1a1a2e,#1a1a2e) padding-box,
                linear-gradient(135deg,#f7971e,#ffd200) border-box;
    border: 2px solid transparent; transition: box-shadow .3s; }
  .glow:hover { box-shadow: 0 0 24px rgba(255,210,0,.55); }
  ```
- **佐证**：`Buttons/Dashrath-Sharma_chatty-tiger-70.html`（多层发光阴影）；`Buttons/elijahgummer_angry-quail-96.html`（shimmer glow）
- **变体**：conic-gradient 旋转描边。

## 1.6 波纹（ripple）
- **原理**：`::after` 圆形从点击点扩散并淡出，材料设计式反馈。
- **配方**：
  ```css
  .ripple { position: relative; overflow: hidden; padding: 12px 24px; border: none; cursor: pointer; }
  .ripple::after {
    content: ""; position: absolute; top: 50%; left: 50%; width: 0; height: 0; border-radius: 50%;
    background: rgba(255,255,255,.5); transform: translate(-50%,-50%);
    transition: width .5s, height .5s, opacity .5s; opacity: 0; pointer-events: none;
  }
  .ripple:active::after { width: 300px; height: 300px; opacity: 1; }
  ```
- **佐证**：`Buttons/mawi-man_curvy-tiger-34.html`（Tags 含 ripple effect，纯 CSS 中心扩散）
- **注意**：纯 CSS 波纹从元素中心扩散；要跟指针走需 JS（uiverse 多数为纯 CSS 中心扩散）。

# 2. 卡片

## 2.1 hover 强调（scale + 边框）
- **原理**：hover 时 `transform: scale(1.05)` 放大 + 边框换色，卡片"浮出"；`:active` 反向压缩加轻微旋转，成本最低的卡片交互。
- **配方**（与 SteveBloX 同款）：
  ```css
  .card { width: 190px; height: 254px; background: rgba(217,217,217,.58);
    border: 1px solid #fff; border-radius: 17px;
    box-shadow: 12px 17px 51px rgba(0,0,0,.22); backdrop-filter: blur(6px);
    transition: all .5s; cursor: pointer; }
  .card:hover { border-color: #000; transform: scale(1.05); }
  .card:active { transform: scale(.95) rotateZ(1.7deg); }
  ```
- **佐证**：`Cards/SteveBloX_dangerous-warthog-85.html`（glass card hover/active）
- **变体**：translateY 抬升 + 阴影加深是常见变体（原理同：`transform` + `box-shadow` 双过渡）。

## 2.2 玻璃拟态卡片
- **原理**：同 1.3，叠在彩色渐变背景上呈现"磨砂玻璃"。
- **配方**：
  ```css
  .glass-card { border-radius: 20px; padding: 24px;
    background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.25);
    backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
    box-shadow: 0 8px 32px rgba(0,0,0,.2); }
  ```
- **佐证**：`Cards/boryanakrasteva_strong-cat-50.html`；`Cards/SmookyDev_afraid-liger-45.html`（Tailwind 版）
- **注意**：背景必须有内容/渐变，否则透明成一团。

## 2.3 高光扫过与 shimmer
- **原理**：hover 时一道 `linear-gradient` 高光在元素上扫过（`left` 过渡），或交叉渐变细线旋转/缩放；静态 shimmer 用 `background-position` 循环。
- **配方**（扫光，与 short-bird 同款）：
  ```css
  .btn { position: relative; overflow: hidden; }
  .btn::after { content: ""; position: absolute; top: 0; left: -100%; width: 100%; height: 100%;
    background: linear-gradient(90deg, transparent, rgba(255,255,255,.4), transparent);
    transition: left .5s; }
  .btn:hover::after { left: 100%; }
  ```
- **佐证**：`Buttons/elijahgummer_short-bird-25.html`（::after 非斜向扫光 + 四边框线动画）；`Cards/elijahgummer_kind-pig-24.html`（badge 交叉渐变细线 hover 旋转缩放）
- **变体**：斜向扫光加 `transform: skewX(-20deg)`；静态 shimmer 见 3.1。

# 3. 加载器

## 3.1 骨架屏（pulse / shimmer）
- **原理**：灰块占位模拟真实布局；pulse 版整体 `opacity` 呼吸，shimmer 版渐变带移动。
- **配方**（shimmer 版）：
  ```css
  .skeleton { border-radius: 8px; background: linear-gradient(90deg,#ccc 25%,#eee 50%,#ccc 75%);
    background-size: 200% 100%; animation: shimmer 1.5s infinite; }
  @keyframes shimmer { to { background-position: -200% 0; } }
  ```
- **佐证**：`loaders/vk-uiux_neat-goat-26.html`（纯 CSS 渐变 shimmer：`background-size:300%` + position 动画）；`loaders/bundui_fat-jellyfish-70.html`（Tailwind `animate-pulse` opacity 呼吸版，结构最佳参考）
- **变体**：pulse 版配方 `animation: pulse 1.6s infinite; @keyframes pulse { 50% { opacity: .5; } }`。

## 3.2 旋转圆环（spinner）
- **原理**：border 圆环整体 `rotate(360deg)`；缺口来自"某侧边框透明"（`border-top-color` 上色 或反向 `border-top: transparent`）；渐变环 = 旋转的 linear-gradient 伪元素 + 内圈实色圆镂空。
- **配方**（缺口服）：
  ```css
  .spinner { width: 44px; height: 44px; border-radius: 50%;
    border: 4px solid rgba(0,0,0,.1); border-top-color: #4a6cf7;
    animation: ring-spin .8s linear infinite; }
  @keyframes ring-spin { to { transform: rotate(360deg); } }
  ```
- **佐证**：`loaders/mrhyddenn_massive-newt-28.html`（border 透明 top + 整体旋转）；`loaders/mrhyddenn_plastic-panther-51.html`（渐变环：linear-gradient 伪元素旋转 + 内圈暗圆镂空）
- **变体**：conic-gradient + `mask` 镂空；SVG stroke-dashoffset 环形（见 5.2）。

## 3.3 点阵跳动（dots）
- **原理**：多个圆点错峰弹跳/脉冲，错峰用 `animation-delay`。
- **配方**（弹跳版）：
  ```css
  .dot { display: inline-block; width: 12px; height: 12px; margin: 0 4px;
    border-radius: 50%; background: #4a6cf7; animation: bounce 1.2s ease-in-out infinite; }
  .dot:nth-child(2) { animation-delay: .15s; } .dot:nth-child(3) { animation-delay: .3s; }
  @keyframes bounce { 0%,60%,100% { transform: translateY(0); } 30% { transform: translateY(-14px); } }
  ```
- **佐证**：`loaders/ashish-yadv_hungry-otter-20.html`（3 点错峰 translateY 弹跳）
- **变体**：scale 脉冲版 → `loaders/adamgiebl_thin-lionfish-5.html`（5 点 scale+变色，仅前 3 点设 delay）。

## 3.4 3D 立方体
- **原理**：`transform-style: preserve-3d` + 6 面 `rotateX/Y` 摆位，父容器按 `rotate(45deg) rotateX/Y` 大角度旋转，立体感强。
- **配方**（与 AqFox 同款）：
  ```css
  .spinner { position: relative; width: 44px; height: 44px; transform-style: preserve-3d;
    animation: cube-spin 2s infinite ease; }
  .spinner div { position: absolute; inset: 0; background: rgba(0,77,255,.2);
    border: 2px solid #004dff; }
  .spinner div:nth-of-type(1) { transform: translateZ(-22px) rotateY(180deg); }
  .spinner div:nth-of-type(2) { transform: rotateY(-270deg) translateX(50%); transform-origin: top right; }
  .spinner div:nth-of-type(3) { transform: rotateY(270deg) translateX(-50%); transform-origin: center left; }
  .spinner div:nth-of-type(4) { transform: rotateX(90deg) translateY(-50%); transform-origin: top center; }
  .spinner div:nth-of-type(5) { transform: rotateX(-90deg) translateY(50%); transform-origin: bottom center; }
  .spinner div:nth-of-type(6) { transform: translateZ(22px); }
  @keyframes cube-spin { 0% { transform: rotate(45deg) rotateX(-25deg) rotateY(25deg); }
    50% { transform: rotate(45deg) rotateX(-385deg) rotateY(25deg); }
    100% { transform: rotate(45deg) rotateX(-385deg) rotateY(385deg); } }
  ```
- **佐证**：`loaders/AqFox_young-dragon-29.html`（标准 6 面立方体）
- **变体**：嵌套多立方体组合 → `loaders/Nawsome_sour-fly-72.html`（`rotateY(calc(90deg * var(--i)))` 四侧面 + 父子独立旋转动画）。
- **注意**：需 `@keyframes` 同时转 X/Y 才立体感强；透明面做玻璃质感更高级。

# 4. 开关/复选框

## 4.1 自定义复选框（scale-in 勾画）
- **原理**：`input` 视觉隐藏（`opacity:0` + absolute），用 `:checked ~` 兄弟选择器切换自定义 `.mark`；勾画用旋转 45° 的 border L 形。
- **配方**：
  ```css
  .ck { position: relative; width: 1.4em; height: 1.4em; cursor: pointer; }
  .ck input { position: absolute; opacity: 0; }
  .ck .mark { position: absolute; inset: 0; border-radius: 6px; border: 2px solid #cbd5e1;
    transition: background .3s, border-color .3s; }
  .ck .mark::after { content: ""; position: absolute; left: 38%; top: 22%; width: 20%; height: 42%;
    border: solid #fff; border-width: 0 2px 2px 0; transform: rotate(45deg) scale(0); transition: transform .25s; }
  .ck input:checked ~ .mark { background: #20c580; border-color: #20c580; }
  .ck input:checked ~ .mark::after { transform: rotate(45deg) scale(1); }
  .ck input:focus-visible + .mark { outline: 2px solid #4a6cf7; outline-offset: 2px; }
  ```
- **佐证**：`Checkboxes/catraco_hungry-squid-59.html`（含庆祝粒子爆发，见 4.2）

## 4.2 庆祝粒子
- **原理**：选中瞬间一个 SVG 多边形星芒 `scale(0→1.2)` + `opacity` 渐隐，`fill-mode: forwards` 收尾。
- **配方**：
  ```css
  .celebrate { position: absolute; stroke: #20c580; pointer-events: none; opacity: 0; }
  .ck input:checked ~ .celebrate { animation: celebrate .4s forwards; }
  @keyframes celebrate { 0% { transform: scale(0); opacity: 1; }
    100% { transform: scale(1.2); opacity: 0; } }
  ```
- **佐证**：`Checkboxes/catraco_hungry-squid-59.html`（`input:checked ~ .celebrate` 触发）

## 4.3 滑块开关（knob 平移）
- **原理**：轨道 + 圆形 knob（伪元素）；`:checked` 时 knob `translate`、轨道换色，可叠加状态图标与文本淡化（见 4.4）。
- **配方**（与 Cksunandh 同款）：
  ```css
  .switch { display: block; position: relative; height: 24px; cursor: pointer; }
  .switch input { position: absolute; opacity: 0; } /* 视觉隐藏但保留可聚焦（a11y；源文件用 display:none 会失去键盘可达性） */
  .switch input + span:before,
  .switch input + span:after { content: ""; display: block; position: absolute; border-radius: 12px; }
  .switch input + span:before { top: 0; left: 0; width: 42px; height: 24px;
    background: #e4ecfa; transition: all .3s ease; }
  .switch input + span:after { width: 18px; height: 18px; background: #fff;
    top: 3px; left: 3px; box-shadow: 0 1px 3px rgba(18,22,33,.1); transition: all .45s ease; }
  .switch input:checked + span:before { background: #eae7e7; }
  .switch input:checked + span:after { transform: translate(18px, 0); }
  .switch input:focus-visible + span:before { outline: 2px solid #4a6cf7; outline-offset: 2px; }
  ```
- **佐证**：`Toggle-switches/Cksunandh_massive-firefox-41.html`（knob `translate(18px)` + Unlocked/Locked 文本）
- **变体**：knob 用 `right` 定位而非 translateX → `Toggle-switches/vikramsinghnegi_sharp-cheetah-12.html`（渐变 on/off，knob `right: 40%→-1%`）。
- **注意**：轨道与 knob 需分属不同元素或伪元素，否则无法独立过渡。

## 4.4 主题切换（月/日、on/off）
- **原理**：选中态 knob/整体换图标、换色甚至位移，形成"状态叙事"。
- **配方**（emoji 旋钮核心）：
  ```css
  .switch input { position: absolute; opacity: 0; } /* 视觉隐藏但保留可聚焦（同 4.3） */
  .slider::before { content: "🌞"; transition: transform .3s; }
  .switch input:checked + .slider::before { content: "🌑"; transform: translateY(24px); }
  .switch input:focus-visible + .slider { outline: 2px solid #4a6cf7; outline-offset: 2px; }
  ```
- **佐证**：`Toggle-switches/JaydipPrajapati1910_splendid-panda-57.html`（水平 Light/Dark 滑块：太阳/月亮 SVG + 文本 Light→Dark 滑动、深色底）；`Toggle-switches/zebra76966_black-mayfly-32.html`（垂直轨道 emoji 旋钮 🌞→🌑 下移 24px）

# 5. 微交互细节

## 5.1 图标/装饰位移（hover 引导）
- **原理**：悬停时 SVG 箭头/图标 `translateX` 位移 + 主体 `transition`，暗示可点击与方向性。
- **配方**：
  ```css
  .btn svg { transform: translateX(-5px); transition: transform .5s ease; }
  .btn:hover svg { transform: translateX(0); }
  ```
- **佐证**：`Buttons/0x-Sarthak_hungry-penguin-30.html`

## 5.2 SVG 描边勾画（stroke-dashoffset）
- **原理**：`stroke-dasharray` 与 `stroke-dashoffset` 同值起步，offset 周期归零再回满，形成"循环描画"（加载环/勾）。
- **配方**（与 chatty-rattlesnake 同款）：
  ```css
  .loader line { stroke-dasharray: 10; stroke-dashoffset: 10;
    animation: dash 2.4s ease-in-out infinite; }
  @keyframes dash { 0% { stroke-dashoffset: 10; }
    50% { stroke-dashoffset: 0; }
    100% { stroke-dashoffset: 10; } }
  ```
- **变体**：完成态"画出来"用 transition 版：`stroke-dasharray: 全长; stroke-dashoffset: 全长 → 0`（全长按 `2πr` 计算写死）。
- **佐证**：`loaders/elijahgummer_chatty-rattlesnake-90.html`（line 循环描画 + SVG 整体旋转）

## 5.3 按压弹簧（:active scale）
- **原理**：`transform: scale(.95)` + 极快过渡（.1s），释放回弹。
- **配方**：`button:active { transform: scale(.95); transition: transform .1s; }`
- **佐证**：几乎每个按钮组件；如 `Buttons/0x-Sarthak_hungry-penguin-30.html`

# 6. 输入框/表单

## 6.1 浮动标签
- **原理**：`input:focus` / `input:valid` 把标签缩小上移并加底色描边，输入态一目了然。
- **配方**（与 saidbl1 同款）：
  ```css
  .inputBox { position: relative; }
  .inputBox input { padding: 15px 20px; background: transparent; border-radius: 5px;
    color: #fff; border: 1px solid #ee8456; font-size: 1em; outline: none; }
  .inputBox span { position: absolute; left: 0; padding: 15px 20px; pointer-events: none;
    color: #ee8456; font-size: 1em; letter-spacing: .1em;
    transition: .4s cubic-bezier(.05,.81,0,.93); }
  .inputBox input:focus ~ span,
  .inputBox input:valid ~ span { font-size: .7em;
    transform: translateX(14px) translateY(-7.5px); padding: 0 5px;
    border-radius: 2px; background: #212121; border: 1px solid #ee8456; }
  ```
- **佐证**：`Inputs/saidbl1_gentle-dragon-92.html`（`:focus`/`:valid` 触发）
- **注意**：`:valid` 需要 input 带 `required`；换成 `:not(:placeholder-shown)` + `placeholder=" "` 亦可。

## 6.2 聚焦渐变/发光输入
- **原理**：focus 时对立方向 `box-shadow` 双色光晕 + 边框渐变流动，把注意力引到输入态。
- **配方**（结构片段——依赖 `--color1/2/3` 与 `@keyframes border-animate`，完整定义 read 佐证文件）：
  ```css
  .wrapper:focus-within {
    box-shadow: -100px 0 80px -20px var(--color1),
      100px 0 80px -20px var(--color2),
      0 0 80px 0 var(--color3);
  }
  .input:focus + .coloredborder::after {
    background-image: linear-gradient(60deg, var(--color2), var(--color1));
    animation: border-animate 3s linear infinite alternate;
  }
  ```
- **佐证**：`Inputs/Yaya12085_new-rabbit-37.html`（`:focus-within` 双色光晕 + 动画渐变边框）；登录卡整体例：`Cards/IWhat1_old-ladybug-79.html`

# 7. 通知/提示

## 7.1 通知出现/揭示动画
- **原理**：uiverse 通知类两种常见静态呈现：轻微 scale"出现感"（一次性入场，由宿主加 `.is-entering` 触发），与 hover 触发的揭示（文本上移淡入 + 进度环）。滑入滑出需宿主 JS 切换 class。
- **配方**（一次性入场）：
  ```css
  .toast.is-entering { animation: appear .6s ease-out both; }
  @keyframes appear { from { transform: scale(.98); } to { transform: scale(1); } }
  ```
- **佐证**：`Notifications/Yaya12085_smooth-seahorse-63.html`（scale 出现 + hover 展开按钮）；`Notifications/StealthWorm_weak-rattlesnake-4.html`（hover 延迟揭示文本 + 圆形 SVG 进度环 stroke-dasharray）
- **注意**：真实入场/退场时序由宿主类切换驱动，CSS 只负责状态间过渡；滑入滑出 = translateY/opacity 过渡 + 宿主触发（配 9.1 保底）。

# 8. 通用视觉技法

## 8.1 渐变技巧
- **原理**：`linear-gradient` 多色停靠模拟光照/品牌色；`conic-gradient` 做圆环描边；动画版用 `background-size:200%` + `background-position` 循环。
- **配方**：
  ```css
  .grad { background: linear-gradient(120deg, #7f7fd5 0%, #86a8e7 50%, #91eae4 100%); }
  .grad-anim { background: linear-gradient(120deg, #7f7fd5, #91eae4, #7f7fd5); background-size: 200% 100%;
    animation: grad 3s linear infinite; }
  @keyframes grad { to { background-position: -200% 0; } }
  ```
- **佐证**：`Buttons/Smit-Prajapati_chatty-pug-36.html`（多层 linear-gradient 圆形按钮）；`loaders/LeonKohli_ordinary-rat-31.html`（气泡渐变 `linear-gradient(to right,...)` + 缩放淡出）

## 8.2 neumorphism 通用配方（外凸版）
- **原理**：背景同色系时，亮阴影与暗阴影相反方向叠加，元素"凸起"；按压时反转进内阴影。
- **配方**：
  ```css
  .neu { background: #e0e5ec; border-radius: 16px;
    box-shadow: 9px 9px 16px rgba(163,177,198,.6), -9px -9px 16px rgba(255,255,255,.8);
    transition: box-shadow .3s; }
  .neu:active { box-shadow: inset 9px 9px 16px rgba(163,177,198,.6), inset -9px -9px 16px rgba(255,255,255,.8); }
  ```
- **佐证**：`Buttons/Jedi-hongbin_modern-sloth-8.html`（hover 时 `9px 9px 33px #d1d1d1, -9px -9px 33px #ffffff`）
- **变体**：内凹版见 1.2；软拟物爱心按钮（inset 暗影 + 心形脉冲）→ `Buttons/LilaRest_lazy-lionfish-12.html`

## 8.3 分层阴影（depth）
- **原理**：`box-shadow` 多段（近实远虚）制造悬浮厚度；hover 叠加更多层形成"呼吸"。
- **配方**（与 Dashrath-Sharma 同款）：
  ```css
  .card { box-shadow: 0 0 32px rgba(31,38,135,.37); transition: box-shadow .3s; }
  .card:hover {
    box-shadow:
      0 0 32px rgba(31,38,135,.37),
      0 0 32px rgba(31,38,135,.37),
      0 0 42px rgba(31,38,135,.37),
      0 0 52px rgba(31,38,135,.37);
  }
  ```
- **佐证**：`Buttons/Dashrath-Sharma_chatty-tiger-70.html`（hover 四层阴影叠加 + `::before` 玻璃层再叠多层）

## 8.4 缓动曲线（easing）
- **原理**：不同 `cubic-bezier` 塑造不同质感——出场先快后慢（ease-out），回弹带过冲（overshoot），阶跃用 `steps()`。
- **配方**（值表 + 声明示例）：
  ```css
  .el { transition: transform .4s cubic-bezier(.22,1,.36,1); }     /* 出场：先快后慢 */
  .el { transition: transform .4s cubic-bezier(.34,1.56,.64,1); }  /* 回弹 overshoot（慎用） */
  ```
  其他常用：`steps()` 用于打字/霓虹；`cubic-bezier(.05,.81,0,.93)` 见浮动标签佐证。
- **佐证**：`Inputs/saidbl1_gentle-dragon-92.html`（`transition: .4s cubic-bezier(.05,.81,0,.93)`）；`Buttons/0x-Sarthak_hungry-penguin-30.html`（`width .8s ease` 慢扫）
- **注意**：动效观感 70% 来自缓动而非时长；入场用 ease-out，状态切换用 overshoot 慎用。

# 9. 无障碍与降级

## 9.1 prefers-reduced-motion
- **原理**：系统"减少动态"开启时禁用/简化为无动画，属于合格组件的底线。
- **配方**：
  ```css
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important;
      transition-duration: .01ms !important; scroll-behavior: auto !important; }
  }
  ```

## 9.2 主题化自定义属性
- **原理**：色板/圆角/动效时长全部走 `:root` 的 `--var`，用户改一处全局生效。
- **配方**：
  ```css
  :root { --brand: #4a6cf7; --radius: 12px; --dur: .3s; }
  .btn { background: var(--brand); border-radius: var(--radius);
    transition: background-color var(--dur), transform var(--dur); }
  ```

# 10. 组合范式

## 10.1 按钮全家桶
- **原理**：选 1 个结构技法（填充反转/玻璃/3D/波纹）× 1 个微观交互（图标位移/弹簧）× 1 个美术层（渐变/发光/neumorphism 阴影），即可产出一个"完整"按钮。
- **配方**：1.1 填充反转 + 5.1 图标位移 + 9.2 自定义属性 = 完整按钮（结构 + 微交互 + 美术层）。合并要点：结构伪元素（`::before` 填充层）与美术层互不冲突，但类名避免与宿主全局冲突（建议 BEM 前缀）。
- **佐证**：`Buttons/0x-Sarthak_hungry-penguin-30.html`（1.1 与 5.1 的同源组合）

## 10.2 加载态叙事
- **范式**：骨架屏（3.1）+ 品牌色 shimmer + 可选 SVG 勾画完成态（5.2），让等待过程"有剧情"。
- **佐证**：`loaders/vk-uiux_neat-goat-26.html`（骨架）+ `loaders/elijahgummer_chatty-rattlesnake-90.html`（dashoffset 完成态）

## 10.3 状态感开关
- **原理**：滑块平移 + 状态图标/文本 + 庆祝粒子组合出"有反馈的确认"。
- **配方**：4.3 滑块平移 + 4.4 状态图标/文本 + 4.2 庆祝粒子。合并要点：4.3 与 4.4 共用 `.switch input` 结构，合并时只保留一份 input 隐藏/焦点样式；4.2 的 `.celebrate` 需与 input 同容器作兄弟节点。
- **佐证**：`Toggle-switches/Cksunandh_massive-firefox-41.html`（4.3 实例）+ `Toggle-switches/JaydipPrajapati1910_splendid-panda-57.html`（4.4 实例）+ `Checkboxes/catraco_hungry-squid-59.html`（4.2 实例）

---

## 编写纪律（RED 测试暴露的坑，必须遵守）
1. 每个**交付组件**必须内置 9.1（组件级应用一次即可；配方片段是局部可移植代码，不强制每个片段内嵌媒体查询）。
2. 抽象色值/时长进 `:root` 变量（9.2），否则不可定制。
3. 引用佐证文件前先 `read` 真实内容，配方与佐证必须一致，禁止凭空捏造路径。
4. 技法组合 ≥2 才有"作品感"；单个技法 = 组件，两个+ = 作品。
5. 配方默认有最小结构假设（如 `.ck` 容器 = input + 标记兄弟节点、`.switch` = label > input + span）；产出前按 4.1/4.3 的 markup 补全，并保留键盘可达与 `:focus-visible` 焦点态。