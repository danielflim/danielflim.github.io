(function () {
  "use strict";

  const DATA = window.STANDARDS_DATA;
  if (!DATA) {
    document.getElementById("tab-panel").innerHTML =
      '<div class="empty-state"><h3>Data not loaded</h3><p>Run <code>python3 build_data.py</code> to generate <code>data.js</code>.</p></div>';
    return;
  }

  const TAG_FULL_NAMES = {
    A1: "Algebra 1",
    A2: "Algebra 2",
    G: "Geometry",
    SBA: "SBA Assessment",
  };

  const LEVEL_TOOLTIP = {
    course: {
      prioritize: "Prioritize Importance (OCID Priority Instructional Materials)",
      reduce: "Reduce Normal Emphasis (OCID Priority Instructional Materials)",
      eliminate: "Eliminate Content to Save Time (OCID Priority Instructional Materials)",
      neutral: "Applicable Course",
    },
    SBA: {
      prioritize: "SBA Priority Standard",
      reduce: "SBA Supporting Standard",
      eliminate: "SBA",
      neutral: "SBA Assessment",
    },
  };

  const state = {
    activeTabId: DATA.tabs[0]?.id || "",
    search: "",
    searchAllTabs: false,
    mappedOnly: false,
    compactMode: false,
    affectedFilter: "ALL",
    courseFilter: "ALL",
  };

  // DOM refs
  const statsGrid = document.getElementById("stats-grid");
  const sourceLinks = document.getElementById("source-links");
  const tabsList = document.getElementById("tabs-list");
  const searchInput = document.getElementById("search-input");
  const clearSearchBtn = document.getElementById("clear-search");
  const searchAllCheckbox = document.getElementById("search-all-tabs");
  const mappedOnlyCheckbox = document.getElementById("mapped-only");
  const compactModeCheckbox = document.getElementById("compact-mode");
  const boldSharedCheckbox = document.getElementById("bold-shared");
  const affectedChips = document.getElementById("affected-chips");
  const courseFilter = document.getElementById("course-filter");
  const resultSummary = document.getElementById("result-summary");
  const legendToggle = document.getElementById("legend-toggle");
  const legendPanel = document.getElementById("legend-panel");
  const legendGrid = document.getElementById("legend-grid");
  const domainJump = document.getElementById("domain-jump");
  const tabPanel = document.getElementById("tab-panel");
  const generatedAt = document.getElementById("generated-at");

  // Helpers
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /**
   * Allow only the safe structural tags verified in Sheet 2 (<ul>, <li>, <em>, <br/>)
   * while escaping any other HTML syntax.
   */
  function sanitizeRichHtml(str) {
    const placeholders = [];
    const allowedTagRe = /<\/?(?:ul|li|em)\s*>|<br\s*\/?>/gi;
    const tokenized = String(str).replace(allowedTagRe, (match) => {
      const idx = placeholders.length;
      placeholders.push(match);
      return `__TAG_TOKEN_${idx}__`;
    });
    let escaped = escapeHtml(tokenized);
    escaped = escaped.replace(/__TAG_TOKEN_(\d+)__/g, (_, i) => placeholders[Number(i)]);
    return escaped;
  }

  /**
   * Wrap character ranges [start, end] in <strong class="shared-phrase"> while safely escaping
   * (or sanitizing) each segment. Spans never intersect LaTeX \(...\) or HTML tags.
   */
  function applySharedSpans(text, spans, rich = false) {
    const fmt = rich ? sanitizeRichHtml : escapeHtml;
    if (!spans || spans.length === 0) {
      return fmt(text);
    }
    let out = "";
    let pos = 0;
    for (const [start, end] of spans) {
      if (start > pos) {
        out += fmt(text.slice(pos, start));
      }
      out += `<strong class="shared-phrase">${fmt(text.slice(start, end))}</strong>`;
      pos = end;
    }
    if (pos < text.length) {
      out += fmt(text.slice(pos));
    }
    return out;
  }

  function courseClass(course) {
    if (!course) return "course-missing";
    if (course.startsWith("Algebra 1")) return "course-a1";
    if (course.startsWith("Geometry")) return "course-g";
    if (course.startsWith("Algebra 2")) return "course-a2";
    if (course.startsWith("Quantitative")) return "course-qr";
    return "course-a1";
  }

  function tagTooltip(item) {
    const base = TAG_FULL_NAMES[item.tag] || item.tag;
    const map = item.tag === "SBA" ? LEVEL_TOOLTIP.SBA : LEVEL_TOOLTIP.course;
    const detail = map[item.level] || "";
    return detail ? `${base} — ${detail}` : base;
  }

  function slugify(str) {
    return String(str)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function rowMatches(row, tabName) {
    if (state.mappedOnly && row.hawaiiStandards.length === 0) {
      return false;
    }

    if (state.affectedFilter !== "ALL") {
      const hasTag = row.affected.some((a) => a.tag === state.affectedFilter);
      if (!hasTag) return false;
    }

    if (state.courseFilter !== "ALL") {
      const hasCourse = row.hawaiiStandards.some((h) => h.course === state.courseFilter);
      if (!hasCourse) return false;
    }

    const q = state.search.trim().toLowerCase();
    if (!q) return true;

    const haystacks = [
      tabName,
      row.domain,
      row.ccssCode,
      row.ccssDescription || "",
      ...row.affected.map((a) => `${a.tag} ${TAG_FULL_NAMES[a.tag] || ""}`),
      ...row.hawaiiStandards.flatMap((h) => [
        h.code,
        h.sourceCode || "",
        h.course || "",
        h.domain || "",
        h.description || "",
        ...(h.clarifications || []),
        ...(h.limitations || []),
      ]),
    ];

    const combined = haystacks.join(" ").toLowerCase();
    return q.split(/\s+/).every((term) => combined.includes(term));
  }

  function getFilteredData() {
    const activeTabs = state.searchAllTabs
      ? DATA.tabs
      : DATA.tabs.filter((t) => t.id === state.activeTabId);

    const groups = [];
    let totalRows = 0;
    let totalHiRefs = 0;

    for (const tab of activeTabs) {
      const matched = tab.rows.filter((r) => rowMatches(r, tab.name));
      if (matched.length === 0) continue;

      // Group sequentially by domain preserving spreadsheet order
      let currentDomain = null;
      let currentGroup = null;
      for (const r of matched) {
        if (r.domain !== currentDomain) {
          currentDomain = r.domain;
          currentGroup = {
            tabId: tab.id,
            tabName: tab.name,
            domain: r.domain,
            anchorId: `dom-${tab.id}-${slugify(r.domain)}`,
            rows: [],
          };
          groups.push(currentGroup);
        }
        currentGroup.rows.push(r);
        totalRows += 1;
        totalHiRefs += r.hawaiiStandards.length;
      }
    }

    return { groups, totalRows, totalHiRefs };
  }

  function renderHeader() {
    const s = DATA.stats;
    statsGrid.innerHTML = [
      { value: s.tabCount, label: "Tabs" },
      { value: s.totalRows, label: "CCSS Rows" },
      { value: s.mappedRows, label: "Mapped Rows" },
      { value: s.totalHawaiiReferences, label: "Hawaiʻi Links" },
    ]
      .map(
        (item) => `
        <div class="stat-pill">
          <span class="stat-value">${item.value}</span>
          <span class="stat-label">${item.label}</span>
        </div>`
      )
      .join("");

    sourceLinks.innerHTML = `
      <a href="${escapeHtml(DATA.sources.crosswalkUrl)}" target="_blank" rel="noopener noreferrer">Source: Crosswalk Sheet &#8599;</a>
      <a href="${escapeHtml(DATA.sources.standardsUrl)}" target="_blank" rel="noopener noreferrer">Source: Hawaiʻi Standards Sheet &#8599;</a>
    `;

    for (const course of DATA.courses) {
      const opt = document.createElement("option");
      opt.value = course;
      opt.textContent = course;
      courseFilter.appendChild(opt);
    }

    legendGrid.innerHTML =
      DATA.legend
        .map(
          (item) => `
        <div class="legend-item">
          <span class="legend-badge affected-pill level-${escapeHtml(item.level)}">${escapeHtml(item.appliesTo)}</span>
          <span>${escapeHtml(item.description)}</span>
        </div>`
        )
        .join("") +
      `
        <div class="legend-item">
          <span class="legend-badge affected-pill level-neutral"><strong>Bolded text</strong></span>
          <span>Verbatim phrases shared between the Common Core and corresponding Hawaiʻi standard descriptions</span>
        </div>`;

    if (DATA.generatedAt) {
      const dt = new Date(DATA.generatedAt);
      generatedAt.textContent = `Data snapshot: ${dt.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })}`;
    }
  }

  function renderTabs() {
    tabsList.innerHTML = DATA.tabs
      .map((tab) => {
        const isActive = !state.searchAllTabs && tab.id === state.activeTabId;
        const count = tab.rows.filter((r) => rowMatches(r, tab.name)).length;
        return `
          <button
            type="button"
            role="tab"
            class="tab-btn${isActive ? " active" : ""}"
            id="tab-${escapeHtml(tab.id)}"
            data-tab-id="${escapeHtml(tab.id)}"
            aria-selected="${isActive}"
            aria-controls="tab-panel"
          >
            <span>${escapeHtml(tab.name)}</span>
            <span class="tab-count">${count}</span>
          </button>
        `;
      })
      .join("");
  }

  function renderDetailBlock(items, type, title) {
    if (!items || items.length === 0) return "";
    const contentHtml =
      items.length === 1
        ? `<div class="detail-single">${sanitizeRichHtml(items[0])}</div>`
        : `<ul class="detail-list">${items
            .map((it) => `<li>${sanitizeRichHtml(it)}</li>`)
            .join("")}</ul>`;

    return `
      <div class="detail-block ${type}">
        <div class="detail-heading">${title}</div>
        ${contentHtml}
      </div>
    `;
  }

  function renderHawaiiCard(h) {
    if (!h.found) {
      return `
        <article class="hi-card hi-card-missing">
          <div class="hi-card-header">
            <span class="hi-code course-missing">${escapeHtml(h.code)}</span>
            <span class="hi-course-name">Not found in Hawaiʻi Standards sheet</span>
          </div>
          <div class="hi-card-body">
            <p class="hi-missing-msg">
              Code <strong>${escapeHtml(h.code)}</strong> is listed in the crosswalk sheet but does not currently appear in the
              <em>Algebra 1 + Data Analytics</em>, <em>Geometry + Probability</em>, <em>Algebra 2</em>, or <em>Quantitative Reasoning</em> tabs.
            </p>
          </div>
        </article>
      `;
    }

    const aliasHtml = h.sourceCode
      ? `<span class="hi-alias-note" title="Crosswalk sheet lists '${escapeHtml(h.sourceCode)}'; matched to '${escapeHtml(h.code)}'">listed as ${escapeHtml(h.sourceCode)}</span>`
      : "";

    const clarHtml = renderDetailBlock(h.clarifications, "clarifications", "Clarifications");
    const limHtml = renderDetailBlock(h.limitations, "limitations", "Limitations");
    const detailsHtml =
      clarHtml || limHtml ? `<div class="hi-details">${clarHtml}${limHtml}</div>` : "";

    return `
      <article class="hi-card">
        <div class="hi-card-header">
          <span class="hi-code ${courseClass(h.course)}">${escapeHtml(h.code)}</span>
          <span class="hi-course-name">${escapeHtml(h.course)}</span>
          ${aliasHtml}
          ${h.domain ? `<span class="hi-domain">${escapeHtml(h.domain)}</span>` : ""}
        </div>
        <div class="hi-card-body">
          <p class="hi-description">${applySharedSpans(h.description, h.sharedSpans, true)}</p>
          ${detailsHtml}
        </div>
      </article>
    `;
  }

  function renderPanel() {
    renderTabs();
    const { groups, totalRows, totalHiRefs } = getFilteredData();

    const activeTabObj = DATA.tabs.find((t) => t.id === state.activeTabId);
    const scopeText = state.searchAllTabs
      ? "across all tabs"
      : `in ${activeTabObj ? activeTabObj.name : ""}`;
    resultSummary.textContent = `Showing ${totalRows} standard${totalRows === 1 ? "" : "s"} (${totalHiRefs} Hawaiʻi link${totalHiRefs === 1 ? "" : "s"}) ${scopeText}`;

    // Domain jump bar
    if (groups.length > 1) {
      domainJump.innerHTML =
        '<span class="domain-jump-label">Domains:</span>' +
        groups
          .map(
            (g) =>
              `<a href="#${escapeHtml(g.anchorId)}">${
                state.searchAllTabs ? `${escapeHtml(g.tabName)} · ` : ""
              }${escapeHtml(g.domain)}</a>`
          )
          .join("");
    } else {
      domainJump.innerHTML = "";
    }

    if (groups.length === 0) {
      tabPanel.innerHTML = `
        <div class="empty-state">
          <h3>No matching standards</h3>
          <p>Try clearing your search or adjusting the Affected / Course filters${
            !state.searchAllTabs ? ", or check \"All tabs\"" : ""
          }.</p>
          <button type="button" class="reset-btn" id="reset-filters">Reset Filters</button>
        </div>
      `;
      const resetBtn = document.getElementById("reset-filters");
      if (resetBtn) resetBtn.addEventListener("click", resetFilters);
      return;
    }

    tabPanel.innerHTML = groups
      .map((group) => {
        const mappedCount = group.rows.filter((r) => r.hawaiiStandards.length > 0).length;
        const rowsHtml = group.rows
          .map((row) => {
            const affectedHtml =
              row.affected.length > 0
                ? `<div class="affected-list">${row.affected
                    .map(
                      (a) =>
                        `<span class="affected-pill level-${escapeHtml(a.level)}" title="${escapeHtml(
                          tagTooltip(a)
                        )}">${escapeHtml(a.tag)}</span>`
                    )
                    .join("")}</div>`
                : '<span class="affected-none">&mdash;</span>';

            const hiHtml =
              row.hawaiiStandards.length > 0
                ? `<div class="hi-stack">${row.hawaiiStandards
                    .map((h) => renderHawaiiCard(h))
                    .join("")}</div>`
                : '<div class="hi-empty">No Hawaiʻi standard mapped</div>';

            const ccssDescHtml = row.ccssDescription
              ? `<p class="ccss-description">${applySharedSpans(
                  row.ccssDescription,
                  row.ccssSharedSpans,
                  false
                )}</p>`
              : row.isNew
              ? '<p class="ccss-description ccss-description-muted">New Hawaiʻi standard (no prior CCSS equivalent)</p>'
              : "";

            return `
              <div class="std-row${row.hawaiiStandards.length === 0 ? " unmapped" : ""}">
                <div class="ccss-cell">
                  <div class="cell-label">Common Core Standard &amp; Affected</div>
                  <div class="ccss-meta-row">
                    <span class="ccss-code${row.isNew ? " is-new" : ""}">${escapeHtml(row.ccssCode || "—")}</span>
                    ${affectedHtml}
                  </div>
                  ${ccssDescHtml}
                </div>
                <div>
                  <div class="cell-label">Hawaiʻi Standards</div>
                  ${hiHtml}
                </div>
              </div>
            `;
          })
          .join("");

        return `
          <section class="domain-section" id="${escapeHtml(group.anchorId)}">
            <div class="domain-header">
              <div class="domain-title-wrap">
                ${
                  state.searchAllTabs
                    ? `<span class="domain-tab-tag">${escapeHtml(group.tabName)}</span>`
                    : ""
                }
                <h2 class="domain-name">${escapeHtml(group.domain)}</h2>
              </div>
              <span class="domain-meta">${group.rows.length} row${
          group.rows.length === 1 ? "" : "s"
        } &middot; ${mappedCount} mapped</span>
            </div>
            <div class="crosswalk-head" aria-hidden="true">
              <span>Common Core Standard (Code, Affected &amp; Description)</span>
              <span>Hawaiʻi Common Core Standards (Description, Clarifications &amp; Limitations)</span>
            </div>
            ${rowsHtml}
          </section>
        `;
      })
      .join("");

    renderMath();
  }

  function renderMath() {
    if (typeof window.renderMathInElement === "function") {
      window.renderMathInElement(tabPanel, {
        delimiters: [
          { left: "\\[", right: "\\]", display: true },
          { left: "\\(", right: "\\)", display: false },
        ],
        throwOnError: false,
      });
    }
  }

  function resetFilters() {
    state.search = "";
    state.searchAllTabs = false;
    state.mappedOnly = false;
    state.affectedFilter = "ALL";
    state.courseFilter = "ALL";

    searchInput.value = "";
    clearSearchBtn.hidden = true;
    searchAllCheckbox.checked = false;
    mappedOnlyCheckbox.checked = false;
    courseFilter.value = "ALL";
    affectedChips.querySelectorAll(".chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.affected === "ALL");
    });
    renderPanel();
  }

  function setActiveTab(tabId, updateHash = true) {
    if (!DATA.tabs.some((t) => t.id === tabId)) return;
    state.activeTabId = tabId;
    if (state.searchAllTabs) {
      state.searchAllTabs = false;
      searchAllCheckbox.checked = false;
    }
    if (updateHash && window.location.hash !== `#${tabId}`) {
      history.replaceState(null, "", `#${tabId}`);
    }
    renderPanel();
  }

  // Event listeners
  tabsList.addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (!btn) return;
    setActiveTab(btn.dataset.tabId);
  });

  tabsList.addEventListener("keydown", (e) => {
    const buttons = Array.from(tabsList.querySelectorAll(".tab-btn"));
    const idx = buttons.indexOf(document.activeElement);
    if (idx === -1) return;
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % buttons.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + buttons.length) % buttons.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = buttons.length - 1;
    if (nextIdx !== -1) {
      e.preventDefault();
      buttons[nextIdx].focus();
      setActiveTab(buttons[nextIdx].dataset.tabId);
    }
  });

  searchInput.addEventListener("input", () => {
    state.search = searchInput.value;
    clearSearchBtn.hidden = state.search.length === 0;
    renderPanel();
  });

  clearSearchBtn.addEventListener("click", () => {
    state.search = "";
    searchInput.value = "";
    clearSearchBtn.hidden = true;
    searchInput.focus();
    renderPanel();
  });

  searchAllCheckbox.addEventListener("change", () => {
    state.searchAllTabs = searchAllCheckbox.checked;
    renderPanel();
  });

  mappedOnlyCheckbox.addEventListener("change", () => {
    state.mappedOnly = mappedOnlyCheckbox.checked;
    renderPanel();
  });

  compactModeCheckbox.addEventListener("change", () => {
    state.compactMode = compactModeCheckbox.checked;
    document.body.classList.toggle("compact-view", state.compactMode);
  });

  if (boldSharedCheckbox) {
    boldSharedCheckbox.addEventListener("change", () => {
      document.body.classList.toggle("hide-shared-bold", !boldSharedCheckbox.checked);
    });
  }

  affectedChips.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    state.affectedFilter = chip.dataset.affected;
    affectedChips.querySelectorAll(".chip").forEach((c) => {
      c.classList.toggle("active", c === chip);
    });
    renderPanel();
  });

  courseFilter.addEventListener("change", () => {
    state.courseFilter = courseFilter.value;
    renderPanel();
  });

  legendToggle.addEventListener("click", () => {
    const open = legendPanel.hidden;
    legendPanel.hidden = !open;
    legendToggle.setAttribute("aria-expanded", String(open));
  });

  window.addEventListener("hashchange", () => {
    const hashId = window.location.hash.replace(/^#/, "");
    if (DATA.tabs.some((t) => t.id === hashId)) {
      setActiveTab(hashId, false);
    }
  });

  // Init
  const initialHash = window.location.hash.replace(/^#/, "");
  if (DATA.tabs.some((t) => t.id === initialHash)) {
    state.activeTabId = initialHash;
  }

  renderHeader();
  renderPanel();

  // Re-run KaTeX once deferred KaTeX scripts finish loading
  window.addEventListener("load", renderMath);
})();
