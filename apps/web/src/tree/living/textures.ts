import { random } from "./lineage";
const PI = Math.PI,
  TAU = 2 * PI,
  { sin, cos, pow } = Math;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
// A small procedural atlas, sampled with mipmaps. At distance an entire twig
// becomes one filtered sample. Near the viewer, the secondary veins resolve.
export function atlas(gl: WebGL2RenderingContext) {
  const surface = document.createElement("canvas");
  const n = 256,
    count = 13;
  surface.width = surface.height = n;
  const c = surface.getContext("2d")!,
    rnd = random("fronds");
  const tex = gl.createTexture(),
    target = gl.TEXTURE_2D_ARRAY;
  gl.bindTexture(target, tex);
  gl.texStorage3D(target, 9, gl.RGBA8, n, n, count);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const tone = (v: number, a = 1) => "rgba(" + [v, v, v, a].join(",") + ")";
  const oval = (x: number, y: number, rx: number, ry: number, rot: number, s: string) => {
    c.beginPath();
    c.ellipse(x, y, rx, ry, rot, 0, TAU);
    c.fillStyle = s;
    c.fill();
  };
  function bladeline(x: number, y: number, l: number, w: number, a: number, light: number, details: boolean) {
    c.save();
    c.translate(x, y);
    c.rotate(a);
    const tip = l * 0.5;
    c.beginPath();
    c.moveTo(-tip, 0);
    c.bezierCurveTo(-0.29 * l, -w * 0.94, l * 0.09, -w * 0.97, tip, 0);
    c.bezierCurveTo(l * 0.23, 0.14 * w, -0.24 * l, 1.39 * w, -tip, 0);
    let col = c.createLinearGradient(0, -w, 0, w);
    col.addColorStop(0, tone(light + 36));
    col.addColorStop(0.48, tone(light));
    col.addColorStop(0.51, tone(light - 33));
    col.addColorStop(1, tone(light + 17));
    c.fillStyle = col;
    c.fill();
    if (details) {
      c.clip();
      c.lineWidth = 1.12;
      c.strokeStyle = tone(250, 0.73);
      c.beginPath();
      c.moveTo(-tip, 0);
      c.quadraticCurveTo(0, -3, tip, 0);
      c.stroke();
      c.lineWidth = 0.74;
      c.strokeStyle = tone(250, 0.43);
      for (let j = 0; j < 20; j++) {
        const b = (j / 20 - 0.5) * l;
        for (const d of [-1, 1]) {
          c.beginPath();
          c.moveTo(b, 0);
          c.quadraticCurveTo(b + 18, d * 3, b + 47, d * w * 0.85);
          c.stroke();
        }
      }
    }
    c.restore();
  }
  for (let id = 0; id < count; id++) {
    c.clearRect(0, 0, n, n);
    if (id < 6) {
      // Small trees of paired sprays. Avoid a solid silhouette at the fringe.
      for (let i = 0; i < 23; i++) {
        const a = i * 2.39996,
          dist = pow(rnd(), 0.6) * 85;
        const x = 128 + cos(a) * dist,
          y = 134 + sin(a) * dist * 0.78;
        const l = 85 + rnd() * 57 + (145 - y) * 0.48;
        oval(x, y, 19, 13, a, tone(l, 0.23));
        for (let j = 0; j < 43; j++) {
          const az = rnd() * TAU,
            rad = pow(rnd(), 0.64) * 27;
          const cx = x + cos(az) * rad,
            cy = y + sin(az) * rad;
          const size = 1.6 + rnd() * 7.2,
            shade = l + (y - cy) * 1.8 + rnd() * 84;
          oval(cx, cy, size, size * (0.32 + rnd() * 0.4), a + rnd() * 2, tone(shade, 0.89));
        }
      }
    } else if (id < 9) {
      const spread = id === 7 ? 0.62 : 1;
      for (let i = 0; i < 14; i++) {
        let u = i / 14,
          x = 40 + u * 158,
          side = i % 2 === 0 ? 1 : -1;
        let theta = side * (0.54 + (1 - u) * 0.92) * spread;
        const len = (63 + rnd() * 38) * (1 - u * 0.45);
        bladeline(
          x + 0.37 * len * cos(theta),
          128 + 0.37 * len * sin(theta),
          len,
          len * (id === 8 ? 0.13 : 0.25),
          theta,
          125 + rnd() * 100,
          false,
        );
      }
      c.beginPath();
      c.moveTo(11, 128);
      c.lineTo(216, 128);
      c.strokeStyle = tone(136);
      c.lineWidth = 2;
      c.stroke();
    } else if (id < 11) bladeline(128, 128, 231, id === 9 ? 55 : 32, 0, 187, true);
    else if (id === 12) {
      for (let j = 0; j < 185; j++) {
        const a = rnd() * TAU,
          r = 111 * pow(rnd(), 0.61);
        const l = 1.25 + 3.4 * rnd();
        oval(128 + cos(a) * r, 128 + sin(a) * r, l, l, 0, tone(135 + rnd() * 120, 0.83));
      }
    } else {
      let g = c.createRadialGradient(128, 128, 0, 128, 128, 127);
      g.addColorStop(0, tone(255));
      g.addColorStop(0.08, tone(255, 0.86));
      g.addColorStop(0.29, tone(236, 0.24));
      g.addColorStop(1, tone(212, 0));
      c.fillStyle = g;
      c.fillRect(0, 0, 256, 256);
    }
    gl.texSubImage3D(target, 0, 0, 0, id, n, n, 1, gl.RGBA, gl.UNSIGNED_BYTE, surface);
  }
  gl.generateMipmap(target);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const t of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(target, t, gl.CLAMP_TO_EDGE);
  return tex;
}
// Distant limestone spires, each with its own ridge line, inner facets,
// hanging forest and a low cloud floor. Painted once, outside the draw loop.
export function mountains(gl: WebGL2RenderingContext) {
  const w = 1130,
    h = 1688;
  const map = document.createElement("canvas");
  map.width = w;
  map.height = h;
  const g = map.getContext("2d")!,
    noise = random("Lijiang");
  const roll = (a: number, b: number) => a + noise() * (b - a);
  g.scale(2, 2);
  g.translate(87.5, 0);
  function wash(top: number, bottom: number, stops: [number, string][]) {
    const grad = g.createLinearGradient(0, top, 0, bottom);
    for (const [v, c] of stops) grad.addColorStop(v, c);
    g.fillStyle = grad;
    g.fillRect(-88, top, 566, bottom - top);
  }
  function vapor(x: number, y: number, rx: number, ry: number, col: string, alpha: number) {
    g.save();
    g.translate(x, y);
    g.scale(rx, ry);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, col);
    grad.addColorStop(1, col + "00");
    g.globalAlpha = alpha;
    g.fillStyle = grad;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
  }
  wash(0, 844, [
    [0, "#81a9be"],
    [0.195, "#d9ded4"],
    [0.31, "#ffdfac"],
    [0.53, "#f4dec1"],
    [0.69, "#dce5d3"],
    [1, "#284b55"],
  ]);
  vapor(310, 156, 287, 262, "#ffdeb1", 0.79);
  vapor(300, 154, 143, 139, "#fff9da", 0.97);
  for (let i = 0; i < 280; i++) {
    const y = roll(14, 310);
    vapor(roll(-85, 475), y, roll(7, 119), roll(1, 10), "#fff3d8", roll(0.025, 0.17));
  }
  function silhouette(
    x: number,
    high: number,
    radius: number,
    floor: number,
    far: number,
    col: string,
    side: number,
  ) {
    const ridge = [];
    const seed = roll(0, 100);
    let rough = 0;
    for (let j = 0; j <= 280; j++) {
      const u = j / 140 - 1;
      rough = rough * 0.88 + roll(-1.3, 1.3);
      const shoulder = 0.84 + 0.18 * sin(seed + u * 5);
      const f = pow(Math.min(1, Math.abs(u) / shoulder), 1.64);
      const y =
        high + (floor - high) * f + rough + sin(u * 16 + seed) * 4 + sin(u * 7 + seed) * 7 + sin(u * 36) * 1.7;
      ridge.push([x + u * radius + side * f * 13, y]);
    }
    g.save();
    g.beginPath();
    g.moveTo(x - radius - 20, floor);
    for (const [a, b] of ridge) g.lineTo(a, b);
    g.lineTo(x + radius + 20, floor);
    g.closePath();
    g.clip();
    const grad = g.createLinearGradient(x, high, x, floor);
    grad.addColorStop(0, col);
    grad.addColorStop(0.34, col + "ee");
    grad.addColorStop(0.81, col + "55");
    grad.addColorStop(1, col + "00");
    g.fillStyle = grad;
    g.fillRect(x - radius - 40, high - 55, 2 * radius + 80, floor - high + 60);
    for (let m = 0; m < 120; m++) {
      const [a, b] = ridge[Math.floor(roll(12, 269))];
      const dx = roll(-14, 10) + side * 7;
      g.fillStyle = noise() < 0.58 ? "#193945" : "#ffe9b7";
      g.globalAlpha = roll(0.013, 0.082) * (1 - far);
      g.beginPath();
      g.moveTo(a - 2, b - 6);
      g.lineTo(a + roll(1, 11), b);
      g.lineTo(a + dx, b + roll(12, 114));
      g.lineTo(a + dx * 0.7, b + 4);
      g.fill();
    }
    g.restore();
    for (let j = 0; j < ridge.length; j += 3) {
      const [a, b] = ridge[j];
      if (b >= floor - 21) continue;
      const height = roll(1, 8) * (1 - far);
      g.save();
      g.globalAlpha = 0.75 * clamp((floor - b) / (floor - high));
      g.translate(a, b + 2);
      g.fillStyle = col;
      g.fillRect(-0.32, -height, 0.64, height + 2);
      for (let k = 0; k < 3; k++) {
        g.beginPath();
        g.ellipse(
          roll(-1, 1),
          -height * (1 - k * 0.22),
          height * (0.23 + k * 0.12),
          height * 0.175,
          roll(-0.22, 0.22),
          0,
          TAU,
        );
        g.fill();
      }
      g.restore();
    }
  }
  for (let i = 0; i < 16; i++) {
    const x = i * 39 - 96;
    silhouette(x, roll(238, 313) - Math.abs(x - 200) * 0.24, roll(42, 86), 375, 0.71, "#acb5ae", 1);
  }
  wash(256, 389, [
    [0, "#ffe8c700"],
    [0.78, "#ffedcfbd"],
    [1, "#fff4db00"],
  ]);
  for (let j = 0; j < 3; j++) {
    for (let i = -2; i < 9; i++) {
      const x = i * 65 + roll(-21, 24);
      const valley = 1 - clamp(Math.abs(x - 187) / 210);
      silhouette(
        x,
        240 + j * 74 + valley * 121 + roll(-56, 60),
        roll(46, 108),
        451 + j * 77,
        0.6 - j * 0.2,
        ["#859fa3", "#547f85", "#315f67"][j],
        x > 210 ? 1 : -1,
      );
    }
    const y = 407 + j * 79;
    for (let i = 0; i < 98; i++)
      vapor(roll(-82, 470), y + roll(-38, 26), roll(13, 185), roll(3, 38), "#fff3d8", roll(0.06, 0.3));
  }
  for (const [x, y, r] of [
    [-19, 339, 78],
    [403, 376, 76],
    [22, 470, 64],
    [366, 500, 47],
  ])
    silhouette(x, y, r, 607, 0, "#2c5960", x < 200 ? -1 : 1);
  wash(495, 844, [
    [0, "#ffffeb00"],
    [0.24, "#e4e4c9ad"],
    [0.33, "#a2bcb9ac"],
    [0.61, "#527984"],
    [1, "#173c4d"],
  ]);
  for (let j = 0; j < 216; j++) {
    const x = roll(-69, 459),
      y = roll(530, 647) + 13 * sin(x * 0.03);
    vapor(x, y, roll(11, 137), roll(1, 18), y > 604 ? "#c3d9d6" : "#fff7dc", roll(0.06, 0.37));
  }
  vapor(268, 288, 215, 390, "#ffe8bc", 0.38);
  vapor(305, 145, 56, 56, "#fff5c4", 0.76);
  g.fillStyle = "#fffce4";
  g.beginPath();
  g.arc(305, 145, 24, 0, TAU);
  g.fill();
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, map);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.activeTexture(gl.TEXTURE0);
  return texture;
}

// Two wrapping, depth-separated angular masks for each habitat. Each is
// drawn from branch curves and leaf outlines; no screen-space props.
export function understory(gl: WebGL2RenderingContext) {
  const canvas = document.createElement("canvas");
  const W = 1536,
    H = 1024;
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  const tex = gl.createTexture(),
    target = gl.TEXTURE_2D_ARRAY;
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(target, tex);
  gl.texStorage3D(target, 11, gl.R8, W, H, 8);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  const mask = new Uint8Array(W * H);
  for (let layer = 0; layer < 8; layer++) {
    const seed = random("biotrace-gaps-" + layer),
      r = (a: number, b: number) => a + (b - a) * seed();
    const env = layer >> 1,
      far = layer % 2 === 0;
    g.clearRect(0, 0, W, H);
    g.fillStyle = g.strokeStyle = "#fff";
    g.lineCap = "round";
    function leaf(x: number, y: number, angle: number, len: number, width: number) {
      g.save();
      g.translate(x, y);
      g.rotate(angle);
      g.beginPath();
      g.moveTo(0, 0);
      g.bezierCurveTo(0.12 * len, -width, 0.61 * len, -0.64 * width, len, 0.08 * width);
      g.bezierCurveTo(0.67 * len, 0.36 * width, 0.33 * len, width, 0, 0);
      g.fill();
      if (width > 18) {
        g.globalCompositeOperation = "destination-out";
        g.lineWidth = 1.2;
        g.globalAlpha = 0.4;
        g.beginPath();
        g.moveTo(0, 0);
        g.quadraticCurveTo(len * 0.47, -width * 0.11, len * 0.8, 0);
        g.stroke();
      }
      g.restore();
    }
    function spray(x: number, y: number, theta: number, size: number) {
      const a = theta + r(-0.4, 0.4),
        steps = env === 1 ? 5 : env === 2 ? 12 : 8;
      const dx = size * cos(a),
        dy = size * sin(a);
      g.beginPath();
      g.lineWidth = size * 0.016;
      g.moveTo(x, y);
      g.lineTo(x + dx, y + dy);
      g.stroke();
      for (let j = 0; j < steps; j++) {
        const f = 0.14 + (0.82 * j) / steps,
          sign = j % 2 ? 1 : -1;
        const l = size * r(0.31, 0.67) * (1 - 0.43 * f);
        leaf(
          x + dx * f,
          y + dy * f,
          a + sign * (1.26 - 0.77 * f),
          l,
          l * (env === 1 ? 0.63 : env === 2 ? 0.12 : 0.25),
        );
      }
    }
    function limb(x: number, y: number, a: number, length: number, width: number, order: number) {
      let d = a,
        side = r(-0.55, 0.55);
      for (let j = 0; j < 8; j++) {
        const f = j / 8;
        d += side * 0.175 + r(-0.16, 0.16);
        const nx = x + (cos(d) * length) / 8,
          ny = y + (sin(d) * length) / 8;
        g.beginPath();
        g.lineWidth = Math.max(0.8, width * (1 - 0.88 * f));
        g.moveTo(x, y);
        g.lineTo(nx, ny);
        g.stroke();
        x = nx;
        y = ny;
        if (order && [2, 4, 6, 7].includes(j)) {
          const dir = d + (j % 3 ? 1 : -1) * r(0.46, 1.18);
          limb(x, y, dir, length * r(0.27, 0.54), width * 0.38, order - 1);
        } else if (!order && j > 2 && j % 2) {
          spray(x, y, d + r(-1.46, 1.46), r(25, 63) * (env === 1 ? 1.44 : 1));
        }
      }
    }
    function ribbon(x: number, y: number, dir: number, len: number, width: number) {
      let xp = x,
        yp = y;
      const phase = r(0, TAU);
      for (let i = 1; i <= 58; i++) {
        const f = i / 58;
        const xx = x + width * sin(phase + f * 8) * f * 1.9 + f * dir,
          yy = y - len * f;
        g.lineWidth = width * (0.09 + 0.91 * sin(PI * f)) * (0.82 + 0.18 * cos(f * 21));
        g.beginPath();
        g.moveTo(xp, yp);
        g.lineTo(xx, yy);
        g.stroke();
        if (i % 4 === 0) spray(xx, yy, i % 8 ? -0.57 : -2.57, r(25, 79));
        xp = xx;
        yp = yy;
      }
    }
    for (let i = 0; i < (far ? 8 : 5); i++) {
      const x = ((i + r(0.1, 0.9)) * W) / (far ? 8 : 5);
      const turn = r(-0.53, 0.53),
        l = r(410, 790),
        w = r(17, 59);
      if (env === 2) {
        ribbon(x, 1130, turn * 500, l + 100, w);
        ribbon(x + 67, 1120, -turn * 200, l * 0.84, w * 0.56);
      } else {
        limb(x, far ? 1100 : 1160, -PI / 2 + turn, l + (far ? 164 : 0), w, 2);
      }
    }
    for (let i = 0; i < (far ? 10 : 6); i++) {
      const x = ((i + r(0, 1)) * W) / (far ? 10 : 6),
        side = i % 2 ? 1 : -1;
      if (env === 2) {
        limb(x, -47, PI / 2 + side * 0.68, r(95, 223), r(4, 11), 1);
        continue;
      }
      limb(x, -38, PI / 2 + side * r(0.44, 1.13), r(126, 375), r(6, 29), 2);
      if (env === 1) {
        const phi = r(0, TAU),
          l = r(243, 567);
        g.lineWidth = 2;
        for (let j = 0; j < 33; j++) {
          const u = j / 33,
            xx = x + 18 * sin(u * 6 + phi);
          g.beginPath();
          g.moveTo(xx, u * l);
          g.lineTo(x + 18 * sin((u + 1 / 33) * 6 + phi), (u + 1 / 33) * l);
          g.stroke();
          if (j % 3 === 0) leaf(xx, u * l, PI / 2 + (j % 2 ? 1 : -1) * 0.81, r(40, 76), r(16, 47));
        }
      }
    }
    // Fold the canvas edges together with a short cosine crossfade.
    const rgba = g.getImageData(0, 0, W, H).data;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const idx = y * W + x,
          src = rgba[4 * idx + 3];
        const f = x < 78 ? x / 78 : x >= W - 78 ? (W - 1 - x) / 78 : 1;
        mask[idx] =
          f === 1
            ? src
            : Math.round(
                src * (0.5 - 0.5 * cos(f * PI)) +
                  rgba[4 * (y * W + W / 2 + (x < 78 ? x : x - W)) + 3] * (0.5 + 0.5 * cos(f * PI)),
              );
      }
    gl.texSubImage3D(target, 0, 0, 0, layer, W, H, 1, gl.RED, gl.UNSIGNED_BYTE, mask);
  }
  gl.generateMipmap(target);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.activeTexture(gl.TEXTURE0);
  return tex;
}

// Generate one seamless, mip-filtered bark field. Grain lives on the
// surface, so close inspection and slow rotation do not reveal screen noise.
export function barkField(gl: WebGL2RenderingContext) {
  const size = 512,
    data = new Uint8Array(size * size * 4);
  const rng = random("bark/field");
  const grid = Float32Array.from({ length: 256 * 256 }, () => rng());
  function field(u: number, v: number, n: number, m: number) {
    const x = u * n,
      y = v * m,
      i = Math.floor(x),
      j = Math.floor(y);
    const at = (x: number, y: number) => grid[(x & (n - 1)) + 256 * (y & (m - 1))];
    const fade = (t: number) => t * t * (3 - 2 * t);
    const a = fade(x - i),
      b = fade(y - j);
    return (1 - b) * ((1 - a) * at(i, j) + a * at(i + 1, j)) + b * ((1 - a) * at(i, j + 1) + a * at(i + 1, j + 1));
  }
  for (let i = 0; i < size * size; i++) {
    const x = (i % size) / size,
      y = (i >> 9) / size;
    const slow = field(x, y, 8, 4);
    const u = x + 0.052 * (slow - 0.5) + 0.011 * (field(x, y, 32, 16) - 0.5) + 0.003 * field(x, y, 128, 64);
    const ridge = field(u, y, 32, 4) * 0.62 + field(u, y, 64, 16) * 0.38;
    const furrow = 1 - Math.min(1, Math.abs(ridge - 0.382) * 15);
    const fiber = field(u, y, 128, 32) * 0.5 + field(u, y, 256, 64) * 0.32 + field(x, y, 256, 256) * 0.18;
    const lichen = field(x, y, 16, 16) * 0.66 + field(x, y, 64, 64) * 0.21 + fiber * 0.13;
    data[i * 4] = 255 * ridge;
    data[i * 4 + 1] = 255 * furrow;
    data[i * 4 + 2] = 255 * fiber;
    data[i * 4 + 3] = 255 * lichen;
  }
  gl.activeTexture(gl.TEXTURE4);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.activeTexture(gl.TEXTURE0);
  return tex;
}
