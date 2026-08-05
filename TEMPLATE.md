# Skill Agent App Template

这是一个把公开 Skill 包装成 Mosoo Agent App 的可复用模板。每个实例都复用同一套单页前端和 Worker，只替换 Skill 仓库、Skill 源文件和 Mosoo Agent 绑定。

## 一句话定位

一个极简、单页、GitHub 风格的 Composer：用户可以输入文字、上传文件或图片，页面把请求交给一个已发布的 Mosoo Agent；这个 Agent 的能力完全由目标 Skill 决定。

## 可复用的总 Prompt

```text
请把这个公开 Skill 包装成一个 Agent App。

产品边界：
- 前端是一个干净的单页 Composer，只负责收集文字、文件和图片，并展示 Agent 结果。
- 后端挂在 Mosoo 的已发布 Agent 上，通过 Mosoo Public Thread API 或部署注入的 Agent binding 请求。
- Agent 的能力、流程和输出以目标 Skill 为唯一事实来源，前端不要重新实现 Skill 逻辑。
- 不要加入额外的产品化模块、营销卡片、复杂导航、统计面板或自定义品牌风格。

前端页面：
- 保持 GitHub / Primer 风格：白底、灰色边框、蓝色链接、绿色主按钮、低密度布局。
- 页面保持单屏单页，核心只有一个 Composer。
- 顶部左侧显示目标仓库的 GitHub 图标和 `组织或作者 / 仓库名`，点击进入目标仓库。
- 顶部右侧显示 Mosoo 图标和 `Powered by Mosoo`，点击进入 https://mosoo.ai/。
- 页面中上部显示目标 Skill 仓库中的 Logo，作为页面唯一视觉中心。
- 标题、作者、仓库名、Logo、README 徽标和支持格式从目标 Skill 仓库自动读取；前端不要写死某个 Skill 的名称或资源。
- Composer 支持文字输入、多文件选择和图片选择；附件入口带附件图标。
- 输入框附近用一句话说明用户应该提交什么，以及这个 Skill 能做什么。
- Composer 下方紧贴显示目标仓库 README 中的徽标，不要保留大块空白。
- 不要重复显示仓库链接，不要重复显示 `open source` 或 `View source on GitHub`。
- 不要在页面上暴露 Mosoo API、Agent ID、Provider、Thread ID、内部错误码或后端字段名。

资源读取规则：
- 目标仓库 URL 只配置在 skill-app.config.json。
- 优先读取 GitHub Repository API 的仓库名、完整名称、默认分支和描述。
- 读取目标仓库 README.md：提取第一个 Logo 资源、README 中的 Shields 徽标和徽标链接。
- 若 README 没有 Logo，尝试 `docs/assets/logo.png`；若远程资源读取失败，使用可用的稳定 fallback，页面不能白屏。

Mosoo 约束：
- 使用最新 Mosoo CLI，并明确指向线上 Mosoo 服务。
- App、Agent、Skill、Environment、Provider Credential 必须属于同一业务边界，不能复用无关 App 的资源。
- `.mosoo.toml` 使用通用的 `MOSOO_AGENT_URL` binding；更换 Agent 时不修改 Worker 前端。
- 文件和图片上传只能在服务端配置了 Mosoo Public API token 时启用；token 只能存在 Worker 环境变量，不能进入浏览器或公开仓库。
- 前端只显示用户可理解的错误提示。

工作流程：
- 先初始化并推送公开仓库。
- 先启动本地 Worker，展示本地效果并等待确认。
- 用户明确说部署后，才提交、推送和部署到 Mosoo。
- 部署后验证线上 commit、页面 HTTP 状态、动态仓库资源、Mosoo 链接和 Agent binding。
```

## 只需要替换的内容

### 1. `skill-app.config.json`

通常只需要替换 `repository`：

```json
{
  "repository": "https://github.com/example/another-skill",
  "agent": {
    "bindingEnv": "MOSOO_AGENT_URL"
  }
}
```

`ui.inputHint` 和 `ui.placeholder` 是可选覆盖项。没有填写时，页面会使用目标仓库的 description 和通用文案。

为了从目标仓库生成 Logo 和 README 徽标，运行：

```sh
npm run sync:skill -- https://github.com/example/another-skill
```

这个命令只更新 `skill-app.config.json`，不会改 Worker 前端代码。

### 2. Skill 源文件

把目标 Skill 放在仓库内，通常放在与当前实例同名的目录中，并确保其中包含 `SKILL.md` 和它需要的 supporting files。

### 3. Mosoo 资源绑定

只更新 `.mosoo.toml` 和 `mosoo.lock` 中的 Agent 名称与 ID。Worker 固定读取 `MOSOO_AGENT_URL`，所以页面代码不需要随 Skill 变化。

## 前端自动套用的资源

Worker 在页面请求时读取目标 GitHub 仓库：

- 仓库完整名称：顶部左侧链接文字
- README 标题或仓库名：页面标题和主标题
- Repository description：默认功能说明
- README 第一个 Logo：页面中上部视觉中心
- README 中的 Shields 徽标：页面底部徽标组
- GitHub 默认分支：拼接 Logo 和 README 的 raw URL

GitHub API 或 README 暂时不可用时，模板退回到 `skill-app.config.json` 和仓库 URL 推导出的 fallback，不阻断页面渲染。

## Mosoo 与应用的边界

```text
浏览器
  -> Cloudflare Worker /api/run
  -> Mosoo 已发布 Agent
  -> 目标 Skill 定义的能力
```

应用拥有 Composer、上传流程、页面状态和用户体验；Mosoo 拥有 Agent 执行、模型、Provider、工具和运行时。不要在 Worker 中复制一套 Agent runtime。

当前部署形态下，Mosoo 注入的 bound URL 适合文字请求。要支持文件/图片，需要服务端配置 `MOSOO_API_BASE`、`MOSOO_API_TOKEN`、`MOSOO_AGENT_ID` 和 `MOSOO_USER_ID`；这些值永远不能进入前端代码或公开仓库。

## 验收清单

- [ ] 本地页面先展示，用户确认后再部署
- [ ] 顶部只有一个目标仓库入口，显示 `owner / repo`
- [ ] 右上角有可点击的 `Powered by Mosoo` 和 Mosoo 图标
- [ ] Logo 来自目标 Skill 仓库，而不是前端写死
- [ ] README 徽标和支持格式来自目标仓库
- [ ] Composer 是页面唯一核心交互
- [ ] 页面没有重复链接、营销卡片或内部技术术语
- [ ] `node --check src/worker.js` 通过
- [ ] `git diff --check` 通过
- [ ] 线上部署后核对 source commit、HTTP 200、资源状态和 Agent binding
