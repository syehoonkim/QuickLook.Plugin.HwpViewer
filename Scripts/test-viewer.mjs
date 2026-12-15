// node Scripts/test-viewer.mjs [path-to-Chrome-or-Edge]
// Run the shipped viewer and WASM with a local stand-in for the WebView2 host.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function runTests() {
  const frame = document.querySelector("iframe");
  const messages = [];
  const assert = (ok, reason) => { if (!ok) throw new Error(reason); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(check, reason) {
    for (let i = 0; i < 250; ++i) {
      if (check()) return;
      await wait(20);
    }
    throw new Error(reason + " " + JSON.stringify(messages));
  }

  const host = window.host = {
    addEventListener(_, fn) { this.receive = fn; },
    postMessage(message) {
      if (message.type === "document-read") return;
      message.pagesAtPost = frame.contentDocument.querySelectorAll(".page").length;
      messages.push(message);
    },
  };
  frame.src = "/index.html";
  await until(() => messages[0]?.type === "viewer-ready", "Initialization");
  const view = frame.contentWindow;
  const root = frame.contentDocument;
  const canvases = () => root.querySelectorAll(".page canvas");
  const first = () => root.querySelector(".page");
  const control = id => root.getElementById(id);
  const viewport = root.documentElement;
  const click = id => control(id).click();
  const near = (a, b) => Math.abs(a - b) < 2;
  function ctrlKey(key) {
    const event = new view.KeyboardEvent("keydown", { ctrlKey: true, key, cancelable: true });
    view.dispatchEvent(event);
    assert(event.defaultPrevented, "Zoom shortcut not handled " + key);
  }
  const load = url => {
    messages.length = 0;
    host.receive({ data: { type: "load-document", url } });
  };
  const { HwpDocument } = await view.getRhwp();
  const doc = HwpDocument.createEmpty();
  doc.createBlankDocument();
  for (let i = 0; i < 100; i++) {
    if (i) doc.insertPageBreak(0, i - 1, 0);
    doc.insertText(0, i, 0, "한글 " + i);
  }
  const hwp = URL.createObjectURL(new Blob([doc.exportHwp()]));
  const hwpx = URL.createObjectURL(new Blob([doc.exportHwpx()]));
  doc.free();
  const proto = HwpDocument.prototype;
  const originalRender = proto.renderPageToCanvas;
  const calls = [];
  proto.renderPageToCanvas = function (index, ...args) {
    calls.push(index);
    return originalRender.call(this, index, ...args);
  };

  for (const url of [hwp, hwpx]) {
    const format = url === hwp ? "HWP" : "HWPX";
    load(url);
    await until(() => messages.length, "First page");
    assert(messages[0].type === "load-complete" && messages[0].renderer === "canvas2d" &&
      messages[0].pagesAtPost === 1 && messages[0].pageCount === 100, JSON.stringify(messages));
    await until(() => root.querySelectorAll(".page").length === 100 &&
      canvases().length >= 3, "Page preparation");
    const bitmap = first().querySelector("canvas");
    const height = first().offsetHeight;
    assert(bitmap.width > 0 && height > first().offsetWidth, "Invalid page dimensions");
    assert(!control("view-controls").hidden && control("fit-width").ariaPressed === "true" &&
      near(first().offsetWidth, viewport.clientWidth - 24), "Initial fit width " +
      [control("view-controls").hidden, control("fit-width").ariaPressed, first().offsetWidth,
        viewport.clientWidth, view.innerWidth, root.body.clientWidth, root.querySelector("main").style.cssText]);
    root.querySelectorAll(".page")[49].scrollIntoView();
    await until(() => !bitmap.width && canvases().length >= 5, "Page eviction");
    assert(first().offsetHeight === height && canvases().length <= 6, "Layout or residency");
    const middle = root.querySelectorAll(".page")[49].querySelector("canvas");
    const oldWidth = middle.width;
    calls.length = 0;
    frame.width = Number(frame.width) + 80;
    await until(() => middle.width !== oldWidth && middle.width > 0, "Resize");
    await wait(250);
    assert(calls.includes(49) && calls.length <= 6 && !calls.includes(0),
      format + " unexpected resize work " + calls);

    const page = middle.parentElement;
    const bounds = () => page.getBoundingClientRect();
    click("fit-page");
    assert(control("fit-page").ariaPressed === "true" && bounds().top >= 0 &&
      bounds().bottom <= viewport.clientHeight && near(bounds().height, viewport.clientHeight - 24),
      "Fit current page " + JSON.stringify(bounds()));
    const oldHeight = bounds().height;
    frame.height = Number(frame.height) + 50;
    await until(() => bounds().height > oldHeight && bounds().top >= 0 &&
      bounds().bottom <= viewport.clientHeight, "Fit page after resize");

    click("zoom-reset");
    assert(control("zoom-reset").textContent === "100%" &&
      control("fit-page").ariaPressed === "false", "Reset to actual size");
    const nativeWidth = bounds().width;
    click("zoom-in");
    assert(near(bounds().width, nativeWidth * 1.1), "Zoom in");
    click("zoom-out");
    assert(near(bounds().width, nativeWidth), "Zoom out");
    ctrlKey("+");
    ctrlKey("+");
    assert(viewport.scrollWidth > viewport.clientWidth && view.scrollX > 0,
      "Horizontal scrolling at manual zoom");
    const x = 300, y = 220;
    const rx = (x - bounds().left) / bounds().width;
    const ry = (y - bounds().top) / bounds().height;
    const wheel = new view.WheelEvent("wheel", {
      clientX: x, clientY: y, ctrlKey: true, deltaY: -120, cancelable: true,
    });
    view.dispatchEvent(wheel);
    assert(wheel.defaultPrevented && near(bounds().width, nativeWidth * 1.5) &&
      near(bounds().left + rx * bounds().width, x) && near(bounds().top + ry * bounds().height, y),
      "Ctrl+wheel lost pointer " + JSON.stringify(bounds()));
    await until(() => near(middle.width, bounds().width * view.devicePixelRatio), "Bitmap after zoom");
    const ordinaryWheel = new view.WheelEvent("wheel", { deltaY: 120, cancelable: true });
    view.dispatchEvent(ordinaryWheel);
    assert(!ordinaryWheel.defaultPrevented && control("zoom-reset").textContent === "150%",
      "Normal scrolling was intercepted");
    const oldViewport = viewport.clientWidth;
    frame.width = Number(frame.width) - 20;
    await until(() => viewport.clientWidth !== oldViewport, "Manual zoom resize");
    assert(near(bounds().width, nativeWidth * 1.5), "Resize changed manual zoom");
    ctrlKey("-");
    assert(near(bounds().width, nativeWidth * 1.25), "Keyboard zoom out");
    ctrlKey("0");
    assert(near(bounds().width, nativeWidth), "Keyboard zoom reset");
    click("fit-width");
    assert(control("fit-width").ariaPressed === "true" && view.scrollX === 0 &&
      near(bounds().width, viewport.clientWidth - 24) && bounds().top < 0 && bounds().bottom > 0,
      "Return to width on same page");
    view.scrollTo(0, 0);
    await until(() => first().querySelector("canvas")?.width > 0 && !middle.width, "Return scroll");
  }

  load(hwp);
  load("/missing");
  await until(() => messages.length, "File error");
  await wait(100);
  assert(messages.length === 1 && messages[0].type === "load-failed" &&
    !canvases().length && control("view-controls").hidden, "Previous load was not cancelled");
  proto.renderPageToCanvas = () => { throw new Error("Canvas failed"); };
  load(hwp);
  await until(() => messages.length >= 2, "SVG fallback");
  assert(messages[0].type === "render-fallback" && messages[1].renderer === "svg" &&
    first().querySelector("svg"), "Incorrect fallback status");
  click("fit-page");
  assert(near(first().querySelector("svg").getBoundingClientRect().height,
    viewport.clientHeight - 24), "SVG page fit");
  frame.width = 320;
  await until(() => near(first().offsetWidth, viewport.clientWidth - 24),
    "Fit page in a narrow window");
  assert(control("view-controls").offsetWidth <= viewport.clientWidth,
    "Controls do not fit the narrow window");
  for (let i = 0; i < 25; i++) click("zoom-out");
  assert(control("zoom-out").disabled && control("zoom-reset").textContent === "10%", "Minimum zoom");
  for (let i = 0; i < 25; i++) click("zoom-in");
  assert(control("zoom-in").disabled && control("zoom-reset").textContent === "500%", "Maximum zoom");
  proto.renderPageSvg = () => { throw new Error("SVG failed"); };
  load(hwpx);
  await until(() => messages.length, "Render error");
  assert(messages[0].type === "render-failed" &&
    !messages.some(m => m.type === "load-complete"), "Incorrect success status");
  messages.length = 0;
  frame.src = "/broken.html";
  await until(() => messages.some(m => m.type === "init-failed"), "WASM error");
}

const asset = name => readFileSync(new URL("../" + name, import.meta.url));
const page = asset("index.html").toString().replace("<body>", `<body><script>
  window.chrome.webview = parent.host;
  window.getRhwp = () => import("./rhwp.js");
  if (location.pathname === "/broken.html") {
    window.fetch = () => Promise.resolve(new Response("invalid wasm"));
  }
</script>`);
const files = new Map([
  ["/", ["text/html", `<!doctype html><iframe width="700" height="600"></iframe>
    <script>(${runTests})().then(() => "PASS", e => e.stack)
      .then(body => fetch("/result", {method:"POST", body}));</script>`]],
  ["/index.html", ["text/html", page]],
  ["/broken.html", ["text/html", page]],
  ["/viewer.css", ["text/css", asset("viewer.css")]],
  ["/viewer.js", ["text/javascript", asset("viewer.js")]],
  ["/rhwp.js", ["text/javascript", asset("rhwp.js")]],
  ["/rhwp_bg.wasm", ["application/wasm", asset("rhwp_bg.wasm")]],
]);

const server = createServer((req, res) => {
  if (req.url === "/result" && req.method === "POST") {
    let result = "";
    req.setEncoding("utf8");
    req.on("data", chunk => { result += chunk; });
    req.on("end", () => {
      res.end();
      console.log(result);
      process.exitCode = result === "PASS" ? 0 : 1;
      browser.kill();
    });
    return;
  }
  const file = files.get(req.url);
  if (!file) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": file[0] + (file[0].startsWith("text/") ? "; charset=utf-8" : "") });
  res.end(file[1]);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
process.exitCode = 1;
const profilePrefix = join(tmpdir(), "hwp-viewer-test-");
const profile = mkdtempSync(profilePrefix);
const browser = spawn(process.argv[2] || "C:/Program Files/Google/Chrome/Application/chrome.exe", [
  "--headless", "--no-first-run", "--disable-background-networking", "--disable-extensions",
  "--user-data-dir=" + profile,
  "http://127.0.0.1:" + server.address().port,
], { windowsHide: true, timeout: 45000 });
browser.on("error", error => console.error(error.message));
browser.on("close", () => {
  server.close();
  server.closeAllConnections();
  if (profile.startsWith(profilePrefix) && profile.length === profilePrefix.length + 6) {
    rmSync(profile, { recursive: true, maxRetries: 5, retryDelay: 200 });
  }
  if (process.exitCode) console.error("Viewer test failed or browser exited early.");
});
