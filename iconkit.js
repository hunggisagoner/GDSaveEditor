/*
 * GDIconKit: draws a Geometry Dash player icon from its layers with chosen colours.
 *
 *   GDIconKit.draw(canvas, 'ship', 12, { primary: 3, secondary: 9, glow: 9, glowOn: true }, 96)
 *
 * Colours are palette numbers (see COLORS) or '#rrggbb' strings.
 * Layer data: resources/gdicons.js, sheets: resources/gdicons/<type>_<number>.webp
 */
(function () {
	'use strict';

	/* the game's colour palette (number -> rgb), from resources/gdcolors.js */
	var COLORS = (window.GDColorData && window.GDColorData.colors) || [];

	/* bottom to top */
	var ORDER = ['glow', '3', 'base', '2', 'extra'];
	var TINT = { glow: 'glow', base: 'primary', '2': 'secondary' };
	var cache = {};

	function css(c) {
		if (typeof c === 'string') return c;
		var v = COLORS[c];
		return v ? 'rgb(' + v[0] + ',' + v[1] + ',' + v[2] + ')' : '#8a8f98';
	}

	function sheet(type, num, cb) {
		var key = type + '_' + num, e = cache[key];
		if (e && e.img) return cb(e.img);
		if (e) return e.wait.push(cb);
		e = cache[key] = { wait: [cb] };
		var img = new Image();
		img.onload = function () {
			e.img = img;
			e.wait.forEach(function (f) { f(img); });
			e.wait = [];
		};
		img.onerror = function () { e.wait = []; };
		img.src = 'resources/gdicons/' + key + '.webp';
	}

	function layersOf(type, num) {
		var set = window.GDIconSets && window.GDIconSets[type];
		var list = set && set[num];
		if (!list) return null;
		return ORDER.map(function (k) {
			return list.filter(function (l) { return l[0] === k; })[0];
		}).filter(Boolean);
	}

	/* draw one layer (turning it back when it is stored rotated), optionally tinted */
	function paint(ctx, img, l, tint, dx, dy) {
		var w = l[3], h = l[4], rot = l[5];
		var tmp = document.createElement('canvas');
		tmp.width = w;
		tmp.height = h;
		var t = tmp.getContext('2d');
		var put = function () {
			if (rot) {
				t.setTransform(0, -1, 1, 0, 0, h);
				t.drawImage(img, l[1], l[2], h, w, 0, 0, h, w);
				t.setTransform(1, 0, 0, 1, 0, 0);
			} else {
				t.drawImage(img, l[1], l[2], w, h, 0, 0, w, h);
			}
		};
		put();
		if (tint) {
			t.globalCompositeOperation = 'multiply';
			t.fillStyle = tint;
			t.fillRect(0, 0, w, h);
			t.globalCompositeOperation = 'destination-in';
			put();
			t.globalCompositeOperation = 'source-over';
		}
		ctx.drawImage(tmp, dx, dy);
	}

	/* ship fire: animated flame frames drawn behind the ship, pointing backwards */
	var FIRE = { 2: 9, 3: 10, 4: 6, 5: 16, 6: 5 };
	var fireCache = {};
	function fireImg(t, f, cb) {
		var key = 'shipfire0' + t + '_' + ('00' + f).slice(-3), e = fireCache[key];
		if (e && e.img) return cb(e.img);
		if (e) return e.wait.push(cb);
		e = fireCache[key] = { wait: [cb] };
		var img = new Image();
		img.onload = function () { e.img = img; e.wait.forEach(function (x) { x(img); }); e.wait = []; };
		img.onerror = function () { e.wait.forEach(function (x) { x(null); }); e.wait = []; };
		img.src = 'resources/shipfire/' + key + '.png';
	}

	function draw(canvas, type, num, o, px, done) {
		var fire = o && o.fire && type === 'ship' && FIRE[o.fire.t] ? o.fire : null;
		if (!fire) return drawIcon(canvas, type, num, o, px, done, null);
		fireImg(fire.t, (fire.f % FIRE[fire.t]) + 1, function (img) { drawIcon(canvas, type, num, o, px, done, img); });
	}

	function drawIcon(canvas, type, num, o, px, done, fireImage) {
		var layers = layersOf(type, num);
		var ctx = canvas.getContext('2d');
		if (!layers || !layers.length) {
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			if (done) done(false);
			return;
		}
		sheet(type, num, function (img) {
			o = o || {};
			var use = layers.filter(function (l) { return (l[0] !== 'glow' || o.glowOn) && !(l[0] === 'extra' && l[3] <= 4 && l[4] <= 4); });
			/* bounds around the icon centre */
			var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
			use.forEach(function (l) {
				var cx = l[6], cy = -l[7];
				x0 = Math.min(x0, cx - l[3] / 2); x1 = Math.max(x1, cx + l[3] / 2);
				y0 = Math.min(y0, cy - l[4] / 2); y1 = Math.max(y1, cy + l[4] / 2);
			});
			var fr = null;
			if (fireImage) {
				/* flame points up in its sprite; turn it to point left, base tucked under the ship's tail */
				var s = 0.62, fl = fireImage.height * s, fw = fireImage.width * s, cy = (y0 + y1) / 2 + 2;
				fr = { s: s, left: x0 + (x1 - x0) * 0.16 - fl, top: cy - fw / 2, w: fw, h: fl };
				x0 = Math.min(x0, fr.left); y0 = Math.min(y0, fr.top); y1 = Math.max(y1, fr.top + fr.w);
			}
			var bw = x1 - x0, bh = y1 - y0, k = (px - 4) / Math.max(bw, bh, 1);
			var out = document.createElement('canvas');
			out.width = Math.ceil(bw);
			out.height = Math.ceil(bh);
			var c = out.getContext('2d');
			if (fr) {
				c.save();
				c.translate(fr.left - x0, fr.top - y0);
				c.rotate(-Math.PI / 2);
				c.drawImage(fireImage, -fr.w, 0, fr.w, fr.h);
				c.restore();
			}
			use.forEach(function (l) {
				var tint = TINT[l[0]] ? css(o[TINT[l[0]]]) : null;
				paint(c, img, l, tint, l[6] - l[3] / 2 - x0, -l[7] - l[4] / 2 - y0);
			});
			canvas.width = px;
			canvas.height = px;
			ctx.clearRect(0, 0, px, px);
			ctx.imageSmoothingQuality = 'high';
			ctx.drawImage(out, (px - bw * k) / 2, (px - bh * k) / 2, bw * k, bh * k);
			if (done) done(true);
		});
	}

	window.GDIconKit = {
		COLORS: COLORS,
		FIRE: FIRE,
		css: css,
		draw: draw,
		count: function (type) {
			return window.GDIconSets && window.GDIconSets[type] ? Object.keys(window.GDIconSets[type]).map(Number).sort(function (a, b) { return a - b; }) : [];
		}
	};
}());
