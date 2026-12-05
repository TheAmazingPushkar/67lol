(() => {
  const C = {
    bg: "#0a1420", surface: "#111f2e", line: "#22384f", text: "#e6eef6", muted: "#8ea3b8",
    water: "#38bdf8", ok: "#34d399", warn: "#f59e0b", bad: "#f43f5e",
    reservoir: "#1d4ed8", treatment: "#0d9488", tank: "#06b6d4",
  };
  const TYPES = {
    RESERVOIR: { label: "Reservoir", prefix: "Reservoir" },
    TREATMENT: { label: "Treatment Plant", prefix: "Treatment" },
    TANK: { label: "Overhead Tank", prefix: "Tank" },
    NEIGHBOURHOOD: { label: "Neighbourhood", prefix: "Ward" },
  };
  const STATUSES = ["ACTIVE", "LEAKING", "BLOCKED", "MAINTENANCE"];
  const WEIGHT = { ACTIVE: 1, LEAKING: 5, BLOCKED: Infinity, MAINTENANCE: Infinity };
  const NODE_R = 17;

  const state = {
    nodes: [], edges: [], nextId: 1,
    mode: "select", addType: "NEIGHBOURHOOD",
    selected: null, pendingFrom: null,
    route: null, routeStart: 0,
    showCritical: true,
    analysis: null, drag: null, hover: null,
  };

  // ---------- Graph model ----------
  const uid = (p) => `${p}${state.nextId++}`;
  const nodeById = (id) => state.nodes.find((n) => n.id === id);
  const edgeById = (id) => state.edges.find((e) => e.id === id);
  const usable = (e) => e.status === "ACTIVE" || e.status === "LEAKING";

  function addNode(type, name, x, y) {
    const n = { id: uid("n"), type, name, x, y, status: "SUPPLIED" };
    state.nodes.push(n);
    return n;
  }
  function addEdge(from, to, capacity = 100, status = "ACTIVE") {
    if (from === to || state.edges.some((e) => e.from === from && e.to === to)) return null;
    const e = { id: uid("e"), from, to, capacity, status };
    state.edges.push(e);
    return e;
  }

  function buildAdjacency(filter, skipId) {
    const adj = new Map(state.nodes.map((n) => [n.id, []]));
    for (const e of state.edges) {
      if (e.id === skipId || !filter(e)) continue;
      adj.get(e.from)?.push(e);
    }
    return adj;
  }

  // BFS from every reservoir
  function reach(filter, skipId) {
    const adj = buildAdjacency(filter, skipId);
    const seen = new Set();
    const queue = state.nodes.filter((n) => n.type === "RESERVOIR").map((n) => n.id);
    queue.forEach((id) => seen.add(id));
    while (queue.length) {
      const u = queue.shift();
      for (const e of adj.get(u) || []) {
        if (!seen.has(e.to)) { seen.add(e.to); queue.push(e.to); }
      }
    }
    return seen;
  }

  // Dijkstra from a virtual super-source connected to all reservoirs
  function dijkstra(targetId, weightFn) {
    const dist = new Map(), prev = new Map(), done = new Set();
    state.nodes.forEach((n) => dist.set(n.id, n.type === "RESERVOIR" ? 0 : Infinity));
    const adj = buildAdjacency((e) => Number.isFinite(weightFn(e)));
    while (true) {
      let u = null, best = Infinity;
      for (const [id, d] of dist) if (!done.has(id) && d < best) { best = d; u = id; }
      if (u === null) break;
      if (u === targetId) break;
      done.add(u);
      for (const e of adj.get(u) || []) {
        const nd = best + weightFn(e);
        if (nd < dist.get(e.to)) { dist.set(e.to, nd); prev.set(e.to, e); }
      }
    }
    if (!Number.isFinite(dist.get(targetId))) return null;
    const path = [];
    let cur = targetId;
    while (prev.has(cur)) { const e = prev.get(cur); path.unshift(e); cur = e.from; }
    return { edges: path, cost: dist.get(targetId) };
  }

  function analyze() {
    const full = reach(usable);
    const clean = reach((e) => e.status === "ACTIVE");
    for (const n of state.nodes) {
      n.status = !full.has(n.id) ? "DISCONNECTED" : clean.has(n.id) ? "SUPPLIED" : "REDUCED_FLOW";
    }

    // Single point of failure: usable pipes whose loss isolates a supplied neighbourhood
    const critical = new Map();
    for (const e of state.edges) {
      if (!usable(e) || !full.has(e.from)) continue;
      const r = reach(usable, e.id);
      const lost = state.nodes.filter((n) => n.type === "NEIGHBOURHOOD" && full.has(n.id) && !r.has(n.id));
      if (lost.length) critical.set(e.id, lost.length);
    }

    // Reroutes: neighbourhoods served by a path different from their baseline shortest route
    let reroutes = 0;
    const hoods = state.nodes.filter((n) => n.type === "NEIGHBOURHOOD");
    for (const n of hoods) {
      if (n.status === "DISCONNECTED") continue;
      const base = dijkstra(n.id, () => 1);
      const now = dijkstra(n.id, (e) => WEIGHT[e.status]);
      if (base && now && base.edges.map((e) => e.id).join() !== now.edges.map((e) => e.id).join()) reroutes++;
    }

    state.analysis = {
      flowing: new Set(state.edges.filter((e) => usable(e) && full.has(e.from)).map((e) => e.id)),
      critical,
      connected: state.nodes.filter((n) => n.status !== "DISCONNECTED").length,
      affected: hoods.filter((n) => n.status !== "SUPPLIED"),
      unavailable: state.edges.filter((e) => !usable(e)).length,
      leaking: state.edges.filter((e) => e.status === "LEAKING").length,
      reroutes,
    };
    renderSidebar();
  }

  // ---------- Presets ----------
  function loadBase() {
    state.nodes = []; state.edges = []; state.nextId = 1;
    state.selected = null; state.route = null; state.pendingFrom = null;
    const R = addNode("RESERVOIR", "Central Reservoir", 0.08, 0.5);
    const TA = addNode("TREATMENT", "Treatment A", 0.3, 0.27);
    const TB = addNode("TREATMENT", "Treatment B", 0.3, 0.73);
    const K1 = addNode("TANK", "Tank 1", 0.55, 0.15);
    const K2 = addNode("TANK", "Tank 2", 0.55, 0.5);
    const K3 = addNode("TANK", "Tank 3", 0.55, 0.85);
    const N1 = addNode("NEIGHBOURHOOD", "North Ward", 0.86, 0.08);
    const N2 = addNode("NEIGHBOURHOOD", "East Ward", 0.86, 0.32);
    const N3 = addNode("NEIGHBOURHOOD", "Central Ward", 0.86, 0.56);
    const N4 = addNode("NEIGHBOURHOOD", "South Ward", 0.86, 0.78);
    const N5 = addNode("NEIGHBOURHOOD", "West Ward", 0.7, 0.97);
    [[R, TA, 400], [R, TB, 400], [TA, K1, 200], [TA, K2, 200], [TB, K2, 200], [TB, K3, 200],
      [K1, N1, 80], [K1, N2, 80], [K2, N2, 80], [K2, N3, 120], [K2, N4, 80], [K3, N4, 80], [K3, N5, 80]]
      .forEach(([a, b, c]) => addEdge(a.id, b.id, c));
    return { R, TA, TB, K1, K2, K3, N1, N2, N3, N4, N5 };
  }
  const findEdge = (a, b) => state.edges.find((e) => e.from === a.id && e.to === b.id);

  const PRESETS = {
    normal: { label: "Normal Flow", run: () => loadBase() },
    trunk: {
      label: "Main Trunk Leak",
      run: () => { const g = loadBase(); findEdge(g.R, g.TA).status = "LEAKING"; findEdge(g.K2, g.N2).status = "BLOCKED"; },
    },
    maint: {
      label: "Multi-Pipe Maintenance",
      run: () => {
        const g = loadBase();
        findEdge(g.TB, g.K3).status = "MAINTENANCE";
        findEdge(g.TA, g.K2).status = "MAINTENANCE";
        findEdge(g.K1, g.N1).status = "BLOCKED";
      },
    },
  };

  // ---------- Canvas ----------
  const canvas = document.getElementById("network");
  const ctx = canvas.getContext("2d");
  let W = 0, H = 0;
  const PAD = 44;
  const px = (n) => ({ x: PAD + n.x * (W - PAD * 2), y: PAD + n.y * (H - PAD * 2) });
  const toNorm = (x, y) => ({
    x: Math.min(1, Math.max(0, (x - PAD) / (W - PAD * 2))),
    y: Math.min(1, Math.max(0, (y - PAD) / (H - PAD * 2))),
  });

  function resize() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    W = r.width; H = r.height;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  new ResizeObserver(resize).observe(canvas);

  function nodeColor(n) {
    if (n.type === "NEIGHBOURHOOD") return n.status === "SUPPLIED" ? C.ok : n.status === "REDUCED_FLOW" ? C.warn : C.bad;
    return { RESERVOIR: C.reservoir, TREATMENT: C.treatment, TANK: C.tank }[n.type];
  }

  function shapePath(type, x, y, r) {
    ctx.beginPath();
    if (type === "RESERVOIR") {
      for (let i = 0; i < 6; i++) {
        const a = Math.PI / 6 + (i * Math.PI) / 3;
        ctx[i ? "lineTo" : "moveTo"](x + r * 1.15 * Math.cos(a), y + r * 1.15 * Math.sin(a));
      }
    } else if (type === "TREATMENT") {
      ctx.roundRect(x - r, y - r, r * 2, r * 2, 4);
    } else if (type === "TANK") {
      ctx.arc(x, y, r, 0, Math.PI * 2);
    } else {
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y - 2);
      ctx.lineTo(x + r * 0.8, y - 2);
      ctx.lineTo(x + r * 0.8, y + r * 0.85);
      ctx.lineTo(x - r * 0.8, y + r * 0.85);
      ctx.lineTo(x - r * 0.8, y - 2);
      ctx.lineTo(x - r, y - 2);
    }
    ctx.closePath();
  }

  function edgeGeom(e) {
    const a = nodeById(e.from), b = nodeById(e.to);
    if (!a || !b) return null;
    const p = px(a), q = px(b);
    const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const off = state.edges.some((o) => o.from === e.to && o.to === e.from) ? 6 : 0;
    const ox = -uy * off, oy = ux * off;
    return {
      x1: p.x + ux * NODE_R + ox, y1: p.y + uy * NODE_R + oy,
      x2: q.x - ux * (NODE_R + 4) + ox, y2: q.y - uy * (NODE_R + 4) + oy, ux, uy,
    };
  }

  function draw(t) {
    ctx.clearRect(0, 0, W, H);
    const A = state.analysis;
    if (!A) return requestAnimationFrame(draw);

    // grid
    ctx.fillStyle = C.line;
    for (let x = 20; x < W; x += 28) for (let y = 20; y < H; y += 28) ctx.fillRect(x, y, 1, 1);

    const routeIds = state.route?.edges.map((e) => e.id) || [];
    const routeStep = state.route ? Math.min(routeIds.length, Math.floor((t - state.routeStart) / 350) + 1) : 0;

    for (const e of state.edges) {
      const g = edgeGeom(e);
      if (!g) continue;
      const flowing = A.flowing.has(e.id);
      const sel = state.selected?.kind === "edge" && state.selected.id === e.id;
      const hov = state.hover?.kind === "edge" && state.hover.id === e.id;
      const ri = routeIds.indexOf(e.id);
      const inRoute = ri > -1 && ri < routeStep;

      ctx.save();
      ctx.lineCap = "round";
      if (inRoute) {
        ctx.strokeStyle = C.water; ctx.lineWidth = 10; ctx.globalAlpha = 0.25;
        ctx.beginPath(); ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.x2, g.y2); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      let color = flowing ? "#2b5674" : "#26323f";
      if (e.status === "LEAKING") color = C.warn;
      if (e.status === "BLOCKED") color = C.bad;
      if (e.status === "MAINTENANCE") color = C.muted;
      if (inRoute) color = C.water;
      ctx.strokeStyle = color;
      ctx.lineWidth = sel || hov ? 5 : 3;
      if (!usable(e)) ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.x2, g.y2); ctx.stroke();
      ctx.setLineDash([]);

      // arrowhead
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(g.x2 + g.ux * 4, g.y2 + g.uy * 4);
      ctx.lineTo(g.x2 - g.ux * 8 - g.uy * 5, g.y2 - g.uy * 8 + g.ux * 5);
      ctx.lineTo(g.x2 - g.ux * 8 + g.uy * 5, g.y2 - g.uy * 8 - g.ux * 5);
      ctx.fill();

      const mx = (g.x1 + g.x2) / 2, my = (g.y1 + g.y2) / 2;
      // particles
      if (flowing) {
        const leak = e.status === "LEAKING";
        const count = 3, speed = leak ? 0.00018 : 0.00045;
        for (let k = 0; k < count; k++) {
          const f = (t * speed + k / count) % 1;
          const x = g.x1 + (g.x2 - g.x1) * f, y = g.y1 + (g.y2 - g.y1) * f;
          ctx.fillStyle = leak ? C.warn : C.water;
          ctx.globalAlpha = leak ? 0.5 + 0.5 * Math.sin(t / 150 + k) : 1;
          ctx.beginPath(); ctx.arc(x, y, leak ? 3 : 2.6, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
        if (leak) {
          const d = (t / 900) % 1;
          ctx.fillStyle = C.warn; ctx.globalAlpha = 1 - d;
          ctx.beginPath(); ctx.arc(mx, my + 6 + d * 14, 2.5, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 1;
        }
      }
      if (e.status === "BLOCKED") {
        ctx.strokeStyle = C.bad; ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(mx - 6, my - 6); ctx.lineTo(mx + 6, my + 6);
        ctx.moveTo(mx + 6, my - 6); ctx.lineTo(mx - 6, my + 6);
        ctx.stroke();
      }
      if (e.status === "MAINTENANCE") pill(mx, my, "MAINT", C.muted);
      if (state.showCritical && A.critical.has(e.id)) {
        ctx.fillStyle = C.bad;
        ctx.beginPath();
        const cx = mx + g.uy * 12, cy = my - g.ux * 12;
        ctx.moveTo(cx, cy - 7); ctx.lineTo(cx + 7, cy); ctx.lineTo(cx, cy + 7); ctx.lineTo(cx - 7, cy); ctx.fill();
        ctx.fillStyle = C.text; ctx.font = "700 10px Geist, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText("!", cx, cy + 0.5);
      }
      ctx.restore();
    }

    // pending pipe line
    if (state.pendingFrom && state.pointer) {
      const p = px(nodeById(state.pendingFrom));
      ctx.strokeStyle = C.water; ctx.setLineDash([4, 4]); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(state.pointer.x, state.pointer.y); ctx.stroke();
      ctx.setLineDash([]);
    }

    // nodes
    for (const n of state.nodes) {
      const { x, y } = px(n);
      const sel = state.selected?.kind === "node" && state.selected.id === n.id;
      const target = state.route && state.route.target === n.id;
      if (n.status === "DISCONNECTED") {
        ctx.strokeStyle = C.bad; ctx.globalAlpha = 0.35 + 0.25 * Math.sin(t / 250);
        ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, NODE_R + 9, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      if (sel || target || state.pendingFrom === n.id) {
        ctx.strokeStyle = C.water; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, NODE_R + 6, 0, Math.PI * 2); ctx.stroke();
      }
      shapePath(n.type, x, y, NODE_R);
      ctx.fillStyle = nodeColor(n);
      ctx.globalAlpha = n.type !== "NEIGHBOURHOOD" && n.status === "DISCONNECTED" ? 0.35 : 1;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = n.type !== "NEIGHBOURHOOD" && n.status !== "SUPPLIED" ? (n.status === "DISCONNECTED" ? C.bad : C.warn) : C.bg;
      ctx.lineWidth = 2; ctx.stroke();

      ctx.font = "500 11px Geist, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "top";
      const label = n.name, w = ctx.measureText(label).width + 10;
      ctx.fillStyle = C.surface; ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.roundRect(x - w / 2, y + NODE_R + 6, w, 17, 4); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = n.status === "DISCONNECTED" ? C.bad : C.text;
      ctx.fillText(label, x, y + NODE_R + 9);
    }
    requestAnimationFrame(draw);
  }

  function pill(x, y, text, color) {
    ctx.font = "600 9px Geist Mono, monospace"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const w = ctx.measureText(text).width + 10;
    ctx.fillStyle = C.bg; ctx.strokeStyle = color; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(x - w / 2, y - 8, w, 16, 8); ctx.fill(); ctx.stroke();
    ctx.fillStyle = color; ctx.fillText(text, x, y + 0.5);
  }

  // ---------- Hit testing & interaction ----------
  function hit(x, y) {
    for (let i = state.nodes.length - 1; i >= 0; i--) {
      const n = state.nodes[i], p = px(n);
      if (Math.hypot(p.x - x, p.y - y) <= NODE_R + 4) return { kind: "node", id: n.id };
    }
    let best = null, bestD = 9;
    for (const e of state.edges) {
      const g = edgeGeom(e);
      if (!g) continue;
      const dx = g.x2 - g.x1, dy = g.y2 - g.y1;
      const f = Math.max(0, Math.min(1, ((x - g.x1) * dx + (y - g.y1) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(x - (g.x1 + dx * f), y - (g.y1 + dy * f));
      if (d < bestD) { bestD = d; best = { kind: "edge", id: e.id }; }
    }
    return best;
  }

  const pos = (ev) => { const r = canvas.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };

  canvas.addEventListener("pointerdown", (ev) => {
    const p = pos(ev), h = hit(p.x, p.y);
    const m = state.mode;
    if (m === "select") {
      if (h?.kind === "node") {
        state.drag = { id: h.id, moved: false };
        canvas.setPointerCapture(ev.pointerId);
        select(h);
      } else if (h?.kind === "edge") {
        const e = edgeById(h.id);
        const next = STATUSES[(STATUSES.indexOf(e.status) + 1) % STATUSES.length];
        setEdgeStatus(e, next);
        select(h);
      } else select(null);
    } else if (m === "addNode") {
      if (h?.kind === "node") return select(h);
      const nrm = toNorm(p.x, p.y);
      const count = state.nodes.filter((n) => n.type === state.addType).length + 1;
      const n = addNode(state.addType, `${TYPES[state.addType].prefix} ${count}`, nrm.x, nrm.y);
      log(`Added ${TYPES[n.type].label} “${n.name}”`);
      select({ kind: "node", id: n.id });
      analyze();
    } else if (m === "addPipe") {
      if (h?.kind !== "node") { state.pendingFrom = null; return renderHint(); }
      if (!state.pendingFrom) { state.pendingFrom = h.id; renderHint(); return; }
      const e = addEdge(state.pendingFrom, h.id);
      if (e) { log(`New pipeline ${nodeById(e.from).name} → ${nodeById(e.to).name}`); select({ kind: "edge", id: e.id }); }
      state.pendingFrom = null; renderHint(); analyze();
    } else if (m === "delete" && h) {
      remove(h);
    }
  });

  canvas.addEventListener("pointermove", (ev) => {
    const p = pos(ev);
    state.pointer = p;
    if (state.drag) {
      const n = nodeById(state.drag.id);
      Object.assign(n, toNorm(p.x, p.y));
      state.drag.moved = true;
      return;
    }
    state.hover = hit(p.x, p.y);
    canvas.style.cursor = state.hover ? (state.mode === "delete" ? "not-allowed" : "pointer") : state.mode === "addNode" ? "copy" : "default";
  });
  canvas.addEventListener("pointerup", () => { state.drag = null; });
  canvas.addEventListener("pointerleave", () => { state.hover = null; state.pointer = null; });

  function setEdgeStatus(e, status) {
    if (e.status === status) return;
    e.status = status;
    log(`${nodeById(e.from).name} → ${nodeById(e.to).name}: ${status.toLowerCase()}`);
    state.route = null;
    analyze();
  }

  function remove(h) {
    if (h.kind === "node") {
      const n = nodeById(h.id);
      state.nodes = state.nodes.filter((x) => x.id !== h.id);
      state.edges = state.edges.filter((e) => e.from !== h.id && e.to !== h.id);
      log(`Removed ${n.name}`);
    } else {
      const e = edgeById(h.id);
      state.edges = state.edges.filter((x) => x.id !== h.id);
      log(`Removed pipeline ${nodeById(e.from)?.name} → ${nodeById(e.to)?.name}`);
    }
    state.selected = null; state.route = null;
    analyze();
  }

  function select(h) { state.selected = h; if (h?.kind !== "node") state.route = null; renderSidebar(); }

  function findRoute(nodeId) {
    const r = dijkstra(nodeId, (e) => WEIGHT[e.status]);
    state.route = r ? { ...r, target: nodeId } : { edges: [], target: nodeId, none: true };
    state.routeStart = performance.now();
    const n = nodeById(nodeId);
    log(r ? `Route found to ${n.name} (${r.edges.length} hops)` : `No backup path to ${n.name}`);
    renderSidebar();
  }

  // ---------- Sidebar ----------
  const $ = (id) => document.getElementById(id);
  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const human = (s) => s.replace("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

  function renderSidebar() {
    const A = state.analysis;
    if (!A) return;
    $("kpi-connected").textContent = `${A.connected} / ${state.nodes.length}`;
    $("kpi-affected").textContent = A.affected.length;
    $("kpi-unavailable").textContent = A.unavailable;
    $("kpi-unavailable-sub").textContent = A.leaking ? `Unavailable · ${A.leaking} leaking` : "Unavailable pipes";
    $("kpi-reroutes").textContent = A.reroutes;
    $("kpi-critical").textContent = `${A.critical.size} critical pipeline${A.critical.size === 1 ? "" : "s"} (single point of failure)`;

    const list = $("affected-list");
    list.innerHTML = A.affected.length
      ? A.affected.map((n) => `<button class="chip ${n.status === "DISCONNECTED" ? "bad" : "warn"}" data-node="${n.id}">${esc(n.name)}</button>`).join("")
      : `<p class="empty">All neighbourhoods are fully supplied.</p>`;

    renderInspector();
    $("live").textContent = `${A.connected} of ${state.nodes.length} locations connected, ${A.affected.length} neighbourhoods affected.`;
  }

  function renderInspector() {
    const box = $("inspector");
    const s = state.selected;
    if (!s) {
      box.innerHTML = `<p class="empty">Select a location or pipeline on the map to inspect it.</p>`;
      return;
    }
    if (s.kind === "node") {
      const n = nodeById(s.id);
      if (!n) return (box.innerHTML = "");
      let routeHtml = "";
      if (state.route && state.route.target === n.id) {
        routeHtml = state.route.none
          ? `<div class="route none">No valid backup path — add a bypass pipeline.</div>`
          : `<div class="route found">${esc(routePath(state.route))}<br><span class="mono" style="font-size:11px;opacity:.8">cost ${state.route.cost} · ${state.route.edges.length} hops</span></div>`;
      }
      box.innerHTML = `
        <label class="row"><span class="k">Name</span><input type="text" id="rename" value="${esc(n.name)}" aria-label="Location name"></label>
        <div class="row"><span class="k">Type</span><span>${TYPES[n.type].label}</span></div>
        <div class="row"><span class="k">Status</span><span class="badge ${n.status}">${human(n.status)}</span></div>
        ${n.type !== "RESERVOIR" ? `<button class="btn primary block" data-action="route">Find Alternative Route</button>` : ""}
        ${routeHtml}
        <button class="btn danger block" data-action="delete">Delete location</button>`;
      $("rename").addEventListener("input", (ev) => { n.name = ev.target.value || "Unnamed"; });
      $("rename").addEventListener("change", renderSidebar);
    } else {
      const e = edgeById(s.id);
      if (!e) return (box.innerHTML = "");
      const crit = state.analysis.critical.get(e.id);
      box.innerHTML = `
        <div class="row"><span class="k">Pipeline</span><span>${esc(nodeById(e.from).name)} → ${esc(nodeById(e.to).name)}</span></div>
        <div class="row"><span class="k">Capacity</span><span class="mono">${e.capacity} ML/day</span></div>
        <div class="row"><span class="k">Weight</span><span class="mono">${Number.isFinite(WEIGHT[e.status]) ? WEIGHT[e.status] : "∞"}</span></div>
        <div class="row"><span class="k">Status</span><span class="badge ${e.status}">${human(e.status)}</span></div>
        <div class="seg" role="group" aria-label="Set pipeline status">
          ${STATUSES.map((st) => `<button class="btn" data-status="${st}" aria-pressed="${e.status === st}">${human(st)}</button>`).join("")}
        </div>
        ${crit ? `<p style="color:var(--bad);font-size:12px">Critical: failure isolates ${crit} neighbourhood${crit > 1 ? "s" : ""}.</p>` : ""}
        <button class="btn danger block" data-action="delete">Delete pipeline</button>`;
    }
  }

  const routePath = (r) => {
    if (!r.edges.length) return nodeById(r.target).name;
    return [nodeById(r.edges[0].from).name, ...r.edges.map((e) => nodeById(e.to).name)].join(" → ");
  };

  $("inspector").addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b || !state.selected) return;
    if (b.dataset.status) setEdgeStatus(edgeById(state.selected.id), b.dataset.status);
    if (b.dataset.action === "delete") remove(state.selected);
    if (b.dataset.action === "route") findRoute(state.selected.id);
  });

  $("affected-list").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-node]");
    if (b) { setMode("select"); select({ kind: "node", id: b.dataset.node }); findRoute(b.dataset.node); }
  });

  // ---------- Toolbar ----------
  const HINTS = {
    select: "Click a pipe to cycle Active → Leaking → Blocked → Maintenance. Drag locations to rearrange.",
    addNode: "Click empty space to place the chosen location type.",
    addPipe: "Click the source location, then the destination, to draw a directed pipeline.",
    delete: "Click a location or pipeline to remove it.",
  };
  function renderHint() {
    $("hint").textContent = state.mode === "addPipe" && state.pendingFrom
      ? `From ${nodeById(state.pendingFrom).name} — now click the destination. (Esc to cancel)`
      : HINTS[state.mode];
  }
  function setMode(m) {
    state.mode = m; state.pendingFrom = null;
    document.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === m)));
    $("type-select").hidden = m !== "addNode";
    renderHint();
  }
  document.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
  $("type-select").addEventListener("change", (ev) => { state.addType = ev.target.value; });
  $("critical-toggle").addEventListener("change", (ev) => { state.showCritical = ev.target.checked; });
  $("restore-all").addEventListener("click", () => {
    state.edges.forEach((e) => (e.status = "ACTIVE"));
    state.route = null; log("All pipelines restored"); analyze();
  });

  document.querySelectorAll("[data-preset]").forEach((b) =>
    b.addEventListener("click", () => {
      PRESETS[b.dataset.preset].run();
      $("log").innerHTML = "";
      log(`Scenario loaded: ${PRESETS[b.dataset.preset].label}`);
      analyze();
    })
  );

  window.addEventListener("keydown", (ev) => {
    if (ev.target.matches("input, select")) return;
    if (ev.key === "Escape") { state.pendingFrom = null; select(null); renderHint(); }
    if ((ev.key === "Delete" || ev.key === "Backspace") && state.selected) remove(state.selected);
  });

  function log(msg) {
    const li = document.createElement("li");
    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    li.innerHTML = `<span class="mono">${time}</span> ${esc(msg)}`;
    $("log").prepend(li);
  }

  // ---------- Boot ----------
  PRESETS.normal.run();
  log("Network initialised from Central Reservoir");
  setMode("select");
  analyze();
  resize();
  requestAnimationFrame(draw);
})();
