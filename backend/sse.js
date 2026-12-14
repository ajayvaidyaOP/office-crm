/**
 * Server-Sent Events hub — real-time push for chat messages and notifications.
 *
 * The app is same-origin; EventSource reconnects automatically. Auth rides the
 * query-token channel (`?access_token=`) because EventSource cannot set
 * headers. Broadcasts go to every connected client; callers keep payloads
 * small and side-effect free.
 */
const clients = new Map(); // employeeId -> Set<res>
const MAX_CLIENTS = 256;
const HEARTBEAT_MS = 25000;
const clientCount = () => {
  let n = 0;
  for (const set of clients.values()) n += set.size;
  return n;
};

function sseHandler(req, res) {
  if (clientCount() >= MAX_CLIENTS) {
    return res.status(503).json({ error: 'Too many live connections. Try again shortly.' });
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  const who = req.employee && req.employee.id ? req.employee.id : 0;
  if (!clients.has(who)) clients.set(who, new Set());
  clients.get(who).add(res);

  const heartbeat = setInterval(() => {
    try {
      res.write(': hb\n\n');
    } catch (_) {
      /* connection gone */
    }
  }, HEARTBEAT_MS);

  req.on('close', () => {
    clearInterval(heartbeat);
    const set = clients.get(who);
    if (set) {
      set.delete(res);
      if (!set.size) clients.delete(who);
    }
    try {
      res.end();
    } catch (_) {
      /* already closed */
    }
  });
}

/**
 * broadcast(event, data) — send to every connected client.
 * broadcast(event, data, employeeId) — send only to that member's tabs.
 */
function broadcast(event, data, employeeId = null) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const send = (res) => {
    try {
      res.write(payload);
      return true;
    } catch (_) {
      return false;
    }
  };
  for (const [who, set] of clients) {
    if (employeeId != null && who !== employeeId) continue;
    for (const res of [...set]) {
      if (!send(res)) set.delete(res);
    }
    if (!set.size) clients.delete(who);
  }
}

module.exports = { sseHandler, broadcast };
