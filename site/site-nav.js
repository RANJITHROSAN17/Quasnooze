/**
 * Shared accessible navigation, dropdowns, theme toggle, announcement bar,
 * and reduced-motion preference handler for the Quasnooze static website.
 * Zero external requests; DOM updates use textContent only.
 */

export function initSiteChrome({ onMotionChange } = {}) {
  // Theme toggle (light default, dark supported)
  const themeBtn = document.getElementById("themeToggle");
  const applyTheme = (theme) => {
    document.documentElement.dataset.theme = theme;
    if (themeBtn) {
      themeBtn.setAttribute("aria-pressed", String(theme === "dark"));
      themeBtn.setAttribute("aria-label", theme === "light" ? "Switch to dark theme" : "Switch to light theme");
      const next = theme === "light" ? { icon: "☾", label: "Dark theme" } : { icon: "☀", label: "Light theme" };
      themeBtn.textContent = themeBtn.classList.contains("icon-btn") ? next.icon : next.label;
    }
  };
  let savedTheme = "light";
  try {
    const stored = localStorage.getItem("qz-theme");
    if (stored === "light" || stored === "dark") savedTheme = stored;
  } catch {
    // ignore
  }
  applyTheme(savedTheme);
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
      applyTheme(next);
      try {
        localStorage.setItem("qz-theme", next);
      } catch {
        // ignore
      }
    });
  }

  // Accessible dropdown menus (supports both .is-open and legacy .open)
  const triggers = [...document.querySelectorAll(".nav-trigger[aria-controls]")];
  const closeAllDropdowns = (except = null) => {
    for (const btn of triggers) {
      if (btn === except) continue;
      btn.setAttribute("aria-expanded", "false");
      const menu = document.getElementById(btn.getAttribute("aria-controls"));
      if (menu) {
        menu.classList.remove("is-open", "open");
        menu.parentElement?.classList.remove("is-open");
      }
    }
  };
  for (const btn of triggers) {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = document.getElementById(btn.getAttribute("aria-controls"));
      const willOpen = btn.getAttribute("aria-expanded") !== "true";
      closeAllDropdowns(btn);
      btn.setAttribute("aria-expanded", String(willOpen));
      if (menu) {
        menu.classList.toggle("is-open", willOpen);
        menu.classList.toggle("open", willOpen);
        menu.parentElement?.classList.toggle("is-open", willOpen);
      }
    });
  }
  document.addEventListener("click", () => closeAllDropdowns());
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeAllDropdowns();
      const drawer = document.getElementById("mobileDrawer");
      const mobileToggle = document.getElementById("mobileToggle");
      if (drawer && (drawer.classList.contains("is-open") || drawer.classList.contains("open"))) {
        drawer.classList.remove("is-open", "open");
        if (mobileToggle) mobileToggle.setAttribute("aria-expanded", "false");
      }
    }
  });

  // Mobile drawer
  const mobileToggle = document.getElementById("mobileToggle");
  const mobileDrawer = document.getElementById("mobileDrawer");
  if (mobileToggle && mobileDrawer) {
    mobileToggle.addEventListener("click", () => {
      const willOpen = !(mobileDrawer.classList.contains("is-open") || mobileDrawer.classList.contains("open"));
      mobileDrawer.classList.toggle("is-open", willOpen);
      mobileDrawer.classList.toggle("open", willOpen);
      mobileToggle.setAttribute("aria-expanded", String(willOpen));
    });
    for (const a of mobileDrawer.querySelectorAll("a")) {
      a.addEventListener("click", () => {
        mobileDrawer.classList.remove("is-open", "open");
        mobileToggle.setAttribute("aria-expanded", "false");
      });
    }
  }

  // Reduced motion
  const motionPref = window.matchMedia("(prefers-reduced-motion: reduce)");
  const motionBtn = document.getElementById("motion");
  const setReduced = (reduced) => {
    document.body.classList.toggle("reduce-motion", reduced);
    document.body.classList.toggle("reduced", reduced);
    if (motionBtn) {
      motionBtn.setAttribute("aria-pressed", String(reduced));
      motionBtn.textContent = reduced ? "Motion reduced" : "Reduce motion";
    }
    if (typeof onMotionChange === "function") onMotionChange(reduced);
  };
  let savedMotion = motionPref.matches;
  try {
    const stored = localStorage.getItem("qz-reduce-motion");
    if (stored === "1") savedMotion = true;
    else if (stored === "0") savedMotion = false;
  } catch {
    // ignore
  }
  setReduced(savedMotion);
  if (motionBtn) {
    motionBtn.addEventListener("click", () => {
      const next = !document.body.classList.contains("reduce-motion");
      setReduced(next);
      try {
        localStorage.setItem("qz-reduce-motion", next ? "1" : "0");
      } catch {
        // ignore
      }
    });
  }
  motionPref.addEventListener?.("change", (e) => setReduced(e.matches));

  // Generic copy buttons with status announcements
  for (const btn of document.querySelectorAll("[data-copy-target]")) {
    btn.addEventListener("click", async () => {
      const target = document.getElementById(btn.dataset.copyTarget);
      const status = btn.dataset.copyStatus ? document.getElementById(btn.dataset.copyStatus) : null;
      if (!target) return;
      const original = btn.textContent;
      try {
        await navigator.clipboard.writeText(target.textContent || "");
        btn.textContent = "Copied";
        if (status) status.textContent = "Copied to clipboard. Review before running.";
      } catch {
        if (status) status.textContent = "Clipboard unavailable. Select and copy manually.";
      }
      setTimeout(() => {
        btn.textContent = original;
      }, 1800);
    });
  }
}
