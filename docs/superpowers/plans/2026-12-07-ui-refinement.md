# 自动投资机 UI 改进 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按设计文档修复 `client.js` 仪表盘的 20 项 UI 问题（信息架构、反馈、可访问性、信息呈现、工程卫生）。

**Architecture:** 单文件 React `createElement` + 内联 CSS 字符串，全部走 `--dsw-alias-*` 主题 token。所有行为改动由 `test/client-structure.test.js` 锁定；该文件的 fake React 需先补齐 lazy initializer 支持。

**Tech Stack:** React (createElement only, no JSX)、原生 CSS、`node --test`。

**Spec:** `docs/superpowers/specs/2026-12-07-ui-refinement-design.md`

## Global Constraints

- hook 数量与顺序在 loading / error / loaded 三分支必须一致（`test('hook count identical…')` 锁定）。
- 新增 `useState` / `useRef` / `useEffect` 一律放在函数组件顶部、任何 early return 之前。
- 品牌填充文字用 `var(--dsw-alias-label-primary-foreground)`，禁止裸 `#fff`。
- 数字列右对齐；4 持仓 + 2 交易共 6 个 `th.num`。
- 正文仅中文（D4），`t(zh,en)` 只用于 slot 标签。
- 不改服务端 API；`lib/service.js` 的 `chartModel` 不动。
- 测试命令：`node --test "test/*.test.js"`（package.json 的 `npm test`）。

## Review Focus

1. **hook 顺序回归** — 任一 early return 前漏加 hook → 整页黑屏。归属 Task 2/3/6；由既有 `hook count identical…` 测试覆盖，每轮必跑。
2. **三个渲染分支各自都要能渲染** — loading / error / loaded 新增的节点（重试按钮、通知、操作行）不能只在其中一支存在。归属 Task 3/6；由 `hook count identical…` + 新增的 error-frame 测试覆盖。
3. **fakeState 注入点漂移** — 改 `useState` 初始化方式会让 fake React 找不到数据槽，导致所有数据测试静默变空。归属 Task 0；由 `fakeAssigned` 条件改动 + 既有数据测试覆盖。
4. **数字格式化外溢** — 千分位/符号改动会波及因子、健康度等已断言的字符串。归属 Task 1；由更新后的因子/健康度断言覆盖。
5. **图表刻度在窄屏的可读性** — HTML 覆盖层定位错误会与折线重叠或被裁切。归属 Task 5；由新增的刻度定位断言覆盖。

---

### Task 0: 测试基座 — fake React 支持 lazy initializer

**Files:**
- Modify: `test/client-structure.test.js:36-45`

**Interfaces:**
- Produces: fake `useState` 在初始值为函数时求值一次，且当**求值结果为 null** 时注入 `fakeState`（替代原 `init === null` 判定）。

- [ ] **Step 1: 写失败测试**

在 `client-structure.test.js` 末尾新增：

```js
test('fake React resolves lazy useState initializers like real React', async () => {
  const api = await loadClient(fakeState);
  const reg = applyAndCapture(api);
  const tree = renderPage(reg);
  const text = JSON.stringify(tree);
  assert.ok(text.includes('自动投资机 · 黄金'), 'lazy-resolved state still renders data');
  assert.ok(text.includes('AU9999'), 'fakeState injected through a function initializer');
});
```

- [ ] **Step 2: 跑测试确认通过**

Run: `node --test test/client-structure.test.js`
Expected: PASS（当前 `init === null` 分支下 `useState(null)` 仍生效）——本步证明测试本身有效。

- [ ] **Step 3: 改 fake 的注入条件，让生产代码可用 lazy initializer**

把 `if (init === null && fakeState !== undefined && !fakeAssigned)` 改为
`if (v === null && fakeState !== undefined && !fakeAssigned)`（`v` 已是求值结果）。

- [ ] **Step 4: 跑测试确认仍全绿**

Run: `node --test test/client-structure.test.js`
Expected: PASS

---

### Task 1: 格式化助手 — 千分位 / 显式符号 / 紧凑时间 / 分页窗口

**Files:**
- Modify: `client.js:14-53`（helpers 区）
- Test: `test/client-structure.test.js`

**Interfaces:**
- Produces:
  - `fmt(v, d=2)` → 带千分位的 `'100,848.32'`，非有限值 `'--'`
  - `signed(v, d=2)` → 正数带 `+`，负数原样，零 `'0.00'`，非有限值 `'--'`
  - `fmtWhen(ts)` → `'MM-DD HH:mm'`
  - `pageWindow(list, pageFromEnd=0, size=10)` → `{ items, canOlder, canNewer, label }`，
    `label` 形如 `'2/3'`，**最新页为 `pages/pages`**（与 `pageItem` 的 ‹=更旧 语义一致）

- [ ] **Step 1: 写失败测试**

```js
test('formatting helpers group thousands, sign P&L and window history pages', async () => {
  const api = await loadClient();
  const { fmt, signed, fmtWhen, pageWindow } = api;
  assert.equal(fmt(100848.32), '100,848.32');
  assert.equal(fmt('x'), '--');
  assert.equal(signed(12.52), '+12.52');
  assert.equal(signed(-3.1), '-3.10');
  assert.equal(signed(0), '0.00');
  assert.match(fmtWhen(Date.UTC(2026, 11, 7, 7, 5)), /^\d{2}-\d{2} \d{2}:\d{2}$/);
  const w = pageWindow([1,2,3,4,5,6,7,8,9,10,11,12], 0, 10);
  assert.deepEqual(w.items, [3,4,5,6,7,8,9,10,11,12], 'newest page holds the last 10');
  assert.equal(w.label, '2/2');
  assert.equal(w.canOlder, true);
  assert.equal(w.canNewer, false);
  const older = pageWindow([1,2,3,4,5,6,7,8,9,10,11,12], 1, 10);
  assert.deepEqual(older.items, [1,2], 'older page holds the remainder');
  assert.equal(older.label, '1/2');
  assert.equal(older.canOlder, false);
  assert.equal(older.canNewer, true);
});
```

同时把 `api` 返回对象补上 `fmt, signed, fmtWhen, pageWindow`（与现有 `pageItem` 并列）。

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/client-structure.test.js`
Expected: FAIL — `fmt is not a function` / `pageWindow is not a function`

- [ ] **Step 3: 实现四个助手并导出**

在 `client.js` helpers 区实现；`fmt` 内部对整数部分做 `\B(?=(\d{3})+(?!\d))` 分组；
`pageWindow` 按 `page` 从末尾切片。`return { …, fmt, signed, fmtWhen, pageWindow }`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test test/client-structure.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add client.js test/client-structure.test.js
git commit -m "feat(ui): add grouped/signed number and history-window helpers"
```

---

### Task 2: 操作上移 + 引擎状态卡 + 页脚说明

**Files:**
- Modify: `client.js`（header / note builders / 渲染树 / `.ai-foot`、`.ai-actions`、`.ai-status-*` CSS）
- Test: `test/client-structure.test.js`

**Interfaces:**
- Consumes: `signed`、`pageWindow`（Task 1）
- Produces: header 右列含 `.ai-pills` + `.ai-actions` + `.ai-notice`；`fxNote`/`benchNote`/`factorNote`/`healthNote` 收敛为单个 `statusCard`；原「操作」卡改为 `.ai-foot` 页脚说明。

- [ ] **Step 1: 写失败测试**

```js
test('primary actions sit in the header and the four prose notes become one status card', async () => {
  const api = await loadClient(fakeState);
  const tree = renderPage(applyAndCapture(api));
  const text = JSON.stringify(tree);

  // 1) 操作按钮与状态 pill 同处 header（顺序：标题 → pill → 按钮）
  const head = findTree(tree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-head'))[0];
  assert.ok(head, 'header rendered');
  const headText = JSON.stringify(head);
  assert.ok(headText.includes('立即分析'), 'run action lives in the header');
  assert.ok(headText.includes('立即复盘'), 'reflect action lives in the header');
  assert.ok(headText.includes('暂停自动循环'), 'pause action lives in the header');
  assert.ok(!headText.includes('下单由策略引擎'), 'disclaimer stays out of the header');

  // 2) 单一「引擎状态」卡取代 4 行长文
  assert.ok(text.includes('引擎状态'), 'one status card');
  for (const gone of ['宏观因子：', '运行健康（近', '买入持有基准：', '折人民币按汇率']) {
    assert.ok(!text.includes(gone), `prose line removed: ${gone}`);
  }

  // 3) 免责说明降为页脚，不再有「操作」卡
  assert.ok(text.includes('下单由策略引擎自动执行'), 'disclaimer still present as footer');
  const cardTitles = findTree(tree, n => typeof n.type === 'function' && n.props?.title)
    .map(n => n.props.title);
  assert.ok(!cardTitles.includes('操作'), 'no standalone 操作 card');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/client-structure.test.js`
Expected: FAIL — `run action lives in the header`

- [ ] **Step 3: 实现**

- header 右列 = `.ai-pills` + `.ai-actions`（3 按钮）+ `.ai-notice`。
- 用 `statusCard` 替换 4 个 note 变量（结构见设计文档 §4.2），渲染位置移到 KPI 之后。
- 删除 `card('brand','操作',…)`，改为 `.ai-foot` 说明行。
- 新增 CSS：`.ai-actions`、`.ai-notice`、`.ai-status-grid`、`.ai-status-cell`、`.ai-foot`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test test/client-structure.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add client.js test/client-structure.test.js
git commit -m "feat(ui): lift primary actions into the header, fold prose notes into one status card"
```

---

### Task 3: 反馈三态 — 通知分级 / busy 文案 / 重试

**Files:**
- Modify: `client.js`（`act`、`watchlistMutate`、notice 渲染、错误帧、`reloadTick` hook）
- Test: `test/client-structure.test.js`

**Interfaces:**
- Produces: `notice` 形如 `{ kind: 'ok'|'err', text }`；新增 `reloadTick` state（位于所有 early return 之前）；`retry()` 递增 `reloadTick` 并清空 `error`。

- [ ] **Step 1: 写失败测试**

```js
test('action feedback distinguishes success from failure and announces itself', async () => {
  const api = await loadClient(fakeState);
  const tree = renderPage(applyAndCapture(api));
  const styleText = (findTree(tree, n => n.type === 'style')[0]?.children ?? []).join('');
  assert.ok(/\.ai-notice\.ok[^}]*--dsw-alias-state-success-primary/.test(styleText), 'ok notice uses success token');
  assert.ok(/\.ai-notice\.err[^}]*--dsw-alias-state-error-primary/.test(styleText), 'err notice uses error token');
  assert.ok(styleText.includes('aria-live'), 'notice is announced to screen readers');

  // busy 文案：按钮在 busy 时给出进行中标签（直接读组件源码里的三元）
  const src = await import('node:fs').then(m => m.readFileSync('client.js', 'utf8'));
  assert.ok(src.includes('分析中…'), 'busy label for run');
  assert.ok(src.includes('复盘中…'), 'busy label for reflect');
  assert.ok(src.includes('处理中…'), 'busy label for pause/resume');
});

test('error frame offers a retry that re-fetches without changing hook count', async () => {
  const api = await loadClient(fakeState);
  const reg = applyAndCapture(api);
  const tree = renderPage(reg);
  const text = JSON.stringify(tree);
  assert.ok(text.includes('加载失败'), 'error copy present');
  assert.ok(text.includes('重试'), 'retry button present');
  assert.ok(!/state http/.test(text), 'raw http status not shown to users');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/client-structure.test.js`
Expected: FAIL — `ok notice uses success token`

- [ ] **Step 3: 实现**

- `const [notice, setNotice] = useState(null)` 语义改为对象；`useEffect` 6 秒后自动清空。
- `act()` / `watchlistMutate()` 成功设 `{kind:'ok'}`，失败设 `{kind:'err'}`；
  成功后的 `reload()` 单独 `try/catch`，失败不覆盖成功提示。
- 按钮文案三元替换；错误帧加「重试」按钮调 `retry()`。
- 新增 `const [reloadTick, setReloadTick] = useState(0)` 于顶部，effect 依赖数组加入 `reloadTick`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test test/client-structure.test.js`
Expected: PASS（尤其 `hook count identical…` 必须仍绿）

- [ ] **Step 5: Commit**

```bash
git add client.js test/client-structure.test.js
git commit -m "feat(ui): separate success/error feedback, add busy labels and retry"
```

---

### Task 4: 可访问性 — 焦点环 / aria / 触控目标

**Files:**
- Modify: `client.js`（CSS + 按钮/tab/th/input 属性）
- Test: `test/client-structure.test.js`

**Interfaces:**
- Produces: `.ai-btn`、`.ai-tab`、`.pg-btn`、`.ai-chip-x` 均有 `:focus-visible { outline: 2px solid …; outline-offset: 2px; }`；分页按钮 `aria-label="上一条"/"下一条"` 且 ≥32×28；`th` 带 `scope="col"`；输入框 `aria-label`。

- [ ] **Step 1: 写失败测试**

```js
test('interactive controls are reachable by keyboard and screen reader', async () => {
  const api = await loadClient(fakeState);
  const tree = renderPage(applyAndCapture(api));
  const styleText = (findTree(tree, n => n.type === 'style')[0]?.children ?? []).join('');
  for (const sel of ['.ai-btn', '.ai-tab', '.ai-pager .pg-btn', '.ai-chip-x']) {
    const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^}]*:focus-visible');
    assert.ok(re.test(styleText), `${sel} has a focus-visible ring`);
  }

  const pagers = findTree(tree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-pager'));
  for (const pg of pagers) {
    const btns = pg.children.filter(c => c?.type === 'button');
    assert.equal(btns[0].props['aria-label'], '上一条', 'older button labelled');
    assert.equal(btns[2].props['aria-label'], '下一条', 'newer button labelled');
  }

  const ths = findTree(tree, n => n.type === 'th');
  assert.ok(ths.every(th => th.props.scope === 'col'), 'every header cell is scoped');

  const inputs = findTree(tree, n => n.type === 'input');
  assert.ok(inputs.every(i => typeof i.props['aria-label'] === 'string'), 'inputs labelled');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/client-structure.test.js`
Expected: FAIL — `.ai-btn has a focus-visible ring`

- [ ] **Step 3: 实现** — CSS 焦点环、`aria-label`、`scope="col"`、分页按钮尺寸 32×28。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test test/client-structure.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add client.js test/client-structure.test.js
git commit -m "feat(ui): focus-visible rings, aria labels and scoped table headers"
```

---

### Task 5: 走势图 v2 — 响应式 + HTML 刻度层

**Files:**
- Modify: `client.js:300-343`（`Sparkline`）、CSS `.ai-chart`/`.ai-axis`
- Test: `test/client-structure.test.js`

**Interfaces:**
- Produces: `Sparkline` 渲染 `.ai-chart-wrap > (svg.ai-chart + div.ai-axis)`；SVG 内**无** `<text>`；`.ai-chart { width:100%; height:auto }`。

- [ ] **Step 1: 写失败测试**

```js
test('sparkline keeps axis labels readable by moving them out of the scaled SVG', async () => {
  const api = await loadClient(fakeState);
  const tree = renderPage(applyAndCapture(api));
  const styleText = (findTree(tree, n => n.type === 'style')[0]?.children ?? []).join('');
  assert.ok(/\.ai-chart \{[^}]*height:\s*auto/.test(styleText), 'chart scales with width, no letterbox');

  const svg = findTree(tree, n => n.type === 'svg')[0];
  assert.ok(svg, 'svg rendered');
  const texts = findTree(svg, n => n.type === 'text');
  assert.equal(texts.length, 0, 'no <text> inside the scaling SVG');

  const axis = findTree(tree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-axis'))[0];
  assert.ok(axis, 'HTML axis layer rendered');
  const labels = findTree(axis, n => n.type === 'span').map(s => (s.children ?? []).join(''));
  assert.ok(labels.length >= 5, 'three price ticks plus two time stamps');
  assert.ok(labels.some(l => /^\d{2}-\d{2} \d{2}:\d{2}$/.test(l)), 'time stamps rendered');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/client-structure.test.js`
Expected: FAIL — `chart scales with width, no letterbox`

- [ ] **Step 3: 实现** — 见设计文档 §4.3：`padX=66`（左侧价格槽）、`padY=26`、网格线在 20/50/80%、HTML 覆盖层绝对定位。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test test/client-structure.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add client.js test/client-structure.test.js
git commit -m "feat(ui): responsive sparkline with an unscaled HTML axis layer"
```

---

### Task 6: 表格横向滚动 + 交易/资讯翻页

**Files:**
- Modify: `client.js`（`table()`、`trades`/`news` 构建、`.ai-table-scroll` CSS）
- Test: `test/client-structure.test.js`

**Interfaces:**
- Consumes: `pageWindow`（Task 1）
- Produces: `table()` 输出外包 `div.ai-table-scroll`；新增 `tradeIdx`/`newsIdx` state（顶部）；两张卡右槽显示 `最近 N 笔/条` 并在 `N > size` 时渲染 `pager`。

- [ ] **Step 1: 写失败测试**

```js
test('tables scroll horizontally and history cards page like the rest', async () => {
  const many = Array.from({ length: 17 }, (_, i) => ({
    ts: Date.now() - i * 60000, side: i % 2 ? 'buy' : 'sell',
    symbol: 'AU9999', price: 870, rmb: 1000,
  }));
  const news = Array.from({ length: 17 }, (_, i) => ({
    title: `新闻${i}`, url: 'http://x', source: 's', ts: Date.now() - i * 60000, tsEstimated: false,
  }));
  const api = await loadClient({ ...fakeState, trades: many, news });
  const tree = renderPage(applyAndCapture(api));
  const text = JSON.stringify(tree);

  const scrolls = findTree(tree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-table-scroll'));
  assert.ok(scrolls.length >= 2, 'both tables wrapped for horizontal scroll');

  const pgLabels = findTree(tree, n => n.type === 'span'
    && String(n.props?.className ?? '').includes('pg-label'))
    .map(s => (s.children ?? []).join(''));
  assert.ok(pgLabels.includes('2/2'), 'trades paged');
  assert.ok(pgLabels.includes('3/3'), 'news paged');

  assert.ok(text.includes('最近 17 笔'), 'trade count states the loaded window');
  assert.ok(text.includes('最近 17 条'), 'news count states the loaded window');
  assert.ok(!text.includes('共 17 笔'), 'no misleading total');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/client-structure.test.js`
Expected: FAIL — `both tables wrapped for horizontal scroll`

- [ ] **Step 3: 实现** — `table()` 外包滚动容器；`tradeIdx`/`newsIdx` 加入顶部 hooks；
`trades`/`news` 改为 `pageWindow(...).items`；右槽文案改「最近 N 笔/条」。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test test/client-structure.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add client.js test/client-structure.test.js
git commit -m "feat(ui): scrollable tables and paging for trades and news"
```

---

### Task 7: 文案人话化 + 强调色收敛 + 层级/字号

**Files:**
- Modify: `client.js`（信号参数、健康度、因子、错误文案、accent、字号）
- Test: `test/client-structure.test.js`（更新既有断言）

**Interfaces:**
- Produces: 信号 `fast 5 / slow 20`；`K线 13/52`；`-0.08%`；warn 色 `过期`；
  结构卡 accent 只用 `brand`/`grey`（`.ai-acc-amber`/`.ai-acc-red` 删除）；
  `.ai-title` 18px、`.ai-kpi.hero .v` 26px；`.ai-chip` 11.5px、`.ai-note` 12px。

- [ ] **Step 1: 更新既有断言（先改测试，确认失败）**

- `assert.ok(text.includes('宏观因子：'))` → `assert.ok(text.includes('宏观因子'))`
- `assert.ok(text.includes('-8bp'))` → `assert.ok(text.includes('-0.08%'))`
- `assert.ok(text.includes('bars 13/52'))` → `assert.ok(text.includes('K线 13/52'))`
- stale 测试 `assert.ok(text.includes('【过期】'))` → `assert.ok(text.includes('过期'))`
- 新增：

```js
test('strategy params and status copy read as plain language', async () => {
  const api = await loadClient(fakeState);
  const text = JSON.stringify(renderPage(applyAndCapture(api)));
  assert.ok(text.includes('fast 5 / slow 20'), 'signal params de-JSONed');
  assert.ok(!text.includes('{"fast"'), 'no raw JSON in the UI');
  const styleText = (findTree(renderPage(applyAndCapture(api)), n => n.type === 'style')[0]?.children ?? []).join('');
  assert.ok(!styleText.includes('.ai-acc-amber'), 'warn accent no longer used as decoration');
  assert.ok(!styleText.includes('.ai-acc-red'), 'error accent no longer used as decoration');
  assert.ok(/\.ai-kpi\.hero \.v[^}]*font-size:\s*26px/.test(styleText), 'total assets is the hero figure');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/client-structure.test.js`
Expected: FAIL — `signal params de-JSONed`

- [ ] **Step 3: 实现** — 按设计文档 §5 替换表与 §3 原则 1/3。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test test/client-structure.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add client.js test/client-structure.test.js
git commit -m "feat(ui): plain-language copy, single accent, tightened type scale"
```

---

### Task 8: 工程卫生 — 死代码 / style 注入 / 产品切换缓存 / Strip 标签

**Files:**
- Modify: `client.js`（删除 `Metric`/`Chart`、`AutoInvestorPage` 的 `<style>`、`stateCache`、`Strip`）
- Test: `test/client-structure.test.js`

**Interfaces:**
- Produces: 模块级 `stateCache = new Map()`；`useState(() => stateCache.get(productId) ?? null)`；
  Strip 每项渲染 `<name> 累计 <signed(totalPnl)>`。

- [ ] **Step 1: 写失败测试**

```js
test('dead components are gone, product switches paint from cache, strip labels its number', async () => {
  const src = await import('node:fs').then(m => m.readFileSync('client.js', 'utf8'));
  assert.ok(!/function Metric\(/.test(src), 'Metric removed');
  assert.ok(!/function Chart\(/.test(src), 'Chart removed');
  assert.ok(!/ai-metric/.test(src), 'no orphan metric CSS');
  assert.ok(src.includes('stateCache'), 'per-product state cache exists');

  const api = await loadClient(fakeState);
  const reg = applyAndCapture(api);
  const strip = reg['auto-investor-strip'].Component;
  const tree = strip();
  const text = JSON.stringify(tree);
  assert.ok(text.includes('累计'), 'strip states which P&L it shows');
  assert.ok(/\+\d/.test(text), 'strip P&L carries an explicit sign');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/client-structure.test.js`
Expected: FAIL — `Metric removed`

- [ ] **Step 3: 实现**

- 删除 `Metric`、`Chart` 及 `.ai-mono`、`.ai-metric` 相关残留。
- `AutoInvestorPage` 移除 `<style>`（dashboard 与 strip 各自注入，避免同页重复）。
- 模块级 `stateCache`；`useState(() => stateCache.get(productId) ?? null)`；
  effect 内成功取数后 `stateCache.set(productId, s)`。
- Strip 文案改 `<name> 累计 <signed(...)>`，`title` 注明币种。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test test/client-structure.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add client.js test/client-structure.test.js
git commit -m "chore(ui): drop dead components, cache product state, label the strip"
```

---

### Task 9: 全量验证

- [ ] **Step 1: 跑完整测试套件**

Run: `npm test`
Expected: 全绿，0 failures

- [ ] **Step 2: 复查关键不变量**

- `hook count identical across loaded / loading / error frames` 通过
- `theme: brand-fill surfaces use the foreground token, never bare #fff` 通过
- `table headers align with their data columns` 通过（6 个 `th.num`）

- [ ] **Step 3: 汇报**

列出所有改动文件、跑过的命令与实际输出、以及任何未覆盖的项。
