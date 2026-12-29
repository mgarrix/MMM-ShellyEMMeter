Module.register("MMM-ShellyEMMeter", {
  everySeconds: 5,

  ShellyEMDataObj: {
    voltage: 0,
    power1: 0,
    total1: 0,
    total_returned1: 0,
    power2: 0,
    total2: 0,
    total_returned2: 0
  },

  config: null,
  domCreated: false,
  domElements: null,
  daily: null,          // Wh del giorno { prod, imp, exp } calcolati dal node_helper

  // SVG layout constants (all in SVG user units)
  G: {
    W: 280, H: 228,
    r: 46, sw: 7,
    prod:   { x: 140, y: 60  },
    cons:   { x: 58,  y: 180 },
    grid:   { x: 222, y: 180 },
    center: { x: 140, y: 145 },
    // Connection endpoints (arc outer edge + 6px, toward center)
    eProd:  { x: 140,   y: 112   },
    eCons:  { x: 105.8, y: 159.6 },
    eGrid:  { x: 174.2, y: 159.6 },
    // Colonna totali giornalieri a destra del gauge produzione
    tot:    { x: 200, valX: 270, y0: 22, step: 18 }
  },

  // Colori: [inizio sfumatura, fine sfumatura] per gli archi, tinta piena per testi e flussi
  C: {
    prod:    { grad: ["#a35f00", "#ffcc4d"], solid: "#f0a500" },
    solar:   { grad: ["#1b55b0", "#6cc8ff"], solid: "#4a9eff" },
    gridIn:  { grad: ["#9e1c1c", "#ff6e6e"], solid: "#ff4444" },
    gridOut: { grad: ["#0a7a30", "#5dff95"], solid: "#00cc44" },
    track:   "#222222"
  },

  // Sfumatura barra tensione (posizione %, [r,g,b]) – deve coincidere con il CSS
  VOLTAGE_STOPS: [
    [0,   [229,  83,  61]],
    [25,  [232, 180,  58]],
    [50,  [ 60, 207, 110]],
    [75,  [232, 180,  58]],
    [100, [229,  83,  61]]
  ],

  defaults: {
    message: "Please setup config.js",
    maxProduction: 1500,   // W
    maxGrid:       3300,   // W
  },

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  init () {
    Log.log(`${this.name} is in init!`);
  },

  start () {
    Log.log(`Starting module: ${this.name}`);
    this.voltageBounds = this.computeVoltageBounds(this.config.voltageScale);
    const r = this.G.r;
    this.gaugeCirc  = 2 * Math.PI * r;
    this.gaugeTrack = this.gaugeCirc * 0.75;      // lunghezza dell'arco di 270°
    this.uid        = String(this.identifier).replace(/[^\w-]/g, "");
  },

  loaded (callback) {
    Log.log(`${this.name} is loaded!`);
    callback();
  },

  getTranslations () {
    return {
      en: "translations/en.json",
      it: "translations/it.json",
    };
  },

  getStyles () {
    return ["MMM-ShellyEM.css"];
  },


  // ─── Helpers ──────────────────────────────────────────────────────────────

  computeVoltageBounds (cfg = {}) {
    const nominal = Number(cfg.nominal) || 230;
    const tol     = Number(cfg.tolerancePercent);
    if (Number.isFinite(cfg.min) && Number.isFinite(cfg.max)) {
      return { min: cfg.min, max: cfg.max };
    }
    const t = Number.isFinite(tol) ? tol : 10;
    return {
      min: +(nominal * (1 - t / 100)).toFixed(1),
      max: +(nominal * (1 + t / 100)).toFixed(1),
    };
  },

  clamp01 (v) {
    return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
  },

  /** Path SVG dell'arco di 270° (da in basso a sinistra, in senso orario). */
  arcPath () {
    const r = this.G.r;
    const k = (r * Math.SQRT1_2).toFixed(2);
    return `M -${k} ${k} A ${r} ${r} 0 1 1 ${k} ${k}`;
  },

  /** stroke-dasharray per un tratto lungo `len` che parte dall'inizio dell'arco. */
  dash (len) {
    return `${len.toFixed(1)} ${(this.gaugeCirc).toFixed(1)}`;
  },

  /** stroke-dasharray string for a gauge arc. */
  arcDash (value, maxValue) {
    return this.dash(this.gaugeTrack * this.clamp01(value / maxValue));
  },

  /** Rotazione (gradi) del punto luminoso in cima all'arco. */
  tipAngle (pct) {
    return 135 + this.clamp01(pct) * 270;
  },

  setTip (el, pct) {
    if (!el) return;
    el.style.transform = `rotate(${this.tipAngle(pct).toFixed(1)}deg)`;
    el.style.opacity   = pct > 0.005 ? "1" : "0";
  },

  /** CSS animation-duration: faster = more power flowing. */
  flowSpeed (power) {
    const s = Math.max(0.3, 1.5 / (1 + Math.abs(power) / 1000));
    return `${s.toFixed(1)}s`;
  },

  /** Stroke colour for the consumption flow line.
   *  green = solar only, red = grid only, blue = both. */
  consFlowColor (prod, grid, th = 50) {
    if (prod > th && grid > th) return "#4a9eff";   // rete + solare → blu
    if (prod > th)              return "#00cc44";   // solo solare  → verde
    return "#ff4444";                               // solo rete    → rosso
  },

  setFlow (el, active, speed) {
    if (!el) return;
    if (active) {
      el.style.animationDuration = speed ?? "0.8s";
      el.classList.add("flow-active");
    } else {
      el.classList.remove("flow-active");
    }
  },

  /** Fa scorrere il numero mostrato fino al nuovo valore. */
  animateNumber (el, target, format = (v) => String(Math.round(v))) {
    if (!el) return;
    if (el._raf) cancelAnimationFrame(el._raf);
    const from = Number.isFinite(el._val) ? el._val : target;
    const t0   = performance.now();
    const dur  = 900;
    const step = (now) => {
      const t    = Math.min(1, (now - t0) / dur);
      const ease = 1 - Math.pow(1 - t, 3);
      const v    = from + (target - from) * ease;
      el._val        = v;
      el.textContent = format(v);
      if (t < 1) el._raf = requestAnimationFrame(step);
    };
    el._raf = requestAnimationFrame(step);
  },

  formatKWh (wh) {
    return Number.isFinite(wh) ? (wh / 1000).toFixed(2) : "–";
  },

  // ─── Notifications ────────────────────────────────────────────────────────

  notificationReceived (notification, payload, sender) {
    if (notification === "ALL_MODULES_STARTED") {
      this.sendSocketNotification("CONFIG", this.config);
    }
    if (sender?.name === "clock") {
      this.everySeconds--;
      if (this.everySeconds <= 0) {
        this.everySeconds = this.config.refreshInterval;
        this.sendSocketNotification("SHELLYEM");
      }
    }
  },

  socketNotificationReceived (notification, payload) {
    Log.log(`${this.name} socket notification: ${notification}`);
    if (notification === "ShellyEMData") {
      this.ShellyEMDataObj.voltage         = payload.emeters[0].voltage;
      this.ShellyEMDataObj.power1          = payload.emeters[0].power;
      this.ShellyEMDataObj.power2          = payload.emeters[1].power;
      this.ShellyEMDataObj.total1          = payload.emeters[0].total;
      this.ShellyEMDataObj.total_returned1 = payload.emeters[0].total_returned;
      this.ShellyEMDataObj.total2          = payload.emeters[1].total;
      this.ShellyEMDataObj.total_returned2 = payload.emeters[1].total_returned;
      this.daily                           = payload.daily ?? null;

      if (this.domCreated) {
        this.updateValues();
      } else {
        this.updateDom(150);
      }
    }
  },

  // ─── Update (no DOM rebuild) ───────────────────────────────────────────────

  currentValues () {
    const prod    = Math.max(0, this.ShellyEMDataObj.power2);
    const grid    = this.ShellyEMDataObj.power1;
    const cons    = Math.max(0, prod + grid);
    const maxProd = this.config.maxProduction ?? this.defaults.maxProduction;
    const maxGrid = this.config.maxGrid       ?? this.defaults.maxGrid;
    return { prod, grid, cons, maxProd, maxGrid, maxCons: maxProd + maxGrid };
  },

  updateValues () {
    if (!this.domElements) {
      this.cacheElements();
      if (!this.domElements) {
        Log.log(`${this.name} – DOM elements not found, rebuilding`);
        this.domCreated = false;
        this.updateDom(150);
        return;
      }
    }

    const de = this.domElements;
    const { prod, grid, cons, maxProd, maxGrid, maxCons } = this.currentValues();

    if (de.arcProd) {
      de.arcProd.setAttribute("stroke-dasharray", this.arcDash(prod, maxProd));
      this.setTip(de.tipProd, prod / maxProd);
      this.animateNumber(de.valProd, prod);
    }
    this.updateConsGauge(cons, grid, maxCons);
    this.updateGridGauge(grid, maxGrid);
    this.updateTotals();
    this.updateVoltage();

    const th = 50;
    this.setFlow(de.flowProd,    prod > th,   this.flowSpeed(prod));
    this.setFlow(de.flowCons,    cons > th,   this.flowSpeed(cons));
    this.setFlow(de.flowGridIn,  grid > th,   this.flowSpeed(grid));
    this.setFlow(de.flowGridOut, grid < -th,  this.flowSpeed(grid));

    // Colore dinamico flusso consumo
    if (de.flowCons) {
      de.flowCons.style.stroke = this.consFlowColor(prod, grid, th);
    }
  },

  /** Lunghezze dei due tratti dell'arco consumo: quota solare + quota rete. */
  consSplit (cons, grid, maxCons) {
    const gridShare  = Math.max(0, grid);
    const solarShare = cons - gridShare;
    return {
      solarLen:   this.gaugeTrack * this.clamp01(solarShare / maxCons),
      gridConLen: this.gaugeTrack * this.clamp01(gridShare  / maxCons),
    };
  },

  updateConsGauge (cons, grid, maxCons) {
    const de = this.domElements;
    if (!de.arcCons) return;
    const { solarLen, gridConLen } = this.consSplit(cons, grid, maxCons);

    de.arcCons.setAttribute("stroke-dasharray", this.dash(solarLen));
    this.setTip(de.tipCons, (solarLen + gridConLen) / this.gaugeTrack);
    this.animateNumber(de.valCons, cons);

    const el2 = de.arcCons2;
    if (!el2) return;
    el2.setAttribute("stroke-dasharray",  this.dash(gridConLen));
    el2.setAttribute("stroke-dashoffset", (-solarLen).toFixed(1));
    el2.style.opacity = gridConLen >= 1 ? "1" : "0";
  },

  updateGridGauge (grid, maxGrid) {
    const de = this.domElements;
    if (!de.arcGrid) return;
    const key = grid < 0 ? "gridOut" : "gridIn";
    de.arcGrid.setAttribute("stroke-dasharray", this.arcDash(Math.abs(grid), maxGrid));
    de.arcGrid.setAttribute("stroke", `url(#${this.uid}-g-${key})`);
    this.setTip(de.tipGrid, Math.abs(grid) / maxGrid);
    this.animateNumber(de.valGrid, Math.abs(grid));
    de.valGrid.style.fill = this.C[key].solid;
  },

  /** Consumo del giorno (Wh) = prodotto + prelevato − immesso. */
  dailyCons (d) {
    if (!d) return NaN;
    return Math.max(0, d.prod + d.imp - d.exp);
  },

  updateTotals () {
    const de = this.domElements;
    if (!de.totProd) return;
    const d = this.daily;
    de.totProd.textContent = this.formatKWh(d?.prod);
    de.totCons.textContent = this.formatKWh(this.dailyCons(d));
    de.totImp.textContent  = this.formatKWh(d?.imp);
    de.totExp.textContent  = this.formatKWh(d?.exp);
  },

  /** Colore della barra tensione alla percentuale data (0-100). */
  voltageColor (pct) {
    const stops = this.VOLTAGE_STOPS;
    for (let i = 1; i < stops.length; i++) {
      const [p1, c1] = stops[i];
      if (pct <= p1) {
        const [p0, c0] = stops[i - 1];
        const t = (pct - p0) / (p1 - p0);
        const c = c0.map((v, j) => Math.round(v + (c1[j] - v) * t));
        return `rgb(${c.join(",")})`;
      }
    }
    return `rgb(${stops[stops.length - 1][1].join(",")})`;
  },

  updateVoltage () {
    const de = this.domElements;
    if (!de?.voltageIndicator) return;
    const v    = this.ShellyEMDataObj.voltage;
    const minV = this.voltageBounds?.min ?? 195;
    const maxV = this.voltageBounds?.max ?? 255;
    const pct  = Math.max(0, Math.min(100, ((v - minV) / (maxV - minV)) * 100));
    const color = this.voltageColor(pct);

    de.voltageIndicator.style.left = `${pct}%`;
    de.voltageIndicator.style.setProperty("--vcolor", color);

    de.voltageValue.style.left        = `${pct}%`;
    de.voltageValue.textContent       = `${v} V`;
    de.voltageValue.style.borderColor = color;
    de.voltageValue.style.setProperty("--vcolor", color);
  },

  // ─── DOM Build ────────────────────────────────────────────────────────────

  getDom () {
    const wrapper = document.createElement("div");
    wrapper.className = "shellyEMWrapper";

    const v = this.currentValues();

    wrapper.innerHTML =
      `<div class="voltage-bar-container">
         <div class="voltage-bar">
           <div class="voltage-gradient"></div>
           <div class="voltage-indicator" id="shellyem-voltage-indicator"></div>
           <div class="voltage-value"      id="shellyem-voltage-value">${this.ShellyEMDataObj.voltage} V</div>
         </div>
       </div>` +
      this.buildTriangleSVG(v);

    this.domCreated = true;

    setTimeout(() => {
      this.cacheElements();
      this.updateValues();
    }, 100);

    return wrapper;
  },

  buildTriangleSVG ({ prod, grid, cons, maxProd, maxGrid, maxCons }) {
    const g   = this.G;
    const C   = this.C;
    const uid = this.uid;
    const { r, sw } = g;
    const arc = this.arcPath();

    const th  = 50;

    const gridKey = grid < 0 ? "gridOut" : "gridIn";

    const iconProd = this.file("svg/Panels.svg");
    const iconCons = this.file("svg/Home.svg");
    const iconGrid = this.file("svg/Grid.svg");

    // Sfumature degli archi (coordinate locali del gauge: da sinistra a destra)
    const gradDef = (key) => `
        <linearGradient id="${uid}-g-${key}" gradientUnits="userSpaceOnUse"
          x1="${-r}" y1="0" x2="${r}" y2="0">
          <stop offset="0" stop-color="${C[key].grad[0]}"/>
          <stop offset="1" stop-color="${C[key].grad[1]}"/>
        </linearGradient>`;

    const arcEl = (id, key, dash, extra = "") => `
          <path id="${id}" class="gauge-arc" d="${arc}" fill="none"
            stroke="url(#${uid}-g-${key})" stroke-width="${sw}" stroke-linecap="round"
            stroke-dasharray="${dash}" filter="url(#${uid}-glow)" ${extra}/>`;

    // valStyle: optional inline style; arc2: optional second arc {key,dash,offset,hidden}
    const makeGauge = (gp, key, dash, pct, value, iconUrl, id, opts = {}) => {
      const { valStyle = "", arc2 = null } = opts;
      const styleAttr = valStyle ? ` style="${valStyle}"` : "";
      const arc2El    = arc2
        ? arcEl(`shellyem-arc2-${id}`, arc2.key, arc2.dash,
          `stroke-dashoffset="${arc2.offset}" style="opacity:${arc2.hidden ? 0 : 1}"`)
        : "";
      return `
        <g transform="translate(${gp.x},${gp.y})">
          <path d="${arc}" fill="none" stroke="${C.track}" stroke-width="${sw}" stroke-linecap="round"/>
          ${arcEl(`shellyem-arc-${id}`, key, dash)}${arc2El}
          <g id="shellyem-tip-${id}" class="gauge-tip"
            style="transform:rotate(${this.tipAngle(pct).toFixed(1)}deg);opacity:${pct > 0.005 ? 1 : 0}">
            <circle cx="${r}" cy="0" r="2.6" class="gauge-tip-dot" filter="url(#${uid}-glow)"/>
          </g>
          <text x="0" y="-24" text-anchor="middle" class="gauge-unit">W</text>
          <text id="shellyem-val-${id}" x="0" y="0"
            text-anchor="middle" dominant-baseline="middle"
            class="gauge-value"${styleAttr}>${Math.round(value)}</text>
          <image href="${iconUrl}" x="-10" y="22" width="20" height="20" style="filter:invert(1)"/>
        </g>`;
    };

    // Consumption split: solar share (blue) + grid withdrawal share (red)
    const { solarLen, gridConLen } = this.consSplit(cons, grid, maxCons);
    const arc2Cons = {
      key:    "gridIn",
      dash:   this.dash(gridConLen),
      offset: (-solarLen).toFixed(1),   // tratto rete subito dopo quello solare
      hidden: gridConLen < 1
    };

    return `
    <div class="shellyEM-svg-stack">
    <svg viewBox="0 0 ${g.W} ${g.H}" class="shellyEM-triangle-svg">
      <defs>
        ${["prod", "solar", "gridIn", "gridOut"].map(gradDef).join("")}
        <filter id="${uid}-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="2" result="blur"/>
          <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>

      <!-- Connection lines -->
      <line class="conn-line" x1="${g.eProd.x}" y1="${g.eProd.y}" x2="${g.center.x}" y2="${g.center.y}"/>
      <line class="conn-line" x1="${g.eCons.x}" y1="${g.eCons.y}" x2="${g.center.x}" y2="${g.center.y}"/>
      <line class="conn-line" x1="${g.eGrid.x}" y1="${g.eGrid.y}" x2="${g.center.x}" y2="${g.center.y}"/>

      <!-- Center node -->
      <circle cx="${g.center.x}" cy="${g.center.y}" r="4" class="center-dot"/>

      ${this.buildTotals(iconProd, iconCons, iconGrid)}

      ${makeGauge(g.prod, "prod", this.arcDash(prod, maxProd), prod / maxProd, prod, iconProd, "prod")}
      ${makeGauge(g.cons, "solar", this.dash(solarLen), (solarLen + gridConLen) / this.gaugeTrack,
                  cons, iconCons, "cons", { arc2: arc2Cons })}
      ${makeGauge(g.grid, gridKey, this.arcDash(Math.abs(grid), maxGrid), Math.abs(grid) / maxGrid,
                  Math.abs(grid), iconGrid, "grid", { valStyle: `fill:${C[gridKey].solid}` })}
    </svg>
    ${this.buildFlowLayer(prod, grid, cons, th)}
    </div>`;
  },

  /** Colonna dei totali giornalieri (kWh) a destra del gauge produzione. */
  buildTotals (iconProd, iconCons, iconGrid) {
    const t   = this.G.tot;
    const d   = this.daily;
    const row = (i) => t.y0 + t.step * (i + 1);        // baseline della riga i
    const ico = (url, i) =>
      `<image href="${url}" x="${t.x}" y="${row(i) - 12}" width="14" height="14" class="tot-icon"/>`;
    const val = (id, cls, wh, i) =>
      `<text id="${id}" x="${t.valX}" y="${row(i)}" text-anchor="end" class="tot-val ${cls}">${this.formatKWh(wh)}</text>`;
    const arrow = (sym, cls, i) =>
      `<text x="${t.x + 22}" y="${row(i)}" class="tot-arrow ${cls}">${sym}</text>`;
    return `
      <g class="shellyem-totals">
        <text x="${t.x}" y="${t.y0}" class="tot-label">${this.translate("TODAY").toUpperCase()} · kWh</text>
        ${ico(iconProd, 0)}${val("shellyem-tot-prod", "tot-prod", d?.prod, 0)}
        ${ico(iconGrid, 1)}${arrow("↓", "tot-imp", 1)}${val("shellyem-tot-imp", "tot-imp", d?.imp, 1)}
        ${arrow("↑", "tot-exp", 2)}${val("shellyem-tot-exp", "tot-exp", d?.exp, 2)}
        ${ico(iconCons, 3)}${val("shellyem-tot-cons", "tot-cons", this.dailyCons(d), 3)}
      </g>`;
  },

  /** Particelle in un SVG separato sovrapposto: l'animazione continua non
   *  costringe il browser a ridisegnare archi e filtri dell'SVG principale. */
  buildFlowLayer (prod, grid, cons, th) {
    const g   = this.G;
    const c   = g.center;
    const on  = (b) => (b ? "flow-active" : "");
    return `
    <svg viewBox="0 0 ${g.W} ${g.H}" class="shellyEM-flow-layer" aria-hidden="true">
      <!-- Production → Center -->
      <line id="shellyem-flow-prod"     class="flow-line flow-prod     ${on(prod > th)}"
        x1="${g.eProd.x}" y1="${g.eProd.y}" x2="${c.x}" y2="${c.y}"/>
      <!-- Center → Consumption -->
      <line id="shellyem-flow-cons"     class="flow-line flow-cons     ${on(cons > th)}"
        style="stroke:${this.consFlowColor(prod, grid, th)}"
        x1="${c.x}" y1="${c.y}" x2="${g.eCons.x}" y2="${g.eCons.y}"/>
      <!-- Grid → Center (prelievo) -->
      <line id="shellyem-flow-grid-in"  class="flow-line flow-grid-in  ${on(grid > th)}"
        x1="${g.eGrid.x}" y1="${g.eGrid.y}" x2="${c.x}" y2="${c.y}"/>
      <!-- Center → Grid (immissione) -->
      <line id="shellyem-flow-grid-out" class="flow-line flow-grid-out ${on(grid < -th)}"
        x1="${c.x}" y1="${c.y}" x2="${g.eGrid.x}" y2="${g.eGrid.y}"/>
    </svg>`;
  },

  cacheElements () {
    const wrapper =
      document.querySelector(`.${this.identifier} .shellyEMWrapper`) ??
      document.querySelector(".shellyEMWrapper");

    if (wrapper) {
      const q = (sel) => wrapper.querySelector(sel);
      this.domElements = {
        voltageIndicator: q("#shellyem-voltage-indicator"),
        voltageValue:     q("#shellyem-voltage-value"),
        arcProd:          q("#shellyem-arc-prod"),
        arcCons:          q("#shellyem-arc-cons"),
        arcCons2:         q("#shellyem-arc2-cons"),
        arcGrid:          q("#shellyem-arc-grid"),
        tipProd:          q("#shellyem-tip-prod"),
        tipCons:          q("#shellyem-tip-cons"),
        tipGrid:          q("#shellyem-tip-grid"),
        valProd:          q("#shellyem-val-prod"),
        valCons:          q("#shellyem-val-cons"),
        valGrid:          q("#shellyem-val-grid"),
        totProd:          q("#shellyem-tot-prod"),
        totCons:          q("#shellyem-tot-cons"),
        totImp:           q("#shellyem-tot-imp"),
        totExp:           q("#shellyem-tot-exp"),
        flowProd:         q("#shellyem-flow-prod"),
        flowCons:         q("#shellyem-flow-cons"),
        flowGridIn:       q("#shellyem-flow-grid-in"),
        flowGridOut:      q("#shellyem-flow-grid-out"),
      };
      Log.log(`${this.name} – DOM elements cached`);
    } else {
      Log.log(`${this.name} – Could not find wrapper for caching`);
    }
  },
});
