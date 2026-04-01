/**
 * Signsbeat Calendar Card — Custom Lovelace card for Home Assistant.
 *
 * Renders a month-grid calendar where each day is a pill/oval shape
 * coloured by the health score tier. Fetches any month dynamically
 * via the HA Calendar WebSocket API.
 *
 * Configuration:
 *   type: custom:signsbeat-calendar-card
 *   calendar_entity: calendar.signsbeat_health_scores
 *
 * Score tiers (matches the reference design colours):
 *   ≥ 70 → green
 *   ≥ 50 → orange
 *   ≥  1 → pink / red
 *   missing → gray  ("M")
 */

// ---------------------------------------------------------------------------
// Score colour tiers
// ---------------------------------------------------------------------------
const TIERS = [
  {
    min: 65,
    pill: "#d6f0db", // light green pill background
    dayColor: "#2d6a4f", // day-number text
    badge: "#43a047", // score badge background
    badgeText: "#ffffff",
    label: "Recovery",
  },
  {
    min: 25,
    pill: "#fde8cc", // light orange pill background
    dayColor: "#b35c00",
    badge: "#f97316",
    badgeText: "#ffffff",
    label: "Mild Stress",
  },
  {
    min: 0,
    pill: "#fce4ec", // light pink pill background
    dayColor: "#880e4f",
    badge: "#e91e63",
    badgeText: "#ffffff",
    label: "Stress",
  },
];

const TIER_MISSING = {
  pill: "#eeeeee", // gray pill – no data
  dayColor: "#9e9e9e",
  badge: null, // no badge → show "M"
  badgeText: "#9e9e9e",
  label: "Missing",
};

function _tier(score) {
  if (score === null || score === undefined) return TIER_MISSING;
  for (const t of TIERS) {
    if (score >= t.min) return t;
  }
  return TIER_MISSING;
}

const DOW_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// ---------------------------------------------------------------------------
// Custom element
// ---------------------------------------------------------------------------
class SignsbeatCalendarCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });

    // Current view state
    const now = new Date();
    this._viewYear = now.getFullYear();
    this._viewMonth = now.getMonth(); // 0-indexed

    this._config = {};
    this._hass = null;
    this._scoreMap = {}; // { "YYYY-MM-DD": score }
    this._loading = false;
    this._rendered = false;
  }

  // HA API -------------------------------------------------------------------

  setConfig(config) {
    this._config = config;
  }

  set hass(hass) {
    const firstSet = !this._hass;
    this._hass = hass;

    if (firstSet) {
      // Initial render + first data fetch
      this._buildShell();
      this._fetchMonth(this._viewYear, this._viewMonth);
    } else if (!this._config.calendar_entity) {
      // Fallback: sensor attribute changes → re-render grid
      this._refreshFromSensor();
    }
  }

  getCardSize() {
    return 7;
  }
  static getStubConfig() {
    return {};
  }

  // Shell (static structure, rendered once) ----------------------------------

  _buildShell() {
    this.shadowRoot.innerHTML = `
      <style>${this._css()}</style>
      <ha-card>
        <div class="sg-header">
          <button class="sg-nav" id="sg-prev" aria-label="Previous month">&#8249;</button>
          <div class="sg-center-nav">
             <span class="sg-title" id="sg-title"></span>
             <button class="sg-today-btn" id="sg-today">Today</button>
          </div>
          <button class="sg-nav" id="sg-next" aria-label="Next month">&#8250;</button>
        </div>

        <div class="sg-dow-row">
          ${DOW_LABELS.map((d) => `<div class="sg-dow">${d}</div>`).join("")}
        </div>

        <div class="sg-grid" id="sg-grid">
          <div class="sg-loading"><div class="sg-spinner"></div></div>
        </div>

        <div class="sg-legend" id="sg-legend">
          ${TIERS.map(
            (t) =>
              `<div class="sg-legend-item">
                 <span class="sg-legend-dot" style="background:${t.badge}"></span>
                 <span>${t.label} (≥${t.min})</span>
               </div>`,
          ).join("")}
          <div class="sg-legend-item">
            <span class="sg-legend-dot" style="background:#bdbdbd"></span>
            <span>No data</span>
          </div>
        </div>
      </ha-card>
    `;

    this.shadowRoot.getElementById("sg-prev").addEventListener("click", () => {
      this._viewMonth--;
      if (this._viewMonth < 0) {
        this._viewMonth = 11;
        this._viewYear--;
      }
      this._fetchMonth(this._viewYear, this._viewMonth);
    });

    this.shadowRoot.getElementById("sg-next").addEventListener("click", () => {
      this._viewMonth++;
      if (this._viewMonth > 11) {
        this._viewMonth = 0;
        this._viewYear++;
      }
      this._fetchMonth(this._viewYear, this._viewMonth);
    });

    this.shadowRoot.getElementById("sg-today").addEventListener("click", () => {
      const now = new Date();
      if (
        this._viewYear === now.getFullYear() &&
        this._viewMonth === now.getMonth()
      )
        return;
      this._viewYear = now.getFullYear();
      this._viewMonth = now.getMonth();
      this._fetchMonth(this._viewYear, this._viewMonth);
    });

    this._rendered = true;
  }

  // Data fetching ------------------------------------------------------------

  async _fetchMonth(year, month) {
    if (!this._hass) return;

    const startDate = new Date(year, month, 1);
    const endDate = new Date(year, month + 1, 1);
    const startStr = _isoDate(startDate);
    const endStr = _isoDate(endDate);

    this._updateTitle(year, month);
    this._setLoading(true);

    // Auto-detect calendar entity if not provided
    let calEntity = this._config.calendar_entity;
    if (!calEntity) {
      calEntity = Object.keys(this._hass.states).find((e) =>
        e.startsWith("calendar.signsbeat"),
      );
    }

    if (calEntity) {
      try {
        // Use the HA REST Calendar API — more reliable than the WS command.
        const params = new URLSearchParams({
          start: startStr + "T00:00:00+00:00",
          end: endStr + "T00:00:00+00:00",
        });
        console.log("[Signsbeat] fetch URL params:", params.toString());
        const haEvents = await this._hass.callApi(
          "GET",
          `calendars/${calEntity}?${params.toString()}`,
        );
        console.log(
          "[Signsbeat] HA API response length:",
          haEvents?.length,
          haEvents,
        );

        this._scoreMap = {};
        for (const ev of haEvents || []) {
          const score = _parseScore(ev);
          const dateKey = ev.start
            ? ev.start.date || (ev.start.dateTime || "").slice(0, 10)
            : null;
          if (dateKey && score !== null) {
            this._scoreMap[dateKey] = score;
          }
        }
      } catch (err) {
        console.error("[Signsbeat] Calendar API error:", err);
      }
    } else {
      this._refreshFromSensor();
    }

    this._setLoading(false);
    this._renderGrid(year, month);
  }

  _refreshFromSensor() {
    const entity = this._config.entity;
    if (!entity || !this._hass) return;
    const state = this._hass.states[entity];
    const monthly =
      (state && state.attributes && state.attributes.monthly_scores) || {};
    this._scoreMap = { ...monthly };
    if (this._rendered) this._renderGrid(this._viewYear, this._viewMonth);
  }

  // Grid rendering -----------------------------------------------------------

  _renderGrid(year, month) {
    const grid = this.shadowRoot.getElementById("sg-grid");
    if (!grid) return;

    const today = new Date();
    const todayStr = _isoDate(today);

    const firstDow = new Date(year, month, 1).getDay(); // 0=Sun
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    // Build cells
    let html = "";

    // Leading empty cells
    for (let i = 0; i < firstDow; i++) {
      html += `<div class="sg-cell sg-empty"></div>`;
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const mm = String(month + 1).padStart(2, "0");
      const dd = String(d).padStart(2, "0");
      const dateKey = `${year}-${mm}-${dd}`;
      const score = this._scoreMap[dateKey]; // undefined if no data
      const t = _tier(score !== undefined ? score : null);
      const isToday = dateKey === todayStr;

      const badgeHtml =
        t.badge !== null
          ? `<div class="sg-badge" style="background:${t.badge};color:${t.badgeText}">${Math.round(score)}</div>`
          : `<div class="sg-badge sg-badge-missing">M</div>`;

      html += `
        <div class="sg-cell ${isToday ? "sg-today" : ""}"
             style="background:${t.pill}">
          <span class="sg-day-num" style="color:${t.dayColor}">${d}</span>
          ${badgeHtml}
        </div>`;
    }

    grid.innerHTML = html;
    this._updateTitle(year, month);
  }

  // Helpers ------------------------------------------------------------------

  _updateTitle(year, month) {
    const el = this.shadowRoot.getElementById("sg-title");
    if (el) el.textContent = `${MONTH_NAMES[month]} ${year}`;
  }

  _setLoading(on) {
    this._loading = on;
    const grid = this.shadowRoot.getElementById("sg-grid");
    if (!grid) return;
    if (on) {
      grid.innerHTML = `<div class="sg-loading"><div class="sg-spinner"></div></div>`;
    }
  }

  // CSS ----------------------------------------------------------------------

  _css() {
    return `
      :host { display: block; }

      ha-card {
        padding: 16px 14px 14px;
        background: var(--card-background-color, #ffffff);
        border-radius: var(--ha-card-border-radius, 14px);
        color: var(--primary-text-color, #222);
        font-family: var(--paper-font-body1_-_font-family, Roboto, sans-serif);
        box-shadow: var(--ha-card-box-shadow, 0 2px 8px rgba(0,0,0,.08));
      }

      /* ---- Header ---- */
      .sg-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 14px;
      }
      .sg-center-nav {
        display: flex;
        align-items: center;
        gap: 12px;
      }
      .sg-title {
        font-size: 1.05rem;
        font-weight: 700;
        letter-spacing: 0.01em;
        color: var(--primary-text-color);
      }
      .sg-today-btn {
        background: var(--secondary-background-color, #f5f5f5);
        border: 1px solid var(--divider-color, #e0e0e0);
        color: var(--primary-text-color);
        border-radius: 12px;
        padding: 4px 10px;
        font-size: 0.75rem;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.15s;
        font-family: inherit;
      }
      .sg-today-btn:hover {
        background: var(--divider-color, #e0e0e0);
      }
      .sg-nav {
        background: none;
        border: none;
        cursor: pointer;
        font-size: 1.6rem;
        line-height: 1;
        color: var(--secondary-text-color, #757575);
        padding: 0 6px;
        border-radius: 50%;
        transition: color 0.18s, background 0.18s;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 36px;
        height: 36px;
      }
      .sg-nav:hover {
        color: var(--primary-text-color);
        background: var(--secondary-background-color, #f5f5f5);
      }

      /* ---- Day-of-week header ---- */
      .sg-dow-row {
        display: grid;
        grid-template-columns: repeat(7, 1fr);
        margin-bottom: 8px;
      }
      .sg-dow {
        text-align: center;
        font-size: 0.72rem;
        font-weight: 700;
        text-transform: uppercase;
        color: var(--secondary-text-color, #9e9e9e);
        padding: 2px 0;
        letter-spacing: 0.04em;
      }

      /* ---- Day grid ---- */
      .sg-grid {
        display: grid;
        grid-template-columns: repeat(7, 1fr);
        gap: 6px;
      }

      /* ---- Individual day cell (pill shape) ---- */
      .sg-cell {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 5px;
        padding: 8px 4px;
        min-height: 64px;
        border-radius: 999px;   /* pill */
        transition: transform 0.15s, box-shadow 0.15s;
        cursor: default;
        box-sizing: border-box;
      }
      .sg-cell:not(.sg-empty):hover {
        transform: translateY(-2px);
        box-shadow: 0 4px 12px rgba(0,0,0,0.15);
        z-index: 2;
      }
      .sg-empty {
        background: transparent !important;
      }

      /* Today gets a dark border ring */
      .sg-today {
        outline: 2.5px solid var(--primary-text-color, #222);
        outline-offset: -2px;
      }

      /* Day number */
      .sg-day-num {
        font-size: 0.85rem;
        font-weight: 700;
        line-height: 1;
      }

      /* Score badge circle */
      .sg-badge {
        width: 30px;
        height: 30px;
        border-radius: 50%;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 0.65rem;
        font-weight: 800;
        line-height: 1;
        letter-spacing: -0.02em;
        flex-shrink: 0;
      }
      .sg-badge-missing {
        background: #bdbdbd;
        color: #ffffff;
        font-size: 0.7rem;
        font-weight: 700;
      }

      /* ---- Loading ---- */
      .sg-loading {
        grid-column: 1 / -1;
        display: flex;
        justify-content: center;
        align-items: center;
        padding: 40px 0;
      }
      .sg-spinner {
        width: 28px;
        height: 28px;
        border: 3px solid var(--divider-color, #e0e0e0);
        border-top-color: var(--primary-color, #03a9f4);
        border-radius: 50%;
        animation: sg-spin 0.8s linear infinite;
      }
      @keyframes sg-spin { to { transform: rotate(360deg); } }

      /* ---- Legend ---- */
      .sg-legend {
        display: flex;
        flex-wrap: wrap;
        gap: 8px 18px;
        margin-top: 14px;
        padding-top: 10px;
        border-top: 1px solid var(--divider-color, #e0e0e0);
      }
      .sg-legend-item {
        display: flex;
        align-items: center;
        gap: 5px;
        font-size: 0.72rem;
        color: var(--secondary-text-color, #757575);
      }
      .sg-legend-dot {
        width: 12px;
        height: 12px;
        border-radius: 50%;
        flex-shrink: 0;
      }
    `;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Format a Date as "YYYY-MM-DD" */
function _isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Parse a numeric score from a HA CalendarEvent produced by calendar.py.
 * Summary:      "Signsbeat: 82 – Good"
 * Description:  "Health Score: 82\nStatus: Good\nDate: 2026-03-30"
 */
function _parseScore(ev) {
  if (ev.description) {
    const m = ev.description.match(/Health Score:\s*(\d+)/i);
    if (m) return parseInt(m[1], 10);
  }
  if (ev.summary) {
    const m = ev.summary.match(/:\s*(\d+)/);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}

// ---------------------------------------------------------------------------
// signsbeat-panel — full-page sidebar panel element
// HA's ha-panel-custom sets: hass, narrow, route, panel (with panel.config)
// ---------------------------------------------------------------------------
class SignsbeatSidebarPanel extends HTMLElement {
  constructor() {
    super();
    this._hass = null;
    this._card = null;
    this._config = {};
  }

  set hass(hass) {
    this._hass = hass;
    if (this._card) this._card.hass = hass;
  }

  set panel(panel) {
    this._config = (panel && panel.config) || {};
    this._init();
  }

  // HA may call setProperties instead of individual setters
  setProperties({ hass, panel }) {
    if (panel) {
      this._config = panel.config || {};
      this._init();
    }
    if (hass) {
      this._hass = hass;
      if (this._card) this._card.hass = hass;
    }
  }

  _init() {
    if (this._card) return; // already built

    this.style.cssText =
      "display:block;padding:16px;box-sizing:border-box;max-width:960px;margin:0 auto";

    this._card = document.createElement("signsbeat-calendar-card");
    this._card.setConfig({
      calendar_entity: this._config.calendar_entity || "",
    });
    if (this._hass) this._card.hass = this._hass;
    this.appendChild(this._card);
  }
}

if (!customElements.get("signsbeat-calendar-card")) {
  customElements.define("signsbeat-calendar-card", SignsbeatCalendarCard);
}
if (!customElements.get("signsbeat-panel")) {
  customElements.define("signsbeat-panel", SignsbeatSidebarPanel);
}

// ---------------------------------------------------------------------------
// Register card with the Lovelace card picker
// ---------------------------------------------------------------------------
window.customCards = window.customCards || [];
if (!window.customCards.find((c) => c.type === "signsbeat-calendar-card")) {
  window.customCards.push({
    type: "signsbeat-calendar-card",
    name: "Signsbeat Health Calendar",
    description:
      "Pill-style daily wellness score calendar. Fetches any month on demand.",
    preview: false,
  });
}
