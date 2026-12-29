// ============================================================
// RSP Map — v1.0.1
// ------------------------------------------------------------
// Multi-source auto-discovery (8 collections), Finsweet V2 List
// Load awareness, stable marker↔sidebar binding via slug.
// Native Mapbox cluster layers + zoom-aware polygon overlays.
// Terrain DEM + sky + 3D fill-extrusion buildings.
// URL state for deep links, floating legend, EN/AR i18n.
//
// Phase 6 (v1.0.0): terrain + sky + 3D buildings.
//  - Mapbox terrain DEM gives Syrian mountains real elevation.
//  - Atmospheric sky layer at the horizon.
//  - Polygon items with `model-height-m > 0` render as
//    extruded buildings at zoom >= 13.
//
// Phase 3 (v0.9.0): polygons.
//  - Item with `geometry-type=polygon` and a parseable
//    `polygon-geojson` field renders as a filled polygon
//    bounded by a coloured stroke.
//  - At low zoom (< 9) a centroid dot represents the area.
//  - At high zoom (>= 9) the polygon is drawn and the
//    centroid dot is hidden so it does not double-up.
//  - Centroid is auto-computed if Lat/Lng are blank.
//  - The polygon-geojson field accepts FeatureCollection,
//    Feature, raw Geometry, or just a coordinates array.
//
// v0.7.0:
//  - Markers rendered as colored dots using brand palette per
//    source (no icon images).
//  - Filter buttons receive a data-src attribute and are tinted
//    to match their source color, with an unmistakable active
//    state injected via stylesheet so the styling does not
//    depend on user-side CSS.
//  - The "Next" random-marker button (#Next) is hidden by the
//    map module to remove an unwanted UX path.
//  - Filter button binding re-runs on every render so late-
//    arriving sources (Finsweet pages) get wired correctly.
//
// Configuration (set on the host Webflow page in <head>):
//   <script>
//     window.RSP_MAP_CONFIG = { mapboxToken: "pk...." };
//   </script>
//
// Optional config keys:
//   styleUrl       — Mapbox style URL (default: project's custom style)
//   center         — initial [lng, lat] (default: Syria centroid)
//   zoom           — initial zoom level (default: 5)
//   waitMaxMs      — max ms to wait for Finsweet completion (default: 8000)
// ============================================================

window.__rsp_err = null;
window.__rsp_loaded_at = Date.now();

// The loader injects this script dynamically into <head>. When the
// DOM hasn't finished parsing yet, the dynamically-added script
// executes before <div id="map"> exists. Defer until the DOM is
// ready (and #map present) before booting.
function __rsp_main() {
  try { (function () {
  "use strict";

  var cfg = window.RSP_MAP_CONFIG || {};
  if (!cfg.mapboxToken) {
    window.__rsp_err = "MISSING_TOKEN";
    console.error("[RSP] window.RSP_MAP_CONFIG.mapboxToken is missing.");
    return;
  }
  // mapbox-gl may still be downloading (the page is free to defer it).
  // Wait for it rather than giving up: a hard bail here is why the
  // library had to stay render-blocking in the page head.
  if (typeof mapboxgl === "undefined" || !mapboxgl.Map) {
    if (!window.__rsp_waitgl) {
      window.__rsp_waitgl = setInterval(function () {
        if (typeof mapboxgl !== "undefined" && mapboxgl.Map) {
          clearInterval(window.__rsp_waitgl);
          window.__rsp_waitgl = null;
          __rsp_main();
        }
      }, 60);
      setTimeout(function () {
        if (window.__rsp_waitgl) {
          clearInterval(window.__rsp_waitgl);
          window.__rsp_waitgl = null;
          window.__rsp_err = "MAPBOX_NOT_LOADED";
          console.error("[RSP] mapboxgl never arrived (15s).");
        }
      }, 15000);
    }
    return;
  }
  var containerEl = document.getElementById("map");
  if (!containerEl) {
    window.__rsp_err = "NO_MAP_CONTAINER";
    console.error("[RSP] #map container not found.");
    return;
  }

  // ---- Source registry --------------------------------------
  // Detected from first item's first link href (e.g., /companies/...)
  var SOURCES = {
    "companies":                   { ar: "شركات ومكاتب",  en: "Companies",            color: "#7FA6D4", iconKey: "companies" },
    "projects":                    { ar: "مشاريع",         en: "Projects",             color: "#4DA1A9", iconKey: "projects" },
    "investment-opportunities":    { ar: "فرص استثمارية",  en: "Investment Opps.",     color: "#D4A14D", iconKey: "investments" },
    "destruction-area":            { ar: "مناطق منكوبة",   en: "Damaged Areas",        color: "#D46D6D", iconKey: "destruction" },
    "tenders":                     { ar: "مناقصات",        en: "Tenders",              color: "#5A7492", iconKey: "tenders" },
    "locations":                   { ar: "مواقع جغرافية",  en: "Locations",            color: "#8698AC", iconKey: "locations" },
    "blog":                        { ar: "مدوّنة وأخبار",  en: "News & Blog",          color: "#99C5CB", iconKey: "blog" },
    "organization-and-initiative": { ar: "منظمات ومبادرات", en: "Orgs. & Initiatives", color: "#5FBF7C", iconKey: "orgs" }
  };

  // Active locale: "ar" or "en". Detect from <html lang> or URL.
  function detectLocale() {
    var path = (location.pathname || "").toLowerCase();
    if (/^\/ar(\/|$)/.test(path)) return "ar";
    var html = document.documentElement.getAttribute("lang") || "";
    if (html.toLowerCase().indexOf("ar") === 0) return "ar";
    return "en";
  }
  var LOCALE = detectLocale();
  function sourceLabel(src) {
    var meta = SOURCES[src] || {};
    return meta[LOCALE] || meta.en || meta.ar || src;
  }
  // Static UI text
  var T = {
    legendTitle: { ar: "الفئات", en: "Categories" },
    legendHide:  { ar: "إخفاء", en: "Hide" },
    legendShow:  { ar: "إظهار", en: "Show" }
  };
  function t(k) { return (T[k] && (T[k][LOCALE] || T[k].en)) || k; }

  // Existing CDN-hosted icons. Reused for now; Phase 1 introduces a unified sprite.
  var ICON_URLS = {
    investments:  "https://cdn.prod.website-files.com/6824a5846e78c21d253f92a7/687bafad74004f8c7bb200ef_1.svg",
    destruction:  "https://cdn.prod.website-files.com/6824a5846e78c21d253f92a7/6824a5846e78c21d253f97d4_45b5efce69906881df012e01a0609a81_2.svg",
    blog:         "https://cdn.prod.website-files.com/6824a5846e78c21d253f92a7/6824a5846e78c21d253f97d5_998be4f35777054aabd27591a8584f43_4.svg",
    locations:    "https://cdn.prod.website-files.com/6824a5846e78c21d253f92a7/6824a5846e78c21d253f97d6_6d5a4ce5b76480df0d25c9812d04c590_3.svg",
    companies:    "https://cdn.prod.website-files.com/6824a5846e78c21d253f92a7/6824a5846e78c21d253f97d7_75afc636b6028e3e17936bdbcfe6f728_1.svg",
    // The following three reuse the companies icon as a temporary fallback.
    // A unified colored sprite is planned for Phase 1 (Layer 02 in roadmap).
    projects:     "https://cdn.prod.website-files.com/6824a5846e78c21d253f92a7/6824a5846e78c21d253f97d7_75afc636b6028e3e17936bdbcfe6f728_1.svg",
    tenders:      "https://cdn.prod.website-files.com/6824a5846e78c21d253f92a7/6824a5846e78c21d253f97d7_75afc636b6028e3e17936bdbcfe6f728_1.svg",
    orgs:         "https://cdn.prod.website-files.com/6824a5846e78c21d253f92a7/6824a5846e78c21d253f97d7_75afc636b6028e3e17936bdbcfe6f728_1.svg"
  };

  // ---- Mapbox setup -----------------------------------------
  mapboxgl.accessToken = cfg.mapboxToken;

  var initialCenter = cfg.center  || [38.047038, 34.552063];
  var initialZoom   = cfg.zoom    || 5.0;
  var styleUrl      = cfg.styleUrl || "mapbox://styles/rebuilding2025/cmaz0e1il00a101qxgo3rhaq5";

  var map = new mapboxgl.Map({
    container: "map",
    style: styleUrl,
    center: initialCenter,
    zoom: initialZoom,
    // A small initial pitch lets the user perceive terrain
    // depth straight away. Reset button returns to flat.
    pitch: cfg.pitch !== undefined ? cfg.pitch : 18,
    bearing: 0,
    projection: "globe"
  });

  var originalSettings = { center: initialCenter, zoom: initialZoom, pitch: 0, bearing: 0 };

  // Show the in-map loading pill immediately; syncSourceData
  // hides it once real markers land. Safety timeout drops it
  // after 30s so it can never get stuck on a hard failure.
  showMapLoader();
  setTimeout(hideMapLoader, 30000);

  // ---- Rotation control -------------------------------------
  var rotating = false, rotationInterval = null;
  function startRotation() {
    if (rotating) return;
    rotating = true;
    rotationInterval = setInterval(function () {
      map.rotateTo((map.getBearing() + 0.2) % 360, { duration: 50 });
    }, 50);
  }
  function stopRotation() {
    if (rotationInterval) clearInterval(rotationInterval);
    rotating = false;
  }

  // ---- Terrain on demand (v1.0.35) ---------------------------
  // Terrain only shows when the camera is tilted; flat, it just
  // downloads elevation tiles. Decided at pitchend, never mid-gesture,
  // so the ground does not jump while the visitor is still tilting.
  // Models re-ground every frame (see render below), so they follow
  // the terrain coming and going.
  // The map itself is asked whether terrain is on — never a flag of
  // our own: a style swap (satellite and back) can carry the terrain
  // over, and a stale flag then leaves it on while flat.
  var TERRAIN_MIN_PITCH = 5;
  // v1.0.41: a terrain-following model (Sham View: blocks seated on a 150 m
  // slope, geometry reaching ~260 m below its reference) is buried under the
  // flat map when terrain is off, so seen from straight above it vanished.
  // Keep terrain on whenever a 3D model is in view at model zoom, whatever
  // the pitch. Cost stays bounded: only at z>=14 and only near a model.
  function modelInView() {
    if (map.getZoom() < 14) return false;
    var b; try { b = map.getBounds(); } catch (e) { return false; }
    for (var id in modelHitFeatures) {
      var ring = modelHitFeatures[id] && modelHitFeatures[id].geometry && modelHitFeatures[id].geometry.coordinates[0];
      if (!ring) continue;
      var w = Infinity, e2 = -Infinity, s2 = Infinity, n2 = -Infinity;
      for (var k = 0; k < ring.length; k++) {
        w = Math.min(w, ring[k][0]); e2 = Math.max(e2, ring[k][0]);
        s2 = Math.min(s2, ring[k][1]); n2 = Math.max(n2, ring[k][1]);
      }
      if (e2 >= b.getWest() && w <= b.getEast() && n2 >= b.getSouth() && s2 <= b.getNorth()) return true;
    }
    return false;
  }
  function syncTerrain() {
    var want = map.getPitch() >= TERRAIN_MIN_PITCH || modelInView();
    var has = !!(map.getTerrain && map.getTerrain());
    if (want === has) return;
    try {
      if (want) {
        if (!map.getSource("mapbox-dem")) return;
        map.setTerrain({ source: "mapbox-dem", exaggeration: 1.2 });
      } else {
        map.setTerrain(null);
      }
    } catch (e) {
      console.warn("[RSP] Terrain toggle failed:", e && e.message);
    }
  }
  map.on("pitchend", syncTerrain);
  map.on("moveend", syncTerrain);   // v1.0.41: zooming onto a model turns terrain on
  // The custom style imports a basemap that carries its OWN terrain
  // (exaggeration 0 below z6, 1 from z7 to z12, 0 again by z13.7) and a
  // hillshade layer on the same DEM (z6-14.5). "Off" here only drops
  // the extra terrain this file adds on top; the style's own relief
  // stays as designed, and getTerrain() may then report the style's
  // terrain. A style swap can re-merge terrain after its imports load,
  // so idle (fires only when nothing moves) re-checks without a
  // mid-gesture jump. Measured 2026-09-21, same path (open, Damascus
  // z9-13 flat, tilt, Home, Aleppo z11): DEM 4.5 MB -> 0.76 MB desktop.
  map.on("idle", syncTerrain);

  // ---- Style toggle (default ↔ satellite) -------------------
  var isSatellite = false;
  var defaultStyle = styleUrl;
  var satelliteStyle = "mapbox://styles/mapbox/satellite-v9";

  // After any style change (including initial load and satellite
  // toggle), Mapbox wipes user-added sources/layers. Re-add them.
  map.on("style.load", function () {
    sourceAdded = false;
    // Custom 3D model layers are also wiped — clear the cache so
    // syncModelLayers re-adds them on top of the fresh style.
    if (typeof modelLayerIds !== "undefined") {
      for (var k in modelLayerIds) delete modelLayerIds[k];
    }
    if (typeof maskedBuildingLayers !== "undefined") {
      for (var mk in maskedBuildingLayers) delete maskedBuildingLayers[mk];
    }
    setupSourceAndLayers();
    syncSourceData();
  });

  function toggleMapMode() {
    isSatellite = !isSatellite;
    // v1.0.35: drop our terrain before the swap so it is not carried
    // into the new style; the new style's setup turns it back on if
    // the map is tilted.
    try { if (map.getTerrain()) map.setTerrain(null); } catch (e) {}
    map.setStyle(isSatellite ? satelliteStyle : defaultStyle);
  }
  // #mapmode click is wired later via document-level event
  // delegation (same robust pattern as the other map controls).
  // A direct jq("#mapmode").on(...) here would double-fire in
  // locales where the element exists at boot.

  // ---- jQuery shim (page already loads jQuery, but be safe) -
  function jq(sel) {
    return window.jQuery ? window.jQuery(sel) : { on: function(){return this;}, addClass: function(){return this;}, removeClass: function(){return this;}, click: function(){return this;}, eq: function(){return this;} };
  }

  // ---- Source detection from list ---------------------------
  // Tries three signals in order:
  //   1. `data-rsp-source` attribute on the list element or its
  //      Webflow wrapper (.w-dyn-list ancestor). This is the
  //      authoritative override the editor can set in Designer.
  //   2. First valid /<collection-slug>/ href inside any item
  //      (the legacy Visit Profile link pattern).
  //   3. Returns null when nothing matches (empty list or new
  //      list without bindings yet).
  function detectSourceFromList(listEl) {
    // 1) Explicit attribute, on list itself or its wrapper ancestor.
    var hint = listEl.getAttribute("data-rsp-source");
    if (!hint) {
      var wrap = listEl.closest && listEl.closest(".w-dyn-list");
      if (wrap) hint = wrap.getAttribute("data-rsp-source");
    }
    if (!hint) {
      var anyAncestor = listEl.parentElement;
      while (anyAncestor && !hint) {
        if (anyAncestor.getAttribute) {
          hint = anyAncestor.getAttribute("data-rsp-source");
        }
        anyAncestor = anyAncestor.parentElement;
      }
    }
    if (hint && Object.prototype.hasOwnProperty.call(SOURCES, hint)) {
      return hint;
    }

    // 2) Examine first items' first matching href.
    // On the Arabic locale every href is prefixed with "/ar/", so we
    // walk through the path segments and pick the first one that is a
    // known SOURCES key instead of blindly taking segment [0].
    var items = listEl.querySelectorAll(".locations-map_item");
    var counts = {};
    for (var i = 0; i < Math.min(items.length, 6); i++) {
      var hrefs = items[i].querySelectorAll('a[href^="/"]');
      for (var j = 0; j < hrefs.length; j++) {
        var segments = hrefs[j].getAttribute("href").split("/").filter(Boolean);
        var match = null;
        for (var s = 0; s < segments.length; s++) {
          if (Object.prototype.hasOwnProperty.call(SOURCES, segments[s])) {
            match = segments[s];
            break;
          }
        }
        if (match) {
          counts[match] = (counts[match] || 0) + 1;
          break;
        }
      }
    }
    var best = null, bestN = 0;
    for (var k in counts) {
      if (counts[k] > bestN) { bestN = counts[k]; best = k; }
    }
    if (best) return best;

    // 3) Slug pattern heuristic. Items in CMS collections often
    //    have predictable slug shapes:
    //      projects → "...-project-..." or "..-project"
    //      tenders  → "tender-..." or "...-tender-..."
    //    If a majority of sampled items match one of these
    //    patterns, classify the whole list. This rescues lists
    //    that lack Visit Profile links and lack data-rsp-source.
    var slugPatterns = {
      "projects": /(^|-)project($|-|s($|-))/i,
      "tenders":  /(^|-)tender($|-|s($|-))/i
    };
    var sampled = Math.min(items.length, 8);
    if (sampled > 0) {
      var hits = {};
      for (var i2 = 0; i2 < sampled; i2++) {
        var idI = items[i2].querySelector('input[id="locationID"]');
        if (!idI || !idI.value) continue;
        var slug = idI.value;
        for (var key in slugPatterns) {
          if (slugPatterns[key].test(slug)) {
            hits[key] = (hits[key] || 0) + 1;
          }
        }
      }
      var bestKey = null, bestHits = 0;
      for (var kk in hits) {
        if (hits[kk] > bestHits) { bestHits = hits[kk]; bestKey = kk; }
      }
      // Require majority of sampled items to match.
      if (bestKey && bestHits >= Math.ceil(sampled / 2)) {
        return bestKey;
      }
    }
    return null;
  }

  // ---- Build features from DOM lists ------------------------
  // Two parallel feature collections:
  //   • mapLocations  — Point features (centroids for polygons or
  //                     ordinary points). Source for cluster layer.
  //   • mapPolygons   — Polygon features. Source for fill/line layers.
  var mapLocations = { type: "FeatureCollection", features: [] };
  var mapPolygons  = { type: "FeatureCollection", features: [] };
  var markerGroups = {};
  var visibility = {};

  function clearFeatures() {
    mapLocations = { type: "FeatureCollection", features: [] };
    mapPolygons  = { type: "FeatureCollection", features: [] };
  }

  var processedIds = Object.create(null);

  // ---- Polygon JSON parser ----------------------------------
  // Accepts:
  //   • {type:"FeatureCollection", features:[...]}      → first polygon feature
  //   • {type:"Feature", geometry:{type:"Polygon"...}}  → its geometry
  //   • {type:"Polygon", coordinates:[...]}             → as-is
  //   • [[ [lng,lat], ... ]]                            → wrapped as Polygon
  // Returns a Polygon geometry object or null.
  // A ring is usable only if it closes over at least three distinct
  // points and encloses a non-zero area. Two-point "lines" and repeated
  // vertices come from sketch leftovers and must not reach the map.
  function ringIsReal(ring) {
    if (!ring || ring.length < 4) return false;
    var seen = {}, distinct = 0, area = 0;
    for (var i = 0; i < ring.length; i++) {
      var p = ring[i];
      if (!p || typeof p[0] !== "number" || typeof p[1] !== "number") return false;
      var k = p[0] + "|" + p[1];
      if (!seen[k]) { seen[k] = 1; distinct++; }
      var q = ring[(i + 1) % ring.length];
      if (q) area += (p[0] * q[1] - q[0] * p[1]);
    }
    return distinct >= 3 && Math.abs(area / 2) > 1e-12;
  }

  function cleanPolygonGeom(g) {
    if (!g) return null;
    if (g.type === "Polygon") {
      var rings = (g.coordinates || []).filter(ringIsReal);
      return rings.length ? { type: "Polygon", coordinates: rings } : null;
    }
    if (g.type === "MultiPolygon") {
      var polys = [];
      for (var i = 0; i < (g.coordinates || []).length; i++) {
        var rings2 = (g.coordinates[i] || []).filter(ringIsReal);
        if (rings2.length) polys.push(rings2);
      }
      return polys.length ? { type: "MultiPolygon", coordinates: polys } : null;
    }
    return null;
  }

  function mergePolygonGeoms(list) {
    if (!list || !list.length) return null;
    if (list.length === 1) return list[0];
    var polys = [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].type === "Polygon") polys.push(list[i].coordinates);
      else for (var j = 0; j < list[i].coordinates.length; j++) polys.push(list[i].coordinates[j]);
    }
    return { type: "MultiPolygon", coordinates: polys };
  }

  function parsePolygon(raw) {
    if (!raw || typeof raw !== "string") return null;
    var s = raw.trim();
    if (!s) return null;
    var obj;
    try { obj = JSON.parse(s); } catch (e) { return null; }
    if (!obj) return null;
    // Bare coordinates array
    if (Array.isArray(obj)) {
      // Could be a ring [[lng,lat],...] or rings [[[lng,lat],...]]
      if (obj.length && Array.isArray(obj[0]) && typeof obj[0][0] === "number") {
        return { type: "Polygon", coordinates: [obj] };
      }
      if (obj.length && Array.isArray(obj[0]) && Array.isArray(obj[0][0])) {
        return { type: "Polygon", coordinates: obj };
      }
      return null;
    }
    if (obj.type === "FeatureCollection" && obj.features && obj.features.length) {
      // Take EVERY polygon in the file, not the first one: geojson.io
      // exports whatever was drawn, so a throwaway two-point sketch can
      // sit in front of the real plot and hide it (measured on four
      // projects, 2026-08-30). Degenerate rings are dropped, the rest
      // are merged into one MultiPolygon.
      var kept = [];
      for (var i = 0; i < obj.features.length; i++) {
        var g = cleanPolygonGeom(obj.features[i] && obj.features[i].geometry);
        if (g) kept.push(g);
      }
      return mergePolygonGeoms(kept);
    }
    if (obj.type === "Feature" && obj.geometry) return cleanPolygonGeom(obj.geometry);
    if (obj.type === "Polygon" || obj.type === "MultiPolygon") return cleanPolygonGeom(obj);
    return null;
  }

  // Centroid of a polygon's outer ring (simple average of vertices).
  // Adequate for representative point at low zoom; ignores donut holes.
  function polygonCentroid(geom) {
    if (!geom) return null;
    var ring = geom.type === "Polygon"
      ? (geom.coordinates && geom.coordinates[0])
      : (geom.coordinates && geom.coordinates[0] && geom.coordinates[0][0]);
    if (!ring || !ring.length) return null;
    var sx = 0, sy = 0, n = 0;
    for (var i = 0; i < ring.length; i++) {
      var p = ring[i];
      if (i === ring.length - 1 && ring.length > 1
          && p[0] === ring[0][0] && p[1] === ring[0][1]) continue; // dedupe closing point
      sx += p[0]; sy += p[1]; n++;
    }
    return n ? [sx / n, sy / n] : null;
  }

  function processList(listEl, source) {
    var items = listEl.querySelectorAll(".locations-map_item");
    var added = 0;
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var latI = item.querySelector('input[id="locationLatitude"]');
      var lngI = item.querySelector('input[id="locationLongitude"]');
      var idI  = item.querySelector('input[id="locationID"]');
      var typeI = item.querySelector('input[id="locationGeometryType"]');
      var polyI = item.querySelector('input[id="locationPolygon"]');
      var heightI = item.querySelector('input[id="locationModelHeight"]');
      var modelUrlI = item.querySelector('input[id="locationModelUrl"]');
      var modelRotI = item.querySelector('input[id="locationModelRotation"]');
      var modelScaleI = item.querySelector('input[id="locationModelScale"]');
      var card = item.querySelector(".locations-map_card");
      var modelUrl = modelUrlI && modelUrlI.value ? modelUrlI.value.trim() : "";
      var modelRotDeg = modelRotI && modelRotI.value ? parseFloat(modelRotI.value) : 0;
      if (isNaN(modelRotDeg)) modelRotDeg = 0;
      var modelScalePct = modelScaleI && modelScaleI.value ? parseFloat(modelScaleI.value) : 100;
      if (isNaN(modelScalePct) || modelScalePct <= 0) modelScalePct = 100;

      var geomType = (typeI && typeI.value || "point").toLowerCase().trim();
      var rawPoly = polyI && polyI.value || "";
      var rawHeight = heightI && heightI.value;
      var heightM = rawHeight ? parseFloat(rawHeight) : NaN;
      if (isNaN(heightM) || heightM <= 0) heightM = 0;

      // Try to parse the polygon. We are lenient here:
      //   • If `geometry-type` is "polygon" or "model" → expect polygon.
      //   • If `geometry-type` is empty / a Webflow option-id hash
      //     and a non-empty polygon-geojson exists, still try to
      //     parse — content presence is a strong signal that this
      //     item is meant as a polygon, regardless of how Webflow
      //     happens to render the option field.
      var polygonGeom = null;
      var wantsPolygon =
        geomType === "polygon" ||
        geomType === "model" ||
        (rawPoly && rawPoly.length > 20); // any non-trivial JSON
      if (wantsPolygon && rawPoly) {
        polygonGeom = parsePolygon(rawPoly);
      }

      // Determine point coordinates (used both for centroid marker and
      // as the only representation when geomType !== polygon).
      var lat = latI ? parseFloat(latI.value) : NaN;
      var lng = lngI ? parseFloat(lngI.value) : NaN;
      if ((isNaN(lat) || isNaN(lng)) && polygonGeom) {
        var c = polygonCentroid(polygonGeom);
        if (c) { lng = c[0]; lat = c[1]; }
      }
      if (isNaN(lat) || isNaN(lng)) continue;

      var locId = (idI && idI.value) ? idI.value : (source + "-" + i);
      if (processedIds[locId]) continue;
      processedIds[locId] = true;
      if (!item.getAttribute("data-loc-id")) {
        item.setAttribute("data-loc-id", locId);
      }

      var description = card ? card.innerHTML : "";

      // Always push a Point feature (used as centroid marker for
      // polygons at low zoom, or as the sole representation for
      // non-polygon items).
      mapLocations.features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [lng, lat] },
        properties: {
          id: locId,
          source: source,
          description: description,
          isPolygonCentroid: !!polygonGeom,
          modelUrl: (geomType === "model" && modelUrl) ? modelUrl : "",
          modelLng: lng,
          modelLat: lat,
          modelHeightM: heightM, // optional; if >0, .glb is scaled to this real height in meters
          modelRotDeg: modelRotDeg,   // CMS yaw in degrees
          modelScalePct: modelScalePct // CMS size as percent (100 = default)
        }
      });

      // If polygon was successfully parsed, also push polygon feature.
      // When the item is a glTF model, the .glb IS the 3D body, so the
      // footprint polygon must stay FLAT (height 0) — otherwise the
      // fill-extrusion would rise to `Model Height (m)` and collide
      // with the model. `Model Height (m)` scales the glTF only.
      var isModelItem = (geomType === "model" && modelUrl);
      if (polygonGeom) {
        mapPolygons.features.push({
          type: "Feature",
          geometry: polygonGeom,
          properties: {
            id: locId,
            source: source,
            description: description,
            // For model items, the footprint stays visible (flat fill)
            // but we ALSO extrude it invisibly to the model height so
            // the whole model silhouette is clickable. `isModel` routes
            // it to the invisible hit layer instead of the solid one.
            height: heightM,
            isModel: !!isModelItem
          }
        });
      }

      added++;
    }
    return added;
  }

  function discoverAndProcess() {
    // We do NOT clearFeatures(): processedIds prevents duplicate
    // entries, and keeping accumulated features lets `__rsp.features()`
    // reflect the full state for diagnostics.
    var lists = document.querySelectorAll('[id^="location-list"]');
    // Encounter-ordered list of {source, added}. Indexed by DOM
    // position so duplicate IDs (Webflow paginated wrappers all
    // sharing id="location-list5") don't collapse into one entry.
    var encounters = [];
    for (var i = 0; i < lists.length; i++) {
      var listEl = lists[i];
      var source = detectSourceFromList(listEl);
      if (!source) {
        encounters.push({ index: i, listId: listEl.id, source: null, added: 0 });
        continue;
      }
      var added = processList(listEl, source);
      encounters.push({ index: i, listId: listEl.id, source: source, added: added });
      if (visibility[source] === undefined) visibility[source] = true;
    }
    console.log("[RSP] Source discovery:", encounters,
                "totalFeatures:", mapLocations.features.length);
    return encounters;
  }

  // ---- Mapbox source + cluster layers -----------------------
  // Uses a single GeoJSON source (`rsp-points`) for all features,
  // with cluster:true. Three layers stacked:
  //   • clusters         — coloured circle showing aggregated count
  //   • cluster-count    — number rendered inside the cluster
  //   • unclustered-point — single point, coloured by source
  // Filtering by source replaces the source's data with the visible
  // subset, which re-clusters automatically.
  var SOURCE_ID = "rsp-points";
  var POLY_SOURCE_ID = "rsp-polygons";
  var MODEL_HIT_SOURCE_ID = "rsp-model-hits-src";
  var POLYGON_MIN_ZOOM = 9; // Below this, only centroid markers show.
  var sourceAdded = false;

  // Auto-generated invisible click boxes for 3D models, keyed by id.
  // Built from each model's real footprint after load, so a model is
  // clickable with or without a CMS polygon.
  var modelHitFeatures = Object.create(null);
  function modelHitCollection() {
    var feats = [];
    for (var k in modelHitFeatures) feats.push(modelHitFeatures[k]);
    return { type: "FeatureCollection", features: feats };
  }
  function pushModelHitBox(locId, lng, lat, halfWidthM, halfDepthM, heightM) {
    var dLat = halfDepthM / 111320;
    var dLng = halfWidthM / (111320 * Math.cos(lat * Math.PI / 180) || 1);
    modelHitFeatures[locId] = {
      type: "Feature",
      properties: { id: locId, height: heightM },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [lng - dLng, lat - dLat],
          [lng + dLng, lat - dLat],
          [lng + dLng, lat + dLat],
          [lng - dLng, lat + dLat],
          [lng - dLng, lat - dLat]
        ]]
      }
    };
    var src = map.getSource(MODEL_HIT_SOURCE_ID);
    if (src && src.setData) src.setData(modelHitCollection());
  }

  function colourMatchExpr() {
    // Mapbox `match` expression: source name → colour.
    var expr = ["match", ["get", "source"]];
    Object.keys(SOURCES).forEach(function (s) {
      expr.push(s, SOURCES[s].color);
    });
    expr.push(SOURCES.companies.color); // default fallback
    return expr;
  }

  // ---- Cluster colour (v1.0.35) -----------------------------
  // "source" (default): a cluster takes the colour of the category it
  // holds most of, so the visitor reads what is inside before clicking.
  // "size": the look before v1.0.35 — teal 2-9, navy 10-49, gold 50+.
  // Rolling back needs no release: clusterColors: "size" in
  // RSP_MAP_CONFIG (the page loader). The per-category counts are kept
  // in both modes; the hover preview reads them.
  var CLUSTER_MODE = cfg.clusterColors === "size" ? "size" : "source";
  function clusterCountKey(s) { return "n_" + s; }
  function clusterProps() {
    var props = {};
    Object.keys(SOURCES).forEach(function (s) {
      props[clusterCountKey(s)] = ["+", ["case", ["==", ["get", "source"], s], 1, 0]];
    });
    return props;
  }
  function clusterColourExpr() {
    if (CLUSTER_MODE === "size") {
      return ["step", ["get", "point_count"], "#4DA1A9", 10, "#2E5077", 50, "#D4A14D"];
    }
    // First category (in SOURCES order) whose count no other beats
    // wins; ties go to the earlier one.
    var keys = Object.keys(SOURCES);
    var expr = ["case"];
    keys.forEach(function (s) {
      var cond = ["all"];
      keys.forEach(function (o) {
        if (o !== s) cond.push([">=", ["get", clusterCountKey(s)], ["get", clusterCountKey(o)]]);
      });
      expr.push(cond, SOURCES[s].color);
    });
    expr.push("#2E5077");
    return expr;
  }

  // ---- Globe glow (v1.0.35) ---------------------------------
  // Navy space and a turquoise halo in the platform palette instead of
  // the style's grey. globeGlow: false in RSP_MAP_CONFIG keeps the
  // style's own atmosphere.
  var GLOBE_FOG = {
    "range": [0.8, 8],
    "color": "#dfeaeb",
    "high-color": "#4DA1A9",
    // Mapbox's own globe example uses 0.02; 0.12 washed all of space
    // grey (measured 2026-09-21), so the halo stays a thin band.
    "horizon-blend": ["interpolate", ["linear"], ["zoom"], 2, 0.03, 5, 0.05, 10, 0.03],
    "space-color": "#0c1a2b",
    "star-intensity": ["interpolate", ["linear"], ["zoom"], 2, 0.35, 5, 0.15, 7, 0]
  };
  function applyGlobeGlow() {
    if (cfg.globeGlow === false) return;
    try { map.setFog(GLOBE_FOG); } catch (e) {
      console.warn("[RSP] Globe glow not applied:", e && e.message);
    }
  }

  // ---- Place names (v1.0.35) --------------------------------
  // The custom style carries no place names at all. A button next to
  // Home / Satellite shows them on demand, in the page's language.
  // Off by default: the map looks as before and fetches nothing extra.
  // The choice is remembered per visitor (localStorage, best effort).
  var LABELS_SOURCE = "rsp-streets";
  var LABELS_LAYER = "rsp-place-labels";
  // v0.2.3, not v0.3.0: with GL JS 3.7 the newer plugin registers itself
  // twice in the workers ("RTL text plugin already registered", measured
  // 2026-09-21); v0.2.3 draws the same Arabic with no error.
  var RTL_PLUGIN_URL = "https://api.mapbox.com/mapbox-gl-js/plugins/mapbox-gl-rtl-text/v0.2.3/mapbox-gl-rtl-text.js";
  var labelsOn = false;
  try { labelsOn = window.localStorage.getItem("rsp-labels") === "1"; } catch (e) {}
  var rtlRequested = false;
  function ensureRtlPlugin() {
    // Arabic needs the shaping plugin. Loaded as soon as the names are
    // turned on — the "lazy" mode never fetched it by itself, and no
    // Arabic name was drawn (measured 2026-09-21). Registration is asynchronous and
    // the status reads "unavailable" for a moment after the call, so a
    // flag of ours prevents a second registration (which rejects with
    // "RTL text plugin already registered").
    if (rtlRequested) return;
    rtlRequested = true;
    try {
      if (mapboxgl.getRTLTextPluginStatus && mapboxgl.getRTLTextPluginStatus() !== "unavailable") return;
      var pr = mapboxgl.setRTLTextPlugin(RTL_PLUGIN_URL, null, false);
      if (pr && pr.catch) pr.catch(function (e) { console.warn("[RSP] RTL plugin:", e && e.message); });
    } catch (e) {}
  }
  // Names of the previous era stay hidden (Maher, 2026-09-21): places
  // named to honour the Assad family or the Baath party and its dates.
  // The list comes from the whole Syrian place_label set (7,702 names,
  // swept 2026-09-21), each ambiguous name researched on its own — a
  // village whose name only means "lion" or names a tribe keeps its label.
  // More names need no release: hiddenPlaceNames: [...] in RSP_MAP_CONFIG.
  var HIDDEN_PLACE_NAMES = [
    // Suburb by Damascus airport, named after Basil al-Assad.
    "ضاحية الشهيد باسل الأسد بالمطار", "Dahiyat Basil al-Asad",
    // Hamlet near Qardaha, formerly al-Yabisa (اليابسة).
    "الباسل", "Al-Basel",
    // Sarrin hamlet named after the party; replaced an older name.
    "البعثية", "Al-Ba’athiya", "Al-Ba'athiya",
    // "8 March" (1963) near Tal Abyad; the local name is Sleib Qiran.
    "Thamin al-Adhar", "8 آذار", "الثامن من آذار",
    // Two villages (Raqqa, Hasakah) named after Hafez al-Assad or a regime
    // post of the 1980s. The spelling with hamza only: خربة الاسدية
    // (Idlib) is an old ruin name and keeps its label.
    "الأسدية"
  ];
  // Full names of the family, unambiguous inside any longer label.
  // Compared in lower case, so the Latin spellings match any casing.
  var HIDDEN_NAME_PARTS = [
    "باسل الأسد", "حافظ الأسد", "بشار الأسد",
    "باسل الاسد", "حافظ الاسد", "بشار الاسد",
    "basil al-asad", "basel al-assad", "bassel al-assad", "hafez al-asad", "hafez al-assad", "hafiz al-asad", "bashar al-asad", "bashar al-assad"
  ];
  function hiddenNamesFilter() {
    var extra = Array.isArray(cfg.hiddenPlaceNames) ? cfg.hiddenPlaceNames : [];
    var names = [];
    HIDDEN_PLACE_NAMES.concat(extra).forEach(function (n) {
      if (typeof n === "string" && n && names.indexOf(n) < 0) names.push(n);
    });
    var tests = [];
    ["name", "name_ar", "name_en"].forEach(function (f) {
      var v = ["coalesce", ["get", f], ""];
      // match needs at least one label, and unique ones (deduped above).
      if (names.length) tests.push(["match", v, names, true, false]);
      HIDDEN_NAME_PARTS.forEach(function (part) { tests.push(["in", part, ["downcase", v]]); });
    });
    return ["!", ["any"].concat(tests)];
  }
  function labelsLayerSpec() {
    var nameExpr = LOCALE === "ar"
      ? ["coalesce", ["get", "name_ar"], ["get", "name"]]
      : ["coalesce", ["get", "name_en"], ["get", "name"]];
    return {
      id: LABELS_LAYER,
      type: "symbol",
      source: LABELS_SOURCE,
      "source-layer": "place_label",
      filter: ["all",
        ["match", ["get", "class"], ["settlement", "settlement_subdivision"], true, false],
        ["match", ["coalesce", ["get", "worldview"], "all"], ["all", "US"], true, false],
        // Syrian places only — the same line as place search (Maher,
        // 2026-09-20). Unfiltered, the basemap also names Israeli-built
        // localities inside the Golan under an IL code (measured
        // 2026-09-21), which this platform must not show.
        ["==", ["get", "iso_3166_1"], "SY"],
        hiddenNamesFilter(),
        // Far out the tiles hold only the 17 cities, so all of them show
        // (Damascus and Aleppo alone passed the old limit, and both sit
        // under clusters). From z8 villages arrive; thin them, then let
        // them back in as the visitor zooms further.
        ["<=", ["coalesce", ["get", "filterrank"], 5], ["step", ["zoom"], 5, 8, 3, 10, 4, 12, 5]]
      ],
      layout: {
        "text-field": nameExpr,
        "text-font": ["DIN Pro Medium", "Arial Unicode MS Regular"],
        "text-size": ["interpolate", ["linear"], ["zoom"],
          5, ["step", ["coalesce", ["get", "symbolrank"], 16], 14, 8, 12, 12, 11],
          12, ["step", ["coalesce", ["get", "symbolrank"], 16], 18, 10, 15, 14, 13]],
        "symbol-sort-key": ["coalesce", ["get", "symbolrank"], 16],
        "text-max-width": 7,
        "text-padding": 4
      },
      paint: {
        "text-color": isSatellite ? "#ffffff" : "#1f3a5a",
        "text-halo-color": isSatellite ? "rgba(0,0,0,0.75)" : "rgba(255,255,255,0.9)",
        "text-halo-width": 1.4
      }
    };
  }
  function applyLabels() {
    try {
      if (!labelsOn) {
        if (map.getLayer(LABELS_LAYER)) map.setLayoutProperty(LABELS_LAYER, "visibility", "none");
        return;
      }
      ensureRtlPlugin();
      if (!map.getSource(LABELS_SOURCE)) {
        map.addSource(LABELS_SOURCE, { type: "vector", url: "mapbox://mapbox.mapbox-streets-v8" });
      }
      if (!map.getLayer(LABELS_LAYER)) {
        // Beneath every layer of ours, so markers stay on top.
        map.addLayer(labelsLayerSpec(), map.getLayer("rsp-clusters") ? "rsp-clusters" : undefined);
      } else {
        map.setLayoutProperty(LABELS_LAYER, "visibility", "visible");
      }
    } catch (e) {
      console.warn("[RSP] Place names not applied:", e && e.message);
    }
  }
  var LABELS_ICON = "data:image/svg+xml;utf8," + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="#FFFFFF">' +
    '<path d="M280-160v-520H80v-120h520v120H400v520H280Zm360 0v-320H520v-120h360v120H760v320H640Z"/></svg>');
  function syncLabelsButton() {
    var btn = document.getElementById("maplabels");
    if (!btn) return;
    btn.classList.toggle("rsp-on", labelsOn);
    btn.setAttribute("aria-pressed", labelsOn ? "true" : "false");
  }
  function mountLabelsButton() {
    if (document.getElementById("maplabels")) return true;
    // A copy of the satellite button, so it carries the site's own
    // button style in both locales and in the phone capsule.
    var mode = document.getElementById("mapmode");
    var bar = mode && mode.parentNode;
    if (!bar) return false;
    var btn = mode.cloneNode(true);
    btn.id = "maplabels";
    var label = LOCALE === "ar" ? "أسماء الأماكن" : "Place names";
    btn.setAttribute("title", label);
    btn.setAttribute("aria-label", label);
    btn.setAttribute("role", "button");
    var img = btn.querySelector("img");
    if (img) {
      img.removeAttribute("srcset");
      img.removeAttribute("sizes");
      img.src = LABELS_ICON;
      img.alt = "";
    }
    bar.appendChild(btn);
    syncLabelsButton();
    return true;
  }
  function toggleLabels() {
    labelsOn = !labelsOn;
    try { window.localStorage.setItem("rsp-labels", labelsOn ? "1" : "0"); } catch (e) {}
    applyLabels();
    syncLabelsButton();
  }
  (function waitForControls() {
    var tries = 0;
    (function attempt() {
      if (mountLabelsButton() || ++tries > 50) return;
      setTimeout(attempt, 200);
    })();
  })();

  // ---- Hover preview (v1.0.35, mouse only) ------------------
  // Name and category before the click; for a cluster, the top three
  // categories inside it. Touch screens have no hover and skip it.
  var CAN_HOVER = !!(window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches);
  var hoverPopup = null;
  function escHtml(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function hoverDot(src) {
    var col = (SOURCES[src] && SOURCES[src].color) || "#2E5077";
    return '<span class="rsp-hover-dot" style="background:' + col + '"></span>';
  }
  function hoverItemHtml(props) {
    return '<div class="rsp-hover-in" dir="' + (LOCALE === "ar" ? "rtl" : "ltr") + '">' +
      '<div class="rsp-hover-t">' + escHtml(itemTitle(props.id) || String(props.id || "").replace(/-/g, " ")) + "</div>" +
      '<div class="rsp-hover-c">' + hoverDot(props.source) + escHtml(sourceLabel(props.source)) + "</div></div>";
  }
  function hoverClusterHtml(props) {
    var rows = Object.keys(SOURCES).map(function (s) {
      return [s, +props[clusterCountKey(s)] || 0];
    }).filter(function (r) { return r[1] > 0; })
      .sort(function (a, b) { return b[1] - a[1]; }).slice(0, 3);
    var html = '<div class="rsp-hover-in" dir="' + (LOCALE === "ar" ? "rtl" : "ltr") + '">';
    rows.forEach(function (r) {
      html += '<div class="rsp-hover-c">' + hoverDot(r[0]) + escHtml(sourceLabel(r[0])) +
        '<b class="rsp-hover-n">' + r[1] + "</b></div>";
    });
    return html + "</div>";
  }
  function showHover(lngLat, html) {
    if (!hoverPopup) {
      hoverPopup = new mapboxgl.Popup({
        closeButton: false, closeOnClick: false, offset: 14,
        className: "rsp-hover", maxWidth: "260px"
      });
    }
    hoverPopup.setLngLat(lngLat).setHTML(html).addTo(map);
  }
  function hideHover() { if (hoverPopup) hoverPopup.remove(); }

  function setupSourceAndLayers() {
    if (map.getSource(SOURCE_ID)) { sourceAdded = true; return true; }
    // Mapbox v3 with projection:globe sometimes leaves
    // isStyleLoaded() returning false even after the style is
    // visually rendered. We try to add the source and let Mapbox
    // throw if the style truly is not ready; the caller retries.
    try {
      map.addSource(SOURCE_ID, {
      type: "geojson",
      data: visibleFeatureCollection(),
      cluster: true,
      // Below this zoom, points cluster. Above, every point is
      // shown individually. Lower = points break apart sooner.
      clusterMaxZoom: 11,
      // Pixel radius within which points join a cluster. Lower
      // value = fewer points clumped together, more clusters
      // overall, smaller in size. 25 keeps each cluster <~50.
      // 25px on a desktop keeps clusters small; on a phone the same
      // radius leaves separate bubbles overlapping each other at the
      // opening zoom, so they get more room there.
      clusterRadius: (window.innerWidth && window.innerWidth < 768) ? 60 : 25,
      // v1.0.35: per-category counts for the cluster colour and preview.
      clusterProperties: clusterProps()
    });

    // Cluster circles
    map.addLayer({
      id: "rsp-clusters",
      type: "circle",
      source: SOURCE_ID,
      filter: ["has", "point_count"],
      paint: {
        // v1.0.35: colour of the category the cluster holds most of
        // (clusterColourExpr); "size" mode keeps the old count steps.
        "circle-color": clusterColourExpr(),
        // Visual size of the cluster bubble. Capped at 26 so
        // very dense clusters do not visually dominate the
        // surrounding terrain.
        "circle-radius": [
          "step", ["get", "point_count"],
          14,
          10, 18,
          50, 22,
          200, 26
        ],
        "circle-stroke-width": 3,
        "circle-stroke-color": "#ffffff",
        "circle-opacity": 0.92
      }
    });

    // Cluster count labels
    map.addLayer({
      id: "rsp-cluster-count",
      type: "symbol",
      source: SOURCE_ID,
      filter: ["has", "point_count"],
      layout: {
        "text-field": ["get", "point_count_abbreviated"],
        "text-size": 13,
        "text-allow-overlap": true
      },
      paint: {
        "text-color": "#ffffff",
        // Lighter category colours (companies, blog) need a firmer halo.
        "text-halo-color": CLUSTER_MODE === "source" ? "rgba(0,0,0,0.4)" : "rgba(0,0,0,0.25)",
        "text-halo-width": CLUSTER_MODE === "source" ? 1.2 : 1
      }
    });

    // Two layers for unclustered points:
    //  • non-polygon points (real markers): always visible
    //  • polygon centroids: visible only at zoom < POLYGON_MIN_ZOOM
    //    (maxzoom on the layer hides them once polygons take over).
    var basePointPaint = {
      "circle-color": colourMatchExpr(),
      "circle-radius": [
        "interpolate", ["linear"], ["zoom"],
        5, 5,
        10, 7,
        15, 10
      ],
      "circle-stroke-width": 2,
      "circle-stroke-color": "#ffffff",
      "circle-opacity": 0.95
    };

    map.addLayer({
      id: "rsp-points",
      type: "circle",
      source: SOURCE_ID,
      filter: ["all",
        ["!", ["has", "point_count"]],
        ["!=", ["get", "isPolygonCentroid"], true]
      ],
      paint: basePointPaint
    });

    // Centroid markers for polygon items, hidden once polygons render.
    map.addLayer({
      id: "rsp-points-centroid",
      type: "circle",
      source: SOURCE_ID,
      maxzoom: POLYGON_MIN_ZOOM,
      filter: ["all",
        ["!", ["has", "point_count"]],
        ["==", ["get", "isPolygonCentroid"], true]
      ],
      paint: basePointPaint
    });

    // ---- Polygon source + layers ----------------------------
    map.addSource(POLY_SOURCE_ID, {
      type: "geojson",
      data: visiblePolygonCollection(),
      promoteId: "id"
    });

    // Filled area, beneath the line. Hover state lifts opacity.
    map.addLayer({
      id: "rsp-polygons-fill",
      type: "fill",
      source: POLY_SOURCE_ID,
      minzoom: POLYGON_MIN_ZOOM,
      paint: {
        "fill-color": colourMatchExpr(),
        "fill-opacity": [
          "case",
          ["boolean", ["feature-state", "hover"], false], 0.45,
          0.22
        ]
      }
    }, "rsp-points");

    // Outline.
    map.addLayer({
      id: "rsp-polygons-line",
      type: "line",
      source: POLY_SOURCE_ID,
      minzoom: POLYGON_MIN_ZOOM,
      paint: {
        "line-color": colourMatchExpr(),
        "line-width": [
          "interpolate", ["linear"], ["zoom"],
          POLYGON_MIN_ZOOM, 1.4,
          14, 2.4
        ],
        "line-opacity": 0.95
      }
    }, "rsp-points");

      // ---- 3D buildings (fill-extrusion) -------------------
      // Renders polygon items whose `height` property is > 0.
      // Activates at zoom >= 13 to avoid weird shapes at small scales.
      map.addLayer({
        id: "rsp-buildings",
        type: "fill-extrusion",
        source: POLY_SOURCE_ID,
        minzoom: 13,
        // Solid extrusion only for NON-model polygons. Model items
        // are represented by their glTF mesh, not a solid block.
        filter: ["all",
          [">", ["to-number", ["get", "height"]], 0],
          ["!=", ["get", "isModel"], true]
        ],
        paint: {
          "fill-extrusion-color": colourMatchExpr(),
          "fill-extrusion-height": ["to-number", ["get", "height"]],
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": 0.85,
          "fill-extrusion-vertical-gradient": true
        }
      });

      // Invisible click target for glTF model items. The hit volume is
      // a box GENERATED FROM THE MODEL ITSELF (its real footprint and
      // height after auto-fit), held in a dedicated source — so the
      // model stays clickable even when the item has NO polygon. Mapbox
      // queryRenderedFeatures returns it, so clicking the model opens
      // the project sidebar.
      // v1.0.39: the white 3D buildings on screen come from the imported
      // Mapbox Standard basemap, which v3.7 cannot filter per feature; our own
      // "building-extrusion" layer was drawn at opacity 0. Swap them: turn the
      // basemap's 3D objects off and show our layer instead, so the model mask
      // (applyBuildingMask) actually hides what the visitor sees.
      ensureOwnBuildings();
      if (!map.getSource(MODEL_HIT_SOURCE_ID)) {
        map.addSource(MODEL_HIT_SOURCE_ID, { type: "geojson", data: modelHitCollection() });
      }
      map.addLayer({
        id: "rsp-model-hits",
        type: "fill-extrusion",
        source: MODEL_HIT_SOURCE_ID,
        minzoom: 14, // only clickable when the model is actually shown
        paint: {
          "fill-extrusion-color": "#ffffff",
          "fill-extrusion-height": ["to-number", ["get", "height"]],
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": 0
        }
      });

      // ---- Terrain (DEM) + Sky -----------------------------
      // Real elevation data (Syrian mountains visible in 3D when
      // pitch > 0). Sky layer adds an atmospheric horizon.
      try {
        if (!map.getSource("mapbox-dem")) {
          map.addSource("mapbox-dem", {
            type: "raster-dem",
            url: "mapbox://mapbox.mapbox-terrain-dem-v1",
            tileSize: 512,
            maxzoom: 14
          });
        }
        // v1.0.35: terrain is switched on only when the map is tilted
        // (syncTerrain). Seen from straight above it changes nothing
        // visible, yet its tiles cost 110-210 KB on the opening view
        // (measured 2026-09-21), so
        // let the current pitch decide.
        syncTerrain();
      } catch (e) {
        console.warn("[RSP] Terrain not available:", e && e.message);
      }
      try {
        if (!map.getLayer("rsp-sky")) {
          map.addLayer({
            id: "rsp-sky",
            type: "sky",
            paint: {
              "sky-type": "atmosphere",
              "sky-atmosphere-sun": [0.0, 90.0],
              "sky-atmosphere-sun-intensity": 15
            }
          });
        }
      } catch (e) {
        console.warn("[RSP] Sky layer not available:", e && e.message);
      }
      applyGlobeGlow();
      applyLabels();

      attachLayerHandlers();
      sourceAdded = true;
      console.log("[RSP] Source + cluster layers added.");
      return true;
    } catch (e) {
      console.warn("[RSP] addSource not yet ready, will retry:", e && e.message);
      return false;
    }
  }

  // Retry until source/layers are added (typically once style is loaded).
  // `isStyleLoaded()` can stay false indefinitely under projection:globe
  // even after the style is visually rendered, which would block the
  // source — and therefore ALL markers + 3D models — from ever being
  // added. So we never gate on it: we attempt directly, and drive
  // retries off Mapbox's own readiness events (`idle` is the reliable
  // signal that the style is loaded) PLUS a polling fallback. Whichever
  // path lets addSource succeed first wins.
  var boundReadyEvents = false;
  function tryAddSourceOnce() {
    if (sourceAdded) return;
    if (setupSourceAndLayers()) syncSourceData();
  }
  function ensureSourceWithRetry() {
    if (sourceAdded) return;
    if (setupSourceAndLayers()) {
      syncSourceData();
      return;
    }
    if (!boundReadyEvents) {
      boundReadyEvents = true;
      map.on("idle", tryAddSourceOnce);
      map.on("styledata", tryAddSourceOnce);
      map.on("sourcedata", tryAddSourceOnce);
      map.once("load", tryAddSourceOnce);
    }
    setTimeout(ensureSourceWithRetry, 400);
  }

  // Build a FeatureCollection containing only currently-visible sources.
  function visibleFeatureCollection() {
    var feats = mapLocations.features;
    var out = [];
    for (var i = 0; i < feats.length; i++) {
      var s = feats[i].properties.source;
      if (visibility[s] !== false) out.push(feats[i]);
    }
    return { type: "FeatureCollection", features: out };
  }

  function visiblePolygonCollection() {
    var feats = mapPolygons.features;
    var out = [];
    for (var i = 0; i < feats.length; i++) {
      var s = feats[i].properties.source;
      if (visibility[s] !== false) out.push(feats[i]);
    }
    return { type: "FeatureCollection", features: out };
  }

  // Push the latest visible features into both sources. Mapbox
  // re-clusters the points automatically; polygons just re-render.
  function syncSourceData() {
    if (!sourceAdded) return;
    var src = map.getSource(SOURCE_ID);
    var fc = visibleFeatureCollection();
    if (src && src.setData) src.setData(fc);
    var psrc = map.getSource(POLY_SOURCE_ID);
    if (psrc && psrc.setData) psrc.setData(visiblePolygonCollection());
    // First time real markers reach the map, drop the loader pill.
    if (fc && fc.features && fc.features.length > 0) hideMapLoader();
    // Phase 5: attach glTF 3D models for items flagged with a model URL.
    syncModelLayers();
    // Hide Mapbox's own buildings that fall inside model footprints so
    // they don't clash with our glTF model.
    applyBuildingMask();
  }

  // ---- Hide base-map buildings inside model footprints ------
  // v1.0.37: the Mapbox "within" expression only evaluates Point and
  // LineString features, so the v1.0.2x filter never hid a single
  // building (measured on Yaafour: 79 of 79 still drawn). Instead we
  // read the building features from the vector source, keep those
  // whose centroid falls inside a model footprint polygon, and exclude
  // them by feature id. Ids accumulate as tiles arrive (sourcedata).
  var maskedBuildingLayers = Object.create(null);  // layerId -> original filter
  var maskedIds = Object.create(null);             // layerId -> { id: true }
  var maskListener = false, maskTimer = null;
  function pointInRing(p, r) {
    var c = false;
    for (var i = 0, j = r.length - 1; i < r.length; j = i++) {
      var a = r[i], b = r[j];
      if (((a[1] > p[1]) !== (b[1] > p[1])) && (p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0])) c = !c;
    }
    return c;
  }
  function featureCentroid(g) {
    var cs = g.type === "Polygon" ? g.coordinates[0] : (g.type === "MultiPolygon" ? g.coordinates[0][0] : null);
    if (!cs || !cs.length) return null;
    var x = 0, y = 0;
    for (var k = 0; k < cs.length; k++) { x += cs[k][0]; y += cs[k][1]; }
    return [x / cs.length, y / cs.length];
  }
  // v1.0.38: a model can reach beyond its CMS polygon (or have no polygon
  // at all), so each loaded model also registers its REAL ground footprint:
  // every triangle projected onto the ground and rasterised into 2 m cells.
  // A building is hidden when its centroid or any corner lies inside a
  // model polygon OR within FOOT_PAD_M of that footprint.
  var modelFootprints = Object.create(null);       // locId -> { lng, lat, occ }
  var FOOT_CELL_M = 2, FOOT_PAD_M = 4;
  function registerModelFootprint(locId, lng, lat, obj) {
    var occ = Object.create(null), n = 0;
    var inv = 1 / FOOT_CELL_M;
    function mark(x, y) { var k = Math.floor(x * inv) + "," + Math.floor(y * inv); if (!occ[k]) { occ[k] = 1; n++; } }
    var va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
    obj.updateMatrixWorld(true);
    obj.traverse(function (o) {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
      var pos = o.geometry.attributes.position, idx = o.geometry.index;
      var triCount = idx ? idx.count / 3 : pos.count / 3;
      for (var t = 0; t < triCount; t++) {
        var i0 = idx ? idx.getX(3 * t) : 3 * t, i1 = idx ? idx.getX(3 * t + 1) : 3 * t + 1, i2 = idx ? idx.getX(3 * t + 2) : 3 * t + 2;
        va.fromBufferAttribute(pos, i0).applyMatrix4(o.matrixWorld);
        vb.fromBufferAttribute(pos, i1).applyMatrix4(o.matrixWorld);
        vc.fromBufferAttribute(pos, i2).applyMatrix4(o.matrixWorld);
        // glTF x = east, -z = north (see the custom-layer transform below)
        var ax = va.x, ay = -va.z, bx = vb.x, by = -vb.z, cx = vc.x, cy = -vc.z;
        mark(ax, ay); mark(bx, by); mark(cx, cy);
        var den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        if (Math.abs(den) < 1e-6) continue;              // vertical face
        var x0 = Math.floor(Math.min(ax, bx, cx) * inv), x1 = Math.floor(Math.max(ax, bx, cx) * inv);
        var y0 = Math.floor(Math.min(ay, by, cy) * inv), y1 = Math.floor(Math.max(ay, by, cy) * inv);
        for (var gx = x0; gx <= x1; gx++) for (var gy = y0; gy <= y1; gy++) {
          var px = (gx + 0.5) * FOOT_CELL_M, py = (gy + 0.5) * FOOT_CELL_M;
          var w1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den;
          var w2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den;
          if (w1 >= 0 && w2 >= 0 && w1 + w2 <= 1) { var k = gx + "," + gy; if (!occ[k]) { occ[k] = 1; n++; } }
        }
      }
    });
    // Convex hull of the occupied cells: the model's outline on the ground,
    // so base-map buildings BETWEEN the model's blocks (courtyards, gaps
    // between villa rows) are hidden too, not only those under a roof.
    var cpts = Object.keys(occ).map(function (k) { var a = k.split(","); return [(+a[0] + 0.5) * FOOT_CELL_M, (+a[1] + 0.5) * FOOT_CELL_M]; });
    cpts.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    function cross(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
    var lo = [], hi = [];
    for (var ci = 0; ci < cpts.length; ci++) {
      while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], cpts[ci]) <= 0) lo.pop();
      lo.push(cpts[ci]);
    }
    for (var cj = cpts.length - 1; cj >= 0; cj--) {
      while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], cpts[cj]) <= 0) hi.pop();
      hi.push(cpts[cj]);
    }
    lo.pop(); hi.pop();
    var hull = lo.concat(hi);
    modelFootprints[locId] = { lng: lng, lat: lat, occ: occ, hull: hull, cos: Math.cos(lat * Math.PI / 180) };
    console.log("[RSP] model " + locId + " ground footprint: " + n + " cells of " + FOOT_CELL_M + " m, hull " + hull.length + " pts");
    for (var lid in maskedIds) maskedIds[lid].__retest = true;
    applyBuildingMask();
  }
  function underModel(p) {
    var pad = Math.ceil(FOOT_PAD_M / FOOT_CELL_M);
    for (var id in modelFootprints) {
      var fp = modelFootprints[id];
      var x = (p[0] - fp.lng) * 111320 * fp.cos, y = (p[1] - fp.lat) * 111320;
      if (fp.hull && fp.hull.length > 2 && pointInRing([x, y], fp.hull)) return true;
      var gx = Math.floor(x / FOOT_CELL_M), gy = Math.floor(y / FOOT_CELL_M);
      for (var dx = -pad; dx <= pad; dx++) for (var dy = -pad; dy <= pad; dy++) {
        if (fp.occ[(gx + dx) + "," + (gy + dy)]) return true;
      }
    }
    return false;
  }
  function featureCorners(g) {
    if (g.type === "Polygon") return g.coordinates[0] || [];
    if (g.type === "MultiPolygon") return (g.coordinates[0] && g.coordinates[0][0]) || [];
    return [];
  }
  // v1.0.40: the swap must be RE-ASSERTED, not applied once — when it ran
  // before the basemap import finished loading, the import reset
  // show3dObjects to true and our layer stayed at opacity 0 (race seen live:
  // one load swapped, the next did not). Idempotent; called on every mask
  // pass (sourcedata) and on style/import load.
  var OWN_BUILDING_OPACITY = ["interpolate", ["linear"], ["zoom"], 15, 0, 15.5, 1];
  function ensureOwnBuildings() {
    try {
      if (map.getConfigProperty && map.setConfigProperty) {
        var cur = null;
        try { cur = map.getConfigProperty("basemap", "show3dObjects"); } catch (e) { cur = null; }
        if (cur !== false) map.setConfigProperty("basemap", "show3dObjects", false);
      }
      if (map.getLayer("building-extrusion")) {
        var op = map.getPaintProperty("building-extrusion", "fill-extrusion-opacity");
        if (JSON.stringify(op) !== JSON.stringify(OWN_BUILDING_OPACITY)) {
          map.setPaintProperty("building-extrusion", "fill-extrusion-color", "#f3f3f1");
          map.setPaintProperty("building-extrusion", "fill-extrusion-opacity", OWN_BUILDING_OPACITY);
        }
      }
    } catch (e) { console.warn("[RSP] basemap building swap failed", e); }
  }
  if (!window.__rspOwnBuildingsHooked) {
    window.__rspOwnBuildingsHooked = true;
    ["style.load", "style.import.load", "idle"].forEach(function (ev) {
      try { map.on(ev, ensureOwnBuildings); } catch (e) {}
    });
  }
  function applyBuildingMask() {
    ensureOwnBuildings();
    var rings = mapPolygons.features.filter(function (f) {
      return f.properties && f.properties.isModel && f.geometry && f.geometry.type === "Polygon";
    }).map(function (f) { return f.geometry.coordinates[0]; });
    if (!rings.length && !Object.keys(modelFootprints).length) return;
    if (!maskListener) {
      maskListener = true;
      map.on("sourcedata", function (e) {
        if (!e || !e.isSourceLoaded) return;
        clearTimeout(maskTimer); maskTimer = setTimeout(applyBuildingMask, 250);
      });
    }
    var style;
    try { style = map.getStyle(); } catch (e) { return; }
    if (!style || !style.layers) return;
    style.layers.forEach(function (ly) {
      if (!ly.source || !ly["source-layer"]) return;
      // 3D extrusions, plus the flat building outlines (fill/line on the building layer)
      if (!(ly.type === "fill-extrusion" || (ly["source-layer"] === "building" && (ly.type === "fill" || ly.type === "line")))) return;
      if (ly.id.indexOf("rsp-") === 0) return;       // our own layers
      if (!(ly.id in maskedBuildingLayers)) {
        var base = null;
        try { base = map.getFilter(ly.id) || null; } catch (e) { base = null; }
        maskedBuildingLayers[ly.id] = base;          // remember the original
        maskedIds[ly.id] = Object.create(null);
      }
      var seen = maskedIds[ly.id], added = 0, feats = [];
      var force = false; if (seen.__retest) { delete seen.__retest; force = true; }   // new footprint: re-apply
      try { feats = map.querySourceFeatures(ly.source, { sourceLayer: ly["source-layer"] }); } catch (e) { feats = []; }
      for (var k = 0; k < feats.length; k++) {
        var f = feats[k];
        if (f.id == null || seen[f.id]) continue;
        var c = featureCentroid(f.geometry);
        if (!c) continue;
        var pts = [c].concat(featureCorners(f.geometry)), hit = false;
        for (var q = 0; q < pts.length && !hit; q++) {
          for (var r = 0; r < rings.length; r++) { if (pointInRing(pts[q], rings[r])) { hit = true; break; } }
          if (!hit && underModel(pts[q])) hit = true;
        }
        if (hit) { seen[f.id] = true; added++; }
      }
      if (!added && !force) return;                  // nothing new in the loaded tiles
      var ids = Object.keys(seen).map(Number).filter(function (v) { return !isNaN(v); });
      if (!ids.length) return;
      try { map.setFilter(ly.id, combineFilter(maskedBuildingLayers[ly.id], ["!", ["in", ["id"], ["literal", ids]]])); } catch (e) {}
    });
  }
  function combineFilter(base, extra) {
    if (!base) return extra;
    if (base[0] === "all") return base.concat([extra]);
    return ["all", base, extra];
  }

  // ---- Phase 5: 3D glTF model layers ------------------------
  // Each item with geometry-type=model AND a non-empty
  // locationModelUrl gets its own Mapbox custom layer rendering
  // the .glb at the item's lng/lat. Three.js + GLTFLoader are
  // loaded on demand from jsDelivr the first time a model is
  // requested, so pages without any model item pay no cost.
  var modelLayerIds = Object.create(null); // locId -> layerId
  var threeReady = null; // Promise<void>
  function ensureThree() {
    if (threeReady) return threeReady;
    threeReady = new Promise(function (resolve, reject) {
      function inject(src, cb) {
        var s = document.createElement("script");
        s.src = src; s.onload = cb;
        // If a CDN script fails to load, reject so the cached promise
        // is cleared and the next render retries (instead of hanging
        // silently with the model never appearing).
        s.onerror = function () { threeReady = null; reject(new Error("script load failed: " + src)); };
        document.head.appendChild(s);
      }
      // GLTFLoader, then DRACOLoader (Draco-compressed .glb support).
      // Optimized AI models are Draco-encoded to shrink 22 MB → ~300 KB,
      // so the decoder is required to read them.
      function loadDraco() {
        if (window.THREE && window.THREE.DRACOLoader) { resolve(); return; }
        inject("https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/DRACOLoader.js", function () { resolve(); });
      }
      function loadGLTFLoader() {
        if (window.THREE && window.THREE.GLTFLoader) { loadDraco(); return; }
        inject("https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/GLTFLoader.js", loadDraco);
      }
      if (window.THREE) { loadGLTFLoader(); return; }
      inject("https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js", loadGLTFLoader);
    });
    return threeReady;
  }
  // Models only load/show when zoomed in enough to see them clearly.
  // Below this they would be tiny specks (and waste bandwidth loading
  // three.js + the .glb), so we defer loading until the user is close.
  var MODEL_MIN_ZOOM = 14;
  // v1.0.42: models load and draw only near the viewport. Until now,
  // reaching zoom 14 anywhere added a layer for EVERY model on the platform:
  // one custom layer, one WebGL renderer, one Draco decoder pool and nine
  // terrain queries per frame each, plus a repaint every frame. Zooming into
  // Aleppo therefore fetched the Damascus models 300 km away, and the map
  // never went idle (measured 2026-10-29, nothing on screen: 9 .glb files,
  // +26 workers, 0 -> 34 renders per second).
  var MODEL_LOAD_MARGIN_M = 1500; // start loading this far outside the view
  var MODEL_DRAW_MARGIN_M = 150;  // draw / repaint only this close to the view
  var modelSyncBound = false;
  var modelDrawBox = null;        // cached for one frame, shared by all layers
  function viewBoxAround(marginM) {
    var b; try { b = map.getBounds(); } catch (e) { return null; }
    var latMid = (b.getNorth() + b.getSouth()) / 2;
    var dLat = marginM / 111320;
    var dLng = marginM / (111320 * Math.max(0.2, Math.cos(latMid * Math.PI / 180)));
    return { w: b.getWest() - dLng, e: b.getEast() + dLng, s: b.getSouth() - dLat, n: b.getNorth() + dLat };
  }
  // The load margin grows with what the screen shows: 1.5 km at street
  // level, half the view's longer side when zoomed out (~4 km at z14), so a
  // quick drag still finds the model loaded before it enters the screen.
  function modelLoadMargin() {
    var b; try { b = map.getBounds(); } catch (e) { return MODEL_LOAD_MARGIN_M; }
    var latMid = (b.getNorth() + b.getSouth()) / 2;
    var spanM = Math.max((b.getNorth() - b.getSouth()) * 111320,
                         (b.getEast() - b.getWest()) * 111320 * Math.cos(latMid * Math.PI / 180));
    return Math.max(MODEL_LOAD_MARGIN_M, spanM / 2);
  }
  // Is a model of the given radius (m) at lng/lat close enough to be drawn?
  function modelDrawn(lng, lat, radiusM) {
    if (!modelDrawBox) modelDrawBox = viewBoxAround(MODEL_DRAW_MARGIN_M);
    if (!modelDrawBox) return true; // cannot tell: draw, as before
    var dLat = radiusM / 111320;
    var dLng = radiusM / (111320 * Math.max(0.2, Math.cos(lat * Math.PI / 180)));
    return lng + dLng >= modelDrawBox.w && lng - dLng <= modelDrawBox.e &&
           lat + dLat >= modelDrawBox.s && lat - dLat <= modelDrawBox.n;
  }
  // One shared loader: GLTFLoader keeps no per-model state, and a
  // DRACOLoader owns a worker pool plus a wasm decoder, which must exist once.
  var sharedModelLoader = null;
  function getModelLoader() {
    if (sharedModelLoader) return sharedModelLoader;
    var loader = new THREE.GLTFLoader();
    // Attach a Draco decoder so compressed .glb files load.
    if (THREE.DRACOLoader) {
      try {
        var draco = new THREE.DRACOLoader();
        draco.setDecoderPath("https://www.gstatic.com/draco/versioned/decoders/1.5.6/");
        loader.setDRACOLoader(draco);
      } catch (e) { console.warn("[RSP] DRACOLoader setup failed", e); }
    }
    sharedModelLoader = loader;
    return loader;
  }
  function bindModelSync() {
    if (modelSyncBound) return;
    modelSyncBound = true;
    var lastMoveSync = 0;
    map.on("zoomend", syncModelLayers);
    map.on("moveend", syncModelLayers);
    // While flying toward a model, start loading it on the way (throttled).
    map.on("move", function () {
      var now = Date.now();
      if (now - lastMoveSync > 400) { lastMoveSync = now; syncModelLayers(); }
    });
    map.on("render", function () { modelDrawBox = null; });
  }
  // The three.js libraries (~650 KB) are fetched ahead, from zoom 12, once
  // a model lies within 10 km of the view; otherwise the first model a
  // visitor pans toward waits for them and appears late.
  var MODEL_PREFETCH_M = 10000;
  var threePrefetched = false;
  function inBox(box, lng, lat) {
    return lng >= box.w && lng <= box.e && lat >= box.s && lat <= box.n;
  }
  function syncModelLayers() {
    bindModelSync();
    // Defer loading entirely until the user is zoomed in.
    var z = map.getZoom();
    if (z < MODEL_MIN_ZOOM - 2) return;
    var feats = mapLocations.features, box = null, pre = null;
    for (var i = 0; i < feats.length; i++) {
      var p = feats[i].properties;
      if (!p.modelUrl) continue;
      if (modelLayerIds[p.id]) continue; // already added or in progress
      if (!pre) { pre = viewBoxAround(MODEL_PREFETCH_M); if (!pre) return; }
      if (!inBox(pre, p.modelLng, p.modelLat)) continue;
      if (!threePrefetched) {
        threePrefetched = true;
        ensureThree().catch(function () { threePrefetched = false; });
      }
      if (z < MODEL_MIN_ZOOM) continue;
      if (!box) { box = viewBoxAround(modelLoadMargin()); if (!box) return; }
      // Not near the view: leave it unloaded until the visitor gets close.
      if (!inBox(box, p.modelLng, p.modelLat)) continue;
      modelLayerIds[p.id] = "rsp-model-" + p.id; // claim slot to avoid double-add
      addModelLayer(p.id, p.modelLng, p.modelLat, p.modelUrl, p.modelHeightM || 0, p.source, p.modelRotDeg || 0, p.modelScalePct || 100);
    }
  }
  function addModelLayer(locId, lng, lat, modelUrl, targetHeightM, source, rotDeg, scalePct) {
    var srcColor = (SOURCES[source] && SOURCES[source].color) || "#9B5DE5";
    var userYaw = ((rotDeg || 0) * Math.PI) / 180;
    var userScale = (scalePct > 0 ? scalePct : 100) / 100;
    ensureThree().then(function () {
      if (!window.THREE || !window.THREE.GLTFLoader) {
        console.warn("[RSP] THREE / GLTFLoader unavailable.");
        delete modelLayerIds[locId]; // release so a later render retries
        return;
      }
      var modelOrigin = [lng, lat];
      var modelAltitude = 0;
      var modelAsMC = mapboxgl.MercatorCoordinate.fromLngLat(modelOrigin, modelAltitude);
      var modelTransform = {
        translateX: modelAsMC.x,
        translateY: modelAsMC.y,
        translateZ: modelAsMC.z,
        rotateX: Math.PI / 2,
        rotateY: 0,
        rotateZ: 0,
        // glTF in meters; convert to Mercator units at this latitude.
        scale: modelAsMC.meterInMercatorCoordinateUnits()
      };
      var layerId = "rsp-model-" + locId;
      var customLayer = {
        id: layerId,
        type: "custom",
        renderingMode: "3d",
        onAdd: function (map, gl) {
          this.camera = new THREE.Camera();
          this.scene = new THREE.Scene();
          var l1 = new THREE.DirectionalLight(0xffffff); l1.position.set(0, -70, 100).normalize(); this.scene.add(l1);
          var l2 = new THREE.DirectionalLight(0xffffff); l2.position.set(0,  70, 100).normalize(); this.scene.add(l2);
          this.scene.add(new THREE.AmbientLight(0xffffff, 0.4));
          this.map = map;
          var self = this;
          var loader = getModelLoader();
          loader.load(modelUrl, function (gltf) {
            // Auto-fit: many .glb files (especially from trimesh /
            // photogrammetry tools) are normalized into a unit cube
            // and have no real-world scale. If `Model Height (m)`
            // is set on the CMS item, scale the model uniformly so
            // its vertical extent (Y, glTF Y-up) equals that height
            // in meters. Then translate so the base rests on the
            // ground and the model is centered horizontally.
            try {
              var obj = gltf.scene;
              // Apply CMS-controlled yaw FIRST so the bounding box and
              // centering reflect the final orientation.
              obj.rotation.y = userYaw;
              obj.updateMatrixWorld(true);
              var box = new THREE.Box3().setFromObject(obj);
              var size = new THREE.Vector3(); box.getSize(size);
              var center = new THREE.Vector3(); box.getCenter(center);
              // Height drives the real-world size. If the CMS height
              // input is missing/empty (e.g. a broken Designer binding),
              // fall back to a visible default so the model never renders
              // microscopically. Editors fine-tune via Model Scale.
              var effHeightM = targetHeightM > 0 ? targetHeightM : 60;
              if (targetHeightM <= 0) {
                console.warn("[RSP] model " + locId + ": Model Height (m) is empty — " +
                  "using default 60 m. Check the locationModelHeight input binding.");
              }
              var s = 1;
              if (size.y > 0) s = effHeightM / size.y;
              s = s * userScale; // CMS scale multiplier (percent/100)
              obj.scale.set(s, s, s);
              obj.position.x = -center.x * s;
              obj.position.z = -center.z * s;
              // v1.0.32: a model whose geometry extends below y=0 carries a
              // foundation "skirt" (authored to hide the gap on sloping
              // terrain). Its own y=0 is the ground; only skirt-less models
              // (AI exports) are grounded at their bounding-box bottom.
              var hasSkirt = box.min.y < -0.5;
              obj.position.y = hasSkirt ? 0 : -box.min.y * s; // base at ground level
              self.footprintM = { hx: (size.x * s) / 2, hz: (size.z * s) / 2 };
              // Register an invisible click box matching the model's real
              // footprint + height, so it's clickable with NO CMS polygon.
              try {
                var realH = size.y * s;
                pushModelHitBox(locId, lng, lat, (size.x * s) / 2, (size.z * s) / 2, realH > 0 ? realH : effHeightM);
              } catch (e) {}
              try { registerModelFootprint(locId, lng, lat, obj); } catch (e) { console.warn("[RSP] footprint failed for " + locId, e); }
              // v1.0.42: the model now loads when the visitor arrives, so the
              // "terrain on while a model is in view" decision (made at
              // moveend) must be taken again once its hit box exists.
              try { syncTerrain(); } catch (e) {}
              // Recolor the (texture-less) mesh to the source colour so
              // the model reads as part of its category, matching the
              // footprint polygon. Keep a little shading via roughness.
              // v1.0.31: every model wears its source colour, but keeps
              // the authored light/dark relationship between its materials.
              // The brightest material becomes the full source colour; each
              // other material gets the source colour scaled by its own
              // luminance relative to the brightest (e.g. white facade ->
              // teal, dark glass -> dark teal). Single-material models are
              // therefore simply tinted, as before.
              var distinctMats = [];
              obj.traverse(function (o) {
                if (o.isMesh && o.material) {
                  (Array.isArray(o.material) ? o.material : [o.material]).forEach(function (mm) {
                    if (distinctMats.indexOf(mm) === -1) distinctMats.push(mm);
                  });
                }
              });
              function lum(c) { return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; }
              var maxLum = 0;
              distinctMats.forEach(function (mm) { if (mm.color) maxLum = Math.max(maxLum, lum(mm.color)); });
              var base = new THREE.Color(srcColor);
              distinctMats.forEach(function (mm) {
                if (mm.color && mm.color.set) {
                  var k = (distinctMats.length > 1 && maxLum > 0) ? Math.max(0.3, lum(mm.color) / maxLum) : 1;
                  mm.color.set(base).multiplyScalar(k);
                }
                if ("metalness" in mm) mm.metalness = 0.0;
                if ("roughness" in mm) mm.roughness = 0.85;
                mm.needsUpdate = true;
              });
              console.log("[RSP] model " + locId + ": " + distinctMats.length + " material(s) tinted with source colour (shade-preserving)");
              console.log("[RSP] model " + locId + " auto-fit: srcSize=" +
                size.x.toFixed(2) + "x" + size.y.toFixed(2) + "x" + size.z.toFixed(2) +
                ", scale=" + s.toFixed(3) +
                (targetHeightM > 0 ? ", targetH=" + targetHeightM + "m" : ", no target height (default 1u=1m)"));
            } catch (e) {
              console.warn("[RSP] model auto-fit failed for " + locId, e);
            }
            self.scene.add(gltf.scene);
            self._sig = null;           // the next render counts as a change
            self.map.triggerRepaint();  // the map may be idle by now (see render)
          }, undefined, function (err) {
            console.warn("[RSP] Failed to load glTF model for " + locId, err);
          });
          this.renderer = new THREE.WebGLRenderer({
            canvas: map.getCanvas(), context: gl, antialias: true
          });
          this.renderer.autoClear = false;
        },
        render: function (gl, matrix) {
          // Hide the model when zoomed out — it's only meant to be seen
          // up close. Skipping the draw (and triggerRepaint) lets the map
          // go idle, so it costs nothing while far away.
          if (this.map && this.map.getZoom() < MODEL_MIN_ZOOM) return;
          // v1.0.42: a model away from the view costs nothing: no terrain
          // queries, no matrices, no draw, and no forced repaint.
          var drawRadiusM = this.footprintM ? Math.max(this.footprintM.hx, this.footprintM.hz) : 300;
          if (!modelDrawn(modelOrigin[0], modelOrigin[1], drawRadiusM)) return;
          // Terrain elevation: the model origin must sit on the RENDERED
          // terrain surface, not at sea level. Damascus is ~680 m up; a
          // sea-level model would be buried. We re-query EVERY frame (not
          // once) and update the origin, so as terrain tiles refine the
          // model settles to the correct height. Locking on the first
          // value caused inconsistent height (half-buried / floating)
          // because that value came from partly-loaded terrain tiles.
          if (map.queryTerrainElevation) {
            var el = null;
            try { el = map.queryTerrainElevation(modelOrigin, { exaggerated: true }); } catch (e) {}
            // v1.0.32: on sloping ground a model grounded at its origin gets
            // buried on the uphill side. Sample the terrain around the
            // footprint too and ground the model on the HIGHEST point; the
            // authored skirt (if any) covers the downhill gap.
            if (this.footprintM && this.footprintM.hx > 0) {
              var fp = this.footprintM, latR = modelOrigin[1] * Math.PI / 180;
              var dLat = 1 / 111320, dLng = 1 / (111320 * Math.cos(latR));
              var offs = [[1,0],[-1,0],[0,1],[0,-1],[0.7,0.7],[-0.7,0.7],[0.7,-0.7],[-0.7,-0.7]];
              for (var oi = 0; oi < offs.length; oi++) {
                var pt = [modelOrigin[0] + offs[oi][0] * fp.hx * 0.8 * dLng, modelOrigin[1] + offs[oi][1] * fp.hz * 0.8 * dLat];
                var e2 = null;
                try { e2 = map.queryTerrainElevation(pt, { exaggerated: true }); } catch (e) {}
                if (e2 !== null && e2 !== undefined && (el === null || el === undefined || e2 > el)) el = e2;
              }
            }
            // Lift 1 m to avoid z-fighting with the terrain surface.
            var alt = (el !== null && el !== undefined) ? el + 1 : 0;
            var mc = mapboxgl.MercatorCoordinate.fromLngLat(modelOrigin, alt);
            modelTransform.translateX = mc.x;
            modelTransform.translateY = mc.y;
            modelTransform.translateZ = mc.z;
            modelTransform.scale = mc.meterInMercatorCoordinateUnits();
          }
          var rotationX = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1,0,0), modelTransform.rotateX);
          var rotationY = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(0,1,0), modelTransform.rotateY);
          var rotationZ = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(0,0,1), modelTransform.rotateZ);
          var m = new THREE.Matrix4().fromArray(matrix);
          var l = new THREE.Matrix4()
            .makeTranslation(modelTransform.translateX, modelTransform.translateY, modelTransform.translateZ)
            .scale(new THREE.Vector3(modelTransform.scale, -modelTransform.scale, modelTransform.scale))
            .multiply(rotationX).multiply(rotationY).multiply(rotationZ);
          this.camera.projectionMatrix = m.multiply(l);
          this.renderer.resetState();
          this.renderer.render(this.scene, this.camera);
          // v1.0.42: keep repainting while the camera or the terrain height
          // still changes, plus ~0.75 s to settle. A still view then lets the
          // map idle instead of redrawing at 60 fps forever. Anything that
          // changes the picture later (tiles arriving, a move) renders the map
          // by itself, and the first changed frame restarts the count.
          var changed = !this._sig || Math.abs(this._sigZ - modelTransform.translateZ) > 1e-12;
          if (!changed) {
            for (var si = 0; si < 16; si++) { if (Math.abs(this._sig[si] - matrix[si]) > 1e-9) { changed = true; break; } }
          }
          if (changed) { this._sig = Array.prototype.slice.call(matrix); this._sigZ = modelTransform.translateZ; this._still = 0; }
          if (changed || this._still++ < 45) this.map.triggerRepaint();
        }
      };
      try { map.addLayer(customLayer); }
      catch (e) {
        console.warn("[RSP] Could not add model layer for " + locId, e);
        delete modelLayerIds[locId]; // release so a later render retries
      }
    }).catch(function (err) {
      // ensureThree() rejected (CDN script failed). Release the slot
      // so the next render re-attempts loading three.js + the model.
      console.warn("[RSP] model deps failed to load for " + locId + ", will retry:", err && err.message);
      delete modelLayerIds[locId];
    });
  }

  // Click + hover handlers on the rendered layers.
  // Layer-bound listeners live on the map, not on the style, so they
  // survive a style swap. Attaching them again on every style.load
  // (satellite and back) made each click fire twice. Once is enough.
  var layerHandlersAttached = false;
  function attachLayerHandlers() {
    if (layerHandlersAttached) return;
    layerHandlersAttached = true;
    if (CAN_HOVER) {
      ["rsp-points", "rsp-points-centroid"].forEach(function (lid) {
        map.on("mousemove", lid, function (e) {
          var f = e.features && e.features[0];
          if (f) showHover(f.geometry.coordinates, hoverItemHtml(f.properties));
        });
        map.on("mouseleave", lid, hideHover);
      });
      map.on("mousemove", "rsp-clusters", function (e) {
        var f = e.features && e.features[0];
        if (f) showHover(f.geometry.coordinates, hoverClusterHtml(f.properties));
      });
      map.on("mouseleave", "rsp-clusters", hideHover);
      map.on("mousemove", "rsp-polygons-fill", function (e) {
        var f = e.features && e.features[0];
        if (f) showHover(e.lngLat, hoverItemHtml(f.properties));
      });
      map.on("mouseleave", "rsp-polygons-fill", hideHover);
      map.on("movestart", hideHover);
      map.on("click", hideHover);
    }
    // Click on cluster: zoom in.
    map.on("click", "rsp-clusters", function (e) {
      var features = map.queryRenderedFeatures(e.point, { layers: ["rsp-clusters"] });
      if (!features.length) return;
      var clusterId = features[0].properties.cluster_id;
      var src = map.getSource(SOURCE_ID);
      src.getClusterExpansionZoom(clusterId, function (err, zoom) {
        if (err) return;
        stopRotation();
        map.easeTo({ center: features[0].geometry.coordinates, zoom: zoom });
      });
    });

    // Click on single point: fly + open sidebar (both layers).
    // On phones the card covers the lower half of the screen, so every
    // path that opens a card lifts the target above it.
    function cardOffset() {
      return (window.innerWidth && window.innerWidth < 768)
        ? [0, -Math.round(window.innerHeight * 0.24)]
        : [0, 0];
    }
    function handlePointClick(e) {
      var f = e.features && e.features[0];
      if (!f) return;
      var coords = f.geometry.coordinates.slice();
      var locId = f.properties.id;
      stopRotation();
      // On phones the card covers the lower half of the screen, so the
      // point the visitor just tapped would fly straight underneath it.
      map.flyTo({ center: coords, zoom: Math.max(map.getZoom(), 12), speed: 0.7, curve: 1, offset: cardOffset() });
      openSidebarFor(locId);
    }
    map.on("click", "rsp-points", handlePointClick);
    map.on("click", "rsp-points-centroid", handlePointClick);

    // Cursor styling
    map.on("mouseenter", "rsp-clusters", function () { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", "rsp-clusters", function () { map.getCanvas().style.cursor = ""; });
    map.on("mouseenter", "rsp-points", function () { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", "rsp-points", function () { map.getCanvas().style.cursor = ""; });
    map.on("mouseenter", "rsp-points-centroid", function () { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", "rsp-points-centroid", function () { map.getCanvas().style.cursor = ""; });

    // Click on a glTF model (via its invisible extrusion hit volume).
    map.on("click", "rsp-model-hits", function (e) {
      var f = e.features && e.features[0];
      if (!f) return;
      stopRotation();
      openSidebarFor(f.properties.id);
    });
    map.on("mouseenter", "rsp-model-hits", function () { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", "rsp-model-hits", function () { map.getCanvas().style.cursor = ""; });

    // ---- Polygon click + hover -----------------------------
    var hoveredPolyId = null;

    map.on("click", "rsp-polygons-fill", function (e) {
      var f = e.features && e.features[0];
      if (!f) return;
      var locId = f.properties.id;
      stopRotation();
      // Center on polygon centroid for context.
      var c = polygonCentroid(f.geometry);
      if (c) map.flyTo({ center: c, zoom: Math.max(map.getZoom(), POLYGON_MIN_ZOOM + 1), speed: 0.7, curve: 1, offset: cardOffset() });
      openSidebarFor(locId);
    });

    map.on("mouseenter", "rsp-polygons-fill", function () { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", "rsp-polygons-fill", function () {
      map.getCanvas().style.cursor = "";
      if (hoveredPolyId !== null) {
        map.setFeatureState({ source: POLY_SOURCE_ID, id: hoveredPolyId }, { hover: false });
        hoveredPolyId = null;
      }
    });
    map.on("mousemove", "rsp-polygons-fill", function (e) {
      var f = e.features && e.features[0];
      if (!f) return;
      if (hoveredPolyId !== null && hoveredPolyId !== f.id) {
        map.setFeatureState({ source: POLY_SOURCE_ID, id: hoveredPolyId }, { hover: false });
      }
      hoveredPolyId = f.id;
      if (hoveredPolyId !== null) {
        map.setFeatureState({ source: POLY_SOURCE_ID, id: hoveredPolyId }, { hover: true });
      }
    });
  }

  // Convenience kept for compatibility with previous code paths.
  function addAllMarkers() { syncSourceData(); }
  function clearAllMarkers() { /* no-op now: layers persist across renders */ }
  var markersInitialized = true;

  // ---- Geocoder (search box) -------------------------------
  // Dynamically loads Mapbox Geocoder plugin and mounts it on
  // the map. Biased to Syria + neighbours. Localised placeholder.
  var geocoderMounted = false;
  function loadGeocoder() {
    if (geocoderMounted) return;
    if (typeof MapboxGeocoder !== "undefined") {
      mountGeocoder();
      return;
    }
    // Inject CSS
    if (!document.querySelector('link[data-rsp="geocoder-css"]')) {
      var link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "https://api.mapbox.com/mapbox-gl-js/plugins/mapbox-gl-geocoder/v5.0.0/mapbox-gl-geocoder.css";
      link.setAttribute("data-rsp", "geocoder-css");
      document.head.appendChild(link);
    }
    // Inject JS
    var s = document.createElement("script");
    s.src = "https://api.mapbox.com/mapbox-gl-js/plugins/mapbox-gl-geocoder/v5.0.0/mapbox-gl-geocoder.min.js";
    s.onload = mountGeocoder;
    s.onerror = function () { console.warn("[RSP] Geocoder script failed to load"); };
    document.head.appendChild(s);
  }

  // Local geocoder: searches the items currently on the map by
  // their slug or by their human-readable name extracted from
  // the sidebar card. Returns top matches as Mapbox-Geocoder
  // result objects so they appear above remote suggestions.
  // Arabic typing varies (أ/إ/ا, ة/ه, ى/ي, harakat, tatweel) and a
  // visitor searching "النصر" must still find "بوليفارد النصر".
  function normText(s) {
    return (s == null ? "" : String(s)).toLowerCase()
      .replace(/[ً-ْـ]/g, "")   // harakat + tatweel
      .replace(/[آأإٱ]/g, "ا") // alef forms
      .replace(/ة/g, "ه")            // ta marbuta -> ha
      .replace(/ى/g, "ي")            // alef maqsura -> ya
      .replace(/[​-‏]/g, "")         // zero-width marks
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Title of an item as its card shows it; null when the card is not
  // in the DOM yet.
  function itemTitle(locId) {
    if (!locId) return null;
    var card = document.querySelector('.locations-map_item[data-loc-id="' + (window.CSS && CSS.escape ? CSS.escape(locId) : locId) + '"]');
    if (!card) return null;
    // `.card_heading.mobile` holds the GOVERNORATE badge, not the
    // title — reading it made every result read "حمص" and made the
    // Arabic name unsearchable (measured 2026-09-19).
    var heading = card.querySelector(".card_heading:not(.mobile)")
      || card.querySelector(".locations-map_name .text-block")
      || card.querySelector(".text-block");
    var txt = heading && heading.textContent.trim();
    return txt ? txt.slice(0, 80) : null;
  }

  function localGeocoder(query) {
    var q = normText(query);
    if (q.length < 2) return [];
    var results = [];
    var seen = {};
    var feats = mapLocations.features;
    // Our own items take the suggestion slots first; the list shows
    // five, so returning more than five keeps places out whenever we
    // have matches of our own.
    for (var i = 0; i < feats.length && results.length < 8; i++) {
      var f = feats[i];
      var locId = f.properties.id || "";
      // Try to extract a name from the matching sidebar item.
      var slug = locId.toLowerCase();
      var name = itemTitle(locId) || locId.replace(/-/g, " ");
      var hay = normText(slug + " " + name);
      if (hay.indexOf(q) === -1) continue;
      if (seen[locId]) continue;
      seen[locId] = true;
      results.push({
        type: "Feature",
        place_name: name + "  ·  " + (sourceLabel(f.properties.source) || ""),
        place_type: ["rsp"],
        properties: { rsp_id: locId },
        text: name,
        center: f.geometry.coordinates,
        geometry: f.geometry
      });
    }
    return results;
  }

  function mountGeocoder() {
    if (geocoderMounted) return;
    if (typeof MapboxGeocoder === "undefined") return;
    try {
      var geocoder = new MapboxGeocoder({
        accessToken: cfg.mapboxToken,
        mapboxgl: mapboxgl,
        placeholder: LOCALE === "ar" ? "ابحث (نقاط أو أماكن)..." : "Search (markers or places)...",
        // Places come from Syria only (Maher, 2026-09-20): anything
        // outside Syria may appear ONLY when it is our own data —
        // localGeocoder is not bound by this list, so a company or
        // project abroad still shows.
        countries: "sy",
        // v1.0.35: every keystroke past minLength is a billed Mapbox
        // Geocoding request; two letters rarely name a place anyway.
        minLength: 3,
        language: LOCALE,
        marker: false,
        zoom: 13,
        flyTo: { speed: 1.5, curve: 1 },
        localGeocoder: localGeocoder
      });
      // When the user picks a local result, also open the sidebar.
      geocoder.on("result", function (e) {
        pendingLinkId = null;
        var rspId = e.result && e.result.properties && e.result.properties.rsp_id;
        if (rspId) {
          openSidebarFor(rspId);
        }
      });
      // Search box stays in the top-right corner in both locales.
      map.addControl(geocoder, "top-right");
      var box = document.querySelector(".mapboxgl-ctrl-geocoder");
      if (box) {
        box.style.maxWidth = "320px";
        box.style.minWidth = "240px";
        if (window.innerWidth < 768) box.style.maxWidth = "calc(100vw - 24px)";
      }
      geocoderMounted = true;
      console.log("[RSP] Geocoder mounted (with local marker search)");
    } catch (e) {
      console.warn("[RSP] Geocoder mount failed:", e && e.message);
    }
  }

  // ---- Sidebar binding (stable id-based) --------------------
  // The visible state is driven entirely by `is--show` on the
  // `.locations-map_item`. (The wrapper's own styling class is
  // the confusingly-named `is---hidden`, three dashes, which is
  // always present; adding `is--show` to the wrapper is a no-op
  // but kept for backward compatibility.)
  //
  // Robustness: a slug can appear on more than one DOM node when
  // Finsweet keeps paginated copies. querySelector returns the
  // first, which may be an unrendered 0x0 copy — that produced
  // an empty card in Arabic. We therefore show EVERY node that
  // matches the slug; only the rendered one has size.
  // The one card the USER opened (marker click / deep link). Cleanup
  // sweeps strip `is--show` from every other item — some collection
  // templates ship items with `is--show` baked in from the Designer,
  // and every late Finsweet batch re-introduces them.
  var currentOpenId = null;
  var pendingLinkId = null; // ?id= from the URL, until its item arrives

  function openSidebarFor(locId) {
    currentOpenId = locId;
    pendingLinkId = null;
    jq(".locations-map_wrapper").addClass("is--show");
    var allItems = document.querySelectorAll(".locations-map_item");
    for (var i = 0; i < allItems.length; i++) allItems[i].classList.remove("is--show");
    var safe = (window.CSS && CSS.escape) ? CSS.escape(locId) : locId.replace(/"/g, '\\"');
    var matches = document.querySelectorAll('.locations-map_item[data-loc-id="' + safe + '"]');
    if (!matches.length) {
      console.warn("[RSP] No sidebar item for id:", locId);
    } else {
      for (var m = 0; m < matches.length; m++) matches[m].classList.add("is--show");
    }
    // Reflect in URL so the link can be shared.
    if (typeof writeUrlState === "function") writeUrlState({ id: locId });
  }

  // ---- Filter toggles ---------------------------------------
  // Backwards-compatible #1cms..#9cms wired by source order.
  // Order respects natural list discovery sequence.
  var sourceOrder = []; // populated after discovery
  var boundButtons = Object.create(null); // src -> true once bound

  function bindFilterButtons() {
    sourceOrder.forEach(function (src, idx) {
      if (boundButtons[src]) return;
      var rawId = (idx + 1) + "cms"; // id like "1cms" — NOT valid as CSS selector
      var raw = document.getElementById(rawId);
      if (!raw) return; // button not present in this page
      // Hide buttons for sources flagged not-yet-public (e.g., orgs)
      if (SOURCES[src] && SOURCES[src].hidden) {
        raw.style.display = "none";
        visibility[src] = false; // also force-hide on the map
        boundButtons[src] = true;
        return;
      }
      raw.setAttribute("data-rsp-src", src);
      raw.setAttribute("title", sourceLabel(src));
      // Click via jQuery (works with digit-leading IDs); fall back to vanilla.
      var $btn = jq("#" + rawId);
      if ($btn && $btn.on) {
        $btn.on("click", function () { toggleSource(src); });
      } else {
        raw.addEventListener("click", function () { toggleSource(src); });
      }
      raw.classList.add("is--active");
      boundButtons[src] = true;
    });
  }

  function toggleSource(src) {
    visibility[src] = !visibility[src];
    syncSourceData(); // re-render with the visible subset, re-clusters
    var idx = sourceOrder.indexOf(src);
    if (idx >= 0) {
      var raw = document.getElementById((idx + 1) + "cms");
      if (raw) {
        if (visibility[src]) raw.classList.add("is--active");
        else raw.classList.remove("is--active");
      }
    }
  }

  // ---- Misc UI bindings -------------------------------------
  // Close-card handling via event delegation on document.
  // Some collection templates (projects, locations) give the
  // close button only `id="closeWindow"` and omit the
  // `.close-block` class, so a class-only binding missed them.
  // Delegation also covers cards injected later by Finsweet.
  function closeSidebar() {
    currentOpenId = null;
    pendingLinkId = null;
    jq(".locations-map_wrapper").removeClass("is--show");
    jq(".locations-map_item").removeClass("is--show");
    stopRotation();
    if (typeof writeUrlState === "function") writeUrlState({ id: null });
  }
  document.addEventListener("click", function (ev) {
    var el = ev.target;
    while (el && el !== document) {
      if ((el.classList && el.classList.contains("close-block")) ||
          el.id === "closeWindow") {
        closeSidebar();
        return;
      }
      el = el.parentNode;
    }
  }, true);

  // Map control buttons (Home / Satellite / Zoom / Next).
  // Bound via event delegation on document — the previous
  // one-shot jq("#id").on(...) bindings missed entirely in the
  // Arabic locale because the buttons were not yet in the DOM
  // at boot time. Delegation is immune to timing and to Webflow
  // re-rendering the elements.
  function actionHome() {
    stopRotation();
    map.flyTo({
      center: originalSettings.center, zoom: originalSettings.zoom,
      pitch: originalSettings.pitch, bearing: originalSettings.bearing,
      speed: 2.5, curve: 1
    });
    closeSidebar();
  }
  function actionZoom() {
    stopRotation();
    map.flyTo({ zoom: 17, pitch: 60, speed: 1.5, curve: 1 });
    map.once("moveend", startRotation);
  }
  function actionNext() {
    var visible = mapLocations.features.filter(function (f) {
      return visibility[f.properties.source];
    });
    if (visible.length === 0) {
      console.log("[RSP] No visible markers.");
      return;
    }
    var pick = visible[Math.floor(Math.random() * visible.length)];
    stopRotation();
    map.flyTo({
      center: pick.geometry.coordinates,
      zoom: 17, pitch: 60, speed: 1.0, curve: 1
    });
    map.once("moveend", startRotation);
    openSidebarFor(pick.properties.id);
  }
  // #mapmode (satellite toggle) is wired here too so all four
  // control buttons follow the same robust pattern.
  document.addEventListener("click", function (ev) {
    var el = ev.target;
    while (el && el !== document) {
      var id = el.id;
      if (id === "RestMap") { actionHome(); return; }
      if (id === "mapmode") { ev.preventDefault(); toggleMapMode(); return; }
      if (id === "maplabels") { ev.preventDefault(); toggleLabels(); return; }
      if (id === "Zoom")    { actionZoom(); return; }
      if (id === "Next")    { actionNext(); return; }
      el = el.parentNode;
    }
  }, true);

  // Strip stray `is--show` from every card EXCEPT the one the user
  // opened. Root cause: some Designer collection-item templates ship
  // with `is--show` baked into the item class, so 100+ cards arrive
  // "open" — and every late Finsweet batch re-introduces more. This
  // sweep runs at boot, on timers, AND on every render (each Finsweet
  // batch triggers a render), so late arrivals are cleaned too. The
  // currentOpenId guard keeps the user's open card (incl. deep links).
  function stripStrayShownCards() {
    var items = document.querySelectorAll(".locations-map_item.is--show");
    for (var j = 0; j < items.length; j++) {
      // Keep ONLY the user-opened card. Items with no data-loc-id can
      // never be the open card (opening requires an id match) — without
      // this guard, id=null items matched currentOpenId=null (null !==
      // null is false) and 70 no-coordinate items survived every sweep.
      var id = items[j].getAttribute("data-loc-id");
      if (!currentOpenId || id !== currentOpenId) {
        items[j].classList.remove("is--show");
      }
    }
  }
  stripStrayShownCards();
  setTimeout(stripStrayShownCards, 600);
  setTimeout(stripStrayShownCards, 1800);

  // The sidebar card width comes from the (confusingly named)
  // `is---hidden` class on `.locations-map_wrapper`, which sets
  // `width: 20em`. The PROJECTS collection wrapper was published
  // without that class, so every projects card collapsed to 0x0
  // (empty card, unclickable close button) in both locales.
  // Guarantee the class on every wrapper so all 8 collections
  // render their cards identically, regardless of Designer state.
  function ensureSidebarWrapperClass() {
    var wrap = document.querySelectorAll(".locations-map_wrapper");
    for (var i = 0; i < wrap.length; i++) {
      if (!wrap[i].classList.contains("is---hidden")) {
        wrap[i].classList.add("is---hidden");
      }
    }
  }
  ensureSidebarWrapperClass();
  setTimeout(ensureSidebarWrapperClass, 600);
  setTimeout(ensureSidebarWrapperClass, 1800);

  // ---- Render pipeline --------------------------------------
  // Two-phase strategy:
  //  1) Initial render once any items have arrived (fast feedback for
  //     the user; ~300-800ms typically once Finsweet's first batch
  //     appears).
  //  2) Continuous render: a long-lived MutationObserver re-discovers
  //     and renders any items that arrive afterwards. This handles
  //     Finsweet's late paginated batches without losing markers.
  //
  // Both phases share `processedIds` and `renderedIds` so duplicates
  // are skipped automatically.

  var initialRenderDone = false;

  function renderNow() {
    var encounters = discoverAndProcess();
    encounters.forEach(function (e) {
      if (e.source && sourceOrder.indexOf(e.source) < 0) sourceOrder.push(e.source);
    });
    // Every render (incl. each late Finsweet batch): clean the stray
    // baked-in `is--show` cards, and re-assert the preloader is gone
    // (a Webflow interaction can re-show it after our one-shot hide).
    stripStrayShownCards();
    hidePreloader();
    // Source/layers may not be addable yet (style still loading).
    // ensureSourceWithRetry keeps trying until it succeeds, then
    // pushes data. If already added, just push the new data.
    if (sourceAdded) syncSourceData();
    else ensureSourceWithRetry();
    bindFilterButtons();
    if (!initialRenderDone) {
      hideNextButton();
      injectMapStyles();
      // Legend removed in v1.0.8 — source names already visible inside the filter buttons.
      // buildLegend();
      // Belt-and-suspenders: forcibly remove any legend left behind by a cached older build.
      var __oldLegend = document.getElementById("rsp-legend");
      if (__oldLegend && __oldLegend.parentNode) __oldLegend.parentNode.removeChild(__oldLegend);
      loadGeocoder();
      restoreFromUrl();
      initialRenderDone = true;
    }
    openLinkedItem();
  }

  // ---- URL state (deep links) -------------------------------
  // Reads ?id, ?center, ?zoom from the URL on first render and
  // applies them. After every fly/click on a marker, replaces the
  // URL so the page is shareable. Uses replaceState (not push)
  // so the browser back button still navigates pages, not pins.
  function readUrlState() {
    try {
      var p = new URLSearchParams(location.search);
      var st = {};
      if (p.has("id")) st.id = p.get("id");
      if (p.has("zoom")) st.zoom = parseFloat(p.get("zoom"));
      if (p.has("center")) {
        var parts = (p.get("center") || "").split(",").map(parseFloat);
        if (parts.length === 2 && !parts.some(isNaN)) st.center = parts;
      }
      if (p.has("source")) st.source = p.get("source");
      return st;
    } catch (e) { return {}; }
  }
  function writeUrlState(state) {
    try {
      var p = new URLSearchParams(location.search);
      Object.keys(state || {}).forEach(function (k) {
        var v = state[k];
        if (v === null || v === undefined || v === "") p.delete(k);
        else if (Array.isArray(v)) p.set(k, v.map(function (n) { return n.toFixed(4); }).join(","));
        else p.set(k, String(v));
      });
      var qs = p.toString();
      var newUrl = location.pathname + (qs ? "?" + qs : "") + location.hash;
      history.replaceState(null, "", newUrl);
    } catch (e) {}
  }
  function restoreFromUrl() {
    var st = readUrlState();
    if (st.center && !isNaN(st.zoom)) {
      map.flyTo({ center: st.center, zoom: st.zoom, speed: 1.5, curve: 1 });
    } else if (st.center) {
      map.flyTo({ center: st.center, speed: 1.5, curve: 1 });
    }
    if (st.id) pendingLinkId = st.id;
  }
  // v1.0.43: the linked item may arrive in any Finsweet batch, not only
  // the first one, so every render looks for it until it is found. The
  // visitor moving the map, opening another card or closing one ends the
  // search: the link must not pull the map away from them later.
  function openLinkedItem() {
    if (!pendingLinkId) return;
    var f = mapLocations.features.find(function (ff) { return ff.properties.id === pendingLinkId; });
    if (f) {
      // Wait briefly for the feature to be in source, then fly to it.
      setTimeout(function () {
        if (pendingLinkId !== f.properties.id) return;
        map.flyTo({ center: f.geometry.coordinates, zoom: Math.max(map.getZoom(), 13), speed: 1.5, curve: 1,
          offset: (window.innerWidth && window.innerWidth < 768) ? [0, -Math.round(window.innerHeight * 0.24)] : [0, 0] });
        openSidebarFor(f.properties.id);
      }, 500);
    }
  }
  map.on("movestart", function (e) {
    if (e.originalEvent) pendingLinkId = null;
  });
  // Update the URL on every map move so users can copy a link
  // representing exactly what they see. Throttled to moveend.
  map.on("moveend", function () {
    if (!initialRenderDone) return;
    var c = map.getCenter();
    writeUrlState({
      center: [c.lng, c.lat],
      zoom: +map.getZoom().toFixed(2)
    });
  });

  // Hide the "Next" random-marker button (#Next).
  function hideNextButton() {
    var btn = document.getElementById("Next");
    if (btn) btn.style.setProperty("display", "none", "important");
  }

  // ---- Floating legend --------------------------------------
  // Auto-built from active sources. RTL/LTR aware via LOCALE.
  // Toggleable by clicking the title bar.
  function buildLegend() {
    if (document.getElementById("rsp-legend")) return;
    var rtl = LOCALE === "ar";
    var isMobile = window.innerWidth < 768;
    var box = document.createElement("div");
    box.id = "rsp-legend";
    box.dir = rtl ? "rtl" : "ltr";
    box.style.cssText =
      "position:absolute;" +
      // On mobile, anchor to the top corner to avoid overlapping
      // the bottom controls. On desktop, sit at the bottom.
      (isMobile
        ? "top:78px;" + (rtl ? "left" : "right") + ":12px;"
        : "bottom:18px;" + (rtl ? "left" : "right") + ":18px;") +
      "background:rgba(255,255,255,0.96);backdrop-filter:blur(6px);" +
      "border-radius:12px;padding:10px 14px;font-family:inherit;" +
      "box-shadow:0 4px 14px rgba(0,0,0,0.18);z-index:10;" +
      "min-width:" + (isMobile ? "120px" : "160px") + ";" +
      "max-width:" + (isMobile ? "180px" : "240px") + ";" +
      "font-size:" + (isMobile ? "12px" : "13px") + ";color:#1a2329;";
    var head = document.createElement("div");
    head.style.cssText = "display:flex;justify-content:space-between;align-items:center;cursor:pointer;font-weight:600;margin-bottom:8px;color:#2E5077;";
    head.innerHTML = "<span>" + t("legendTitle") + "</span><span style='font-size:11px;color:#888;font-weight:400' id='rsp-legend-toggle'>" + t("legendHide") + "</span>";
    box.appendChild(head);
    var body = document.createElement("div");
    body.id = "rsp-legend-body";
    Object.keys(SOURCES).forEach(function (src) {
      var meta = SOURCES[src];
      if (meta.hidden) return; // skip sources flagged as not-yet-public
      var row = document.createElement("div");
      row.style.cssText = "display:flex;align-items:center;gap:8px;padding:3px 0;font-size:12px;";
      row.innerHTML =
        '<span style="width:11px;height:11px;border-radius:50%;background:' + meta.color + ';border:2px solid white;box-shadow:0 0 0 1px rgba(0,0,0,0.15);flex-shrink:0;"></span>' +
        '<span>' + sourceLabel(src) + '</span>';
      body.appendChild(row);
    });
    box.appendChild(body);

    head.addEventListener("click", function () {
      var hidden = body.style.display === "none";
      body.style.display = hidden ? "" : "none";
      document.getElementById("rsp-legend-toggle").textContent = hidden ? t("legendHide") : t("legendShow");
    });

    // Auto-collapse on mobile so it doesn't dominate the viewport.
    if (isMobile) {
      body.style.display = "none";
      document.getElementById("rsp-legend-toggle").textContent = t("legendShow");
    }

    // Mount inside the map container so it sits over the canvas.
    var host = document.getElementById("map");
    if (host) {
      // Ensure host can host absolute children
      if (getComputedStyle(host).position === "static") host.style.position = "relative";
      host.appendChild(box);
    } else {
      document.body.appendChild(box);
    }
  }

  // Inject a stylesheet that:
  //  - tints each filter button with its source color (active state)
  //  - dims the inactive state
  //  - styles the popup neatly
  // Idempotent: skips if already injected.
  var stylesInjected = false;
  function injectMapStyles() {
    if (stylesInjected) return;
    stylesInjected = true;

    var css = [
      // Filter buttons baseline (when not active = greyed out)
      ".cms_button:not(.is--active),[id$=\"cms\"]:not(.is--active){opacity:0.45;filter:grayscale(0.6);transition:opacity 0.2s,filter 0.2s,box-shadow 0.2s;}",
      ".cms_button.is--active,[id$=\"cms\"].is--active{opacity:1;filter:none;}",

      // Sidebar visibility — single source of truth via :has().
      // A wrapper is shown ONLY when it actually contains a visible
      // card (`.locations-map_item.is--show`). This fixes two bugs at
      // once: (1) cards appearing on page load before any marker is
      // clicked, and (2) the Webflow rule `:lang(ar){display:none}`
      // that hid the card entirely in Arabic. Locale-agnostic.
      ".locations-map_wrapper:has(.locations-map_item.is--show){display:block !important;width:20em !important;}",
      ".locations-map_wrapper:not(:has(.locations-map_item.is--show)){display:none !important;}",
      ".locations-map_wrapper .locations-map_item.is--show{width:20em !important;}",

      // Active state coloured ring per source. Border + soft glow.
      // Uses data-rsp-src to be order-independent.
    ];
    Object.keys(SOURCES).forEach(function (src) {
      var c = SOURCES[src].color;
      css.push(
        "[data-rsp-src=\"" + src + "\"].is--active{" +
          "box-shadow:0 0 0 2px " + c + ", 0 0 0 4px " + c + "33;" +
          "border-radius:10px;" +
        "}"
      );
      // Coloured dot indicator next to the button (small bottom strip).
      // White ring around the dot so dark source colors (e.g. navy for
      // projects) stay visible against dark button backgrounds.
      css.push(
        "[data-rsp-src=\"" + src + "\"]{position:relative;}" +
        "[data-rsp-src=\"" + src + "\"]::after{" +
          "content:\"\";position:absolute;left:50%;bottom:-7px;transform:translateX(-50%);" +
          "width:8px;height:8px;border-radius:50%;background:" + c + ";" +
          "box-shadow:0 0 0 2px #fff, 0 0 0 3px rgba(0,0,0,0.18);" +
        "}"
      );
    });

    // Marker hover lift on z-index
    css.push(".custom-marker:hover{z-index:10;}");

    // Hide Webflow's native pagination controls inside the
    // collection lists. Finsweet List Load handles pagination
    // automatically; the visible "Next" / "Previous" / page
    // count UI is required for Finsweet to detect pagination
    // but should not be shown to end users.
    css.push(".w-dyn-list .w-pagination-wrapper,.w-dyn-list .w-pagination-next,.w-dyn-list .w-pagination-previous,.w-dyn-list .w-page-count{display:none !important;}");

    // Hide the "Powered by Mapbox" link inside the Geocoder results panel.
    // The main map still carries the required Mapbox attribution control.
    css.push(".mapboxgl-ctrl-geocoder--powered-by{display:none !important;}");

    // v1.0.35: place-names button pressed state, and the hover preview.
    css.push("#maplabels.rsp-on{background-color:#4DA1A9 !important;}");
    css.push(".rsp-hover{pointer-events:none;}" +
      ".rsp-hover .mapboxgl-popup-content{padding:8px 11px;border-radius:10px;box-shadow:0 4px 14px rgba(0,0,0,.18);font-family:inherit;}" +
      ".rsp-hover-t{font-weight:600;color:#2E5077;font-size:13px;line-height:1.35;}" +
      ".rsp-hover-c{display:flex;align-items:center;gap:6px;margin-top:3px;font-size:12px;color:#5A7492;}" +
      ".rsp-hover-dot{width:8px;height:8px;border-radius:50%;flex:none;}" +
      ".rsp-hover-n{margin-inline-start:auto;padding-inline-start:10px;color:#2E5077;}");

    var styleEl = document.createElement("style");
    styleEl.setAttribute("data-rsp", "map-styles");
    styleEl.textContent = css.join("\n");
    document.head.appendChild(styleEl);
  }

  // The Webflow page has a preloader overlay that fades out on
  // `window.load`. Finsweet's paginated XHRs delay that event,
  // sometimes indefinitely on slow networks. Hide it ourselves
  // once the first batch of markers is on screen.
  //
  // A Webflow interaction was observed RE-SHOWING the preloader
  // (inline `display:flex`) after our one-shot hide, leaving users
  // stuck on the loading screen. So besides the inline fade, we
  // inject a stylesheet kill rule — `!important` in a stylesheet
  // beats inline styles, so nothing can bring the overlay back.
  var preloaderKilled = false;
  function hidePreloader() {
    var pres = document.querySelectorAll(".preloader");
    for (var i = 0; i < pres.length; i++) {
      pres[i].style.transition = "opacity 0.4s";
      pres[i].style.opacity = "0";
      pres[i].style.pointerEvents = "none";
    }
    if (!preloaderKilled) {
      preloaderKilled = true;
      setTimeout(function () {
        if (document.getElementById("rsp-preloader-kill")) return;
        var st = document.createElement("style");
        st.id = "rsp-preloader-kill";
        st.textContent = ".preloader{display:none !important;opacity:0 !important;pointer-events:none !important;}";
        document.head.appendChild(st);
      }, 600);
    }
  }

  // ---- In-map loading indicator -----------------------------
  // The Mapbox style + cluster layers can take 10-18s to become
  // ready on a cold load. The Webflow preloader hides as soon as
  // the DOM items are discovered, which leaves the user staring
  // at an empty map. This small pill stays until the cluster
  // source actually has features, then fades out.
  var mapLoaderHidden = false;
  function showMapLoader() {
    if (document.getElementById("rsp-map-loading")) return;
    var host = document.getElementById("map");
    if (!host) return;
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    var pill = document.createElement("div");
    pill.id = "rsp-map-loading";
    pill.setAttribute("dir", LOCALE === "ar" ? "rtl" : "ltr");
    pill.innerHTML =
      '<span class="rsp-ml-spin"></span>' +
      '<span>' + (LOCALE === "ar" ? "جارٍ تحميل المواقع..." : "Loading locations...") + '</span>';
    pill.style.cssText =
      "position:absolute;top:18px;left:50%;transform:translateX(-50%);" +
      "z-index:30;display:flex;align-items:center;gap:8px;" +
      "background:rgba(46,80,119,0.92);color:#fff;font-size:13px;" +
      "font-family:inherit;padding:8px 14px;border-radius:999px;" +
      "box-shadow:0 4px 14px rgba(0,0,0,0.25);pointer-events:none;" +
      "transition:opacity 0.4s;";
    if (!document.getElementById("rsp-map-loading-css")) {
      var st = document.createElement("style");
      st.id = "rsp-map-loading-css";
      st.textContent =
        ".rsp-ml-spin{width:13px;height:13px;border-radius:50%;" +
        "border:2px solid rgba(255,255,255,0.35);border-top-color:#fff;" +
        "display:inline-block;animation:rsp-ml-rot 0.7s linear infinite;}" +
        "@keyframes rsp-ml-rot{to{transform:rotate(360deg);}}";
      document.head.appendChild(st);
    }
    host.appendChild(pill);
  }
  function hideMapLoader() {
    if (mapLoaderHidden) return;
    mapLoaderHidden = true;
    var pill = document.getElementById("rsp-map-loading");
    if (!pill) return;
    pill.style.opacity = "0";
    setTimeout(function () { if (pill.parentNode) pill.parentNode.removeChild(pill); }, 450);
  }

  // Settles a flurry of mutations into a single render call.
  function debounce(fn, ms) {
    var t = null;
    return function () {
      if (t) clearTimeout(t);
      t = setTimeout(fn, ms);
    };
  }

  function startContinuousRender() {
    var schedule = debounce(renderNow, 400);
    var lastTotalSeen = 0;
    var observer = new MutationObserver(function () {
      var n = document.querySelectorAll(".locations-map_item").length;
      if (n !== lastTotalSeen) {
        lastTotalSeen = n;
        // v1.0.44: sweep the batch's baked-in `is--show` cards NOW, not in the
        // debounced render. The observer runs before the browser paints, so
        // they are never drawn. Before, each Finsweet batch (one every 0.2-3 s
        // for up to a minute on a phone) re-armed the 400 ms debounce, and an
        // open card's panel filled with 100+ stray cards until it fired.
        stripStrayShownCards();
        schedule();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    // The observer NEVER self-stops. It used to disconnect after 30 s
    // of DOM idle, but on slow networks Finsweet's last batch can land
    // AFTER that stop — those items were then never processed (markers
    // missing from the map) and never swept (their baked-in `is--show`
    // cards stayed open). The observer is cheap: it only counts items
    // when a childList mutation fires.
    //
    // Drift safety net: every 5 s, (a) force a render if the DOM item
    // count changed without the observer noticing, and (b) sweep stray
    // `is--show` cards even when no items were added (covers class-only
    // mutations, e.g. a Webflow interaction re-opening cards).
    setInterval(function () {
      var n = document.querySelectorAll(".locations-map_item").length;
      if (n !== lastTotalSeen) {
        lastTotalSeen = n;
        schedule();
      }
      stripStrayShownCards();
    }, 5000);
  }

  // First render fires as soon as any items exist (typically right after
  // Finsweet's first batch lands). We don't wait for an arbitrary
  // timeout: the continuous observer will keep adding markers as more
  // items arrive.
  function waitForFirstItemsThen(callback) {
    var maxWait = cfg.waitMaxMs || 15000;
    var startedAt = Date.now();
    var done = false;
    function finish(reason) {
      if (done) return;
      done = true;
      observer.disconnect();
      clearInterval(poll);
      console.log("[RSP] First-items wait done (" + reason + "). Items in DOM:",
        document.querySelectorAll(".locations-map_item").length);
      callback();
    }
    var observer = new MutationObserver(function () {
      if (document.querySelectorAll(".locations-map_item").length > 0) finish("first-items");
    });
    observer.observe(document.body, { childList: true, subtree: true });
    var poll = setInterval(function () {
      if (document.querySelectorAll(".locations-map_item").length > 0) finish("present");
      else if (Date.now() - startedAt > maxWait) finish("timeout");
    }, 200);
  }

  // ---- Boot -------------------------------------------------
  function boot() {
    waitForFirstItemsThen(function () {
      try {
        renderNow();
        startContinuousRender();
      } catch (err) {
        console.error("[RSP] renderNow failed:", err && err.stack || err);
      }
    });
  }

  // Boot as soon as items are in the DOM. Markers attach to the map
  // container regardless of whether the style has finished loading,
  // so we do not depend on map.loaded(). The earlier strategy of
  // waiting for the load event blocked rendering when the custom
  // style was slow to fetch.
  boot();

  // Expose a small diagnostic surface for live debugging without
  // breaking encapsulation. Read-only consumers expected.
  window.__rsp = {
    footprints: modelFootprints,
    version: "1.0.44",
    map: map,
    config: cfg,
    sources: SOURCES,
    features: function () { return mapLocations.features.slice(); },
    rendered: function () { return mapLocations.features.length; },
    processed: function () { return Object.keys(processedIds).length; },
    rerender: function () { renderNow(); },
    visibility: function () { return Object.assign({}, visibility); }
  };
  console.log("[RSP] map.js v1.0.44 boot path attached (terrain kept on near 3D models, own building layer replaces basemap 3D objects, base-map buildings hidden under the real model footprint and inside model polygons, terrain on tilt, search from 3 letters, cluster colours, globe glow, place names without previous-era names, hover preview, models load near the view only, ?id= links wait for their item, no stray cards while items load). items in DOM:",
    document.querySelectorAll(".locations-map_item").length);
  })();
  } catch (e) {
    window.__rsp_err = { message: e && e.message, stack: e && e.stack };
    console.error("[RSP] Boot threw:", e && e.stack || e);
  }
}

// Boot when DOM is ready. Loader injects this script dynamically,
// so default `defer` semantics don't apply.
if (document.getElementById("map")) {
  __rsp_main();
} else if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", __rsp_main);
} else {
  // DOM is interactive/complete but #map still not there — wait
  // for it to appear (small Webflow render delay sometimes).
  var __rsp_poll = setInterval(function () {
    if (document.getElementById("map")) {
      clearInterval(__rsp_poll);
      __rsp_main();
    }
  }, 80);
  setTimeout(function () { clearInterval(__rsp_poll); }, 8000);
}
