const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, execFile } = require("child_process");
const { handleScriptRequest } = require("./android-scripts");
const { decodeFirebaseBody, isBinaryBody } = require("./firebase-protobuf");
const { createScriptLibrary } = require("./script-library");
const scriptLibrary = createScriptLibrary();
const { createMonitorRuntime } = require("./monitor-runtime");
const runtime = createMonitorRuntime(__dirname);
const { createWebBridge } = require('./web-bridge');
const webBridge = createWebBridge();

const root = __dirname;
const port = Number(process.env.PORT || 5174);
const adb = resolveAdbPath();
const ideviceId = process.env.IDEVICE_ID_PATH || "idevice_id";
const ideviceInfo = process.env.IDEVICEINFO_PATH || "ideviceinfo";
const ideviceInstaller = process.env.IDEVICEINSTALLER_PATH || "ideviceinstaller";
const ideviceSyslog = process.env.IDEVICESYSLOG_PATH || "idevicesyslog";
const xcrun = process.env.XCRUN_PATH || "xcrun";

const ecommerceNames = [
  "add_payment_info",
  "add_shipping_info",
  "add_to_cart",
  "add_to_wishlist",
  "begin_checkout",
  "purchase",
  "refund",
  "remove_from_cart",
  "select_item",
  "select_promotion",
  "view_cart",
  "view_item",
  "view_item_list",
  "view_promotion"
];

const firebaseProxyDomains = new Set([
  "app-measurement.com",
  "app-analytics-services.com",
  "app-analytics-services-att.com",
  "firebaselogging-pa.googleapis.com"
]);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (await webBridge.handle(req, res, url, () => runtime.health())) return;

  if (url.pathname === "/") {
    return sendFile(res, path.join(root, "android-ecommerce-event-viewer.html"), "text/html; charset=utf-8");
  }

  if (url.pathname === "/api/health") {
    for (const [key, value] of Object.entries(runtime.discoveryHeaders(req.headers.origin))) res.setHeader(key, value);
    return sendJson(res, 200, runtime.health());
  }

  if (url.pathname === "/script-builder.js" || url.pathname === "/script-builder.css" || url.pathname === "/monitor-transport.js") {
    const name = url.pathname.slice(1);
    return sendFile(res, path.join(root, name), name.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8');
  }

  if (url.pathname.startsWith("/api/android-script/")) {
    return handleScriptRequest(req, res, url, adb);
  }

  if (url.pathname === '/api/scripts' || url.pathname.startsWith('/api/scripts/')) {
    return scriptLibrary.handle(req, res, url);
  }

  if (url.pathname === "/api/devices") {
    return listDevices(res);
  }

  if (url.pathname === "/api/apps") {
    return listApps(
      url.searchParams.get("platform"),
      url.searchParams.get("serial"),
      res
    );
  }

  if (url.pathname === "/api/stream") {
    return streamDevice(
      url.searchParams.get("platform"),
      url.searchParams.get("serial"),
      url.searchParams.get("package"),
      res
    );
  }

  if (url.pathname === "/api/proxy-info") {
    return sendJson(res, 200, proxyInfo());
  }

  sendJson(res, 404, { error: "Not found" });
});

if (require.main === module) {
  server.listen(port, () => {
    runtime.record(server.address().port);
    console.log(`Mobile event monitor running at http://localhost:${port}`);
  });
}

module.exports = {
  resolveAdbPath,
  parseLogcatLine,
  parseParams,
  createTouchParser,
  parseLauncherApps,
  parseIOSApps,
  parseIOSDeviceIds,
  createLogcatParser,
  classifyProxyEvent,
  parseProxyBody,
  parseForegroundPackage,
  expandProxyEvents
};

function resolveAdbPath() {
  const executable = process.platform === "win32" ? "adb.exe" : "adb";
  const bundledAdb = path.join(root, "platform-tools", executable);

  if (fs.existsSync(bundledAdb)) return bundledAdb;
  return process.env.ADB_PATH || "adb";
}

function sendFile(res, filePath, type) {
  fs.readFile(filePath, (error, data) => {
    if (error) {
      sendJson(res, 500, { error: error.message });
      return;
    }

    res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
    res.end(data);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function listDevices(res) {
  const [androidResult, iosResult] = await Promise.all([
    listAndroidDevices(),
    listIOSDevices()
  ]);
  const devices = [
    ...androidResult.devices,
    ...iosResult.devices,
    {
      serial: "wifi-proxy",
      state: "device",
      platform: "proxy",
      supportsTouches: false,
      label: `iPhone via Wi-Fi Proxy (${proxyInfo().host}:7777)`
    }
  ];
  const warnings = [...androidResult.warnings, ...iosResult.warnings];
  sendJson(res, 200, { devices, warnings });
}

async function listAndroidDevices() {
  try {
    const { stdout } = await execFilePromise(adb, ["devices", "-l"]);
    const devices = stdout
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [serial, state, ...rest] = line.split(/\s+/);
        return {
          serial,
          state,
          platform: "android",
          supportsTouches: true,
          label: buildDeviceLabel(serial, rest.join(" "))
        };
      });
    return { devices, warnings: [] };
  } catch (error) {
    return { devices: [], warnings: [`Android/ADB: ${commandError(error)}`] };
  }
}

async function listIOSDevices() {
  if (process.platform !== "darwin" && !process.env.ENABLE_IOS_TOOLS) {
    return { devices: [], warnings: [] };
  }

  try {
    const { stdout } = await execFilePromise(ideviceId, ["-l"]);
    const ids = parseIOSDeviceIds(stdout);
    const devices = await Promise.all(ids.map(async (serial) => {
      let label = `iPhone/iPad (${serial.slice(0, 8)})`;
      try {
        const info = await execFilePromise(ideviceInfo, ["-u", serial, "-k", "DeviceName"]);
        if (info.stdout.trim()) label = info.stdout.trim();
      } catch (_error) {
        // The UDID is still usable even if its friendly name cannot be read.
      }
      return {
        serial,
        state: "device",
        platform: "ios",
        supportsTouches: false,
        label
      };
    }));
    return { devices, warnings: [] };
  } catch (error) {
    return { devices: [], warnings: [`iOS tools: ${commandError(error)}`] };
  }
}

function parseIOSDeviceIds(output) {
  return String(output)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[a-fA-F0-9-]{20,}$/.test(line));
}

function listApps(platform, serial, res) {
  if (!serial) {
    sendJson(res, 400, { error: "Missing device serial" });
    return;
  }

  if (platform === "proxy") {
    sendJson(res, 200, {
      apps: [{ packageName: "all-proxy-traffic", activity: "", label: "All iPhone HTTP/HTTPS traffic" }]
    });
    return;
  }
  if (platform === "ios") return listIOSApps(serial, res);
  if (platform !== "android") {
    sendJson(res, 400, { error: "Missing or invalid platform" });
    return;
  }

  execFile(adb, ["-s", serial, "shell", "pm", "list", "packages", "-3"], { windowsHide: true }, (packageError, packageOutput, packageStderr) => {
    if (packageError) {
      sendJson(res, 500, { error: packageStderr || packageError.message });
      return;
    }

    execFile(
      adb,
      ["-s", serial, "shell", "cmd", "package", "query-activities", "--brief", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER"],
      { windowsHide: true },
      (activityError, activityOutput, activityStderr) => {
        if (activityError) {
          sendJson(res, 500, { error: activityStderr || activityError.message });
          return;
        }

        sendJson(res, 200, { apps: parseLauncherApps(packageOutput, activityOutput) });
      }
    );
  });
}

function listIOSApps(serial, res) {
  execFile(
    ideviceInstaller,
    ["-u", serial, "-l"],
    { windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
    (error, stdout, stderr) => {
      if (error) {
        sendJson(res, 500, { error: stderr || `${error.message}. Install with: brew install ideviceinstaller` });
        return;
      }
      sendJson(res, 200, { apps: parseIOSApps(stdout) });
    }
  );
}

function parseIOSApps(output) {
  const apps = new Map();
  String(output).split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || /^Total:/i.test(trimmed) || /^CFBundleIdentifier\b/i.test(trimmed)) return;

    // libimobiledevice has emitted both CSV-like and descriptive formats.
    let match = trimmed.match(/^([a-zA-Z0-9.-]+)\s*,\s*"?([^",]+)"?\s*,\s*"?([^"].*?)"?$/);
    if (match) {
      addIOSApp(apps, match[1], match[3]);
      return;
    }

    match = trimmed.match(/^(?:Package|CFBundleIdentifier):\s*([a-zA-Z0-9.-]+).*?(?:Name|CFBundleDisplayName):\s*"?([^",]+)"?/i);
    if (match) addIOSApp(apps, match[1], match[2]);
  });
  return [...apps.values()].sort((left, right) => left.label.localeCompare(right.label));
}

function addIOSApp(apps, bundleId, label) {
  if (!bundleId || apps.has(bundleId)) return;
  const cleanLabel = String(label || "").trim().replace(/^"|"$/g, "");
  apps.set(bundleId, {
    packageName: bundleId,
    activity: "",
    label: cleanLabel || packageLabel(bundleId)
  });
}

function parseLauncherApps(packageOutput, activityOutput) {
  const installed = new Set(
    String(packageOutput)
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^package:/, ""))
      .filter(Boolean)
  );
  const apps = new Map();
  const activityPattern = /^\s*([a-zA-Z0-9_.]+)\/([^\s]+)\s*$/gm;
  let match;

  while ((match = activityPattern.exec(String(activityOutput)))) {
    const packageName = match[1];
    if (!installed.has(packageName) || apps.has(packageName)) continue;
    apps.set(packageName, {
      packageName,
      activity: match[2],
      label: packageLabel(packageName)
    });
  }

  return [...apps.values()].sort((left, right) => left.label.localeCompare(right.label));
}

function packageLabel(packageName) {
  const generic = new Set(["com", "org", "net", "android", "app", "mobile"]);
  const parts = packageName.split(".").filter((part) => !generic.has(part.toLowerCase()));
  const value = parts.at(-1) || packageName;
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function buildDeviceLabel(serial, detail) {
  const model = detail.match(/model:([^\s]+)/)?.[1]?.replace(/_/g, " ");
  const product = detail.match(/product:([^\s]+)/)?.[1];
  return [model || serial, product].filter(Boolean).join(" - ");
}

function parseForegroundPackage(output) {
  // Prefer the resumed activity: the focused window can be an IME or overlay.
  const activity = String(output).match(/(?:topResumedActivity|mResumedActivity|ResumedActivity)\s*[:=][^\r\n]*?\b([a-zA-Z][\w]*(?:\.[\w]+)+)\/[\w.$]+/);
  const focus = String(output).match(/mCurrentFocus\s*=[^\r\n]*?\b([a-zA-Z][\w]*(?:\.[\w]+)+)\/[\w.$]+/);
  return (activity || focus)?.[1] || "";
}

async function activeAndroidPackage(serial) {
  for (const service of ["activity", "window"]) {
    try {
      const { stdout } = await execFilePromise(adb, ["-s", serial, "shell", "dumpsys", service, ...(service === "activity" ? ["activities"] : [])], { timeout: 5000 });
      const packageName = parseForegroundPackage(stdout);
      if (packageName) return packageName;
    } catch (_error) {
      // Monitoring can continue even when a device does not expose its activity.
    }
  }
  return "";
}

async function streamDevice(platform, serial, packageName, res) {
  if (!serial) {
    sendJson(res, 400, { error: "Missing device serial" });
    return;
  }

  if (packageName && !/^[a-zA-Z0-9_.-]+$/.test(packageName)) {
    sendJson(res, 400, { error: "Invalid app identifier" });
    return;
  }

  if (platform === "ios") return streamIOSDevice(serial, packageName, res);
  if (platform === "proxy") return streamProxyDevice(res);
  if (platform === "android") {
    const launch = Boolean(packageName);
    packageName ||= await activeAndroidPackage(serial);
    if (res.destroyed) return;
    return streamAndroidDevice(serial, packageName, res, launch);
  }
  sendJson(res, 400, { error: "Missing or invalid platform" });
}

function proxyInfo() {
  const candidates = Object.values(os.networkInterfaces())
    .flat()
    .filter((address) => address && address.family === "IPv4" && !address.internal);
  const preferred = candidates.find((address) =>
    /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(address.address)
  );
  return {
    host: preferred?.address || candidates[0]?.address || "127.0.0.1",
    port: 7777,
    certificateUrl: "http://mitm.it"
  };
}

function streamProxyDevice(res) {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive"
  });
  res.write("\n");

  const info = proxyInfo();
  const send = (event) => {
    res.write(`data: ${JSON.stringify({
      id: event.id || makeId(),
      serial: "wifi-proxy",
      platform: "proxy",
      ...event
    })}\n\n`);
  };
  const child = spawn(
    process.platform === "win32" ? "py" : "python3",
    [
      "-c", "from mitmproxy.tools.main import mitmdump; mitmdump()",
      "--listen-host", "0.0.0.0",
      "--listen-port", String(info.port),
      "--set", "block_global=false",
      "--ignore-hosts", "(^|\\.)(apple\\.com|icloud\\.com|mzstatic\\.com|cdn-apple\\.com|apple-dns\\.net):443$",
      "-s", path.join(root, "proxy_capture.py")
    ],
    { windowsHide: true }
  );

  send({
    type: "connected",
    title: "Wi-Fi proxy ready",
    detail: `Set the iPhone Wi-Fi proxy to ${info.host}:${info.port}, then install/trust the certificate from ${info.certificateUrl}`,
    time: new Date().toISOString(),
    params: info
  });

  pipeLines(child.stdout, (line) => {
    const marker = line.indexOf("MONITOR_EVENT:");
    if (marker === -1) return;
    try {
      expandProxyEvents(JSON.parse(line.slice(marker + "MONITOR_EVENT:".length))).forEach(send);
    } catch (error) {
      send({
        type: "error",
        title: "Unable to parse proxy event",
        detail: error.message,
        raw: line,
        time: new Date().toISOString()
      });
    }
  });
  pipeLines(child.stderr, (line) => {
    send({
      type: "error",
      title: "Proxy message",
      detail: line,
      time: new Date().toISOString()
    });
  });
  child.on("error", (error) => {
    send({
      type: "error",
      title: "Proxy could not start",
      detail: `${error.message}. Install mitmproxy with: py -m pip install --user mitmproxy`,
      time: new Date().toISOString()
    });
  });
  child.on("exit", (code) => {
    if (code && !res.writableEnded) {
      send({
        type: "error",
        title: "Proxy stopped",
        detail: `mitmproxy exited with code ${code}. Port 7777 may already be in use.`,
        time: new Date().toISOString()
      });
    }
  });

  reqClose(res, () => {
    if (!child.killed) child.kill();
  });
}

function classifyProxyEvent(event) {
  if (event.type !== "network") return event;

  const params = normalizeProxyParams(event.params || {});
  const normalizedEvent = { ...event, params };
  if (isBinaryBody(params.requestBody)) {
    if (!isFirebaseProxyEvent(params.url)) return normalizedEvent;
    return {
      ...normalizedEvent,
      type: "analytics",
      title: "Firebase upload",
      detail: `Firebase/GA4 request · ${proxyEndpoint(params.url)}`,
      params: { ...params, firebase_endpoint: true },
      firebaseDecoded: decodeFirebaseBody(params.requestBody)
    };
  }
  const decoded = decodeProxyText([
    params.url,
    JSON.stringify(params.requestBody),
    JSON.stringify(params.responseBody)
  ].filter(Boolean).join("\n"));
  const bodyNamedEvents = proxyNamedEvents(params.requestBody)
    .map(normalizeProxyEventName)
    .filter(Boolean);
  const bodyEcommerceEvents = bodyNamedEvents.filter((name) => ecommerceNames.includes(name));
  if (bodyEcommerceEvents.length) {
    const counts = bodyEcommerceEvents.reduce((result, name) => {
      result[name] = (result[name] || 0) + 1;
      return result;
    }, {});
    const summary = Object.entries(counts)
      .map(([name, count]) => count > 1 ? `${name} ×${count}` : name)
      .join(" + ");
    return {
      ...normalizedEvent,
      type: "ecommerce",
      title: summary,
      detail: `${bodyEcommerceEvents.length} ecommerce event${bodyEcommerceEvents.length === 1 ? "" : "s"} · ${proxyEndpoint(params.url)}`,
      params: { event_summary: counts, ...params }
    };
  }
  const ecommerceName = ecommerceNames.find((name) =>
    new RegExp(`(^|[^a-z0-9])${name}([^a-z0-9]|$)`, "i").test(decoded)
  );

  if (ecommerceName) {
    return {
      ...normalizedEvent,
      type: "ecommerce",
      title: ecommerceName,
      detail: `${proxyEventLabel(ecommerceName)} · ${proxyEndpoint(params.url)}`,
      params: { event_name: ecommerceName, ...params }
    };
  }

  if (bodyNamedEvents.length) {
    const counts = bodyNamedEvents.reduce((result, name) => {
      result[name] = (result[name] || 0) + 1;
      return result;
    }, {});
    const summary = Object.entries(counts)
      .map(([name, count]) => count > 1 ? `${name} ×${count}` : name)
      .join(" + ");
    return {
      ...normalizedEvent,
      type: proxySemanticType(bodyNamedEvents) || "analytics",
      title: summary,
      detail: `${bodyNamedEvents.length} named event${bodyNamedEvents.length === 1 ? "" : "s"} · ${proxyEndpoint(params.url)}`,
      params: { event_summary: counts, ...params }
    };
  }

  if (isAdjustProxyEvent(params, decoded)) {
    const eventToken = proxyValue(params.requestBody, "event_token");
    return {
      ...normalizedEvent,
      type: "adjust",
      title: eventToken ? `Adjust ${eventToken}` : "Adjust event",
      detail: `Adjust request · ${proxyEndpoint(params.url)}`,
      params
    };
  }

  const analyticsName = proxyAnalyticsName(decoded);
  if (analyticsName) {
    return {
      ...normalizedEvent,
      type: "analytics",
      title: analyticsName,
      detail: `Analytics event · ${proxyEndpoint(params.url)}`,
      params: { event_name: analyticsName, ...params }
    };
  }

  if (isFirebaseProxyEvent(params.url)) {
    return {
      ...normalizedEvent,
      type: "analytics",
      title: "Firebase upload",
      detail: `Firebase/GA4 request · ${proxyEndpoint(params.url)}`,
      params: { firebase_endpoint: true, ...params }
    };
  }

  return normalizedEvent;
}

function expandProxyEvents(event) {
  const upload = classifyProxyEvent(event);
  const decoded = upload.firebaseDecoded;
  if (!decoded?.eventCount || !['decoded', 'partial'].includes(decoded.status)) return [upload];
  upload.id ||= makeId();
  upload.type = 'network';
  upload.detail = `${decoded.eventCount} Firebase event · ${proxyEndpoint(upload.params.url)}`;
  const records = [upload];
  decoded.bundles.forEach((bundle, bundleIndex) => bundle.events.forEach((item, eventIndex) => {
    const stamp = typeof item.timestamp_millis === 'number' ? new Date(item.timestamp_millis) : null;
    const time = stamp && Number.isFinite(stamp.getTime()) ? stamp.toISOString() : upload.time;
    records.push({
      id: `${upload.id}:firebase:${bundleIndex}:${eventIndex}`,
      type: ecommerceNames.includes(item.name) ? 'ecommerce' : 'analytics',
      title: item.name,
      detail: `${item.raw_name} · ${proxyEndpoint(upload.params.url)}`,
      time,
      params: item.params,
      firebaseEvent: { sourceId: upload.id, bundleIndex, eventIndex, raw_name: item.raw_name,
        timestamp_millis: item.timestamp_millis, app: bundle.app, user_properties: bundle.user_properties },
      raw: `${upload.raw || upload.params.url}\nFirebase ${item.raw_name}\n${JSON.stringify(item.params)}`
    });
  }));
  return records;
}

function isFirebaseProxyEvent(value) {
  try {
    const hostname = new URL(value).hostname.toLowerCase().replace(/^\.+/, "");
    return firebaseProxyDomains.has(hostname)
      || hostname.endsWith(".app-measurement.com")
      || hostname.endsWith(".app-analytics-services.com")
      || hostname.endsWith(".app-analytics-services-att.com")
      || hostname.endsWith(".firebaselogging-pa.googleapis.com");
  } catch (_error) {
    return false;
  }
}

function proxySemanticType(names) {
  if (names.some((name) => /(scroll|swipe)/i.test(name))) return "scroll";
  if (names.some((name) => /(click|tap|press)/i.test(name))) return "click";
  if (names.some((name) =>
    /^(screen_view|page_view|screen_load|page_load|view_screen|screen_open)$/i.test(name)
  )) return "load";
  return "";
}

function isAdjustProxyEvent(params, decoded) {
  try {
    const hostname = new URL(params.url).hostname;
    if (/(^|\.)adjust\.(com|net)$/i.test(hostname)) return true;
  } catch (_error) {
    // Fall back to payload markers.
  }
  return /(^|[^a-z0-9])event_token([^a-z0-9]|$)/i.test(decoded)
    && /(^|[^a-z0-9])app_token([^a-z0-9]|$)/i.test(decoded);
}

function proxyValue(value, wantedKey) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = proxyValue(item, wantedKey);
      if (found != null) return found;
    }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  for (const [key, childValue] of Object.entries(value)) {
    if (key === wantedKey) return childValue;
    const found = proxyValue(childValue, wantedKey);
    if (found != null) return found;
  }
  return null;
}

function proxyEcommerceEvents(value, key = "") {
  return proxyNamedEvents(value)
    .map(normalizeProxyEventName)
    .filter((name) => ecommerceNames.includes(name));
}

function proxyNamedEvents(value, parentKey = "") {
  if (Array.isArray(value)) {
    return value.flatMap((item) => proxyNamedEvents(item, parentKey));
  }
  if (!value || typeof value !== "object") return [];

  const found = [];
  for (const [childKey, childValue] of Object.entries(value)) {
    if (
      (
        ["event_type", "event_name", "eventName", "eventType"].includes(childKey)
        || (childKey === "type" && parentKey === "event")
      )
      && typeof childValue === "string"
    ) {
      found.push(childValue);
    }
    found.push(...proxyNamedEvents(childValue, childKey));
  }
  return found;
}

function normalizeProxyEventName(value) {
  const normalized = String(value)
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/[\s-]+/g, "_")
    .toLowerCase();
  return ecommerceNames.find((name) =>
    name.replace(/_/g, "") === normalized.replace(/_/g, "")
  ) || normalized;
}

function normalizeProxyParams(params) {
  return {
    ...params,
    requestBody: parseProxyBody(params.requestBody),
    responseBody: parseProxyBody(params.responseBody)
  };
}

function parseProxyBody(body) {
  if (typeof body !== "string") return body;
  const trimmed = body.trim();
  if (!trimmed || trimmed.startsWith("<binary payload:")) return body;

  const decodedBody = decodeProxyText(trimmed);
  const layeredJson = parseJsonLayers(decodedBody);
  if (layeredJson !== decodedBody) return layeredJson;
  if (!trimmed.includes("=")) return decodeProxyText(trimmed);

  const parsed = {};
  const form = new URLSearchParams(trimmed);
  for (const [key, value] of form) {
    const cleanValue = parseNestedProxyValue(value, false);
    if (!(key in parsed)) {
      parsed[key] = cleanValue;
    } else if (Array.isArray(parsed[key])) {
      parsed[key].push(cleanValue);
    } else {
      parsed[key] = [parsed[key], cleanValue];
    }
  }
  return Object.keys(parsed).length ? parsed : decodeProxyText(trimmed);
}

function parseNestedProxyValue(value, shouldDecode = true) {
  const decoded = shouldDecode ? decodeProxyText(value) : String(value);
  return parseJsonLayers(decoded);
}

function parseJsonLayers(value) {
  let current = value;
  for (let depth = 0; depth < 5 && typeof current === "string"; depth += 1) {
    const trimmed = current.trim();
    const looksLikeJson = /^[\[{]/.test(trimmed)
      || (trimmed.startsWith('"') && trimmed.endsWith('"'));
    if (!looksLikeJson) break;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed === current) break;
      current = parsed;
    } catch (_error) {
      break;
    }
  }
  return current;
}

function decodeProxyText(value) {
  let decoded = String(value || "");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const next = decodeURIComponent(decoded.replace(/\+/g, " "));
      if (next === decoded) break;
      decoded = next;
    } catch (_error) {
      break;
    }
  }
  return decoded;
}

function proxyAnalyticsName(value) {
  const patterns = [
    /(?:^|[?&\s,{"])en[=:]\s*["']?([a-zA-Z][a-zA-Z0-9_]*)/i,
    /["']event_name["']\s*:\s*["']([a-zA-Z][a-zA-Z0-9_]*)/i,
    /["']eventName["']\s*:\s*["']([a-zA-Z][a-zA-Z0-9_]*)/i
  ];
  for (const pattern of patterns) {
    const match = String(value).match(pattern);
    if (match) return match[1];
  }
  return "";
}

function proxyEventLabel(name) {
  const labels = {
    add_payment_info: "Payment information added",
    add_shipping_info: "Shipping information added",
    add_to_cart: "Product added to cart",
    add_to_wishlist: "Product added to wishlist",
    begin_checkout: "Checkout started",
    purchase: "Purchase completed",
    refund: "Refund",
    remove_from_cart: "Product removed from cart",
    select_item: "Product selected",
    select_promotion: "Promotion selected",
    view_cart: "Cart viewed",
    view_item: "Product viewed",
    view_item_list: "Product list viewed",
    view_promotion: "Promotion viewed"
  };
  return labels[name] || name.replace(/_/g, " ");
}

function proxyEndpoint(value) {
  try {
    const url = new URL(value);
    return `${url.hostname}${url.pathname}`;
  } catch (_error) {
    return String(value || "Unknown endpoint");
  }
}

function streamAndroidDevice(serial, packageName, res, launch = true) {

  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive"
  });
  res.write("\n");

  const children = [];
  const send = (event) => {
    res.write(`data: ${JSON.stringify({ ...event, serial, platform: "android" })}\n\n`);
  };

  send({
    id: makeId(),
    type: "connected",
    title: "Monitor connected",
    packageName,
    detail: `Listening to ${serial}`,
    time: new Date().toISOString()
  });

  // Firebase documents these log tags for immediate Analytics verification.
  // Enable them for the selected emulator so FA/FA-SVC event lines reach the
  // existing parser without requiring separate terminal commands.
  enableFirebaseLogging(serial, packageName, () => {
    if (launch && packageName) launchApp(serial, packageName);
  });

  // Only tail the current log. Without -T, logcat first dumps its complete
  // in-memory history and overwhelms both the SSE connection and the UI.
  const logcat = spawn(adb, ["-s", serial, "logcat", "-v", "time", "-T", "1"], { windowsHide: true });
  const touches = spawn(adb, ["-s", serial, "shell", "getevent", "-lt"], { windowsHide: true });
  children.push(logcat, touches);

  pipeLines(logcat.stdout, createLogcatParser(send));

  pipeLines(logcat.stderr, (line) => {
    send({
      id: makeId(),
      type: "error",
      title: "Logcat error",
      detail: line,
      time: new Date().toISOString()
    });
  });

  const touchParser = createTouchParser(send);
  pipeLines(touches.stdout, touchParser);
  pipeLines(touches.stderr, (line) => {
    send({
      id: makeId(),
      type: "error",
      title: "Input stream error",
      detail: line,
      time: new Date().toISOString()
    });
  });

  reqClose(res, () => {
    children.forEach((child) => {
      if (!child.killed) child.kill();
    });
  });
}

function streamIOSDevice(serial, bundleId, res) {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive"
  });
  res.write("\n");

  const children = [];
  const send = (event) => {
    res.write(`data: ${JSON.stringify({ ...event, serial, platform: "ios" })}\n\n`);
  };

  send({
    id: makeId(),
    type: "connected",
    title: "iPhone connected",
    detail: "System logs are live. iOS does not expose system-wide touch coordinates.",
    time: new Date().toISOString()
  });

  // Start syslog before launching so Firebase and Adjust startup messages are
  // not missed. The parser ignores unrelated processes in the device log.
  const syslog = spawn(ideviceSyslog, ["-u", serial], { windowsHide: true });
  children.push(syslog);
  pipeLines(syslog.stdout, createLogcatParser(send));
  pipeLines(syslog.stderr, (line) => {
    send({
      id: makeId(),
      type: "error",
      title: "iOS log stream error",
      detail: line,
      time: new Date().toISOString()
    });
  });
  syslog.on("error", (error) => {
    send({
      id: makeId(),
      type: "error",
      title: "Unable to start idevicesyslog",
      detail: `${error.message}. Install with: brew install libimobiledevice`,
      time: new Date().toISOString()
    });
  });

  // Firebase accepts -FIRDebugEnabled as a launch argument on Apple platforms.
  // devicectl is supplied by Xcode 15 and can launch an already installed app.
  if (bundleId) execFile(
    xcrun,
    ["devicectl", "device", "process", "launch", "--device", serial, "--terminate-existing", bundleId, "--", "-FIRDebugEnabled", "-FIRAnalyticsDebugEnabled"],
    { windowsHide: true },
    (error, _stdout, stderr) => {
      if (!error) return;
      send({
        id: makeId(),
        type: "error",
        title: "App could not be launched automatically",
        detail: String(stderr || error.message).trim() + " Open the app manually on the iPhone; log monitoring will continue.",
        time: new Date().toISOString()
      });
    }
  );

  reqClose(res, () => {
    children.forEach((child) => {
      if (!child.killed) child.kill();
    });
  });
}

function enableFirebaseLogging(serial, packageName, onReady) {
  ["FA", "FA-SVC"].forEach((tag) => {
    execFile(
      adb,
      ["-s", serial, "shell", "setprop", `log.tag.${tag}`, "VERBOSE"],
      { windowsHide: true },
      () => {}
    );
  });

  if (!packageName) return onReady();
  execFile(
    adb,
    ["-s", serial, "shell", "setprop", "debug.firebase.analytics.app", packageName],
    { windowsHide: true },
    () => onReady()
  );
}

function launchApp(serial, packageName) {
  execFile(
    adb,
    ["-s", serial, "shell", "monkey", "-p", packageName, "-c", "android.intent.category.LAUNCHER", "1"],
    { windowsHide: true },
    () => {}
  );
}

function reqClose(res, callback) {
  res.on("close", callback);
  res.on("finish", callback);
}

function execFilePromise(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { windowsHide: true, maxBuffer: 10 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      if (error) {
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

function commandError(error) {
  return String(error?.stderr || error?.message || error).trim();
}

function pipeLines(stream, onLine) {
  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    lines.forEach((line) => {
      const trimmed = line.trim();
      if (trimmed) onLine(trimmed);
    });
  });
}

function createLogcatParser(send) {
  let firebaseEvent = null;

  return (line) => {
    const singleLineEvent = parseLogcatLine(line);
    if (singleLineEvent) send(singleLineEvent);

    const message = firebaseLogMessage(line);
    if (message == null) return;

    if (!firebaseEvent) {
      if (!/^event\s*\{$/i.test(message)) return;
      firebaseEvent = {
        time: parseLogcatTime(line),
        depth: 1,
        name: "",
        params: {},
        currentParam: "",
        currentValue: undefined,
        inParam: false,
        raw: [line]
      };
      return;
    }

    firebaseEvent.raw.push(line);

    if (/^param\s*\{$/i.test(message)) {
      firebaseEvent.depth += 1;
      firebaseEvent.inParam = true;
      firebaseEvent.currentParam = "";
      firebaseEvent.currentValue = undefined;
      return;
    }

    const openCount = (message.match(/\{/g) || []).length;
    const closeCount = (message.match(/\}/g) || []).length;

    const name = message.match(/^name:\s*(.+)$/i)?.[1]?.trim();
    if (name) {
      if (firebaseEvent.inParam) {
        firebaseEvent.currentParam = name;
      } else if (firebaseEvent.depth === 1) {
        firebaseEvent.name = normalizeFirebaseName(name);
      }
    }

    const value = message.match(/^(?:string|int|double|float)_value:\s*(.*)$/i);
    if (value && firebaseEvent.inParam) {
      firebaseEvent.currentValue = cleanValue(value[1]);
    }

    if (closeCount && firebaseEvent.inParam && firebaseEvent.depth === 2) {
      if (firebaseEvent.currentParam) {
        firebaseEvent.params[firebaseEvent.currentParam] = firebaseEvent.currentValue ?? "";
      }
      firebaseEvent.inParam = false;
      firebaseEvent.currentParam = "";
      firebaseEvent.currentValue = undefined;
    }

    firebaseEvent.depth += openCount - closeCount;
    if (firebaseEvent.depth > 0) return;

    if (firebaseEvent.name) {
      const type = ecommerceNames.includes(firebaseEvent.name) ? "ecommerce" : "analytics";
      send({
        id: makeId(),
        type,
        title: firebaseEvent.name,
        detail: type === "ecommerce" ? productLabel(firebaseEvent.params) : analyticsLabel(firebaseEvent.params),
        time: firebaseEvent.time,
        raw: firebaseEvent.raw.join("\n"),
        params: firebaseEvent.params
      });
    }

    firebaseEvent = null;
  };
}

function firebaseLogMessage(line) {
  return line.match(/\bFA(?:-SVC)?\b\s*(?:\(\s*\d+\s*\))?\s*:\s*(.*)$/i)?.[1]?.trim() ?? null;
}

function normalizeFirebaseName(value) {
  return String(value).replace(/\([^)]*\)$/, "").trim();
}

function parseLogcatLine(line) {
  const time = parseLogcatTime(line);
  const activity = parseActivityEvent(line, time);
  if (activity) return activity;

  const adjust = parseAdjustEvent(line, time);
  if (adjust) return adjust;

  const commerce = parseEcommerceEvent(line, time);
  if (commerce) return commerce;

  const analytics = parseAnalyticsEvent(line, time);
  if (analytics) return analytics;

  const web = parseWebEvent(line, time);
  if (web) return web;

  return null;
}

function parseAdjustEvent(line, time) {
  // Android uses an Adjust logcat tag while iOS commonly prefixes messages
  // with `[Adjust]`. Keep this intentionally narrow to avoid generic response
  // logs being classified as attribution events.
  if (!/\bAdjust\b[^:\n]{0,30}:/i.test(line)) return null;

  const responseText = line.match(/\bResponse:\s*(\{.*\})\s*$/i)?.[1];
  let response = {};
  if (responseText) {
    try {
      response = JSON.parse(responseText);
    } catch (_error) {
      response = {};
    }
  }

  const message = String(response.message || line);
  const tracked = message.match(/\bEvent tracked\s*["']([^"']+)["']/i);
  const failed = /\b(?:event tracking failed|failed event tracking|event failed)\b/i.test(message);
  const succeeded = /\b(?:event tracking succeeded|event tracked)\b/i.test(message);
  const tokenMatch = line.match(/\b(?:event_token|eventToken)\s*(?:[:=]|\s)\s*["']?([a-zA-Z0-9_-]+)/i);
  const token = String(response.event_token || response.eventToken || tracked?.[1] || tokenMatch?.[1] || "");

  if (!token && !failed && !succeeded) return null;

  const params = { ...response };
  if (token && !params.event_token) params.event_token = token;
  delete params.message;

  return {
    id: makeId(),
    type: "adjust",
    title: failed ? "Adjust event failed" : succeeded ? "Adjust event tracked" : "Adjust event",
    detail: token || String(response.message || "Adjust event"),
    time,
    raw: line,
    params
  };
}

function parseLogcatTime(line) {
  const match = line.match(/^(\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+)/);
  if (!match) return new Date().toISOString();
  return `${new Date().getFullYear()}-${match[1].replace(" ", "T")}`;
}

function parseActivityEvent(line, time) {
  const displayed = line.match(/Displayed\s+([^:]+\/[^\s:]+).*?(\+\d+[ms\d]*)?/);
  if (displayed) {
    return {
      id: makeId(),
      type: "load",
      title: "Screen loaded",
      detail: displayed[1],
      duration: displayed[2] || "",
      time,
      raw: line
    };
  }

  const start = line.match(/START\s+u\d+\s+\{.*?(?:cmp=([^\s}]+)|act=([^\s}]+)).*?\}/);
  if (start) {
    return {
      id: makeId(),
      type: "navigation",
      title: "Screen requested",
      detail: start[1] || start[2],
      time,
      raw: line
    };
  }

  return null;
}

function parseWebEvent(line, time) {
  const url = line.match(/https?:\/\/[^\s"')\]]+/)?.[0];
  if (!url) return null;

  // A URL can itself contain "page" (for example a Firebase page_load trace
  // report). Only navigation signals outside URLs establish a page change.
  const context = line.replace(/https?:\/\/[^\s"')\]]+/g, "");
  if (/\b(?:FirebasePerformance|FirebasePerf)\b/i.test(context)) return null;
  if (/\b(?:failed|failure|error|ERR_[A-Z_]+)\b|net::ERR_/i.test(context)) return null;
  const navigationCallback = /\b(?:onPageStarted|onPageFinished|onLoadStart|onLoadStop|loadUrl|didStartProvisionalNavigation|didFinishNavigation|didCommitNavigation|shouldOverrideUrlLoading|onNavigationStateChange)\b/i;
  const navigationMessage = /\b(?:navigat(?:e[ds]?|ing|ion)|(?:page|webview)\s+(?:load(?:ed|ing)?|open(?:ed|ing)?|start(?:ed|ing)?|finish(?:ed|ing)?)|(?:load(?:ed|ing)?|open(?:ed|ing)?)\s+(?:page|url))\b|\b(?:page\s+)?(?:url|location)\s+(?:changed|updated)\b/i;
  if (navigationCallback.test(context) || navigationMessage.test(context)) {
    return {
      id: makeId(),
      type: "page",
      title: "Page event",
      detail: url,
      time,
      raw: line
    };
  }

  return null;
}

function parseEcommerceEvent(line, time) {
  const name = findEcommerceName(line);
  if (!name) return null;
  const params = parseParams(line);
  const isConversion = /Marking event as conversion:/i.test(line);

  return {
    id: makeId(),
    type: "ecommerce",
    title: isConversion ? "Conversion marked" : name,
    detail: isConversion ? name : productLabel(params),
    time,
    raw: line,
    params
  };
}

function parseAnalyticsEvent(line, time) {
  const name = findAnalyticsName(line);
  if (!name) return null;

  const params = parseParams(line);
  const isConversion = /Marking event as conversion:/i.test(line);

  return {
    id: makeId(),
    type: "analytics",
    title: isConversion ? "Conversion marked" : name,
    detail: isConversion ? name : analyticsLabel(params),
    time,
    raw: line,
    params
  };
}

function findAnalyticsName(line) {
  // Limit the generic matcher to analytics-shaped log entries so ordinary
  // application logs containing fields such as "name=" do not flood the UI.
  const isAnalyticsLog = /(?:\bFA(?:-SVC)?\b|FirebaseAnalytics|Analytics|Logging event|Marking event as conversion|params?\s*[:=]\s*Bundle\[\{)/i.test(line);
  if (!isAnalyticsLog) return "";

  // Firebase also logs user-property dumps as indented `name:` lines. Those
  // are not events. Match complete event log shapes instead of any name field.
  const patterns = [
    /Logging event \([^)]*\):\s*([a-zA-Z_][a-zA-Z0-9_]*)/i,
    /Logging event:\s*.*?\bname\s*=\s*["']?([a-zA-Z_][a-zA-Z0-9_]*)/i,
    /Logging event:\s*origin\s*,\s*name\s*,\s*params\s*:\s*[^,]+\s*,\s*([a-zA-Z_][a-zA-Z0-9_]*)/i,
    /Event logged\.?\s*(?:Event )?name(?:\s*,\s*parameters)?\s*:\s*([a-zA-Z_][a-zA-Z0-9_]*)/i,
    /Event name\s*,\s*parameters\s*:\s*([a-zA-Z_][a-zA-Z0-9_]*)/i,
    /Marking event as conversion:\s*([a-zA-Z_][a-zA-Z0-9_]*)/i,
    /(?:event_name|eventName|name|event)\s*[:=]\s*["']?([a-zA-Z_][a-zA-Z0-9_]*)["']?\s*,\s*(?:params?|parameters)\s*[:=]\s*Bundle\[\{/i
  ];

  for (const pattern of patterns) {
    const match = line.match(pattern);
    if (match) return match[1];
  }

  return "";
}

function findEcommerceName(line) {
  const name = findAnalyticsName(line);
  return ecommerceNames.includes(name) ? name : "";
}

function parseParams(line) {
  const params = {};
  const bundleBody = extractFirstBundleBody(line);
  if (bundleBody) {
    Object.assign(params, parseBundleBody(bundleBody));
  }

  const lineWithoutBundles = stripBundles(line);
  const pairPattern = /([a-zA-Z0-9_]+)\s*=\s*("[^"]+"|'[^']+'|[^,\s\]]+)/g;
  let match;
  while ((match = pairPattern.exec(lineWithoutBundles))) {
    const key = match[1];
    if (!isWrapperParam(key) && !params[key]) params[key] = cleanValue(match[2]);
  }

  return params;
}

function parseBundleBody(body) {
  const params = {};
  splitTopLevel(body).forEach((piece) => {
    const separator = piece.indexOf("=");
    if (separator < 0) return;

    const key = piece.slice(0, separator).trim();
    const value = piece.slice(separator + 1).trim();
    if (!key || isWrapperParam(key)) return;

    params[key] = parseBundleValue(value);
  });
  return params;
}

function parseBundleValue(value) {
  if (/^\[Bundle\[\{/.test(value)) {
    return extractBundleArray(value).map(parseBundleBody);
  }

  if (/^Bundle\[\{/.test(value)) {
    const body = extractFirstBundleBody(value);
    return body ? parseBundleBody(body) : cleanValue(value);
  }

  return cleanValue(value);
}

function extractBundleArray(value) {
  const bundles = [];
  let index = 0;

  while (index < value.length) {
    const start = value.indexOf("Bundle[{", index);
    if (start < 0) break;

    const extracted = extractBundleAt(value, start);
    if (!extracted) break;

    bundles.push(extracted.body);
    index = extracted.end;
  }

  return bundles;
}

function extractFirstBundleBody(text) {
  const start = text.indexOf("Bundle[{");
  if (start < 0) return "";
  return extractBundleAt(text, start)?.body || "";
}

function extractBundleAt(text, start) {
  const bodyStart = start + "Bundle[{".length;
  let depth = 1;

  for (let index = bodyStart; index < text.length - 1; index += 1) {
    const pair = text.slice(index, index + 2);
    if (pair === "[{") {
      depth += 1;
      index += 1;
      continue;
    }

    if (pair === "}]") {
      depth -= 1;
      if (depth === 0) {
        return {
          body: text.slice(bodyStart, index),
          end: index + 2
        };
      }
      index += 1;
    }
  }

  return null;
}

function splitTopLevel(text) {
  const pieces = [];
  let start = 0;
  let square = 0;
  let curly = 0;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "[") square += 1;
    if (char === "]") square = Math.max(0, square - 1);
    if (char === "{") curly += 1;
    if (char === "}") curly = Math.max(0, curly - 1);

    if (char === "," && square === 0 && curly === 0) {
      pieces.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }

  const finalPiece = text.slice(start).trim();
  if (finalPiece) pieces.push(finalPiece);
  return pieces;
}

function stripBundles(text) {
  let output = "";
  let index = 0;

  while (index < text.length) {
    const start = text.indexOf("Bundle[{", index);
    if (start < 0) {
      output += text.slice(index);
      break;
    }

    output += text.slice(index, start);
    const extracted = extractBundleAt(text, start);
    if (!extracted) break;
    index = extracted.end;
  }

  return output;
}

function isWrapperParam(key) {
  return ["event", "name", "event_name", "eventName", "params", "parameters"].includes(key);
}

function productLabel(params) {
  const firstItem = Array.isArray(params.items) ? params.items[0] || {} : {};
  return params.item_name
    || params.item_id
    || params.product_name
    || params.product_id
    || params.promotion_name
    || params.promotion_id
    || params.creative_name
    || params.creative_slot
    || params.item_list_name
    || params.item_list_id
    || params.transaction_id
    || params.order_id
    || firstItem.item_name
    || firstItem.item_id
    || firstItem.promotion_name
    || firstItem.promotion_id
    || firstItem.creative_name
    || "Ecommerce event";
}

function analyticsLabel(params) {
  return params.screen_name
    || params.page_title
    || params["ga_screen(_sn)"]
    || params["ga_screen_class(_sc)"]
    || params.method
    || params.content_type
    || params.item_name
    || params.item_id
    || "Analytics event";
}

function cleanValue(value) {
  const trimmed = String(value).replace(/^["']|["']$/g, "");
  // Preserve explicit decimal precision from analytics logs. Converting 139.0
  // to a Number would make it 139 and discard the format the SDK emitted.
  if (/^-?\d+\.\d*0$/.test(trimmed)) return trimmed;
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || trimmed === "") return trimmed;
  // Event IDs are commonly 64-bit integers. JavaScript numbers silently alter
  // them, so preserve unsafe integer values exactly as strings.
  if (/^-?\d+$/.test(trimmed) && !Number.isSafeInteger(numeric)) return trimmed;
  return numeric;
}

function createTouchParser(send) {
  // `getevent` multiplexes every Android input node into one stream. Keep a
  // separate gesture state for each node so multi-display emulator devices do
  // not combine their coordinates into phantom scrolls.
  const touches = new Map();

  return (line) => {
    const value = line.match(/\s(EV_ABS|EV_KEY)\s+([A-Z0-9_]+)\s+([a-fA-F0-9]+|DOWN|UP)/);
    if (!value) return;

    const source = line.match(/(\/dev\/input\/event\d+):/)?.[1] || "default";
    const touch = touchForSource(touches, source);
    const [, group, code, raw] = value;
    const number = raw === "DOWN" ? 1 : raw === "UP" ? 0 : Number.parseInt(raw, 16);

    if (group === "EV_ABS" && code === "ABS_MT_POSITION_X") {
      touch.x = number;
      touch.hasX = true;
      if (touch.active) touch.moves += 1;
      captureTouchStart(touch);
    }

    if (group === "EV_ABS" && code === "ABS_MT_POSITION_Y") {
      touch.y = number;
      touch.hasY = true;
      if (touch.active) touch.moves += 1;
      captureTouchStart(touch);
    }

    const buttonDown = group === "EV_KEY" && code === "BTN_TOUCH" && number === 1;
    const trackingDown = group === "EV_ABS" && code === "ABS_MT_TRACKING_ID" && number !== 0xffffffff;
    if ((buttonDown || trackingDown) && !touch.active) {
      beginTouch(touch);
      return;
    }

    const buttonUp = group === "EV_KEY" && code === "BTN_TOUCH" && number === 0;
    const trackingUp = group === "EV_ABS" && code === "ABS_MT_TRACKING_ID" && number === 0xffffffff;
    if ((buttonUp || trackingUp) && touch.active) {
      if (!touch.startCaptured) captureTouchStart(touch);
      const dx = touch.x - touch.startX;
      const dy = touch.y - touch.startY;
      const distance = Math.hypot(dx, dy);
      const isScroll = distance > 35 || touch.moves > 10;
      const duration = Date.now() - touch.startedAt;

      send({
        id: makeId(),
        type: isScroll ? "scroll" : "click",
        title: isScroll ? "Scroll" : "Tap",
        detail: isScroll
          ? `${direction(dx, dy)} from ${touch.startX}, ${touch.startY} to ${touch.x}, ${touch.y}`
          : `x ${touch.x}, y ${touch.y}`,
        duration: `${duration}ms`,
        time: new Date().toISOString()
      });

      touch.active = false;
    }
  };
}

function touchForSource(touches, source) {
  if (!touches.has(source)) {
    touches.set(source, {
      active: false,
      hasX: false,
      hasY: false,
      startCaptured: false,
      startX: 0,
      startY: 0,
      x: 0,
      y: 0,
      moves: 0,
      startedAt: 0
    });
  }
  return touches.get(source);
}

function beginTouch(touch) {
  touch.active = true;
  touch.hasX = false;
  touch.hasY = false;
  touch.startCaptured = false;
  touch.moves = 0;
  touch.startedAt = Date.now();
}

function captureTouchStart(touch) {
  if (!touch.active || touch.startCaptured || !touch.hasX || !touch.hasY) return;
  touch.startX = touch.x;
  touch.startY = touch.y;
  touch.startCaptured = true;
  touch.moves = 0;
}

function direction(dx, dy) {
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? "right" : "left";
  return dy > 0 ? "down" : "up";
}

function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
