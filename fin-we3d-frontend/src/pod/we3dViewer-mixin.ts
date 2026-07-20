/**
 * we3dExt::we3dEmbed — mixin for the FIN Graphic Builder (TypeScript v2).
 *
 * Mounts the editor page (res/web/editor/) in an iframe; the page hosts the
 * We3D player and relays the {action,params}/{cmd,data} protocol, so this
 * mixin only does FIN glue: property preflight, axon vpk resolution, upload,
 * Haystack subscriptions, and equip event handling.
 *
 * Convention (matches fin5BaseViewExt graphic-include / mjpeg):
 *   - DOM operations go through `this.view` (the underlying div).
 *   - Property setters cache state; FIN calls them BEFORE initialize
 *     (preflight) and again after (commit) — guard on `_inited`.
 */
import { parseStateRule, scrubRefs, toAxonLiteral } from "../we3d/bindings";
import { SET_EDIT_MODE, type EquipBinding } from "../we3d/protocol";

const POD_NAME = "we3dExt";
const FRAME_ORIGIN = window.location.origin;
const LOG_PREFIX = "[we3dViewer]";

// Silent by default. Set `window.WE3D_DEBUG = true` in DevTools + reload.
const WE3D_DEBUG: boolean =
  (typeof window !== "undefined" && (window as { WE3D_DEBUG?: boolean }).WE3D_DEBUG) || false;
function dbg(...args: unknown[]): void {
  if (WE3D_DEBUG) try { console.log(...args); } catch {}
}
function dwarn(...args: unknown[]): void {
  if (WE3D_DEBUG) try { console.warn(...args); } catch {}
}

function findPodBase(): string {
  try {
    const entries = performance.getEntriesByType("resource");
    for (const e of entries) {
      const n = e.name;
      const idx = n.indexOf("/" + POD_NAME + "/");
      if (idx !== -1) return n.substring(0, idx + POD_NAME.length + 2);
    }
  } catch {}
  try {
    const scripts = document.querySelectorAll<HTMLScriptElement>("script[src]");
    for (const s of Array.from(scripts)) {
      const src = s.src || "";
      const k = src.indexOf("/" + POD_NAME + "/");
      if (k !== -1) return src.substring(0, k + POD_NAME.length + 2);
    }
  } catch {}
  return "/finPod/" + POD_NAME + "/";
}

type Subscription = { ref: string; stop(): void };

// The mixin controller: FIN applies `proto` onto its view controller, so
// `this` in every method carries our state plus the FIN surface.
interface Ctl {
  view?: HTMLElement | null;
  dispatchChangeEvent?(name: string, value: unknown): void;

  _inited: boolean;
  _iframe: HTMLIFrameElement | null;
  _iframeHost: HTMLElement | null;
  _iframeShield: HTMLElement | null;
  _ready: boolean;
  _pendingFlush: boolean;
  _rafId: number;
  _vpkFileRef: string;
  _vpkPath: string;
  _editMode: boolean;
  _tag: string;
  _equipBindingsRaw?: string;
  _equipBindings: EquipBinding[];
  _bindingByEquip: Record<string, EquipBinding>;
  _subscriptions: Subscription[];
  _queue: Map<string, [string, string, unknown]>;
  _onMessage: (ev: MessageEvent) => void;

  vpkFileRef: string;
  vpkPath: string;
  editMode: boolean;
  tag: string;
  equipBindingsJson: string;

  _normalizeVpkUrl(raw: unknown): string | null;
  _unwrapHaystackValue(v: unknown): unknown;
  _extractScalar(g: unknown): unknown;
  _resolveOpenFile(): Promise<string | null>;
  _mountIframe(openFile: string): void;
  _reloadScene(): void;
  _renderUploadPrompt(): void;
  _uploadVpk(file: File, btn: HTMLButtonElement, status: HTMLElement): void;
  _post(action: string, params: unknown): void;
  _postEditMode(): void;
  _enqueueSet(target: string, key: string, value: unknown): void;
  _flush(): void;
  _subscribe(ref: string | undefined, cb: (v: unknown) => void): void;
  _tearDownSubscriptions(): void;
  _wireBindings(): void;
  _wireColor(b: EquipBinding): void;
  _handleMessage(ev: MessageEvent): void;
  _onEquipClick(d: { equipId?: string }): void;
  _onCtrlChange(d: { equipId?: string; value?: unknown }): void;
  _onPositionSaved(d: { equipId?: string; position?: unknown }): void;
}

const mixin = {
  name: "we3dExt::we3dEmbed",
  displayName: "we3d Embed Mixin",
  proto: Object.create(Object.prototype, {
    we3dViewer: { get() { return "✓"; }, enumerable: true, configurable: false },

    // —— internal state defaults (FIN sets properties BEFORE initialize, so
    //     every _xxx field needs a safe proto default) ——
    _inited:       { value: false, enumerable: false, configurable: true, writable: true },
    _iframe:       { value: null,  enumerable: false, configurable: true, writable: true },
    _iframeHost:   { value: null,  enumerable: false, configurable: true, writable: true },
    _iframeShield: { value: null,  enumerable: false, configurable: true, writable: true },
    _ready:        { value: false, enumerable: false, configurable: true, writable: true },
    _pendingFlush: { value: false, enumerable: false, configurable: true, writable: true },
    _rafId:        { value: 0,     enumerable: false, configurable: true, writable: true },
    _vpkFileRef:   { value: "",    enumerable: false, configurable: true, writable: true },
    _vpkPath:      { value: "",    enumerable: false, configurable: true, writable: true },
    _editMode:     { value: false, enumerable: false, configurable: true, writable: true },
    _tag:          { value: "cmWe3dViewer", enumerable: false, configurable: true, writable: true },

    initialize: {
      value(this: Ctl) {
        dbg(LOG_PREFIX, "initialize start", { view: !!this.view });
        this._subscriptions = [];
        this._queue = new Map();
        // Lazy init: setters may run before initialize — don't clobber a
        // binding map the preflight pass already filled.
        if (!this._equipBindings) this._equipBindings = [];
        if (!this._bindingByEquip) this._bindingByEquip = Object.create(null);
        this._onMessage = this._handleMessage.bind(this);

        const v = this.view;
        if (v && v.style) {
          if (!v.style.position) v.style.position = "relative";
          v.style.overflow = "hidden";
          v.style.background = "#1a1a1a";
        }
        window.addEventListener("message", this._onMessage);

        this._inited = true;
        if (this._vpkFileRef || this._vpkPath) this._reloadScene();
        else this._renderUploadPrompt();
        dbg(LOG_PREFIX, "initialize done");
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— Property bindings (preflight-safe setters) ——————————————
    vpkFileRef: {
      get(this: Ctl) { return this._vpkFileRef; },
      set(this: Ctl, val: unknown) {
        const v = val != null ? String(val) : "";
        if (this._vpkFileRef === v) return;
        this._vpkFileRef = v;
        this.dispatchChangeEvent?.("vpkFileRef", v);
        dbg(LOG_PREFIX, "vpkFileRef =", v, "inited=", this._inited);
        if (this._inited) this._reloadScene();
      },
      enumerable: true, configurable: true,
    },

    vpkPath: {
      get(this: Ctl) { return this._vpkPath; },
      set(this: Ctl, val: unknown) {
        const v = val != null ? String(val) : "";
        if (this._vpkPath === v) return;
        this._vpkPath = v;
        this.dispatchChangeEvent?.("vpkPath", v);
        dbg(LOG_PREFIX, "vpkPath =", v, "inited=", this._inited);
        if (this._inited && !this._vpkFileRef) this._reloadScene();
      },
      enumerable: true, configurable: true,
    },

    editMode: {
      get(this: Ctl) { return this._editMode; },
      set(this: Ctl, val: unknown) {
        const v = !!val;
        if (this._editMode === v) return;
        this._editMode = v;
        this.dispatchChangeEvent?.("editMode", v);
        if (this._inited && this._ready) {
          this._enqueueSet("equips_panel", "editable", v);
          this._postEditMode();
        }
      },
      enumerable: true, configurable: true,
    },

    tag: {
      get(this: Ctl) { return this._tag; },
      set(this: Ctl, val: unknown) {
        const v = val != null ? String(val) : "";
        if (this._tag === v) return;
        this._tag = v;
        this.dispatchChangeEvent?.("tag", v);
      },
      enumerable: true, configurable: true,
    },

    equipBindingsJson: {
      get(this: Ctl) { return this._equipBindingsRaw != null ? this._equipBindingsRaw : "[]"; },
      set(this: Ctl, val: unknown) {
        const raw = val != null ? String(val) : "[]";
        if (this._equipBindingsRaw === raw) return;
        dbg(LOG_PREFIX, "equipBindingsJson SET len=" + raw.length);
        let parsed: EquipBinding[];
        try { parsed = raw ? JSON.parse(raw) : []; }
        catch (e) { dwarn(LOG_PREFIX, "equipBindingsJson parse failed:", e); return; }
        scrubRefs(parsed);
        this._equipBindingsRaw = raw;
        this._equipBindings = parsed;
        this._bindingByEquip = Object.create(null);
        for (const b of parsed) this._bindingByEquip[b.equipId] = b;
        this.dispatchChangeEvent?.("equipBindingsJson", raw);
        if (this._inited && this._ready) {
          this._tearDownSubscriptions();
          this._wireBindings();
        }
      },
      enumerable: true, configurable: true,
    },

    propertyChanged: {
      value(this: Ctl, name: string, _oldVal: unknown, newVal: unknown) {
        switch (name) {
          case "vpkFileRef":        this.vpkFileRef = newVal as string; break;
          case "vpkPath":           this.vpkPath = newVal as string; break;
          case "editMode":          this.editMode = newVal as boolean; break;
          case "tag":               this.tag = newVal as string; break;
          case "equipBindingsJson": this.equipBindingsJson = newVal as string; break;
        }
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— vpk resolution ———————————————————————————————
    _normalizeVpkUrl: {
      value(this: Ctl, raw: unknown): string | null {
        if (!raw) return null;
        let s = String(raw).trim().replace(/^['"]+|['"]+$/g, "");
        if (!s) return null;
        if (/^https?:\/\//i.test(s)) return s;
        if (s.indexOf("/finPod/") === 0 || s.indexOf("/api/") === 0) return s;
        // OS path or bare filename → basename served from pod vpks/.
        s = s.replace(/\\/g, "/");
        const slash = s.lastIndexOf("/");
        const name = slash === -1 ? s : s.substring(slash + 1);
        if (!name) return null;
        return findPodBase() + "res/web/we3d/vpks/" + name;
      },
      enumerable: false, configurable: true, writable: true,
    },

    _unwrapHaystackValue: {
      value(this: Ctl, v: unknown): unknown {
        if (v == null) return null;
        if (typeof v === "object") {
          const o = v as Record<string, unknown>;
          if (typeof o.val !== "undefined") return o.val;
          if (typeof o.value !== "undefined") return o.value;
          if (typeof o.toString === "function") {
            const s = String(v);
            if (s && s !== "[object Object]") return s;
          }
        }
        return v;
      },
      enumerable: false, configurable: true, writable: true,
    },

    _extractScalar: {
      value(this: Ctl, g: unknown): unknown {
        if (!g) return null;
        // Haystack grid shapes vary per FIN build — walk them loosely.
        const grid: any = (g as any).result || g;
        if (!grid) return null;
        try {
          const rows = grid.gridRows || grid.rows;
          const cols = grid.columns || grid.cols;
          if (!rows || !rows.length) return null;
          const row = rows[0];
          // HaystackGridRow in this FIN build holds cells in _tagsTable
          // keyed by column name.
          if (row._tagsTable) {
            const tt = row._tagsTable;
            if (tt.val != null) return this._unwrapHaystackValue(tt.val);
            if (tt.result != null) return this._unwrapHaystackValue(tt.result);
            if (cols && cols.length) {
              for (const c of cols) {
                const n = c && c.name;
                if (n && tt[n] != null) return this._unwrapHaystackValue(tt[n]);
              }
            }
          }
          const firstCol = (cols && cols[0] && cols[0].name) || "val";
          if (typeof row.getTag === "function") {
            const t = row.getTag(firstCol);
            if (t != null) return this._unwrapHaystackValue(t);
          }
          if (typeof row.get === "function") {
            const rv = row.get(firstCol);
            if (rv != null) return this._unwrapHaystackValue(rv);
          }
          if (row._tags && row._tags.length) return this._unwrapHaystackValue(row._tags[0]);
          dwarn(LOG_PREFIX, "extractScalar: unknown row shape; row keys=", Object.keys(row));
        } catch (e) { dwarn(LOG_PREFIX, "extractScalar threw:", e); }
        return null;
      },
      enumerable: false, configurable: true, writable: true,
    },

    _resolveOpenFile: {
      value(this: Ctl): Promise<string | null> {
        if (this._vpkFileRef && typeof finstack !== "undefined" && finstack) {
          const ref = String(this._vpkFileRef).replace(/\s+/g, "");
          const axon = "we3dVpkUrl(" + ref + ")";
          dbg(LOG_PREFIX, "resolving vpkFileRef via axon:", axon);
          return finstack.eval(axon).then(
            (g) => this._normalizeVpkUrl(this._extractScalar(g) || this._vpkPath),
            (err: any) => {
              console.error(LOG_PREFIX, "we3dVpkUrl eval failed:", err && err.message, err);
              return this._normalizeVpkUrl(this._vpkPath);
            },
          );
        }
        return Promise.resolve(this._normalizeVpkUrl(this._vpkPath));
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— Iframe lifecycle ————————————————————————————————
    _mountIframe: {
      value(this: Ctl, openFile: string) {
        dbg(LOG_PREFIX, "_mountIframe enter; openFile=", openFile);
        const v = this.view;
        if (!v) { dwarn(LOG_PREFIX, "no view to mount iframe"); return; }
        while (v.firstChild) v.removeChild(v.firstChild);

        const host = document.createElement("div");
        host.style.cssText =
          "position:relative;width:100%;height:100%;overflow:hidden;background:#1a1a1a;";

        const iframe = document.createElement("iframe");
        iframe.setAttribute("allow", "fullscreen");
        iframe.style.cssText = "width:100%;height:100%;border:0;display:block;";
        iframe.src =
          findPodBase() + "res/web/editor/index.html" +
          "?open=" + encodeURIComponent(openFile) +
          "&edit=" + (this._editMode ? "1" : "0");
        host.appendChild(iframe);

        // Builder-mode shield: catches mouse events so Graphic Builder can
        // select/move/resize the component. Runtime pages get no shield.
        let inBuilder = false;
        try {
          const topDoc = window.top!.document;
          inBuilder = !!(topDoc.querySelector("aux-panel") || topDoc.getElementById("appToolBar"));
        } catch { /* cross-origin — assume runtime */ }
        if (inBuilder) {
          const shield = document.createElement("div");
          shield.setAttribute("data-we3d-shield", "1");
          shield.style.cssText =
            "position:absolute;inset:0;background:transparent;pointer-events:auto;cursor:move;";
          host.appendChild(shield);
          this._iframeShield = shield;
          dbg(LOG_PREFIX, "Builder detected — installed edit-mode shield");
        } else {
          this._iframeShield = null;
        }

        v.appendChild(host);
        this._iframe = iframe;
        this._iframeHost = host;
        dbg(LOG_PREFIX, "iframe mounted →", iframe.src);
      },
      enumerable: false, configurable: true, writable: true,
    },

    _reloadScene: {
      value(this: Ctl) {
        dbg(LOG_PREFIX, "_reloadScene; vpkFileRef=", this._vpkFileRef, "vpkPath=", this._vpkPath);
        this._tearDownSubscriptions();
        if (this._iframe) {
          try { this._iframe.src = "about:blank"; } catch {}
          const host = this._iframeHost || this._iframe;
          if (host && host.parentNode) host.parentNode.removeChild(host);
          this._iframe = null;
          this._iframeHost = null;
          this._iframeShield = null;
        }
        this._ready = false;
        this._resolveOpenFile().then(
          (openFile) => {
            dbg(LOG_PREFIX, "_resolveOpenFile →", openFile);
            if (openFile) this._mountIframe(openFile);
            else this._renderUploadPrompt();
          },
          (err) => console.error(LOG_PREFIX, "_resolveOpenFile rejected:", err),
        );
      },
      enumerable: false, configurable: true, writable: true,
    },

    // Placeholder shown when no scene is set: upload a .vpk directly. On
    // success the new file-rec ref goes into vpkFileRef (persists + mounts).
    _renderUploadPrompt: {
      value(this: Ctl) {
        const v = this.view;
        if (!v) return;
        while (v.firstChild) v.removeChild(v.firstChild);

        const wrap = document.createElement("div");
        wrap.style.cssText =
          "display:flex;flex-direction:column;gap:12px;align-items:center;" +
          "justify-content:center;height:100%;color:#888;font:14px/1.4 sans-serif;" +
          "padding:16px;text-align:center;";

        const msg = document.createElement("div");
        msg.textContent = "No 3D scene set. Upload a .vpk file, or set vpkPath in the model.";
        wrap.appendChild(msg);

        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".vpk";
        input.style.display = "none";

        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = "Upload .vpk";
        btn.style.cssText =
          "padding:8px 16px;font:600 13px sans-serif;color:#fff;" +
          "background:#1e90ff;border:0;border-radius:4px;cursor:pointer;";
        btn.onclick = () => input.click();

        const status = document.createElement("div");
        status.style.cssText = "font-size:12px;color:#aaa;min-height:16px;";

        input.onchange = () => {
          const f = input.files && input.files[0];
          if (f) this._uploadVpk(f, btn, status);
        };

        wrap.appendChild(btn);
        wrap.appendChild(input);
        wrap.appendChild(status);
        v.appendChild(wrap);
      },
      enumerable: false, configurable: true, writable: true,
    },

    // Read a .vpk as base64 and hand it to the we3dUploadVpk axon func via
    // finstack.eval (authenticated session).
    _uploadVpk: {
      value(this: Ctl, file: File, btn: HTMLButtonElement, status: HTMLElement) {
        const fail = (m: string) => {
          if (status) status.textContent = m;
          if (btn) { btn.disabled = false; btn.style.opacity = "1"; }
        };
        if (typeof finstack === "undefined" || !finstack) {
          fail("finstack unavailable; cannot upload.");
          return;
        }
        // base64 travels through finstack.eval as an axon string; guard size.
        const MAX = 256 * 1024 * 1024;
        if (file.size > MAX) {
          fail("File too large (" + Math.round(file.size / 1048576) + " MB; max " + MAX / 1048576 + " MB).");
          return;
        }
        btn.disabled = true;
        btn.style.opacity = "0.6";
        status.textContent = "Uploading " + file.name + " …";

        const reader = new FileReader();
        reader.onerror = () => fail("Could not read file.");
        reader.onload = () => {
          const dataUrl = String(reader.result || "");
          const comma = dataUrl.indexOf(",");
          const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : "";
          if (!b64) { fail("Empty file."); return; }
          const axon = "we3dUploadVpk(" + JSON.stringify(file.name) + "," + JSON.stringify(b64) + ")";
          finstack!.eval(axon).then(
            (g) => {
              const ref = this._extractScalar(g);
              if (!ref) { fail("Upload failed (no ref returned)."); return; }
              let r = String(ref);
              if (r.charAt(0) !== "@") r = "@" + r;
              dbg(LOG_PREFIX, "uploaded vpk →", r);
              this.vpkFileRef = r; // setter persists + reloads
            },
            (err: any) => {
              console.error(LOG_PREFIX, "we3dUploadVpk failed:", err && (err.message || err.dis), err);
              fail("Upload failed: " + ((err && (err.dis || err.message)) || "error"));
            },
          );
        };
        reader.readAsDataURL(file);
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— postMessage out (FIN → editor page → 3D), rAF-batched ——————
    _post: {
      value(this: Ctl, action: string, params: unknown) {
        if (!this._iframe || !this._iframe.contentWindow) return;
        dbg(LOG_PREFIX, "outbound", action, params);
        try { this._iframe.contentWindow.postMessage({ action, params }, FRAME_ORIGIN); }
        catch { /* iframe gone */ }
      },
      enumerable: false, configurable: true, writable: true,
    },

    _postEditMode: {
      value(this: Ctl) {
        if (!this._iframe || !this._iframe.contentWindow) return;
        try {
          this._iframe.contentWindow.postMessage(
            { we3d: SET_EDIT_MODE, value: this._editMode },
            FRAME_ORIGIN,
          );
        } catch { /* iframe gone */ }
      },
      enumerable: false, configurable: true, writable: true,
    },

    _enqueueSet: {
      value(this: Ctl, target: string, key: string, value: unknown) {
        this._queue.set(target + "|" + key, [target, key, value]);
        if (!this._pendingFlush) {
          this._pendingFlush = true;
          this._rafId = requestAnimationFrame(this._flush.bind(this));
        }
      },
      enumerable: false, configurable: true, writable: true,
    },

    _flush: {
      value(this: Ctl) {
        this._queue.forEach((p) => this._post("EntitySetProperty", p));
        this._queue.clear();
        this._pendingFlush = false;
        this._rafId = 0;
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— Folio subscriptions (1 Hz poll v1; replace with watch push API) ——
    _subscribe: {
      value(this: Ctl, ref: string | undefined, cb: (v: unknown) => void) {
        if (!ref || typeof finstack === "undefined" || !finstack) return;
        const cleanRef = String(ref).replace(/\s+/g, "");
        const handle = setInterval(() => {
          try {
            finstack!.eval("readById(" + cleanRef + ")->curVal").then(
              (grid) => {
                const v = this._extractScalar(grid);
                if (v != null) cb(v);
              },
              (err: any) => console.warn(LOG_PREFIX, "eval err", cleanRef, err && err.message),
            );
          } catch { /* finstack hiccup; next tick retries */ }
        }, 1000);
        this._subscriptions.push({ ref: cleanRef, stop: () => clearInterval(handle) });
      },
      enumerable: false, configurable: true, writable: true,
    },

    _tearDownSubscriptions: {
      value(this: Ctl) {
        (this._subscriptions || []).forEach((s) => { try { s.stop(); } catch {} });
        this._subscriptions = [];
        if (this._rafId) { cancelAnimationFrame(this._rafId); this._rafId = 0; }
        if (this._queue) this._queue.clear();
        this._pendingFlush = false;
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— Binding wiring (once after onstartup) ————————————————
    _wireBindings: {
      value(this: Ctl) {
        this._enqueueSet("equips_panel", "editable", this._editMode);
        for (const b of this._equipBindings) {
          for (const p of b.points || []) {
            this._subscribe(p.ref, (val) => {
              this._enqueueSet(b.equipId, "point", {
                id: p.name, value: val, unit: p.unit || "", writable: false,
              });
            });
          }
          if (b.colorBinding && b.colorBinding.rule) this._wireColor(b);
          for (const g of b.groupBindings || []) {
            this._subscribe(g.ref, (val) => this._enqueueSet(g.group, g.binding, val));
          }
        }
      },
      enumerable: false, configurable: true, writable: true,
    },

    _wireColor: {
      value(this: Ctl, b: EquipBinding) {
        const parsed = parseStateRule(b.colorBinding!.rule);
        if (!parsed) {
          dwarn(LOG_PREFIX, "unparseable colorBinding for", b.equipId, ":", b.colorBinding!.rule);
          return;
        }
        this._subscribe(parsed.ref, (val) => {
          const vec4 = parsed.map[String(val)] || parsed.map._default;
          if (vec4) this._enqueueSet(b.equipId, "color", vec4);
        });
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— postMessage in (3D → editor page → FIN) ——————————————
    _handleMessage: {
      value(this: Ctl, ev: MessageEvent) {
        if (!this._iframe || ev.source !== this._iframe.contentWindow) return;
        if (ev.origin !== FRAME_ORIGIN) return;
        const msg = (ev.data || {}) as { cmd?: string; data?: Record<string, unknown> };
        if (!msg.cmd) return;
        dbg(LOG_PREFIX, "inbound", msg.cmd, msg.data || {});
        switch (msg.cmd) {
          case "onstartup":
            this._ready = true;
            this._postEditMode();
            this._wireBindings();
            break;
          case "equip_click":      this._onEquipClick(msg.data || {}); break;
          case "ctrl_change":      this._onCtrlChange(msg.data || {}); break;
          case "equip_move_saved": this._onPositionSaved(msg.data || {}); break;
        }
      },
      enumerable: false, configurable: true, writable: true,
    },

    _onEquipClick: {
      value(this: Ctl, d: { equipId?: string }) {
        const b = d.equipId ? this._bindingByEquip[d.equipId] : undefined;
        if (!b) return;
        const v = this.view;
        if (v && typeof CustomEvent === "function") {
          v.dispatchEvent(new CustomEvent("cm:we3d:select", {
            bubbles: true,
            detail: { equipId: d.equipId, equipRef: b.equipRef, tag: this._tag, raw: d },
          }));
        }
        if (typeof finstack === "undefined" || !finstack) return;
        const equipRef = String(b.equipRef || "").replace(/\s+/g, "");
        if (!equipRef) return;
        finstack.eval("we3dKnowledgeUrl(" + equipRef + ")").then(
          (r) => {
            const url = this._extractScalar(r);
            if (url && v) {
              v.dispatchEvent(new CustomEvent("cm:we3d:knowledge", {
                bubbles: true,
                detail: { equipId: d.equipId, equipRef: b.equipRef, url },
              }));
            }
          },
          () => {},
        );
      },
      enumerable: false, configurable: true, writable: true,
    },

    _onCtrlChange: {
      value(this: Ctl, d: { equipId?: string; value?: unknown }) {
        const b = d.equipId ? this._bindingByEquip[d.equipId] : undefined;
        if (!b || !b.ctrlBinding || !b.ctrlBinding.ref) return;
        if (typeof finstack === "undefined" || !finstack) return;
        const ptRef = String(b.ctrlBinding.ref).replace(/\s+/g, "");
        finstack.eval(
          "we3dPointWrite(" + ptRef + "," + toAxonLiteral(d.value) + ', 16, "we3dViewer")',
        );
      },
      enumerable: false, configurable: true, writable: true,
    },

    _onPositionSaved: {
      value(this: Ctl, d: { equipId?: string; position?: unknown }) {
        const b = d.equipId ? this._bindingByEquip[d.equipId] : undefined;
        if (!b || typeof finstack === "undefined" || !finstack) return;
        const equipRef = String(b.equipRef || "").replace(/\s+/g, "");
        if (!equipRef) return;
        finstack.eval(
          "we3dPersistPosition(" + equipRef + "," + JSON.stringify(d.position) + ")",
        );
      },
      enumerable: false, configurable: true, writable: true,
    },

    // —— Teardown ————————————————————————————————————
    disposeMixinView: {
      value(this: Ctl) {
        dbg(LOG_PREFIX, "disposeMixinView");
        window.removeEventListener("message", this._onMessage);
        this._tearDownSubscriptions();
        if (this._iframe) {
          try { this._iframe.src = "about:blank"; } catch {}
          const host = this._iframeHost || this._iframe;
          if (host && host.parentNode) host.parentNode.removeChild(host);
          this._iframe = null;
          this._iframeHost = null;
          this._iframeShield = null;
        }
      },
      enumerable: true, configurable: true, writable: true,
    },
  }),
};

// UMD registration — same contract as the original hand-written envelope:
// FIN loads this file and reads the global named after the file.
if (typeof module === "object" && module && typeof module.exports !== "undefined") {
  module.exports = mixin;
} else if (typeof define === "function" && define.amd) {
  define([], () => mixin);
} else {
  (window as unknown as Record<string, unknown>)["we3dViewer-mixin.js"] = mixin;
}
