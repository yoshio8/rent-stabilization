# NYC Rent-Stabilized Buildings Dashboard

One map of rent-stabilized buildings. Points are colored by `overall_cat_legacy`
and sized by `units_clean`. The side panel has toggles and a chart for the
`overall_cat_legacy` building types, which filter the map. `reg_cat`, `age_cat`
and `pct_stab_cat` show in the building popup and can be turned back into
toggle groups in `config.js` (see `extraFilters`).

## Files
- `config.js`: **edit this**. Title, text, colors, category labels and order
- `app.js`: the engine (map, filters, charts, legend, popups)
- `index.html`, `style.css`: layout and styling
- `data/rent_stab_bldgs_pcts_sf.geojson`: the data

## How the filters work
- Click a toggle button or a chart bar to switch a category on or off.
- Click a building type in the legend (top right) to hide or show it.
- Each chart counts buildings that pass the *other* filters, so bars you
  switched off stay visible (faded), showing what you'd add back.
- "Units / Buildings" switches what the charts and legend counts measure.

## Run it
Browsers won't load the GeoJSON if you double-click `index.html`. Instead:

1. Open Terminal, `cd` into this folder
2. Run `python3 -m http.server`
3. Go to http://localhost:8000

(Or open the folder in VS Code and use the Live Server extension.)
