// Road-only render, using the same model for road vertices, pins and GPS fixes.
// Coordinates are projected into local metres; the display has no external tiles.
const DEG = Math.PI / 180;
const M = 6371008.8 * DEG;
const X = M * Math.cos(6.95 * DEG);
const ORIGIN = { lat: 6.95, lon: 126.225 };
export const toWorld = ({ lat, lon }) => ({
  x: (lon - ORIGIN.lon) * X,
  y: (ORIGIN.lat - lat) * M,
});
export const toGeo = ({ x, y }) => ({
  lat: ORIGIN.lat - y / M,
  lon: ORIGIN.lon + x / X,
});
export function toScreen(p, camera, width, height) {
  const w = toWorld(p);
  return {
    x: (w.x - camera.x) * camera.scale + width / 2,
    y: (w.y - camera.y) * camera.scale + height / 2,
  };
}
export function fromScreen(p, camera, width, height) {
  return toGeo({
    x: camera.x + (p.x - width / 2) / camera.scale,
    y: camera.y + (p.y - height / 2) / camera.scale,
  });
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export function zoomAt(camera, p, factor, width, height) {
  const newScale = clamp(camera.scale * factor, 0.006, 4);
  return {
    x: camera.x + (p.x - width / 2) * (1 / camera.scale - 1 / newScale),
    y: camera.y + (p.y - height / 2) * (1 / camera.scale - 1 / newScale),
    scale: newScale,
  };
}
export function fitCamera(points, width, height, padding = 65) {
  if (!points.length) return { ...toWorld(ORIGIN), scale: 0.065 };
  const world = points.map(toWorld);
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const p of world) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    scale: clamp(
      Math.min(
        Math.max(50, width - 2 * padding) / Math.max(150, maxX - minX),
        Math.max(50, height - 2 * padding) / Math.max(150, maxY - minY),
      ),
      0.006,
      2,
    ),
  };
}
const geo = ([lon, lat]) => ({ lon, lat });
function preparation(coords) {
  const projected = new Float64Array(coords.length);
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (let i = 0; i < coords.length; i += 2) {
    const p = toWorld({ lon: coords[i], lat: coords[i + 1] });
    projected[i] = p.x;
    projected[i + 1] = p.y;
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { projected, minX, minY, maxX, maxY };
}
export class RoadMap {
  constructor(canvas, onPick, onMove, scaleLabel, scaleBar) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onPick = onPick;
    this.onMove = onMove;
    this.scaleLabel = scaleLabel;
    this.scaleBar = scaleBar;
    this.camera = { ...toWorld(ORIGIN), scale: 0.1 };
    this.width = 1;
    this.height = 1;
    this.roads = [];
    this.outlines = [];
    this.labels = [];
    this.route = null;
    this.endpoints = null;
    this.fix = null;
    this.matched = null;
    this.pickMode = null;
    this.pointers = new Map();
    this.frame = null;
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    canvas.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const p = this.eventPoint(event);
        this.camera = zoomAt(
          this.camera,
          p,
          Math.exp(-event.deltaY * 0.0015),
          this.width,
          this.height,
        );
        this.onMove();
        this.render();
      },
      { passive: false },
    );
    canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      const p = this.eventPoint(event);
      this.pointers.set(event.pointerId, p);
      if (this.pointers.size === 1) {
        this.down = p;
        this.dragged = false;
      }
      if (this.pointers.size > 1) this.dragged = true;
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!this.pointers.has(event.pointerId)) return;
      const old = this.pointers.get(event.pointerId),
        p = this.eventPoint(event);
      if (this.pointers.size === 2) {
        const other = [...this.pointers].find(
          ([id]) => id !== event.pointerId,
        )[1];
        const d0 = Math.hypot(old.x - other.x, old.y - other.y),
          d1 = Math.hypot(p.x - other.x, p.y - other.y);
        const center = { x: (old.x + other.x) / 2, y: (old.y + other.y) / 2 };
        if (d0 > 2 && d1 > 2)
          this.camera = zoomAt(
            this.camera,
            center,
            d1 / d0,
            this.width,
            this.height,
          );
        this.camera.x -= (p.x - old.x) / 2 / this.camera.scale;
        this.camera.y -= (p.y - old.y) / 2 / this.camera.scale;
        this.dragged = true;
      } else if (this.pointers.size === 1) {
        if (
          !this.dragged &&
          Math.hypot(p.x - this.down.x, p.y - this.down.y) > 5
        )
          this.dragged = true;
        if (this.dragged) {
          this.camera.x -= (p.x - old.x) / this.camera.scale;
          this.camera.y -= (p.y - old.y) / this.camera.scale;
        }
      }
      this.pointers.set(event.pointerId, p);
      if (this.dragged) {
        this.onMove();
        this.render();
      }
    });
    const finish = (event, cancel) => {
      if (!this.pointers.has(event.pointerId)) return;
      this.pointers.delete(event.pointerId);
      if (!cancel && !this.dragged && this.pointers.size === 0 && this.pickMode)
        this.onPick(
          this.pickMode,
          fromScreen(
            this.eventPoint(event),
            this.camera,
            this.width,
            this.height,
          ),
        );
    };
    canvas.addEventListener("pointerup", (e) => finish(e, false));
    canvas.addEventListener("pointercancel", (e) => finish(e, true));
  }
  eventPoint(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    if (!this.initialized) {
      this.overview();
      this.initialized = true;
    }
    this.render();
  }
  setData(roads, outlines, labels) {
    this.roads = roads.map((r) => ({
      ...preparation(r.coords),
      kind: r.kind,
      name: r.name,
    }));
    this.outlines = outlines.map((poly) =>
      preparation(poly.flatMap(([lat, lon]) => [lon, lat])),
    );
    this.labels = labels;
    this.render();
  }
  setEndpoints(points) {
    this.endpoints = points;
    this.render();
  }
  setRoute(route) {
    this.route = route;
    this.render();
  }
  setFix(fix, matched, follow = false) {
    this.fix = fix;
    this.matched = matched;
    if (fix && follow) {
      const p = toWorld(fix);
      this.camera = { ...p, scale: Math.max(this.camera.scale, 0.35) };
    }
    this.render();
  }
  select(mode) {
    this.pickMode = mode;
    this.canvas.classList.toggle("picking", Boolean(mode));
  }
  zoom(factor) {
    this.camera = zoomAt(
      this.camera,
      { x: this.width / 2, y: this.height / 2 },
      factor,
      this.width,
      this.height,
    );
    this.onMove();
    this.render();
  }
  overview() {
    this.camera = fitCamera(
      [
        { lat: 6.905, lon: 126.186 },
        { lat: 6.978, lon: 126.285 },
      ],
      this.width,
      this.height,
      28,
    );
    this.render();
  }
  fit(manual = true) {
    const points = this.route?.geometry.coordinates.map(geo) || [];
    if (this.endpoints)
      for (const end of Object.values(this.endpoints))
        if (end?.point) points.push(end.point);
    this.camera = fitCamera(
      points,
      this.width,
      this.height,
      Math.min(75, this.width / 4),
    );
    if (manual) this.onMove();
    this.render();
  }
  render() {
    if (this.frame === null)
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        this.draw();
      });
  }
  draw() {
    const { ctx, camera, width: w, height: h, dpr } = this;
    if (!ctx) return;
    ctx.setTransform(dpr || 1, 0, 0, dpr || 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#dfe8e9";
    ctx.fillRect(0, 0, w, h);
    const scale = camera.scale,
      cx = w / 2 - camera.x * scale,
      cy = h / 2 - camera.y * scale;
    const left = (-cx - 15) / scale,
      right = (w - cx + 15) / scale,
      top = (-cy - 15) / scale,
      bottom = (h - cy + 15) / scale;
    const visible = (p) =>
      p.maxX >= left && p.minX <= right && p.maxY >= top && p.minY <= bottom;
    const path = (coords, close = false) => {
      if (coords.length < 2) return;
      ctx.moveTo(coords[0] * scale + cx, coords[1] * scale + cy);
      for (let i = 2; i < coords.length; i += 2)
        ctx.lineTo(coords[i] * scale + cx, coords[i + 1] * scale + cy);
      if (close) ctx.closePath();
    };
    ctx.beginPath();
    for (const poly of this.outlines)
      if (visible(poly)) path(poly.projected, true);
    ctx.fillStyle = "#f1f3eb";
    ctx.fill();
    ctx.strokeStyle = "#b8cbc6";
    ctx.lineWidth = 0.9;
    ctx.stroke();
    const roads = this.roads.filter(visible);
    const tiers = [
      { kind: 0, width: scale > 0.45 ? 2 : 0.65, color: "#a7b6b0" },
      { kind: 1, width: scale > 0.45 ? 4 : 1.25, color: "#a5b2ac" },
      { kind: 2, width: scale > 0.45 ? 6 : 2.4, color: "#a5b2ac" },
    ];
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const tier of tiers) {
      ctx.beginPath();
      for (const r of roads) if (r.kind === tier.kind) path(r.projected);
      ctx.strokeStyle = tier.color;
      ctx.lineWidth = tier.width + (scale > 0.45 ? 2 : 0.6);
      ctx.stroke();
      ctx.strokeStyle =
        tier.kind === 2 ? "#ffedbd" : tier.kind === 1 ? "#fff" : "#fcfdf7";
      ctx.lineWidth = tier.width;
      ctx.stroke();
    }
    // Draw a limited subset of actual OSM road names without invented labels.
    const boxes = [];
    const label = (name, x, y, size = 11, color = "#627b77") => {
      ctx.font = `600 ${size}px system-ui,sans-serif`;
      const tw = ctx.measureText(name).width;
      if (x < 12 || x > w - 12 || y < 22 || y > h - 20 || name.length > 52)
        return;
      const b = { l: x - tw / 2 - 4, r: x + tw / 2 + 4, t: y - size, b: y + 5 };
      if (
        b.l < 3 ||
        b.r > w - 3 ||
        boxes.some((o) => b.l < o.r && b.r > o.l && b.t < o.b && b.b > o.t)
      )
        return;
      boxes.push(b);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.strokeStyle = "#f4f7f1";
      ctx.lineWidth = 3;
      ctx.strokeText(name, x, y);
      ctx.fillStyle = color;
      ctx.fillText(name, x, y);
    };
    for (const l of this.labels) {
      const p = toScreen(l.point, camera, w, h);
      const nearEnd =
        this.endpoints &&
        Object.values(this.endpoints).some((e) => {
          if (!e?.point) return false;
          const q = toScreen(e.point, camera, w, h);
          return e.name === l.name || Math.hypot(p.x - q.x, p.y - q.y) < 35;
        });
      if (!nearEnd) label(l.name, p.x, p.y, 11, "#365c60");
    }
    if (scale > 0.18) {
      const seen = new Set();
      for (const r of roads)
        if (
          r.name &&
          r.kind >= 1 &&
          !seen.has(r.name) &&
          (r.maxX - r.minX + r.maxY - r.minY) * scale > 65
        ) {
          seen.add(r.name);
          const i = Math.floor(r.projected.length / 4) * 2;
          label(
            r.name,
            r.projected[i] * scale + cx,
            r.projected[i + 1] * scale + cy,
            10,
          );
        }
    }
    if (this.route) {
      const points = this.route.geometry.coordinates;
      ctx.beginPath();
      points.forEach((coord, i) => {
        const p = toScreen(geo(coord), camera, w, h);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 9;
      ctx.stroke();
      ctx.strokeStyle = "#106eb7";
      ctx.lineWidth = 5.5;
      ctx.stroke();
      for (const end of [this.route.snap.origin, this.route.snap.destination]) {
        const p = toScreen(end.location, camera, w, h);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = "#fff";
        ctx.fill();
        ctx.strokeStyle = "#29434f";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    if (this.endpoints)
      for (const [key, end] of Object.entries(this.endpoints))
        if (end?.point) {
          const p = toScreen(end.point, camera, w, h),
            col = key === "from" ? "#087977" : "#b74136",
            tag = key === "from" ? "A" : "B";
          ctx.beginPath();
          ctx.arc(p.x, p.y, 12, 0, 2 * Math.PI);
          ctx.fillStyle = col;
          ctx.fill();
          ctx.strokeStyle = "white";
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.font = "700 11px system-ui,sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = "white";
          ctx.fillText(tag, p.x, p.y);
          label(end.name, p.x, p.y - 20, 11, "#24414c");
        }
    if (this.fix) {
      const p = toScreen(this.fix, camera, w, h),
        r = Math.min(Math.hypot(w, h), (this.fix.accuracy || 0) * scale);
      if (Number.isFinite(r) && r > 3) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, 2 * Math.PI);
        ctx.fillStyle = "#237bd826";
        ctx.fill();
        ctx.strokeStyle = "#306fc766";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      if (this.matched) {
        const q = toScreen(this.matched, camera, w, h);
        ctx.beginPath();
        ctx.arc(q.x, q.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = "#fff";
        ctx.fill();
        ctx.strokeStyle = "#1662d1";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fillStyle = "#1662d1";
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 3;
      ctx.stroke();
      if (Number.isFinite(this.fix.heading) && this.fix.speed >= 2) {
        ctx.rotate(this.fix.heading * DEG);
        ctx.beginPath();
        ctx.moveTo(0, -16);
        ctx.lineTo(-5, -5);
        ctx.lineTo(5, -5);
        ctx.closePath();
        ctx.fillStyle = "#1662d1";
        ctx.fill();
      }
      ctx.restore();
    }
    const target = 70 / scale,
      exponent = 10 ** Math.floor(Math.log10(target)),
      length =
        [1, 2, 5, 10]
          .map((x) => x * exponent)
          .filter((x) => x <= target)
          .at(-1) || exponent;
    this.scaleBar.style.width = `${Math.round(length * scale)}px`;
    this.scaleLabel.textContent =
      length >= 1000 ? `${length / 1000} km` : `${length} m`;
  }
}
