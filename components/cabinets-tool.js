/* ============================================================
 * components/cabinets-tool.js — أداة «كبائن التوزيع» في سطر أدوات الخريطة (تصميم محمد 19 نوفمبر)
 * ============================================================
 * - العضو يكتب رقم المحطة ← قائمة كبائنها بالتسلسل: «C / 39070 - 1 — المسافة 60م — انطلاق»، وكل كبينة علامة بنفسجية
 *   برقم تسلسلها على الخريطة؛ الضغط على السطر يقرّب الخريطة عليها، و«انطلاق» يبدأ الملاحة إليها.
 * - المسافة من موقع العضو الحالي (قرار محمد)؛ تعذّر الموقع ← من المحطة إن وُجدت في النسخة، وإلا بلا مسافة.
 * - من نسخة الجهاز أولًا (تعمل بدون إنترنت)؛ لا نسخة أو لا كبائن فيها ← بحث في الخادم (getStationCabinets، طلب محمد
 *   3 ديسمبر) فالكبينة التي أضافها زميل للتو تظهر، وتُزامَن النسخة بالخلفية؛ تعذّر الخادم ← رسالة غير قاطعة.
 * - الألوان بتصميم محمد 4: شريط لوني بنفسجي على طرف كل سطر، والرقم بلون النوع.
 *
 * The «distribution cabinets» map tool: type a station number ← its cabinets by sequence with the distance from the
 * member (or the station) and a «go» button; purple numbered markers on the map. From the device copy first; no copy or
 * none in it ← the server (getStationCabinets), the copy then syncs in the background; unreachable ← an unconfirmed note.
 * ============================================================ */
(function (global) {
  'use strict';

  const Q = global.SecStationQuery, H = global.SecHtml, TI = global.SecTextInput;
  if (!Q || !H || !TI) throw new Error('cabinets-tool.js يحتاج station-query.js وhtml.js وtext-input.js قبله / needs station-query.js, html.js and text-input.js first');
  const COLOR = '#9B7BE8';
  const MSG = {
    // (4 ديسمبر، طلب محمد — الإصدار 8) الزر يعرض كبائن المحطة المفتوحة مثل «قريب» و«مغذي»، بلا مربع بحث
    // the button shows the open station's cabinets like «nearby» and «feeder», with no search box
    OPEN_FIRST: 'افتح محطة توزيع أولًا، ثم اضغط «كبائن توزيع» لعرض كبائنها',
    DIST_ONLY: 'الكبائن تتبع محطات التوزيع فقط — افتح محطة توزيع',
    NONE: 'لا توجد كبائن مسجّلة للمحطة ',
    CHECKING: 'جارٍ التأكد من الخادم…',
    UNVERIFIED: function (st, hasCopy) { return (hasCopy ? 'لا توجد كبائن للمحطة ' + st + ' في النسخة المحفوظة' : 'نسخة المحطات لم تُحمَّل بعد') + ' — تعذّر التأكد من الخادم'; },
    LOCATING: 'جاري تحديد موقعك لحساب المسافة…',
    FROM_ME: 'المسافة من موقعك',
    FROM_STATION: 'المسافة من المحطة (تعذّر تحديد موقعك)',
    NO_DISTANCE: 'تعذّر تحديد موقعك، والمحطة غير موجودة في النسخة',
    GO: 'انطلاق'
  };

  /* المسافة بصيغة قصيرة: أمتار تحت الكيلو — the distance, short: metres under a kilometre */
  function dist_(km) { return km < 1 ? Math.round(km * 1000) + 'م' : (Math.round(km * 10) / 10) + ' كم'; }
  /* «C / 39070 - 1» كما في تصميم محمد — as in Mohammed's design */
  function spaced_(id) { const p = Q.cabinetParts(id); return p ? 'C / ' + p.station + ' - ' + p.seq : String(id); }

  /**
   * mountMap(view, opts) — opts: { stations() → نسخة الجهاز أو null، onStart() (تمسح الصفحة أدوات أخرى)، isBlocked()،
   *   onNavigate(cabinet) (الملاحة)، locate() → Promise({lat,lng}) (اختياري؛ الافتراضي SecMyLocation) }
   * يُرجع { show(station)، clear()، list()، destroy() }
   */
  function mountMap(view, opts) {
    const o = opts || {};
    const map = view.map, L = global.L, doc = global.document;
    let markers = [], shown = [], seq = 0;
    view.tools.insertAdjacentHTML('beforeend', '<button type="button" class="toolbar-btn" data-cabinets="toggle" title="كبائن التوزيع للمحطة المفتوحة"><span class="tb-icon">▣</span><span class="tb-label">كبائن توزيع</span></button>');
    const btn = view.tools.querySelector('[data-cabinets="toggle"]');

    function clear() {
      seq++;
      markers.forEach(function (m) { map.removeLayer(m); }); markers = []; shown = [];
      const card = view.panels.querySelector('[data-role="cab-list"]'); if (card) card.remove();
      btn.classList.remove('active');
    }
    /* بطاقة رسالة بنفس شكل القائمة (لا كبائن، أو افتح محطة) — a message card shaped like the list */
    function messageCard_(title, text) {
      clear();
      listCard_(title, [], text);
      btn.classList.add('active');
    }
    function icon_(n) {
      return L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: '<div class="outage-letter cab-pin" style="background:' + COLOR + '">' + n + '</div>' });
    }

    /* قائمة الكبائن تحت الشريط — the cabinets list under the toolbar */
    function listCard_(station, rows, note) {
      const card = doc.createElement('div');
      card.className = 'cab-list'; card.dataset.role = 'cab-list';
      const head = doc.createElement('div'); head.className = 'cab-list-head';
      const t = doc.createElement('b'); t.textContent = /^\d/.test(String(station)) ? 'كبائن المحطة ' + station + ' (' + rows.length + ')' : String(station);
      const x = doc.createElement('button'); x.type = 'button'; x.className = 'outage-missing-x'; x.setAttribute('aria-label', 'إغلاق'); x.textContent = '✕';
      x.addEventListener('click', clear);
      head.append(t, x);
      card.appendChild(head);
      if (note) { const n = doc.createElement('div'); n.className = 'cab-note'; n.textContent = note; card.appendChild(n); }
      rows.forEach(function (r) {
        const row = doc.createElement('div'); row.className = 'cab-row'; row.dataset.id = r.s.id;
        const id = doc.createElement('bdi'); id.className = 'cab-id'; id.textContent = spaced_(r.s.id);
        const d = doc.createElement('span'); d.className = 'cab-dist'; d.textContent = r.km == null ? '—' : 'المسافة ' + dist_(r.km);
        const go = doc.createElement('button'); go.type = 'button'; go.className = 'cab-go'; go.textContent = MSG.GO;
        go.addEventListener('click', function (e) { e.stopPropagation(); if (o.onNavigate) o.onNavigate(r.s); });
        row.addEventListener('click', function () { if (view.centerOn) view.centerOn([r.s.lat, r.s.lng], 18); else map.setView([r.s.lat, r.s.lng], 18); });
        row.append(id, d, go);
        card.appendChild(row);
      });
      view.panels.appendChild(card);
      btn.classList.add('active');
    }

    /* كبائن المحطة من الخادم ← { cabinets, stationInfo } أو null (بلا إنترنت/تعذّر)؛ وُجدت ← النسخة ناقصة فتُزامَن بالخلفية
     * The station's cabinets from the server ← { cabinets, stationInfo } or null (offline/unreachable); found ← sync the copy */
    async function fromServer_(station) {
      if (global.navigator.onLine === false || !global.SecApi) return null;
      view.hint(MSG.CHECKING);
      let res = null;
      try { res = await global.SecApi.call('getStationCabinets', { station: station }, { phone: true }); } catch (e) { res = null; }
      view.hideHint();
      if (!res || !res.success || !Array.isArray(res.cabinets)) return null;
      const SYNC = global.SecStationsSync;
      if (res.cabinets.length && SYNC && SYNC.state && SYNC.state().loaded) SYNC.ensureFresh({ force: true }).catch(function () { /* لا شيء / nothing */ });
      return { cabinets: res.cabinets.map(function (c) { return Object.assign({}, c, { lat: Number(c.lat), lng: Number(c.lng) }); }), stationInfo: res.stationInfo || null };
    }

    async function show(rawStation) {
      const station = TI.normalizeCode(String(rawStation == null ? '' : rawStation)).replace(/[^0-9]/g, '');
      if (!station) { messageCard_('كبائن التوزيع', MSG.OPEN_FIRST); return null; }
      if (o.isBlocked && o.isBlocked()) return null;
      const all = o.stations ? o.stations() : null;
      let cabs = all ? Q.cabinetsOf(all, station).filter(Q.hasCoordinates) : [], serverStation = null;
      if (!cabs.length) {
        // (3 ديسمبر، طلب محمد) لا نسخة أو لا كبائن فيها ← الخادم — no copy or none in it ← the server
        const ask = seq, srv = await fromServer_(station);
        if (ask !== seq) return null; // أُغلقت أثناء الطلب / closed meanwhile
        if (!srv) { messageCard_('كبائن المحطة ' + station, MSG.UNVERIFIED(station, !!all)); return all ? { station: station, cabinets: [], unverified: true } : null; }
        cabs = srv.cabinets.filter(Q.hasCoordinates); serverStation = srv.stationInfo;
        if (!cabs.length) { messageCard_('كبائن المحطة ' + station, MSG.NONE + station); return { station: station, cabinets: [] }; }
      }
      clear();
      const my = seq;
      if (o.onStart) { try { o.onStart(); } catch (e) { /* لا شيء / nothing */ } }
      // العلامات فورًا، والمسافة بعد تحديد الموقع — the markers at once, the distance once located
      const bounds = [];
      cabs.forEach(function (s) {
        const p = Q.cabinetParts(s.id), m = L.marker([Number(s.lat), Number(s.lng)], { icon: icon_(p.seq) });
        m.bindPopup('<div class="outage-popup"><b>' + H.esc(Q.kindLabel(s) + ' ' + s.id) + '</b>' + (s.region ? '<br>الحي: ' + H.esc(s.region) : '') + (s.feeder ? '<br>رقم الفيدر: ' + H.esc(s.feeder) : '') + '</div>');
        m.addTo(map); markers.push(m); bounds.push([Number(s.lat), Number(s.lng)]);
      });
      const fitOpts = Object.assign(view.fitPadding ? view.fitPadding(44) : { padding: [44, 44] }, { maxZoom: 17 }), fitPts = bounds.length > 1 ? bounds : [bounds[0], bounds[0]];
      if (view.fitSafe) view.fitSafe(fitPts, fitOpts); else map.fitBounds(fitPts, fitOpts);
      view.hint(MSG.LOCATING);
      let from = null, note = '';
      try { from = await (o.locate ? o.locate() : global.SecMyLocation.read()); note = MSG.FROM_ME; } catch (e) { from = null; }
      if (my !== seq) return null; // أُغلقت أو بحث آخر أثناء التحديد / closed or another search meanwhile
      if (!from) {
        const st = (all || []).filter(function (s) { return s.type === 'توزيع' && String(s.id).trim() === station && Q.hasCoordinates(s); })[0] ||
          (serverStation && Q.hasCoordinates(serverStation) ? serverStation : null);
        if (st) { from = { lat: Number(st.lat), lng: Number(st.lng) }; note = MSG.FROM_STATION; } else note = MSG.NO_DISTANCE;
      }
      view.hideHint();
      const rows = cabs.map(function (s) { return { s: s, km: from ? Q.distanceKm(from, { lat: Number(s.lat), lng: Number(s.lng) }) : null }; });
      shown = rows;
      listCard_(station, rows, note);
      // (2 ديسمبر، طلب محمد) بحث الكبائن يُسجَّل في «آخر المحطات» — the cabinets search logged in the recent list
      const R = global.SecRecentStations;
      if (R && R.addSearch) { try { R.addSearch({ kind: 'cabSearch', station: station, count: rows.length }); } catch (e) { /* لا يكسر الأداة / never breaks the tool */ } }
      return { station: station, cabinets: rows };
    }

    /* الزر: كبائن المحطة المفتوحة (الكبينة المفتوحة ← كبائن محطتها)، والضغط مرة ثانية يغلقها — the open station's cabinets; again closes */
    function stationOf_(s) {
      if (!s) return { msg: MSG.OPEN_FIRST };
      if (Q.isCabinet(s)) { const p = Q.cabinetParts(s.id); return p ? { station: p.station } : { msg: MSG.OPEN_FIRST }; }
      if (Q.kindOf(s) !== 'dist') return { msg: MSG.DIST_ONLY };
      return { station: String(s.id).trim() };
    }
    function onToolsClick_(e) {
      if (!e.target.closest('[data-cabinets="toggle"]')) return;
      e.stopPropagation();
      if (btn.classList.contains('active')) { clear(); return; }
      if (o.isBlocked && o.isBlocked()) return;
      const pick = stationOf_(o.getStation ? o.getStation() : null);
      if (pick.msg) { messageCard_('كبائن التوزيع', pick.msg); return; }
      if (!/^\d+$/.test(pick.station)) { messageCard_('كبائن المحطة ' + pick.station, MSG.NONE + pick.station); return; }
      show(pick.station);
    }
    view.tools.addEventListener('click', onToolsClick_);

    return {
      show: show, clear: clear,
      list: function () { return shown.map(function (r) { return { id: r.s.id, km: r.km }; }); },
      destroy: function () {
        clear();
        view.tools.removeEventListener('click', onToolsClick_);
        btn.remove();
      }
    };
  }

  global.SecCabinetsTool = { mountMap: mountMap, MSG: MSG, spaced: spaced_ };
})(typeof window !== 'undefined' ? window : globalThis);
