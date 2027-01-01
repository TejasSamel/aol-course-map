(() => {
  "use strict";

  try {
    // Keep the result count, but never display the intrusive empty-results panel.
    renderEmptySearchAlternatives = function() {
      const panel = document.getElementById("emptyResults");
      if (panel) panel.hidden = true;
    };
    const tidyPlace = value => clean(value).replace(/[*_~•†‡]+/g, " ").replace(/\s+/g, " ").trim();

    // Regional browsing: show campus markers without changing search results.
    const regionalMarkers = regionalAshramMapMarkers;
    const clearRegionalMarkers = () => {
      for (const marker of regionalMarkers) {
        if (!activeAshramMapMarkers.has(marker)) map.removeLayer(marker);
      }
      regionalMarkers.clear();
    };
    const syncRegionalMarkers = () => {
      const input = document.getElementById("searchInput");
      if (!input || clean(input.dataset.resolvedCity || input.value) || map.getZoom() < 10) {
        clearRegionalMarkers();
        return;
      }
      const allSelected = COURSE_CATEGORY_ORDER.every(category =>
        selectedCourseCategories.has(category) || !allCourses.some(row => dropdownCourseCategory(row) === category));
      const groups = new Map();
      for (const entry of courseMarkerEntries) {
        if (!entry.course.is_ashram_programme || !dateFilterMatches(entry.course) ||
            !matchesCourseTypeSelection(entry.course, null, allSelected)) continue;
        const name = clean(entry.course.ashram_registry_name || entry.course.ashram_name);
        if (!name) continue;
        const key = name.toLowerCase();
        if (!groups.has(key)) groups.set(key, {name, entries: []});
        groups.get(key).entries.push(entry);
      }
      const next = new Set();
      for (const [key, group] of groups) {
        const marker = getOrCreateAshramMarker(key, group.name, group.entries, false, false);
        if (activeAshramMapMarkers.has(marker)) continue;
        next.add(marker);
        if (!map.hasLayer(marker)) map.addLayer(marker);
      }
      for (const marker of regionalMarkers) if (!next.has(marker) && !activeAshramMapMarkers.has(marker)) map.removeLayer(marker);
      regionalMarkers.clear();
      next.forEach(marker => regionalMarkers.add(marker));
      scheduleAshramMarkerLayout();
    };
    const renderWithSearch = renderMarkers;
    renderMarkers = function(options) {
      if (clean(document.getElementById("searchInput")?.value)) clearRegionalMarkers();
      const result = renderWithSearch(options);
      try { syncRegionalMarkers(); } catch (error) { console.warn("Regional Ashram markers unavailable", error); }
      return result;
    };
    map.on("zoomend", () => {
      try { syncRegionalMarkers(); } catch (error) { console.warn("Regional Ashram markers unavailable", error); }
    });
    const original = renderCitySuggestions;
    const originalChoose = chooseCitySuggestion;
    // A teacher chosen from the menu must behave like a typed teacher search.
    chooseCitySuggestion = function(value, event) {
      if (parseSmartCourseSearch(value)?.teacher) {
        selectedCourseCategories = new Set(COURSE_CATEGORY_ORDER.filter(category =>
          allCourses.some(course => dropdownCourseCategory(course) === category)));
        updateCourseFilterLabel();
      }
      return originalChoose(value, event);
    };
    // Do not promote a venue-prefixed city label into autocomplete.
    // Only collapse to a corroborated city with shared postal evidence.
    function suggestionCityLabel(value) {
      const key = placeTextKey(value);
      const entry = coursePlaceIndex.get(key);
      if (!entry || !key.includes(" ") || postalPlace(key) !== undefined ||
          Object.hasOwn(SEARCH_CITY_CENTRES, key)) return value;
      const words = key.split(" ");
      for (let i = 1; i < words.length; i++) {
        const suffix = exactSearchCity(words.slice(i).join(" "), false);
        const parent = coursePlaceIndex.get(suffix);
        if (!parent || parent.count <= entry.count ||
            ![...(entry.pins || [])].some(pin => parent.pins?.has(pin))) continue;
        if (Object.hasOwn(SEARCH_CITY_CENTRES, suffix) || postalPlace(suffix) !== undefined)
          return parent.city;
      }
      return value;
    }
    const cleanCityMenu = () => {
      const menu = document.getElementById("citySuggestions");
      if (!menu) return;
      const seen = new Set();
      for (const button of [...menu.querySelectorAll(".city-suggestion")]) {
        const label = suggestionCityLabel(tidyPlace(button.textContent));
        const key = label.toLowerCase();
        if (!label || seen.has(key)) { button.remove(); continue; }
        seen.add(key);
        if (label !== button.textContent) {
          const replacement = button.cloneNode(true);
          replacement.textContent = label;
          replacement.addEventListener("click", event => chooseCitySuggestion(label.replace(/\s+\(\d+\)$/, ""), event));
          button.replaceWith(replacement);
        }
      }
    };
    let teacherSource = null, teacherSuggestions = [];
    function suggestTeachers(query, smart) {
      const raw = clean(query);
      const combined = raw.match(/^(.+?)\s+(?:with|by)\s+(.+)$/i);
      if (!combined && (/\bin\b/i.test(raw) || smart?.category || smart?.state || smart?.isNearMe ||
          smart?.district || smart?.isAshramSearch || smart?.pincode || smart?.registrationUrl ||
          (smart?.location && exactSearchCity(raw)))) return [];
      if (combined && !parseSmartCourseSearch(combined[1])?.category) return [];
      const term = normalizeTeacherSearchName(combined ? combined[2] : raw);
      if (term.length < 3) return [];
      if (teacherSource !== allCourses) {
        teacherSource = allCourses;
        const names = new Map();
        for (const row of allCourses) {
          if (!getCoursePresentation(row)) continue;
          for (const part of clean(row.teachers).split(/[,;|&]+/)) {
            const name = tidyPlace(part), key = normalizeTeacherSearchName(name);
            if (key.length >= 3 && !names.has(key)) names.set(key, name);
          }
        }
        teacherSuggestions = [...names].map(([key,name]) => ({key,name}));
      }
      return teacherSuggestions.filter(({key}) => key.startsWith(term) || key.split(/\s+/).some(word => word.startsWith(term)))
        .sort((a,b) => Number(!a.key.startsWith(term))-Number(!b.key.startsWith(term)) || a.name.localeCompare(b.name))
        .slice(0,8).map(({name}) => combined ? combined[1] + " with " + name : name);
    }
    function appendNamedSuggestions(suggestions) {
      const menu = document.getElementById("citySuggestions");
      if (!menu) return;
      if (!suggestions.length) return;
      const existing = new Set([...menu.children].map(node => clean(node.textContent).toLowerCase()));
      for (const suggestion of suggestions) {
        if (existing.has(suggestion.toLowerCase())) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "city-suggestion";
        button.setAttribute("role", "option");
        button.textContent = suggestion;
        button.addEventListener("click", event => chooseCitySuggestion(suggestion, event));
        menu.appendChild(button);
      }
      openCitySuggestions(menu);
    }
    const fallback = (query, smart) => {
      const teachers = suggestTeachers(query, smart);
      const menu = document.getElementById("citySuggestions");
      const term = clean(query).toLocaleLowerCase();
      if (teachers.length && menu) {
        const cities = citySuggestionIndex
          .filter(({city}) => city.toLocaleLowerCase().startsWith(term))
          .map(({city}) => suggestionCityLabel(tidyPlace(city)));
        menu.innerHTML = "";
        activeCitySuggestion = -1;
        appendNamedSuggestions([...new Set(cities), ...teachers]);
        return;
      }
      original(query, smart);
      cleanCityMenu();
      if (!hasNonCitySearchIntent(smart) && !smart?.teacher && menu && !menu.children.length) {
        appendNamedSuggestions([...new Set(locationSuggestionNames(query).map(suggestionCityLabel))]);
      }
    };
    renderCitySuggestions = function(query, smart = parseSmartCourseSearch(query)) {
      const menu = document.getElementById("citySuggestions");
      if (!menu) return;
      // The legacy course-refinement path appends buttons; it does not clear
      // previously hidden options. Start every edit/focus with a fresh menu.
      menu.innerHTML = "";
      closeCitySuggestions();
      const early = clean(query).match(/^(.+?)\s+i(?:n)?$/i);
      if (early) {
        const parsed = parseSmartCourseSearch(early[1]);
        if (parsed?.category && !parsed.teacher && !parsed.location) {
          const menu = document.getElementById("citySuggestions");
          if (!menu) return;
          menu.innerHTML = "";
          activeCitySuggestion = -1;
          // Current programme availability, not a fixed list of major cities.
          const counts=new Map();
          for(const row of allCourses) {
            if(getCoursePresentation(row)?.category!==parsed.category || !dateFilterMatches(row))continue;
            const key=exactSearchCity(row.city,false);
            if(key)counts.set(key,(counts.get(key)||0)+1);
          }
          const ranked=[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,8);
          for (const [key] of ranked) {
            const name=coursePlaceIndex.get(key)?.city || canonicalCityName(key);
            const suggestion = early[1] + " in " + name;
            const button = document.createElement("button");
            button.type = "button";
            button.className = "city-suggestion";
            button.setAttribute("role", "option");
            button.textContent = suggestion;
            button.addEventListener("click", event => chooseCitySuggestion(suggestion, event));
            menu.appendChild(button);
          }
          openCitySuggestions(menu);
          return;
        }
      }

      const match = clean(query).match(/^(.+?)\s+in\s+([\p{L}\p{M}][\p{L}\p{M}\s-]*)$/iu);
      if (!match) return fallback(query, smart);
      const course = parseSmartCourseSearch(match[1]);
      const term = match[2].toLowerCase().trim();
      if (!course?.category || !term.length || /\b(?:or|with|by|from|after|before)\b/i.test(term) ||
          canonicalSearchState(term)) return fallback(query, smart);
      const names = new Map(locationSuggestionNames(term).map(name => [name.toLowerCase(),name]));
      for (const row of allCourses) {
        if (row.is_ashram_programme) {
          const name = clean(row.ashram_registry_name || row.ashram_name);
          const label = tidyPlace(name);
          if (label) names.set(label.toLowerCase(), label);
        }
      }
      const aliases = new Set(prefixSearchCities(term));
      const resolved = exactSearchCity(term) || fuzzySearchCity(term,true);
      const candidates = [...names.values()].filter(name =>
        (name.toLowerCase().startsWith(term) || aliases.has(name.toLowerCase()) ||
          placeSearchKey(name)===resolved));
      candidates.sort((a,b) => Number(!a.toLowerCase().startsWith(term)) - Number(!b.toLowerCase().startsWith(term)) || a.localeCompare(b));
      if (!candidates.length) return fallback(query, smart);
      menu.innerHTML = "";
      activeCitySuggestion = -1;
      for (const name of candidates.slice(0, 30)) {
        const suggestion = match[1] + " in " + suggestionCityLabel(name);
        const parsed = parseSmartCourseSearch(suggestion);
        if (!parsed) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "city-suggestion";
        button.setAttribute("role", "option");
        button.textContent = suggestion;
        button.addEventListener("click", event => chooseCitySuggestion(suggestion, event));
        menu.appendChild(button);
        if (menu.children.length >= 8) break;
      }
      if (menu.children.length) openCitySuggestions(menu);
      else fallback(query, smart);
    };
  } catch (error) { console.warn("Optional autocomplete unavailable", error); }
})();

// Independent basemap status; never block course rendering.
(() => {
  if (typeof map === "undefined" || !map || typeof map.eachLayer !== "function" ||
      typeof L === "undefined" || typeof L.TileLayer !== "function") return;
  try {
    let failures = 0, successes = 0, notice = null;
    const update = () => {
      if (failures >= 3 && !successes) {
        if (!notice) {
          notice = document.createElement("div");
          notice.setAttribute("role", "status");
          notice.textContent = "Background map unavailable • Course search still available";
          notice.style.cssText = "position:absolute;top:12px;left:50%;transform:translateX(-50%);z-index:650;background:white;color:#444;padding:6px 10px;border-radius:8px;font-size:11px;max-width:85%;text-align:center;pointer-events:none";
          map.getContainer().appendChild(notice);
        }
      } else if (notice) { notice.remove(); notice = null; }
    };
    map.eachLayer(layer => {
      if (!(layer instanceof L.TileLayer)) return;
      layer.on("loading", () => { failures = 0; successes = 0; });
      layer.on("tileerror", () => { failures++; update(); });
      layer.on("tileload", () => { successes++; update(); });
    });
  } catch (error) { console.warn("Basemap status unavailable", error); }
})();

// Use native click activation only; synthetic pointerup clicks can click through
// after the menu closes. Keep mouse focus stable without cancelling touch scroll.
(() => {
  if (typeof document === "undefined" || typeof document.getElementById !== "function") return;
  const menu = document.getElementById("citySuggestions");
  if (!menu) return;
  menu.addEventListener("mousedown", event => {
    if (event.target.closest(".city-suggestion")) event.preventDefault();
  });
})();

/* Read-only summary of the existing course filter selection. */
(() => {
  if (typeof document === "undefined" || typeof document.getElementById !== "function") return;
  const summary = document.getElementById("selectedCourseSummary");
  const options = document.getElementById("courseFilterOptions");
  if (!summary || !options) return;
  const shortNames = {"Happiness Program":"HP","Advance Meditation Program":"AMP","Sahaj Samadhi":"Sahaj","Kids Programs":"Kids","Sri Sri Yoga Courses":"Yoga"};
  function refreshSummary() {
    const boxes = Array.from(options.querySelectorAll("input[data-course-category]"));
    const selected = boxes.filter(box => box.checked);
    summary.hidden = !selected.length || selected.length === boxes.length;
    summary.replaceChildren();
    if (summary.hidden) return;
    const prefix = document.createElement("span");
    prefix.className = "summary-prefix";
    prefix.textContent = "Showing:";
    summary.appendChild(prefix);
    selected.forEach(box => {
      const item = document.createElement("span");
      item.className = "summary-item";
      const dot = document.createElement("span");
      dot.className = "summary-dot";
      dot.style.backgroundColor = COURSE_CATEGORY_COLORS[box.value] || "#687a74";
      dot.setAttribute("aria-hidden","true");
      item.append(dot, document.createTextNode(shortNames[box.value] || COURSE_CATEGORY_LABELS[box.value] || box.value));
      summary.appendChild(item);
    });
  }
  const originalUpdate = updateCourseFilterLabel;
  updateCourseFilterLabel = function(...args) {
    const result = originalUpdate.apply(this,args);
    refreshSummary();
    return result;
  };
  options.addEventListener("change",refreshSummary);
  new MutationObserver(refreshSummary).observe(options,{childList:true,subtree:true});
  refreshSummary();
})();
