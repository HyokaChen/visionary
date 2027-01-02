interface ProbeRect {
  x: number;
  y: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

interface ProbeResult {
  kind: string;
  url: string;
  userAgent: string;
  orientation: "portrait" | "landscape";
  viewport: { width: number; height: number; dpr: number };
  visualViewport: { height: number; offsetTop: number; scale: number } | null;
  safe: { top: number; right: number; bottom: number; left: number };
  elements: Record<string, ProbeRect | null>;
  checks: { name: string; ok: boolean; detail: string }[];
}

const insetProbe = document.createElement("div");
insetProbe.style.cssText = [
  "position:fixed",
  "top:0",
  "left:0",
  "width:0",
  "height:0",
  "visibility:hidden",
  "pointer-events:none",
  "padding-top:env(safe-area-inset-top, 0px)",
  "padding-right:env(safe-area-inset-right, 0px)",
  "padding-bottom:env(safe-area-inset-bottom, 0px)",
  "padding-left:env(safe-area-inset-left, 0px)",
].join(";");

function readInset(side: "top" | "right" | "bottom" | "left"): number {
  const value = getComputedStyle(insetProbe).getPropertyValue(`padding-${side}`);
  return Number.parseFloat(value) || 0;
}

function readRect(selector: string): ProbeRect | null {
  const element = document.querySelector(selector);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    right: rect.right,
    bottom: rect.bottom,
  };
}

function orientation(): "portrait" | "landscape" {
  const type = window.screen.orientation?.type;
  if (type?.startsWith("landscape")) return "landscape";
  if (type?.startsWith("portrait")) return "portrait";
  return window.innerWidth > window.innerHeight ? "landscape" : "portrait";
}

function inspect(): ProbeResult {
  const params = new URLSearchParams(location.search);
  const safe = {
    top: readInset("top"),
    right: readInset("right"),
    bottom: readInset("bottom"),
    left: readInset("left"),
  };
  const width = window.innerWidth;
  const height = window.innerHeight;
  const viewport = window.visualViewport;
  const tolerance = 1.5;
  const checks: ProbeResult["checks"] = [];
  const check = (name: string, ok: boolean, detail: string) => {
    checks.push({ name, ok, detail });
  };
  const withinHorizontally = (name: string, rect: ProbeRect | null) => {
    check(
      `${name}-left`,
      !rect || rect.x >= safe.left - tolerance,
      rect ? `${rect.x.toFixed(1)} >= ${safe.left}` : "missing",
    );
    check(
      `${name}-right`,
      !rect || rect.right <= width - safe.right + tolerance,
      rect ? `${rect.right.toFixed(1)} <= ${width - safe.right}` : "missing",
    );
  };

  const elements = {
    header: readRect(".app-header"),
    stage: readRect(".stage"),
    status: readRect(".doc-status"),
    database: readRect(".database-surface"),
    databaseStatus: readRect(".database-status"),
    presentation: readRect(".presentation-surface"),
    canvas: readRect("canvas"),
  };

  withinHorizontally("header", elements.header);
  withinHorizontally("stage", elements.stage);
  withinHorizontally("status", elements.status);
  withinHorizontally("database", elements.database);
  withinHorizontally("database-status", elements.databaseStatus);
  withinHorizontally("presentation", elements.presentation);
  withinHorizontally("canvas", elements.canvas);

  if (elements.header) {
    check(
      "header-below-notch",
      elements.header.y >= safe.top - tolerance,
      `${elements.header.y.toFixed(1)} >= ${safe.top}`,
    );
  }
  if (elements.databaseStatus) {
    check(
      "database-status-above-home-indicator",
      elements.databaseStatus.bottom <= height - safe.bottom + tolerance,
      `${elements.databaseStatus.bottom.toFixed(1)} <= ${height - safe.bottom}`,
    );
  }
  if (elements.status) {
    check(
      "document-status-above-home-indicator",
      elements.status.bottom <= height - safe.bottom + tolerance,
      `${elements.status.bottom.toFixed(1)} <= ${height - safe.bottom}`,
    );
  }
  check(
    "viewport-fit-cover",
    document
      .querySelector('meta[name="viewport"]')
      ?.getAttribute("content")
      ?.includes("viewport-fit=cover") ?? false,
    document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "missing",
  );
  check(
    "no-horizontal-overflow",
    document.documentElement.scrollWidth <= width + tolerance,
    `${document.documentElement.scrollWidth} <= ${width}`,
  );
  check(
    "visual-viewport",
    Boolean(viewport),
    viewport ? `${viewport.height.toFixed(1)}px` : "missing",
  );
  check(
    "app-shell",
    Boolean(elements.header || elements.database || elements.presentation),
    "header, database or presentation surface present",
  );

  return {
    kind: params.get("kind") ?? "document",
    url: location.href,
    userAgent: navigator.userAgent,
    orientation: orientation(),
    viewport: { width, height, dpr: window.devicePixelRatio },
    visualViewport: viewport
      ? {
          height: viewport.height,
          offsetTop: viewport.offsetTop,
          scale: viewport.scale,
        }
      : null,
    safe,
    elements,
    checks,
  };
}

export function mountDeviceProbe(): void {
  if (document.getElementById("device-probe")) return;
  document.body.append(insetProbe);
  const params = new URLSearchParams(location.search);
  const collect = params.get("collect");
  const panel = document.createElement("aside");
  panel.id = "device-probe";
  panel.setAttribute("aria-live", "polite");
  panel.style.cssText = [
    "position:fixed",
    "z-index:2147483647",
    "top:calc(var(--safe-area-top) + 8px)",
    "left:calc(var(--safe-area-left) + 8px)",
    "right:calc(var(--safe-area-right) + 8px)",
    "max-height:46%",
    "overflow:auto",
    "padding:10px 12px",
    "border-radius:8px",
    "background:rgb(10 29 8 / 94%)",
    "color:#f8f9f5",
    "font:11px/1.45 'JetBrains Mono', monospace",
    "white-space:pre-wrap",
    "box-shadow:0 8px 28px rgb(10 29 8 / 30%)",
  ].join(";");
  const output = document.createElement("div");
  const send = document.createElement("button");
  send.type = "button";
  send.textContent = "Send result";
  send.style.cssText =
    "margin-top:8px;padding:6px 10px;border:1px solid #c9d5c5;border-radius:6px;background:transparent;color:#f8f9f5;font:inherit;";
  panel.append(output, send);
  document.body.append(panel);

  let latest: ProbeResult | null = null;
  const render = () => {
    latest = inspect();
    const failed = latest.checks.filter((check) => !check.ok);
    output.textContent = [
      `${latest.kind} · ${latest.orientation} · ${latest.viewport.width}x${latest.viewport.height} @${latest.viewport.dpr}`,
      `safe ${latest.safe.top}/${latest.safe.right}/${latest.safe.bottom}/${latest.safe.left}`,
      failed.length === 0 ? "PASS" : `FAIL (${failed.length})`,
      ...failed.map((check) => `- ${check.name}: ${check.detail}`),
    ].join("\n");
  };
  const transmit = async () => {
    if (!latest || !collect) return;
    try {
      const response = await fetch(`${collect.replace(/\/$/, "")}/result`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(latest),
      });
      if (!response.ok) throw new Error(`${response.status}`);
      send.textContent = "Sent";
    } catch (error) {
      send.textContent = `Send failed: ${error instanceof Error ? error.message : "unknown"}`;
    }
  };
  const refreshAndSend = () => {
    render();
    void transmit();
  };

  send.addEventListener("click", refreshAndSend);
  window.addEventListener("resize", refreshAndSend);
  window.addEventListener("orientationchange", () => {
    window.setTimeout(refreshAndSend, 400);
  });
  window.setTimeout(refreshAndSend, 1200);
}
