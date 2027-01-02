// Applies the saved theme before first paint (loaded synchronously in <head>), and exposes
// window.IKTheme for the app and the phone dashboard. No secrets here; the appearance settings
// are cached in localStorage only so the very first frame already has the right colors.
(function () {
  'use strict';
  var THEMES = ['system', 'dark', 'light', 'steel', 'dark-red', 'modern-galaxy', 'pro-terminal', 'colorblind', 'cotton-candy', 'lagoon', 'matcha', 'blue-hour', 'daybreak', 'graphite', 'onyx', 'california-coast'];
  var LIGHT = { light: 1, 'modern-galaxy': 1, 'cotton-candy': 1, matcha: 1, 'blue-hour': 1, daybreak: 1, 'california-coast': 1 };
  var RF = { sharp: 0.3, round: 1.6 };
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : { matches: true, addEventListener: function () {} };
  var current = { theme: 'system', fontSize: 'm', effects: true, radius: 'normal' };
  var listeners = [];
  var html = document.documentElement;

  function hexRgb(h) { var m = /^#([0-9a-f]{6})$/i.exec(h || ''); if (!m) return null; var n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function lum(c) { var v = c.map(function (x) { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }
  function contrast(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }

  function resolve(theme) { return theme === 'system' || THEMES.indexOf(theme) < 0 ? (mq.matches ? 'dark' : 'light') : theme; }

  /** Roundness as an inline custom property on `el` (an inline style beats the theme block). */
  function decorate(el, themeId, a) {
    el.style.removeProperty('--rf');
    a = a || current;
    if (RF[a.radius]) el.style.setProperty('--rf', String(RF[a.radius]));
  }

  // Preserve the chosen hue across light/dark switches. Adjust only the rendered
  // color when it would disappear against the current page or panel.
  function customColors(a, eff) {
    ['--grad-btn', '--on-accent', '--link', '--accent-text', '--focus', '--nav-edge', '--selected-bg'].forEach(function (k) { html.style.removeProperty(k); });
    html.removeAttribute('data-custom-buttons');
    if (!a.buttonColor && !a.linkColor) return;
    var style = getComputedStyle(html);
    var backgrounds = ['--void', '--panel-solid'].map(function (k) { return hexRgb(style.getPropertyValue(k).trim()); }).filter(Boolean);
    var end = LIGHT[eff] ? 0 : 255;
    function adjust(color, minimum) {
      var start = hexRgb(color), rgb = start;
      for (var step = 1; step <= 100 && backgrounds.some(function (bg) { return contrast(rgb, bg) < minimum; }); step++) {
        rgb = start.map(function (v) { return Math.round(v + (end - v) * step / 100); });
      }
      return rgb;
    }
    if (a.buttonColor) {
      var btn = adjust(a.buttonColor, 3);
      html.setAttribute('data-custom-buttons', '');
      html.style.setProperty('--grad-btn', 'rgb(' + btn.join(',') + ')');
      html.style.setProperty('--on-accent', contrast(btn, [255,255,255]) >= 4.5 ? '#ffffff' : '#000000');
    }
    if (a.linkColor) {
      var link = adjust(a.linkColor, 6);
      ['--link', '--accent-text', '--focus', '--nav-edge'].forEach(function (k) { html.style.setProperty(k, 'rgb(' + link.join(',') + ')'); });
      html.style.setProperty('--selected-bg', 'rgba(' + link.join(',') + ',0.10)');
    }
  }

  function apply(a) {
    a = a || {};
    if (a.theme === 'yellow-white') a = Object.assign({}, a, { theme: 'modern-galaxy' });   // renamed theme
    current = {
      theme: THEMES.indexOf(a.theme) >= 0 ? a.theme : 'system',
      fontSize: { s: 1, m: 1, l: 1 }[a.fontSize] ? a.fontSize : 'm',
      effects: a.effects !== false,
      radius: { sharp: 1, normal: 1, round: 1 }[a.radius] ? a.radius : 'normal'
    };
    if (THEMES.indexOf(a.savedTheme) >= 0) current.savedTheme = a.savedTheme;
    ['buttonColor', 'linkColor'].forEach(function (k) {
      if (typeof a[k] === 'string' && hexRgb(a[k])) current[k] = a[k];
    });
    var eff = resolve(current.theme);
    html.setAttribute('data-theme', eff);
    html.setAttribute('data-theme-pref', current.theme);
    html.setAttribute('data-effects', current.effects ? 'on' : 'off');
    html.setAttribute('data-font', current.fontSize);
    decorate(html, eff, current);
    customColors(current, eff);
    try { localStorage.setItem('ik-appearance', JSON.stringify(current)); } catch (e) {}
    listeners.forEach(function (fn) { try { fn(current, eff); } catch (e) {} });
    return eff;
  }

  try { apply(JSON.parse(localStorage.getItem('ik-appearance') || 'null') || current); } catch (e) { apply(current); }
  var onSys = function () { if (current.theme === 'system') apply(current); };
  if (mq.addEventListener) mq.addEventListener('change', onSys); else if (mq.addListener) mq.addListener(onSys);

  window.IKTheme = {
    THEMES: THEMES, apply: apply, decorate: decorate, resolve: resolve,
    current: function () { return current; }, isLight: function (t) { return !!LIGHT[t]; },
    onChange: function (fn) { listeners.push(fn); }, contrast: function (a, b) { return contrast(hexRgb(a), hexRgb(b)); }
  };
})();
