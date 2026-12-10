// =====================================================================
// Rent-stabilized buildings dashboard. You usually only need config.js.
//
// Sections:
//   1. Settings and helpers
//   2. Filter state
//   3. Map: setup, points, popups
//   4. Side panel: totals, toggles, charts
//   5. Legend: colors (clickable) and sizes
//   6. Startup
// =====================================================================


// ---------------------------------------------------------------------
// 1. Settings and helpers
// ---------------------------------------------------------------------

var INK = {
  surface: '#161a20',  // panel background (gaps between stacked bar segments)
  axis: '#9aa3ad',
  grid: '#2c333b',
  text: '#e8eaed',
  pointStroke: '#111418'
};
var POINT_OPACITY = 0.8;
var OFF_ALPHA = '38';  // hex alpha for bars of categories toggled off

var COLOR_FIELD = config.color.field;
var UNITS = config.unitsField;
var COLOR_OF = {}, COLOR_LABEL = {};
var SIZE = config.sizeField || UNITS; // point size
// A category's full name: "Legacy, 90%+ Stabilized" for grouped ones.
function fullLabel(c) { return c.group ? c.group + ', ' + c.label : c.label; }
config.color.categories.forEach(function (c) { COLOR_OF[c.value] = c.color; COLOR_LABEL[c.value] = fullLabel(c); });

// Violation shading. VIOL_PU (violations per unit, from the data:
// config.violations.perUnitField) sets the color. VIOL (sum of
// config.violations.fields) is added at load for the popup.
var VIOL_CFG = config.violations, VIOL = 'viol_total', VIOL_PU = (VIOL_CFG && VIOL_CFG.perUnitField) || 'viol_per_unit';
var shadeBy = VIOL_CFG ? (config.shadeBy || 'violations') : 'type';
function violBin(n) {
  var bins = VIOL_CFG.bins, b = bins[0];
  bins.forEach(function (x) { if (n >= x.min) b = x; });
  return b;
}
// Map paint color for the current shading.
function shadeExpression() {
  if (shadeBy === 'violations') {
    var e = ['step', ['get', VIOL_PU], VIOL_CFG.bins[0].color];
    VIOL_CFG.bins.slice(1).forEach(function (b) { e.push(b.min, b.color); });
    return e;
  }
  var color = ['match', ['get', COLOR_FIELD]];
  config.color.categories.forEach(function (c) { color.push(c.value, c.color); });
  color.push('#808183'); // anything not listed in config.color
  return color;
}
// Buildings with no violations are left off the map while shading by
// violations (config.violations.hideNone). Totals and charts still count them.
function hidingNone() { return shadeBy === 'violations' && VIOL_CFG.hideNone; }
function shadeColor(p) {
  return shadeBy === 'violations' ? violBin(p[VIOL_PU]).color : (COLOR_OF[p[COLOR_FIELD]] || '#808183');
}

var fmt = new Intl.NumberFormat('en-US');
var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 0 });
var allRows = [];          // every building's properties, once loaded
var metric = 'units';      // charts show 'units' (sum of units) or 'bldgs' (count)

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}
function valueOf(p) { return metric === 'units' ? p[UNITS] : 1; }

// Point radius (px) for a unit count at a zoom level.
// Proportional-symbol scaling: circle AREA is proportional to units
// (radius = maxRadius * sqrt(units / cap)), the cartographic standard, so a
// 400-unit dot has 4x the ink of a 100-unit dot. The data is very skewed
// (median ~8 units, a few buildings over 8,000), so the scale is capped at a
// high percentile (config.sizeScale.capPercentile, set from the data at load):
// buildings above the cap all get the largest dot. A minimum radius keeps
// tiny buildings visible. Zooms between 10 and 15 blend the two radii.
var SIZE_CAP = 200; // replaced with the data's percentile when it loads
var RMAX = config.sizeScale.maxRadius, RMIN = config.sizeScale.minRadius;
function radiusAt(units, zoom) {
  var f = Math.sqrt(Math.min(Math.max(units, 0), SIZE_CAP) / SIZE_CAP);
  function at(z) { return Math.max(RMIN[z], RMAX[z] * f); }
  var t = Math.min(1, Math.max(0, (zoom - 10) / 5));
  return at(10) + (at(15) - at(10)) * t;
}
// config.sizeScale.uniform: every building gets the same dot (radius
// uniformRadius at zoom 10 and 15), and the size key is hidden.
var UNIFORM = config.sizeScale.uniform ? config.sizeScale.uniformRadius : null;
function radiusExpression() {
  if (UNIFORM) return ['interpolate', ['linear'], ['zoom'], 10, UNIFORM[10], 15, UNIFORM[15]];
  var f = ['sqrt', ['/', ['min', ['max', ['get', SIZE], 0], SIZE_CAP], SIZE_CAP]];
  function at(z) { return ['max', RMIN[z], ['*', RMAX[z], f]]; }
  return ['interpolate', ['linear'], ['zoom'], 10, at(10), 15, at(15)];
}
// The cap: the given percentile of the size field, rounded to a round number
// (e.g. 202 -> 200) so the legend reads cleanly.
function setSizeCap(rows) {
  var v = rows.map(function (p) { return p[SIZE]; }).filter(function (x) { return x > 0; })
    .sort(function (a, b) { return a - b; });
  if (!v.length) return;
  var q = v[Math.min(v.length - 1, Math.floor(v.length * config.sizeScale.capPercentile / 100))];
  var mag = Math.pow(10, Math.floor(Math.log10(q)));
  SIZE_CAP = Math.max(1, Math.round(q / mag * 2) / 2 * mag); // nearest half-magnitude: 150, 200, 250...
}


// ---------------------------------------------------------------------
// 2. Filter state
// selected[field] = Set of values switched on. One entry per filter group
// in config.filters, plus the color field (toggled from the legend).
// A field only filters when something in it is switched off.
// ---------------------------------------------------------------------

// Toggle groups in the side panel. 'color' in config.filters means the
// point-color field (overall_cat_legacy), using config.color's categories.
// 'violations' means the violations-per-unit bins (config.violations), as a
// category field (VIOL_BIN) added to each building at load.
var VIOL_BIN = 'viol_bin';
var VIOL_GROUP = VIOL_CFG && {
  field: VIOL_BIN, label: VIOL_CFG.label, hint: VIOL_CFG.hint,
  categories: VIOL_CFG.bins.map(function (b) { return { value: b.label, label: b.label, color: b.color }; })
};
var FILTERS = (config.filters || []).map(function (f) {
  return f === 'color' ? config.color : f === 'violations' ? VIOL_GROUP : f;
}).filter(Boolean);
// Every toggleable field: the panel groups, plus the color field (also
// toggled from the legend) if the panel doesn't already have it.
var GROUPS = FILTERS.slice();
[config.color, VIOL_GROUP].forEach(function (g) {
  if (g && !GROUPS.some(function (x) { return x.field === g.field; })) GROUPS.push(g);
});
// The group the legend shows (and toggles): what the map is shaded by.
function legendGroup() { return shadeBy === 'violations' ? VIOL_GROUP : config.color; }
// Fields listed in the building popup (the color field is its title).
var DETAILS = FILTERS.concat(config.extraFilters || []).filter(function (g) { return g.field !== COLOR_FIELD && g.field !== VIOL_BIN; });
var selected = {};
// Building size slider: stops along the track (total units, config.sizeSlider).
// The span between the two handles is inclusive; the last stop means
// "and up". size.lo / size.hi are indexes into SIZE_SLIDER.
var SIZE_SLIDER = (config.sizeSlider && config.sizeSlider.stops) || [1, 5, 10, 20, 50, 100, 200, 500];
var size = { lo: 0, hi: SIZE_SLIDER.length - 1 };
function sizeMin() { return size.lo > 0 ? SIZE_SLIDER[size.lo] : null; }
function sizeMax() { return size.hi < SIZE_SLIDER.length - 1 ? SIZE_SLIDER[size.hi] : null; }

function resetSelection() {
  GROUPS.forEach(function (g) {
    selected[g.field] = new Set(g.categories.map(function (c) { return c.value; }));
  });
  size.lo = 0; size.hi = SIZE_SLIDER.length - 1;
  if (sizeRange) sizeRange.set(size.lo, size.hi);
}
function isPartial(g) { return selected[g.field].size < g.categories.length; }

// Does building p pass every filter (optionally ignoring one field)?
function passes(p, exceptField) {
  var lo = sizeMin(), hi = sizeMax();
  if (lo != null && p[UNITS] < lo) return false;
  if (hi != null && p[UNITS] > hi) return false;
  for (var i = 0; i < GROUPS.length; i++) {
    var g = GROUPS[i];
    if (g.field === exceptField || !isPartial(g)) continue;
    if (!selected[g.field].has(p[g.field])) return false;
  }
  return true;
}
function mapFilter() {
  var f = ['all'], lo = sizeMin(), hi = sizeMax();
  if (lo != null) f.push(['>=', ['get', UNITS], lo]);
  if (hi != null) f.push(['<=', ['get', UNITS], hi]);
  if (hidingNone()) f.push(['>', ['get', VIOL], 0]);
  GROUPS.forEach(function (g) {
    if (isPartial(g)) f.push(['in', ['get', g.field], ['literal', Array.from(selected[g.field])]]);
  });
  return f;
}
// Click a category (checkbox, bar or legend row), or a group heading
// (several values at once):
//   - everything is showing: show ONLY what was clicked
//   - otherwise: add it, or remove it if it's already showing
//   - removing the last one: back to showing everything
function toggle(field, value) { toggleMany(field, [value]); }
function toggleMany(field, vals) {
  var g = GROUPS.find(function (x) { return x.field === field; });
  var all = g.categories.map(function (c) { return c.value; });
  var s = selected[field];
  var allOn = !isPartial(g);
  var clickedOn = vals.every(function (v) { return s.has(v); });
  if (allOn) s = new Set(vals);
  else if (clickedOn) { vals.forEach(function (v) { s.delete(v); }); if (!s.size) s = new Set(all); }
  else vals.forEach(function (v) { s.add(v); });
  selected[field] = s;
  update();
}


// ---------------------------------------------------------------------
// 3. Map: setup, points, popups
// ---------------------------------------------------------------------

mapboxgl.accessToken = config.accessToken;
var map = new mapboxgl.Map({
  container: 'map', style: config.style,
  center: config.center, zoom: config.zoom
});
map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'bottom-right');

// Hide basemap labels outside a rough outline of NYC.
var NYC_OUTLINE = { type: 'Polygon', coordinates: [[
  [-74.26, 40.49], [-74.25, 40.53], [-74.21, 40.56], [-74.20, 40.60], [-74.20, 40.635],
  [-74.18, 40.645], [-74.07, 40.648], [-74.04, 40.69], [-74.025, 40.71], [-74.015, 40.75],
  [-74.00, 40.78], [-73.97, 40.82], [-73.945, 40.86], [-73.925, 40.88], [-73.915, 40.915],
  [-73.85, 40.905], [-73.81, 40.885], [-73.77, 40.875], [-73.755, 40.80], [-73.74, 40.77],
  [-73.70, 40.75], [-73.725, 40.72], [-73.73, 40.66], [-73.745, 40.635], [-73.74, 40.59],
  [-73.74, 40.54], [-74.00, 40.54], [-74.10, 40.51], [-74.26, 40.49]
]] };
function hideOutsideLabels() {
  map.getStyle().layers.forEach(function (l) {
    if (l.type !== 'symbol') return;
    var inside = ['within', NYC_OUTLINE];
    map.setFilter(l.id, l.filter ? ['all', l.filter, inside] : inside);
  });
}

// Phones: keep the map's center clear of the bottom sheet. (Desktop: the
// map already starts at the side panel's edge, see style.css.)
function isPhone() { return window.innerWidth <= 760; }
function setMapPadding() {
  var side = document.getElementById('sidebar');
  map.setPadding({ top: 0, bottom: isPhone() ? side.offsetHeight : 0, left: 0, right: 0 });
  map.resize(); // the map's box changes size between phone and desktop layouts
}

function addPoints(geo) {
  map.addSource('bldgs', { type: 'geojson', data: geo });
  map.addLayer({
    id: 'bldgs', type: 'circle', source: 'bldgs',
    // Sized dots: big points drawn under small ones. Same-size dots: the most
    // violations per unit drawn on top.
    layout: { 'circle-sort-key': UNIFORM && VIOL_CFG ? ['get', VIOL_PU] : ['-', 0, ['get', SIZE]] },
    paint: {
      'circle-color': shadeExpression(),
      'circle-radius': radiusExpression(),
      'circle-opacity': POINT_OPACITY
    }
  });
}

// Click a building: address (title, with its map color), then total units,
// stabilized units, share stabilized, year built and regulation.
function popupHTML(p) {
  function row(k, v) { return '<tr><th>' + k + '</th><td>' + esc(v) + '</td></tr>'; }
  var reg = DETAILS.find(function (g) { return g.field === 'reg_cat'; });
  var regCat = reg && reg.categories.find(function (c) { return c.value === p.reg_cat; });
  var share = p.pct_rent_stab_clean;
  var viol = '';
  if (VIOL_CFG) {
    var parts = Object.keys(VIOL_CFG.classLabels).map(function (f) {
      return 'Class ' + VIOL_CFG.classLabels[f] + ': ' + fmt.format(+p[f] || 0);
    });
    viol = '<tr><th>' + esc(VIOL_CFG.label) + '</th><td>' + (+p[VIOL_PU]).toFixed(2) + '</td></tr>' +
      '<tr><th>HPD violations</th><td>' + fmt.format(p[VIOL]) +
      (p[VIOL] ? '<div class="pop-sub">' + esc(parts.join(' · ')) + '</div>' : '') + '</td></tr>';
  }
  return '<div class="pop-title"><span class="dot" style="background:' + shadeColor(p) + '"></span>' +
    esc(p.address_clean || 'Address unknown') + '</div>' +
    '<table>' +
    row('Total units', fmt.format(p[UNITS])) +
    row('Stabilized units', fmt.format(+p.registered_units || 0)) +
    row('Share stabilized', share != null && share !== '' ? Math.round(+share) + '%' : '–') +
    row('Year built', +p.year_built ? Math.round(+p.year_built) : 'Unknown') +
    (p.reg_cat != null ? row('Regulation', regCat ? regCat.label : p.reg_cat)
      : row('Building type', COLOR_LABEL[p[COLOR_FIELD]] || '–')) +
    viol +
    '</table>';
}
function addPopups() {
  map.on('click', 'bldgs', function (e) {
    var f = e.features[0];
    new mapboxgl.Popup({ maxWidth: '300px' }).setLngLat(f.geometry.coordinates)
      .setHTML(popupHTML(f.properties)).addTo(map);
  });
  map.on('mouseenter', 'bldgs', function () { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'bldgs', function () { map.getCanvas().style.cursor = ''; });
}


// ---------------------------------------------------------------------
// 4. Side panel: totals, toggles, charts
// Each filter group has a row of toggle buttons and a stacked bar chart:
// one bar per category, split by building type (the map colors). A chart
// counts buildings that pass the OTHER groups' filters, so switched-off
// bars stay visible (faded) and show what switching them back on adds.
// Clicking a bar toggles it too.
// ---------------------------------------------------------------------

var charts = {}; // field -> Chart

function buildPanel() {
  var brand = document.getElementById('brand');
  if (config.logo) {
    var img = '<img src="' + config.logo + '" alt="' + esc(config.logoAlt) + '">';
    brand.innerHTML = config.logoLink ? '<a href="' + config.logoLink + '" target="_blank" rel="noopener">' + img + '</a>' : img;
  }
  document.getElementById('title').textContent = config.title;
  document.title = config.title;
  // innerHTML so the config text can use simple tags like <i>, <b> or <a>.
  document.getElementById('subtitle').innerHTML = config.subtitle;
  document.getElementById('footer').innerHTML = config.footer;

  // Each filter group is an accordion section: a header button (name, what's
  // selected, chevron) that opens a body with the options and chart.
  var open = config.openFilters || [FILTERS[0] && FILTERS[0].field];
  document.getElementById('filters').innerHTML = FILTERS.map(function (g) {
    var isOpen = open.indexOf(g.field) >= 0 || open.indexOf(g === config.color ? 'color' : g === VIOL_GROUP ? 'violations' : '') >= 0;
    var bodyId = 'acc-' + g.field;
    return '<section class="filter' + (isOpen ? ' open' : '') + '" data-field="' + g.field + '">' +
      '<button type="button" class="acc-head" aria-expanded="' + isOpen + '" aria-controls="' + bodyId + '">' +
      '<span class="acc-title">' + esc(g.label) + '</span><span class="acc-state"></span>' +
      '<span class="acc-chev" aria-hidden="true"></span></button>' +
      '<div class="acc-body" id="' + bodyId + '"' + (isOpen ? '' : ' hidden') + '>' +
      '<p class="hint">' + esc(g.hint || 'Click below to filter buildings by category.') + '</p>' +
      '<div class="options" role="group" aria-label="' + esc(g.label) + '">' + optionsHTML(g) + '</div>' +
      '<div class="chart-wrap" style="height:' + (g.categories.length * CHART_ROW + 8) + 'px"><canvas></canvas></div>' +
      '</div></section>';
  }).join('') +
    '<section class="slider-sec">' +
    '<h2>' + esc((config.sizeSlider && config.sizeSlider.label) || 'Building size') + '</h2>' +
    '<p class="hint">Drag the handles to show only buildings with this many total units.</p>' +
    rangeSliderHTML('size-range', 'Total units') + '</section>';

  sizeRange = wireRange('size-range', {
    min: 0, max: SIZE_SLIDER.length - 1, lo: size.lo, hi: size.hi,
    ticks: SIZE_SLIDER.map(function (v, i) {
      return { value: i, label: i === SIZE_SLIDER.length - 1 ? v + '+' : String(v) };
    }),
    format: function (lo, hi) {
      var last = SIZE_SLIDER.length - 1, a = SIZE_SLIDER[lo], b = SIZE_SLIDER[hi];
      if (lo === 0 && hi === last) return 'All sizes';
      if (hi === last) return a + '+ units';
      return a === b ? a + (a === 1 ? ' unit' : ' units') : a + '–' + b + ' units';
    },
    onChange: function (lo, hi) {
      size.lo = lo; size.hi = hi;
      // Wait for a pause in the drag so the map isn't re-filtered every pixel.
      clearTimeout(sizeTimer);
      sizeTimer = setTimeout(update, 100);
    }
  });

  document.querySelectorAll('.filter').forEach(function (sec) {
    var field = sec.dataset.field, g = FILTERS.find(function (x) { return x.field === field; });
    // Open / close the section. Charts in a closed section have no size, so
    // resize on opening.
    var head = sec.querySelector('.acc-head'), body = sec.querySelector('.acc-body');
    head.addEventListener('click', function () {
      var open = body.hidden;
      body.hidden = !open;
      sec.classList.toggle('open', open);
      head.setAttribute('aria-expanded', String(open));
      if (open && charts[field]) charts[field].resize();
    });
    sec.querySelectorAll('.opt[data-value]').forEach(function (b) {
      b.addEventListener('click', function () { toggle(field, b.dataset.value); });
    });
    // Group heading: same rules as one option, for the whole group.
    sec.querySelectorAll('.opt[data-group]').forEach(function (b) {
      b.addEventListener('click', function () {
        toggleMany(field, g.categories.filter(function (c) { return c.group === b.dataset.group; })
          .map(function (c) { return c.value; }));
      });
    });
    // Hovering a row highlights its bar(s) in the chart.
    function indexesOf(b) {
      return g.categories.map(function (c, i) {
        return (b.dataset.value != null ? c.value === b.dataset.value : c.group === b.dataset.group) ? i : -1;
      }).filter(function (i) { return i >= 0; });
    }
    sec.querySelectorAll('.opt').forEach(function (b) {
      b.addEventListener('mouseenter', function () { setHover(field, indexesOf(b)); });
      b.addEventListener('mouseleave', function () { setHover(field, []); });
    });
  });

  document.querySelectorAll('#metric-toggle button').forEach(function (b) {
    b.addEventListener('click', function () {
      metric = b.dataset.metric;
      document.querySelectorAll('#metric-toggle button').forEach(function (x) { x.classList.toggle('on', x === b); });
      update();
    });
  });
  document.getElementById('reset').addEventListener('click', function () { resetSelection(); update(); });
}

// Two-handle range slider: two stacked <input type="range"> on one track,
// with a colored fill between the handles. Returns { set(lo, hi) }.
var sizeRange = null, sizeTimer = null;
function rangeSliderHTML(id, label) {
  return '<div class="range" id="' + id + '">' +
    '<div class="range-head"><span>' + label + '</span><span class="range-val"></span></div>' +
    '<div class="range-track"><div class="range-fill"></div>' +
    '<input type="range" class="lo" aria-label="' + label + ' from">' +
    '<input type="range" class="hi" aria-label="' + label + ' to"></div>' +
    '<div class="range-ticks"></div></div>';
}
// o = { min, max, lo, hi, ticks: [{ value, label }], format(lo, hi), onChange(lo, hi) }
function wireRange(id, o) {
  var root = document.getElementById(id);
  var lo = root.querySelector('.lo'), hi = root.querySelector('.hi');
  var fill = root.querySelector('.range-fill'), val = root.querySelector('.range-val');
  var span = Math.max(1, o.max - o.min);
  function pos(v) { return (v - o.min) / span; } // 0–1 along the track
  [lo, hi].forEach(function (el) { el.min = o.min; el.max = o.max; el.step = 1; });
  lo.value = o.lo; hi.value = o.hi;
  root.querySelector('.range-ticks').innerHTML = o.ticks.map(function (t) {
    return '<span class="tick" style="--p:' + pos(t.value) + '">' + (t.label || '') + '</span>';
  }).join('');
  function sync(fromLo) {
    var a = +lo.value, b = +hi.value;
    if (a > b) { if (fromLo) lo.value = a = b; else hi.value = b = a; } // handles can't cross
    fill.style.setProperty('--a', pos(a));
    fill.style.setProperty('--b', pos(b));
    lo.style.zIndex = a === o.max ? 3 : 2; // keep the low handle grabbable at the far end
    val.textContent = o.format(a, b);
    return [a, b];
  }
  lo.addEventListener('input', function () { var r = sync(true); o.onChange(r[0], r[1]); });
  hi.addEventListener('input', function () { var r = sync(false); o.onChange(r[0], r[1]); });
  sync(true);
  return { set: function (a, b) { lo.value = a; hi.value = b; sync(true); } };
}

function updateStats() {
  var n = 0, units = 0, stab = 0;
  allRows.forEach(function (p) {
    if (!passes(p)) return;
    n++; units += p[UNITS]; stab += p.registered_units;
  });
  function tile(v, l) { return '<div class="stat"><b>' + v + '</b><span>' + l + '</span></div>'; }
  document.getElementById('stats').innerHTML =
    tile(fmt.format(n), 'buildings') +
    tile(fmt.format(Math.round(units)), 'total units') +
    tile(fmt.format(Math.round(stab)), 'stabilized units' + (units ? ' (' + pct.format(stab / units) + ')' : ''));
}

// What clicking a category would do, given what's showing now.
function actionText(field, value) {
  var g = GROUPS.find(function (x) { return x.field === field; });
  if (!isPartial(g)) return 'Show only';
  return selected[field].has(value) ? 'Remove' : 'Add';
}

// Chart hover: the hovered bar(s) get a highlight band behind them and their
// label turns blue; the matching type row shows what a click does ("Show
// only" / "Add" / "Remove"). chart.$hover = list of hovered bar indexes (set
// from the chart itself or from hovering a type row).
var CHART_ROW = 30; // px per bar row
var barHover = {
  id: 'barHover',
  beforeDatasetsDraw: function (c) {
    var hov = c.$hover || [], ctx = c.ctx, band = CHART_ROW - 2;
    ctx.save();
    ctx.fillStyle = 'rgba(143,176,208,.14)';
    hov.forEach(function (i) {
      var y = c.scales.y.getPixelForValue(i);
      ctx.beginPath();
      ctx.roundRect(0, y - band / 2, c.width, band, 4);
      ctx.fill();
    });
    ctx.restore();
  },
  // Each bar's total at its right end.
  afterDatasetsDraw: function (c) {
    var ctx = c.ctx, totals = c.options.plugins.barHover.totals || [];
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.font = '600 11.5px ' + Chart.defaults.font.family;
    totals.forEach(function (t, i) {
      ctx.fillStyle = t.on ? INK.text : INK.axis;
      ctx.fillText(fmt.format(Math.round(t.value)), c.scales.x.getPixelForValue(t.value) + 6, c.scales.y.getPixelForValue(i));
    });
    ctx.restore();
  }
};

// Highlight bars and option rows together. idx = bar indexes (or []).
function setHover(field, idx) {
  var c = charts[field];
  var key = idx.join(',');
  if (c && (c.$hover || []).join(',') !== key) { c.$hover = idx; c.update('none'); }
  var g = FILTERS.find(function (x) { return x.field === field; });
  var vals = idx.map(function (i) { return g.categories[i].value; });
  document.querySelectorAll('.filter[data-field="' + field + '"] .opt[data-value]').forEach(function (b) {
    b.classList.toggle('hover', vals.indexOf(b.dataset.value) >= 0 && idx.length === 1);
  });
}

// The value axis runs to the longest bar, so bars use the full width.
function axisMax(totals) {
  return Math.max.apply(null, totals.map(function (t) { return t.value; }).concat([1]));
}

function updateChart(g) {
  var cats = g.categories.map(function (c) { return c.value; });
  var on = cats.map(function (v) { return selected[g.field].has(v); });
  // sums[colorValue][categoryIndex]
  var sums = {};
  config.color.categories.forEach(function (c) { sums[c.value] = cats.map(function () { return 0; }); });
  allRows.forEach(function (p) {
    var i = cats.indexOf(p[g.field]);
    if (i < 0 || !sums[p[COLOR_FIELD]] || !passes(p, g.field)) return;
    sums[p[COLOR_FIELD]][i] += valueOf(p);
  });
  var datasets = config.color.categories.map(function (c) {
    return {
      label: fullLabel(c), data: sums[c.value],
      backgroundColor: on.map(function (x) { return x ? c.color : c.color + OFF_ALPHA; }),
      borderColor: INK.surface, borderWidth: { left: 0, right: 1, top: 0, bottom: 0 }, borderSkipped: false,
      barPercentage: 0.8, categoryPercentage: 0.9
    };
  });
  var totals = cats.map(function (_, i) {
    return { on: on[i], value: datasets.reduce(function (a, d) { return a + d.data[i]; }, 0) };
  });
  var labels = g.categories.map(function (c) { return c.chartLabel || fullLabel(c); }); // short names on the chart

  var c = charts[g.field];
  if (c) {
    c.data.labels = labels; c.data.datasets = datasets;
    c.options.plugins.barHover.totals = totals;
    c.options.scales.x.max = axisMax(totals);
    c.update();
    return;
  }
  var canvas = document.querySelector('.filter[data-field="' + g.field + '"] canvas');
  function isHovered(ctx) { return (ctx.chart.$hover || []).indexOf(ctx.index) >= 0; }
  // Which bar row is under the mouse (anywhere across the row, labels too).
  function rowAt(chart, e) {
    var a = chart.chartArea;
    if (e.type === 'mouseout' || e.y < a.top || e.y > a.bottom) return null;
    var i = chart.scales.y.getValueForPixel(e.y);
    return i != null && cats[i] != null ? i : null;
  }
  charts[g.field] = new Chart(canvas, {
    type: 'bar', data: { labels: labels, datasets: datasets }, plugins: [barHover],
    options: {
      indexAxis: 'y', maintainAspectRatio: false, animation: { duration: 300 },
      layout: { padding: { right: 58 } }, // room for the totals
      onClick: function (e, _els, chart) {
        var i = rowAt(chart, e);
        if (i != null) toggle(g.field, cats[i]);
      },
      onHover: function (e, _els, chart) {
        var i = rowAt(chart, e);
        e.native.target.style.cursor = i != null ? 'pointer' : '';
        setHover(g.field, i != null ? [i] : []);
      },
      plugins: {
        legend: { display: false },
        tooltip: { enabled: false },
        barHover: { totals: totals, field: g.field, cats: cats }
      },
      scales: {
        // Axis ends at the longest bar (not rounded up to the next 200k).
        x: { stacked: true, beginAtZero: true, max: axisMax(totals), grid: { color: INK.grid }, border: { display: false },
          ticks: { maxTicksLimit: 4, includeBounds: false, font: { size: 10.5 }, callback: function (v) {
            return v >= 1000 ? fmt.format(v / 1000) + 'k' : fmt.format(v);
          } } },
        // Label column sized to the longest label (measured in bold, the
        // hovered style), so labels are never cut off at the left edge.
        y: { stacked: true, grid: { display: false },
          afterFit: function (scale) {
            var ctx = scale.ctx;
            ctx.save();
            ctx.font = '600 11.5px ' + Chart.defaults.font.family;
            var w = Math.max.apply(null, scale.chart.data.labels.map(function (l) { return ctx.measureText(l).width; }));
            ctx.restore();
            scale.width = Math.ceil(w) + 14; // + gap between label and bar
          },
          ticks: {
          font: function (ctx) { return { size: 11.5, weight: isHovered(ctx) ? '600' : '400' }; },
          color: function (ctx) { return isHovered(ctx) ? '#8fb0d0' : INK.axis; }
        } }
      }
    }
  });
}

// The option list for a filter group: one row per category; categories
// sharing a `group` sit indented under a heading row that toggles them all.
function optionsHTML(g) {
  // Each row: a color swatch, the name, and a hint ("Show only", "Add",
  // "Remove") that appears on hover so it's clear the row can be selected.
  function row(attrs, cls, swatch, text) {
    return '<button type="button" class="opt ' + cls + '" aria-pressed="false" ' + attrs + '>' +
      '<span class="swatch"' + (swatch ? ' style="background:' + swatch + '"' : '') + '></span>' +
      '<span class="opt-name">' + esc(text) + '</span><span class="act" aria-hidden="true"></span></button>';
  }
  function opt(c, sub) { return row('data-value="' + esc(c.value) + '"', sub ? 'sub' : '', c.color, c.label); }
  var html = '', seen = {};
  g.categories.forEach(function (c) {
    if (!c.group) { html += opt(c, false); return; }
    if (seen[c.group]) return;
    seen[c.group] = true;
    var members = g.categories.filter(function (x) { return x.group === c.group; });
    // Group swatch: its members' colors side by side.
    var stripes = members.map(function (x, i) {
      var a = 100 * i / members.length, b = 100 * (i + 1) / members.length;
      return x.color + ' ' + a + '% ' + b + '%';
    }).join(', ');
    html += row('data-group="' + esc(c.group) + '"', 'head', 'linear-gradient(to right, ' + stripes + ')',
      (g.groupLabels && g.groupLabels[c.group]) || c.group) +
      members.map(function (x) { return opt(x, true); }).join('');
  });
  return html;
}

// Option rows. While everything is showing, rows look plain (hover hint:
// "Show only"). Once some are picked, picked rows are highlighted ("Remove")
// and the rest are dimmed ("Add").
function updateChips() {
  document.querySelectorAll('.filter').forEach(function (sec) {
    var s = selected[sec.dataset.field];
    var g = FILTERS.find(function (x) { return x.field === sec.dataset.field; });
    var filtered = isPartial(g);
    sec.querySelector('.options').classList.toggle('filtered', filtered);
    sec.querySelector('.acc-state').textContent = filtered ? s.size + ' of ' + g.categories.length + ' selected' : 'All';
    sec.classList.toggle('is-filtered', filtered);
    function set(b, state) { // state: 'true' | 'false' | 'mixed'
      b.classList.toggle('on', state === 'true');
      b.classList.toggle('mixed', state === 'mixed');
      b.setAttribute('aria-pressed', filtered ? state : 'false');
      b.querySelector('.act').textContent = !filtered ? 'Show only' : state === 'true' ? 'Remove' : 'Add';
    }
    sec.querySelectorAll('.opt[data-value]').forEach(function (b) {
      set(b, s.has(b.dataset.value) ? 'true' : 'false');
    });
    // Group headings: picked, not picked, or partly picked ("mixed").
    sec.querySelectorAll('.opt[data-group]').forEach(function (b) {
      var vals = g.categories.filter(function (c) { return c.group === b.dataset.group; });
      var n = vals.filter(function (c) { return s.has(c.value); }).length;
      set(b, n === vals.length ? 'true' : n === 0 ? 'false' : 'mixed');
    });
  });
}


// ---------------------------------------------------------------------
// 5. Legend: colors (clickable, filters the map) and sizes
// ---------------------------------------------------------------------

// Units shown in the size key: two reference sizes plus the cap ("200+").
function sizeKeyValues() {
  return [10, Math.round(SIZE_CAP / 4), SIZE_CAP].filter(function (v, i, a) { return a.indexOf(v) === i; });
}

function buildLegend() {
  var legend = document.getElementById('legend');
  var byViol = shadeBy === 'violations';
  var lg = legendGroup();
  var rows = lg.categories.map(function (c, i) {
    if (byViol && hidingNone() && VIOL_CFG.bins[i].min === 0) return ''; // "None" isn't on the map
    return '<button type="button" class="row on" aria-pressed="true" data-value="' + esc(c.value) + '">' +
      '<span class="dot" style="background:' + c.color + '"></span><span class="name">' + esc(fullLabel(c)) + '</span>' +
      '<span class="count"></span></button>';
  }).join('');
  legend.innerHTML =
    (VIOL_CFG ? '<div class="shade-row"><span>Shade by</span><div class="toggle" id="shade-toggle">' +
      '<button type="button" data-shade="violations"' + (byViol ? ' class="on"' : '') + '>Violations</button>' +
      '<button type="button" data-shade="type"' + (byViol ? '' : ' class="on"') + '>Type</button></div></div>' : '') +
    '<div class="legend-title">' + esc(byViol ? VIOL_CFG.label : config.color.label) + '</div>' + rows +
    (UNIFORM ? '' : '<div class="legend-title size-title">' + esc(config.sizeLabel || 'Units') + '</div><div class="size-key"></div>') +
    '<div class="note">' + (byViol && hidingNone() ? 'Buildings with no violations are hidden. ' : '') +
    'Click a row to show only it; click others to add them. Click a building for details.</div>';
  legend.querySelectorAll('button.row').forEach(function (b) {
    b.addEventListener('click', function () { toggle(lg.field, b.dataset.value); });
  });
  legend.querySelectorAll('#shade-toggle button').forEach(function (b) {
    b.addEventListener('click', function () {
      if (shadeBy === b.dataset.shade) return;
      shadeBy = b.dataset.shade;
      map.setPaintProperty('bldgs', 'circle-color', shadeExpression());
      map.setFilter('bldgs', mapFilter());
      buildLegend();
      updateLegend();
    });
  });
  updateSizeKey();
}
function updateSizeKey() {
  if (UNIFORM) return;
  var z = map.getZoom(), keys = sizeKeyValues();
  var max = radiusAt(SIZE_CAP, z);
  document.querySelector('#legend .size-key').innerHTML = keys.map(function (u) {
    var r = radiusAt(u, z);
    return '<span class="size"><i style="width:' + 2 * r + 'px;height:' + 2 * r + 'px;margin:' + (max - r) + 'px 0"></i>' +
      fmt.format(u) + (u === SIZE_CAP ? '+' : '') + '</span>';
  }).join('');
}
function updateLegend() {
  var f = legendGroup().field, counts = {};
  allRows.forEach(function (p) {
    if (passes(p, f)) counts[p[f]] = (counts[p[f]] || 0) + valueOf(p);
  });
  document.querySelectorAll('#legend .row').forEach(function (b) {
    var on = selected[f].has(b.dataset.value);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.querySelector('.count').textContent = fmt.format(Math.round(counts[b.dataset.value] || 0));
  });
}


// ---------------------------------------------------------------------
// 6. Startup
// ---------------------------------------------------------------------

function update() {
  if (map.getLayer('bldgs')) map.setFilter('bldgs', mapFilter());
  updateChips();
  updateStats();
  FILTERS.forEach(updateChart);
  updateLegend();
}

Chart.defaults.color = INK.axis;
Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;

resetSelection();
buildPanel();
window.addEventListener('resize', setMapPadding);
setMapPadding();

var dataReady = fetch(config.dataUrl).then(function (r) {
  if (!r.ok) throw new Error('Could not load ' + config.dataUrl + ' (' + r.status + ')');
  return r.json();
});
var mapReady = new Promise(function (res) { map.on('load', res); });
document.getElementById('stats').innerHTML = '<p class="loading">Loading buildings…</p>';

Promise.all([dataReady, mapReady]).then(function (out) {
  var geo = out[0];
  // Keep only buildings with a location and a building type listed in
  // config.color (this drops Class B).
  geo.features = geo.features.filter(function (f) {
    return f.geometry && COLOR_OF[f.properties[COLOR_FIELD]];
  });
  geo.features.forEach(function (f) {
    var p = f.properties;
    p[UNITS] = +p[UNITS] || 0;
    // Stabilized units: registered_units if the data has it, otherwise
    // total units x share stabilized (pct_rent_stab_clean).
    p.registered_units = p.registered_units != null ? +p.registered_units || 0
      : Math.round(p[UNITS] * (+p.pct_rent_stab_clean || 0) / 100);
    p[SIZE] = +p[SIZE] || 0;
    if (VIOL_CFG) {
      p[VIOL] = VIOL_CFG.fields.reduce(function (t, f) { return t + (+p[f] || 0); }, 0);
      p[VIOL_PU] = p[VIOL_PU] != null ? +p[VIOL_PU] || 0 : (p[UNITS] > 0 ? p[VIOL] / p[UNITS] : 0);
      p[VIOL_BIN] = violBin(p[VIOL_PU]).label;
    }
  });
  allRows = geo.features.map(function (f) { return f.properties; });

  hideOutsideLabels();
  setSizeCap(allRows);
  addPoints(geo);
  addPopups();
  buildLegend();
  map.on('zoomend', updateSizeKey);
  update();
}).catch(function (err) {
  console.error(err);
  document.getElementById('stats').innerHTML = '<p class="loading">Error: ' + esc(err.message) +
    '. If you opened index.html by double-clicking, run a local server instead (see README).</p>';
});
