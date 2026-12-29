const NodeHelper = require("node_helper");
const fs         = require("fs");
const path       = require("path");

module.exports = NodeHelper.create({
  start () {
    console.log("[MMM-ShellyEMMeter] node_helper started");
    this._uri       = null;   // URL oggetto configurato dal client
    this._fetching  = false;  // guard: evita fetch sovrapposte
    this._dailyFile = path.join(__dirname, "daily.json");
    this._daily     = this._loadDaily();
  },

  // ─── Totali giornalieri ──────────────────────────────────────────────────
  // Lo Shelly espone contatori cumulativi (Wh). Si salva il valore di partenza
  // del giorno in daily.json e si calcola la differenza.

  _today () {
    const d   = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  },

  _loadDaily () {
    try {
      return JSON.parse(fs.readFileSync(this._dailyFile, "utf8"));
    } catch {
      return null;
    }
  },

  _saveDaily () {
    fs.writeFile(this._dailyFile, JSON.stringify(this._daily), (err) => {
      if (err) console.error("[MMM-ShellyEMMeter] salvataggio daily.json fallito:", err.message);
    });
  },

  /** Restituisce i Wh del giorno { prod, imp, exp } o null se i dati mancano. */
  _updateDaily (data) {
    const grid = data?.emeters?.[0];
    const pv   = data?.emeters?.[1];
    if (!grid || !pv) return null;

    const cur = { imp: grid.total, exp: grid.total_returned, prod: pv.total };
    if (![cur.imp, cur.exp, cur.prod].every(Number.isFinite)) return null;

    const today = this._today();
    const b     = this._daily;
    // Nuovo giorno, primo avvio o contatori azzerati (riavvio Shelly): nuova base
    if (!b || b.date !== today || cur.imp < b.imp || cur.exp < b.exp || cur.prod < b.prod) {
      this._daily = { date: today, ...cur };
      this._saveDaily();
    }

    return {
      prod: cur.prod - this._daily.prod,
      imp:  cur.imp  - this._daily.imp,
      exp:  cur.exp  - this._daily.exp,
    };
  },

  /** Restituisce un AbortSignal con timeout. Compatibile con Node < 17. */
  _timeoutSignal (ms) {
    if (typeof AbortSignal?.timeout === "function") return AbortSignal.timeout(ms);
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), ms);
    return ctrl.signal;
  },

  socketNotificationReceived (notification, payload) {
    if (notification === "CONFIG") {
      try {
        const u = new URL(payload.localuri);
        if (u.protocol !== "http:" && u.protocol !== "https:") {
          throw new Error(`protocollo non consentito: ${u.protocol}`);
        }
        this._uri = u;
        console.log("[MMM-ShellyEMMeter] URI configurato:", this._uri.href);
      } catch (e) {
        console.error("[MMM-ShellyEMMeter] localuri non valido:", e.message);
      }
      return;
    }

    if (notification === "SHELLYEM") {
      if (!this._uri) {
        console.warn("[MMM-ShellyEMMeter] richiesta ignorata: CONFIG mancante");
        return;
      }
      if (this._fetching) {
        console.warn("[MMM-ShellyEMMeter] fetch precedente ancora in corso, saltata");
        return;
      }

      this._fetching = true;

      fetch(this._uri, { method: "GET", signal: this._timeoutSignal(5000) })
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          data.daily = this._updateDaily(data);
          this.sendSocketNotification("ShellyEMData", data);
        })
        .catch((err) => {
          const msg = err?.message ?? String(err);
          console.error("[MMM-ShellyEMMeter] fetch error:", msg);
          this.sendSocketNotification("ShellyEMError", { message: msg });
        })
        .finally(() => {
          this._fetching = false;
        });
    }
  },
});
