const CACHE_NAME = "aol-course-map-v304";
const CACHE_PREFIX = "aol-course-map-";
const DATA_CACHE = "course-finder-offline-data";

// Keep this pure validator identical in the page and service worker.
// Validate the public feed contract without requiring optional course fields.
function isValidCourseFeed(data) {
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const identity = value => (typeof value === "string" && value.trim().length > 0) ||
    (typeof value === "number" && Number.isFinite(value) && value !== 0);
  const text = value => typeof value === "string" && value.trim().length > 0;
  const optionalText = (row, fields) => fields.every(key =>
    row[key] == null || typeof row[key] === "string");
  const coordinate = (value, limit) => value == null || value === "" ||
    ((typeof value === "number" || (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value.trim()))) &&
      Number.isFinite(Number(value)) && Math.abs(Number(value)) <= limit);
  const date = value => {
    if (typeof value !== "string") return false;
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?)?$/.exec(value);
    const display = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(value);
    if (!iso && !display) return false;
    const year = Number(iso ? iso[1] : display[3]);
    const month = iso ? Number(iso[2]) : ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(display[2].toLowerCase()) + 1;
    const day = Number(iso ? iso[3] : display[1]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return year >= 2000 && parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
  };
  const optionalDate = value => value == null || value === "" || date(value);
  if (!object(data) || data.schema_version !== 1 ||
      !Array.isArray(data.courses) || !data.courses.length ||
      !Array.isArray(data.ashram_programmes?.records) || !data.ashram_programmes.records.length ||
      !Array.isArray(data.ashrams) || !data.ashrams.length ||
      !object(data.counts) || data.counts.regular !== data.courses.length ||
      data.counts.ashram !== data.ashram_programmes.records.length ||
      data.counts.total !== data.courses.length + data.ashram_programmes.records.length) return false;
  return data.courses.every(row => object(row) && [row.course_id, row.id, row.sao_id].some(identity) &&
    optionalText(row, ["title", "teachers", "address", "register_url", "ashram_programs_url"]) &&
    coordinate(row.final_map_latitude, 90) && coordinate(row.final_map_longitude, 180) &&
    optionalDate(row.start_date) && optionalDate(row.end_date)) &&
    data.ashram_programmes.records.every(row => object(row) && identity(row.record_id) &&
      identity(row.event_id) && text(row.ashram_name) && object(row.course_dates) &&
      date(row.course_dates.start) && date(row.course_dates.end) &&
      optionalText(row, ["title", "course_name", "registration_link", "registration_url", "register_url", "accommodation_url"])) &&
    data.ashrams.every(row => object(row) && text(row.name) &&
      coordinate(row.latitude, 90) && coordinate(row.longitude, 180) &&
      optionalText(row, ["programs_url"]));
}

// Keep installation lightweight: large course datasets are cached after
// first use rather than downloaded as part of service-worker installation.
const CORE_ASSETS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/india-boundary-national-v1.geojson",
  "/ashram-landmark.jpg",
  "/favicon.ico",
  "/icons/favicon-16.png",
  "/icons/favicon-32.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/vendor/leaflet-1.9.4/leaflet.css",
  "/vendor/leaflet.markercluster-1.5.3/MarkerCluster.css",
  "/vendor/leaflet.markercluster-1.5.3/MarkerCluster.Default.css",
  "/vendor/leaflet-1.9.4/leaflet.js",
  "/vendor/leaflet.markercluster-1.5.3/leaflet.markercluster.js",
  "/vendor/turf-7.3.4/turf.min.js",
  "/map-panda.js",
  "/gurudev-tour.js",
  "/gurudev-tour.css",
  "/gurudev-tour.json",
  "/gurudev-portrait.jpg",
  "/course-autocomplete.js",
  "/install-prompt.js",
  "/install-prompt.css"
];

const CORE_ASSET_PATHS = new Set(CORE_ASSETS);
const DATA_ASSET_PATHS = new Set([
  "/location-reference/a-f.json",
  "/location-reference/g-l.json",
  "/location-reference/m-r.json",
  "/location-reference/s-z.json"
]);

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;

  const requestUrl = new URL(event.request.url);

  // Do not cache third-party resources such as OpenStreetMap tiles or CDN scripts.
  if (requestUrl.origin !== self.location.origin) return;

  // Versioned, compressed campus photos are cached on demand, never precached.
  if (/^\/ashram-covers\/v1\/[a-z]+\.webp$/.test(requestUrl.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok && response.type !== "opaque") {
        try { await cache.put(event.request, response.clone()); } catch (_) { /* storage may be full */ }
      }
      return response;
    })());
    return;
  }

  // Course locations can change materially between refreshes. Online visitors
  // must see the latest feed on this visit, not the next visit.
  if (requestUrl.pathname === "/course_map_data.json") {
    event.respondWith((async () => {
      const controller = new AbortController();
      let timer, finished = false, cachedPromise;
      // Online requests never need to read or parse the old 5 MB feed.
      // Validate saved data lazily, only when a fallback is actually needed.
      const getValidCached = () => cachedPromise ||= (async () => {
        try {
          const candidate = await (await caches.open(DATA_CACHE)).match(event.request);
          if (candidate?.ok && candidate.type !== "opaque" &&
              /^application\/json\b/i.test(candidate.headers.get("Content-Type") || "") &&
              isValidCourseFeed(await candidate.clone().json())) return candidate;
        } catch (_) { /* No usable saved feed. */ }
        return null;
      })();
      const download = async () => {
        const response = await fetch(event.request, {cache: "no-cache", signal: controller.signal});
        if (!response.ok || response.type === "opaque" ||
            !/^application\/json\b/i.test(response.headers.get("Content-Type") || "")) throw new Error("Map feed unavailable");
        if (!isValidCourseFeed(await response.clone().json())) throw new Error("Invalid map feed");
        return response;
      };
      try {
        const pending = download();
        const response = await Promise.race([pending, new Promise((_, reject) => {
          timer = setTimeout(async () => {
            if (finished) return;
            // Never abort the only available download on a cold installation
            // or when the saved feed is invalid.
            const cached = await getValidCached();
            if (cached && !finished) {
              reject(new Error("Map feed timeout"));
              controller.abort();
            }
          }, 15000);
        })]);
        finished = true;
        clearTimeout(timer);
        try { await (await caches.open(DATA_CACHE)).put(event.request, response.clone()); }
        catch (_) { /* Storage failure must not discard fresh data. */ }
        return response;
      } catch (error) {
        finished = true;
        clearTimeout(timer);
        const cached = await getValidCached();
        if (!cached) throw error;
        const headers = new Headers(cached.headers);
        headers.set("X-Course-Offline", "1");
        return new Response(cached.body, {status: cached.status, headers});
      } finally { finished = true; clearTimeout(timer); }
    })());
    return;
  }

  // Other large datasets use stale-while-revalidate: show the last cached copy
  // immediately on repeat visits while refreshing it for the next visit.
  if (DATA_ASSET_PATHS.has(requestUrl.pathname)) {
    const refreshPromise = fetch(event.request).then(async response => {
      if (response && response.ok && response.type !== "opaque") {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(event.request, response.clone());
      }
      return response;
    });
    event.waitUntil(refreshPromise.then(() => undefined).catch(() => undefined));
    event.respondWith((async () => {
      const cached = await caches.match(event.request);
      if (cached) return cached;
      return refreshPromise;
    })());
    return;
  }

  // Exact vendor versions are immutable and already integrity-checked by HTML.
  if (CORE_ASSET_PATHS.has(requestUrl.pathname) && requestUrl.pathname.startsWith("/vendor/")) {
    event.respondWith(caches.open(CACHE_NAME).then(async cache =>
      (await cache.match(event.request)) || fetch(event.request)));
    return;
  }

  // App-shell assets remain network-first, with an offline cache fallback.
  if (!CORE_ASSET_PATHS.has(requestUrl.pathname)) return;
  event.respondWith(
    (async () => {
      try {
        const response = await fetch(event.request);
        if (!response?.ok || response.type === "opaque") throw new Error("App shell unavailable");
        try {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(event.request, response.clone());
        } catch (_) { /* Storage failure must not discard the response. */ }
        return response;
      } catch (error) {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        throw error;
      }
    })()
  );
});

