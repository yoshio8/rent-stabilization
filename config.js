// =====================================================================
// DASHBOARD CONFIG: edit text, colors and categories here.
// app.js reads this file; you usually don't need to touch app.js.
// =====================================================================

var config = {
  accessToken: 'pk.eyJ1IjoieW9zaGlvajIiLCJhIjoiY212ems3enNwMDA2ZTJ6cHNlZjB2dWJtMyJ9.jWqxWy4zIygoA2tRhcnSkg',
  style: 'mapbox://styles/mapbox/dark-v11',
  dataUrl: './data/rs_bldgs_for_dashboard_sf.geojson',
  center: [-73.94, 40.71],
  zoom: 10,

  logo: './assets/chpc-logo-white.png',
  logoAlt: 'CHPC: Citizens Housing & Planning Council, New York City',
  logoLink: 'https://chpcny.org',

  title: 'Rent-Stabilized Buildings in NYC',
  subtitle: 'Each point is a building with rent-stabilized units, shaded by HPD violations per unit and sized by number of <i>stabilized</i> units. Use the toggles to filter the map by building type.',
  footer: 'Source: CHPC analysis of rent-stabilized building data.',

  // Total units in the building (totals, charts, popup).
  unitsField: 'units_clean',
  // Point size: rent-stabilized (registered) units in the building.
  sizeField: 'registered_units',
  sizeLabel: 'Stabilized units',

  // Point size: circle area is proportional to stabilized units, capped at
  // this percentile of the data (computed when it loads; ~200 units), so a
  // few 1,000+ unit buildings don't swamp the map. Buildings above the cap
  // all get the largest dot. Radii in px at zoom 10 (whole city) and 15
  // (a few blocks); zooms in between blend them.
  sizeScale: {
    // TEST: true = every building the same size (uniformRadius, px at zoom
    // 10 and 15). Set to false to size by stabilized units again.
    uniform: true,
    uniformRadius: { 10: 1.8, 15: 5.5 },
    capPercentile: 99,
    maxRadius: { 10: 9, 15: 22 },
    minRadius: { 10: 1.2, 15: 3 }
  },

  // Point shading: HPD housing-code violations PER UNIT (perUnitField,
  // hmc_per_unit in the data: classes A + B + C divided by total units). Each bin starts at `min`; the last bin means "and up".
  // Bins follow the data: about a third of buildings have none, the median
  // is ~0.15 per unit, and ~1 in 8 have 2+ per unit. Colors run muted tan
  // through yellow and orange to bright red, so the worst are the reddest.
  // The legend can switch the map back to building-type colors.
  violations: {
    label: 'HPD violations per unit',
    hint: 'Click below to filter buildings by violations per unit.',
    // Violations per unit, straight from the data (sets the color).
    perUnitField: 'hmc_per_unit',
    // Violation counts by class (added up for the popup's total).
    fields: ['hmc_class_a', 'hmc_class_b', 'hmc_class_c'],
    classLabels: { hmc_class_c: 'C', hmc_class_b: 'B', hmc_class_a: 'A' },
    // Hide buildings with no violations from the map (and the legend) while
    // shading by violations. Totals and charts still count them. Set to
    // false to draw them in the "None" color.
    hideNone: false,
    bins: [
      { min: 0,     label: 'None',       color: '#7d8794' },
      { min: 1e-9,  label: 'Under 0.25', color: '#a3906a' },
      { min: 0.25,  label: '0.25–0.49',  color: '#f2c14e' },
      { min: 0.5,   label: '0.5–0.99',   color: '#f59a3c' },
      { min: 1,     label: '1–1.99',     color: '#f0602b' },
      { min: 2,     label: '2 or more',  color: '#ff2442' }
    ]
  },
  // What the map is shaded by when the page opens: 'violations' or 'type'.
  shadeBy: 'violations',

  // Building size slider (filters on total units, unitsField). Stops are
  // the handle positions; the last one means "and up".
  sizeSlider: {
    label: 'Building size',
    stops: [1, 5, 10, 20, 50, 100, 200, 500]
  },

  // Point color: one color per value of this field. Order sets the legend
  // and toggle order. Categories with the same `group` are listed under
  // that heading, indented, with `label` as the short name beneath it.
  // `chartLabel` (optional) is a shorter name used on the bar chart only.
  // The three Legacy shades are one blue ramp (stronger = more stabilized).
  // Buildings whose value isn't listed here (e.g. Class B) are left out of
  // the map, charts and totals entirely.
  color: {
    field: 'overall_cat_legacy',
    label: 'Building type',
    // Heading shown on the checkbox list for a group (charts/legend use the
    // short group name, e.g. "Legacy, 90%+ Stabilized").
    groupLabels: { Legacy: 'Legacy (Pre-1974)' },
    categories: [
      { value: 'Legacy 90%+ Stab',   group: 'Legacy',   label: '90%+ Stabilized',      chartLabel: 'Legacy, 90%+ Stab',  color: '#3b82e6' },
      { value: 'Legacy 35-89% Stab', group: 'Legacy',   label: '35–89% Stabilized',     chartLabel: 'Legacy, 35–89% Stab', color: '#7fb0f0' },
      { value: 'Legacy <35% Stab',   group: 'Legacy',   label: 'Under 35% Stabilized', chartLabel: 'Legacy, <35% Stab',  color: '#c4daf7' },
      { value: 'Post-74 Mixed-Income', label: 'Post-74 Mixed-Income', color: '#f4a261' },
      { value: 'Reg Agreement',      label: 'Regulatory Agreement', color: '#5fbf6a' }
    ]
  },

  // Filter toggles. Each gets a row of on/off buttons and a chart.
  // Its categories come from config.color above (same field, labels, order).
  // To add more filter groups, see extraFilters below.
  // 'color' = building type (config.color); 'violations' = violations per
  // unit (config.violations). Each is a collapsible section in the panel.
  filters: ['color', 'violations'],
  // Sections open when the page loads.
  openFilters: ['color'],

  // Not shown as toggles. reg_cat's labels are used for "Regulation" in the
  // building popup. Move any of
  // these into `filters` (replace 'color' or add after it) to make it a
  // toggle group with its own chart again.
  extraFilters: [
    {
      field: 'reg_cat',
      label: 'Regulation',
      categories: [
        { value: 'Reg Agreement', label: 'Regulatory agreement' },
        { value: 'Mixed-Income',  label: 'Mixed-income' },
        { value: 'Other',         label: 'Other' }
      ]
    },
    {
      field: 'age_cat',
      label: 'Building age',
      categories: [
        { value: 'Legacy',  label: 'Pre-1974' },
        { value: 'Post-74', label: 'Post-1974' }
      ]
    },
    {
      field: 'pct_stab_cat',
      label: 'Share of units stabilized',
      categories: [
        { value: '90%+ Stab',   label: '90%+' },
        { value: '35-89% Stab', label: '35–89%' },
        { value: '<35% Stab',   label: 'Under 35%' }
      ]
    }
  ]
};
