---
name: galaxy-ui-components
description: Use when creating, polishing, or designing frontend UI components — buttons, cards, loaders/spinners, toggles, checkboxes, inputs, forms, notifications, tooltips — and the result should look beautiful, polished, and interesting (hover/click animations, gradients, glassmorphism, neumorphism, 3D effects, micro-interactions). Also for "make this UI prettier" or "design a nice loading animation" requests.
---

# Galaxy UI Components（Uiverse Galaxy 技法技能）

## Overview
用「技法组合」从零创作漂亮的前端组件。技法来自本地 galaxy 仓库（uiverse.io 镜像，3823 个社区纯 HTML/CSS 组件）的提炼沉淀；仓库文件是活的佐证示例，需要精修细节时直接 read。

## When to Use
- 需要创建/美化：按钮、卡片、加载动画、开关、复选框、输入框、表单、通知、tooltip。
- 需求含"好看/漂亮/精致/有创意/wow"或指定风格（neumorphism、glassmorphism、渐变、3D）。
- 美化现有组件、加 hover/点击微交互、做 loading 状态。
- 不适用：无 UI 诉求的后端/数据任务；纯布局/无障碍重构已有系统时仅参看 9.x 与质量清单；仅审查/审计已有实现（不改动、找问题、做动画审计）时，优先用 review/audit 类技能而非本创作技能。

## Workflow（每次调用按序执行）
1. **解析需求**：组件类型、风格方向、场景（强调?静谧?科技?）、目标栈。
2. **检索技法**：**实际运行** `galaxy-search.sh [CATEGORY] KEYWORD...`（或 `--tags CATEGORY`/`--categories`），用其输出定位候选文件与技法条目；同时读 `techniques.md` 对应章节。不要只看脚本接口——必须跑一遍。
3. **设计组合**：选 2–4 个技法，一句话说明组合逻辑（如"1.1 填充反转 × 5.1 图标位移 × 9.2 变量主题化"）。
4. **编写组件**：先以最小可运行 HTML/CSS（内联 `<style>`）验证视觉方案，≥2 技法、有 hover/active 态、内置 9.1 reduced-motion 与 9.2 自定义属性；按目标栈落地并保持组件边界自包含。读佐证文件校准细节（伪元素定位、时长、缓动）。
5. **移植**（按需）：React / Vue / Tailwind，见下方移植指南。
6. **自检**：过一遍质量清单再交付。

## Quick Reference
| 需要 | 打开 |
|---|---|
| 搜仓库灵感 | `galaxy-search.sh [分类] 关键词...`（脚本在技能目录，`$GALAXY_UI_LIB` 指向 galaxy 仓库） |
| 技法配方 | `techniques.md` 第 1–10 章 |
| 按钮 | techniques.md 1.1–1.6 |
| 卡片 | 2.1–2.3 |
| 加载器 | 3.1–3.4 |
| 开关/复选框 | 4.1–4.4 |
| 微交互 | 5.1–5.3 |
| 输入/表单 | 6.1–6.2 |
| 通知 | 7.1 |
| 通用视觉 | 8.1–8.4 |
| 无障碍/降级 | 9.1–9.2 |
| 组合范式 | 10.1–10.3 |

## Porting Guide（移植指南）
- **React**：结构改 JSX（`className` 替换 `class`）；`:checked` 对应受控 state → 条件类名或 `[aria-checked="true"]` 选择器（不要只设 aria-checked 期望 CSS 自动生效）；`<style>` 转 CSS module / styled-components 模板字符串；伪元素/动画原样保留。
- **Vue**：模板 + 通常可放入 `<style scoped>`；检查 scoped 选择器、keyframes、变量及 teleport/slotted 内容的作用域；`:checked ~` 改为 `v-model` + 类绑定（或保留原生 input 隐藏技巧）；入场动画可包 `<transition>` 接管 7.1。
- **Tailwind**：常用技法 utility 直译（hover:、transition、shadow、backdrop-blur、animate-pulse）；结构性技法（伪元素填充、::after 勾画、3D 面）优先用 `<style>` 兜底，`@apply` 仅助常见 utility 组合；CSS 变量用组件 token（如 `--galaxy-brand`、`--component-duration`）或应用主题，不要用 Tailwind 内部 `--tw-*`。
- **主题化**：优先把 9.2 的 `:root` 变量接到应用主题（如 MUI/Chakra theme tokens、CSS variables 文件），组件内不再出现魔法色值。

## Quality Checklist（质量清单，交付前逐项过）
- [ ] ≥2 个技法组合，非"套模板"
- [ ] 有 hover / active 交互态；hover/focus/active 状态切换通常 ≤300ms；加载/ shimmer/循环叙事动画按功能需要设定并说明原因
- [ ] `@media (prefers-reduced-motion: reduce)` 降级已内置
- [ ] 色值/时长走 CSS 自定义属性，无魔法数
- [ ] 语义元素、键盘可达、`:focus-visible` 焦点态不缺失
- [ ] 字体含系统回退栈；检查 `overflow` 避免伪元素/焦点环被裁切
- [ ] standalone 原型可独立运行；生产落地遵循宿主工程约定
- [ ] 佐证路径真实存在（写前 read 过）

## Common Mistakes
- 只贴一个技法 = 平庸；多技法组合才是 uiverse 级作品。
- 玻璃拟态/模糊叠空白背景 = 看不见效果。
- 忘记 reduced-motion（9.1）与主题变量（9.2）→ 直接不合格。
- 捏造佐证文件路径 → 必须 read 过再引用。
- 缓动只用 `ease` → 用 8.4 的曲线表。

