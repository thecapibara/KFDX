(() => {
  const params = new URLSearchParams(window.location.search);
  const reducedMotion =
    params.get("reducedMotion") === "1" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isCoarsePointer = window.matchMedia("(pointer: coarse)").matches;
  const isDesktopQuery = window.matchMedia("(min-width: 900px)");

  const header = document.getElementById("site-header");
  const hero = document.getElementById("hero");
  const devicesTrack = document.getElementById("devices");
  const progressFill = document.getElementById("stage-progress-fill");
  const deviceRadios = Array.from(document.querySelectorAll('input[name="device-tab"]'));
  const devicePanels = Array.from(document.querySelectorAll("[data-device-panel]"));
  const deviceMockups = Array.from(document.querySelectorAll("[data-device-mockup]"));
  const dlRadios = Array.from(document.querySelectorAll('input[name="dl-platform"]'));
  const dlRows = Array.from(document.querySelectorAll("[data-dl-group]"));
  const dialog = document.getElementById("download-dialog");

  let activeDeviceIndex = 0;
  const defaultLightX = 50;
  const defaultLightY = 78;
  let targetLightX = defaultLightX;
  let targetLightY = defaultLightY;
  let lightX = defaultLightX;
  let lightY = defaultLightY;
  let rafId = null;

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function setActiveDevice(index) {
    const next = clamp(index, 0, 2);
    if (next === activeDeviceIndex) return;
    activeDeviceIndex = next;

    devicePanels.forEach((panel, i) => {
      panel.classList.toggle("is-active", i === next);
    });
    deviceMockups.forEach((mockup, i) => {
      mockup.classList.toggle("is-active", i === next);
    });
    deviceRadios.forEach((radio, i) => {
      radio.checked = i === next;
    });
  }

  function updateHeader() {
    if (!header) return;
    const threshold = Math.max(48, window.innerHeight * 0.08);
    const show = window.scrollY > threshold;
    header.classList.toggle("is-visible", show);
    if (show) {
      header.removeAttribute("inert");
    } else {
      header.setAttribute("inert", "");
    }
  }

  function updateHero() {
    if (!hero || reducedMotion || !isDesktopQuery.matches) return;
    const rect = hero.getBoundingClientRect();
    const h = Math.max(1, rect.height);
    const p = clamp(-rect.top / h, 0, 1);

    hero.style.setProperty("--sy-bg", `${(p * 72).toFixed(2)}px`);
    hero.style.setProperty("--sy-title", `${(p * -110).toFixed(2)}px`);
    hero.style.setProperty("--sy-near", `${(p * -150).toFixed(2)}px`);
    hero.style.setProperty("--op-title", `${clamp(1 - p * 1.45, 0, 1).toFixed(3)}`);

    if (!isCoarsePointer) {
      hero.style.setProperty("--light-x", `${lightX.toFixed(2)}%`);
      hero.style.setProperty("--light-y", `${lightY.toFixed(2)}%`);
    }
  }

  function updateDevicesShowcase() {
    if (!devicesTrack || reducedMotion || !isDesktopQuery.matches) return;
    const rect = devicesTrack.getBoundingClientRect();
    const scrollable = Math.max(1, rect.height - window.innerHeight);
    const p = clamp(-rect.top / scrollable, 0, 1);

    if (progressFill) {
      progressFill.style.transform = `scaleX(${clamp(0.08 + p * 0.92, 0.08, 1).toFixed(3)})`;
    }

    const idx = p < 0.33 ? 0 : p < 0.67 ? 1 : 2;
    setActiveDevice(idx);
  }

  function renderFrame() {
    rafId = null;
    lightX += (targetLightX - lightX) * 0.08;
    lightY += (targetLightY - lightY) * 0.08;

    updateHeader();
    updateHero();
    updateDevicesShowcase();

    if (
      !reducedMotion &&
      !isCoarsePointer &&
      isDesktopQuery.matches &&
      (Math.abs(targetLightX - lightX) > 0.05 || Math.abs(targetLightY - lightY) > 0.05)
    ) {
      scheduleFrame();
    }
  }

  function scheduleFrame() {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(renderFrame);
  }

  // Segmented device switcher jumps smoothly inside the sticky scroll track
  deviceRadios.forEach((radio) => {
    radio.addEventListener("change", () => {
      const idx = Number(radio.value);
      setActiveDevice(idx);

      if (!devicesTrack || !isDesktopQuery.matches || reducedMotion) return;
      const trackTop = devicesTrack.getBoundingClientRect().top + window.scrollY;
      const scrollable = Math.max(0, devicesTrack.offsetHeight - window.innerHeight);
      const targets = [0.05, 0.5, 0.94];
      window.scrollTo({
        top: trackTop + scrollable * targets[idx],
        behavior: "smooth",
      });
    });
  });

  // Downloads platform filter
  function applyDownloadFilter(platform) {
    dlRows.forEach((row) => {
      row.hidden = row.getAttribute("data-dl-group") !== platform;
    });
  }

  dlRadios.forEach((radio) => {
    radio.addEventListener("change", () => {
      if (radio.checked) applyDownloadFilter(radio.value);
    });
  });

  // Fallback for browsers without CSS Scroll-Driven Animations
  if (
    !reducedMotion &&
    !CSS.supports("(animation-timeline: view()) and (animation-range: entry)")
  ) {
    const items = Array.from(document.querySelectorAll(".parallax-item"));
    const onFallbackScroll = () => {
      const vh = window.innerHeight;
      items.forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > vh) return;
        const speed = Number(el.getAttribute("data-parallax-speed") || 36);
        const progress = clamp((vh - rect.top) / (vh + rect.height), 0, 1);
        const y = speed * (1 - progress * 1.35);
        el.style.transform = `translateY(${y.toFixed(1)}px)`;
      });
    };

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          window.addEventListener("scroll", onFallbackScroll, { passive: true });
          onFallbackScroll();
        }
      },
      { threshold: 0 }
    );
    items.forEach((el) => observer.observe(el));
  }

  // Native dialog progressive fallbacks (commandfor + closedby="any")
  if (dialog) {
    if (!("commandForElement" in HTMLButtonElement.prototype)) {
      document.querySelectorAll("[data-open-download]").forEach((btn) => {
        btn.addEventListener("click", () => dialog.showModal());
      });
    }

    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const isOutside = (e) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dialog.addEventListener("pointerdown", (e) => {
        pressedOutside = isOutside(e);
      });
      dialog.addEventListener("pointerup", (e) => {
        if (pressedOutside && isOutside(e)) dialog.close();
      });
    }

    dialog.addEventListener("close", () => {
      dialog.returnValue = "";
    });
  }

  // Ambient cinema spotlight + bezel rim reflection on desktop hero
  if (!reducedMotion && !isCoarsePointer && hero) {
    hero.addEventListener(
      "pointermove",
      (e) => {
        const rect = hero.getBoundingClientRect();
        targetLightX = clamp(((e.clientX - rect.left) / Math.max(1, rect.width)) * 100, 8, 92);
        targetLightY = clamp(((e.clientY - rect.top) / Math.max(1, rect.height)) * 100, 12, 95);
        scheduleFrame();
      },
      { passive: true }
    );
    hero.addEventListener(
      "pointerleave",
      () => {
        targetLightX = defaultLightX;
        targetLightY = defaultLightY;
        scheduleFrame();
      },
      { passive: true }
    );
  }

  window.addEventListener("scroll", scheduleFrame, { passive: true });
  window.addEventListener("resize", scheduleFrame, { passive: true });

  // Deterministic QA hook: ?p=0..1 jumps to scroll fraction
  const qaP = params.get("p");
  if (qaP !== null && !Number.isNaN(Number(qaP))) {
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo({ top: maxScroll * clamp(Number(qaP), 0, 1), behavior: "instant" });
  }

  // Live app versions from GitHub raw package.json (cached in sessionStorage)
  async function loadLiveVersions() {
    const apps = [
      "rdx-desktop",
      "rdx-tv",
      "rdx-mobile",
      "udx-desktop",
      "udx-tv",
      "udx-mobile",
    ];
    const cacheKey = "kfdx_live_versions_v1";
    const ttlMs = 10 * 60 * 1000;

    function applyVersions(map) {
      Object.entries(map).forEach(([app, version]) => {
        if (!version) return;
        document.querySelectorAll(`[data-app-version="${app}"]`).forEach((el) => {
          const suffix = el.getAttribute("data-version-suffix") || "";
          el.textContent = `${version}${suffix}`;
        });
      });
    }

    try {
      const cachedRaw = window.sessionStorage.getItem(cacheKey);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached && Date.now() - cached.ts < ttlMs && cached.versions) {
          applyVersions(cached.versions);
          return;
        }
      }
    } catch {
      // Ignore storage access errors
    }

    const results = await Promise.allSettled(
      apps.map(async (app) => {
        const url = `https://raw.githubusercontent.com/thecapibara/KFDX/main/apps/${app}/package.json`;
        const res = await fetch(url, { cache: "no-cache" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        return [app, typeof data.version === "string" ? data.version.trim() : ""];
      })
    );

    const versions = {};
    results.forEach((result) => {
      if (result.status === "fulfilled") {
        const [app, ver] = result.value;
        if (ver) versions[app] = ver;
      }
    });

    if (Object.keys(versions).length > 0) {
      applyVersions(versions);
      try {
        window.sessionStorage.setItem(
          cacheKey,
          JSON.stringify({ ts: Date.now(), versions })
        );
      } catch {
        // Ignore storage quota errors
      }
    }
  }

  applyDownloadFilter("desktop");
  renderFrame();
  loadLiveVersions();
})();
