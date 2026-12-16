/* Footer visitor map.

   Draws a dot-grid world map and lights up the countries visitors came from.
   Two static files feed it, both same-origin:
     world-dots.json  the grid, each land dot tagged with a country code
                      (built by scripts/build_world_dots.py)
     visitors.json    totals per country from GoatCounter, refreshed on every
                      deploy (written by scripts/fetch_visitor_stats.py)

   If visitors.json is missing the widget stays hidden, so a failed stats fetch
   never leaves a broken box in the footer. */
(function () {
  'use strict';

  var root = document.getElementById('visitor-map');
  if (!root || !window.fetch) { return; }

  var PITCH = 10;                         // grid units between dots in a row
  var ROW_H = PITCH * Math.sqrt(3) / 2;   // rows are staggered into a hex lattice
  var LEVELS = 4;

  function json(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (response) {
      if (!response.ok) { throw new Error(url + ' ' + response.status); }
      return response.json();
    });
  }

  function number(n) { return n.toLocaleString('en-US'); }
  function plural(n, word) { return number(n) + ' ' + word + (n === 1 ? '' : 's'); }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"]/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch];
    });
  }

  function cellX(col, row) { return (col + (row % 2 ? 0.5 : 0)) * PITCH; }
  function cellY(row) { return row * ROW_H; }

  Promise.all([json(root.dataset.world), json(root.dataset.stats)]).then(function (loaded) {
    render(loaded[0], loaded[1]);
  }).catch(function () { /* stay hidden */ });

  function render(world, stats) {
    var countries = (stats.countries || []).filter(function (c) { return c.count > 0; });
    var byCode = {};
    var max = 0;
    countries.forEach(function (c) {
      byCode[c.code] = c;
      if (c.count > max) { max = c.count; }
    });
    // Log scale: a handful of countries usually dwarf the rest, and a linear
    // ramp would paint everything else the lightest step.
    countries.forEach(function (c) {
      var t = max > 1 ? Math.log(c.count + 1) / Math.log(max + 1) : 1;
      c.level = Math.min(LEVELS, Math.max(1, Math.ceil(t * LEVELS)));
    });

    // Which country owns each grid cell.
    var owner = {};
    var hasDots = {};
    Object.keys(world.land).forEach(function (code) {
      var cells = world.land[code];
      for (var i = 0; i < cells.length; i += 2) {
        owner[cells[i] + ',' + cells[i + 1]] = code;
      }
      hasDots[code] = true;
    });
    // Countries too small to own a dot (Singapore, Hong Kong, ...) take over
    // the cell nearest their centre, so a visit from them is never invisible.
    countries.forEach(function (c) {
      var anchor = world.anchors[c.code];
      if (!hasDots[c.code] && anchor) { owner[anchor[0] + ',' + anchor[1]] = c.code; }
    });

    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    var groups = {};
    var visited = [];                     // [x, y, code] for hit-testing
    Object.keys(owner).forEach(function (key) {
      var parts = key.split(',');
      var col = +parts[0], row = +parts[1];
      var x = cellX(col, row), y = cellY(row);
      var code = owner[key];
      var seen = byCode[code];
      if (x < minX) { minX = x; }
      if (x > maxX) { maxX = x; }
      if (y < minY) { minY = y; }
      if (y > maxY) { maxY = y; }
      var bucket = seen ? code : '';
      (groups[bucket] = groups[bucket] || []).push(
        '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + (seen ? 3.7 : 2.8) + '"/>'
      );
      if (seen) { visited.push([x, y, code]); }
    });

    var pad = PITCH * 0.8;
    var box = [minX - pad, minY - pad, maxX - minX + pad * 2, maxY - minY + pad * 2];
    var svg = '<g class="visitor-map__land">' + (groups[''] || []).join('') + '</g>';
    // Draw the busiest countries last so their dots sit on top.
    countries.slice().reverse().forEach(function (c) {
      if (groups[c.code]) {
        svg += '<g class="visitor-map__country" data-level="' + c.level + '" data-code="' +
          c.code + '">' + groups[c.code].join('') + '</g>';
      }
    });

    var since = new Date(stats.since + 'T00:00:00Z');
    var sinceText = isNaN(since) ? '' : since.toLocaleDateString('en-US', {
      month: 'long', year: 'numeric', timeZone: 'UTC'
    });

    var summary = stats.total > 0
      ? '<strong>' + number(stats.total) + '</strong> ' + (stats.total === 1 ? 'visit' : 'visits') +
        ' from <strong>' + number(countries.length) + '</strong> ' +
        (countries.length === 1 ? 'country' : 'countries')
      : 'No visits counted yet';
    var label = stats.total > 0
      ? plural(stats.total, 'visit') + ' from ' + number(countries.length) + (countries.length === 1 ? ' country' : ' countries') +
        (sinceText ? ' since ' + sinceText : '') + '. Most from ' +
        countries.slice(0, 3).map(function (c) { return c.name; }).join(', ') + '.'
      : 'World map of visitors. No visits counted yet.';

    var key = '';
    for (var level = 1; level <= LEVELS; level++) {
      key += '<i data-level="' + level + '"></i>';
    }

    root.innerHTML =
      '<svg class="visitor-map__svg" viewBox="' + box.map(function (v) { return v.toFixed(1); }).join(' ') +
        '" role="img" aria-label="' + escapeHtml(label) + '">' + svg + '</svg>' +
      '<p class="visitor-map__summary" aria-hidden="true">' + summary + '</p>' +
      '<p class="visitor-map__meta" aria-hidden="true">' +
        '<span>' + (sinceText ? 'Since ' + sinceText : '') + '</span>' +
        (countries.length ? '<span class="visitor-map__key">Fewer' + key + 'More</span>' : '') +
      '</p>' +
      (countries.length
        // The wrapper does the hiding: a table ignores height and overflow,
        // so hiding the table itself still lets its rows stretch the page.
        ? '<div class="visually-hidden"><table><caption>Visits by country</caption><tbody>' +
          countries.map(function (c) {
            return '<tr><th scope="row">' + escapeHtml(c.name) + '</th><td>' + number(c.count) + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '');

    root.hidden = false;
    document.documentElement.classList.add('has-visitor-map');
    reserveFooterSpace();
    interact(root, visited, byCode, stats.total, summary, box);
    reveal(root);
  }

  /* The theme pins the footer to the bottom of the page and reserves a fixed
     9em for it on <body>. The map makes the footer taller, so reserve what it
     actually measures instead. */
  function reserveFooterSpace() {
    var footer = document.querySelector('.page__footer');
    if (!footer) { return; }
    function sync() { document.body.style.paddingBottom = (footer.offsetHeight + 32) + 'px'; }
    sync();
    if (window.ResizeObserver) { new ResizeObserver(sync).observe(footer); }
    else { window.addEventListener('resize', sync); }
  }

  /* Hover or tap a country to read its count. The dots are only a few pixels
     wide, so this picks the nearest lit dot within reach of the pointer
     rather than requiring a direct hit. */
  function interact(root, visited, byCode, total, summary, box) {
    var svg = root.querySelector('svg');
    var readout = root.querySelector('.visitor-map__summary');
    var active = null;

    function show(code) {
      if (code === active) { return; }
      var previous = active && svg.querySelector('[data-code="' + active + '"]');
      if (previous) { previous.classList.remove('is-active'); }
      active = code;
      if (!code) {
        readout.innerHTML = summary;
        return;
      }
      var group = svg.querySelector('[data-code="' + code + '"]');
      if (group) { group.classList.add('is-active'); }
      var c = byCode[code];
      var share = total > 0 ? c.count / total * 100 : 0;
      var shareText = share >= 10 ? Math.round(share) + '%' : share >= 1 ? share.toFixed(1) + '%' : 'under 1%';
      readout.innerHTML = '<strong>' + escapeHtml(c.name) + '</strong> ' + plural(c.count, 'visit') +
        ', ' + shareText;
    }

    function nearest(event) {
      var rect = svg.getBoundingClientRect();
      if (!rect.width) { return null; }
      var x = box[0] + (event.clientX - rect.left) / rect.width * box[2];
      var y = box[1] + (event.clientY - rect.top) / rect.height * box[3];
      var best = null;
      var bestDistance = Math.pow(PITCH * 2.2, 2);
      for (var i = 0; i < visited.length; i++) {
        var dx = visited[i][0] - x, dy = visited[i][1] - y;
        var distance = dx * dx + dy * dy;
        if (distance < bestDistance) { bestDistance = distance; best = visited[i][2]; }
      }
      return best;
    }

    svg.addEventListener('pointermove', function (event) { show(nearest(event)); });
    svg.addEventListener('pointerdown', function (event) { show(nearest(event)); });
    svg.addEventListener('pointerleave', function (event) {
      if (event.pointerType === 'mouse') { show(null); }
    });
    document.addEventListener('pointerdown', function (event) {
      if (!svg.contains(event.target)) { show(null); }
    });
  }

  /* One reveal, the first time the footer scrolls into view: lit countries
     come up from the quietest to the busiest. Skipped for reduced motion. */
  function reveal(root) {
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !window.IntersectionObserver) { return; }
    root.classList.add('is-waiting');
    var observer = new IntersectionObserver(function (entries) {
      if (entries.some(function (entry) { return entry.isIntersecting; })) {
        root.classList.remove('is-waiting');
        observer.disconnect();
      }
    }, { threshold: 0.35 });
    observer.observe(root);
  }
})();
