const viewerRoot = document.getElementById("viewer-root");
const parser = new DOMParser();
const textWidthCache = new Map();
// Keep high zoom and high-DPI screens from allocating hundreds of MB per page.
const MAX_CANVAS_PIXELS = 16_777_216;
const ZOOM_STEPS = [10, 15, 20, 25, 33, 40, 50, 60, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500];
const NEIGHBOR_PAGES = 2;
const RESIZE_DELAY_MS = 120;

let currentLoad = null;

function installTextMeasurement() {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) {
    throw new Error("Canvas 2D를 초기화할 수 없습니다.");
  }

  globalThis.measureTextWidth = (font, text) => {
    const key = font + "\n" + text;
    const cached = textWidthCache.get(key);
    if (cached !== undefined) return cached;

    context.font = font;
    const width = context.measureText(text).width;
    if (textWidthCache.size < 30_000) textWidthCache.set(key, width);
    return width;
  };
}

function postHostMessage(message) {
  window.chrome?.webview?.postMessage(message);
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

function showError(type, title, error) {
  const message = errorText(error);
  const box = document.createElement("div");
  box.className = "viewer-error";
  box.textContent = title + "\n" + message;
  viewerRoot.replaceChildren(box);
  postHostMessage({ type, error: message });
}

function releasePage(page) {
  if (page.canvas) {
    page.canvas.width = page.canvas.height = 0;
    page.canvas = null;
  }
  page.wrapper.replaceChildren();
  page.renderer = null;
}

function showPageError(page, error) {
  releasePage(page);
  page.failed = true;
  const message = errorText(error);
  const status = document.createElement("div");
  status.className = "page-status";
  status.textContent = (page.index + 1) + "페이지를 표시할 수 없습니다. " + message;
  page.wrapper.appendChild(status);
  postHostMessage({ type: "render-failed", pageIndex: page.index, error: message });
}

function renderScale(page) {
  const scale = page.wrapper.clientWidth / page.width * Math.max(1, window.devicePixelRatio || 1);
  return Math.min(scale, Math.sqrt(MAX_CANVAS_PIXELS / (page.width * page.height)));
}

function renderPage(handle, page) {
  const scale = renderScale(page);
  try {
    const canvas = page.canvas ?? document.createElement("canvas");
    page.canvas = canvas;
    canvas.setAttribute("aria-label", (page.index + 1) + "페이지");
    page.wrapper.replaceChildren(canvas);
    handle.renderPageToCanvas(page.index, canvas, scale);
    page.scale = scale;
    page.renderer = "canvas2d";
  } catch (canvasError) {
    releasePage(page);
    try {
      const svgText = handle.renderPageSvg(page.index);
      const parsed = parser.parseFromString(svgText, "image/svg+xml");
      const svg = parsed.documentElement;
      if (parsed.querySelector("parsererror") || svg.localName !== "svg") {
        throw new Error("SVG 형식이 올바르지 않습니다.");
      }
      svg.setAttribute("viewBox", [0, 0, page.width, page.height].join(" "));
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      page.wrapper.replaceChildren(svg);
      page.renderer = "svg";
      postHostMessage({
        type: "render-fallback",
        pageIndex: page.index,
        reason: errorText(canvasError),
      });
    } catch (svgError) {
      showPageError(page, "Canvas: " + errorText(canvasError) + "\nSVG: " + errorText(svgError));
    }
  }
  return page.renderer;
}

function installViewControls(pages, signal, scheduleRepaint) {
  const controls = document.getElementById("view-controls");
  const minus = document.getElementById("zoom-out");
  const plus = document.getElementById("zoom-in");
  const reset = document.getElementById("zoom-reset");
  const widthButton = document.getElementById("fit-width");
  const pageButton = document.getElementById("fit-page");
  const viewport = document.documentElement;
  let hideTimer;
  let mode = "width";
  let zoom = 100;

  // Find the nearest page even when the pointer is over a margin or the controls.
  function pageAt(y) {
    let low = 0;
    let high = pages.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      const bottom = pages[mid].wrapper.getBoundingClientRect().bottom;
      const top = pages[mid + 1].wrapper.getBoundingClientRect().top;
      if (y < (bottom + top) / 2) high = mid;
      else low = mid + 1;
    }
    return pages[low];
  }

  function percent(page) {
    return mode === "manual" ? zoom :
      Math.max(1, Math.round(page.wrapper.getBoundingClientRect().width * 100 / page.width));
  }

  function updateControls() {
    const value = percent(pageAt(viewport.clientHeight / 2));
    reset.textContent = value + "%";
    reset.setAttribute("aria-label", "현재 " + value + "% · 100%로 재설정");
    minus.disabled = value <= ZOOM_STEPS[0];
    plus.disabled = value >= ZOOM_STEPS.at(-1);
    widthButton.setAttribute("aria-pressed", String(mode === "width"));
    pageButton.setAttribute("aria-pressed", String(mode === "page"));
  }

  function showControls() {
    controls.classList.add("shown");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => controls.classList.remove("shown"), 2400);
  }

  function sizeToViewport() {
    // The body excludes the reserved scrollbar gutter even before page two is added.
    const available = Math.floor(document.body.getBoundingClientRect().width) - 24;
    viewerRoot.style.setProperty("--fit-width", Math.max(1, available) + "px");
    viewerRoot.style.setProperty("--fit-height", Math.max(1, window.innerHeight - 24) + "px");
  }

  function changeView(nextMode, value, pointer) {
    const x = pointer?.clientX ?? viewport.clientWidth / 2;
    const y = pointer?.clientY ?? viewport.clientHeight / 2;
    const page = pageAt(y);
    const before = page.wrapper.getBoundingClientRect();
    const rx = (x - before.left) / before.width;
    const ry = (y - before.top) / before.height;

    mode = nextMode;
    zoom = value ?? zoom;
    viewerRoot.dataset.mode = mode;
    viewerRoot.style.setProperty("--zoom", zoom / 100);
    sizeToViewport();
    const after = page.wrapper.getBoundingClientRect();
    if (mode === "page") {
      window.scrollBy(0, after.top + (after.height - viewport.clientHeight) / 2);
    } else {
      // Preserve the point under the cursor, or the viewport center for button zoom.
      window.scrollBy(after.left + rx * after.width - x, after.top + ry * after.height - y);
    }
    scheduleRepaint();
    updateControls();
    showControls();
  }

  function step(direction, pointer) {
    const current = percent(pageAt(pointer?.clientY ?? viewport.clientHeight / 2));
    const value = direction > 0 ? ZOOM_STEPS.find(n => n > current) :
      ZOOM_STEPS.findLast(n => n < current);
    if (value !== undefined) changeView("manual", value, pointer);
    else showControls();
  }

  minus.addEventListener("click", () => step(-1), { signal });
  plus.addEventListener("click", () => step(1), { signal });
  reset.addEventListener("click", () => changeView("manual", 100), { signal });
  widthButton.addEventListener("click", () => changeView("width"), { signal });
  pageButton.addEventListener("click", () => changeView("page"), { signal });
  window.addEventListener("wheel", event => {
    if (!event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    step(-Math.sign(event.deltaY), event);
  }, { signal, passive: false });
  window.addEventListener("keydown", event => {
    if (!event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === "+" || event.key === "=") step(1);
    else if (event.key === "-") step(-1);
    else if (event.key === "0") changeView("manual", 100);
    else return;
    event.preventDefault();
  }, { signal });
  window.addEventListener("pointermove", showControls, { signal });
  window.addEventListener("scroll", () => {
    if (mode !== "manual") updateControls();
  }, { signal, passive: true });
  window.addEventListener("resize", () => changeView(mode), { signal });
  signal.addEventListener("abort", () => {
    clearTimeout(hideTimer);
    controls.hidden = true;
    controls.classList.remove("shown");
    delete viewerRoot.dataset.mode;
  }, { once: true });

  viewerRoot.dataset.mode = mode;
  sizeToViewport();
  controls.hidden = false;
  updateControls();
  showControls();
}

function displayDocument(handle, signal, startedAt) {
  const pages = [];
  const visible = new Set();
  const resident = new Set();
  let frame = 0;
  let resizeTimer = 0;

  // Continue observing after a page leaves the viewport so it can be recreated.
  const observer = new IntersectionObserver((entries) => {
    if (signal.aborted) return;
    for (const entry of entries) {
      const index = Number(entry.target.dataset.pageIndex);
      if (entry.isIntersecting) visible.add(index);
      else visible.delete(index);
    }
    scheduleRender();
  });

  function appendPage(index) {
    const wrapper = document.createElement("section");
    wrapper.className = "page";
    wrapper.dataset.pageIndex = String(index);
    wrapper.setAttribute("aria-label", (index + 1) + "페이지");
    const page = { index, wrapper, renderer: null, canvas: null, failed: false };
    try {
      const info = JSON.parse(handle.getPageInfo(index));
      page.width = Number(info.width);
      page.height = Number(info.height);
      if (!(page.width > 0 && page.height > 0 &&
            Number.isFinite(page.width) && Number.isFinite(page.height))) {
        throw new Error("페이지 크기가 올바르지 않습니다.");
      }
    } catch (error) {
      page.width = 794;
      page.height = 1123;
      showPageError(page, error);
    }
    wrapper.style.aspectRatio = page.width + " / " + page.height;
    wrapper.style.setProperty("--native-width", page.width + "px");
    wrapper.style.setProperty("--ratio", page.height / page.width);

    pages.push(page);
    viewerRoot.appendChild(wrapper);
    observer.observe(wrapper);
    return page;
  }

  function scheduleRender() {
    if (!frame && !signal.aborted) frame = requestAnimationFrame(renderNext);
  }

  function renderNext() {
    frame = 0;
    if (signal.aborted) return;

    // Recompute priorities on each frame so fast scrolling cancels stale work.
    const wanted = new Set(visible);
    for (let distance = 1; distance <= NEIGHBOR_PAGES; distance++) {
      for (const index of visible) {
        if (pages[index + distance]) wanted.add(index + distance);
        if (pages[index - distance]) wanted.add(index - distance);
      }
    }

    for (const index of resident) {
      if (wanted.has(index)) continue;
      releasePage(pages[index]);
      resident.delete(index);
    }

    for (const index of wanted) {
      const page = pages[index];
      if (page.failed || page.renderer === "svg") continue;
      if (page.canvas && (resizeTimer || Math.abs(page.scale - renderScale(page)) < 0.01)) {
        continue;
      }

      if (renderPage(handle, page)) resident.add(index);
      else resident.delete(index);
      scheduleRender();
      break;
    }
  }

  function scheduleRepaint() {
    // CSS scales immediately. Wait for the resize to settle before repainting.
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      resizeTimer = 0;
      scheduleRender();
    }, RESIZE_DELAY_MS);
  }

  signal.addEventListener("abort", () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(resizeTimer);
    for (const index of resident) releasePage(pages[index]);
  }, { once: true });

  const pageCount = handle.pageCount();
  if (!pageCount) throw new Error("표시할 페이지가 없습니다.");

  const first = appendPage(0);
  installViewControls(pages, signal, scheduleRepaint);
  visible.add(0);
  if (!first.failed && renderPage(handle, first)) {
    resident.add(0);
    postHostMessage({
      type: "load-complete",
      pageCount,
      renderer: first.renderer,
      elapsedMs: Math.round(performance.now() - startedAt),
    });
  }

  // Give the first page a paint opportunity before querying the rest of the document.
  async function prepareRemainingPages() {
    await new Promise(resolve => requestAnimationFrame(resolve));
    while (!signal.aborted && pages.length < pageCount) {
      await new Promise(resolve => setTimeout(resolve, 0));
      if (signal.aborted) return;
      const deadline = performance.now() + 6;
      const limit = Math.min(pages.length + 32, pageCount);
      do {
        appendPage(pages.length);
      } while (pages.length < limit && performance.now() < deadline);
      scheduleRender();
    }
  }

  return prepareRemainingPages();
}

function releaseCurrentDocument() {
  currentLoad?.abort();
  currentLoad = null;
  viewerRoot.replaceChildren();
  textWidthCache.clear();
}

async function loadDocument(url, HwpDocument) {
  releaseCurrentDocument();
  const controller = new AbortController();
  currentLoad = controller;
  const { signal } = controller;
  const startedAt = performance.now();
  try {
    const response = await fetch(url, { cache: "no-store", signal });
    if (!response.ok) {
      const errors = {
        403: "파일을 읽을 권한이 없습니다.",
        404: "파일을 찾을 수 없습니다. 이동 또는 삭제되었는지 확인해 주세요.",
        503: "파일을 읽을 수 없습니다. 다른 프로그램에서 사용 중인지 확인해 주세요.",
      };
      throw new Error(errors[response.status] ?? "파일 요청 실패 (" + response.status + ")");
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (signal.aborted) return;
    postHostMessage({ type: "document-read" });
    const handle = new HwpDocument(bytes);
    signal.addEventListener("abort", () => {
      try {
        handle.free();
      } catch (error) {
        console.warn("HwpDocument.free() failed", error);
      }
    }, { once: true });
    await displayDocument(handle, signal, startedAt);
  } catch (error) {
    if (signal.aborted) return;
    releaseCurrentDocument();
    showError("load-failed", "문서 로드 실패", error);
  }
}

try {
  installTextMeasurement();
  const { default: init, HwpDocument } = await import("./rhwp.js");
  await init({ module_or_path: "/rhwp_bg.wasm" });
  window.addEventListener("pagehide", releaseCurrentDocument);
  window.chrome?.webview?.addEventListener("message", (event) => {
    if (event.data?.type === "load-document") {
      void loadDocument(event.data.url, HwpDocument);
    }
  });
  postHostMessage({ type: "viewer-ready" });
} catch (error) {
  showError("init-failed", "미리보기 초기화 실패", error);
}
