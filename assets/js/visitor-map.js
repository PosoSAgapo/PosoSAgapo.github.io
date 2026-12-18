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

    // Visits whose location the counter could not tell count towards the
    // total but belong to no country; the list shows them as their own row.
    var located = countries.reduce(function (sum, c) { return sum + c.count; }, 0);
    var unknown = Math.max(0, stats.total - located);

    var summary = stats.total > 0
      ? '<strong>' + number(stats.total) + '</strong> ' + (stats.total === 1 ? 'visit' : 'visits') +
        ' · <strong>' + number(countries.length) + '</strong> ' +
        (countries.length === 1 ? 'country' : 'countries')
      : 'No visits counted yet';
    var label = stats.total > 0
      ? plural(stats.total, 'visit') + ', ' + plural(located, 'visit') + ' located in ' +
        number(countries.length) + (countries.length === 1 ? ' country' : ' countries') +
        (sinceText ? ' since ' + sinceText : '') + '. Most from ' +
        countries.slice(0, 3).map(function (c) { return c.name; }).join(', ') + '.'
      : 'World map of visitors. No visits counted yet.';

    var key = '';
    for (var level = 1; level <= LEVELS; level++) {
      key += '<i data-level="' + level + '"></i>';
    }

    root.innerHTML =
      '<div class="visitor-map__plot">' +
        '<svg class="visitor-map__svg" viewBox="' + box.map(function (v) { return v.toFixed(1); }).join(' ') +
          '" role="img" aria-label="' + escapeHtml(label) + '">' + svg + '</svg>' +
        '<div class="visitor-map__tip" aria-hidden="true" hidden></div>' +
      '</div>' +
      '<p class="visitor-map__summary" aria-hidden="true">' + summary + '</p>' +
      '<p class="visitor-map__meta" aria-hidden="true">' +
        '<span>' + (sinceText ? 'Since ' + sinceText : '') + '</span>' +
        (countries.length ? '<span class="visitor-map__key">Fewer' + key + 'More</span>' : '') +
      '</p>' +
      (countries.length
        ? '<details class="visitor-map__list"><summary>' +
            (countries.length === 1 ? 'Visits by country' : 'All ' + countries.length + ' countries') +
          '</summary><div class="visitor-map__panel"><table><tbody>' +
          countries.map(function (c) {
            return '<tr data-code="' + c.code + '"><th scope="row"><i data-level="' + c.level + '"></i>' +
              escapeHtml(c.name) + '</th><td>' + number(c.count) + '</td><td>' +
              shareText(c.count, stats.total) + '</td></tr>';
          }).join('') +
          (unknown
            ? '<tr class="visitor-map__unknown"><th scope="row"><i></i>Location unknown</th><td>' +
              number(unknown) + '</td><td>' + shareText(unknown, stats.total) + '</td></tr>'
            : '') +
          '</tbody><tfoot><tr><th scope="row">Total</th><td>' + number(stats.total) +
          '</td><td></td></tr></tfoot></table></div></details>'
        : '');

    root.hidden = false;
    document.documentElement.classList.add('has-visitor-map');
    reserveFooterSpace();
    interact(root, visited, byCode, stats.total, box);
    reveal(root);
  }

  function shareText(count, total) {
    var share = total > 0 ? count / total * 100 : 0;
    return share >= 10 ? Math.round(share) + '%' : share >= 1 ? share.toFixed(1) + '%' : '<1%';
  }

  /* The theme pins the footer to the bottom of the page and reserves room
     for it under the content: 9em of padding on <body>, plus a margin its own
     script measures only on load and resize. The map makes the footer taller,
     and the country list changes its height on click, so reserve the space
     here instead, as padding only, and keep it in step with the footer. */
  function reserveFooterSpace() {
    var footer = document.querySelector('.page__footer');
    if (!footer) { return; }
    function sync() {
      document.body.style.marginBottom = '0px';
      document.body.style.paddingBottom = (footer.offsetHeight + 32) + 'px';
    }
    sync();
    if (window.ResizeObserver) { new ResizeObserver(sync).observe(footer); }
    // The theme re-applies its margin up to 250ms after a resize.
    window.addEventListener('resize', function () { setTimeout(sync, 400); });
    window.addEventListener('load', sync);
  }

  /* Hover or tap a country to read its count. The dots are only a few pixels
     wide, so this picks the nearest lit dot within reach of the pointer
     rather than requiring a direct hit. */
  function interact(root, visited, byCode, total, box) {
    var svg = root.querySelector('svg');
    var plot = root.querySelector('.visitor-map__plot');
    var tip = root.querySelector('.visitor-map__tip');
    var rows = root.querySelectorAll('.visitor-map__list tr[data-code]');
    var active = null;

    // Where to pin the tooltip for a country reached from the list: the
    // middle of its lit dots.
    var centre = {};
    visited.forEach(function (dot) {
      var c = centre[dot[2]] = centre[dot[2]] || [0, 0, 0];
      c[0] += dot[0]; c[1] += dot[1]; c[2] += 1;
    });

    function show(code, at) {
      if (code !== active) {
        var previous = active && svg.querySelector('[data-code="' + active + '"]');
        if (previous) { previous.classList.remove('is-active'); }
        for (var i = 0; i < rows.length; i++) {
          rows[i].classList.toggle('is-active', rows[i].getAttribute('data-code') === code);
        }
        active = code;
        root.classList.toggle('has-active', !!code);
        if (!code) {
          tip.hidden = true;
          return;
        }
        var group = svg.querySelector('[data-code="' + code + '"]');
        if (group) { group.classList.add('is-active'); }
        var c = byCode[code];
        tip.innerHTML = '<strong>' + escapeHtml(c.name) + '</strong>' +
          plural(c.count, 'visit') + ' · ' + shareText(c.count, total);
        tip.hidden = false;
      }
      if (!at) {
        var sum = centre[code];
        at = sum ? [sum[0] / sum[2], sum[1] / sum[2]] : [box[0] + box[2] / 2, box[1]];
      }
      place(at);
    }

    // Pin the tooltip just above a point given in map units, kept inside
    // the plot's width so it never spills off the footer edge.
    function place(at) {
      var width = plot.clientWidth;
      var scale = width / box[2];
      var x = (at[0] - box[0]) * scale;
      var y = (at[1] - box[1]) * scale;
      var half = tip.offsetWidth / 2;
      tip.style.left = Math.min(Math.max(x, half), width - half) + 'px';
      tip.style.top = y + 'px';
      tip.classList.toggle('is-below', y < tip.offsetHeight + 10);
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
        if (distance < bestDistance) { bestDistance = distance; best = visited[i]; }
      }
      return best;
    }

    function track(event) {
      var dot = nearest(event);
      svg.style.cursor = dot ? 'pointer' : '';
      if (dot) { show(dot[2], dot); }
      else if (event.type === 'pointerdown' || event.pointerType === 'mouse') { show(null); }
    }

    svg.addEventListener('pointermove', track);
    svg.addEventListener('pointerdown', track);
    svg.addEventListener('pointerleave', function (event) {
      if (event.pointerType === 'mouse') { show(null); }
    });
    document.addEventListener('pointerdown', function (event) {
      if (!root.contains(event.target)) { show(null); }
    });

    // Rows in the country list light up their country on the map.
    Array.prototype.forEach.call(rows, function (row) {
      var code = row.getAttribute('data-code');
      row.addEventListener('pointerenter', function () { show(code); });
      row.addEventListener('pointerdown', function () { show(code); });
    });
    // The country list opens as a panel floating over the page, so the
    // footer keeps its height (on wide screens the theme pins the sidebar,
    // and a taller footer would slide over it). Close it on a click
    // elsewhere or on Escape.
    var list = root.querySelector('.visitor-map__list');
    if (list) {
      list.addEventListener('pointerleave', function (event) {
        if (event.pointerType === 'mouse') { show(null); }
      });
      document.addEventListener('pointerdown', function (event) {
        if (list.open && !list.contains(event.target)) { list.open = false; }
      });
      document.addEventListener('keydown', function (event) {
        if (list.open && event.key === 'Escape') {
          list.open = false;
          list.querySelector('summary').focus();
        }
      });
    }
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
