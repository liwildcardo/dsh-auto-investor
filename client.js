/**
 * 自动投资机 (Auto Investor) — Client half.
 * Dashboard view (conversation.view) + live price strip (composer dock).
 * Data: GET /api/auto-investor/state, actions: POST /api/auto-investor/action.
 * Styling: --dsw-alias-* theme tokens only; each section carries a distinct
 * accent token and strong borders for clear module boundaries.
 */
window.__ModuleLoader__.load({
  id: 'dsh-auto-investor',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    // Money is grouped on the INTEGER part only — grouping the whole
    // toFixed() string would corrupt decimals ("1234.5678" → "1234.5,678").
    const groupInt = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const fmt = (v, d = 2) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) return '--';
      const [int, frac] = v.toFixed(d).split('.');
      return frac ? `${groupInt(int)}.${frac}` : groupInt(int);
    };
    // P&L always carries an explicit sign so colour is never the only channel.
    const signed = (v, d = 2) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) return '--';
      return `${v > 0 ? '+' : ''}${fmt(v, d)}`;
    };
    // Compact stamp in Asia/Shanghai (fixed UTC+8), shared by trades,
    // reflections and news so every table reads the same way.
    const fmtWhen = (ts) => {
      if (!Number.isFinite(ts)) return '--';
      const d = new Date(ts + 8 * 3600_000);
      const p = (x) => String(x).padStart(2, '0');
      return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    };
    const pnlClass = (v) => (v > 0 ? 'ai-up' : v < 0 ? 'ai-down' : 'ai-flat');

    /**
     * Load failures always read as one phrase — the raw `state http 500`
     * string goes to the console, never to the screen.
     */
    const loadErrBrief = (msg) => {
      const m = /http\s+(\d+)/i.exec(String(msg ?? ''));
      return m ? `加载失败（HTTP ${m[1]}）` : '加载失败（连接异常）';
    };
    /**
     * Action failures: a server-supplied reason is already written for a
     * person and passes through; only our own synthetic `http NNN` needs
     * rephrasing.
     */
    const actionErr = (msg) => {
      const raw = String(msg ?? '').trim();
      const m = /^http\s+(\d+)$/i.exec(raw);
      if (m) return `操作失败（HTTP ${m[1]}）`;
      // A transport failure is the same class of chatter loadErrBrief hides:
      // `Failed to fetch` is not something a reader can act on.
      if (/fetch|network|econn|etimedout|timeout/i.test(raw)) return '操作失败（连接异常）';
      return raw || '操作失败';
    };

    /**
     * Signal parameters as words: `fast 5 / slow 20` instead of the JSON blob
     * that used to be shown. The signal id stays in the caller's label.
     */
    const paramText = (params) => {
      const entries = Object.entries(params ?? {});
      if (!entries.length) return '默认参数';
      return entries
        .map(([k, v]) => `${k} ${Array.isArray(v) ? v.join('/') : String(v)}`)
        .join(' / ');
    };

    /**
     * Page through a history list by index-from-end (0 = newest).
     * Used by the 策略版本 / 复盘记录 pagers so the newest entry stays the
     * default while older records remain reachable.
     */
    const pageItem = (list, idxFromEnd = 0) => {
      const total = Array.isArray(list) ? list.length : 0;
      if (!total) return { item: null, pos: 0, total: 0, canOlder: false, canNewer: false, label: '0/0' };
      const pos = Math.min(Math.max(idxFromEnd, 0), total - 1);
      return {
        item: list[total - 1 - pos],
        pos,
        total,
        canOlder: pos < total - 1, // older entries exist
        canNewer: pos > 0,         // newer entries exist
        label: `${total - pos}/${total}`,
      };
    };

    /**
     * Page a history list in WINDOWS (pageItem yields one item; this yields a
     * slice) so long lists — trades, news — can be browsed with the same pager
     * and the same ‹=older semantics. Newest page is `pages/pages`.
     */
    const pageWindow = (list, pageFromEnd = 0, size = 10) => {
      const arr = Array.isArray(list) ? list : [];
      const total = arr.length;
      const pages = Math.max(1, Math.ceil(total / size));
      const page = Math.min(Math.max(pageFromEnd, 0), pages - 1);
      const end = total - page * size;
      const start = Math.max(0, end - size);
      return {
        items: arr.slice(start, end),
        // The CLAMPED page: callers must page from this, not from the raw
        // index, or an enabled control can leave the window where it is.
        page,
        label: total ? `${pages - page}/${pages}` : '0/0',
        canOlder: page < pages - 1,
        canNewer: page > 0,
      };
    };
    // Decode HTML entities for rows stored before ingest-side decoding existed.
    const plain = (s) => String(s ?? '')
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
      .replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    // Publish stamp in Asia/Shanghai (fixed UTC+8). Undated sources keep an
    // approximate date ("约 MM-DD" = first-seen time) instead of hiding it;
    // date-only sources omit the clock.
    const newsWhen = (n) => {
      if (!n?.ts) return '';
      const d = new Date(n.ts + 8 * 3600_000);
      const p = (x) => String(x).padStart(2, '0');
      const date = `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
      if (n.tsEstimated) return `约 ${date}`;
      // Date-only sources parse to UTC or Shanghai midnight → omit the clock.
      if (n.ts % 86400_000 === 0 || (n.ts + 8 * 3600_000) % 86400_000 === 0) return date;
      return `${date} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    };

    const CSS = `
      .ai-wrap { padding: 24px; color: var(--dsw-alias-label-primary); font-size: 13px;
        line-height: 1.55; display: flex; flex-direction: column; gap: 18px; max-width: 1080px; }
      .ai-head { display: flex; align-items: flex-start; justify-content: space-between;
        gap: 16px; flex-wrap: wrap; }
      .ai-title { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: .2px;
        display: flex; align-items: center; gap: 10px; }
      .ai-sub { color: var(--dsw-alias-label-secondary); font-size: 12px; margin-top: 4px; }
      .ai-pills { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
      .ai-pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
        border-radius: 999px; font-size: 11px; font-weight: 600;
        border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-secondary); }
      .ai-pill .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
      .ai-pill.ok { color: var(--dsw-alias-state-success-primary); }
      .ai-pill.warn { color: var(--dsw-alias-state-warn-primary); }
      .ai-pill.err { color: var(--dsw-alias-state-error-primary); }
      .ai-pill.brand { color: var(--dsw-alias-brand-primary); }

      .ai-head-right { display: flex; flex-direction: column; align-items: flex-end;
        gap: 10px; }
      .ai-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
        justify-content: flex-end; }
      /* Success and failure must never read the same: each carries its own
         state token, and both announce politely via role="status". */
      .ai-notice { font-size: 12px; font-weight: 600; text-align: right;
        line-height: 1.5; }
      .ai-notice.ok { color: var(--dsw-alias-state-success-primary); }
      .ai-notice.err { color: var(--dsw-alias-state-error-primary); }
      @media (max-width: 700px) {
        .ai-head-right { align-items: stretch; }
        .ai-actions { justify-content: flex-start; }
        .ai-notice { text-align: left; }
      }

      .ai-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
      .ai-kpi { position: relative; padding: 14px 16px; border-radius: 12px;
        background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1);
        overflow: hidden; }
      .ai-kpi::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 3px;
        background: var(--dsw-alias-border-l2); }
      .ai-kpi.brand::before { background: var(--dsw-alias-brand-primary); }
      .ai-kpi.up::before, .ai-kpi.ai-up::before { background: var(--dsw-alias-state-success-primary); }
      .ai-kpi.down::before, .ai-kpi.ai-down::before { background: var(--dsw-alias-state-error-primary); }
      .ai-kpi .k { font-size: 11.5px; color: var(--dsw-alias-label-secondary); letter-spacing: .3px; }
      .ai-kpi .v { margin-top: 4px; font-size: 21px; font-weight: 700;
        font-variant-numeric: tabular-nums; }
      /* 总资产 is the one figure the page exists for: largest type on screen. */
      .ai-kpi.hero .v { font-size: 26px; }
      .ai-kpi .s { margin-top: 2px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }

      .ai-grid { display: grid; grid-template-columns: 1.15fr .85fr; gap: 16px; align-items: start; }
      @media (max-width: 900px) { .ai-grid { grid-template-columns: 1fr; } }

      .ai-card { background: var(--dsw-alias-bg-layer-1);
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 14px; overflow: hidden; }
      .ai-card > .ai-sec { display: flex; align-items: center; gap: 8px;
        padding: 12px 16px; border-bottom: 1px solid var(--dsw-alias-border-l1);
        font-size: 13px; font-weight: 600; background: var(--dsw-alias-bg-layer-2); }
      .ai-card > .ai-sec .ai-bar { width: 4px; height: 15px; border-radius: 2px; }
      .ai-card > .ai-body { padding: 16px; }

      .ai-status-grid { display: grid; gap: 12px;
        grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); }
      .ai-status-cell { padding: 10px 12px; border-radius: 10px; min-width: 0;
        background: var(--dsw-alias-bg-layer-2);
        border: 1px solid var(--dsw-alias-border-l1); }
      .ai-status-cell.wide { grid-column: 1 / -1; }
      .ai-status-cell .k { font-size: 11px; font-weight: 600; letter-spacing: .3px;
        color: var(--dsw-alias-label-secondary); }
      .ai-status-cell .v { margin-top: 4px; font-size: 17px; font-weight: 700;
        font-variant-numeric: tabular-nums; line-height: 1.4; }
      .ai-status-cell .s { margin-top: 3px; font-size: 11.5px; line-height: 1.55;
        color: var(--dsw-alias-label-secondary); }
      /* The wide cell holds chips, not a figure: drop the display sizing.
         Direct-child only — a descendant selector would leak 12px/400 onto
         the chip's own .v spans and make them differ from every other chip. */
      .ai-status-cell.wide > .v { font-size: 12px; font-weight: 400; margin-top: 6px; }
      .ai-factor-chips { display: flex; flex-wrap: wrap; gap: 8px; }
      .ai-strat-cell .stale { color: var(--dsw-alias-state-warn-primary);
        font-weight: 700; }
      .ai-foot { font-size: 11.5px; line-height: 1.6;
        color: var(--dsw-alias-label-secondary); }

      /* Structure gets brand/neutral only. Success/error/warn are reserved
         for real state — a red heading on 复盘记录 read as an alarm. */
      .ai-acc-brand  .ai-sec { color: var(--dsw-alias-brand-primary); }
      .ai-acc-brand  .ai-bar  { background: var(--dsw-alias-brand-primary); }
      .ai-acc-grey   .ai-sec { color: var(--dsw-alias-label-secondary); }
      .ai-acc-grey   .ai-bar  { background: var(--dsw-alias-state-idle-primary); }

      .ai-up { color: var(--dsw-alias-state-success-primary); }
      .ai-down { color: var(--dsw-alias-state-error-primary); }
      .ai-flat { color: var(--dsw-alias-label-secondary); }

      .ai-empty { padding: 26px 12px; text-align: center; color: var(--dsw-alias-label-secondary);
        border: 1px dashed var(--dsw-alias-border-l2); border-radius: 10px;
        background: var(--dsw-alias-bg-layer-2); font-size: 12px; }

      /* Loading and failure are not "empty": a dashed box says "nothing here".
         Loading spins quietly; failure says what happened and offers a retry. */
      .ai-loading { display: flex; align-items: center; justify-content: center;
        gap: 8px; padding: 26px 12px; font-size: 12px;
        color: var(--dsw-alias-label-secondary); }
      .ai-loading::before { content: ''; width: 12px; height: 12px;
        border-radius: 50%; border: 2px solid var(--dsw-alias-border-l2);
        border-top-color: var(--dsw-alias-brand-primary);
        animation: ai-spin .8s linear infinite; }
      @keyframes ai-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) {
        .ai-loading::before { animation: none; }
        .ai-btn, .ai-tab { transition: none; }
      }
      .ai-error { display: flex; flex-direction: column; align-items: center;
        gap: 12px; padding: 26px 16px; text-align: center; border-radius: 10px;
        border: 1px solid var(--dsw-alias-state-error-primary);
        background: var(--dsw-alias-bg-layer-2); }
      .ai-error .msg { font-size: 13px; font-weight: 600;
        color: var(--dsw-alias-state-error-primary); }

      .ai-chart-wrap { position: relative; }
      /* The plot tracks the card's width (height from the viewBox ratio), so
         there is no letterboxing and no fixed 190px band of dead space. */
      .ai-plot { position: relative; padding-left: 54px; }
      .ai-chart { width: 100%; height: auto; display: block; }
      .ai-chart .grid { stroke: var(--dsw-alias-border-l1); stroke-width: 1; }
      .ai-chart .line { stroke: currentColor; stroke-width: 2; fill: none;
        stroke-linejoin: round; stroke-linecap: round; }
      .ai-chart .area { fill: currentColor; opacity: .10; }
      .ai-chart .last-dot { fill: currentColor; }

      /* Axis labels at a fixed pixel size: they must not inherit the SVG's
         viewBox scaling, which is what made them unreadable on narrow cards. */
      .ai-axis { position: absolute; inset: 0; pointer-events: none;
        font-size: 11px; line-height: 1; color: var(--dsw-alias-label-secondary);
        font-variant-numeric: tabular-nums; }
      /* Full gutter width: a 4-digit price (4,800.00) must not wrap, and
         right-aligning against the gutter keeps the labels off the line. */
      .ai-axis .price { position: absolute; left: 0; width: 54px;
        text-align: right; white-space: nowrap; transform: translateY(-50%); }
      .ai-axis .time { position: absolute; bottom: 0; }
      .ai-axis .time.start { left: 54px; }
      .ai-axis .time.end { right: 0; }

      /* Six columns need a floor: below it the table scrolls rather than
         compressing numbers into unreadable slivers. */
      .ai-table-scroll { overflow-x: auto; }
      .ai-table { width: 100%; min-width: 460px; border-collapse: collapse; font-size: 12px; }
      .ai-table th { text-align: left; color: var(--dsw-alias-label-secondary);
        font-weight: 600; font-size: 11px; padding: 8px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
      /* Numeric columns right-align in data, so their headers must too. */
      .ai-table th.num { text-align: right; font-variant-numeric: tabular-nums; }
      .ai-table td { padding: 9px 8px; border-bottom: 1px solid var(--dsw-alias-border-l1);
        font-variant-numeric: tabular-nums; }
      .ai-table tbody tr:nth-child(even) { background: var(--dsw-alias-bg-layer-2); }
      .ai-table tbody tr:hover { background: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-2)); }
      .ai-table tr:last-child td { border-bottom: none; }
      .ai-table .num { text-align: right; }

      /* Spacing comes from the flex container's gap, not per-button margins:
         margins skewed rows and left a ragged last line when they wrapped. */
      .ai-btn { border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary); border-radius: 10px; padding: 9px 18px;
        cursor: pointer; font-size: 12.5px; font-weight: 600; margin: 0;
        transition: border-color .15s, background .15s, color .15s; }
      .ai-btn:hover { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
      .ai-btn:disabled { opacity: .5; cursor: default; }
      .ai-btn.primary { background: var(--dsw-alias-brand-primary);
        border-color: var(--dsw-alias-brand-primary);
        color: var(--dsw-alias-label-primary-foreground, #fff); }
      .ai-btn.primary:hover { opacity: .9; color: var(--dsw-alias-label-primary-foreground, #fff); }
      /* One ring for every control: a keyboard user must always see where
         they are, and colour alone cannot say it. */
      .ai-btn:focus-visible, .ai-tab:focus-visible, .ai-pager .pg-btn:focus-visible,
      .ai-chip-x:focus-visible, .ai-input:focus-visible, .ai-table-scroll:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary);
        outline-offset: 2px; }

      .ai-badge { display: inline-block; padding: 1px 9px; border-radius: 99px; font-size: 11px;
        background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); }
      .ai-badge.ref { border-color: var(--dsw-alias-state-warn-primary);
        color: var(--dsw-alias-state-warn-primary); font-weight: 600; }
      .ai-badge.plan { border-color: var(--dsw-alias-brand-primary);
        color: var(--dsw-alias-brand-primary); }

      .ai-news { list-style: none; margin: 0; padding: 0; }
      .ai-news li { padding: 9px 0; border-bottom: 1px solid var(--dsw-alias-border-l1); line-height: 1.5; }
      .ai-news li:last-child { border-bottom: none; }
      .ai-news a { color: var(--dsw-alias-label-primary); text-decoration: none; font-weight: 500; }
      .ai-news a:hover { color: var(--dsw-alias-brand-primary); }
      .ai-chip { display: inline-block; margin-left: 6px; padding: 0 7px; border-radius: 99px;
        font-size: 11.5px; color: var(--dsw-alias-label-secondary);
        background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); }
      .ai-src { color: var(--dsw-alias-label-secondary); font-size: 11.5px; }

      /* 12px is the floor for Chinese body copy; 10.5px was unreadable. */
      .ai-note { color: var(--dsw-alias-label-secondary); font-size: 12px; margin-top: 8px; }
      .ai-pager { display: flex; align-items: center; justify-content: flex-end;
        gap: 8px; margin-top: 10px; }
      /* 32×28 keeps the pager above the comfortable-tap floor; the glyphs
         themselves are named via aria-label. */
      .ai-pager .pg-btn { width: 32px; height: 28px; padding: 0; border-radius: 7px;
        border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary); cursor: pointer; font-size: 14px; line-height: 1; }
      .ai-pager .pg-btn:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary);
        color: var(--dsw-alias-brand-primary); }
      .ai-pager .pg-btn:disabled { opacity: .35; cursor: default; }
      .ai-pager .pg-label { font-size: 11.5px; color: var(--dsw-alias-label-secondary);
        font-variant-numeric: tabular-nums; min-width: 40px; text-align: center; }
      .ai-reason { color: var(--dsw-alias-label-secondary); line-height: 1.6; }

      .ai-strat-grid { display: flex; gap: 8px; flex-wrap: wrap; margin: 6px 0 2px; }
      .ai-strat-cell { display: inline-flex; gap: 6px; align-items: baseline; padding: 5px 9px;
        border-radius: 8px; background: var(--dsw-alias-bg-layer-2);
        border: 1px solid var(--dsw-alias-border-l1); font-size: 11.5px; }
      .ai-strat-cell .k { color: var(--dsw-alias-label-secondary); white-space: nowrap; }
      .ai-strat-cell .v { font-weight: 600; font-variant-numeric: tabular-nums; }
      .ai-strat-text { color: var(--dsw-alias-label-primary); line-height: 1.6; font-size: 12.5px; }
      .ai-plan { display: flex; gap: 10px; flex-wrap: wrap; align-items: center;
        padding: 8px 10px; margin: 8px 0; border-radius: 8px;
        background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1);
        font-size: 12px; font-variant-numeric: tabular-nums; }
      .ai-plan .k { color: var(--dsw-alias-label-secondary); font-size: 11px; font-weight: 600; }

      .ai-strip { display: flex; gap: 10px; align-items: center; padding: 6px 14px;
        color: var(--dsw-alias-label-secondary); font-size: 12px; font-variant-numeric: tabular-nums;
        flex-wrap: wrap; }
      .ai-strip .ai-strip-title { font-weight: 600; color: var(--dsw-alias-label-primary); }
      .ai-strip .ai-strip-item { display: inline-flex; gap: 6px; align-items: baseline;
        padding: 2px 9px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2);
        border: 1px solid var(--dsw-alias-border-l1); }
      /* No colour here: a rule on the b element would out-specify the
         pnlClass and render every figure in the dock neutral. */
      .ai-strip b { font-weight: 600; }
      .ai-strip .ai-strip-k { font-size: 11px; color: var(--dsw-alias-label-secondary); }

      .ai-input { flex: 1; min-width: 180px; height: 34px; padding: 0 12px;
        box-sizing: border-box; border-radius: 10px;
        border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-primary); font-size: 12.5px; outline: none; }
      .ai-input:focus { border-color: var(--dsw-alias-brand-primary); }
      .ai-wl-search { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; }
      /* Same 34px box as the input, no stray margins: they must sit on one line. */
      .ai-wl-search .ai-btn { margin: 0; height: 34px; padding: 0 18px;
        box-sizing: border-box; white-space: nowrap; }
      .ai-wl-results { list-style: none; margin: 0 0 10px; padding: 0;
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px;
        background: var(--dsw-alias-bg-layer-2); max-height: 210px; overflow: auto; }
      .ai-wl-results li { padding: 4px 8px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
      .ai-wl-results li:last-child { border-bottom: none; }
      .ai-wl-results .ai-btn { margin: 4px 0; width: 100%; text-align: left; border: none;
        background: transparent; padding: 6px 8px; }
      .ai-wl-chips { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin: 6px 0 10px; }
      .ai-chip-x { border: none; background: transparent; color: var(--dsw-alias-label-secondary);
        cursor: pointer; font-size: 13px; line-height: 1; padding: 0 0 0 4px; }
      .ai-chip-x:hover { color: var(--dsw-alias-state-error-primary); }

      .ai-tabs { display: flex; gap: 4px; padding: 4px; margin: 16px 24px 0;
        background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 999px; width: fit-content; max-width: calc(100% - 48px); flex-wrap: wrap; }
      .ai-tab { padding: 7px 16px; border-radius: 999px; cursor: pointer; border: none;
        background: transparent; color: var(--dsw-alias-label-secondary);
        font-size: 13px; font-weight: 600; transition: background .15s, color .15s; }
      .ai-tab:hover { color: var(--dsw-alias-label-primary); }
      /* Foreground token (not #fff): dark-theme brand fills are light, so the
         text must invert with the theme or the active product name goes
         white-on-white (screenshot 2026-11-11). */
      .ai-tab.active { background: var(--dsw-alias-brand-primary);
        color: var(--dsw-alias-label-primary-foreground, #fff); }
    `;

    function Section({ accent, title, right }) {
      return h('div', { className: 'ai-sec' },
        h('span', { className: 'ai-bar' }),
        h('span', null, title),
        right ? h('span', { style: { marginLeft: 'auto' } }, right) : null);
    }

    async function fetchProductState(productId, symbol) {
      const qs = `?product=${encodeURIComponent(productId)}${symbol ? `&symbol=${encodeURIComponent(symbol)}` : ''}`;
      const res = await fetch(`/api/auto-investor/state${qs}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`state http ${res.status}`);
      return res.json();
    }

    function readChartSym(productId) {
      try { return globalThis.localStorage?.getItem(`auto-investor:chart:${productId}`) ?? null; } catch { return null; }
    }

    function writeChartSym(productId, sym) {
      try { globalThis.localStorage?.setItem(`auto-investor:chart:${productId}`, sym); } catch { /* non-fatal */ }
    }

    /**
     * Last good snapshot per product. The product switcher remounts the
     * dashboard (`key: active`), so without this every switch flashed the
     * loading frame for a full round trip. Module-level on purpose: it must
     * outlive the component it was fetched by.
     */
    const stateCache = new Map();

    function Sparkline({ series, currency }) {
      const pts = (series ?? []).filter(p => Number.isFinite(p.price));
      if (pts.length < 2) return h('div', { className: 'ai-empty' }, '暂无行情数据');
      const w = 640;
      const hgt = 190;
      const padX = 12;
      const padY = 22;
      const ys = pts.map(p => p.price);
      const min = Math.min(...ys);
      const max = Math.max(...ys);
      const span = max - min || 1;
      const xOf = (i) => padX + (i / (pts.length - 1)) * (w - padX * 2);
      const yOf = (v) => padY + (1 - (v - min) / span) * (hgt - padY * 2);
      const line = pts.map((p, i) => `${i ? 'L' : 'M'}${xOf(i).toFixed(1)},${yOf(p.price).toFixed(1)}`).join(' ');
      const area = `${line} L${xOf(pts.length - 1).toFixed(1)},${hgt - padY} L${xOf(0).toFixed(1)},${hgt - padY} Z`;
      const lastP = pts[pts.length - 1];
      const tOf = (ts) => {
        if (!Number.isFinite(ts)) return '';
        const d = new Date(ts + 8 * 3600_000);
        const p = (x) => String(x).padStart(2, '0');
        return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
      };
      const up = lastP.price >= pts[0].price;
      // Gridlines at 20/50/80% keep their labels clear of the plot edges; the
      // note below carries the true min/max. Price at f is max − f·span.
      const ticks = [0.2, 0.5, 0.8].map((f) => {
        const y = padY + f * (hgt - padY * 2);
        return { f, y, price: max - f * span, pct: (y / hgt) * 100 };
      });
      return h('div', { className: 'ai-chart-wrap' },
        h('div', { className: 'ai-plot' },
          // Geometry only: no <text>, because viewBox units shrink with the
          // card and a 10px label lands at ~5px on a phone.
          h('svg', {
            viewBox: `0 0 ${w} ${hgt}`,
            className: 'ai-chart',
            'aria-hidden': 'true',
            style: { color: up ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)' },
          },
          ticks.map(t => h('line', {
            key: t.f, className: 'grid', x1: padX, x2: w - padX, y1: t.y, y2: t.y,
          })),
          h('path', { className: 'area', d: area }),
          h('path', { className: 'line', d: line }),
          h('circle', { className: 'last-dot', cx: xOf(pts.length - 1), cy: yOf(lastP.price), r: 3.5 })),
          // Labels sit outside the SVG at a fixed pixel size, in a gutter the
          // plot area is padded away from, so they never scale and never
          // collide with the line.
          h('div', { className: 'ai-axis' },
            ticks.map(t => h('span', {
              key: `p${t.f}`, className: 'price',
              style: { top: `${t.pct.toFixed(2)}%` },
            }, fmt(t.price))),
            h('span', { className: 'time start' }, tOf(pts[0].ts)),
            h('span', { className: 'time end' }, tOf(lastP.ts)))),
        h('div', { className: 'ai-note' },
          `${currency ?? ''} 最新 ${fmt(lastP.price)} · 区间 ${fmt(min)} ~ ${fmt(max)}`));
    }

    function ProductDashboard({ productId }) {
      // Lazy init so a warm cache paints on the very first frame instead of
      // flashing 加载中… after the switcher remounts us.
      const [state, setState] = React.useState(() => stateCache.get(productId) ?? null);
      const [error, setError] = React.useState(null);
      const [notice, setNotice] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      // Which operation is in flight. One boolean cannot say it: without this
      // a pool edit made all three header buttons claim an analysis running.
      const [busyKind, setBusyKind] = React.useState(null);
      const [chartSym, setChartSym] = React.useState(() => readChartSym(productId));
      const [wlQuery, setWlQuery] = React.useState('');
      const [wlResults, setWlResults] = React.useState(null);
      // History pagers — MUST sit with the other hooks, before the early
      // returns below: React requires an identical hook count on every render
      // (state=null loading frame vs loaded frame), or the view crashes black.
      const [verIdx, setVerIdx] = React.useState(0);
      const [reflIdx, setReflIdx] = React.useState(0);
      // Trades and news page in windows rather than truncating silently.
      const [tradeIdx, setTradeIdx] = React.useState(0);
      const [newsIdx, setNewsIdx] = React.useState(0);
      // Re-fetch driver for the error frame's 重试 button.
      const [reloadTick, setReloadTick] = React.useState(0);

      React.useEffect(() => {
        let alive = true;
        const load = async () => {
          try {
            const s = await fetchProductState(productId, chartSym);
            if (alive) { stateCache.set(productId, s); setState(s); setError(null); }
          } catch (e) {
            const msg = String(e?.message ?? e);
            // Console keeps the raw detail; the screen gets errBrief().
            console.warn('[auto-investor] state load failed:', msg);
            if (alive) setError(msg);
          }
        };
        load();
        const timer = setInterval(load, 10_000);
        return () => { alive = false; clearInterval(timer); };
      }, [productId, chartSym, reloadTick]);

      // Feedback clears itself so a stale "分析完成" never reads as current.
      React.useEffect(() => {
        if (!notice) return undefined;
        const t = setTimeout(() => setNotice(null), 6000);
        return () => clearTimeout(t);
      }, [notice]);

      const retry = () => { setError(null); setReloadTick((t) => t + 1); };

      const reload = async () => {
        const s = await fetchProductState(productId, chartSym);
        stateCache.set(productId, s);
        setState(s);
      };

      const act = async (kind) => {
        setBusy(true);
        setBusyKind(kind);
        setNotice(null);
        let succeeded = false;
        try {
          const res = await fetch('/api/auto-investor/action', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ kind, product: productId }),
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok || body.ok === false) throw new Error(body.reason ?? `http ${res.status}`);
          const r = body.result ?? {};
          setNotice({
            kind: 'ok',
            text: kind === 'run'
              ? `分析完成：${r.decision?.action ?? '-'}${r.rejection ? `（${r.rejection}）` : ''}`
              : kind === 'reflect' ? `复盘完成${r.versionCreated ? '，已生成新版本' : ''}` : '已切换循环状态',
          });
          succeeded = true;
        } catch (e) {
          setNotice({ kind: 'err', text: actionErr(e?.message) });
        } finally {
          setBusy(false);
          setBusyKind(null);
        }
        // Refresh on its own: a failed refresh must not overwrite the result
        // the user just earned (the 10s poll recovers anyway).
        if (succeeded) { try { await reload(); } catch { /* non-fatal */ } }
      };

      const watchlistMutate = async (body) => {
        setBusy(true);
        setBusyKind('watchlist');
        setNotice(null);
        let succeeded = false;
        try {
          const res = await fetch('/api/auto-investor/watchlist/edit', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...body, product: productId }),
          });
          const r = await res.json().catch(() => ({}));
          if (!res.ok || r.ok === false) throw new Error(r.error ?? r.reason ?? `http ${res.status}`);
          setNotice({ kind: 'ok', text: `自选池已更新（${r.watchlist.length} 只）` });
          succeeded = true;
        } catch (e) {
          setNotice({ kind: 'err', text: actionErr(e?.message) });
        } finally {
          setBusy(false);
          setBusyKind(null);
        }
        if (succeeded) { try { await reload(); } catch { /* non-fatal */ } }
      };

      const doSearch = async () => {
        const q = wlQuery.trim();
        if (!q) { setWlResults(null); return; }
        try {
          const res = await fetch(`/api/auto-investor/search?product=${encodeURIComponent(productId)}&q=${encodeURIComponent(q)}`, { cache: 'no-store' });
          const body = await res.json().catch(() => ({}));
          setWlResults(body.results ?? []);
        } catch {
          setWlResults([]);
        }
      };

      if (error) {
        const disabled = /unknown product|未启用/.test(error);
        return h('div', { className: 'ai-wrap' }, h('style', null, CSS),
          h('div', { className: 'ai-error', role: 'alert' },
            h('div', { className: 'msg' },
              disabled ? '该产品未启用（可在插件配置 products 中启用）' : loadErrBrief(error)),
            // Retrying cannot enable a product, so only offer it when it helps.
            disabled ? null : h('button', { className: 'ai-btn', onClick: retry }, '重试')));
      }
      if (!state) {
        return h('div', { className: 'ai-wrap' }, h('style', null, CSS),
          h('div', { className: 'ai-loading', role: 'status' }, '加载中…'));
      }

      const p = state.product ?? {};
      const snap = state.snapshot ?? { positions: [] };
      const positions = snap.positions ?? [];
      // Paged history: 策略版本 and 复盘记录 browse newest→oldest (pos 0 =
      // newest), defaulting to the current entry while older ones stay reachable.
      const verPage = pageItem(state.versions, verIdx);
      const reflPage = pageItem(state.reflections, reflIdx);
      // Newest page = the canonical currentVersion; paged-back pages come
      // from the versions array (same source in production).
      const cur = (verPage.pos === 0
        ? (state.currentVersion ?? verPage.item)
        : verPage.item) ?? {};
      const strat = cur.strategy ?? {};
      const fmtQty = (v) => (typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : '--');
      const updated = Number.isFinite(state.quoteTs)
        ? new Date(state.quoteTs).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
        : '--';
      const fx = state.fx?.rate;

      // Real React elements carry children at props.children (never top-level);
      // read that first, fall back to the test double's shape.
      const kidsOf = (el) => {
        if (el == null) return [];
        const c = el.props?.children ?? el.children;
        if (Array.isArray(c)) return c;
        return c == null ? [] : [c];
      };
      // Column alignment follows the data: a column whose cells carry `num`
      // right-aligns, and its header must too (headers used to stay left while
      // values sat right — the header/value misalignment users saw).
      const table = (head, rows, label) => {
        const numCol = head.map((_, i) => rows.some((tr) => {
          const td = kidsOf(tr)[i];
          return td != null && typeof td === 'object'
            && /\bnum\b/.test(td.props?.className ?? '');
        }));
        // A six-column table cannot squish on a phone: it scrolls instead, and
        // the region is focusable so keyboard users can reach the far side.
        return h('div', {
          className: 'ai-table-scroll',
          tabIndex: 0,
          role: 'region',
          'aria-label': label ?? head.join('、'),
        },
        h('table', { className: 'ai-table' },
          h('thead', null, h('tr', null, head.map((x, i) =>
            h('th', { key: x, className: numCol[i] ? 'num' : null, scope: 'col' }, x)))),
          h('tbody', null, rows)));
      };
      const card = (accent, title, right, children) => h('div', { className: `ai-card ai-acc-${accent}` },
        h(Section, { accent, title, right }),
        h('div', { className: 'ai-body' }, ...children));
      // History pager: ‹ older · n/total · › newer (newest page first).
      // Takes callbacks rather than an index setter so pageItem (one item)
      // and pageWindow (a slice) can share it.
      const pager = (page, onOlder, onNewer) => h('div', { className: 'ai-pager' },
        h('button', {
          className: 'pg-btn', type: 'button', 'aria-label': '上一条',
          disabled: !page.canOlder, onClick: onOlder,
        }, '‹'),
        h('span', { className: 'pg-label', 'aria-live': 'polite' }, page.label),
        h('button', {
          className: 'pg-btn', type: 'button', 'aria-label': '下一条',
          disabled: !page.canNewer, onClick: onNewer,
        }, '›'));
      const pill = (cls, text) => h('span', { className: `ai-pill${cls ? ` ${cls}` : ''}` },
        h('span', { className: 'dot' }), text);
      const kpi = (label, value, cls, sub) => h('div', { className: `ai-kpi${cls ? ` ${cls}` : ''}` },
        h('div', { className: 'k' }, label),
        h('div', { className: 'v' }, value),
        sub ? h('div', { className: 's' }, sub) : null);

      // Feedback sits beside the buttons that caused it, not at the foot of
      // the page: the user is looking at the header when an action resolves.
      // Success and failure must not look alike, and the message must be
      // announced without stealing focus.
      const noticeEl = notice
        ? h('div', {
          className: `ai-notice ${notice?.kind === 'err' ? 'err' : 'ok'}`,
          role: 'status',
          'aria-live': 'polite',
        }, notice?.text ?? String(notice ?? ''))
        : null;

      // Only the button whose operation is running reports progress; the
      // others are merely disabled. A pool edit runs none of these, so none
      // may claim otherwise.
      const onRun = busy && busyKind === 'run';
      const onReflect = busy && busyKind === 'reflect';
      const onToggle = busy && (busyKind === 'pause' || busyKind === 'resume');

      const actions = h('div', { className: 'ai-actions' },
        h('button', { className: 'ai-btn primary', disabled: busy, onClick: () => act('run') },
          onRun ? '分析中…' : '立即分析'),
        h('button', { className: 'ai-btn', disabled: busy, onClick: () => act('reflect') },
          onReflect ? '复盘中…' : '立即复盘'),
        h('button', {
          className: 'ai-btn', disabled: busy,
          onClick: () => act(state.paused ? 'resume' : 'pause'),
        }, onToggle ? '处理中…' : (state.paused ? '恢复自动循环' : '暂停自动循环')));

      const header = h('div', { className: 'ai-head' },
        h('div', null,
          h('h2', { className: 'ai-title' }, `自动投资机 · ${p.name ?? productId}`),
          h('div', { className: 'ai-sub' },
            `${snap.currency ?? p.currency ?? ''} 计价 · 行情更新 ${updated}`)),
        h('div', { className: 'ai-head-right' },
          h('div', { className: 'ai-pills' },
            state.tradingNow ? pill('ok', '交易中') : pill('', '休市'),
            state.paused ? pill('warn', '已暂停') : null,
            state.llm ? pill('brand', `模型 ${state.llm.provider}/${state.llm.model}`) : null),
          actions,
          noticeEl));

      const kpis = h('div', { className: 'ai-kpis' },
        kpi('总资产', fmt(snap.totalValue), 'brand hero', fx ? `≈ ¥${fmt(snap.totalValue * fx)}` : null),
        kpi('现金', fmt(snap.cash), null, fx ? `≈ ¥${fmt(snap.cash * fx)}` : null),
        kpi('持仓市值', fmt(snap.positionsValue), null, `${positions.length} 个持仓`),
        // Balances stay unsigned; P&L always carries its sign, so the same
        // figure reads the same in the KPI, the table and the dock.
        kpi('今日收益', signed(snap.todayPnl), pnlClass(snap.todayPnl),
          fx ? `≈ ¥${signed(snap.todayPnl * fx)}` : null),
        kpi('累计收益', signed(snap.totalPnl), pnlClass(snap.totalPnl),
          `已实现 ${signed(snap.realizedPnl)}`));

      // ---- 引擎状态: the four former prose lines, now one card of cells ----
      // Each cell is label / value / detail. Detail strings stay whole so a
      // reader (and a test) can still find "候选率 0%" as one phrase.
      const statusCell = (label, value, sub, cls) =>
        h('div', { className: `ai-status-cell${cls ? ` ${cls}` : ''}` },
          h('div', { className: 'k' }, label),
          h('div', { className: 'v' }, value),
          sub ? h('div', { className: 's' }, sub) : null);

      const statusCells = [];

      if (fx) {
        statusCells.push(statusCell('汇率折算',
          `1 ${snap.currency ?? p.currency ?? ''} = ¥${fmt(fx, 4)}`,
          '折合人民币估算 · 每 30 分钟刷新'));
      }

      // Did the strategy actually beat just holding the asset?
      const bench = state.benchmark;
      if (bench && bench.returnPct != null) {
        const initial = snap.totalValue - snap.totalPnl || 1;
        const stratPct = (snap.totalPnl / initial) * 100;
        const better = stratPct >= bench.returnPct;
        // Design §4.2: both the amount and the percentage — the percentage
        // alone hides how much the strategy actually moved.
        statusCells.push(statusCell('对比买入持有',
          h('span', { className: pnlClass(stratPct) },
            `${signed(snap.totalPnl)} (${signed(stratPct)}%)`),
          h('span', null,
            `买入持有 ${signed(bench.returnPct)}% · `,
            h('span', { className: pnlClass(better ? 1 : -1) }, better ? '跑赢' : '落后'))));
      }

      // Why has / hasn't the engine traded — candidate rate, rejections,
      // signal coverage and how many bars each symbol has vs. what it needs.
      const health = state.health;
      if (health && health.cycles) {
        const rejections = Object.entries(health.rejections ?? {});
        const detail = [
          rejections.length
            ? `拦截 ${rejections.map(([k, v]) => `${k}×${v}`).join('、')}`
            : '无拦截',
          health.signalCoverage != null ? `信号覆盖 ${Math.round(health.signalCoverage * 100)}%` : null,
          health.bars?.length && health.barsRequired
            ? `K线 ${Math.min(...health.bars.map(b => b.bars))}/${health.barsRequired}`
            : null,
        ].filter(Boolean).join(' · ');
        statusCells.push(statusCell(`运行健康 · 近 ${health.cycles} 轮`,
          `候选率 ${Math.round((health.candidateRate ?? 0) * 100)}%`, detail));
      }

      // Macro factors (spec §7): value + 5-day change + data date, one chip
      // each, so three readings sit side by side instead of a bracketed run-on.
      const f = state.factors;
      if (f) {
        const pct = (d) => (Number.isFinite(d) ? `${d >= 0 ? '+' : ''}${d.toFixed(2)}%` : '—');
        const asOf = (x) => (x?.asOf ? String(x.asOf).slice(5) : '');
        // One string per chip so the reading stays a single phrase — splitting
        // label/value across spans would scatter "实际收益率 2.05%" in the DOM.
        const factorChip = (text, x) => h('span', { className: 'ai-strat-cell' },
          h('span', { className: 'v' }, text),
          x?.stale ? h('span', { className: 'stale' }, '过期') : null);
        const chips = [];
        chips.push(f.realYield
          ? factorChip(
            `实际收益率 ${Number.isFinite(f.realYield.value) ? `${f.realYield.value}%` : '—'} · 5日 ${pct(f.realYield.delta5d)} · 截至 ${asOf(f.realYield)}`,
            f.realYield)
          : factorChip('实际收益率 数据不可用', null));
        chips.push(f.usdIndex
          ? factorChip(
            `美元指数 ${Number.isFinite(f.usdIndex.value) ? f.usdIndex.value.toFixed(2) : '—'} · 5日 ${pct(f.usdIndex.delta5d)} · 截至 ${asOf(f.usdIndex)}`,
            f.usdIndex)
          : factorChip('美元指数 数据不可用', null));
        // Stock pools: cross-sectional PE range from the quote map.
        if (state.quote && typeof state.quote === 'object') {
          const pes = Object.values(state.quote)
            .map(q => q?.pe)
            .filter(q => Number.isFinite(q) && q > 0)
            .sort((a, b) => a - b);
          if (pes.length >= 2) chips.push(factorChip(`池内PE ${pes[0].toFixed(1)}~${pes[pes.length - 1].toFixed(1)}`, null));
        }
        statusCells.push(statusCell('宏观因子',
          h('div', { className: 'ai-factor-chips' }, ...chips), null, 'wide'));
      }

      const statusCard = statusCells.length
        ? card('grey', '引擎状态', null, [h('div', { className: 'ai-status-grid' }, ...statusCells)])
        : null;

      const watchlist = state.watchlist ?? [];
      const nameOf = new Map(watchlist.map(w => [w.symbol, w.name]));
      const isMulti = p.kind === 'multi';
      const activeSym = state.chartSymbol ?? watchlist[0]?.symbol ?? '';

      const positionRows = positions.map(pos => h('tr', { key: pos.symbol },
        h('td', null, pos.symbol),
        h('td', null, nameOf.get(pos.symbol) ?? '—'),
        h('td', { className: 'num' }, fmtQty(pos.qty)),
        h('td', { className: 'num' }, fmt(pos.costAvg)),
        h('td', { className: 'num' }, fmt(pos.price)),
        h('td', { className: `num ${pnlClass(pos.pnl)}` }, signed(pos.pnl))));

      const signals = (strat.signals ?? []).map(s => h('div', { key: s.id, className: 'ai-strat-cell' },
        h('span', { className: 'k' }, `${s.id} · 权重 ${s.weight ?? 1}`),
        h('span', { className: 'v' }, paramText(s.params))));

      // Reflection body: explain failures instead of blank lines, and tell a
      // legacy entry (no llmFailed flag) apart from a silent empty critique.
      const reflBody = (r) => {
        if (r.critique) return r.critique;
        if (r.llmFailed) {
          const why = r.failReason === 'llm-error'
            ? `LLM 调用失败${r.failDetail ? `：${r.failDetail}` : ''}`
            : 'LLM 输出不可解析';
          return `复盘未完成（${why}），已安排自动重试`;
        }
        if (r.llmFailed === false) return '无结论（模型未给出评语）';
        return '无结论（历史记录，当时未捕获失败原因）';
      };

      // Browsing one review per page (newest by default); the full journal
      // stays in the API.
      const reflections = [reflPage.item].filter(Boolean).map((r, i) => h('li', { key: i },
        h('div', null,
          h('span', { className: 'ai-src' }, fmtWhen(r.ts)),
          h('span', { className: 'ai-chip' },
            r.trigger === 'loss' ? '亏损触发'
              : r.trigger === 'periodic' ? '定期复盘'
                : r.trigger === 'health' ? '健康诊断' : '手动复盘'),
          r.versionCreated ? h('span', { className: 'ai-chip' }, '新版本') : null),
        h('div', { className: 'ai-strat-text' }, reflBody(r))));

      // Paged in windows of 10 rather than a silent truncation, so the count
      // in the card header can honestly describe what is loaded.
      const tradePage = pageWindow(state.trades ?? [], tradeIdx, 10);
      const trades = tradePage.items.map((t, i) => h('tr', { key: i },
        h('td', null, fmtWhen(t.ts)),
        h('td', { className: t.side === 'buy' ? 'ai-up' : 'ai-down' }, t.side === 'buy' ? '买入' : '卖出'),
        h('td', null, t.symbol ?? '—'),
        h('td', null, t.name || nameOf.get(t.symbol) || '—'),
        h('td', { className: 'num' }, fmt(t.price)),
        h('td', { className: 'num' }, fmt(t.rmb))));

      // The card is titled 最新资讯: show newest-first (dated before
      // estimated), regardless of the relevance ranking used for the prompt.
      const newsSorted = (state.news ?? [])
        .slice()
        .sort((a, b) => (Number(a.tsEstimated) - Number(b.tsEstimated))
          || ((b.ts ?? 0) - (a.ts ?? 0)));
      const newsPage = pageWindow(newsSorted, newsIdx, 8);
      const news = newsPage.items.map((n, i) => h('li', { key: i },
        h('a', { href: n.url, target: '_blank', rel: 'noreferrer' }, plain(n.title)),
        h('div', null,
          h('span', { className: 'ai-src' }, n.source ?? ''),
          h('span', { className: 'ai-chip' }, newsWhen(n) || '—'))));

      const riskLine = strat.risk
        ? h('div', { className: 'ai-plan' },
          h('span', null, h('span', { className: 'k' }, '止损 '), `${strat.risk.stopLossPct ?? '-'}%`),
          h('span', null, h('span', { className: 'k' }, '止盈 '), `${strat.risk.takeProfitPct ?? '-'}%`),
          h('span', null, h('span', { className: 'k' }, '单笔 '),
            strat.risk.perTrade == null ? '-' : fmt(strat.risk.perTrade)),
          h('span', null, h('span', { className: 'k' }, '单标的 '), `${strat.risk.perSymbolPct ?? '-'}%`))
        : null;

      const watchlistCard = isMulti
        ? card('grey', '自选池', h('span', { className: 'ai-src' }, `${watchlist.length}/10 · 引擎仅在池内标的中选股`), [
          h('div', { className: 'ai-wl-search' },
            h('input', {
              className: 'ai-input',
              'aria-label': '搜索自选标的',
              placeholder: '搜索代码或名称，如 00700 / 腾讯',
              value: wlQuery,
              onChange: (e) => setWlQuery(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') doSearch(); },
            }),
            h('button', { className: 'ai-btn', disabled: busy, onClick: doSearch }, '搜索')),
          wlResults
            ? (wlResults.length === 0
              ? h('div', { className: 'ai-note' }, '无匹配结果')
              : h('ul', { className: 'ai-wl-results' }, wlResults.map(r => {
                const added = watchlist.some(w => w.symbol === r.symbol);
                return h('li', { key: r.symbol },
                  h('button', {
                    className: 'ai-btn',
                    disabled: busy || added,
                    onClick: () => {
                      watchlistMutate({ action: 'add', symbol: r.symbol, name: r.name });
                      setWlResults(null);
                      setWlQuery('');
                    },
                  }, `${r.name}（${r.symbol}）${added ? ' · 已在池中' : ''}`));
              })))
            : null,
          h('div', { className: 'ai-wl-chips' },
            watchlist.map(w => h('span', { key: w.symbol, className: 'ai-chip' },
              `${w.name} ${w.symbol}`,
              h('button', {
                className: 'ai-chip-x',
                disabled: busy,
                title: '移出自选池',
                'aria-label': `移出 ${w.name}`,
                onClick: () => watchlistMutate({ action: 'remove', symbol: w.symbol }),
              }, '×')))),
          h('button', { className: 'ai-btn', disabled: busy, onClick: () => watchlistMutate({ action: 'reset' }) }, '恢复默认池'),
        ])
        : null;

      return h('div', { className: 'ai-wrap' },
        h('style', null, CSS),
        header,
        kpis,
        statusCard,
        watchlistCard,

        h('div', { className: 'ai-grid' },
          card('brand', '持仓', h('span', { className: 'ai-src' }, `${positions.length} 个`), [
            positions.length === 0
              ? h('div', { className: 'ai-empty' }, '空仓 — 引擎会在信号满足条件时自动建仓')
              : table(['标的', '名称', '数量', '成本', '现价', '盈亏'], positionRows, '持仓明细'),
          ]),
          card('grey', '行情走势', h('span', { className: 'ai-src' }, activeSym), [
            isMulti && watchlist.length > 0
              ? h('div', { className: 'ai-wl-chips' },
                watchlist.map(w => h('button', {
                  key: w.symbol,
                  className: `ai-tab${w.symbol === activeSym ? ' active' : ''}`,
                  onClick: () => { setChartSym(w.symbol); writeChartSym(productId, w.symbol); },
                }, w.name)))
              : null,
            h(Sparkline, { series: state.series, currency: p.currency }),
          ])),

        h('div', { className: 'ai-grid' },
          card('grey', '策略版本', h('span', { className: 'ai-src' }, `v${cur.id ?? '-'} / 共 ${(state.versions ?? []).length} 个`), [
            riskLine,
            h('div', { className: 'ai-strat-grid' }, signals),
            cur.critique
              ? h('div', { className: 'ai-note' }, `复盘结论：${cur.critique}`)
              : h('div', { className: 'ai-empty' }, '该版本还没有复盘结论'),
            (state.versions ?? []).length > 1
              ? pager(verPage, () => setVerIdx(verPage.pos + 1), () => setVerIdx(verPage.pos - 1))
              : null,
          ]),
          card('grey', '复盘记录', h('span', { className: 'ai-src' }, `共 ${(state.reflections ?? []).length} 次`), [
            (state.reflections ?? []).length === 0
              ? h('div', { className: 'ai-empty' }, '暂无复盘')
              : h('ul', { className: 'ai-news' }, reflections),
            (state.reflections ?? []).length > 1
              ? pager(reflPage, () => setReflIdx(reflPage.pos + 1), () => setReflIdx(reflPage.pos - 1))
              : null,
          ])),

        h('div', { className: 'ai-grid' },
          card('grey', '交易记录', h('span', { className: 'ai-src' }, `最近 ${(state.trades ?? []).length} 笔`), [
            (state.trades ?? []).length === 0
              ? h('div', { className: 'ai-empty' }, '暂无成交')
              : table(['时间', '方向', '标的', '名称', '价格', '金额'], trades, '交易记录'),
            (state.trades ?? []).length > 10
              ? pager(tradePage,
                () => setTradeIdx(tradePage.page + 1),
                () => setTradeIdx(tradePage.page - 1))
              : null,
          ]),
          card('grey', '最新资讯', h('span', { className: 'ai-src' }, `最近 ${(state.news ?? []).length} 条`), [
            (state.news ?? []).length === 0
              ? h('div', { className: 'ai-empty' }, '暂无相关资讯')
              : h('ul', { className: 'ai-news' }, news),
            (state.news ?? []).length > 8
              ? pager(newsPage,
                () => setNewsIdx(newsPage.page + 1),
                () => setNewsIdx(newsPage.page - 1))
              : null,
          ])),

        // The three actions moved into the header; only the standing
        // disclaimer remains, as a quiet footer instead of a card of its own.
        h('div', { className: 'ai-foot' },
          '下单由策略引擎自动执行，用户无需也不能手动买卖；成交受交易时段、手数、费用、涨跌停、单笔与敞口上限约束。'));
    }

    /** One plugin page: a product switcher on top, the selected dashboard below. */
    const FALLBACK_PRODUCTS = [
      { id: 'gold', name: '黄金' },
      { id: 'ashare', name: 'A股' },
      { id: 'us', name: '美股' },
      { id: 'hk', name: '港股' },
    ];

    function AutoInvestorPage() {
      const [products, setProducts] = React.useState(FALLBACK_PRODUCTS);
      const [active, setActive] = React.useState(readActive() ?? 'gold');

      React.useEffect(() => {
        let alive = true;
        fetch('/api/auto-investor/products', { cache: 'no-store' })
          .then(r => (r.ok ? r.json() : null))
          .then((body) => {
            if (!alive || !body?.products?.length) return;
            setProducts(body.products);
            setActive(prev => (body.products.some(p => p.id === prev) ? prev : body.products[0].id));
          })
          .catch(() => { /* keep the static fallback list */ });
        return () => { alive = false; };
      }, []);

      const select = (id) => {
        setActive(id);
        writeActive(id);
      };

      // No <style> here: ProductDashboard and Strip each inject their own, so
      // this page would only duplicate it in the same document.
      return h('div', null,
        h('div', { className: 'ai-tabs' },
          products.map(p => h('button', {
            key: p.id,
            className: `ai-tab${p.id === active ? ' active' : ''}`,
            onClick: () => select(p.id),
          }, p.name))),
        h(ProductDashboard, { key: active, productId: active }));
    }

    function readActive() {
      try { return globalThis.localStorage?.getItem('auto-investor:product') ?? null; } catch { return null; }
    }

    function writeActive(id) {
      try { globalThis.localStorage?.setItem('auto-investor:product', id); } catch { /* non-fatal */ }
    }

    function Strip() {
      const [states, setStates] = React.useState(null);
      React.useEffect(() => {
        let alive = true;
        const load = async () => {
          try {
            const res = await fetch('/api/auto-investor/products', { cache: 'no-store' });
            if (!res.ok) return;
            const { products } = await res.json();
            const list = (products ?? []).slice(0, 4);
            const loaded = await Promise.all(list.map(async (p) => {
              try {
                return await fetchProductState(p.id);
              } catch {
                return null;
              }
            }));
            if (alive) setStates(loaded.filter(Boolean));
          } catch { /* strip is decorative */ }
        };
        load();
        const t = setInterval(load, 20_000);
        return () => { alive = false; clearInterval(t); };
      }, []);
      if (!states?.length) return null;
      return h('div', { className: 'ai-strip' },
        h('style', null, CSS),
        h('span', { className: 'ai-strip-title' }, '自动投资机'),
        ...states.map((s) => {
          const cur = s.snapshot?.currency;
          // A bare number says nothing: name the figure and sign it, so the
          // dock reads without relying on colour.
          return h('span', {
            key: s.product?.id,
            className: 'ai-strip-item',
            title: cur ? `${cur} 计价 · 累计收益` : '累计收益',
          },
          s.product?.name ?? '',
          h('span', { className: 'ai-strip-k' }, '累计'),
          h('b', { className: pnlClass(s.snapshot?.totalPnl) }, signed(s.snapshot?.totalPnl)));
        }));
    }

    return {
      pageItem,
      pageWindow,
      fmt,
      signed,
      fmtWhen,
      actionErr,
      stateCache,
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = (zh, en) => {
          try {
            const loc = ctx.get('locale')?.getSnapshot?.()?.locale ?? 'zh';
            return loc.startsWith('zh') ? zh : en;
          } catch {
            return zh;
          }
        };
        // One plugin page with an in-page product switcher (single tab).
        ctx.effect(() => ctx.slots.inject('conversation.view', () =>
          ctx.slots.register({
            name: 'conversation.view',
            id: 'auto-investor-dashboard',
            order: 40,
            label: () => t('自动投资机', 'Auto investor'),
          }, AutoInvestorPage)), 'auto-investor: dashboard view');
        ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register({
            name: 'conversation.composer.dock',
            id: 'auto-investor-strip',
            order: 40,
          }, Strip)), 'auto-investor: composer strip');
      },
    };
  },
});
