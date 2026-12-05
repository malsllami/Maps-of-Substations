/* ============================================================
 * services/pwa.js — تسجيل عامل خدمة V2 (sw.js) وإدارة تحديثه، وحالة يمكن للواجهة عرضها
 * ============================================================
 * - يُسجَّل تلقائيًا عند اكتمال تحميل الصفحة (load) كما في V1، فيكفي أن تحمّل الصفحة هذا الملف.
 * - التسجيل مرة واحدة فقط مهما استُدعي؛ فشله أو عدم دعم المتصفح لا يعطّل الموقع (يعمل من الشبكة كالمعتاد).
 * - نسخة جديدة من عامل الخدمة ← الحالة «update-ready» والصفحة الحالية تبقى تعمل؛ التطبيق بطلب صريح (applyUpdate)
 *   يرسل SKIP_WAITING، ثم عند controllerchange تعيد الصفحة تحميل نفسها مرة واحدة فقط.
 * - لا إعادة تحميل في أول تثبيت (لم يكن هناك عامل يتحكم بالصفحة)، ولا حلقة: إعادة تحميل ثانية خلال 10 ث تُمنع
 *   (sec2-sw-reload في sessionStorage).
 * - «حفظ الموقع كتطبيق» (اعتماد محمد 9 أكتوبر — الدمج «ج + د»): يُلتقط حدث التثبيت مبكرًا (الملف في رأس الصفحة) ويُحفظ؛
 *   installMode() تقرر بقدرة المتصفح الفعلية: 'installed' (يعمل كتطبيق) أو 'prompt' (تثبيت مباشر متاح) أو
 *   'ios' / 'manual' (تعليمات). التعرّف على الآيفون/الآيباد لاختيار نص التعليمات فقط، لا لتقرير إتاحة التثبيت.
 *
 * Registers the V2 service worker and manages its update, with a state the UI can show.
 * - Registers automatically once the page has loaded (as V1), so a page only needs to load this file.
 * - Registers once however often it's called; failure or no browser support never breaks the site (it works from the network).
 * - A new service worker version ← state "update-ready" while the current page keeps working; applying it (applyUpdate) sends
 *   SKIP_WAITING, then on controllerchange the page reloads itself exactly once.
 * - No reload on the first install (no worker controlled the page), and no loop: a second reload within 10 s is blocked.
 * - «Save the site as an app»: the install event is caught early and kept; installMode() decides by the browser's real
 *   ability: 'installed', 'prompt', or 'ios' / 'manual' (instructions). iPhone/iPad detection picks the instruction text only.
 * ============================================================ */
(function (global) {
  'use strict';

  const CONFIG = global.SEC2_CONFIG;
  if (!CONFIG) throw new Error('pwa.js يحتاج config/الإعدادات.js قبله / needs config/الإعدادات.js loaded first');
  const RELOAD_KEY = CONFIG.STORAGE_KEYS.SW_RELOAD;
  const RELOAD_GUARD_MS = 10000;
  const SW_URL = 'sw.js';

  const sw = global.navigator && global.navigator.serviceWorker;
  const hadController = !!(sw && sw.controller); // هل كان عامل يتحكم بالصفحة عند فتحها؟ / was a worker controlling the page when it opened?
  let state = { supported: !!sw, status: sw ? 'idle' : 'unsupported', error: null, installable: false, installed: false };
  let deferredPrompt = null; // حدث التثبيت المؤجل — صالح لاستخدام واحد / the deferred install event — single use
  let registration = null, registering = null, reloading = false, lastFoundAt = 0;
  const listeners = [];

  function set_(patch) {
    state = Object.assign({}, state, patch);
    listeners.slice().forEach(function (fn) { try { fn(state); } catch (e) { /* خطأ الواجهة لا يوقف الخدمة / a UI error never stops the service */ } });
  }
  function onChange(fn) {
    listeners.push(fn);
    return function () { const i = listeners.indexOf(fn); if (i !== -1) listeners.splice(i, 1); };
  }

  /* نسخة تنتظر وصفحة يتحكم بها عامل ← تحديث جاهز — A waiting version and a controlled page ← an update is ready */
  function watch_(reg) {
    if (reg.waiting && sw.controller) set_({ status: 'update-ready' });
    reg.addEventListener('updatefound', function () {
      const worker = reg.installing;
      if (!worker) return;
      lastFoundAt = Date.now(); // (الإصدار 9) بدأ تنزيل نسخة جديدة / a new version started downloading
      set_({ status: 'update-installing' });
      worker.addEventListener('statechange', function () {
        if (worker.state === 'installed') set_({ status: sw.controller ? 'update-ready' : 'registered' }); // أول تثبيت ليس «تحديثًا» / a first install isn't an "update"
        else if (worker.state === 'redundant' && state.status === 'update-installing') set_({ status: 'registered' });
      });
    });
  }

  /* تسجيل واحد فقط — One registration only */
  function register() {
    if (!sw) return Promise.resolve(null);
    if (registering) return registering;
    set_({ status: 'registering', error: null });
    registering = sw.register(SW_URL, { updateViaCache: 'none' }).then(function (reg) {
      registration = reg;
      set_({ status: 'registered' });
      watch_(reg);
      // (الإصدار 9) فحص فور الفتح — a check right after opening
      if (sw.controller && typeof global.setTimeout === 'function') global.setTimeout(function () { lastCheckAt = Date.now(); checkForUpdate(); }, STARTUP_CHECK_DELAY_MS);
      return reg;
    }).catch(function (err) {
      registering = null; // يُسمح بمحاولة لاحقة / a later attempt is allowed
      set_({ status: 'failed', error: String(err && err.message || err) });
      try { global.console.warn('تعذّر تسجيل عامل الخدمة — الموقع يعمل من الشبكة / service worker registration failed:', err); } catch (e) { /* لا شيء / nothing */ }
      return null;
    });
    return registering;
  }

  /* فحص وجود نسخة أحدث على الموقع — Check the site for a newer version */
  function checkForUpdate() {
    if (!registration) return Promise.resolve(false);
    return registration.update().then(function () { return true; }, function () { return false; });
  }

  /* تطبيق التحديث المنتظر (بطلب المستخدم) — Apply the waiting update (on the user's request) */
  function applyUpdate() {
    if (!registration || !registration.waiting) return false;
    set_({ status: 'updating' });
    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    return true;
  }

  /* رقم نسخة عامل خدمة (يسأله برسالة) أو null خلال ثانيتين — a worker's version (asked by message), or null within 2 s
   * (8 نوفمبر) لإثبات أن الصفحة تعمل بنسخة العامل النشط، ولعرض تاريخ النسخة المنتظرة في بطاقة التحديث */
  const BUILD_ASK_MS = 2000;
  function buildOf_(worker) {
    if (!worker || typeof global.MessageChannel !== 'function') return Promise.resolve(null);
    return new Promise(function (resolve) {
      const ch = new global.MessageChannel(), timer = global.setTimeout(function () { resolve(null); }, BUILD_ASK_MS);
      ch.port1.onmessage = function (ev) { global.clearTimeout(timer); resolve(typeof ev.data === 'string' ? ev.data : null); };
      try { worker.postMessage({ type: 'GET_SW_BUILD' }, [ch.port2]); } catch (e) { global.clearTimeout(timer); resolve(null); }
    });
  }
  function activeBuild() { return buildOf_(sw && sw.controller); }
  function waitingBuild() { return buildOf_(registration && registration.waiting); }
  /* (8 نوفمبر) رقم إصدار العامل المنتظر، أو null لعامل قديم لا يعرفه — the waiting worker's release number, or null for an old one */
  function waitingRelease() {
    const worker = registration && registration.waiting;
    if (!worker || typeof global.MessageChannel !== 'function') return Promise.resolve(null);
    return new Promise(function (resolve) {
      const ch = new global.MessageChannel(), timer = global.setTimeout(function () { resolve(null); }, BUILD_ASK_MS);
      ch.port1.onmessage = function (ev) { global.clearTimeout(timer); resolve(typeof ev.data === 'number' && ev.data > 0 ? ev.data : null); };
      try { worker.postMessage({ type: 'GET_SW_RELEASE' }, [ch.port2]); } catch (e) { global.clearTimeout(timer); resolve(null); }
    });
  }

  /* الفحص الدوري (8 نوفمبر): كل ساعة، وعند رجوع العضو للتطبيق (مرة كل 5 دقائق على الأكثر). يقرأ sw.js من GitHub Pages فقط
   * ولا يمس حصة Apps Script. The periodic check: hourly, and when the member returns to the app (at most every 5 minutes).
   * It reads sw.js from GitHub Pages only and never touches the Apps Script quota. */
  const UPDATE_CHECK_EVERY_MS = 60 * 60 * 1000, UPDATE_CHECK_MIN_GAP_MS = 5 * 60 * 1000;
  let lastCheckAt = Date.now();
  function periodicCheck_() {
    if (!registration || Date.now() - lastCheckAt < UPDATE_CHECK_MIN_GAP_MS) return;
    lastCheckAt = Date.now();
    checkForUpdate();
  }
  if (sw && typeof global.setInterval === 'function') {
    global.setInterval(periodicCheck_, UPDATE_CHECK_EVERY_MS);
    if (global.document && typeof global.document.addEventListener === 'function') {
      global.document.addEventListener('visibilitychange', function () { if (global.document.visibilityState === 'visible') periodicCheck_(); });
    }
  }

  // ===== (5 ديسمبر، قرار محمد — الإصدار 9) التحديث الإجباري المضمون — the guaranteed forced update =====
  // 1) فحص فور كل فتح (الآيفون يحذف النسخة المنتظرة عند إغلاق التطبيق، فلا يُنتظر الفحص الدوري).
  // 2) ensureLatest(): حين يقول الخادم إن الجهاز أقدم (OUTDATED أو أحدث إصدار > إصدار الصفحة) ← فحص فوري.
  // 3) فشل التنزيل مرتين متتاليتين والجهاز ما زال أقدم ← إصلاح ذاتي: إلغاء عامل الخدمة وحذف نسخة ملفات الموقع فقط ثم تحميل
  //    من الشبكة (الدخول ونسخة المحطات والخريطة المحمّلة لا تُمس)، مرة واحدة كل 10 دقائق بلا حلقة، ويُسجَّل السبب.
  // 1) a check on every open; 2) ensureLatest() when the server says the device is older ← an immediate check;
  // 3) two failed downloads in a row while still older ← self-repair: unregister and drop the site-files cache only, then load
  //    from the network (session, stations copy and offline map untouched), once per 10 minutes, no loop; the reason is logged.
  const STARTUP_CHECK_DELAY_MS = 3000, ENSURE_GAP_MS = 60 * 1000, REPAIR_AFTER_FAILS = 2, REPAIR_GUARD_MS = 10 * 60 * 1000;
  const REPAIR_KEY = RELOAD_KEY + '-repair';
  let installFails = 0, lastEnsureAt = 0, behind = false, noNewer = false; // noNewer: لا أحدث منشور حتى إعادة الفتح / none newer published until reopened
  function report_(message, details) {
    try { if (global.SecConnection && global.SecConnection.reportEvent) global.SecConnection.reportEvent('client/update-fail', message, details); } catch (e) { /* لا شيء / nothing */ }
  }
  function repairedRecently_() {
    try { return Date.now() - Number(global.localStorage.getItem(REPAIR_KEY) || 0) < REPAIR_GUARD_MS; } catch (e) { return true; }
  }
  /* إصلاح ذاتي — self-repair */
  function selfRepair_(reason) {
    if (reloading || repairedRecently_()) return false;
    reloading = true;
    try { global.localStorage.setItem(REPAIR_KEY, String(Date.now())); } catch (e) { /* محظور / blocked */ }
    report_('تحديث إجباري: إصلاح ذاتي بعد فشل تنزيل الإصدار الجديد ' + REPAIR_AFTER_FAILS + ' مرات', 'إصدار الصفحة: ' + (global.SEC2_RELEASE || '—') + ' | السبب: ' + reason);
    set_({ status: 'reloading' });
    const prefix = CONFIG.STORAGE_PREFIX + 'shell-'; // ذاكرات ملفات الموقع فقط / the site-files caches only
    const drop = global.caches ? global.caches.keys().then(function (names) {
      return Promise.all(names.filter(function (n) { return n.indexOf(prefix) === 0; }).map(function (n) { return global.caches.delete(n); }));
    }) : Promise.resolve();
    const unreg = registration ? registration.unregister() : Promise.resolve();
    // مهلة الإرسال لسجل الأخطاء ثم التحميل — a moment for the error row to leave, then the reload
    Promise.all([drop, unreg]).catch(function () {}).then(function () { global.setTimeout(function () { global.location.reload(); }, 1500); });
    return true;
  }
  function onInstallFail_(why) {
    installFails++;
    if (behind && installFails >= REPAIR_AFTER_FAILS) selfRepair_(why);
    else if (behind) { lastEnsureAt = 0; global.setTimeout(function () { ensureLatest(); }, 5000); } // محاولة ثانية بعد 5 ث / a second try after 5 s
  }
  /* الخادم يقول إن هذا الجهاز أقدم ← فحص فوري (مرة كل دقيقة على الأكثر) — the server says this device is older ← check now */
  function ensureLatest(latestRelease) {
    const mine = Number(global.SEC2_RELEASE) || 0;
    if (noNewer || (latestRelease !== undefined && !(Number(latestRelease) > mine))) return false;
    behind = true;
    if (!state.behind) set_({ behind: true }); // شاشة القفل حتى يكتمل التحديث / the lock screen until the update completes
    if (!registration || state.status === 'update-ready' || state.status === 'update-installing' || state.status === 'reloading') return false;
    if (Date.now() - lastEnsureAt < ENSURE_GAP_MS) return false;
    lastEnsureAt = Date.now();
    const startedAt = Date.now();
    registration.update().then(function () {
      // لا نسخة جديدة تنزل ولا تنتظر: sw.js المنشور مطابق لهذا الجهاز ← لا إصدار أحدث منشور فعلًا (مثلًا «أقل نسخة مسموحة» أكبر من
      // المنشور): يُفك القفل ولا إصلاح ذاتي، ويُسجَّل للمدير. فشل التنزيل الحقيقي يصل برسالة SW_INSTALL_FAILED.
      // nothing installing or waiting: the published sw.js matches this device ← no newer release is really published (e.g. the
      // lowest allowed is above it): unlock, no self-repair, logged for the admin. A real download failure arrives as SW_INSTALL_FAILED.
      global.setTimeout(function () {
        if (lastFoundAt >= startedAt || registration.installing || registration.waiting || state.status === 'reloading') return;
        behind = false; noNewer = true; set_({ behind: false });
        report_('تحديث إجباري: الخادم يطلب إصدارًا أحدث من المنشور على الموقع', 'إصدار الصفحة: ' + (global.SEC2_RELEASE || '—') + ' | المطلوب: ' + (latestRelease || 'OUTDATED') + ' — راجع خانة «أقل نسخة مسموحة»');
      }, 2000);
    }, function (err) { onInstallFail_('تعذّر فحص التحديث: ' + String(err && err.message || err)); });
    return true;
  }
  if (sw) {
    sw.addEventListener('message', function (ev) {
      const d = ev && ev.data;
      if (!d || d.type !== 'SW_INSTALL_FAILED') return;
      report_('فشل تنزيل الإصدار ' + (d.release || '—') + ' على الجهاز', 'إصدار الصفحة: ' + (global.SEC2_RELEASE || '—') + ' | ' + String(d.error || '').slice(0, 200));
      onInstallFail_(String(d.error || ''));
    });
  }

  function recentlyReloaded_() {
    try { return Date.now() - Number(global.sessionStorage.getItem(RELOAD_KEY) || 0) < RELOAD_GUARD_MS; } catch (e) { return false; }
  }

  if (sw) {
    sw.addEventListener('controllerchange', function () {
      // أول تثبيت (clients.claim) ليس تحديثًا — لا إعادة تحميل؛ ومرة واحدة فقط بلا حلقة
      // The first install (clients.claim) isn't an update — no reload; and only once, no loop
      if (!hadController || reloading || recentlyReloaded_()) return;
      reloading = true;
      try { global.sessionStorage.setItem(RELOAD_KEY, String(Date.now())); } catch (e) { /* تخزين محظور / storage blocked */ }
      set_({ status: 'reloading' });
      global.location.reload();
    });
  }

  // ===== (11 نوفمبر) نسخة هذا الجهاز لـ«حسابي» — this device's version for «My account» =====
  // «حدّثت في» = أول مرة تعمل الصفحة بنسخة يتحكم بها عامل خدمة بنفس الرقم (إثبات أن التحديث اشتغل فعلًا، كسجل الاستخدام).
  // «updated on» = the first time the page runs a version whose controlling worker has the same stamp (proof the update runs).
  function sinceKey_() { return global.SEC2_CONFIG && global.SEC2_CONFIG.STORAGE_KEYS.VERSION_SINCE; }
  function readSince_() { try { return JSON.parse(global.localStorage.getItem(sinceKey_()) || 'null'); } catch (e) { return null; } }
  /* ← Promise<{ release, build, since }> — since: ميلي ثانية أو null / ms or null */
  function versionInfo() {
    const page = global.SEC2_BUILD || null, release = global.SEC2_RELEASE || null;
    return activeBuild().then(function (active) {
      let s = readSince_();
      if (page && active === page && !(s && s.build === page)) {
        s = { build: page, at: Date.now() };
        try { global.localStorage.setItem(sinceKey_(), JSON.stringify(s)); } catch (e) { /* محظور ← لا تاريخ / blocked ← no date */ }
      }
      return { release: release, build: page, since: s && s.build === page ? s.at : null };
    }, function () { return { release: release, build: page, since: null }; });
  }
  // يُسجَّل عند كل فتح بعد اكتمال الصفحة (أي صفحة) — recorded on every open once the page loads (any page)
  if (sw && typeof global.addEventListener === 'function' && typeof global.setTimeout === 'function') {
    global.addEventListener('load', function () { global.setTimeout(function () { versionInfo(); }, 1500); });
  }

  // تسجيل تلقائي بعد اكتمال الصفحة حتى لا ينافس تحميلها (V1) — auto-register after the page loads so it never competes with it (V1)
  if (sw && global.document && typeof global.addEventListener === 'function') {
    if (global.document.readyState === 'complete') register(); else global.addEventListener('load', function () { register(); });
  }

  // ===== «حفظ الموقع كتطبيق» — «save the site as an app» =====
  /* يعمل الآن كتطبيق مثبت (شاشة مستقلة)؟ — running now as an installed app (standalone)? */
  function isStandalone() {
    try { if (global.matchMedia && global.matchMedia('(display-mode: standalone)').matches) return true; } catch (e) { /* لا شيء / nothing */ }
    return !!(global.navigator && global.navigator.standalone === true); // Safari على الآيفون / Safari on iPhone
  }
  /* آيفون أو آيباد (الآيباد الحديث يعرّف نفسه كماك) — لاختيار نص التعليمات فقط / iPhone or iPad — for the instruction text only */
  function isIOS() {
    const n = global.navigator || {};
    return /iPad|iPhone|iPod/.test(n.userAgent || '') || (n.platform === 'MacIntel' && n.maxTouchPoints > 1);
  }
  /* طريقة التثبيت المتاحة الآن — the install path available now */
  function installMode() {
    if (isStandalone() || state.installed) return 'installed';
    if (deferredPrompt) return 'prompt';
    return isIOS() ? 'ios' : 'manual';
  }
  /* نافذة التثبيت الرسمية للمتصفح (مرة واحدة لكل حدث) ← 'accepted' | 'dismissed' | 'unavailable'
     The browser's own install dialog (once per event) */
  function promptInstall() {
    const ev = deferredPrompt;
    if (!ev) return Promise.resolve('unavailable');
    deferredPrompt = null; set_({ installable: false });
    try { ev.prompt(); } catch (e) { return Promise.resolve('unavailable'); }
    return Promise.resolve(ev.userChoice).then(function (choice) { return choice && choice.outcome === 'accepted' ? 'accepted' : 'dismissed'; }, function () { return 'dismissed'; });
  }
  if (typeof global.addEventListener === 'function') {
    global.addEventListener('beforeinstallprompt', function (e) {
      if (e && typeof e.preventDefault === 'function') e.preventDefault(); // لا لافتة تلقائية — من القائمة فقط / no automatic banner — from the menu only
      deferredPrompt = e;
      set_({ installable: true });
    });
    global.addEventListener('appinstalled', function () { deferredPrompt = null; set_({ installable: false, installed: true }); });
  }

  global.SecPWA = {
    register: register, checkForUpdate: checkForUpdate, applyUpdate: applyUpdate, onChange: onChange,
    // (28 نوفمبر، طلب محمد) فحص الإصدار من التحديث التلقائي للمحطات بحد أدنى 5 دقائق بين فحصين — from the automatic stations update
    checkIfDue: periodicCheck_, ensureLatest: ensureLatest,
    activeBuild: activeBuild, waitingBuild: waitingBuild, pageBuild: function () { return global.SEC2_BUILD || null; },
    waitingRelease: waitingRelease, pageRelease: function () { return global.SEC2_RELEASE || null; }, versionInfo: versionInfo,
    state: function () { return state; },
    installMode: installMode, promptInstall: promptInstall, isStandalone: isStandalone, isIOS: isIOS
  };
})(typeof window !== 'undefined' ? window : globalThis);
