const assert = require("assert");
const { spawn } = require("child_process");

const server = spawn(process.execPath, ["server.js"], {
  cwd: __dirname,
  env: { ...process.env, PORT: "5175" },
  windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"]
});

async function main() {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Server start timed out")), 5000);
    server.stdout.on("data", (chunk) => {
      if (!String(chunk).includes("Mobile event monitor running")) return;
      clearTimeout(timer);
      resolve();
    });
    server.on("exit", (code) => reject(new Error(`Server exited with ${code}`)));
  });

  const devices = await fetch("http://127.0.0.1:5175/api/devices").then((response) => response.json());
  assert(devices.devices.some((device) => device.platform === "proxy"));

  const aborter = new AbortController();
  const stream = await fetch(
    "http://127.0.0.1:5175/api/stream?platform=proxy&serial=wifi-proxy&package=all-proxy-traffic",
    { signal: aborter.signal }
  );
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let captured = "";

  const capture = (async () => {
    while (!captured.includes('"type":"network"')) {
      const result = await reader.read();
      if (result.done) break;
      if (result.value) captured += decoder.decode(result.value);
    }
  })();
  await new Promise((resolve) => setTimeout(resolve, 4000));
  await runCurl();
  await Promise.race([
    capture,
    new Promise((_, reject) => setTimeout(() => reject(new Error("Proxy event timed out")), 10000))
  ]);

  aborter.abort();
  assert(captured.includes('"title":"Wi-Fi proxy ready"'));
  if (!captured.includes('"type":"network"')) console.error(captured);
  assert(captured.includes('"type":"network"'));
  console.log("proxy integration test OK");
}

function runCurl() {
  return new Promise((resolve, reject) => {
    const curl = spawn(
      "curl.exe",
      ["-sS", "--max-time", "10", "-x", "http://127.0.0.1:7777", "http://example.com/"],
      { windowsHide: true }
    );
    curl.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`curl exited with ${code}`)));
    curl.on("error", reject);
  });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    if (!server.killed) server.kill();
  });
