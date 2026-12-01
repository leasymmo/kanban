# Galaxy UI Components Skill

一个面向 Agent 的前端 UI 创作技能：把 [Uiverse.io Galaxy](https://github.com/uiverse-io/galaxy) 中 3,800+ 个纯 HTML/CSS 组件沉淀成可检索的视觉技法库，帮助 Agent 从零组合出漂亮、有趣且可交付的 UI 组件。

## 能做什么

当需求涉及以下内容时，技能会被自动触发：

- Button / Card / Loader / Spinner
- Toggle / Checkbox / Radio
- Input / Form / Tooltip / Notification
- Hover、点击反馈、渐变、玻璃拟态、拟态、3D、微交互
- “做一个好看的按钮”“让这个 UI 更精致”“设计一个有趣的 loading 动画”等请求

它不是简单复制组件，而是遵循 **检索 → 阅读技法 → 组合创作 → 移植 → 自检** 的流程：

1. 解析组件类型、视觉方向、使用场景和目标技术栈。
2. 实际运行 `galaxy-search.sh`，从 Galaxy 中检索相关分类/标签。
3. 阅读 `techniques.md` 对应章节，并读取真实佐证文件校准细节。
4. 组合至少两个技法，解释组合逻辑后再编写组件。
5. 先用纯 HTML/CSS 验证视觉方案，再按目标栈移植。
6. 交付前检查 reduced motion、主题变量、键盘可达、焦点态、响应式和溢出裁切。

## 安装

### Agent 技能目录

```bash
mkdir -p ~/.agents/skills/galaxy-ui-components
cp SKILL.md techniques.md galaxy-search.sh ~/.agents/skills/galaxy-ui-components/
chmod +x ~/.agents/skills/galaxy-ui-components/galaxy-search.sh
```

安装后重启 Agent 会话，或刷新技能目录，使 `galaxy-ui-components` 出现在可用技能列表中。

### 其他 Agent 环境

本仓库遵循标准 Agent Skills 结构：

```text
galaxy-ui-components/
├── SKILL.md             # 触发条件、工作流、移植指南、质量清单
├── techniques.md        # 10 大类、32 个 CSS 技法与真实佐证路径
├── galaxy-search.sh     # Galaxy 分类/标签/关键词搜索工具
└── README.md            # 本使用说明
```

将整个目录复制到目标 Agent 的 skills 目录即可。`SKILL.md` 的 YAML frontmatter 是技能发现和自动触发的入口。

## 搜索工具

脚本默认使用本机 Galaxy 镜像路径：

```text
/Users/jason/Documents/Dev/Codes/OpenSource/galaxy
```

换机器或使用其他 checkout 时设置 `GALAXY_UI_LIB`：

```bash
export GALAXY_UI_LIB=/path/to/uiverse-galaxy
```

支持以下用法：

```bash
# 按分类 + 多个关键词（关键词为不区分大小写的 AND 匹配）
./galaxy-search.sh Buttons neumorphism hover

# 跨全部分类搜索
./galaxy-search.sh glassmorphism
./galaxy-search.sh loader skeleton

# 查看 11 个分类的文件数量
./galaxy-search.sh --categories

# 查看某分类的标签排行榜
./galaxy-search.sh --tags Toggle-switches
```

`galaxy-search.sh` 支持 CSS 注释和 HTML 注释两种 Uiverse metadata 格式，并且对空分类目录、空搜索结果和不存在的 Galaxy 路径做了安全处理。

## 技法库导航

| 类型 | 章节 |
|---|---:|
| Buttons | 1.1–1.6 |
| Cards | 2.1–2.3 |
| Loaders | 3.1–3.4 |
| Switches / Checkboxes | 4.1–4.4 |
| Micro-interactions | 5.1–5.3 |
| Inputs / Forms | 6.1–6.2 |
| Notifications | 7.1 |
| General visual techniques | 8.1–8.4 |
| Accessibility / theming | 9.1–9.2 |
| Composition patterns | 10.1–10.3 |

## 质量底线

新组件交付前应满足：

- 至少组合两个技法，而不是机械套用单一模板。
- hover/focus/active 等交互状态清晰；普通状态切换通常不超过 300ms，加载和循环动画按功能需要设定。
- 含动画组件提供 `@media (prefers-reduced-motion: reduce)` 降级。
- 色值、圆角、时长等主题参数使用 CSS custom properties。
- 使用语义 HTML，键盘可达，并提供 `:focus-visible` 焦点态。
- 检查 `overflow`，避免伪元素或焦点环被裁切。
- 引用 Galaxy 文件前先读取并确认路径真实存在。
- 适配 React / Vue / Tailwind 时遵循宿主工程约定，不强行把生产代码限制成单文件 HTML。

## 设计来源与许可

技法和佐证示例来自 [Uiverse.io Galaxy](https://github.com/uiverse-io/galaxy)。该来源仓库声明 UI 元素采用 MIT License；具体组件的作者署名和来源注释应在实际使用时保留，并按原项目许可要求使用。

本技能文档、搜索脚本和整理后的技法说明以 MIT License 发布，详见 `LICENSE`。

## 维护说明

- `SKILL.md` 保持精简，只放触发条件和执行入口。
- 较重的参考资料放在 `techniques.md`，避免每次触发都加载过多流程叙述。
- Galaxy 是平台自动同步的镜像；新增或变更组件应通过 Uiverse.io 平台产生，不直接向来源镜像提交修改。
- 修改技能后，用 `bash -n galaxy-search.sh` 和至少一组真实 Galaxy 搜索命令回归。

## License

MIT License. See [`LICENSE`](LICENSE).

## Credits

- UI source/archive: [Uiverse.io Galaxy](https://github.com/uiverse-io/galaxy)
- Skill organization: `wujiezero/galaxy-design-skill`
