(() => {
  "use strict";

  const normalizePhotos = (photos) =>
    (photos || [])
      .map((photo) => {
        if (photo.images?.length) return photo;
        if (!photo.src) return { ...photo, images: [] };
        return {
          ...photo,
          images: [{
            src: photo.src,
            width: photo.width,
            height: photo.height,
            alt: photo.alt || { en: "", es: "" }
          }]
        };
      })
      .filter((photo) => photo.images.length > 0);

  const PHOTOS = normalizePhotos(window.PHOTOS);
  const I18N = window.I18N || { en: {}, es: {} };
  const CATEGORIES = ["all", "birds", "mammals", "herps", "insects", "plants", "landscapes", "architecture"];
  const SORT_OPTIONS = [
    { value: "curated", key: "sortCurated" },
    { value: "newest", key: "sortNewest" },
    { value: "oldest", key: "sortOldest" },
    { value: "name", key: "sortName" },
    { value: "nameDesc", key: "sortNameDesc" },
    { value: "plate", key: "sortPlate" }
  ];
  const SORT_VALUES = SORT_OPTIONS.map((option) => option.value);
  const DEFAULTS = { q: "", category: "all", family: "all", place: "all", sort: "curated" };

  /*
   * Instagram feed.
   * A static site cannot call Instagram's API directly (CORS + access tokens),
   * so the live feed is loaded from a JSON endpoint such as Behold.so, a
   * serverless proxy, or your own small backend. Set the endpoint either with
   * <meta name="instagram-feed" content="https://…"> in the document head or
   * with window.INSTAGRAM_FEED_URL before app.js loads.
   * With no endpoint configured, the dialog shows a local demo preview.
   */
  const INSTAGRAM = {
    handle: "my_frames_of_earth",
    profileUrl: "https://www.instagram.com/my_frames_of_earth/",
    feedUrl:
      window.INSTAGRAM_FEED_URL ||
      document.querySelector('meta[name="instagram-feed"]')?.content ||
      ""
  };

  const state = { lang: "en", ...DEFAULTS };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const t = (key) => I18N[state.lang][key];
  const esc = (value) =>
    String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");

  const els = {
    search: $("#search"),
    chips: $("#chips"),
    family: $("#family"),
    place: $("#place"),
    sort: $("#sort"),
    resultCount: $("#resultCount"),
    clear: $("#clear"),
    featured: $("#featured"),
    grid: $("#grid"),
    empty: $("#empty"),
    viewer: $("#viewer"),
    viewerPlate: $("#viewerPlate"),
    viewerCat: $("#viewerCat"),
    viewerImg: $("#viewerImg"),
    viewerThumbs: $("#viewerThumbs"),
    viewerInfo: $("#viewerInfo"),
    viewerPrev: $("#viewerPrev"),
    viewerNext: $("#viewerNext"),
    viewerImagePrev: $("#viewerImagePrev"),
    viewerImageNext: $("#viewerImageNext"),
    viewerClose: $("#viewerClose"),
    credits: $("#credits"),
    creditsList: $("#creditsList"),
    equipment: $("#equipment"),
    instagram: $("#instagram"),
    instagramFeed: $("#instagramFeed"),
    instagramStatus: $("#instagramStatus"),
    instagramNote: $("#instagramNote"),
    instagramRefresh: $("#instagramRefresh"),
    instagramClose: $("#instagramClose"),
    langButtons: $$("[data-lang]"),
    themeButtons: $$("[data-theme-toggle]"),
    themeColor: $("#themeColor"),
    masthead: $(".masthead"),
    navToggle: $(".nav-toggle"),
    nav: $("#site-nav"),
    ledgerTop: $("#ledgerTop"),
    ledgerBottom: $("#ledgerBottom")
  };

  let visiblePhotos = [];
  let activeIndex = -1;
  let viewerImageIndex = 0;

  let instagramSource = "preview";
  let instagramLivePosts = [];
  let instagramLoaded = false;
  let instagramRequestId = 0;

  const carouselTimers = new Map();
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let lastGridColumns = 0;

  /* ---------------- language ---------------- */

  const THEME_KEY = "mfh-theme";
  const THEME_COLORS = { dark: "#0c0b09", light: "#fcfcfa" };
  let theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";

  function applyTheme(next) {
    theme = next === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    if (els.themeColor) els.themeColor.setAttribute("content", THEME_COLORS[theme]);
    els.themeButtons.forEach((button) => {
      button.setAttribute("aria-label", t(theme === "dark" ? "themeToLight" : "themeToDark"));
      button.setAttribute("title", t(theme === "dark" ? "themeToLight" : "themeToDark"));
    });
  }

  function setTheme(next) {
    applyTheme(next);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch (_) {
      /* storage unavailable */
    }
  }

  function readInitialState() {
    const params = new URLSearchParams(window.location.search);
    let saved = "en";
    try {
      saved = localStorage.getItem("mfh-lang") || "en";
    } catch (_) {
      /* storage unavailable */
    }
    state.lang = params.get("lang") === "es" || params.get("lang") === "en"
      ? params.get("lang")
      : saved === "es" ? "es" : "en";

    state.q = params.get("q") || "";
    state.category = CATEGORIES.includes(params.get("cat")) ? params.get("cat") : "all";
    state.family = FAMILY_KEYS.has(params.get("family")) ? params.get("family") : "all";
    state.place = PLACE_KEYS.has(params.get("place")) ? params.get("place") : "all";
    state.sort = SORT_VALUES.includes(params.get("sort")) ? params.get("sort") : "curated";
    els.search.value = state.q;
  }

  function applyStaticText() {
    document.documentElement.lang = state.lang;
    document.title = t("metaTitle");
    const description = $('meta[name="description"]');
    if (description) description.setAttribute("content", t("metaDescription"));

    $$("[data-i18n]").forEach((node) => {
      node.textContent = t(node.dataset.i18n);
    });
    $$("[data-i18n-html]").forEach((node) => {
      node.innerHTML = t(node.dataset.i18nHtml);
    });
    $$("[data-i18n-placeholder]").forEach((node) => {
      node.setAttribute("placeholder", t(node.dataset.i18nPlaceholder));
    });
    $$("[data-i18n-aria]").forEach((node) => {
      node.setAttribute("aria-label", t(node.dataset.i18nAria));
    });

    els.langButtons.forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.lang === state.lang));
    });

    applyTheme(theme);

    renderLedger();
  }

  function renderLedger() {
    const species = new Set(PHOTOS.filter((photo) => photo.sci).map((photo) => photo.sci)).size;
    const families = new Set(
      PHOTOS
        .filter((photo) => photo.family && photo.family.sci && photo.family.sci !== "—")
        .map((photo) => photo.family.sci)
    ).size;
    const values = { plates: PHOTOS.length, species, families };
    const isEs = state.lang === "es";
    const plateWord = isEs
      ? values.plates === 1 ? "lámina" : "láminas"
      : values.plates === 1 ? "plate" : "plates";
    const speciesWord = isEs
      ? values.species === 1 ? "especie" : "especies"
      : values.species === 1 ? "species" : "species";
    const familyWord = isEs
      ? values.families === 1 ? "familia" : "familias"
      : values.families === 1 ? "family" : "families";
    els.ledgerTop.textContent = `${values.plates} ${plateWord} · ${values.species} ${speciesWord}`;
    els.ledgerBottom.textContent = isEs
      ? `${values.families} ${familyWord} · un país pequeño`
      : `${values.families} ${familyWord} · one small country`;
  }

  function setLanguage(lang) {
    if (lang === state.lang) return;
    state.lang = lang;
    try {
      localStorage.setItem("mfh-lang", lang);
    } catch (_) {
      /* storage unavailable */
    }
    applyStaticText();
    if (navOpen) setNavOpen(true);
    buildChips();
    buildSelects();
    render();
    if (els.viewer.open && activeIndex >= 0) {
      renderViewer(visiblePhotos[activeIndex]);
    }
    if (els.instagram.open) renderInstagram();
    syncUrl();
  }

  /* ---------------- filtering ---------------- */

  const normalize = (value) =>
    String(value ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();

  const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const CATEGORY_SYNONYMS = {
    herps: ["herpetofauna", "herpetology", "herpeto", "reptiles", "amphibians"],
    architecture: ["architectural", "building", "buildings", "structure", "structures", "arquitectonico", "arquitectonica", "edificio", "edificios"]
  };

  function searchIndex(photo) {
    const category = photo.category;
    const categoryWords = [
      category,
      I18N.en.categoryNames?.[category],
      I18N.en.categorySingular?.[category],
      I18N.es.categoryNames?.[category],
      I18N.es.categorySingular?.[category],
      ...(CATEGORY_SYNONYMS[category] || [])
    ].filter(Boolean);
    return normalize([
      photo.name?.en,
      photo.name?.es,
      photo.sci,
      photo.family?.sci,
      photo.family?.en,
      photo.family?.es,
      photo.location?.en,
      photo.location?.es,
      photo.note?.en,
      photo.note?.es,
      photo.plate,
      photo.date,
      ...(photo.tags || []),
      ...(photo.images || []).flatMap((image) => [image?.alt?.en, image?.alt?.es]),
      ...categoryWords
    ].filter(Boolean).join(" "));
  }

  const indexCache = new Map(PHOTOS.map((photo) => [photo.id, searchIndex(photo)]));

  /* Valid filter values, derived from the collection itself. */
  const FAMILY_KEYS = new Set(
    PHOTOS
      .map((photo) => photo.family?.sci)
      .filter((sci) => sci && sci !== "—")
  );
  const PLACE_KEYS = new Set(PHOTOS.map((photo) => photo.location?.en).filter(Boolean));

  /* Dates are stored as YYYY-MM-DD, but some plates use "—" when unknown. */
  function dateTimestamp(photo) {
    const value = String(photo.date ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const time = Date.parse(`${value}T00:00:00Z`);
    return Number.isNaN(time) ? null : time;
  }

  const comparePlateNumbers = (a, b) =>
    (Number.parseInt(a.plate, 10) || 0) - (Number.parseInt(b.plate, 10) || 0);

  const compareByDate = (direction) => (a, b) => {
    const aTime = dateTimestamp(a);
    const bTime = dateTimestamp(b);
    if (aTime === null && bTime === null) return comparePlateNumbers(a, b);
    if (aTime === null) return 1; // Undated plates always go last.
    if (bTime === null) return -1;
    if (aTime !== bTime) return direction * (aTime - bTime);
    return comparePlateNumbers(a, b);
  };

  const compareByName = (direction) => {
    const collator = new Intl.Collator(state.lang, { sensitivity: "base", numeric: true });
    return (a, b) => {
      const common = collator.compare(a.name?.[state.lang] || "", b.name?.[state.lang] || "");
      if (common !== 0) return direction * common;
      const scientific = collator.compare(a.sci || "", b.sci || "");
      if (scientific !== 0) return direction * scientific;
      return comparePlateNumbers(a, b);
    };
  };

  function sortPhotos(photos) {
    switch (state.sort) {
      case "newest":
        return photos.sort(compareByDate(-1));
      case "oldest":
        return photos.sort(compareByDate(1));
      case "name":
        return photos.sort(compareByName(1));
      case "nameDesc":
        return photos.sort(compareByName(-1));
      case "plate":
        return photos.sort(comparePlateNumbers);
      default:
        return photos;
    }
  }

  function filteredPhotos() {
    const tokens = normalize(state.q).split(/\s+/).filter(Boolean);

    const photos = PHOTOS.filter((photo) => {
      if (state.category !== "all" && photo.category !== state.category) return false;
      if (state.family !== "all" && photo.family?.sci !== state.family) return false;
      if (state.place !== "all" && photo.location?.en !== state.place) return false;
      if (!tokens.length) return true;
      const haystack = indexCache.get(photo.id);
      return tokens.every((token) =>
        new RegExp(`(^|[^a-z0-9])${escapeRegExp(token)}`).test(haystack)
      );
    });

    return sortPhotos(photos);
  }

  function hasActiveFilters() {
    return Boolean(
      state.q ||
      state.category !== DEFAULTS.category ||
      state.family !== DEFAULTS.family ||
      state.place !== DEFAULTS.place ||
      state.sort !== DEFAULTS.sort
    );
  }

  /* ---------------- rendering ---------------- */

  function categoryLabel(photo) {
    return t("categorySingular")[photo.category] || photo.category;
  }

  function exifMarkup(photo) {
    return `
      <dl class="plate__exif">
        <div><dt>${esc(t("shutter"))}</dt><dd>${esc(photo.exif.shutter)}</dd></div>
        <div><dt>${esc(t("aperture"))}</dt><dd>${esc(photo.exif.aperture)}</dd></div>
        <div><dt>${esc(t("iso"))}</dt><dd>${esc(photo.exif.iso)}</dd></div>
        <div><dt>${esc(t("focalShort"))}</dt><dd>${esc(photo.exif.focal)}</dd></div>
      </dl>`;
  }

  function plateMarkup(photo, index, featured = false) {
    const name = photo.name[state.lang];
    const family =
      photo.family.sci && photo.family.sci !== "—"
        ? `<span><span class="plate__factlabel">${esc(t("family"))}</span> ${esc(photo.family[state.lang])} <span class="plate__sci-inline">${esc(photo.family.sci)}</span></span>`
        : "";
    const delay = Math.min(index * 45, 260);
    const cover = photo.images[0];
    const slides = photo.images.map((image, imageIndex) => `
              <img class="plate__slide${imageIndex === 0 ? " is-active" : ""}"
                   src="${esc(image.src)}" width="${image.width}" height="${image.height}"
                   alt="${esc(image.alt[state.lang])}" data-slide="${imageIndex}"
                   ${imageIndex > 0 ? 'aria-hidden="true"' : ""}
                   ${featured && imageIndex === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`).join("");
    const controls = photo.images.length > 1
      ? `
              <button class="plate__control plate__control--prev" type="button" data-carousel-control="-1" aria-label="${esc(t("prevImage"))}">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5 8 12l7 7"></path></svg>
              </button>
              <button class="plate__control plate__control--next" type="button" data-carousel-control="1" aria-label="${esc(t("nextImage"))}">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7"></path></svg>
              </button>
              <span class="plate__counter" aria-hidden="true"><span data-counter>1</span> / ${photo.images.length}</span>`
      : "";

    return `
      <article class="plate${featured ? " plate--featured" : ""}" style="--ar:${cover.width}/${cover.height}; --delay:${delay}ms">
        <a class="plate__link" href="#${esc(photo.id)}" data-photo="${esc(photo.id)}"
           aria-label="${esc(name)} — ${esc(t("openPlate"))}">
          <div class="plate__mount">
            <div class="plate__imgwrap" data-carousel>
              ${slides}
              ${controls}
            </div>
          </div>
          <div class="plate__body">
            <div class="plate__top">
              <span class="plate__no">${esc(t("plate"))} ${esc(photo.plate)}</span>
              <span class="plate__cat">${esc(categoryLabel(photo))}</span>
            </div>
            <h3 class="plate__name">${esc(name)}</h3>
            ${photo.sci ? `<p class="plate__sci">${esc(photo.sci)}</p>` : ""}
            <p class="plate__facts">
              ${family}
              <span><span class="plate__factlabel">${esc(t("place"))}</span> ${esc(photo.location[state.lang])}</span>
            </p>
            ${exifMarkup(photo)}
          </div>
        </a>
      </article>`;
  }

  function currentSlideIndex(wrap) {
    const slides = $$(".plate__slide", wrap);
    const index = slides.findIndex((slide) => slide.classList.contains("is-active"));
    return index < 0 ? 0 : index;
  }

  function setPlateSlide(wrap, index) {
    const slides = $$(".plate__slide", wrap);
    if (!slides.length) return;
    const next = (index + slides.length) % slides.length;
    slides.forEach((slide, slideIndex) => {
      const active = slideIndex === next;
      slide.classList.toggle("is-active", active);
      if (active) slide.removeAttribute("aria-hidden");
      else slide.setAttribute("aria-hidden", "true");
    });
    const counter = $("[data-counter]", wrap);
    if (counter) counter.textContent = String(next + 1);
  }

  function stopPlateCarouselTimers(plate) {
    const timers = carouselTimers.get(plate);
    if (!timers) return;
    window.clearTimeout(timers.start);
    window.clearInterval(timers.interval);
    carouselTimers.delete(plate);
  }

  /* Auto-advance a plate while the pointer is over it (desktop hover). */
  function stopCarousel(plate) {
    stopPlateCarouselTimers(plate);
  }

  function clearCarousels() {
    [...carouselTimers.keys()].forEach(stopPlateCarouselTimers);
  }

  function initCarousels() {
    clearCarousels();
    $$("[data-carousel]").forEach((wrap) => {
      const plate = wrap.closest(".plate");
      const slides = $$(".plate__slide", wrap);
      const link = wrap.closest("[data-photo]");
      if (!plate || slides.length < 2) return;

      const startHoverAdvance = () => {
        if (carouselTimers.has(plate) || reduceMotion.matches) return;
        const advance = () => setPlateSlide(wrap, currentSlideIndex(wrap) + 1);
        const startTimer = window.setTimeout(() => {
          advance();
          const timers = carouselTimers.get(plate);
          if (timers) timers.interval = window.setInterval(advance, 2400);
        }, 900);
        carouselTimers.set(plate, { start: startTimer, interval: null });
      };

      plate.addEventListener("pointerenter", (event) => {
        if (event.pointerType === "touch") return;
        startHoverAdvance();
      });
      plate.addEventListener("pointerleave", () => stopPlateCarouselTimers(plate));

      $$("[data-carousel-control]", wrap).forEach((button) => {
        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          stopPlateCarouselTimers(plate);
          if (link) link.dataset.suppressOpen = "1";
          setPlateSlide(wrap, currentSlideIndex(wrap) + Number(button.dataset.carouselControl));
          window.setTimeout(() => {
            if (link) delete link.dataset.suppressOpen;
          }, 0);
        });
      });

      /* Touch/mobile: swipe to change image, tap opens plate. */
      let swipe = null;
      wrap.addEventListener("pointerdown", (event) => {
        if (event.pointerType === "mouse") return;
        if (event.target.closest("[data-carousel-control]")) return;
        stopPlateCarouselTimers(plate);
        swipe = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          dx: 0,
          dy: 0,
          active: false
        };
      });

      wrap.addEventListener("pointermove", (event) => {
        if (!swipe || event.pointerId !== swipe.id) return;
        swipe.dx = event.clientX - swipe.x;
        swipe.dy = event.clientY - swipe.y;
        if (!swipe.active && Math.abs(swipe.dx) > 10 && Math.abs(swipe.dx) > Math.abs(swipe.dy)) {
          swipe.active = true;
          try { wrap.setPointerCapture(event.pointerId); } catch (_) {}
        }
        if (swipe.active) event.preventDefault();
      }, { passive: false });

      const finishSwipe = (event) => {
        if (!swipe || event.pointerId !== swipe.id) return;
        if (swipe.active && Math.abs(swipe.dx) > 34) {
          if (link) link.dataset.suppressOpen = "1";
          setPlateSlide(wrap, currentSlideIndex(wrap) + (swipe.dx < 0 ? 1 : -1));
          window.setTimeout(() => {
            if (link) delete link.dataset.suppressOpen;
          }, 350);
        }
        swipe = null;
      };

      wrap.addEventListener("pointerup", finishSwipe);
      wrap.addEventListener("pointercancel", () => { swipe = null; });
    });
  }

  /* Choose the masonry column count from the grid's actual rendered width,
     so cards stay a comfortable size on phones, tablets, laptops and desktops. */
  function gridColumnCount() {
    const width = els.grid?.clientWidth || window.innerWidth;
    if (width >= 1180) return 4;
    if (width >= 840) return 3;
    if (width >= 560) return 2;
    return 1;
  }

  function render() {
    visiblePhotos = filteredPhotos();
    const count = visiblePhotos.length;

    els.resultCount.textContent =
      count === 1 ? t("resultsOne") : t("resultsMany").replace("{n}", count);
    els.clear.hidden = !hasActiveFilters();

    const showFeatured =
      count > 0 &&
      state.q === "" &&
      state.category === "all" &&
      state.family === "all" &&
      state.place === "all" &&
      state.sort === "curated";

    const featured = showFeatured ? visiblePhotos[0] : null;
    const gridPhotos = showFeatured ? visiblePhotos.slice(1) : visiblePhotos;

    els.featured.hidden = !featured;
    els.featured.innerHTML = featured ? plateMarkup(featured, 0, true) : "";

    const columnCount = gridColumnCount();
    lastGridColumns = columnCount;
    const columns = Array.from({ length: columnCount }, () => ({ plates: [], weight: 0 }));
    gridPhotos.forEach((photo, index) => {
      /* Balance columns by estimated card height (image ratio + metadata body). */
      const cover = photo.images[0];
      const weight = cover.height / cover.width + 0.6;
      let target = 0;
      for (let i = 1; i < columns.length; i += 1) {
        if (columns[i].weight < columns[target].weight) target = i;
      }
      columns[target].plates.push(plateMarkup(photo, index + (featured ? 1 : 0)));
      columns[target].weight += weight;
    });
    els.grid.innerHTML = columns
      .map(({ plates }) => `<div class="grid__column">${plates.join("")}</div>`)
      .join("");

    els.empty.hidden = count !== 0;
    initCarousels();
    syncUrl();
  }

  function buildChips() {
    els.chips.innerHTML = CATEGORIES.map((category) => {
      const label = category === "all" ? (state.lang === "es" ? "Todas" : "All") : t("categoryNames")[category];
      return `<button class="chip${state.category === category ? " is-active" : ""}"
        type="button" data-category="${category}"
        aria-pressed="${state.category === category}">${esc(label)}</button>`;
    }).join("");
  }

  function buildSelects() {
    const categoryPhotos = state.category === "all"
      ? PHOTOS
      : PHOTOS.filter((photo) => photo.category === state.category);

    const families = new Map();
    categoryPhotos.forEach((photo) => {
      if (!photo.family?.sci || photo.family.sci === "—") return;
      families.set(photo.family.sci, photo.family[state.lang]);
    });

    const places = new Map();
    categoryPhotos.forEach((photo) => {
      if (!photo.location?.en) return;
      places.set(photo.location.en, photo.location[state.lang] || photo.location.en);
    });

    /* Drop selections that do not exist in the active category. */
    if (state.family !== "all" && !families.has(state.family)) state.family = "all";
    if (state.place !== "all" && !places.has(state.place)) state.place = "all";

    const familyOptions = [...families.entries()]
      .sort((a, b) => a[1].localeCompare(b[1], state.lang))
      .map(([sci, common]) =>
        `<option value="${esc(sci)}"${state.family === sci ? " selected" : ""}>${esc(common)} · ${esc(sci)}</option>`
      )
      .join("");

    const placeOptions = [...places.entries()]
      .sort((a, b) => a[1].localeCompare(b[1], state.lang))
      .map(([key, label]) =>
        `<option value="${esc(key)}"${state.place === key ? " selected" : ""}>${esc(label)}</option>`
      )
      .join("");

    els.family.innerHTML = `<option value="all">${esc(t("allFamilies"))}</option>${familyOptions}`;
    els.place.innerHTML = `<option value="all">${esc(t("allPlaces"))}</option>${placeOptions}`;

    els.sort.innerHTML = SORT_OPTIONS
      .map(({ value, key }) =>
        `<option value="${value}"${state.sort === value ? " selected" : ""}>${esc(t(key))}</option>`
      )
      .join("");
  }

  function syncUrl() {
    const params = new URLSearchParams();
    if (state.lang !== "en") params.set("lang", state.lang);
    if (state.q) params.set("q", state.q);
    if (state.category !== "all") params.set("cat", state.category);
    if (state.family !== "all") params.set("family", state.family);
    if (state.place !== "all") params.set("place", state.place);
    if (state.sort !== "curated") params.set("sort", state.sort);
    const query = params.toString();
    const next = `${window.location.pathname}${query ? `?${query}` : ""}`;
    if (`${window.location.pathname}${window.location.search}` !== next) {
      history.replaceState(null, "", next);
    }
  }

  /* ---------------- viewer ---------------- */

  function formatDate(date) {
    try {
      return new Intl.DateTimeFormat(state.lang, {
        day: "numeric",
        month: "long",
        year: "numeric"
      }).format(new Date(`${date}T12:00:00`));
    } catch (_) {
      return date;
    }
  }

  function viewerRecord(photo) {
    const family =
      photo.family.sci && photo.family.sci !== "—"
        ? `${esc(photo.family[state.lang])} <span class="viewer__latin">${esc(photo.family.sci)}</span>`
        : "";
    return `
      <div class="viewer__head">
        <h2 class="viewer__name" id="viewerTitle">${esc(photo.name[state.lang])}</h2>
        ${photo.sci ? `<p class="viewer__sci">${esc(photo.sci)}</p>` : ""}
      </div>

      <dl class="viewer__record">
        ${family ? `<div><dt>${esc(t("family"))}</dt><dd>${family}</dd></div>` : ""}
        <div><dt>${esc(t("place"))}</dt><dd>${esc(photo.location[state.lang])}</dd></div>
        <div><dt>${esc(t("date"))}</dt><dd>${esc(formatDate(photo.date))}</dd></div>
      </dl>

      <section class="viewer__note">
        <h3>${esc(t("fieldNote"))}</h3>
        <p>${esc(photo.note[state.lang])}</p>
      </section>

      <section class="viewer__craft">
        <h3>${esc(t("craft"))}</h3>
        <dl class="viewer__exif">
          <div><dt>${esc(t("shutter"))}</dt><dd>${esc(photo.exif.shutter)}</dd></div>
          <div><dt>${esc(t("aperture"))}</dt><dd>${esc(photo.exif.aperture)}</dd></div>
          <div><dt>${esc(t("iso"))}</dt><dd>${esc(photo.exif.iso)}</dd></div>
          <div><dt>${esc(t("focal"))}</dt><dd>${esc(photo.exif.focal)}</dd></div>
        </dl>
        <dl class="viewer__gear">
          <div><dt>${esc(t("camera"))}</dt><dd>${esc(photo.gear.camera)}</dd></div>
          <div><dt>${esc(t("lens"))}</dt><dd>${esc(photo.gear.lens)}</dd></div>
        </dl>
      </section>

      <p class="viewer__credit">
        ${esc(t("creditLine").replace("{author}", photo.credit.author).replace("{license}", photo.credit.license))}
        <a href="${esc(photo.credit.url)}" target="_blank" rel="noopener noreferrer">More info</a>
      </p>`;
  }

  function setViewerImage(photo) {
    const image = photo.images[viewerImageIndex] || photo.images[0];
    els.viewerImg.src = image.src;
    els.viewerImg.width = image.width;
    els.viewerImg.height = image.height;
    els.viewerImg.alt = image.alt[state.lang];
  }

  function renderViewerThumbs(photo) {
    const multiple = photo.images.length > 1;
    els.viewerThumbs.hidden = !multiple;
    els.viewerThumbs.setAttribute("aria-label", t("photosInPlate"));
    els.viewerThumbs.innerHTML = multiple
      ? photo.images.map((image, imageIndex) => `
          <button class="viewer__thumb" type="button" data-viewer-image="${imageIndex}"
                  aria-pressed="${imageIndex === viewerImageIndex}"
                  aria-label="${esc(t("viewPhoto").replace("{n}", imageIndex + 1).replace("{total}", photo.images.length))}">
            <img src="${esc(image.src)}" alt="" loading="lazy" decoding="async">
          </button>`).join("")
      : "";
  }

  function renderViewer(photo) {
    if (viewerImageIndex >= photo.images.length) viewerImageIndex = 0;
    const multiple = photo.images.length > 1;
    els.viewerPlate.textContent = `${t("plate")} ${photo.plate}`;
    els.viewerCat.textContent = categoryLabel(photo);
    setViewerImage(photo);
    renderViewerThumbs(photo);
    els.viewerInfo.innerHTML = viewerRecord(photo);
    els.viewerPrev.setAttribute("aria-label", t("prev"));
    els.viewerNext.setAttribute("aria-label", t("next"));
    els.viewerClose.setAttribute("aria-label", t("close"));
    if (els.viewerImagePrev) {
      els.viewerImagePrev.hidden = !multiple;
      els.viewerImagePrev.setAttribute("aria-label", t("prevImage"));
    }
    if (els.viewerImageNext) {
      els.viewerImageNext.hidden = !multiple;
      els.viewerImageNext.setAttribute("aria-label", t("nextImage"));
    }
  }

  function openViewer(id, imageIndex = 0) {
    if (!visiblePhotos.length) return;
    const index = visiblePhotos.findIndex((photo) => photo.id === id);
    if (index < 0) return;
    activeIndex = index;
    viewerImageIndex = imageIndex;
    const photo = visiblePhotos[activeIndex];
    clearCarousels();
    renderViewer(photo);

    if (!els.viewer.open) {
      els.viewer.showModal();
      document.documentElement.classList.add("is-locked");
    }
    els.viewerClose.focus({ preventScroll: true });
    history.replaceState(null, "", `#${photo.id}`);
  }

  function closeViewer() {
    if (!els.viewer.open) return;
    els.viewer.close();
  }

  function stepViewer(direction) {
    if (activeIndex < 0 || !visiblePhotos.length) return;
    activeIndex = (activeIndex + direction + visiblePhotos.length) % visiblePhotos.length;
    viewerImageIndex = 0;
    const photo = visiblePhotos[activeIndex];
    renderViewer(photo);
    history.replaceState(null, "", `#${photo.id}`);
  }

  function stepViewerImage(direction) {
    if (activeIndex < 0) return;
    const photo = visiblePhotos[activeIndex];
    if (!photo || photo.images.length < 2) return;
    viewerImageIndex = (viewerImageIndex + direction + photo.images.length) % photo.images.length;
    setViewerImage(photo);
    $$(".viewer__thumb", els.viewerThumbs).forEach((button) => {
      button.setAttribute("aria-pressed", String(Number(button.dataset.viewerImage) === viewerImageIndex));
    });
  }

  function openCredits() {
    els.creditsList.innerHTML = PHOTOS.map((photo) => `
      <li>
        <span>${esc(photo.name[state.lang])}</span>
        <a href="${esc(photo.credit.url)}" target="_blank" rel="noopener noreferrer">
          ${esc(photo.credit.author)} · ${esc(photo.credit.license)}
        </a>
      </li>`).join("");
    if (!els.credits.open) {
      els.credits.showModal();
      document.documentElement.classList.add("is-locked");
    }
  }

  /* ---------------- instagram ---------------- */

  function demoInstagramPosts() {
    return PHOTOS
      .filter((photo) => photo.images?.length)
      .slice(0, 9)
      .map((photo) => ({
        id: `demo-${photo.id}`,
        image: photo.images[0],
        link: INSTAGRAM.profileUrl,
        caption: photo.note?.[state.lang] || photo.name?.[state.lang] || "",
        alt: photo.images[0].alt?.[state.lang] || photo.name?.[state.lang] || "",
        date: /^\d{4}-\d{2}-\d{2}$/.test(String(photo.date)) ? `${photo.date}T12:00:00` : "",
        mediaType: "IMAGE",
        demo: true
      }));
  }

  function normalizeInstagramPost(raw) {
    if (!raw || typeof raw !== "object") return null;
    const image =
      raw.media_url ||
      raw.mediaUrl ||
      raw.thumbnail_url ||
      raw.thumbnailUrl ||
      raw.display_url ||
      raw.displayUrl ||
      raw.image ||
      raw.src ||
      raw.sizes?.medium?.mediaUrl ||
      raw.sizes?.small?.mediaUrl;
    if (!image) return null;

    const caption = raw.caption || raw.text || raw.title || "";
    const altText = raw.alt_text || raw.altText || "";
    const type = String(raw.media_type || raw.mediaType || raw.type || "IMAGE").toUpperCase();
    return {
      id: String(raw.id || raw.shortcode || image),
      image: {
        src: image,
        alt: { en: altText || caption, es: altText || caption }
      },
      link: raw.permalink || raw.link || raw.url || INSTAGRAM.profileUrl,
      caption: typeof caption === "string" ? caption : "",
      alt: typeof altText === "string" && altText ? altText : (typeof caption === "string" ? caption : ""),
      date: raw.timestamp || raw.created_time || raw.date || "",
      mediaType: type,
      likes: Number(raw.like_count ?? raw.likeCount ?? raw.likes ?? 0) || 0,
      comments: Number(raw.comments_count ?? raw.commentsCount ?? raw.comments ?? 0) || 0,
      demo: false
    };
  }

  function formatInstagramDate(value, demo) {
    if (!value) return "";
    if (demo) {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return "";
      try {
        return new Intl.DateTimeFormat(state.lang, {
          day: "numeric",
          month: "long",
          year: "numeric"
        }).format(date);
      } catch (_) {
        return "";
      }
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    try {
      return new Intl.DateTimeFormat(state.lang, {
        day: "numeric",
        month: "short",
        year: "numeric"
      }).format(date);
    } catch (_) {
      return "";
    }
  }

  function instagramTypeLabel(type) {
    if (type === "VIDEO" || type === "REEL") return t("instagramReel");
    if (type === "CAROUSEL_ALBUM" || type === "CAROUSEL") return t("instagramCarousel");
    return t("instagramPhoto");
  }

  function instagramCard(post) {
    const type = instagramTypeLabel(post.mediaType);
    const dateLabel = formatInstagramDate(post.date, post.demo);
    const caption = (post.caption || "").trim();
    const likes = post.likes ? `<span class="ig-card__stat" title="${esc(t("instagramLikes"))}">♥ ${esc(new Intl.NumberFormat(state.lang).format(post.likes))}</span>` : "";
    const comments = post.comments ? `<span class="ig-card__stat" title="${esc(t("instagramComments"))}">◌ ${esc(new Intl.NumberFormat(state.lang).format(post.comments))}</span>` : "";
    const alt = (post.alt || post.caption || "").slice(0, 160);
    return `
      <article class="ig-card">
        <a class="ig-card__link" href="${esc(post.link)}" target="_blank" rel="noopener noreferrer"
           aria-label="${esc(t("instagramPost"))}">
          <span class="ig-card__media">
            <img src="${esc(post.image.src)}" alt="${esc(alt)}" loading="lazy" decoding="async">
            <span class="ig-card__type">${esc(type)}</span>
            <span class="ig-card__badge" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <rect x="2" y="2" width="20" height="20" rx="5" ry="5"></rect>
                <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"></path>
                <line x1="17.5" y1="6.5" x2="17.51" y2="6.5"></line>
              </svg>
            </span>
          </span>
          <span class="ig-card__body">
            <span class="ig-card__meta">
              ${dateLabel ? `<time datetime="${esc(post.date)}">${esc(dateLabel)}</time>` : "<span></span>"}
              <span class="ig-card__stats">${likes}${comments}</span>
            </span>
            ${caption ? `<span class="ig-card__caption">${esc(caption)}</span>` : ""}
          </span>
        </a>
      </article>`;
  }

  function instagramSkeletons(count = 6) {
    return Array.from({ length: count }, () => `
      <article class="ig-card ig-card--skeleton" aria-hidden="true">
        <span class="ig-card__media"></span>
        <span class="ig-card__body">
          <span class="ig-card__line"></span>
          <span class="ig-card__line ig-card__line--short"></span>
        </span>
      </article>`).join("");
  }

  function setInstagramStatus(stateName) {
    if (!els.instagramStatus) return;
    const key = {
      live: "instagramStatusLive",
      preview: "instagramStatusPreview",
      error: "instagramStatusError",
      loading: "instagramStatusLoading"
    }[stateName];
    els.instagramStatus.hidden = !key;
    els.instagramStatus.textContent = key ? t(key) : "";
    els.instagramStatus.dataset.state = stateName;
  }

  function renderInstagram() {
    if (!els.instagramFeed) return;
    const source = instagramSource;
    const posts = source === "live" ? instagramLivePosts : demoInstagramPosts();

    els.instagramFeed.innerHTML = posts.length
      ? posts.map(instagramCard).join("")
      : `<p class="instagram__empty">${esc(t("instagramEmpty"))}</p>`;
    els.instagramFeed.setAttribute("aria-busy", "false");
    setInstagramStatus(source === "live" ? "live" : source === "error" ? "error" : "preview");

    const noteKey =
      source === "live" ? "" :
      source === "error" ? "instagramErrorNote" : "instagramDemoNote";
    els.instagramNote.hidden = !noteKey;
    els.instagramNote.textContent = noteKey ? t(noteKey) : "";
  }

  async function loadInstagramFeed(force = false) {
    if (!els.instagramFeed) return;
    if (!force && instagramLoaded) {
      renderInstagram();
      return;
    }

    const requestId = ++instagramRequestId;

    if (!INSTAGRAM.feedUrl) {
      instagramSource = "preview";
      instagramLoaded = true;
      renderInstagram();
      return;
    }

    els.instagramFeed.innerHTML = instagramSkeletons();
    els.instagramFeed.setAttribute("aria-busy", "true");
    setInstagramStatus("loading");
    els.instagramNote.hidden = true;

    try {
      const response = await fetch(INSTAGRAM.feedUrl, {
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      if (!response.ok) throw new Error(`Instagram feed responded ${response.status}`);
      const payload = await response.json();
      if (requestId !== instagramRequestId) return;

      const list = Array.isArray(payload)
        ? payload
        : payload.posts || payload.data || payload.items || payload.media || [];
      const posts = list.map(normalizeInstagramPost).filter(Boolean);

      if (!posts.length) throw new Error("Instagram feed was empty");

      instagramLivePosts = posts;
      instagramSource = "live";
      instagramLoaded = true;
      renderInstagram();
    } catch (_) {
      if (requestId !== instagramRequestId) return;
      instagramSource = "error";
      instagramLoaded = true;
      renderInstagram();
    }
  }

  function openInstagram() {
    if (!els.instagram) return;
    if (!els.instagram.open) {
      els.instagram.showModal();
      document.documentElement.classList.add("is-locked");
    }
    if (instagramLoaded) renderInstagram();
    else loadInstagramFeed();
  }

  /* ---------------- mobile menu ---------------- */

  let navOpen = false;

  function setNavOpen(open) {
    navOpen = open;
    els.masthead.classList.toggle("is-open", open);
    if (!els.navToggle) return;
    els.navToggle.setAttribute("aria-expanded", String(open));
    els.navToggle.setAttribute("aria-label", t(open ? "menuClose" : "menuLabel"));
  }

  /* ---------------- events ---------------- */

  function bind() {
    els.search.addEventListener("input", () => {
      state.q = els.search.value.trim();
      render();
    });

    els.search.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && els.search.value) {
        event.preventDefault();
        els.search.value = "";
        state.q = "";
        render();
      }
    });

    els.chips.addEventListener("click", (event) => {
      const chip = event.target.closest("[data-category]");
      if (!chip) return;
      state.q = "";
      els.search.value = "";
      state.category = chip.dataset.category;
      $$(".chip", els.chips).forEach((button) => {
        const active = button.dataset.category === state.category;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      });
      buildSelects();
      render();
    });

    els.family.addEventListener("change", () => {
      state.family = els.family.value;
      render();
    });

    els.place.addEventListener("change", () => {
      state.place = els.place.value;
      render();
    });

    els.sort.addEventListener("change", () => {
      state.sort = els.sort.value;
      render();
    });

    els.clear.addEventListener("click", () => {
      Object.assign(state, DEFAULTS);
      els.search.value = "";
      buildChips();
      buildSelects();
      render();
      els.search.focus();
    });

    els.empty.addEventListener("click", (event) => {
      if (!event.target.closest("[data-reset]")) return;
      els.clear.click();
    });

    [els.featured, els.grid].forEach((container) => {
      container.addEventListener("click", (event) => {
        if (event.target.closest("[data-carousel-control]")) return;
        const link = event.target.closest("[data-photo]");
        if (!link) return;
        if (link.dataset.suppressOpen === "1") {
          event.preventDefault();
          delete link.dataset.suppressOpen;
          return;
        }
        event.preventDefault();
        const activeSlide = link.querySelector(".plate__slide.is-active");
        const imageIndex = activeSlide ? Number(activeSlide.dataset.slide) : 0;
        openViewer(link.dataset.photo, imageIndex);
      });
    });

    els.viewerClose.addEventListener("click", closeViewer);
    els.viewerPrev.addEventListener("click", () => stepViewer(-1));
    els.viewerNext.addEventListener("click", () => stepViewer(1));
    els.viewerImagePrev?.addEventListener("click", () => stepViewerImage(-1));
    els.viewerImageNext?.addEventListener("click", () => stepViewerImage(1));

    els.viewerThumbs.addEventListener("click", (event) => {
      const thumb = event.target.closest("[data-viewer-image]");
      if (!thumb || activeIndex < 0) return;
      viewerImageIndex = Number(thumb.dataset.viewerImage);
      setViewerImage(visiblePhotos[activeIndex]);
      $$(".viewer__thumb", els.viewerThumbs).forEach((button) => {
        button.setAttribute("aria-pressed", String(Number(button.dataset.viewerImage) === viewerImageIndex));
      });
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) clearCarousels();
    });

    els.viewer.addEventListener("close", () => {
      document.documentElement.classList.remove("is-locked");
      activeIndex = -1;
      viewerImageIndex = 0;
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    });

    els.viewer.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeViewer();
    });

    els.viewer.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const photo = activeIndex >= 0 ? visiblePhotos[activeIndex] : null;
      const multi = !!(photo && photo.images.length > 1);
      event.preventDefault();
      if (multi) stepViewerImage(event.key === "ArrowLeft" ? -1 : 1);
      else stepViewer(event.key === "ArrowLeft" ? -1 : 1);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const tag = document.activeElement?.tagName;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
      event.preventDefault();
      els.search.focus();
      els.search.select();
    });

    els.langButtons.forEach((button) => {
      button.addEventListener("click", () => setLanguage(button.dataset.lang));
    });

    els.themeButtons.forEach((button) => {
      button.addEventListener("click", () => setTheme(theme === "dark" ? "light" : "dark"));
    });

    els.navToggle?.addEventListener("click", () => setNavOpen(!navOpen));

    els.nav?.addEventListener("click", (event) => {
      if (event.target.closest(".nav-tools")) return;
      if (event.target.closest("a, button")) setNavOpen(false);
    });

    document.addEventListener("click", (event) => {
      if (!navOpen || event.target.closest(".masthead")) return;
      setNavOpen(false);
    });

    window.matchMedia("(min-width: 901px)").addEventListener("change", (event) => {
      if (event.matches && navOpen) setNavOpen(false);
    });

    if ("ResizeObserver" in window && els.grid) {
      const gridObserver = new ResizeObserver(() => {
        if (gridColumnCount() !== lastGridColumns) render();
      });
      gridObserver.observe(els.grid);
    } else {
      window.addEventListener("resize", () => {
        if (gridColumnCount() !== lastGridColumns) render();
      });
    }

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && navOpen) setNavOpen(false);
    });

    const creditsTriggers = $$("[data-open-credits]");
    creditsTriggers.forEach((trigger) => trigger.addEventListener("click", openCredits));

    const creditsClose = $("#creditsClose");
    creditsClose?.addEventListener("click", () => els.credits.close());
    els.credits.addEventListener("close", () => {
      document.documentElement.classList.remove("is-locked");
    });
    els.credits.addEventListener("cancel", (event) => {
      event.preventDefault();
      els.credits.close();
    });

    $$("[data-open-equipment]").forEach((trigger) => {
      trigger.addEventListener("click", () => {
        if (!els.equipment.open) {
          els.equipment.showModal();
          document.documentElement.classList.add("is-locked");
        }
      });
    });

    const equipmentClose = $("#equipmentClose");
    equipmentClose?.addEventListener("click", () => els.equipment.close());
    els.equipment.addEventListener("close", () => {
      document.documentElement.classList.remove("is-locked");
    });
    els.equipment.addEventListener("cancel", (event) => {
      event.preventDefault();
      els.equipment.close();
    });

    $$("[data-open-instagram]").forEach((trigger) => {
      trigger.addEventListener("click", openInstagram);
    });

    els.instagramClose?.addEventListener("click", () => els.instagram.close());
    els.instagramRefresh?.addEventListener("click", () => loadInstagramFeed(true));
    els.instagram?.addEventListener("close", () => {
      document.documentElement.classList.remove("is-locked");
    });
    els.instagram?.addEventListener("cancel", (event) => {
      event.preventDefault();
      els.instagram.close();
    });
  }

  /* ---------------- boot ---------------- */

  readInitialState();
  applyStaticText();
  buildChips();
  buildSelects();
  render();
  bind();

  if (window.location.hash) {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id === "instagram") openInstagram();
    else if (PHOTOS.some((photo) => photo.id === id)) {
      openViewer(id);
    }
  }
})();
