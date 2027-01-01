(() => {
  "use strict";
  try {
    const panda = document.getElementById("mapPandaMascot");
    const search = document.getElementById("searchInput");
    if (!panda || !search || typeof map === "undefined" || !map || !map.getZoom) return;
    const initialZoom = map.getZoom();
    const initialCenter = map.getCenter();
    let popupOpen = false;
    let coursesReady = false;
    let moving = false;
    let framePending = false;
    const stats = document.getElementById("stats");
    const overview = () => typeof indiaOverviewView === "function"
      ? indiaOverviewView() : {center: [initialCenter.lat, initialCenter.lng], zoom: initialZoom};
    const atOverview = view => {
      const center = map.getCenter();
      return Math.abs(map.getZoom() - view.zoom) < 0.025 && Math.abs(center.lat-view.center[0]) <= 2
        && Math.abs(center.lng-view.center[1]) <= 2;
    };
    const sync = () => {
      panda.hidden = true;
      if (!coursesReady || popupOpen || moving || search.value.trim() || !atOverview(overview())) return;
      const origin = map.getContainer().getBoundingClientRect();
      // Keep the approved desktop anchor at full overview zoom. On shorter
      // screens use clear rectangles further into the Bay of Bengal.
      const compact = map.getZoom() < 4.75;
      const approved = compact
        ? [[15.5, 88.6], [19.2, 85.0], [11.8, 92.2]]
        : [[18.0, 88.3], [20.5, 86.0], [15.5, 90.6]];
      const candidates = [approved];
      if (origin.width > 600) candidates.push(
        [[15.5, 88.3], [19.0, 85.5], [12.0, 91.1]],
        [[13.8, 87.7], [17.4, 84.0], [10.2, 91.4]],
        [[14.8, 87.8], [18.5, 85.0], [11.1, 90.6]]
      );
      const obstacles = [
        ...map.getContainer().querySelectorAll(".leaflet-marker-icon,.leaflet-tooltip,.leaflet-popup,.leaflet-control,.course-label-card,.ashram-map-marker-bubble"),
        ...document.querySelectorAll(".top-panel, #nearMeBtn, #ashramCoursesBtn")
      ].filter(el => {
        // Leaflet keeps some non-visible tooltips mounted at national zoom.
        // Do not let a hidden label suppress the mascot.
        if (typeof getComputedStyle !== "function") return true;
        const css = getComputedStyle(el);
        return css.display !== "none" && css.visibility !== "hidden" && Number(css.opacity) !== 0;
      }).map(el => el.getBoundingClientRect()).filter(r => r.width && r.height);
      for (const [anchor, northwest, southeast] of candidates) {
        const point = map.latLngToContainerPoint(anchor);
        const nw = map.latLngToContainerPoint(northwest);
        const se = map.latLngToContainerPoint(southeast);
        const largest = Math.floor(Math.min(140, (point.x-nw.x)*2-12, (se.x-point.x)*2-12, (point.y-nw.y)*2-12, (se.y-point.y)*2-12));
        if (largest < 64) continue;
        const x = origin.left+point.x, y = origin.top+point.y;
        // Try the largest safe drawing at the preferred anchor first, then
        // modestly reduce it before moving to an alternate water-only anchor.
        for (let size=largest; ; size=Math.max(64,size-8)) {
          const box = {left:x-size/2-5,right:x+size/2+5,top:y-size/2-5,bottom:y+size/2+5};
          const outside = box.left<origin.left || box.right>origin.right || box.top<origin.top || box.bottom>origin.bottom;
          const blocked = obstacles.some(r => r.left<box.right && r.right>box.left && r.top<box.bottom && r.bottom>box.top);
          if (!outside && !blocked) {
            panda.style.left=x+"px"; panda.style.top=y+"px";
            panda.style.width=size+"px"; panda.style.height=size+"px";
            panda.hidden=false;
            return;
          }
          if (size === 64) break;
        }
      }
    };
    map.on("popupopen", () => { popupOpen = true; sync(); });
    map.on("popupclose", () => { popupOpen = false; sync(); });
    map.on("zoomstart movestart", () => { moving = true; panda.hidden = true; });
    map.on("zoomend moveend", () => { moving = false; sync(); });
    map.on("resize", sync);
    // MarkerCluster can add visible markers in later batches; coalesce
    // collision checks to one animation frame instead of once per marker.
    map.on("layeradd layerremove", () => {
      if (!coursesReady || framePending || moving || !atOverview(overview()) || search.value.trim()) return;
      framePending = true;
      requestAnimationFrame(() => { framePending = false; sync(); });
    });
    const hasResults = () => /^\s*[1-9][\d,]*\s+(?:of\s|courses\b)/i.test(stats?.textContent || "");
    const resultsReady = () => {
      if (!hasResults()) { coursesReady = false; sync(); return; }
      requestAnimationFrame(() => requestAnimationFrame(() => {
        coursesReady = hasResults();
        sync();
      }));
    };
    map.on("coursefinder:results", resultsReady);
    resultsReady();
    search.addEventListener("input", sync);
    sync();
  } catch (error) { console.warn("Optional panda unavailable", error); }
})();
