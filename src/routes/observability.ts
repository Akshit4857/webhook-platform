import { Router, Request, Response } from "express";
import { db } from "../db";

export const observabilityRouter = Router();

// ── GET /stats ────────────────────────────────────────────────────────────────
observabilityRouter.get("/stats", (_req: Request, res: Response) => {
  // Events by status
  const eventStatusRows = db
    .prepare("SELECT status, COUNT(*) AS count FROM events GROUP BY status")
    .all() as { status: string; count: number }[];

  const eventsByStatus: Record<string, number> = {
    pending: 0,
    delivering: 0,
    delivered: 0,
    failed: 0,
    dead_lettered: 0,
  };

  let totalEvents = 0;
  for (const row of eventStatusRows) {
    eventsByStatus[row.status] = row.count;
    totalEvents += row.count;
  }

  // Endpoints total + active
  const endpointCounts = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active
       FROM endpoints`
    )
    .get() as { total: number; active: number | null };

  // Deliveries success vs failed (all-time)
  const deliveryCounts = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success,
              SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
       FROM deliveries`
    )
    .get() as { total: number; success: number | null; failed: number | null };

  const successCount = deliveryCounts.success ?? 0;
  const failedCount = deliveryCounts.failed ?? 0;
  const totalDeliveries = deliveryCounts.total ?? 0;

  res.json({
    events: {
      total: totalEvents,
      byStatus: eventsByStatus,
    },
    endpoints: {
      total: endpointCounts.total ?? 0,
      active: endpointCounts.active ?? 0,
      inactive: (endpointCounts.total ?? 0) - (endpointCounts.active ?? 0),
    },
    deliveries: {
      total: totalDeliveries,
      success: successCount,
      failed: failedCount,
      successRatePct:
        totalDeliveries > 0
          ? Math.round((successCount / totalDeliveries) * 100)
          : 0,
    },
  });
});

// ── GET /activity?limit=20 ────────────────────────────────────────────────────
observabilityRouter.get("/activity", (req: Request, res: Response) => {
  const limitParam = parseInt(req.query.limit as string, 10);
  const limit = !isNaN(limitParam) && limitParam > 0 ? Math.min(limitParam, 100) : 20;

  const rows = db
    .prepare(
      `SELECT d.id AS delivery_id,
              d.event_id,
              e.type AS event_type,
              d.endpoint_id,
              ep.url AS endpoint_url,
              d.attempt,
              d.status,
              d.http_status,
              d.error_message,
              d.attempted_at,
              d.duration_ms
       FROM deliveries d
       LEFT JOIN events e ON e.id = d.event_id
       LEFT JOIN endpoints ep ON ep.id = d.endpoint_id
       ORDER BY d.attempted_at DESC
       LIMIT ?`
    )
    .all(limit) as {
    delivery_id: string;
    event_id: string;
    event_type: string | null;
    endpoint_id: string;
    endpoint_url: string | null;
    attempt: number | null;
    status: string;
    http_status: number | null;
    error_message: string | null;
    attempted_at: string;
    duration_ms: number;
  }[];

  res.json(
    rows.map((r) => ({
      deliveryId: r.delivery_id,
      eventId: r.event_id,
      eventType: r.event_type ?? "unknown",
      endpointId: r.endpoint_id,
      endpointUrl: r.endpoint_url ?? "unknown",
      attempt: r.attempt ?? 1,
      status: r.status,
      httpStatus: r.http_status,
      attemptedAt: r.attempted_at,
      durationMs: r.duration_ms,
      errorMessage: r.error_message
        ? r.error_message.length > 80
          ? r.error_message.slice(0, 80) + "..."
          : r.error_message
        : null,
    }))
  );
});

// ── GET /dashboard ────────────────────────────────────────────────────────────
observabilityRouter.get("/dashboard", (_req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Webhook Platform — Dashboard</title>
  <style>
    /* Hallmark · shape: app screen · genre: modern-minimal · theme: monochrome (by request) · built: the project · redesign: full · v2.0.0 */
    /* Critique: Stark white-and-black utilitarian console; no gradients, no emojis, sentence-case untracked labels, tabular numerals. */
    :root {
      --bg: #ffffff;
      --surface: #fafafa;
      --ink: #0a0a0a;
      --muted: #525252;
      --border: #e5e5e5;
      --border-strong: #0a0a0a;
      --hover: #f4f4f5;
      --accent: #0a0a0a;
      --accent-ink: #ffffff;
      --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --radius: 4px;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }

    html, body {
      overflow-x: clip;
      background: var(--bg);
      color: var(--ink);
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }

    body {
      padding: 32px 24px 64px;
      max-width: 1200px;
      margin: 0 auto;
    }

    :focus-visible {
      outline: 2px solid var(--ink);
      outline-offset: 2px;
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        transition-duration: 0.01ms !important;
        animation-duration: 0.01ms !important;
      }
    }

    header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      flex-wrap: wrap;
      gap: 16px;
      padding-bottom: 20px;
      margin-bottom: 24px;
      border-bottom: 1px solid var(--border-strong);
    }

    h1 {
      font-size: 20px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: var(--ink);
    }

    .subtitle {
      font-size: 13px;
      color: var(--muted);
      margin-top: 2px;
    }

    .controls {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }

    .meta-text {
      font-size: 12px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }

    .toggle-label {
      font-size: 13px;
      color: var(--muted);
      display: inline-flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
      min-height: 36px;
    }

    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 36px;
      padding: 0 14px;
      border-radius: var(--radius);
      font-family: var(--font-sans);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      border: 1px solid var(--border-strong);
      background: var(--bg);
      color: var(--ink);
      transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
    }

    .btn:hover { background: var(--hover); }

    .btn-primary {
      background: var(--accent);
      color: var(--accent-ink);
      border-color: var(--accent);
    }

    .btn-primary:hover {
      background: var(--muted);
      border-color: var(--muted);
    }

    .btn-sm {
      height: 30px;
      padding: 0 10px;
      font-size: 12px;
      border-color: var(--border);
    }

    .btn-sm:hover {
      border-color: var(--border-strong);
    }

    /* Demo launcher */
    .demo-panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px 20px;
      margin-bottom: 24px;
    }

    .demo-header {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 12px;
    }

    .demo-title {
      font-size: 14px;
      font-weight: 600;
      color: var(--ink);
    }

    .demo-sub {
      font-size: 12px;
      color: var(--muted);
    }

    .demo-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .demo-status {
      margin-top: 12px;
      padding: 12px 14px;
      border-radius: var(--radius);
      font-size: 13px;
      background: var(--bg);
      border: 1px solid var(--border-strong);
      color: var(--ink);
      display: none;
    }

    .trace-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 10px;
    }

    .trace-steps {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }

    .trace-step {
      padding: 6px 10px;
      border: 1px solid var(--border);
      border-radius: var(--radius);
      font-size: 12px;
      background: var(--surface);
      font-variant-numeric: tabular-nums;
    }

    .trace-step-ok {
      background: var(--ink);
      color: var(--bg);
      border-color: var(--ink);
    }

    /* Summary stat row */
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 12px;
      margin-bottom: 24px;
    }

    .card {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px;
    }

    .card-title {
      font-size: 12px;
      font-weight: 500;
      color: var(--muted);
      margin-bottom: 6px;
    }

    .card-value {
      font-size: 28px;
      font-weight: 600;
      line-height: 1.15;
      color: var(--ink);
      font-variant-numeric: tabular-nums;
    }

    .card-sub {
      font-size: 12px;
      color: var(--muted);
      margin-top: 6px;
      font-variant-numeric: tabular-nums;
    }

    /* Manual replay bar */
    .replay-bar {
      display: flex;
      gap: 8px;
      margin-bottom: 28px;
      padding: 12px 16px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      align-items: center;
      flex-wrap: wrap;
    }

    .replay-label {
      font-size: 13px;
      font-weight: 500;
      color: var(--ink);
      margin-right: 4px;
    }

    .input {
      height: 36px;
      background: var(--bg);
      border: 1px solid var(--border);
      padding: 0 10px;
      border-radius: var(--radius);
      color: var(--ink);
      font-family: var(--font-mono);
      font-size: 12px;
      flex: 1;
      min-width: 200px;
    }

    .input:focus {
      border-color: var(--border-strong);
      outline: none;
    }

    /* Sections & tables */
    .section-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 10px;
    }

    .section-title {
      font-size: 15px;
      font-weight: 600;
      color: var(--ink);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .table-container {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      overflow-x: auto;
      margin-bottom: 28px;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      text-align: left;
      font-size: 13px;
    }

    th {
      background: var(--surface);
      padding: 10px 14px;
      color: var(--muted);
      font-weight: 500;
      font-size: 12px;
      border-bottom: 1px solid var(--border);
      white-space: nowrap;
    }

    td {
      padding: 10px 14px;
      border-bottom: 1px solid var(--border);
      color: var(--ink);
      vertical-align: middle;
    }

    tr:last-child td { border-bottom: none; }
    tbody tr:hover td { background: var(--surface); }

    .mono {
      font-family: var(--font-mono);
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }

    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: var(--radius);
      font-size: 12px;
      font-weight: 500;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--ink);
      white-space: nowrap;
    }

    .badge-solid {
      background: var(--ink);
      color: var(--bg);
      border-color: var(--ink);
    }

    .badge-muted {
      background: var(--surface);
      color: var(--muted);
      border-color: var(--border);
    }

    .action-group {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }

    .empty-state {
      padding: 28px 16px;
      text-align: center;
      color: var(--muted);
      font-size: 13px;
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Webhook Platform</h1>
      <p class="subtitle">Send an event, sign it, retry failures automatically, and recover dead letters.</p>
    </div>
    <div class="controls">
      <span id="lastUpdated" class="meta-text">Updating...</span>
      <button class="btn" onclick="fetchData()">Refresh</button>
      <label class="toggle-label">
        <input type="checkbox" id="autoRefresh" checked> Auto-refresh (2s)
      </label>
    </div>
  </header>

  <!-- 1-Click Live Demo Launcher -->
  <section class="demo-panel" aria-label="Live demo launcher">
    <div class="demo-header">
      <span class="demo-title">Try a live scenario (no external server needed)</span>
      <span class="demo-sub">Mock receivers at <code class="mono" id="demoBaseUrl"></code></span>
    </div>
    <div class="demo-actions">
      <button class="btn btn-primary" onclick="runDemo('success')">1. Normal delivery (200 OK)</button>
      <button class="btn" onclick="runDemo('flaky')">2. Flaky server (fails 2x, succeeds 3rd)</button>
      <button class="btn" onclick="runDemo('fail')">3. Broken server (fails 5x to DLQ)</button>
    </div>
    <div class="demo-status" id="demoStatus" role="status" aria-live="polite"></div>
  </section>

  <!-- Summary Cards -->
  <section class="grid" aria-label="Summary metrics">
    <div class="card">
      <div class="card-title">Total events</div>
      <div class="card-value" id="totalEvents">0</div>
      <div class="card-sub" id="eventsSub">Loading...</div>
    </div>
    <div class="card">
      <div class="card-title">Delivered</div>
      <div class="card-value" id="deliveredEvents">0</div>
      <div class="card-sub">Completed</div>
    </div>
    <div class="card">
      <div class="card-title">Dead-lettered</div>
      <div class="card-value" id="deadEvents">0</div>
      <div class="card-sub">Exhausted retries</div>
    </div>
    <div class="card">
      <div class="card-title">Endpoints</div>
      <div class="card-value" id="totalEndpoints">0</div>
      <div class="card-sub" id="endpointsSub">Active</div>
    </div>
    <div class="card">
      <div class="card-title">Delivery success rate</div>
      <div class="card-value" id="successRate">0%</div>
      <div class="card-sub" id="deliveriesSub">0 attempts</div>
    </div>
  </section>

  <!-- Manual Replay Tool -->
  <div class="replay-bar">
    <span class="replay-label">Manual replay</span>
    <input class="input" id="manualEventId" placeholder="Event ID (UUID)" aria-label="Event ID">
    <input class="input" id="manualEndpointId" placeholder="Optional target Endpoint ID" aria-label="Optional target Endpoint ID">
    <button class="btn btn-primary" onclick="triggerManualReplay()">Replay event</button>
  </div>

  <!-- Dead-Letter Queue Section -->
  <div class="section-header">
    <div class="section-title">
      <span>Dead-letter queue</span>
      <span class="badge" id="deadCountBadge">0</span>
    </div>
  </div>
  <div class="table-container">
    <table>
      <thead>
        <tr>
          <th>Event ID</th>
          <th>Type</th>
          <th>Attempts</th>
          <th>Last error</th>
          <th>Endpoint</th>
          <th>Created</th>
          <th>Action</th>
        </tr>
      </thead>
      <tbody id="deadLettersBody">
        <tr><td colspan="7" class="empty-state">No dead-lettered events.</td></tr>
      </tbody>
    </table>
  </div>

  <!-- Recent Activity Section -->
  <div class="section-header">
    <div class="section-title">
      <span>Recent delivery activity</span>
    </div>
    <span class="meta-text">Latest 20 attempts</span>
  </div>
  <div class="table-container">
    <table>
      <thead>
        <tr>
          <th>Time</th>
          <th>Status</th>
          <th>Event type</th>
          <th>Attempt</th>
          <th>HTTP</th>
          <th>Duration</th>
          <th>Endpoint</th>
          <th>Event ID</th>
          <th>Error</th>
        </tr>
      </thead>
      <tbody id="activityBody">
        <tr><td colspan="9" class="empty-state">Loading activity...</td></tr>
      </tbody>
    </table>
  </div>

  <script>
    document.getElementById('demoBaseUrl').innerText = window.location.origin + '/mock/*';
    let trackedEventId = null;

    function showBanner(msg) {
      const el = document.getElementById('demoStatus');
      el.style.display = 'block';
      el.innerHTML = msg;
    }

    async function renderTrackedEvent() {
      if (!trackedEventId) return;
      try {
        const [evtRes, delRes] = await Promise.all([
          fetch('/events/' + trackedEventId),
          fetch('/deliveries?eventId=' + trackedEventId)
        ]);
        if (!evtRes.ok || !delRes.ok) return;
        const evt = await evtRes.json();
        const attempts = (await delRes.json()).slice().reverse();

        const statusBadge = evt.status === 'delivered'
          ? '<span class="badge badge-solid">delivered</span>'
          : '<span class="badge">' + escapeHtml(evt.status) + '</span>';

        const stepsHtml = attempts.length === 0
          ? '<span class="meta-text">Queued, sending first attempt...</span>'
          : attempts.map(a => {
              const cls = a.status === 'success' ? 'trace-step trace-step-ok' : 'trace-step';
              const code = a.httpStatus ? 'HTTP ' + a.httpStatus : 'Network error';
              return '<span class="' + cls + '">Attempt ' + a.attempt + ': ' + code + ' (' + a.durationMs + 'ms)</span>';
            }).join('');

        const replayBtn = (evt.status === 'dead_lettered' || evt.status === 'failed')
          ? '<button class="btn btn-primary btn-sm" data-id="' + escapeHtml(evt.id) + '" onclick="fixAndReplay(this.dataset.id)">Fix target & Replay</button>'
          : '';

        showBanner(
          '<div class="trace-header">' +
            '<div><strong>Live event:</strong> <code class="mono">' + evt.id + '</code> ' + statusBadge + '</div>' +
            replayBtn +
          '</div>' +
          '<div class="trace-steps">' + stepsHtml + '</div>'
        );
      } catch (err) {
        console.error('Failed to render tracked event:', err);
      }
    }

    async function ensureMockEndpoint(mode) {
      const targetUrl = window.location.origin + '/mock/' + mode;
      const listRes = await fetch('/endpoints');
      const endpoints = await listRes.json();
      const existing = endpoints.find(e => e.url === targetUrl && e.isActive);
      if (existing) return existing;

      const createRes = await fetch('/endpoints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: targetUrl })
      });
      return createRes.json();
    }

    async function runDemo(mode) {
      try {
        showBanner('Dispatching signed event to <code class="mono">/mock/' + mode + '</code>...');
        const ep = await ensureMockEndpoint(mode);

        const typeMap = {
          success: 'demo.order_paid',
          flaky: 'demo.flaky_retry',
          fail: 'demo.dead_letter_test'
        };

        const evtRes = await fetch('/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: typeMap[mode] || 'demo.event',
            payload: { demoMode: mode, amount: 199, triggeredAt: new Date().toISOString() }
          })
        });
        const evt = await evtRes.json();
        trackedEventId = evt.id;

        await fetch('/deliveries', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ eventId: evt.id, endpointId: ep.id })
        });

        fetchData();
      } catch (err) {
        showBanner('Error: ' + escapeHtml(err.message));
      }
    }

    async function fixAndReplay(eventId) {
      try {
        showBanner('Replaying <code class="mono">' + eventId + '</code> to <code class="mono">/mock/success</code>...');
        const ep = await ensureMockEndpoint('success');
        await replayEvent(eventId, ep.id);
      } catch (err) {
        showBanner('Replay error: ' + escapeHtml(err.message));
      }
    }

    async function fetchData() {
      try {
        const [statsRes, actRes, deadRes] = await Promise.all([
          fetch('/stats'),
          fetch('/activity?limit=20'),
          fetch('/dead-letters')
        ]);

        if (!statsRes.ok || !actRes.ok || !deadRes.ok) {
          throw new Error('Failed to load dashboard data');
        }

        const stats = await statsRes.json();
        const activity = await actRes.json();
        const deadLetters = await deadRes.json();

        // Update cards
        document.getElementById('totalEvents').innerText = stats.events.total;
        document.getElementById('eventsSub').innerText =
          \`\${stats.events.byStatus.pending || 0} pending, \${stats.events.byStatus.delivering || 0} delivering\`;
        document.getElementById('deliveredEvents').innerText = stats.events.byStatus.delivered || 0;
        document.getElementById('deadEvents').innerText = stats.events.byStatus.dead_lettered || 0;
        document.getElementById('totalEndpoints').innerText = stats.endpoints.total;
        document.getElementById('endpointsSub').innerText = \`\${stats.endpoints.active} active, \${stats.endpoints.inactive} inactive\`;
        document.getElementById('successRate').innerText = \`\${stats.deliveries.successRatePct}%\`;
        document.getElementById('deliveriesSub').innerText = \`\${stats.deliveries.success} success, \${stats.deliveries.failed} failed\`;
        document.getElementById('deadCountBadge').innerText = deadLetters.length;
        document.getElementById('lastUpdated').innerText = 'Updated ' + new Date().toLocaleTimeString();

        renderTrackedEvent();

        // Render Dead Letters Table
        const dlBody = document.getElementById('deadLettersBody');
        if (deadLetters.length === 0) {
          dlBody.innerHTML = '<tr><td colspan="7" class="empty-state">No dead-lettered events.</td></tr>';
        } else {
          dlBody.innerHTML = deadLetters.map(d => \`
            <tr>
              <td class="mono">\${d.id}</td>
              <td>\${escapeHtml(d.type)}</td>
              <td><span class="badge">\${d.totalAttempts} / 5</span></td>
              <td class="mono">\${escapeHtml(d.lastError || (d.lastHttpStatus ? 'HTTP ' + d.lastHttpStatus : 'Unknown error'))}</td>
              <td class="mono">\${escapeHtml(d.endpointId || 'n/a')}</td>
              <td class="meta-text">\${new Date(d.createdAt).toLocaleTimeString()}</td>
              <td>
                <div class="action-group">
                  <button class="btn btn-sm" onclick="replayEvent('\${d.id}')">Replay</button>
                  <button class="btn btn-primary btn-sm" onclick="fixAndReplay('\${d.id}')">Replay to /mock/success</button>
                </div>
              </td>
            </tr>
          \`).join('');
        }

        // Render Activity Table
        const actBody = document.getElementById('activityBody');
        if (activity.length === 0) {
          actBody.innerHTML = '<tr><td colspan="9" class="empty-state">No delivery activity recorded yet.</td></tr>';
        } else {
          actBody.innerHTML = activity.map(a => {
            const statusBadge = a.status === 'success'
              ? '<span class="badge badge-solid">success</span>'
              : '<span class="badge">failed</span>';
            const httpBadge = a.httpStatus
              ? \`<span class="mono">\${a.httpStatus}</span>\`
              : '<span class="meta-text">n/a</span>';
            return \`
              <tr>
                <td class="meta-text">\${new Date(a.attemptedAt).toLocaleTimeString()}</td>
                <td>\${statusBadge}</td>
                <td>\${escapeHtml(a.eventType)}</td>
                <td><span class="badge badge-muted">\${a.attempt}/5</span></td>
                <td>\${httpBadge}</td>
                <td class="mono">\${a.durationMs}ms</td>
                <td class="mono" title="\${escapeHtml(a.endpointUrl)}">\${escapeHtml(a.endpointUrl.slice(0, 35))}\${a.endpointUrl.length > 35 ? '...' : ''}</td>
                <td class="mono">\${a.eventId.slice(0, 8)}...</td>
                <td class="meta-text">\${escapeHtml(a.errorMessage || '—')}</td>
              </tr>
            \`;
          }).join('');
        }
      } catch (err) {
        console.error('Failed to refresh dashboard data:', err);
        document.getElementById('lastUpdated').innerText = 'Refresh failed';
      }
    }

    async function replayEvent(eventId, endpointId) {
      try {
        const body = endpointId ? { endpointId } : {};
        const res = await fetch('/events/' + eventId + '/replay', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const data = await res.json();
        if (res.ok) {
          trackedEventId = eventId;
          showBanner('Replayed <code class="mono">' + eventId + '</code> (status: ' + escapeHtml(data.status) + ').');
          fetchData();
        } else {
          showBanner('Replay failed: ' + escapeHtml(data.error || 'Unknown error'));
        }
      } catch (err) {
        showBanner('Replay error: ' + escapeHtml(err.message));
      }
    }

    function triggerManualReplay() {
      const eventId = document.getElementById('manualEventId').value.trim();
      const endpointId = document.getElementById('manualEndpointId').value.trim();
      if (!eventId) {
        showBanner('Enter an Event ID to replay.');
        return;
      }
      replayEvent(eventId, endpointId || undefined);
    }

    function escapeHtml(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    }

    // Initial load
    fetchData();

    // Auto-refresh loop
    setInterval(() => {
      if (document.getElementById('autoRefresh').checked) {
        fetchData();
      }
    }, 2000);
  </script>
</body>
</html>`);
});
