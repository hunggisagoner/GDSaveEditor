/*
 * GDIcons: use any frame from any Geometry Dash sprite sheet as an icon.
 *
 *   GDIcons.html('GJ_orbIcon_001', 24)     -> '<span class="gdi">…</span>'
 *   GDIcons.has('GJ_starsIcon_001')        -> true
 *   GDIcons.find('star')                   -> { name, sheet, x, y, w, h, rot }
 *   GDIcons.search('shard')                -> frame names that contain "shard"
 *
 * A name can be the exact frame name (with or without ".png"), a short alias,
 * or an old "i:orbs" / "u:level" style name. Data lives in gd-frames.js.
 */
(function () {
	'use strict';

	var D = window.GDIconData || { sheets: [], frames: {}, alias: {} };
	var lower = null;

	function round(n) {
		return Math.round(n * 100) / 100;
	}

	function lowerIndex() {
		if (lower) return lower;
		lower = {};
		Object.keys(D.frames).forEach(function (k) {
			lower[k.toLowerCase()] = k;
		});
		return lower;
	}

	function resolve(name) {
		if (name == null) return null;
		var n = String(name).trim().replace(/^gd:/, '');
		if (n.indexOf('/') >= 0) n = n.slice(n.lastIndexOf('/') + 1);
		n = n.replace(/\.(png|webp)$/i, '');
		if (!n) return null;
		if (D.frames[n]) return n;
		if (D.alias[n]) return D.alias[n];
		if (D.frames[n + '_001']) return n + '_001';
		var bare = n.replace(/^[iu]:/, '');
		if (bare !== n && D.alias[bare]) return D.alias[bare];
		var low = lowerIndex(), l = n.toLowerCase();
		if (low[l]) return low[l];
		if (low[l + '_001']) return low[l + '_001'];
		return null;
	}

	function find(name) {
		var key = resolve(name);
		if (!key) return null;
		var f = D.frames[key];
		return { name: key, sheet: f[0], x: f[1], y: f[2], w: f[3], h: f[4], rot: !!f[5] };
	}

	function html(name, px) {
		var f = find(name);
		if (!f) return '';
		px = px || 24;
		var s = D.sheets[f.sheet];
		var k = px / Math.max(f.w, f.h);
		var dw = round(f.w * k), dh = round(f.h * k);
		var sheetCss = 'background-image:url(' + GDIcons.base + s[0] + '.webp);background-size:' + round(s[1] * k) + 'px ' + round(s[2] * k) + 'px;' +
			'background-position:-' + round(f.x * k) + 'px -' + round(f.y * k) + 'px';
		var inner;
		if (f.rot) {
			/* the sprite is stored turned by 90 degrees in the sheet: turn it back */
			inner = '<span class="gdi-r" style="width:' + round(f.h * k) + 'px;height:' + dw + 'px;' + sheetCss + ';transform:translate(0,' + dh + 'px) rotate(-90deg)"></span>';
		} else {
			inner = '<span class="gdi-r" style="width:' + dw + 'px;height:' + dh + 'px;' + sheetCss + '"></span>';
		}
		return '<span class="gdi" style="width:' + px + 'px;height:' + px + 'px"><span class="gdi-b" style="width:' + dw + 'px;height:' + dh + 'px">' + inner + '</span></span>';
	}

	var GDIcons = {
		base: 'resources/sheets/',
		sheets: D.sheets,
		frames: D.frames,
		alias: D.alias,
		resolve: resolve,
		find: find,
		html: html,
		has: function (name) {
			return !!resolve(name);
		},
		/* every frame name, sorted */
		list: function () {
			return Object.keys(D.frames).sort();
		},
		/* frame names that contain every word of the text (case insensitive) */
		search: function (text) {
			var words = String(text || '').toLowerCase().split(/\s+/).filter(Boolean);
			return GDIcons.list().filter(function (k) {
				var l = k.toLowerCase();
				return words.every(function (w) {
					return l.indexOf(w) >= 0;
				});
			});
		},
		/* sheet file URL of a frame, for canvas drawing */
		sheetUrl: function (sheetIndex) {
			return GDIcons.base + D.sheets[sheetIndex][0] + '.webp';
		}
	};

	window.GDIcons = GDIcons;
}());
