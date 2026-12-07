import test from 'node:test';
import assert from 'node:assert/strict';

// Client-module smoke test: load client.js with a stubbed module loader and
// React, capture the components registered into slots, and render the single
// auto-investor page (product switcher + selected dashboard).

// Stateful hook store: persists across re-renders of one loadClient instance
// (so pager interactions can be clicked and re-rendered), reset per loadClient.
let hookState = [];
let hookIdx = 0;
let fakeAssigned = false;
const beginRender = () => { hookIdx = 0; };

function loadClient(fakeState = undefined) {
  let captured = null;
  globalThis.window = { __ModuleLoader__: { load(mod) { captured = mod; } } };
  hookState = [];
  hookIdx = 0;
  fakeAssigned = false;
  return import(`../client.js?t=${Date.now()}-${Math.random()}`).then(() => {
    // Mimic real React: children live on props.children (elements never carry
    // a top-level children field). findTree reads the mirrored top-level copy.
    const makeEl = (type, props, ...children) => ({
      type,
      props: { ...(props ?? {}), children },
      children,
    });
    const React = {
      createElement: makeEl,
      useState: (init) => {
        const i = hookIdx++;
        if (!(i in hookState)) {
          let v = typeof init === 'function' ? init() : init;
          // only the dashboard's first null-valued data slot receives the fake
          // state. Match on the RESOLVED value so production code may use a
          // lazy initializer (`useState(() => cache.get(id) ?? null)`) exactly
          // as real React does; `init === null` alone would never fire for it.
          if (v === null && fakeState !== undefined && !fakeAssigned) {
            fakeAssigned = true;
            v = fakeState;
          }
          hookState[i] = v;
        }
        return [hookState[i], (nv) => {
          hookState[i] = typeof nv === 'function' ? nv(hookState[i]) : nv;
        }];
      },
      // Count every hook type: an effect/ref placed after an early return
      // would crash production just like a state hook would.
      useEffect: () => { hookIdx += 1; },
      useRef: (init) => { hookIdx += 1; return { current: init }; },
      Fragment: 'Fragment',
    };
    const requireStub = (name) => {
      assert.equal(name, 'react');
      return React;
    };
    return captured.factory(requireStub);
  });
}

const fakeState = {
  product: { id: 'gold', name: '黄金', currency: 'CNY', unit: 'gram', kind: 'single' },
  quote: { price: 875.35, buy: 877.85, sell: 872.85 },
  quoteTs: 1,
  paused: false,
  tradingNow: true,
  snapshot: {
    currency: 'CNY',
    cash: 98800,
    positions: [{ symbol: 'AU9999', qty: 2.34, costAvg: 870, price: 875.35, value: 2048.32, pnl: 12.52, today: 3.2 }],
    positionsValue: 2048.32,
    totalValue: 100848.32,
    invested: 2035.8,
    realizedPnl: 0,
    holdingPnl: 12.52,
    todayPnl: 3.2,
    totalPnl: 12.52,
  },
  versions: [{
    id: 1,
    createdAt: 1,
    strategy: {
      signals: [{ id: 'trend', params: { fast: 5, slow: 20 }, weight: 1.2 }],
      risk: { stopLossPct: -3, takeProfitPct: 6, perTrade: 5000 },
    },
  }],
  currentVersion: {
    id: 1,
    createdAt: 1,
    critique: '入场过早，需等待趋势确认',
    strategy: {
      signals: [{ id: 'trend', params: { fast: 5, slow: 20 }, weight: 1.2 }],
      risk: { stopLossPct: -3, takeProfitPct: 6, perTrade: 5000 },
    },
  },
  trades: [{ ts: 1, side: 'buy', symbol: 'AU9999', price: 870, rmb: 2035.8 }],
  news: [{ title: '央行增持黄金', url: 'http://x', source: '央行新闻发布', ts: Date.now(), tsEstimated: false }],
  reflections: [{ ts: 1, trigger: 'manual', critique: '减少交易频率', versionCreated: true }],
  series: [{ ts: 1, price: 870 }, { ts: 2, price: 875 }],
  chartSymbol: 'AU9999',
  fx: null,
  llm: { provider: 'deepseek-account', model: 'deepseek-flash' },
  ingest: null,
};

/** A stock product state with an editable watchlist and named trades. */
const fakeStockState = {
  ...fakeState,
  product: { id: 'hk', name: '港股', currency: 'HKD', unit: 'share', kind: 'multi' },
  snapshot: {
    ...fakeState.snapshot,
    currency: 'HKD',
    positions: [{ symbol: 'hk09988', qty: 100, costAvg: 105, price: 108, value: 10800, pnl: 300, today: 120 }],
    positionsValue: 10800,
  },
  watchlist: [
    { symbol: 'hk00700', name: '腾讯控股', lot: 100 },
    { symbol: 'hk09988', name: '阿里巴巴', lot: 100 },
  ],
  chartSymbol: 'hk00700',
  trades: [{ ts: 1, side: 'buy', symbol: 'hk09988', name: '阿里巴巴', price: 105, rmb: 10500 }],
};

function applyAndCapture(api) {
  const registered = {};
  const ctx = {
    effect(fn) { fn(); return () => {}; },
    get: () => undefined,
    slots: {
      inject(key, cb) { cb(); return () => {}; },
      register(reg, Component) { registered[reg.id] = { reg, Component }; return () => {}; },
    },
  };
  api.apply(ctx);
  return registered;
}

function findTree(node, pred, out = []) {
  if (node == null || typeof node === 'string') return out;
  if (Array.isArray(node)) { for (const c of node) findTree(c, pred, out); return out; }
  if (pred(node)) out.push(node);
  findTree(node.children, pred, out);
  return out;
}

/** Render the single page down to the selected product dashboard element. */
function renderPage(reg) {
  beginRender();
  const el = reg['auto-investor-dashboard'].Component();
  const dash = findTree(el, n => typeof n.type === 'function' && n.props?.productId)[0]
    ?? findTree(el, n => typeof n.type === 'function')[0];
  return dash.type(dash.props);
}

test('registers exactly one plugin page plus the composer strip', async () => {
  const api = await loadClient();
  assert.deepEqual(api.inject, ['slots', 'locale']);
  const reg = applyAndCapture(api);
  assert.ok(reg['auto-investor-dashboard'], 'single dashboard view registered');
  assert.ok(reg['auto-investor-strip'], 'composer strip registered');
  const viewIds = Object.keys(reg).filter(k => !k.endsWith('strip'));
  assert.equal(viewIds.length, 1, `only one conversation view (got ${viewIds.join(',')})`);
  assert.match(reg['auto-investor-dashboard'].reg.label(), /自动投资机/);
});

test('the page renders an in-page product switcher', async () => {
  const api = await loadClient(fakeState);
  const page = applyAndCapture(api)['auto-investor-dashboard'].Component();
  const text = JSON.stringify(page);
  for (const name of ['黄金', 'A股', '美股', '港股']) {
    assert.ok(text.includes(name), `switcher shows ${name}`);
  }
  const buttons = findTree(page, n => n.type === 'button');
  assert.ok(buttons.length >= 4, 'product buttons rendered');
});

test('the selected product dashboard renders data and controls', async () => {
  const api = await loadClient(fakeState);
  const reg = applyAndCapture(api);
  const tree = renderPage(reg);
  const text = JSON.stringify(tree);
  assert.ok(text.includes('自动投资机 · 黄金'), 'product name shown');
  assert.ok(text.includes('AU9999'), 'position shown');
  assert.ok(text.includes('trend'), 'signal shown');
  assert.ok(text.includes('央行增持黄金'), 'news shown');
  assert.ok(text.includes('deepseek-account/deepseek-flash'), 'model shown');
  assert.ok(text.includes('入场过早'), 'critique shown');
  const buttons = findTree(tree, n => n.type === 'button');
  const labels = buttons.map(b => (Array.isArray(b.children) ? b.children : [b.children]).filter(c => typeof c === 'string').join(''));
  assert.ok(labels.some(l => l.includes('立即分析')));
  assert.ok(labels.some(l => l.includes('立即复盘')));
  for (const banned of ['买入', '卖出', '活期转定期']) {
    assert.ok(!labels.some(l => l.includes(banned)), `no manual trade button: ${banned}`);
  }
});

test('macro factor summary renders with values and data dates', async () => {
  const state = {
    ...fakeState,
    factors: {
      realYield: { value: 2.05, delta5d: -0.08, asOf: '2026-11-06', stale: false },
      usdIndex: { value: 99.12, delta5d: -0.4, asOf: '2026-11-09', stale: false },
    },
  };
  const api = await loadClient(state);
  const text = JSON.stringify(renderPage(applyAndCapture(api)));
  assert.ok(text.includes('宏观因子'), 'factor summary rendered');
  assert.ok(text.includes('实际收益率 2.05%'), 'real yield value');
  assert.ok(text.includes('-0.08%'), '5-day change shown in percent, not basis points');
  assert.ok(text.includes('美元指数 99.12'), 'usd index value');
  assert.ok(!text.includes('【过期】'), 'fresh data not flagged');
});

test('stale factors are flagged in the summary', async () => {
  const state = {
    ...fakeState,
    factors: {
      realYield: { value: 2.05, delta5d: -0.08, asOf: '2026-10-01', stale: true },
      usdIndex: null,
      inflationExp: null,
    },
  };
  const api = await loadClient(state);
  const text = JSON.stringify(renderPage(applyAndCapture(api)));
  assert.ok(text.includes('过期'), 'stale marker shown');
  assert.ok(!text.includes('【过期】'), 'marker is a plain word, not bracketed jargon');
  assert.ok(text.includes('美元指数 数据不可用'), 'missing factor stated');
});

test('最新资讯 card lists news newest-first (dated before estimated)', async () => {
  const now = Date.now();
  const state = {
    ...fakeState,
    news: [
      { ts: now - 48 * 3600_000, title: '旧闻高分', score: 5, source: 'a', tsEstimated: false },
      { ts: now - 1 * 3600_000, title: '今天新闻', score: 2, source: 'b', tsEstimated: false },
      { ts: now, title: '估时新闻', score: 3, source: 'c', tsEstimated: true },
    ],
  };
  const api = await loadClient(state);
  const text = JSON.stringify(renderPage(applyAndCapture(api)));
  const iNew = text.indexOf('今天新闻');
  const iOld = text.indexOf('旧闻高分');
  const iEst = text.indexOf('估时新闻');
  assert.ok(iNew >= 0 && iOld >= 0 && iEst >= 0, 'all three rendered');
  assert.ok(iNew < iOld, `newer dated item first (new=${iNew}, old=${iOld})`);
  assert.ok(iOld < iEst, `estimated-ts item last (est=${iEst})`);
});

test('运行健康 line renders candidate rate, rejections and bars', async () => {
  const state = {
    ...fakeState,
    health: {
      cycles: 50,
      candidateRate: 0,
      rejections: { '标的不在候选或持仓中': 42, '非交易时段': 8 },
      signalCoverage: 0.45,
      bars: [{ symbol: 'usGOOGL', bars: 13 }],
      barsRequired: 52,
      llmErrorRate: 0,
    },
  };
  const api = await loadClient(state);
  const text = JSON.stringify(renderPage(applyAndCapture(api)));
  assert.ok(text.includes('运行健康'), 'health line rendered');
  assert.ok(text.includes('候选率 0%'), 'candidate rate shown');
  assert.ok(text.includes('标的不在候选或持仓中×42'), 'rejection breakdown shown');
  assert.ok(text.includes('信号覆盖 45%'), 'coverage shown');
  assert.ok(text.includes('K线 13/52'), 'bars vs requirement shown in plain language');
});

test('theme: brand-fill surfaces use the foreground token, never bare #fff', async () => {
  const api = await loadClient(fakeState);
  const reg = applyAndCapture(api);
  const tree = renderPage(reg);
  const styleNode = findTree(tree, n => n.type === 'style')[0];
  const css = (styleNode?.children ?? []).join('');
  assert.ok(css.includes('var(--dsw-alias-label-primary-foreground'), 'inverted text token used on brand fills');
  // The old bug: active tab / primary button hardcoded white text while the
  // dark-theme brand fill is light → white-on-white.
  assert.ok(!/\.ai-tab\.active[^}]*color:\s*#fff/.test(css), 'active tab must not hardcode #fff');
  assert.ok(!/\.ai-btn\.primary[^}]*color:\s*#fff;/.test(css), 'primary button must not hardcode #fff');
});

test('reflection record explains a failed run instead of showing a blank', async () => {
  const base = { ts: Date.now(), stats: {}, applied: {}, versionCreated: false };
  const state = {
    ...fakeState,
    reflections: [
      { ...base, trigger: 'health', llmFailed: true, failReason: 'llm-error', critique: null },
    ],
  };
  const api = await loadClient(state);
  const text = JSON.stringify(renderPage(applyAndCapture(api)));
  assert.ok(text.includes('健康诊断'), 'health trigger labeled correctly (was mislabeled 手动复盘)');
  assert.ok(text.includes('复盘未完成'), 'failed reflection explains itself');
  assert.ok(text.includes('LLM 调用失败'), 'failure reason shown');

  // Unparseable output gets its own wording; legacy entries a neutral note.
  const state2 = {
    ...fakeState,
    reflections: [{ ...base, trigger: 'periodic', llmFailed: true, failReason: 'llm-error', failDetail: 'connect ETIMEDOUT', critique: null }],
  };
  const text2 = JSON.stringify(renderPage(applyAndCapture(await loadClient(state2))));
  assert.ok(text2.includes('LLM 调用失败'), 'llm-error wording');
  assert.ok(text2.includes('connect ETIMEDOUT'), 'thrown error message rendered (R3)');

  const state2b = {
    ...fakeState,
    reflections: [{ ...base, trigger: 'periodic', llmFailed: true, failReason: 'unparseable', critique: null }],
  };
  const text2b = JSON.stringify(renderPage(applyAndCapture(await loadClient(state2b))));
  assert.ok(text2b.includes('LLM 输出不可解析'), 'unparseable wording');

  // A successful parse with an empty critique is NOT a failure.
  const state4 = {
    ...fakeState,
    reflections: [{ ...base, trigger: 'periodic', llmFailed: false, critique: '' }],
  };
  const text4 = JSON.stringify(renderPage(applyAndCapture(await loadClient(state4))));
  assert.ok(text4.includes('模型未给出评语'), 'empty critique on success explained');
  assert.ok(!text4.includes('历史记录'), 'not mislabeled as a legacy record');

  const state3 = {
    ...fakeState,
    reflections: [{ ...base, trigger: 'periodic', critique: null }], // pre-flag legacy entry
  };
  const text3 = JSON.stringify(renderPage(applyAndCapture(await loadClient(state3))));
  assert.ok(text3.includes('无结论（历史记录'), 'legacy blank gets a neutral explanation');
});

test('hook count identical across loaded / loading / error frames', async () => {
  // Regression: pager hooks placed AFTER the loading/error early returns made
  // the first (state=null) render run fewer hooks than the loaded render —
  // React throws "Rendered more hooks…" and the whole view goes black.
  const api = await loadClient(fakeState);
  const reg = applyAndCapture(api);
  renderPage(reg); // loaded path
  const loadedCount = hookIdx;
  const dataSlot = hookState.findIndex(v => v === fakeState);
  assert.ok(dataSlot >= 0, 'data slot found');

  hookState[dataSlot] = null;
  renderPage(reg); // loading path (early return before any content)
  const loadingCount = hookIdx;
  assert.equal(loadedCount, loadingCount,
    `hooks must match: loaded=${loadedCount}, loading=${loadingCount}`);

  // Error frame: state present but the fetch failed.
  hookState[dataSlot] = fakeState;
  hookState[dataSlot + 1] = 'network down'; // the error slot sits right after state
  renderPage(reg);
  const errorCount = hookIdx;
  assert.equal(loadedCount, errorCount,
    `hooks must match: loaded=${loadedCount}, error=${errorCount}`);
});

test('pageItem pages history from the newest end', async () => {
  const api = await loadClient();
  const p = api.pageItem;
  assert.equal(typeof p, 'function', 'pageItem exposed for testing');
  const list = ['a', 'b', 'c']; // c = newest
  const d = p(list, 0);
  assert.equal(d.item, 'c');
  assert.equal(d.label, '3/3');
  assert.equal(d.canOlder, true, 'older entries reachable');
  assert.equal(d.canNewer, false, 'nothing newer than newest');
  const o = p(list, 2);
  assert.equal(o.item, 'a');
  assert.equal(o.label, '1/3');
  assert.equal(o.canOlder, false);
  assert.equal(o.canNewer, true);
  assert.equal(p(list, 99).item, 'a', 'index clamped to oldest');
  const e = p([], 0);
  assert.equal(e.item, null);
  assert.equal(e.label, '0/0');
  assert.equal(e.canOlder, false);
});

test('策略版本与复盘记录可翻页浏览历史', async () => {
  const state = {
    ...fakeState,
    versions: [
      { id: 6, strategy: { signals: [], risk: {} }, critique: 'V6结论' }, // oldest
      { id: 7, strategy: { signals: [], risk: {} }, critique: 'V7结论' },
      { id: 8, strategy: { signals: [], risk: {} }, critique: 'V8结论' }, // newest = current
    ],
    currentVersion: { id: 8, strategy: { signals: [], risk: {} }, critique: 'V8结论' },
    reflections: [
      { ts: 1, trigger: 'periodic', critique: '旧结论OLD' },
      { ts: 2, trigger: 'periodic', critique: '新结论NEW' },
    ],
  };
  const api = await loadClient(state);
  const reg = applyAndCapture(api);
  const findPager = (tree, label) => findTree(tree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-pager')
    && (n.children ?? []).some(c => c?.type === 'span' && (c.children ?? [])[0] === label))[0];

  let tree = renderPage(reg);
  let text = JSON.stringify(tree);
  assert.ok(text.includes('V8结论'), 'default shows the newest version');
  assert.ok(text.includes('新结论NEW'), 'default shows the newest reflection');
  const vPager = findPager(tree, '3/3');
  assert.ok(vPager, 'version pager rendered with label');
  const rPager = findPager(tree, '2/2');
  assert.ok(rPager, 'reflection pager rendered with label');
  assert.equal(vPager.children[0].props.disabled, false, '‹ enabled while older versions exist');
  assert.equal(vPager.children[2].props.disabled, true, '› disabled at the newest');

  // Page the version card to the older version.
  vPager.children[0].props.onClick();
  tree = renderPage(reg);
  text = JSON.stringify(tree);
  assert.ok(text.includes('V7结论'), 'paged one version back');
  assert.ok(!text.includes('V8结论'), 'newest version no longer rendered');
  assert.ok(text.includes('2/3'), 'label advanced');

  // Page the reflection card independently.
  const rPager2 = findPager(tree, '2/2');
  rPager2.children[0].props.onClick();
  tree = renderPage(reg);
  text = JSON.stringify(tree);
  assert.ok(text.includes('旧结论OLD'), 'paged to the older reflection');
  assert.ok(!text.includes('新结论NEW'), 'newest reflection no longer rendered');
});

test('only the latest reflection is rendered', async () => {
  const state = {
    ...fakeState,
    reflections: [
      { ts: 1, trigger: 'loss', critique: '旧复盘A', versionCreated: false },
      { ts: 2, trigger: 'manual', critique: '旧复盘B', versionCreated: true },
      { ts: 3, trigger: 'periodic', critique: '最新复盘C', versionCreated: true },
    ],
  };
  const api = await loadClient(state);
  const text = JSON.stringify(renderPage(applyAndCapture(api)));
  assert.ok(text.includes('最新复盘C'), 'latest review shown');
  assert.ok(!text.includes('旧复盘A'), 'older review hidden');
  assert.ok(!text.includes('旧复盘B'), 'older review hidden');
});

test('estimated news dates render as 约 instead of 日期未知', async () => {
  const state = {
    ...fakeState,
    news: [{ title: '旧闻测试', url: 'http://y', source: 'web-search', ts: Date.UTC(2026, 10, 6, 16, 18), tsEstimated: true }],
  };
  const api = await loadClient(state);
  const reg = applyAndCapture(api);
  const text = JSON.stringify(renderPage(reg));
  assert.ok(text.includes('约 11-07'), 'estimated date rendered as approximate');
  assert.ok(!text.includes('日期未知'), 'no blank unknown dates');
});

test('table headers align with their data columns (numeric right, rest left)', async () => {
  const api = await loadClient(fakeState);
  const tree = renderPage(applyAndCapture(api));
  // Prove the test double matches real React: rows keep children on props.
  const rows0 = findTree(tree, n => n.type === 'tr' && Array.isArray(n.props?.children) && n.props.children.length === 6);
  assert.ok(rows0.length > 0, 'row elements expose props.children (real React shape)');
  const ths = findTree(tree, n => n.type === 'th');
  const byLabel = {};
  for (const th of ths) {
    const kids = Array.isArray(th.props?.children) ? th.props.children : [th.props?.children];
    const label = kids.filter(c => typeof c === 'string').join('');
    byLabel[label] = th.props.className ?? null;
  }
  // Positions: 标的/名称 left, 数量/成本/现价/盈亏 right.
  assert.equal(byLabel['标的'], null, 'code column header left-aligned');
  assert.equal(byLabel['名称'], null, 'name column header left-aligned');
  assert.equal(byLabel['数量'], 'num', 'qty header right-aligned with its values');
  assert.equal(byLabel['成本'], 'num', 'cost header right-aligned');
  assert.equal(byLabel['现价'], 'num', 'price header right-aligned');
  assert.equal(byLabel['盈亏'], 'num', 'pnl header right-aligned');
  // Trades: 时间/方向/标的/名称 left, 价格/金额 right.
  assert.equal(byLabel['时间'], null, 'time header left-aligned');
  assert.equal(byLabel['方向'], null, 'side header left-aligned');
  assert.equal(byLabel['价格'], 'num', 'trade price header right-aligned');
  assert.equal(byLabel['金额'], 'num', 'trade amount header right-aligned');
  assert.equal(ths.filter(th => th.props.className === 'num').length, 6, '4 position + 2 trade numeric columns');
});

test('gold (single) shows no watchlist card or chart switcher', async () => {
  const api = await loadClient(fakeState);
  const text = JSON.stringify(renderPage(applyAndCapture(api)));
  assert.ok(!text.includes('自选池'), 'no watchlist card for gold');
  assert.ok(!text.includes('恢复默认池'), 'no pool actions for gold');
});

test('stock product renders watchlist editor, chart switcher and name columns', async () => {
  const api = await loadClient(fakeStockState);
  const tree = renderPage(applyAndCapture(api));
  const text = JSON.stringify(tree);

  // Watchlist editor: search box, pool chips with remove, reset, counter.
  assert.ok(text.includes('自选池'), 'watchlist card shown');
  assert.ok(text.includes('2/10'), 'counter shown');
  assert.ok(text.includes('腾讯控股 hk00700'), 'pool chip with name');
  assert.ok(text.includes('阿里巴巴 hk09988'), 'second pool chip');
  assert.ok(text.includes('恢复默认池'), 'reset action');
  const inputs = findTree(tree, n => n.type === 'input');
  assert.ok(inputs.length >= 1, 'search input rendered');
  // Alignment contract: the search-row button shares the input's 34px box and
  // drops the generic button margin (a bottom margin skewed it in the flex row).
  const styleNode = findTree(tree, n => n.type === 'style')[0];
  const styleText = (styleNode?.children ?? []).join('');
  assert.ok(styleText.includes('.ai-wl-search .ai-btn { margin: 0; height: 34px'), 'search-row button aligned to input');
  assert.ok(styleText.includes('.ai-input { flex: 1; min-width: 180px; height: 34px'), 'input fixed height');

  // Chart switcher pills.
  const buttons = findTree(tree, n => n.type === 'button');
  const labels = buttons.map(b => (Array.isArray(b.children) ? b.children : [b.children]).filter(c => typeof c === 'string').join(''));
  assert.ok(labels.includes('腾讯控股'), 'chart switcher has first symbol');
  assert.ok(labels.includes('阿里巴巴'), 'chart switcher has second symbol');

  // Name columns in positions and trades tables.
  assert.ok(text.includes('名称'), 'name column header present');
  assert.ok(text.includes('阿里巴巴'), 'trade name shown');
});

test('fake React resolves lazy useState initializers like real React', async () => {
  const api = await loadClient(fakeState);
  const reg = applyAndCapture(api);
  const text = JSON.stringify(renderPage(reg));
  assert.ok(text.includes('自动投资机 · 黄金'), 'data renders through a function initializer');
  assert.ok(text.includes('AU9999'), 'fakeState injected when the initializer resolves to null');
});

test('formatting helpers group thousands, sign P&L and window history pages', async () => {
  const api = await loadClient();
  const { fmt, signed, fmtWhen, pageWindow } = api;

  // Money is grouped so five-digit balances are scannable; junk stays '--'.
  assert.equal(fmt(100848.32), '100,848.32');
  assert.equal(fmt(98800), '98,800.00');
  assert.equal(fmt(875.35), '875.35');
  assert.equal(fmt('x'), '--');
  assert.equal(fmt(null), '--');

  // P&L always carries an explicit sign: colour is never the only channel.
  assert.equal(signed(12.52), '+12.52');
  assert.equal(signed(-3.1), '-3.10');
  assert.equal(signed(0), '0.00');
  assert.equal(signed(undefined), '--');

  // Compact stamp shared by trades, reflections and news.
  const ts = Date.UTC(2026, 11, 7, 7, 5); // 2026-12-07 15:05 Asia/Shanghai
  assert.match(fmtWhen(ts), /^\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(fmtWhen(ts), '12-07 15:05');
  assert.equal(fmtWhen('nope'), '--');

  // Window paging matches pageItem's ‹=older semantics: newest page = n/n.
  const list = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const newest = pageWindow(list, 0, 10);
  assert.deepEqual(newest.items, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(newest.label, '2/2');
  assert.equal(newest.canOlder, true);
  assert.equal(newest.canNewer, false);

  const older = pageWindow(list, 1, 10);
  assert.deepEqual(older.items, [1, 2]);
  assert.equal(older.label, '1/2');
  assert.equal(older.canOlder, false);
  assert.equal(older.canNewer, true);

  const single = pageWindow([1, 2, 3], 0, 10);
  assert.equal(single.label, '1/1');
  assert.equal(single.canOlder, false);
  assert.equal(single.canNewer, false);

  const empty = pageWindow([], 0, 10);
  assert.deepEqual(empty.items, []);
  assert.equal(empty.label, '0/0');
});

test('primary actions sit in the header and the four prose notes become one status card', async () => {
  const rich = {
    ...fakeState,
    fx: { rate: 7.2345 },
    benchmark: { symbol: 'AU9999', price: 850, returnPct: 8.1 },
    factors: {
      realYield: { value: 2.05, delta5d: -0.08, asOf: '2026-11-06', stale: false },
      usdIndex: { value: 99.12, delta5d: -0.4, asOf: '2026-11-09', stale: true },
    },
    health: {
      cycles: 50, candidateRate: 0, rejections: { '非交易时段': 8 },
      signalCoverage: 0.45, bars: [{ symbol: 'usGOOGL', bars: 13 }], barsRequired: 52,
    },
  };
  const api = await loadClient(rich);
  const tree = renderPage(applyAndCapture(api));
  const text = JSON.stringify(tree);

  // 1) the three primary actions live in the header, next to the status pills
  const head = findTree(tree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-head'))[0];
  assert.ok(head, 'header rendered');
  const headText = JSON.stringify(head);
  assert.ok(headText.includes('立即分析'), 'run action lives in the header');
  assert.ok(headText.includes('立即复盘'), 'reflect action lives in the header');
  assert.ok(headText.includes('暂停自动循环'), 'pause action lives in the header');
  assert.ok(!headText.includes('下单由策略引擎'), 'disclaimer stays out of the header');

  // 2) one status card replaces the four stacked prose lines
  assert.ok(text.includes('引擎状态'), 'one status card');
  for (const gone of ['宏观因子：', '运行健康（近', '买入持有基准：', '折人民币按汇率']) {
    assert.ok(!text.includes(gone), `prose line removed: ${gone}`);
  }
  assert.ok(text.includes('汇率折算'), 'fx cell rendered');
  assert.ok(text.includes('对比买入持有'), 'benchmark cell rendered');
  assert.ok(text.includes('运行健康'), 'health cell rendered');
  assert.ok(text.includes('宏观因子'), 'factor cell rendered');
  assert.ok(text.includes('跑赢') || text.includes('落后'), 'verdict stated in words, not emoji');
  assert.ok(!/[✅⚠️]/.test(text), 'no emoji verdict markers');

  // 3) the disclaimer survives as a footer, and the 操作 card is gone
  assert.ok(text.includes('下单由策略引擎自动执行'), 'disclaimer still present as footer');
  const cardTitles = findTree(tree, n => typeof n.type === 'function' && n.props?.title)
    .map(n => n.props.title);
  assert.ok(!cardTitles.includes('操作'), 'no standalone 操作 card');
});

test('action feedback separates success from failure and announces itself', async () => {
  const api = await loadClient(fakeState);
  const reg = applyAndCapture(api);
  renderPage(reg);
  const dataSlot = hookState.findIndex(v => v === fakeState);
  assert.ok(dataSlot >= 0, 'data slot located');

  const styleText = (findTree(renderPage(reg), n => n.type === 'style')[0]?.children ?? []).join('');
  assert.ok(/\.ai-notice\.ok[^}]*--dsw-alias-state-success-primary/.test(styleText),
    'ok notice uses the success token');
  assert.ok(/\.ai-notice\.err[^}]*--dsw-alias-state-error-primary/.test(styleText),
    'err notice uses the error token');

  const noticeAt = (cls) => findTree(renderPage(reg), n => n.type === 'div'
    && String(n.props?.className ?? '').includes(cls))[0];

  // A successful action is announced politely and states what happened.
  hookState[dataSlot + 2] = { kind: 'ok', text: '分析完成：买入' };
  const okEl = noticeAt('ai-notice');
  assert.ok(okEl, 'notice rendered');
  assert.equal(okEl.props.role, 'status', 'announced as a status');
  assert.equal(okEl.props['aria-live'], 'polite', 'polite live region');
  assert.ok(JSON.stringify(okEl).includes('分析完成：买入'), 'success text shown');
  assert.match(String(okEl.props.className), /\bok\b/, 'success class applied');

  // A failure carries its own class so it cannot be mistaken for success.
  hookState[dataSlot + 2] = { kind: 'err', text: '复盘失败：连接超时' };
  const errEl = noticeAt('ai-notice');
  assert.match(String(errEl.props.className), /\berr\b/, 'error class applied');

  // While an action runs, the button that was pressed says so instead of
  // just dimming. busyKind names which one — see the busy-labels test.
  hookState[dataSlot + 3] = true; // busy
  hookState[dataSlot + 4] = 'run'; // busyKind
  const labels = findTree(renderPage(reg), n => n.type === 'button')
    .map(b => (Array.isArray(b.children) ? b.children : [b.children])
      .filter(c => typeof c === 'string').join(''));
  assert.ok(labels.includes('分析中…'), 'run button shows progress');
  assert.ok(!labels.includes('立即分析'), 'idle label hidden while busy');

  hookState[dataSlot + 2] = null;
  hookState[dataSlot + 3] = false;
  hookState[dataSlot + 4] = null;
});

test('error frame offers a retry and never shows raw fetch chatter', async () => {
  const api = await loadClient(fakeState);
  const reg = applyAndCapture(api);
  renderPage(reg);
  const dataSlot = hookState.findIndex(v => v === fakeState);

  hookState[dataSlot + 1] = 'state http 500';
  const text = JSON.stringify(renderPage(reg));
  assert.ok(text.includes('加载失败'), 'error copy present');
  assert.ok(text.includes('HTTP 500'), 'the status code is kept, phrased for a reader');
  assert.ok(text.includes('重试'), 'retry button present');
  assert.ok(!text.includes('state http 500'), 'raw error string not shown to users');

  // A disabled product must not offer a retry that cannot succeed.
  hookState[dataSlot + 1] = 'unknown product';
  const disabledText = JSON.stringify(renderPage(reg));
  assert.ok(disabledText.includes('该产品未启用'), 'disabled product explained');
  assert.ok(!disabledText.includes('重试'), 'no futile retry for a disabled product');

  hookState[dataSlot + 1] = null;
});

test('interactive controls are reachable by keyboard and screen reader', async () => {
  const state = {
    ...fakeStockState,
    versions: [
      { id: 7, strategy: { signals: [], risk: {} }, critique: 'V7结论' },
      { id: 8, strategy: { signals: [], risk: {} }, critique: 'V8结论' },
    ],
    currentVersion: { id: 8, strategy: { signals: [], risk: {} }, critique: 'V8结论' },
    reflections: [
      { ts: 1, trigger: 'periodic', critique: '旧结论' },
      { ts: 2, trigger: 'periodic', critique: '新结论' },
    ],
  };
  const api = await loadClient(state);
  const tree = renderPage(applyAndCapture(api));

  // Every interactive selector carries a visible focus ring: colour alone
  // never tells a keyboard user where they are.
  const styleText = (findTree(tree, n => n.type === 'style')[0]?.children ?? []).join('');
  for (const sel of ['.ai-btn', '.ai-tab', '.ai-pager .pg-btn', '.ai-chip-x']) {
    const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.ok(new RegExp(`${esc}[^}]*:focus-visible`).test(styleText),
      `${sel} has a focus-visible ring`);
  }

  // The ‹ › glyphs mean nothing to a screen reader, so each control is named.
  const pagers = findTree(tree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-pager'));
  assert.ok(pagers.length >= 2, 'both history pagers rendered');
  for (const pg of pagers) {
    const btns = pg.children.filter(c => c?.type === 'button');
    assert.equal(btns.length, 2, 'pager is older · label · newer');
    assert.equal(btns[0].props['aria-label'], '上一条', 'older control labelled');
    assert.equal(btns[1].props['aria-label'], '下一条', 'newer control labelled');
  }

  const ths = findTree(tree, n => n.type === 'th');
  assert.ok(ths.length > 0, 'table headers rendered');
  assert.ok(ths.every(th => th.props.scope === 'col'), 'every header cell is scoped');

  const inputs = findTree(tree, n => n.type === 'input');
  assert.ok(inputs.length >= 1, 'search input rendered');
  assert.ok(inputs.every(i => typeof i.props['aria-label'] === 'string'), 'inputs labelled');
});

test('sparkline keeps axis labels readable by moving them out of the scaled SVG', async () => {
  const api = await loadClient(fakeState);
  const tree = renderPage(applyAndCapture(api));
  const styleText = (findTree(tree, n => n.type === 'style')[0]?.children ?? []).join('');

  // viewBox text shrinks with the card; the box must instead track width.
  assert.ok(/\.ai-chart \{[^}]*height:\s*auto/.test(styleText),
    'chart scales with width instead of letterboxing in a fixed 190px box');

  // findTree walks the element tree but never invokes function components,
  // so Sparkline must be called explicitly to see what it renders.
  const sparkEl = findTree(tree, n => typeof n.type === 'function' && n.type.name === 'Sparkline')[0];
  assert.ok(sparkEl, 'sparkline mounted in the chart card');
  const sparkTree = sparkEl.type(sparkEl.props);

  const svg = findTree(sparkTree, n => n.type === 'svg')[0];
  assert.ok(svg, 'svg rendered');
  assert.equal(findTree(svg, n => n.type === 'text').length, 0,
    'no <text> inside the scaling SVG');

  const axis = findTree(sparkTree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-axis'))[0];
  assert.ok(axis, 'HTML axis layer rendered');
  const labels = findTree(axis, n => n.type === 'span')
    .map(s => (Array.isArray(s.children) ? s.children : [s.children]).join(''));
  assert.equal(labels.length, 5, 'three price ticks plus two time stamps');
  assert.equal(labels.filter(l => /^\d{2}-\d{2} \d{2}:\d{2}$/.test(l)).length, 2,
    'both ends of the window are stamped');
  // Price ticks must be real prices from the series, not placeholders.
  const prices = labels.filter(l => /^\d[\d,]*\.\d{2}$/.test(l));
  assert.equal(prices.length, 3, 'three formatted price ticks');
});

test('tables scroll horizontally and history cards page like the rest', async () => {
  const manyTrades = Array.from({ length: 17 }, (_, i) => ({
    ts: Date.now() - i * 60000, side: i % 2 ? 'buy' : 'sell',
    symbol: 'AU9999', price: 870, rmb: 1000,
  }));
  const manyNews = Array.from({ length: 17 }, (_, i) => ({
    title: `新闻${i}`, url: 'http://x', source: 's',
    ts: Date.now() - i * 60000, tsEstimated: false,
  }));
  const api = await loadClient({ ...fakeState, trades: manyTrades, news: manyNews });
  const tree = renderPage(applyAndCapture(api));
  const text = JSON.stringify(tree);

  // Six columns on a phone cannot squish: the table scrolls instead.
  const scrolls = findTree(tree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-table-scroll'));
  assert.ok(scrolls.length >= 2, 'both tables wrapped for horizontal scroll');
  assert.ok(scrolls.every(s => s.props.tabIndex === 0), 'scroll regions are keyboard reachable');

  // Trades and news page like 策略版本 and 复盘记录 instead of silently truncating.
  const pgLabels = findTree(tree, n => n.type === 'span'
    && String(n.props?.className ?? '').includes('pg-label'))
    .map(s => (Array.isArray(s.children) ? s.children : [s.children]).join(''));
  assert.ok(pgLabels.includes('2/2'), 'trades paged 10 at a time');
  assert.ok(pgLabels.includes('3/3'), 'news paged 8 at a time');

  // The count must describe what is loaded: the server caps both lists.
  assert.ok(text.includes('最近 17 笔'), 'trade count states the loaded window');
  assert.ok(text.includes('最近 17 条'), 'news count states the loaded window');
  assert.ok(!text.includes('共 17 笔'), 'no misleading total for trades');
  assert.ok(!text.includes('共 17 条'), 'no misleading total for news');
});

test('strategy params and accents read as plain language, not decoration', async () => {
  const api = await loadClient(fakeState);
  const tree = renderPage(applyAndCapture(api));
  const text = JSON.stringify(tree);

  assert.ok(text.includes('fast 5 / slow 20'), 'signal params de-JSONed');
  assert.ok(!text.includes('{"fast"'), 'no raw JSON in the UI');
  assert.ok(text.includes('trend'), 'signal id still shown');

  const styleText = (findTree(tree, n => n.type === 'style')[0]?.children ?? []).join('');
  // Semantic colours are reserved for real state; structure uses brand/neutral.
  assert.ok(!styleText.includes('.ai-acc-amber'), 'warn accent no longer used as decoration');
  assert.ok(!styleText.includes('.ai-acc-red'), 'error accent no longer used as decoration');
  // The title steps back so the money is the largest thing on the page.
  assert.ok(/\.ai-kpi\.hero \.v[^}]*font-size:\s*26px/.test(styleText),
    'total assets is the hero figure');
  assert.ok(/\.ai-title \{[^}]*font-size:\s*18px/.test(styleText),
    'page title no longer competes with the figures');
});

test('dead components are gone, a warm product cache paints immediately, strip labels its number', async () => {
  const src = await import('node:fs')
    .then(m => m.readFileSync(new URL('../client.js', import.meta.url), 'utf8'));
  assert.ok(!/function Metric\(/.test(src), 'Metric removed');
  assert.ok(!/function Chart\(/.test(src), 'Chart removed');
  assert.ok(!/ai-metric/.test(src), 'no orphan metric markup or CSS');
  assert.ok(!/ai-mono/.test(src), 'no orphan mono class');
  assert.ok(/stateCache/.test(src), 'per-product state cache exists');

  // `key: active` remounts the dashboard on every product switch; a warm
  // cache must paint on the first frame instead of flashing 加载中…
  const api = await loadClient(); // no fakeState: nothing to mis-inject
  const reg = applyAndCapture(api);
  api.stateCache.set('gold', {
    ...fakeState,
    product: { id: 'gold', name: '缓存黄金', currency: 'CNY', unit: 'gram', kind: 'single' },
  });
  const cachedText = JSON.stringify(renderPage(reg));
  assert.ok(cachedText.includes('缓存黄金'), 'cached state paints before any fetch');
  assert.ok(!cachedText.includes('加载中'), 'no loading flash when the cache is warm');

  // The dock shows a bare number today: say which P&L it is, with a sign.
  beginRender();
  hookState[0] = [{ product: { id: 'gold', name: '黄金' }, snapshot: { totalPnl: 12.52 } }];
  const stripTree = reg['auto-investor-strip'].Component();
  const items = findTree(stripTree, n => n.type === 'span'
    && String(n.props?.className ?? '').includes('ai-strip-item'));
  assert.ok(items.length >= 1, 'strip shows one item per product');
  const itemText = JSON.stringify(items);
  assert.ok(itemText.includes('累计'), 'strip states which P&L it shows');
  assert.ok(/\+\d/.test(itemText), 'strip P&L carries an explicit sign');
  assert.ok(!JSON.stringify(stripTree).includes('🪙'), 'no decorative emoji in the dock');
});

test('every P&L figure carries an explicit sign, wherever it appears', async () => {
  const state = {
    ...fakeState,
    fx: { rate: 7.2 },
    snapshot: {
      ...fakeState.snapshot,
      todayPnl: 3.2,
      totalPnl: 12.52,
      realizedPnl: 0,
      positions: [{
        symbol: 'AU9999', qty: 2.34, costAvg: 870, price: 875.35,
        value: 2048.32, pnl: 45.5, today: 3.2,
      }],
    },
  };
  const api = await loadClient(state);
  const tree = renderPage(applyAndCapture(api));
  const text = JSON.stringify(tree);

  assert.ok(text.includes('+3.20'), 'today P&L signed in the KPI');
  assert.ok(text.includes('+12.52'), 'cumulative P&L signed in the KPI');
  assert.ok(text.includes('+45.50'), 'position P&L signed in the table');
  assert.ok(text.includes('0.00'), 'zero realized P&L stays unsigned, not blank');
  assert.ok(text.includes('¥+23.04'), 'the FX conversion of P&L is signed too');
  // Balances are not P&L: a plus sign on them would be a claim, not a fact.
  assert.ok(!text.includes('+100,848.32'), 'total assets is a balance, not a gain');

  // The risk line's label and value are separate nodes, so scope the check.
  const riskLine = findTree(tree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-plan'))[0];
  assert.ok(riskLine, 'risk line rendered');
  assert.ok(JSON.stringify(riskLine).includes('5,000.00'),
    'per-trade limit grouped like every other amount');
});

test('axis labels sit exactly on their gridlines and the loading frame is announced', async () => {
  const api = await loadClient(fakeState);
  const reg = applyAndCapture(api);
  const tree = renderPage(reg);
  const styleText = (findTree(tree, n => n.type === 'style')[0]?.children ?? []).join('');

  // Without the gutter the labels overlap the line; without inset:0 the
  // percentage positions resolve against the wrong box.
  assert.ok(/\.ai-plot \{[^}]*padding-left:\s*54px/.test(styleText),
    'plot reserves a label gutter');
  assert.ok(/\.ai-axis \{[^}]*inset:\s*0/.test(styleText),
    'axis layer matches the plot box exactly');
  assert.ok(/\.ai-axis \.price \{[^}]*white-space:\s*nowrap/.test(styleText),
    'a 4-digit price must not wrap in the gutter');

  const sparkEl = findTree(tree, n => typeof n.type === 'function' && n.type.name === 'Sparkline')[0];
  assert.ok(sparkEl, 'sparkline mounted');
  const sparkTree = sparkEl.type(sparkEl.props);
  const svg = findTree(sparkTree, n => n.type === 'svg')[0];
  const axis = findTree(sparkTree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-axis'))[0];

  // Each price label must land on the gridline it describes — the exact
  // narrow-screen overlap failure mode Review Focus 5 names.
  const gridY = findTree(svg, n => n.type === 'line'
    && String(n.props?.className ?? '').includes('grid')).map(l => l.props.y1);
  assert.equal(gridY.length, 3, 'three gridlines');
  const priceTops = findTree(axis, n => n.type === 'span'
    && String(n.props?.className ?? '').includes('price'))
    .map(s => parseFloat(s.props.style.top));
  assert.equal(priceTops.length, 3, 'three price labels');
  gridY.forEach((y, i) => {
    const expected = (y / 190) * 100;
    assert.ok(Math.abs(priceTops[i] - expected) < 0.05,
      `price label ${i} sits on its gridline (${priceTops[i]}% vs ${expected.toFixed(2)}%)`);
    assert.ok(priceTops[i] > 0 && priceTops[i] < 100, `label ${i} stays inside the box`);
  });

  // The loading branch must announce itself with its own node, not the
  // dashed "nothing here" box.
  const dataSlot = hookState.findIndex(v => v === fakeState);
  hookState[dataSlot] = null;
  const loadingEl = findTree(renderPage(reg), n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-loading'))[0];
  assert.ok(loadingEl, 'loading frame uses the loading node');
  assert.equal(loadingEl.props.role, 'status', 'loading is announced');
  assert.ok(JSON.stringify(loadingEl).includes('加载中'), 'loading text present');
  hookState[dataSlot] = fakeState;
});

test('macro-factor chips keep the same sizing as every other chip', async () => {
  const api = await loadClient({
    ...fakeState,
    factors: { realYield: { value: 2.05, delta5d: -0.08, asOf: '2026-11-06', stale: false } },
  });
  const styleText = (findTree(renderPage(applyAndCapture(api)), n => n.type === 'style')[0]?.children ?? []).join('');
  // A descendant selector (0,3,0) beats .ai-strat-cell .v (0,2,0) and leaks
  // display sizing onto the chip's inner spans; the direct-child combinator
  // keeps it on the wrapper only.
  assert.ok(/\.ai-status-cell\.wide > \.v/.test(styleText), 'wide cell scoped to its direct child');
  assert.ok(!/\.ai-status-cell\.wide \.v/.test(styleText), 'no descendant leak onto chip internals');
});

test('benchmark cell states the absolute strategy result, per the design', async () => {
  const api = await loadClient({
    ...fakeState,
    benchmark: { symbol: 'AU9999', price: 850, returnPct: 8.1 },
    snapshot: { ...fakeState.snapshot, totalValue: 11000, totalPnl: 1000 },
  });
  const tree = renderPage(applyAndCapture(api));
  const cell = findTree(tree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-status-cell'))
    .find(c => JSON.stringify(c).includes('对比买入持有'));
  assert.ok(cell, 'benchmark cell rendered');
  const cellText = JSON.stringify(cell);
  assert.ok(cellText.includes('+1,000.00'), 'absolute strategy P&L shown in the cell');
  assert.ok(cellText.includes('+10.00%'), 'and the percentage');
  assert.ok(cellText.includes('买入持有 +8.10%'), 'benchmark percentage shown');
});

test('only the button that was pressed claims progress', async () => {
  const api = await loadClient(fakeState);
  const reg = applyAndCapture(api);
  renderPage(reg);
  const dataSlot = hookState.findIndex(v => v === fakeState);

  const labelsOf = () => findTree(renderPage(reg), n => n.type === 'button')
    .map(b => (Array.isArray(b.children) ? b.children : [b.children])
      .filter(c => typeof c === 'string').join(''));

  hookState[dataSlot + 3] = true;   // busy
  hookState[dataSlot + 4] = 'run';  // busyKind
  let labels = labelsOf();
  assert.ok(labels.includes('分析中…'), 'run button reports progress');
  assert.ok(labels.includes('立即复盘'), 'reflect button stays idle');
  assert.ok(labels.includes('暂停自动循环'), 'pause button stays idle');

  // A pool edit is not an analysis: no button may claim one is running.
  hookState[dataSlot + 4] = 'watchlist';
  labels = labelsOf();
  assert.ok(!labels.includes('分析中…'), 'pool edit does not claim an analysis');
  assert.ok(!labels.includes('复盘中…'), 'pool edit does not claim a reflection');
  assert.ok(!labels.includes('处理中…'), 'pool edit does not claim a toggle');

  hookState[dataSlot + 3] = false;
  hookState[dataSlot + 4] = null;
});

test('an enabled pager control always moves the window', async () => {
  const many = Array.from({ length: 17 }, (_, i) => ({
    title: `新闻${i}`, url: 'http://x', source: 's',
    ts: Date.now() - i * 60000, tsEstimated: false,
  }));
  // Keep the reference: loadClient injects THIS object, so identity lookup
  // must use it rather than the module-level fakeState it was copied from.
  const state = { ...fakeState, news: many };
  const api = await loadClient(state);
  const reg = applyAndCapture(api);
  renderPage(reg);
  const dataSlot = hookState.findIndex(v => v === state);

  const labelOf = (tree) => findTree(tree, n => n.type === 'span'
    && String(n.props?.className ?? '').includes('pg-label'))
    .map(s => (Array.isArray(s.children) ? s.children : [s.children]).join(''));
  const pagerByLabel = (tree, label) => findTree(tree, n => n.type === 'div'
    && String(n.props?.className ?? '').includes('ai-pager')
    && (n.children ?? []).some(c => c?.type === 'span' && (c.children ?? [])[0] === label))[0];

  // 17 items / 8 = 3 windows; page all the way back with ‹ (older).
  let tree = renderPage(reg);
  pagerByLabel(tree, '3/3').children[0].props.onClick();
  tree = renderPage(reg);
  pagerByLabel(tree, '2/3').children[0].props.onClick();
  tree = renderPage(reg);
  assert.ok(labelOf(tree).includes('1/3'), `paged to the oldest window (got ${labelOf(tree)})`);

  // The feed refreshes shorter: the stored index now sits past the end.
  hookState[dataSlot] = { ...hookState[dataSlot], news: many.slice(0, 9) };
  tree = renderPage(reg);
  const clamped = pagerByLabel(tree, '1/2');
  assert.ok(clamped, 'window clamped to the shorter list');
  assert.equal(clamped.children[2].props.disabled, false, 'newer control enabled');

  clamped.children[2].props.onClick();
  tree = renderPage(reg);
  assert.ok(labelOf(tree).includes('2/2'),
    `newer control actually moves the window (got ${labelOf(tree)})`);
});

test('action failures are phrased, never raw fetch chatter', async () => {
  const api = await loadClient();
  const { actionErr } = api;
  assert.equal(actionErr('http 503'), '操作失败（HTTP 503）');
  assert.equal(actionErr('Failed to fetch'), '操作失败（连接异常）');
  assert.equal(actionErr('TypeError: Failed to fetch'), '操作失败（连接异常）');
  assert.equal(actionErr('connect ETIMEDOUT'), '操作失败（连接异常）');
  assert.equal(actionErr('交易时段未开放'), '交易时段未开放', 'a server reason passes through');
  assert.equal(actionErr(''), '操作失败');
});

test('reflection rows use the same compact timestamp as trades', async () => {
  const api = await loadClient({
    ...fakeState,
    reflections: [{ ts: Date.UTC(2026, 11, 7, 7, 5), trigger: 'periodic', critique: '结论' }],
  });
  const text = JSON.stringify(renderPage(applyAndCapture(api)));
  // Two date formats on one page is the same defect as two number formats.
  assert.ok(text.includes('12-07 15:05'), 'compact Asia/Shanghai stamp');
  assert.ok(!/\d{4}\/\d{1,2}\/\d{1,2}/.test(text), 'no locale-dependent full date');
});
