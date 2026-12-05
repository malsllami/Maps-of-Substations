/* ============================================================
 * components/cabinets-tool.js — أداة «كبائن التوزيع» في سطر أدوات الخريطة (تصميم محمد 19 نوفمبر)
 * ============================================================
 * - الزر يعرض كبائن المحطة المفتوحة نقاطًا بنفسجية على الخريطة (5 ديسمبر، مثل «قريب» و«مغذي»): فوق كل كبينة «C / 39070 - 1»
 *   والمسافة، والضغط عليها نافذة فيها الحي والفيدر و«الملاحة»؛ العدد في الشريط السفلي لبطاقة المحطة، بلا بطاقة قائمة.
 * - المسافة من موقع العضو الحالي (قرار محمد)؛ تعذّر الموقع ← من المحطة إن وُجدت في النسخة، وإلا بلا مسافة.
 * - من نسخة الجهاز أولًا (تعمل بدون إنترنت)؛ لا نسخة أو لا كبائن فيها ← بحث في الخادم (getStationCabinets، طلب محمد
 *   3 ديسمبر) فالكبينة التي أضافها زميل للتو تظهر، وتُزامَن النسخة بالخلفية؛ تعذّر الخادم ← رسالة غير قاطعة.
 *
 * The «distribution cabinets» map tool: the open station's cabinets as purple points on the map (number and distance from
 * the member, or the station), a popup with «navigate»; the count in the station card's strip, no list card. From the device copy first; no copy or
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
    FROM_ME: 'المسافة من موقعك',
    FROM_STATION: 'المسافة من المحطة'
  };

  /* المسافة بصيغة قصيرة: أمتار تحت الكيلو — the distance, short: metres under a kilometre */
  function dist_(km) { return km < 1 ? Math.round(km * 1000) + 'م' : (Math.round(km * 10) / 10) + ' كم'; }
  /* «C / 39070 - 1» كما في تصميم محمد — as in Mohammed's design */
  function spaced_(id) { const p = Q.cabinetParts(id); return p ? 'C / ' + p.station + ' - ' + p.seq : String(id); }

  /**
   * mountMap(view, opts) — opts: { stations() → نسخة الجهاز أو null، getStation() → المحطة المفتوحة، onStart() (تمسح الصفحة أدوات
   *   أخرى)، isBlocked()، onNavigate(cabinet) (الملاحة)، onExplore(text|null) → true إن عرضتها بطاقة المحطة المختصرة،
   *   googleMapsUrl(s)، locate() → Promise({lat,lng}) (اختياري؛ الافتراضي SecMyLocation) }
   * يُرجع { show(station)، clear()، list()، active()، destroy() }
   *
   * (5 ديسمبر، طلب محمد — الإصدار 8) الكبائن نقاط على الخريطة مثل «قريب» و«مغذي» بلا بطاقة قائمة: بطاقة صغيرة فوق كل كبينة
   * برقمها والمسافة، والضغط عليها نافذة فيها الحي والفيدر و«الملاحة» و«قوقل ماب»؛ العدد في الشريط السفلي لبطاقة المحطة.
   * Cabinets as points on the map like «nearby»/«feeder», with no list card: a small label per cabinet (number and distance),
   * a tap opens a popup (district, feeder, «navigate», «Google Maps»); the count goes in the station card's bottom strip.
   */
  function mountMap(view, opts) {
    const o = opts || {};
    const map = view.map, L = global.L;
    let markers = [], shown = [], seq = 0, on = false, openCab = null;
    view.tools.insertAdjacentHTML('beforeend', '<button type="button" class="toolbar-btn" data-cabinets="toggle" title="كبائن التوزيع للمحطة المفتوحة"><span class="tb-icon">▣</span><span class="tb-label">كبائن توزيع</span></button>');
    const btn = view.tools.querySelector('[data-cabinets="toggle"]');

    /* النص في الشريط السفلي لبطاقة المحطة، وبلا بطاقة ← سطر التلميح — the text in the card's bottom strip, else the hint line */
    function say_(text) {
      let byCard = false;
      if (o.onExplore) { try { byCard = o.onExplore(text) === true; } catch (e) { byCard = false; } }
      if (text != null && !byCard) view.hint(text);
    }
    function clear() {
      seq++;
      markers.forEach(function (m) { map.removeLayer(m); }); markers = []; shown = []; openCab = null;
      btn.classList.remove('active');
      if (on) { on = false; say_(null); view.hideHint(); }
    }
    /* رسالة بلا علامات (لا كبائن، أو افتح محطة) — a message with no markers */
    function message_(text) { clear(); on = true; btn.classList.add('active'); say_(text); }

    /* بطاقة الكبينة على الخريطة بنمط «قريب»: حرف «ك» بنفسجي، والرقم، والمسافة تحته — the cabinet's label, «nearby» style */
    function icon_(s, km) {
      const label = spaced_(s.id), hasDist = km != null, w = Math.round(label.length * 6.6 + 34), h = hasDist ? 36 : 22;
      return L.divIcon({ className: '', iconSize: [w, h + 6], iconAnchor: [w / 2, h + 6],
        html: '<div class="nearby-pin-wrap cab-pin"><div class="nearby-pin-card' + (hasDist ? ' has-dist' : '') + '" style="border-color:' + COLOR + '">' +
          '<span><b class="pin-k" style="background:' + COLOR + '">ك</b><bdi dir="ltr">' + H.esc(label) + '</bdi></span>' +
          (hasDist ? '<small class="nearby-pin-dist" style="color:' + COLOR + '">' + dist_(km) + '</small>' : '') + '</div>' +
          '<div class="nearby-pin-tail" style="border-top-color:' + COLOR + '"></div></div>' });
    }
    function popup_(r, fromNote) {
      const s = r.s, url = o.googleMapsUrl ? o.googleMapsUrl(s) : '';
      return '<div class="sb-inner nearby-popup cab-popup"><div class="sb-data-row">' +
        '<div class="sb-data-cell"><div class="cell-label">▣ رقم الكبينة</div><div class="cell-value"><bdi dir="ltr">' + H.esc(s.id) + '</bdi></div></div>' +
        (s.region ? '<div class="sb-data-cell"><div class="cell-label">الحي</div><div class="cell-value">' + H.esc(s.region) + '</div></div>' : '') +
        (s.feeder ? '<div class="sb-data-cell"><div class="cell-label">رقم الفيدر</div><div class="cell-value">' + H.esc(s.feeder) + '</div></div>' : '') +
        (r.km != null ? '<div class="sb-data-cell"><div class="cell-label">' + H.esc(fromNote) + '</div><div class="cell-value">' + dist_(r.km) + '</div></div>' : '') + '</div>' +
        '<div class="st-actions"><button type="button" class="st-btn primary" data-cab-act="go">الملاحة</button>' +
        (url ? '<a href="' + H.esc(url) + '" target="_blank" rel="noopener" class="st-btn">قوقل ماب</a>' : '') + '</div></div>';
    }
    /* النقاط وبطاقاتها (تُعاد عند وصول المسافة) — the dots and their labels (redrawn once the distance arrives) */
    function draw_(rows, fromNote) {
      markers.forEach(function (m) { map.removeLayer(m); }); markers = [];
      rows.forEach(function (r) {
        const ll = [Number(r.s.lat), Number(r.s.lng)];
        const dot = L.circleMarker(ll, { radius: 5, color: '#08101A', weight: 1, fillColor: COLOR, fillOpacity: 0.95 });
        const mk = L.marker(ll, { icon: icon_(r.s, r.km) });
        [dot, mk].forEach(function (m) { m.bindPopup(popup_(r, fromNote)); m._secCab = r.s; m.addTo(map); markers.push(m); });
      });
    }
    function countText_(station, n) { return 'كبائن المحطة ' + station + ' — ' + n + (n === 1 ? ' كبينة' : n === 2 ? ' كبينتان' : n <= 10 ? ' كبائن' : ' كبينة'); }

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
      if (!station) { message_(MSG.OPEN_FIRST); return null; }
      if (o.isBlocked && o.isBlocked()) return null;
      const all = o.stations ? o.stations() : null;
      let cabs = all ? Q.cabinetsOf(all, station).filter(Q.hasCoordinates) : [], serverStation = null;
      if (!cabs.length) {
        // (3 ديسمبر، طلب محمد) لا نسخة أو لا كبائن فيها ← الخادم — no copy or none in it ← the server
        const ask = ++seq, srv = await fromServer_(station);
        if (ask !== seq) return null; // أُغلقت أثناء الطلب / closed meanwhile
        if (!srv) { message_(MSG.UNVERIFIED(station, !!all)); return all ? { station: station, cabinets: [], unverified: true } : null; }
        cabs = srv.cabinets.filter(Q.hasCoordinates); serverStation = srv.stationInfo;
        if (!cabs.length) { message_(MSG.NONE + station); return { station: station, cabinets: [] }; }
      }
      clear();
      const my = seq;
      if (o.onStart) { try { o.onStart(); } catch (e) { /* لا شيء / nothing */ } }
      on = true; btn.classList.add('active');
      const stRec = (all || []).filter(function (s) { return s.type === 'توزيع' && String(s.id).trim() === station && Q.hasCoordinates(s); })[0] ||
        (serverStation && Q.hasCoordinates(serverStation) ? serverStation : null);
      // النقاط فورًا (الكبائن والمحطة في الشاشة)، والمسافة بعد تحديد الموقع — the dots at once, the distance once located
      let rows = cabs.map(function (s) { return { s: s, km: null }; });
      shown = rows; draw_(rows, '');
      say_(countText_(station, rows.length));
      const pts = cabs.map(function (s) { return [Number(s.lat), Number(s.lng)]; }).concat(stRec ? [[Number(stRec.lat), Number(stRec.lng)]] : []);
      const fitOpts = Object.assign(view.fitPadding ? view.fitPadding(56) : { padding: [56, 56] }, { maxZoom: 18 }), fitPts = pts.length > 1 ? pts : [pts[0], pts[0]];
      if (view.fitSafe) view.fitSafe(fitPts, fitOpts); else map.fitBounds(fitPts, fitOpts);
      let from = null, note = '';
      try { from = await (o.locate ? o.locate() : global.SecMyLocation.read()); note = MSG.FROM_ME; } catch (e) { from = null; }
      if (my !== seq) return null; // أُغلقت أو بحث آخر أثناء التحديد / closed or another search meanwhile
      if (!from && stRec) { from = { lat: Number(stRec.lat), lng: Number(stRec.lng) }; note = MSG.FROM_STATION; }
      rows = cabs.map(function (s) { return { s: s, km: from ? Q.distanceKm(from, { lat: Number(s.lat), lng: Number(s.lng) }) : null }; });
      shown = rows; draw_(rows, note);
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
      if (pick.msg) { message_(pick.msg); return; }
      if (!/^\d+$/.test(pick.station)) { message_(MSG.NONE + pick.station); return; }
      show(pick.station);
    }
    view.tools.addEventListener('click', onToolsClick_);
    // «الملاحة» في نافذة الكبينة (تفويض) — «navigate» in the cabinet popup (delegation)
    function onPopupOpen_(e) { const src = e.popup && e.popup._source; openCab = src && src._secCab ? src._secCab : null; }
    function onMapClick_(e) {
      const b = e.target.closest && e.target.closest('[data-cab-act="go"]');
      if (!b || !openCab) return;
      const s = openCab; map.closePopup();
      try { if (o.onNavigate) o.onNavigate(s); } catch (err) { /* لا تكسر الخريطة / never breaks the map */ }
    }
    map.on('popupopen', onPopupOpen_);
    map.getContainer().addEventListener('click', onMapClick_);

    return {
      show: show, clear: clear,
      list: function () { return shown.map(function (r) { return { id: r.s.id, km: r.km }; }); },
      active: function () { return on; },
      destroy: function () {
        clear();
        view.tools.removeEventListener('click', onToolsClick_);
        map.off('popupopen', onPopupOpen_); map.getContainer().removeEventListener('click', onMapClick_);
        btn.remove();
      }
    };
  }

  global.SecCabinetsTool = { mountMap: mountMap, MSG: MSG, spaced: spaced_ };
})(typeof window !== 'undefined' ? window : globalThis);
