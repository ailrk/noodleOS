// Unit Converter: lengths, weights, temperatures, capacities, areas, speeds,
// data sizes and times, each way.
(() => {
  const { T, h, open } = window.noodleos.toolkit;
  // Each unit: how many of the kind's first unit one of it is.
  const KINDS = {
    Length: { m: 1, km: 1000, cm: 0.01, mm: 0.001, mile: 1609.344, yard: 0.9144, foot: 0.3048, inch: 0.0254, 'nautical mile': 1852 },
    Weight: { kg: 1, g: 0.001, mg: 1e-6, tonne: 1000, lb: 0.45359237, oz: 0.028349523125, stone: 6.35029318 },
    Temperature: { '°C': 1, '°F': 1, K: 1 },
    Capacity: { l: 1, ml: 0.001, 'm³': 1000, 'US gallon': 3.785411784, 'US pint': 0.473176473, 'US cup': 0.2365882365, 'UK gallon': 4.54609, 'UK pint': 0.56826125, tbsp: 0.01478676478, tsp: 0.00492892159 },
    Area: { 'm²': 1, 'km²': 1e6, 'cm²': 1e-4, hectare: 1e4, acre: 4046.8564224, 'ft²': 0.09290304, 'mile²': 2589988.110336 },
    Speed: { 'm/s': 1, 'km/h': 1 / 3.6, mph: 0.44704, knot: 1852 / 3600 },
    Data: { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4, bit: 0.125 },
    Duration: { s: 1, ms: 0.001, min: 60, h: 3600, day: 86400, week: 604800, year: 31557600 },
  };
  const toCelsius = { '°C': v => v, '°F': v => (v - 32) * 5 / 9, K: v => v - 273.15 }, fromCelsius = { '°C': v => v, '°F': v => v * 9 / 5 + 32, K: v => v + 273.15 };
  const convert = (kind, v, from, to) => kind === 'Temperature' ? fromCelsius[to](toCelsius[from](v)) : v * KINDS[kind][from] / KINDS[kind][to];
  const tidy = v => Number.isFinite(v) ? String(Number(v.toPrecision(10))) : '';

  window.noodleos.registerPlugin({
    name: 'Unit Converter',
    icon: 'bx-transfer-alt',
    description: T('Lengths, weights, temperatures, volumes, areas, speeds, data sizes and times, converted either way.'),
    desktop: {
      group: 'Tools',
      run(ui) {
        const { win, body } = open(ui, T('Unit Converter'), 320, 250);
        const select = (items, value) => h('select', {}, ...items.map(i => h('option', { value: i, selected: i === value }, T(i))));
        const kind = select(Object.keys(KINDS), 'Length');
        const a = h('input', { type: 'number', value: 1, style: 'flex:1;min-width:0;font-size:16px', 'aria-label': T('From') }), b = h('input', { type: 'number', style: 'flex:1;min-width:0;font-size:16px', 'aria-label': T('To') });
        let from = select([], ''), to = select([], '');
        const rows = [h('div', { class: 'tl-row' }), h('div', { class: 'tl-row' })];
        const forward = () => { b.value = a.value === '' ? '' : tidy(convert(kind.value, Number(a.value), from.value, to.value)); };
        const back = () => { a.value = b.value === '' ? '' : tidy(convert(kind.value, Number(b.value), to.value, from.value)); };
        const units = () => {
          const names = Object.keys(KINDS[kind.value]);
          from = select(names, names[0]); to = select(names, names[1]);
          from.onchange = to.onchange = forward;
          rows[0].replaceChildren(a, from); rows[1].replaceChildren(b, to);
          forward();
        };
        kind.onchange = units; a.oninput = forward; b.oninput = back;
        body.append(kind, rows[0], h('div', { class: 'tl-row', style: 'justify-content:center' },
          h('button', { class: 'btn btn-icon btn-sm', title: T('Swap'), 'aria-label': T('Swap'), onclick: () => { [from.value, to.value] = [to.value, from.value]; forward(); } }, h('i', { class: 'bx bx-sort' }))), rows[1]);
        units();
        win.show();
      },
    },
  });
  window.noodleos.toolkit.convert = convert;
})();
