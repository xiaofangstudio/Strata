/**
 * 自动生成 —— 请勿手改！
 *
 * 由 scripts/build-mcp-engines.mjs 从 scripts/mcp-engines-entry.ts 打包而来。
 * 改算法请改 src/，然后执行：npm run mcp:engines
 *
 * 内容：滤镜注册表（FILTER_DEFS）、颜色模式、接缝雕刻、MLS 变形、
 * 智能选区判定、自动对齐、色彩配置文件换算。
 * 全部是「RGBA 字节数组进 / 出」的纯函数，界面与 MCP 共用同一份实现。
 */


// src/engine/algos/guidedFilter.ts
var clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
function boxMean(src, w, h, r) {
  const n = w * h;
  if (n === 0) return new Float32Array(0);
  if (r <= 0) return src.slice();
  const tmp = new Float32Array(n);
  const out = new Float32Array(n);
  const pre = new Float64Array(w + 1);
  for (let y = 0; y < h; y += 1) {
    const base = y * w;
    for (let x = 0; x < w; x += 1) pre[x + 1] = pre[x] + src[base + x];
    for (let x = 0; x < w; x += 1) {
      const lo = Math.max(0, x - r);
      const hi = Math.min(w, x + r + 1);
      tmp[base + x] = (pre[hi] - pre[lo]) / (hi - lo);
    }
  }
  const col = new Float64Array((h + 1) * w);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    const next = (y + 1) * w;
    for (let x = 0; x < w; x += 1) col[next + x] = col[row + x] + tmp[row + x];
  }
  for (let y = 0; y < h; y += 1) {
    const lo = Math.max(0, y - r);
    const hi = Math.min(h, y + r + 1);
    const span = hi - lo;
    for (let x = 0; x < w; x += 1) {
      out[y * w + x] = (col[hi * w + x] - col[lo * w + x]) / span;
    }
  }
  return out;
}
function gaussianBlurPlane(src, w, h, sigma) {
  if (sigma < 0.1 || w === 0 || h === 0) return src.slice();
  const r = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(r * 2 + 1);
  let sum = 0;
  for (let i = -r; i <= r; i += 1) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + r] = v;
    sum += v;
  }
  for (let i = 0; i < kernel.length; i += 1) kernel[i] /= sum;
  const tmp = new Float32Array(src.length);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      let acc = 0;
      for (let k = -r; k <= r; k += 1) {
        const sx = clamp(x + k, 0, w - 1);
        acc += src[row + sx] * kernel[k + r];
      }
      tmp[row + x] = acc;
    }
  }
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let acc = 0;
      for (let k = -r; k <= r; k += 1) {
        const sy = clamp(y + k, 0, h - 1);
        acc += tmp[sy * w + x] * kernel[k + r];
      }
      out[y * w + x] = acc;
    }
  }
  return out;
}
function guidedFilterGray(guide, p, w, h, r, eps) {
  const n = w * h;
  if (n === 0) return new Float32Array(0);
  const mg = boxMean(guide, w, h, r);
  const mp = boxMean(p, w, h, r);
  const gp = new Float32Array(n);
  const g2 = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    gp[i] = guide[i] * p[i];
    g2[i] = guide[i] * guide[i];
  }
  const mgp = boxMean(gp, w, h, r);
  const mg2 = boxMean(g2, w, h, r);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const cov = mgp[i] - mg[i] * mp[i];
    const variance = Math.max(0, mg2[i] - mg[i] * mg[i]);
    a[i] = cov / (variance + eps);
    b[i] = mp[i] - a[i] * mg[i];
  }
  const ma = boxMean(a, w, h, r);
  const mb = boxMean(b, w, h, r);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = ma[i] * guide[i] + mb[i];
  return out;
}
function guidedFilterColor(guide, p, w, h, r, eps) {
  const n = w * h;
  if (n === 0) return new Float32Array(0);
  const chans = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i += 1) {
    chans[0][i] = guide[i * 3];
    chans[1][i] = guide[i * 3 + 1];
    chans[2][i] = guide[i * 3 + 2];
  }
  const means = chans.map((c) => boxMean(c, w, h, r));
  const mp = boxMean(p, w, h, r);
  const mip = chans.map((c) => {
    const tmp = new Float32Array(n);
    for (let i = 0; i < n; i += 1) tmp[i] = c[i] * p[i];
    return boxMean(tmp, w, h, r);
  });
  const pairs = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]];
  const mii = pairs.map(([a2, b2]) => {
    const tmp = new Float32Array(n);
    for (let i = 0; i < n; i += 1) tmp[i] = chans[a2][i] * chans[b2][i];
    return boxMean(tmp, w, h, r);
  });
  const a = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const u0 = means[0][i];
    const u1 = means[1][i];
    const u2 = means[2][i];
    const cov = [
      mip[0][i] - u0 * mp[i],
      mip[1][i] - u1 * mp[i],
      mip[2][i] - u2 * mp[i]
    ];
    const rr = mii[0][i] - u0 * u0 + eps;
    const rg = mii[1][i] - u0 * u1;
    const rb = mii[2][i] - u0 * u2;
    const gg = mii[3][i] - u1 * u1 + eps;
    const gb = mii[4][i] - u1 * u2;
    const bb = mii[5][i] - u2 * u2 + eps;
    const i00 = gg * bb - gb * gb;
    const i01 = gb * rb - rg * bb;
    const i02 = rg * gb - gg * rb;
    const i11 = rr * bb - rb * rb;
    const i12 = rb * rg - rr * gb;
    const i22 = rr * gg - rg * rg;
    const det = rr * i00 + rg * i01 + rb * i02;
    if (Math.abs(det) < 1e-30) continue;
    a[0][i] = (i00 * cov[0] + i01 * cov[1] + i02 * cov[2]) / det;
    a[1][i] = (i01 * cov[0] + i11 * cov[1] + i12 * cov[2]) / det;
    a[2][i] = (i02 * cov[0] + i12 * cov[1] + i22 * cov[2]) / det;
    b[i] = mp[i] - a[0][i] * u0 - a[1][i] * u1 - a[2][i] * u2;
  }
  const ma = a.map((plane) => boxMean(plane, w, h, r));
  const mb = boxMean(b, w, h, r);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    out[i] = ma[0][i] * chans[0][i] + ma[1][i] * chans[1][i] + ma[2][i] * chans[2][i] + mb[i];
  }
  return out;
}
function guidedChroma(guide, planes, w, h, r, eps, amount) {
  const n = w * h;
  if (n === 0) return;
  const mg = boxMean(guide, w, h, r);
  const g2 = new Float32Array(n);
  for (let i = 0; i < n; i += 1) g2[i] = guide[i] * guide[i];
  const mg2 = boxMean(g2, w, h, r);
  const variance = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    variance[i] = Math.max(0, mg2[i] - mg[i] * mg[i]) + eps;
  }
  for (const plane of planes) {
    const mp = boxMean(plane, w, h, r);
    const gp = new Float32Array(n);
    for (let i = 0; i < n; i += 1) gp[i] = guide[i] * plane[i];
    const mgp = boxMean(gp, w, h, r);
    const a = new Float32Array(n);
    const b = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      a[i] = (mgp[i] - mg[i] * mp[i]) / variance[i];
      b[i] = mp[i] - a[i] * mg[i];
    }
    const ma = boxMean(a, w, h, r);
    const mb = boxMean(b, w, h, r);
    for (let i = 0; i < n; i += 1) {
      const filtered = ma[i] * guide[i] + mb[i];
      plane[i] += (filtered - plane[i]) * amount;
    }
  }
}
function jpegDeblock(luma2, w, h) {
  const orig = luma2.slice();
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      if (x % 8 !== 0 && x % 8 !== 7 && y % 8 !== 0 && y % 8 !== 7) continue;
      let acc = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          acc += orig[(y + dy) * w + (x + dx)];
        }
      }
      const i = y * w + x;
      luma2[i] = 0.5 * orig[i] + 0.5 * (acc / 9);
    }
  }
}
function reduceNoiseGuided(src, spec) {
  const { width: w, height: h, data } = src;
  const n = w * h;
  if (n === 0) {
    return { data: new Uint8ClampedArray(0), width: w, height: h };
  }
  const s = clamp(spec.strength, 0, 10) / 10;
  const col = clamp(spec.color, 0, 100) / 100;
  const sh = clamp(spec.sharpen, 0, 100) / 100;
  const keep = clamp(spec.preserve, 0, 100) / 100;
  if (s <= 0 && col <= 0 && sh <= 0 && !spec.jpeg) {
    return { data: new Uint8ClampedArray(data), width: w, height: h };
  }
  const y = new Float32Array(n);
  const cb = new Float32Array(n);
  const cr = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    const r = data[p] / 255;
    const g = data[p + 1] / 255;
    const b = data[p + 2] / 255;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    y[i] = l;
    cb[i] = b - l;
    cr[i] = r - l;
  }
  if (spec.jpeg) jpegDeblock(y, w, h);
  if (s > 0) {
    const radius = Math.min(5, Math.round(1 + clamp(spec.strength, 0, 10) * 0.4));
    const eps = (4e-3 + 0.05 * s) ** 2 * (1.05 - keep);
    const filtered = guidedFilterGray(y, y, w, h, radius, eps);
    const amount = Math.sqrt(s);
    for (let i = 0; i < n; i += 1) y[i] += (filtered[i] - y[i]) * amount;
  }
  if (col > 0) {
    const radius = Math.min(9, Math.round(1 + col * 8));
    const eps = (0.01 + 0.05 * col) ** 2;
    guidedChroma(y, [cb, cr], w, h, radius, eps, col);
  }
  if (sh > 0) {
    const blur = gaussianBlurPlane(y, w, h, 1);
    for (let i = 0; i < n; i += 1) y[i] += (y[i] - blur[i]) * sh * 1.2;
  }
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    const l = y[i];
    const r = cr[i] + l;
    const b = cb[i] + l;
    const g = (l - 0.299 * r - 0.114 * b) / 0.587;
    out[p] = clamp(r * 255, 0, 255);
    out[p + 1] = clamp(g * 255, 0, 255);
    out[p + 2] = clamp(b * 255, 0, 255);
    out[p + 3] = data[p + 3];
  }
  return { data: out, width: w, height: h };
}

// src/engine/filters/kernels.ts
function makeBuffer(width, height) {
  return { data: new Uint8ClampedArray(width * height * 4), width, height };
}
function cloneBuffer(src) {
  return { data: new Uint8ClampedArray(src.data), width: src.width, height: src.height };
}
function premultiply(src) {
  const { data } = src;
  const out = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    out[i] = data[i] * a;
    out[i + 1] = data[i + 1] * a;
    out[i + 2] = data[i + 2] * a;
    out[i + 3] = data[i + 3];
  }
  return out;
}
function unpremultiplyInto(dst, p) {
  for (let i = 0; i < p.length; i += 4) {
    const a = p[i + 3];
    if (a <= 0) {
      dst[i] = dst[i + 1] = dst[i + 2] = dst[i + 3] = 0;
      continue;
    }
    const inv = 255 / a;
    dst[i] = p[i] * inv;
    dst[i + 1] = p[i + 1] * inv;
    dst[i + 2] = p[i + 2] * inv;
    dst[i + 3] = a;
  }
}
function boxPassLine(src, dst, count, channels, r) {
  const win = 2 * r + 1;
  const norm = 1 / win;
  for (let i = 0; i < count; i += 1) {
    const o = i * channels;
    for (let c = 0; c < channels; c += 1) dst[o + c] = 0;
    for (let k = 0; k < win; k += 1) {
      const idx = Math.min(count - 1, Math.max(0, i + k - r)) * channels;
      for (let c = 0; c < channels; c += 1) dst[o + c] += src[idx + c];
    }
    for (let c = 0; c < channels; c += 1) dst[o + c] *= norm;
  }
}
function boxBlurPass(p, w, h, r) {
  if (r <= 0) return p;
  const tmp = new Float32Array(p.length);
  for (let y = 0; y < h; y += 1) {
    boxPassLine(
      p.subarray(y * w * 4, (y + 1) * w * 4),
      tmp.subarray(y * w * 4, (y + 1) * w * 4),
      w,
      4,
      r
    );
  }
  const out = new Float32Array(p.length);
  const col = new Float32Array(h * 4);
  const acc = new Float32Array(h * 4);
  for (let x = 0; x < w; x += 1) {
    for (let y = 0; y < h; y += 1) {
      const o = (y * w + x) * 4;
      col[y * 4] = tmp[o];
      col[y * 4 + 1] = tmp[o + 1];
      col[y * 4 + 2] = tmp[o + 2];
      col[y * 4 + 3] = tmp[o + 3];
    }
    boxPassLine(col, acc, h, 4, r);
    for (let y = 0; y < h; y += 1) {
      const o = (y * w + x) * 4;
      out[o] = acc[y * 4];
      out[o + 1] = acc[y * 4 + 1];
      out[o + 2] = acc[y * 4 + 2];
      out[o + 3] = acc[y * 4 + 3];
    }
  }
  return out;
}
function boxesForGauss(sigma, n) {
  const wIdeal = Math.sqrt(12 * sigma * sigma / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl -= 1;
  wl = Math.max(1, wl);
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - n * (wl * wl) - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = Math.min(n, Math.max(0, Math.round(mIdeal)));
  return Array.from({ length: n }, (_, i) => i < m ? wl : wu);
}
function boxBlur(src, radius) {
  const r = Math.max(0, Math.round(radius));
  const out = cloneBuffer(src);
  if (r === 0) return out;
  let p = premultiply(src);
  p = boxBlurPass(p, src.width, src.height, r);
  unpremultiplyInto(out.data, p);
  return out;
}
function gaussianKernel(sigma) {
  if (sigma < 0.05) return [1];
  const r = Math.ceil(sigma * 3);
  const k = [];
  for (let i = -r; i <= r; i += 1) k.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  const s = k.reduce((a, b) => a + b, 0);
  return k.map((v) => v / s);
}
function convSep(p, w, h, kx, ky) {
  const rx = kx.length / 2 | 0;
  const ry = ky.length / 2 | 0;
  const tmp = new Float32Array(p.length);
  const out = new Float32Array(p.length);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      for (let c = 0; c < 4; c += 1) {
        let acc = 0;
        for (let i = -rx; i <= rx; i += 1) {
          const xi = Math.min(w - 1, Math.max(0, x + i));
          acc += p[(y * w + xi) * 4 + c] * kx[i + rx];
        }
        tmp[(y * w + x) * 4 + c] = acc;
      }
    }
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      for (let c = 0; c < 4; c += 1) {
        let acc = 0;
        for (let i = -ry; i <= ry; i += 1) {
          const yi = Math.min(h - 1, Math.max(0, y + i));
          acc += tmp[(yi * w + x) * 4 + c] * ky[i + ry];
        }
        out[(y * w + x) * 4 + c] = acc;
      }
    }
  }
  return out;
}
function gaussianBlur(src, radius) {
  const sigma = Math.max(0, radius) / 2;
  const out = cloneBuffer(src);
  if (sigma < 0.05) return out;
  let p;
  if (sigma > 4) {
    const boxes = boxesForGauss(sigma, 3);
    p = premultiply(src);
    for (const b of boxes) {
      const r = Math.max(0, (b - 1) / 2);
      p = boxBlurPass(p, src.width, src.height, r);
    }
  } else {
    const k = gaussianKernel(sigma);
    p = convSep(premultiply(src), src.width, src.height, k, k);
  }
  unpremultiplyInto(out.data, p);
  return out;
}
function motionBlur(src, angleDeg, distance) {
  const d = Math.max(0, Math.round(distance));
  if (d === 0) return cloneBuffer(src);
  const { width: w, height: h } = src;
  const theta = angleDeg * Math.PI / 180;
  const dx = Math.cos(theta);
  const dy = -Math.sin(theta);
  const p = premultiply(src);
  const out = new Float32Array(p.length);
  const steps = d * 2 + 1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        let acc = 0;
        for (let s = -d; s <= d; s += 1) {
          const xi = Math.min(w - 1, Math.max(0, Math.round(x + dx * s)));
          const yi = Math.min(h - 1, Math.max(0, Math.round(y + dy * s)));
          acc += p[(yi * w + xi) * 4 + c];
        }
        out[o + c] = acc / steps;
      }
    }
  }
  const res = cloneBuffer(src);
  unpremultiplyInto(res.data, out);
  return res;
}
function sharpenKernel(strength) {
  const s = Math.max(1, strength);
  return [0, -s, 0, -s, 1 + 4 * s, -s, 0, -s, 0];
}
function convolve3x3(src, k, divisor = 0, bias = 0) {
  const { width: w, height: h } = src;
  const div = divisor || k.reduce((a, b) => a + b, 0) || 1;
  const p = premultiply(src);
  const out = new Float32Array(p.length);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      for (let c = 0; c < 4; c += 1) {
        let acc = bias;
        for (let ky = -1; ky <= 1; ky += 1) {
          const yi = Math.min(h - 1, Math.max(0, y + ky));
          for (let kx = -1; kx <= 1; kx += 1) {
            const xi = Math.min(w - 1, Math.max(0, x + kx));
            acc += p[(yi * w + xi) * 4 + c] * k[(ky + 1) * 3 + (kx + 1)];
          }
        }
        out[(y * w + x) * 4 + c] = acc / div;
      }
    }
  }
  const res = cloneBuffer(src);
  unpremultiplyInto(res.data, out);
  return res;
}
function unsharpMask(src, radius, amount, threshold) {
  const blurred = gaussianBlur(src, radius);
  const a = amount / 100;
  const t = Math.max(0, threshold);
  const out = cloneBuffer(src);
  const { data } = out;
  for (let i = 0; i < data.length; i += 4) {
    const sa = data[i + 3] / 255;
    for (let c = 0; c < 3; c += 1) {
      const diff = src.data[i + c] - blurred.data[i + c];
      if (Math.abs(diff) >= t) {
        data[i + c] = src.data[i + c] + a * diff * sa;
      }
    }
  }
  return out;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = a + 1831565813 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function addNoise(src, amount, monochrome, seed = 20261024) {
  const out = cloneBuffer(src);
  const { data } = out;
  const rand = rng(seed);
  const amp = Math.max(0, amount) / 100 * 255;
  const once = monochrome ? new Float32Array(3) : null;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    if (once) {
      const v = (rand() - 0.5) * amp;
      once[0] = once[1] = once[2] = v;
      for (let c = 0; c < 3; c += 1) data[i + c] += once[c];
    } else {
      for (let c = 0; c < 3; c += 1) data[i + c] += (rand() - 0.5) * amp;
    }
  }
  return out;
}
function median(src, radius) {
  const r = Math.max(1, Math.round(radius));
  const { width: w, height: h, data } = src;
  const out = cloneBuffer(src);
  const win = [];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      for (let c = 0; c < 3; c += 1) {
        win.length = 0;
        for (let dy = -r; dy <= r; dy += 1) {
          const yi = Math.min(h - 1, Math.max(0, y + dy));
          for (let dx = -r; dx <= r; dx += 1) {
            const xi = Math.min(w - 1, Math.max(0, x + dx));
            win.push(data[(yi * w + xi) * 4 + c]);
          }
        }
        win.sort((a, b) => a - b);
        out.data[(y * w + x) * 4 + c] = win[win.length >> 1];
      }
    }
  }
  return out;
}
function dustAndScratch(src, radius, threshold) {
  const r = Math.max(1, Math.round(radius));
  const t = Math.max(0, threshold);
  const med = median(src, r);
  const { width: w, height: h, data } = src;
  const out = cloneBuffer(src);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      let diff = 0;
      for (let c = 0; c < 3; c += 1) diff = Math.max(diff, Math.abs(data[o + c] - med.data[o + c]));
      if (diff < t) {
        for (let c = 0; c < 3; c += 1) out.data[o + c] = med.data[o + c];
      }
    }
  }
  return out;
}
function reduceNoise(src, strength) {
  const k = Math.min(100, Math.max(0, strength));
  return reduceNoiseGuided(src, {
    strength: k / 100 * 10,
    preserve: 35,
    color: k * 0.55,
    sharpen: 0,
    jpeg: false
  });
}
function surfaceBlur(src, radius, threshold) {
  const r = Math.max(1, Math.round(radius));
  const t = Math.max(1, threshold);
  const { width: w, height: h, data } = src;
  const out = cloneBuffer(src);
  const luma2 = new Float32Array(w * h);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 1) {
    luma2[j] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const lc = luma2[y * w + x];
      let wsum = 0;
      const acc = [0, 0, 0];
      for (let dy = -r; dy <= r; dy += 1) {
        const yi = Math.min(h - 1, Math.max(0, y + dy));
        for (let dx = -r; dx <= r; dx += 1) {
          const xi = Math.min(w - 1, Math.max(0, x + dx));
          const j = yi * w + xi;
          const diff = Math.abs(luma2[j] - lc);
          if (diff > t) continue;
          const wgt = 1 - (diff / t) ** 2;
          wsum += wgt;
          const p = j * 4;
          acc[0] += data[p] * wgt;
          acc[1] += data[p + 1] * wgt;
          acc[2] += data[p + 2] * wgt;
        }
      }
      if (wsum > 0) {
        out.data[o] = acc[0] / wsum;
        out.data[o + 1] = acc[1] / wsum;
        out.data[o + 2] = acc[2] / wsum;
      }
    }
  }
  return out;
}
function radialSpin(src, angleDeg, steps) {
  const { width: w, height: h } = src;
  const p = premultiply(src);
  const out = new Float32Array(p.length);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const n = Math.max(2, Math.round(steps));
  const rad = angleDeg * Math.PI / 180 / n;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const cos0 = Math.cos(rad);
      const sin0 = Math.sin(rad);
      for (let c = 0; c < 4; c += 1) {
        let acc = 0;
        let sx = x;
        let sy = y;
        for (let s = 0; s < n; s += 1) {
          const xi = Math.min(w - 1, Math.max(0, Math.round(sx)));
          const yi = Math.min(h - 1, Math.max(0, Math.round(sy)));
          acc += p[(yi * w + xi) * 4 + c];
          const nx = (sx - cx) * cos0 - (sy - cy) * sin0;
          const ny = (sx - cx) * sin0 + (sy - cy) * cos0;
          sx = nx + cx;
          sy = ny + cy;
        }
        out[(y * w + x) * 4 + c] = acc / n;
      }
    }
  }
  const res = cloneBuffer(src);
  unpremultiplyInto(res.data, out);
  return res;
}
function radialZoom(src, amount, steps) {
  const { width: w, height: h } = src;
  const p = premultiply(src);
  const out = new Float32Array(p.length);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const n = Math.max(2, Math.round(steps));
  const k = Math.max(0, amount) / 100 / n;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      for (let c = 0; c < 4; c += 1) {
        let acc = 0;
        for (let s = 0; s < n; s += 1) {
          const f2 = 1 + k * s;
          const xi = Math.min(w - 1, Math.max(0, Math.round(cx + (x - cx) * f2)));
          const yi = Math.min(h - 1, Math.max(0, Math.round(cy + (y - cy) * f2)));
          acc += p[(yi * w + xi) * 4 + c];
        }
        out[(y * w + x) * 4 + c] = acc / n;
      }
    }
  }
  const res = cloneBuffer(src);
  unpremultiplyInto(res.data, out);
  return res;
}
function mosaic(src, size) {
  const s = Math.max(1, Math.round(size));
  const { width: w, height: h, data } = src;
  const out = cloneBuffer(src);
  for (let by = 0; by < h; by += s) {
    for (let bx = 0; bx < w; bx += s) {
      const acc = [0, 0, 0, 0];
      let n = 0;
      for (let y = by; y < Math.min(h, by + s); y += 1) {
        for (let x = bx; x < Math.min(w, bx + s); x += 1) {
          const o = (y * w + x) * 4;
          acc[0] += data[o];
          acc[1] += data[o + 1];
          acc[2] += data[o + 2];
          acc[3] += data[o + 3];
          n += 1;
        }
      }
      for (let y = by; y < Math.min(h, by + s); y += 1) {
        for (let x = bx; x < Math.min(w, bx + s); x += 1) {
          const o = (y * w + x) * 4;
          out.data[o] = acc[0] / n;
          out.data[o + 1] = acc[1] / n;
          out.data[o + 2] = acc[2] / n;
          out.data[o + 3] = acc[3] / n;
        }
      }
    }
  }
  return out;
}
function crystallize(src, size, seed = 7) {
  const s = Math.max(2, Math.round(size));
  const { width: w, height: h, data } = src;
  const out = cloneBuffer(src);
  const rand = rng(seed);
  const jx = new Float32Array(Math.ceil(w / s) + 2);
  const jy = new Float32Array(Math.ceil(h / s) + 2);
  for (let i = 0; i < jx.length; i += 1) jx[i] = (rand() - 0.5) * s * 0.8;
  for (let i = 0; i < jy.length; i += 1) jy[i] = (rand() - 0.5) * s * 0.8;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const gx = Math.floor(x / s);
      const gy = Math.floor(y / s);
      const cx = Math.min(w - 1, Math.max(0, Math.round(gx * s + s / 2 + jx[gx])));
      const cy = Math.min(h - 1, Math.max(0, Math.round(gy * s + s / 2 + jy[gy])));
      const so = (cy * w + cx) * 4;
      const o = (y * w + x) * 4;
      out.data[o] = data[so];
      out.data[o + 1] = data[so + 1];
      out.data[o + 2] = data[so + 2];
      out.data[o + 3] = data[so + 3];
    }
  }
  return out;
}
function fragment(src, offset2) {
  const d = Math.max(1, Math.round(offset2));
  const { width: w, height: h, data } = src;
  const out = cloneBuffer(src);
  const dirs = [
    [-d, -d],
    [d, -d],
    [-d, d],
    [d, d]
  ];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        let acc = 0;
        for (const [dx, dy] of dirs) {
          const xi = Math.min(w - 1, Math.max(0, x + dx));
          const yi = Math.min(h - 1, Math.max(0, y + dy));
          acc += data[(yi * w + xi) * 4 + c];
        }
        out.data[o + c] = acc / 4;
      }
    }
  }
  return out;
}
function mezzotint(src, density, seed = 99) {
  const out = cloneBuffer(src);
  const { data, width: w, height: h } = out;
  const rand = rng(seed);
  const p = Math.min(100, Math.max(0, density)) / 100;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (rand() < p) {
        const o = (y * w + x) * 4;
        const v = rand() < 0.5 ? 0 : 255;
        data[o] = data[o + 1] = data[o + 2] = v;
      }
    }
  }
  return out;
}
function sampleBilinear(src, x, y, out, o) {
  const { width: w, height: h, data } = src;
  const cx = Math.min(w - 1, Math.max(0, x));
  const cy = Math.min(h - 1, Math.max(0, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  for (let c = 0; c < 4; c += 1) {
    const p00 = data[(y0 * w + x0) * 4 + c];
    const p10 = data[(y0 * w + x1) * 4 + c];
    const p01 = data[(y1 * w + x0) * 4 + c];
    const p11 = data[(y1 * w + x1) * 4 + c];
    out[o + c] = (p00 * (1 - fx) + p10 * fx) * (1 - fy) + (p01 * (1 - fx) + p11 * fx) * fy;
  }
}
function twirl(src, angleDeg, radiusPct) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const R = Math.max(1, Math.min(w, h) / 2 * Math.min(100, Math.max(1, radiusPct)) / 100);
  const ang = angleDeg * Math.PI / 180;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      const o = (y * w + x) * 4;
      if (r >= R) {
        sampleBilinear(src, x, y, out.data, o);
        continue;
      }
      const t = ang * (1 - r / R) ** 2;
      const cos = Math.cos(t);
      const sin = Math.sin(t);
      sampleBilinear(src, cx + dx * cos - dy * sin, cy + dx * sin + dy * cos, out.data, o);
    }
  }
  return out;
}
function wave(src, amplitude, wavelength) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const len = Math.max(2, wavelength);
  const amp = Math.max(0, amplitude);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const dx = amp * Math.sin(y / len * Math.PI * 2);
      const dy = amp * Math.sin(x / len * Math.PI * 2);
      sampleBilinear(src, x + dx, y + dy, out.data, o);
    }
  }
  return out;
}
function ripple(src, amount, size) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const len = Math.max(2, size);
  const amp = Math.max(0, amount);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      const dr = amp * Math.sin(r / len * Math.PI * 2);
      const rr = r === 0 ? 0 : (r + dr) / r;
      const o = (y * w + x) * 4;
      sampleBilinear(src, cx + dx * rr, cy + dy * rr, out.data, o);
    }
  }
  return out;
}
function pinch(src, amount) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const R = Math.min(w, h) / 2;
  const a = Math.max(-100, Math.min(100, amount)) / 100;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      const o = (y * w + x) * 4;
      if (r >= R || r === 0) {
        sampleBilinear(src, x, y, out.data, o);
        continue;
      }
      const k = 1 + a * (1 - r / R) ** 2;
      sampleBilinear(src, cx + dx * k, cy + dy * k, out.data, o);
    }
  }
  return out;
}
function findEdges(src) {
  const { width: w, height: h, data } = src;
  const out = makeBuffer(w, h);
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const o = i * 4;
    lum[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(w - 1, x + 1);
      const ym = Math.max(0, y - 1);
      const yp = Math.min(h - 1, y + 1);
      const gx = -lum[ym * w + xm] - 2 * lum[y * w + xm] - lum[yp * w + xm] + lum[ym * w + xp] + 2 * lum[y * w + xp] + lum[yp * w + xp];
      const gy = -lum[ym * w + xm] - 2 * lum[ym * w + x] - lum[ym * w + xp] + lum[yp * w + xm] + 2 * lum[yp * w + x] + lum[yp * w + xp];
      const g = Math.min(255, Math.hypot(gx, gy));
      const v = 255 - g;
      const o = (y * w + x) * 4;
      out.data[o] = out.data[o + 1] = out.data[o + 2] = v;
      out.data[o + 3] = data[o + 3];
    }
  }
  return out;
}
function emboss(src, angleDeg, height, amount) {
  const { width: w, height: h, data } = src;
  const out = makeBuffer(w, h);
  const rad = angleDeg * Math.PI / 180;
  const dx = Math.cos(rad);
  const dy = -Math.sin(rad);
  const k = amount / 100;
  const at = (x, y) => {
    const xi = Math.min(w - 1, Math.max(0, Math.round(x)));
    const yi = Math.min(h - 1, Math.max(0, Math.round(y)));
    const o = (yi * w + xi) * 4;
    return 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = 128 + (at(x - dx * height, y - dy * height) - at(x + dx * height, y + dy * height)) * k;
      const o = (y * w + x) * 4;
      out.data[o] = out.data[o + 1] = out.data[o + 2] = v;
      out.data[o + 3] = data[o + 3];
    }
  }
  return out;
}
function solarize(src) {
  const out = cloneBuffer(src);
  const { data } = out;
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c += 1) {
      if (data[i + c] > 128) data[i + c] = 255 - data[i + c];
    }
  }
  return out;
}
function wind(src, strength, seed = 7) {
  const blurred = motionBlur(src, 0, Math.max(1, Math.round(strength)));
  const out = cloneBuffer(blurred);
  const { data, width: w, height: h } = out;
  const rand = rng(seed);
  const d0 = src.data;
  for (let i = 0; i < w * h; i += 1) {
    if (rand() < 0.45) {
      const o = i * 4;
      data[o] = d0[o];
      data[o + 1] = d0[o + 1];
      data[o + 2] = d0[o + 2];
    }
  }
  return out;
}
function oilPaint(src, radius) {
  const r = Math.max(1, Math.min(6, Math.round(radius)));
  const { width: w, height: h, data } = src;
  const out = makeBuffer(w, h);
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const o = i * 4;
    lum[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  }
  const quad = (x, y, sx, sy) => {
    let n = 0;
    let sl = 0;
    let sl2 = 0;
    let r0 = 0;
    let g0 = 0;
    let b0 = 0;
    for (let j = 0; j <= r; j += 1) {
      const yi = Math.min(h - 1, Math.max(0, y + sy * j));
      for (let i = 0; i <= r; i += 1) {
        const xi = Math.min(w - 1, Math.max(0, x + sx * i));
        const k = yi * w + xi;
        const l = lum[k];
        n += 1;
        sl += l;
        sl2 += l * l;
        const o = k * 4;
        r0 += data[o];
        g0 += data[o + 1];
        b0 += data[o + 2];
      }
    }
    const mean = sl / n;
    return [sl2 / n - mean * mean, r0 / n, g0 / n, b0 / n];
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let best = quad(x, y, 1, 1);
      for (const [sx, sy] of [[-1, 1], [1, -1], [-1, -1]]) {
        const q = quad(x, y, sx, sy);
        if (q[0] < best[0]) best = q;
      }
      const o = (y * w + x) * 4;
      out.data[o] = best[1];
      out.data[o + 1] = best[2];
      out.data[o + 2] = best[3];
      out.data[o + 3] = data[o + 3];
    }
  }
  return out;
}
function grain(src, amount, seed = 21) {
  const out = cloneBuffer(src);
  const { data } = out;
  const rand = rng(seed);
  const a = Math.max(0, amount) / 2;
  for (let i = 0; i < data.length; i += 4) {
    const n = (rand() - 0.5) * 2 * a;
    data[i] += n;
    data[i + 1] += n;
    data[i + 2] += n;
  }
  return out;
}
function patchwork(src, size) {
  const s = Math.max(2, Math.round(size));
  const { width: w, height: h } = src;
  const gw = Math.ceil(w / s);
  const gh = Math.ceil(h / s);
  const mean = [];
  for (let gy = 0; gy < gh; gy += 1) {
    for (let gx = 0; gx < gw; gx += 1) {
      let acc = 0;
      let n = 0;
      for (let y = gy * s; y < Math.min(h, (gy + 1) * s); y += 1) {
        for (let x = gx * s; x < Math.min(w, (gx + 1) * s); x += 1) {
          const o = (y * w + x) * 4;
          acc += 0.299 * src.data[o] + 0.587 * src.data[o + 1] + 0.114 * src.data[o + 2];
          n += 1;
        }
      }
      mean[gy * gw + gx] = n ? acc / n : 0;
    }
  }
  const out = makeBuffer(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const gx = Math.floor(x / s);
      const gy = Math.floor(y / s);
      const l = mean[gy * gw + gx];
      const lr = mean[gy * gw + Math.min(gw - 1, gx + 1)];
      const lb = mean[Math.min(gh - 1, gy + 1) * gw + gx];
      const shade = 1 + Math.max(-0.6, Math.min(0.6, (l - (lr + lb) / 2) / 128));
      const o = (y * w + x) * 4;
      const so = (Math.min(h - 1, gy * s + (s >> 1)) * w + Math.min(w - 1, gx * s + (s >> 1))) * 4;
      out.data[o] = src.data[so] * shade;
      out.data[o + 1] = src.data[so + 1] * shade;
      out.data[o + 2] = src.data[so + 2] * shade;
      out.data[o + 3] = src.data[o + 3];
    }
  }
  return out;
}
function halftone(src, size) {
  const s = Math.max(2, Math.round(size));
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      out.data[o] = out.data[o + 1] = out.data[o + 2] = 255;
      out.data[o + 3] = src.data[o + 3];
    }
  }
  for (let gy = 0; gy < Math.ceil(h / s); gy += 1) {
    for (let gx = 0; gx < Math.ceil(w / s); gx += 1) {
      let acc = 0;
      let n = 0;
      for (let y = gy * s; y < Math.min(h, (gy + 1) * s); y += 1) {
        for (let x = gx * s; x < Math.min(w, (gx + 1) * s); x += 1) {
          const o = (y * w + x) * 4;
          acc += 0.299 * src.data[o] + 0.587 * src.data[o + 1] + 0.114 * src.data[o + 2];
          n += 1;
        }
      }
      const lum = n ? acc / n : 255;
      const cx = gx * s + s / 2;
      const cy = gy * s + s / 2;
      const rad = (255 - lum) / 255 * (s / 2);
      if (rad <= 0.4) continue;
      const r2 = rad * rad;
      for (let y = Math.max(0, Math.floor(cy - rad)); y < Math.min(h, Math.ceil(cy + rad)); y += 1) {
        for (let x = Math.max(0, Math.floor(cx - rad)); x < Math.min(w, Math.ceil(cx + rad)); x += 1) {
          const dx = x + 0.5 - cx;
          const dy = y + 0.5 - cy;
          if (dx * dx + dy * dy <= r2) {
            const o = (y * w + x) * 4;
            out.data[o] = out.data[o + 1] = out.data[o + 2] = 0;
          }
        }
      }
    }
  }
  return out;
}
function watercolor(src, smoothing) {
  const base = median(src, Math.max(1, Math.round(smoothing)));
  const out = cloneBuffer(base);
  const { data } = out;
  const sat = 1.25;
  for (let i = 0; i < data.length; i += 4) {
    const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    data[i] = l + (data[i] - l) * sat;
    data[i + 1] = l + (data[i + 1] - l) * sat;
    data[i + 2] = l + (data[i + 2] - l) * sat;
  }
  return out;
}
function average(src) {
  const { data, width: w, height: h } = src;
  const n = Math.max(1, w * h);
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (let i = 0; i < data.length; i += 4) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
    a += data[i + 3];
  }
  r /= n;
  g /= n;
  b /= n;
  a /= n;
  const out = makeBuffer(w, h);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = r;
    out.data[i + 1] = g;
    out.data[i + 2] = b;
    out.data[i + 3] = a;
  }
  return out;
}
function highPass(src, radius) {
  const blur = gaussianBlur(src, Math.max(0.1, radius));
  const out = cloneBuffer(src);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = 128 + (src.data[i] - blur.data[i]);
    out.data[i + 1] = 128 + (src.data[i + 1] - blur.data[i + 1]);
    out.data[i + 2] = 128 + (src.data[i + 2] - blur.data[i + 2]);
    out.data[i + 3] = src.data[i + 3];
  }
  return out;
}
function rankFilter(src, radius, pick) {
  const r = Math.max(0, Math.round(radius));
  if (r === 0) return cloneBuffer(src);
  const { width: w, height: h } = src;
  const tmp = makeBuffer(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        let v = src.data[o + c];
        for (let k = -r; k <= r; k += 1) {
          const xi = Math.min(w - 1, Math.max(0, x + k));
          v = pick(v, src.data[(y * w + xi) * 4 + c]);
        }
        tmp.data[o + c] = v;
      }
    }
  }
  const out = makeBuffer(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        let v = tmp.data[o + c];
        for (let k = -r; k <= r; k += 1) {
          const yi = Math.min(h - 1, Math.max(0, y + k));
          v = pick(v, tmp.data[(yi * w + x) * 4 + c]);
        }
        out.data[o + c] = v;
      }
    }
  }
  return out;
}
function maximum(src, radius) {
  return rankFilter(src, radius, (a, b) => a > b ? a : b);
}
function minimum(src, radius) {
  return rankFilter(src, radius, (a, b) => a < b ? a : b);
}
function offset(src, dx, dy) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const ox = (Math.round(dx) % w + w) % w;
  const oy = (Math.round(dy) % h + h) % h;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const sx = (x - ox + w) % w;
      const sy = (y - oy + h) % h;
      const so = (sy * w + sx) * 4;
      const o = (y * w + x) * 4;
      out.data[o] = src.data[so];
      out.data[o + 1] = src.data[so + 1];
      out.data[o + 2] = src.data[so + 2];
      out.data[o + 3] = src.data[so + 3];
    }
  }
  return out;
}
function tiles(src, size, offsetAmount) {
  const s = Math.max(2, Math.round(size));
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const off = Math.round(offsetAmount);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const tx = Math.floor(x / s);
      const ty = Math.floor(y / s);
      const sx = ((x - tx * off) % w + w) % w;
      const sy = ((y - ty * off) % h + h) % h;
      const so = (sy * w + sx) * 4;
      const o = (y * w + x) * 4;
      out.data[o] = src.data[so];
      out.data[o + 1] = src.data[so + 1];
      out.data[o + 2] = src.data[so + 2];
      out.data[o + 3] = src.data[so + 3];
    }
  }
  return out;
}
function facet(src, threshold) {
  const { width: w, height: h, data } = src;
  const out = cloneBuffer(src);
  const t = Math.max(0, threshold);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let ky = -1; ky <= 1; ky += 1) {
        for (let kx = -1; kx <= 1; kx += 1) {
          const xi = Math.min(w - 1, Math.max(0, x + kx));
          const yi = Math.min(h - 1, Math.max(0, y + ky));
          const so = (yi * w + xi) * 4;
          if (Math.abs(data[so] - data[o]) <= t && Math.abs(data[so + 1] - data[o + 1]) <= t && Math.abs(data[so + 2] - data[o + 2]) <= t) {
            r += data[so];
            g += data[so + 1];
            b += data[so + 2];
            a += data[so + 3];
            n += 1;
          }
        }
      }
      if (n > 0) {
        out.data[o] = r / n;
        out.data[o + 1] = g / n;
        out.data[o + 2] = b / n;
        out.data[o + 3] = a / n;
      }
    }
  }
  return out;
}
function pointillize(src, size, seed = 13) {
  const { width: w, height: h, data } = src;
  const out = makeBuffer(w, h);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = 255;
    out.data[i + 1] = 255;
    out.data[i + 2] = 255;
    out.data[i + 3] = 255;
  }
  const s = Math.max(2, Math.round(size));
  const rand = rng(seed);
  const rad = Math.max(1, s * 0.5);
  for (let cy = 0; cy < h + s; cy += s) {
    for (let cx = 0; cx < w + s; cx += s) {
      const px = cx + (rand() - 0.5) * s;
      const py = cy + (rand() - 0.5) * s;
      const sx = Math.min(w - 1, Math.max(0, Math.round(px)));
      const sy = Math.min(h - 1, Math.max(0, Math.round(py)));
      const so = (sy * w + sx) * 4;
      const rr = data[so];
      const gg = data[so + 1];
      const bb = data[so + 2];
      const x0 = Math.max(0, Math.floor(px - rad));
      const x1 = Math.min(w - 1, Math.ceil(px + rad));
      const y0 = Math.max(0, Math.floor(py - rad));
      const y1 = Math.min(h - 1, Math.ceil(py + rad));
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const ddx = x - px;
          const ddy = y - py;
          if (ddx * ddx + ddy * ddy <= rad * rad) {
            const o = (y * w + x) * 4;
            out.data[o] = rr;
            out.data[o + 1] = gg;
            out.data[o + 2] = bb;
            out.data[o + 3] = 255;
          }
        }
      }
    }
  }
  return out;
}
function zigZag(src, amount, ridges) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const maxR = Math.hypot(cx, cy) || 1;
  const amp = Math.max(0, amount);
  const k = Math.max(1, Math.round(ridges));
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      const o = (y * w + x) * 4;
      const nr = r + amp * Math.sin(r / maxR * Math.PI * 2 * k);
      const scale = r > 0 ? nr / r : 1;
      sampleBilinear(src, cx + dx * scale, cy + dy * scale, out.data, o);
    }
  }
  return out;
}
function shear(src, amount, phaseDeg) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const amp = Math.max(0, amount);
  const ph = phaseDeg * Math.PI / 180;
  const denom = h - 1 || 1;
  for (let y = 0; y < h; y += 1) {
    const shift = amp * Math.sin(y / denom * Math.PI * 2 + ph);
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      sampleBilinear(src, x - shift, y, out.data, o);
    }
  }
  return out;
}
function polarCoordinates(src, mode) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const maxR = Math.max(1, Math.min(w, h) / 2);
  const denomX = w - 1 || 1;
  const denomY = h - 1 || 1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      if (mode === 1) {
        const ang = y / denomY * Math.PI * 2;
        const rad = x / denomX * maxR;
        sampleBilinear(src, cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad, out.data, o);
      } else {
        const dx = x - cx;
        const dy = y - cy;
        const ang = Math.atan2(dy, dx);
        const rad = Math.hypot(dx, dy);
        const u = (ang + Math.PI) / (Math.PI * 2) * w;
        const v = rad / maxR * h;
        sampleBilinear(src, u, v, out.data, o);
      }
    }
  }
  return out;
}
function diffuse(src, amount, mode, seed = 31) {
  const { width: w, height: h, data } = src;
  const out = cloneBuffer(src);
  const r = Math.max(1, Math.round(amount));
  const rand = rng(seed);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      if (mode === 0) {
        const xi = Math.min(w - 1, Math.max(0, x + Math.round((rand() * 2 - 1) * r)));
        const yi = Math.min(h - 1, Math.max(0, y + Math.round((rand() * 2 - 1) * r)));
        const so = (yi * w + xi) * 4;
        out.data[o] = data[so];
        out.data[o + 1] = data[so + 1];
        out.data[o + 2] = data[so + 2];
      } else {
        let vr = data[o];
        let vg = data[o + 1];
        let vb = data[o + 2];
        const pick = mode === 1 ? Math.min : Math.max;
        for (let s = 0; s < 4; s += 1) {
          const xi = Math.min(w - 1, Math.max(0, x + Math.round((rand() * 2 - 1) * r)));
          const yi = Math.min(h - 1, Math.max(0, y + Math.round((rand() * 2 - 1) * r)));
          const so = (yi * w + xi) * 4;
          vr = pick(vr, data[so]);
          vg = pick(vg, data[so + 1]);
          vb = pick(vb, data[so + 2]);
        }
        out.data[o] = vr;
        out.data[o + 1] = vg;
        out.data[o + 2] = vb;
      }
    }
  }
  return out;
}
function traceContour(src, level) {
  const { width: w, height: h, data } = src;
  const out = cloneBuffer(src);
  const lv = Math.min(255, Math.max(0, level));
  const lumAt = (o) => 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const xl = lumAt((y * w + Math.max(0, x - 1)) * 4);
      const xr = lumAt((y * w + Math.min(w - 1, x + 1)) * 4);
      const yu = lumAt((Math.max(0, y - 1) * w + x) * 4);
      const yd = lumAt((Math.min(h - 1, y + 1) * w + x) * 4);
      const edge = xl < lv && xr > lv || xl > lv && xr < lv || yu < lv && yd > lv || yu > lv && yd < lv;
      const v = edge ? 0 : 255;
      out.data[o] = v;
      out.data[o + 1] = v;
      out.data[o + 2] = v;
      out.data[o + 3] = 255;
    }
  }
  return out;
}
function valueNoise(x, y, seed) {
  const hash = (i, j) => {
    let n = i * 374761393 + j * 668265263 + seed * 1442695041 | 0;
    n = Math.imul(n ^ n >>> 13, 1274126177);
    return ((n ^ n >>> 16) >>> 0) / 4294967295;
  };
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
function clouds(src, scale, seed = 5) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const s = Math.max(1, scale) * 8;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let v = 0;
      let amp = 0.5;
      let freq = 1;
      let tot = 0;
      for (let o2 = 0; o2 < 5; o2 += 1) {
        v += valueNoise(x / s * freq, y / s * freq, seed + o2 * 17) * amp;
        tot += amp;
        amp *= 0.5;
        freq *= 2;
      }
      const c = Math.round(255 * v / tot);
      const o = (y * w + x) * 4;
      out.data[o] = c;
      out.data[o + 1] = c;
      out.data[o + 2] = c;
      out.data[o + 3] = 255;
    }
  }
  return out;
}
function differenceClouds(src, scale, seed = 5) {
  const cl = clouds(src, scale, seed);
  const out = cloneBuffer(src);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = Math.abs(src.data[i] - cl.data[i]);
    out.data[i + 1] = Math.abs(src.data[i + 1] - cl.data[i + 1]);
    out.data[i + 2] = Math.abs(src.data[i + 2] - cl.data[i + 2]);
    out.data[i + 3] = src.data[i + 3];
  }
  return out;
}
function fibers(src, strength, variance, seed = 9) {
  const { width: w, height: h } = src;
  const out = cloneBuffer(src);
  const rand = rng(seed);
  const s = Math.min(200, Math.max(0, strength)) / 100;
  const varc = Math.max(0, variance);
  const col = new Float32Array(w);
  for (let x = 0; x < w; x += 1) col[x] = (rand() * 2 - 1) * varc;
  for (let y = 0; y < h; y += 1) {
    const rowNoise = (rand() * 2 - 1) * 0.5;
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const n = (col[x] + rowNoise) * s * 255 * 0.25;
      out.data[o] = src.data[o] + n;
      out.data[o + 1] = src.data[o + 1] + n;
      out.data[o + 2] = src.data[o + 2] + n;
    }
  }
  return out;
}
function ntscColors(src) {
  const out = cloneBuffer(src);
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];
    const min = Math.min(r, g, b);
    const max = Math.max(r, g, b);
    if (max - min > 200) {
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      r = l + (r - l) * 0.9;
      g = l + (g - l) * 0.9;
      b = l + (b - l) * 0.9;
    }
    d[i] = Math.max(0, Math.min(255, r));
    d[i + 1] = Math.max(0, Math.min(255, g));
    d[i + 2] = Math.max(0, Math.min(255, b));
  }
  return out;
}
function deInterlace(src, field) {
  const { width: w, height: h } = src;
  const out = cloneBuffer(src);
  const keepEven = field === 0;
  for (let y = 0; y < h; y += 1) {
    if (y % 2 === 0 === keepEven) continue;
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const a = (y0 * w + x) * 4;
      const b2 = (y1 * w + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        out.data[o + c] = (src.data[a + c] + src.data[b2 + c]) / 2;
      }
    }
  }
  return out;
}
function extrude(src, size, depth, seed = 17) {
  const s = Math.max(2, Math.round(size));
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const rand = rng(seed);
  const blocksX = Math.ceil(w / s);
  const blocksY = Math.ceil(h / s);
  const offs = new Float32Array(blocksX * blocksY * 2);
  for (let i = 0; i < offs.length; i += 1) offs[i] = (rand() * 2 - 1) * depth;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const bx = Math.floor(x / s);
      const by = Math.floor(y / s);
      const bi = (by * blocksX + bx) * 2;
      const o = (y * w + x) * 4;
      sampleBilinear(src, x + offs[bi], y + offs[bi + 1], out.data, o);
    }
  }
  return out;
}

// src/engine/filters/gallery.ts
function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
function lumaAt(d, o) {
  return 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
}
function iterativeVariableBlur(src, amount, maxRadius) {
  const { width: w, height: h } = src;
  const out = cloneBuffer(src);
  if (maxRadius <= 0.4) return out;
  const steps = Math.min(10, Math.max(1, Math.round(maxRadius / 1.5)));
  const stepR = Math.max(1, Math.round(maxRadius / steps));
  let p = premultiply(src);
  for (let i = 1; i <= steps; i += 1) {
    const b = boxBlurPass(p, w, h, stepR);
    const prev = i - 1;
    for (let idx = 0; idx < w * h; idx += 1) {
      let alpha = clamp01(amount[idx]) * steps - prev;
      if (alpha <= 0) continue;
      if (alpha > 1) alpha = 1;
      const o = idx * 4;
      for (let c = 0; c < 4; c += 1) p[o + c] += (b[o + c] - p[o + c]) * alpha;
    }
  }
  unpremultiplyInto(out.data, p);
  p = new Float32Array(0);
  return out;
}
function fieldBlur(src, amount, startPct, dir) {
  const { width: w, height: h } = src;
  const map = new Float32Array(w * h);
  const g = clamp01(startPct / 100);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const t = dir === 1 ? x / Math.max(1, w - 1) : y / Math.max(1, h - 1);
      map[y * w + x] = g + (1 - g) * t;
    }
  }
  return iterativeVariableBlur(src, map, Math.max(0.5, amount));
}
function tiltShift(src, radius, centerPct, keepPct, featherPct) {
  const { width: w, height: h } = src;
  const map = new Float32Array(w * h);
  const cy = (h - 1) * centerPct / 100;
  const keep = Math.max(0, keepPct / 100 * (h / 2));
  const feather = Math.max(1, featherPct / 100 * (h / 2));
  for (let y = 0; y < h; y += 1) {
    const a = clamp01((Math.abs(y - cy) - keep) / feather);
    for (let x = 0; x < w; x += 1) map[y * w + x] = a;
  }
  return iterativeVariableBlur(src, map, Math.max(0.5, radius));
}
function irisBlur(src, radius, cxPct, cyPct, irisPct, featherPct) {
  const { width: w, height: h } = src;
  const map = new Float32Array(w * h);
  const cx = (w - 1) * cxPct / 100;
  const cy = (h - 1) * cyPct / 100;
  const rx = Math.max(1, irisPct / 100 * (w / 2));
  const ry = Math.max(1, irisPct / 100 * (h / 2));
  const feather = Math.max(0.02, featherPct / 100);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const len = Math.hypot(dx, dy);
      map[y * w + x] = clamp01((len - 1) / feather);
    }
  }
  return iterativeVariableBlur(src, map, Math.max(0.5, radius));
}
function pxAt(src, x, y, wrap, tmp) {
  const { width: w, height: h, data } = src;
  let xx = Math.round(x);
  let yy = Math.round(y);
  if (wrap) {
    xx = (xx % w + w) % w;
    yy = (yy % h + h) % h;
  } else {
    xx = xx < 0 ? 0 : xx > w - 1 ? w - 1 : xx;
    yy = yy < 0 ? 0 : yy > h - 1 ? h - 1 : yy;
  }
  const o = (yy * w + xx) * 4;
  tmp[0] = data[o];
  tmp[1] = data[o + 1];
  tmp[2] = data[o + 2];
  tmp[3] = data[o + 3];
}
function accumulate(src, x, y, wrap, wgt, acc, tmp) {
  pxAt(src, x, y, wrap, tmp);
  const a = tmp[3] / 255 * wgt;
  acc[0] += tmp[0] * a;
  acc[1] += tmp[1] * a;
  acc[2] += tmp[2] * a;
  acc[3] += a;
  acc[4] += wgt;
}
function accumulateFlash(src, x, y, wgt, acc, tmp) {
  pxAt(src, x, y, false, tmp);
  const a = tmp[3] / 255 * wgt;
  acc[0] += tmp[0] * a;
  acc[1] += tmp[1] * a;
  acc[2] += tmp[2] * a;
  acc[3] += a;
}
function flushFlash(out, o, acc) {
  const a = acc[3];
  if (a <= 1e-4) return;
  out[o] = acc[0] / a;
  out[o + 1] = acc[1] / a;
  out[o + 2] = acc[2] / a;
  out[o + 3] = Math.min(1, a) * 255;
}
function flushAcc(out, o, acc) {
  const accA = acc[3];
  if (accA <= 1e-4) return;
  out[o] = acc[0] / accA;
  out[o + 1] = acc[1] / accA;
  out[o + 2] = acc[2] / accA;
  out[o + 3] = accA / acc[4] * 255;
}
function pathBlur(src, distance, angleDeg, curvatureDeg, taperPct, flash = "none") {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const n = 24;
  const base = angleDeg * Math.PI / 180;
  const curv = curvatureDeg * Math.PI / 180;
  const taper = clamp01(taperPct / 100);
  const acc = new Float32Array(5);
  const tmp = new Float32Array(4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      acc.fill(0);
      for (let i = 0; i < n; i += 1) {
        const t = i / (n - 1) - 0.5;
        let wgt = 1 - Math.abs(t) * 2 * taper;
        if (wgt <= 0) continue;
        if (flash !== "none") {
          const u = t + 0.5;
          const ramp = flash === "rear" ? 0.12 + 1.6 * u * u : 1.72 - 1.6 * u * u;
          wgt *= ramp;
          const ang2 = base + curv * t;
          const d2 = distance * t;
          accumulateFlash(src, x + Math.cos(ang2) * d2, y + Math.sin(ang2) * d2, wgt, acc, tmp);
          continue;
        }
        const ang = base + curv * t;
        const d = distance * t;
        accumulate(src, x + Math.cos(ang) * d, y + Math.sin(ang) * d, false, wgt, acc, tmp);
      }
      if (flash === "none") flushAcc(out.data, (y * w + x) * 4, acc);
      else flushFlash(out.data, (y * w + x) * 4, acc);
    }
  }
  return out;
}
function spinBlur(src, angleDeg, cxPct, cyPct) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const n = 36;
  const cx = (w - 1) * cxPct / 100;
  const cy = (h - 1) * cyPct / 100;
  const total = angleDeg * Math.PI / 180;
  const acc = new Float32Array(5);
  const tmp = new Float32Array(4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      acc.fill(0);
      const dx = x - cx;
      const dy = y - cy;
      for (let i = 0; i < n; i += 1) {
        const t = (i / (n - 1) - 0.5) * total;
        const cos = Math.cos(t);
        const sin = Math.sin(t);
        accumulate(src, cx + dx * cos - dy * sin, cy + dx * sin + dy * cos, false, 1, acc, tmp);
      }
      flushAcc(out.data, (y * w + x) * 4, acc);
    }
  }
  return out;
}
function lensBlur(src, radius, threshold, boost) {
  const { width: w, height: h, data } = src;
  const base = gaussianBlur(src, Math.max(0.4, radius));
  const hl = makeBuffer(w, h);
  const th = Math.min(254, Math.max(0, threshold));
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const lum = lumaAt(data, o);
      if (lum <= th) continue;
      const k2 = (lum - th) / (255 - th);
      const a = data[o + 3] / 255 * k2 * k2;
      hl.data[o] = data[o];
      hl.data[o + 1] = data[o + 1];
      hl.data[o + 2] = data[o + 2];
      hl.data[o + 3] = a * 255;
    }
  }
  let b = hl;
  for (let i = 0; i < 3; i += 1) b = boxBlur(b, Math.max(1, radius * 0.45));
  const k = boost / 100;
  const out = cloneBuffer(base);
  for (let i = 0; i < w * h * 4; i += 4) {
    const cov = b.data[i + 3] / 255 * k;
    if (cov <= 0) continue;
    for (let c = 0; c < 3; c += 1) {
      const v = out.data[i + c] + b.data[i + c] * cov;
      out.data[i + c] = v > 255 ? 255 : v;
    }
  }
  return out;
}
function inShape(shape, dx, dy, r) {
  if (shape === 2) return true;
  if (shape === 1) return Math.abs(dx) + Math.abs(dy) <= r;
  if (shape === 3) {
    const s3 = Math.sqrt(3) / 2;
    return Math.abs(dy) <= r * s3 && Math.abs(dx) * s3 + Math.abs(dy) * 0.5 <= r * s3;
  }
  return dx * dx + dy * dy <= r * r;
}
function shapeBlur(src, radius, iterations, shape) {
  const { width: w, height: h } = src;
  const r = Math.max(1, Math.round(radius));
  const offs = [];
  for (let dy = -r; dy <= r; dy += 1) {
    for (let dx = -r; dx <= r; dx += 1) {
      if (inShape(shape, dx, dy, r)) offs.push(dx, dy);
    }
  }
  const budget = w * h > 1e6 ? 40 : 96;
  const stride = Math.max(1, Math.ceil(offs.length / 2 / budget));
  const kern = [];
  for (let i = 0; i < offs.length; i += stride * 2) kern.push(offs[i], offs[i + 1]);
  let cur = cloneBuffer(src);
  const acc = new Float32Array(5);
  const tmp = new Float32Array(4);
  for (let it = 0; it < Math.max(1, Math.round(iterations)); it += 1) {
    const out = makeBuffer(w, h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        acc.fill(0);
        for (let i = 0; i < kern.length; i += 2) {
          accumulate(cur, x + kern[i], y + kern[i + 1], false, 1, acc, tmp);
        }
        flushAcc(out.data, (y * w + x) * 4, acc);
      }
    }
    cur = out;
  }
  return cur;
}
function smartBlur(src, radius, threshold, quality, mode) {
  const { width: w, height: h, data } = src;
  const out = makeBuffer(w, h);
  const r = Math.max(1, radius);
  const perRing = quality >= 2 ? 16 : quality >= 1 ? 12 : 8;
  const rings = quality >= 2 ? 3 : 2;
  const th = Math.max(1, threshold);
  const acc = new Float32Array(5);
  const tmp = new Float32Array(4);
  const ang355 = Math.PI * 2;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const l0 = lumaAt(data, o);
      acc.fill(0);
      accumulate(src, x, y, false, 1, acc, tmp);
      for (let ring = 1; ring <= rings; ring += 1) {
        const rad = r * ring / rings;
        for (let i = 0; i < perRing; i += 1) {
          const a = ang355 * i / perRing + ring * 0.31;
          const sx = x + Math.cos(a) * rad;
          const sy = y + Math.sin(a) * rad;
          const sxx = Math.min(w - 1, Math.max(0, Math.round(sx)));
          const syy = Math.min(h - 1, Math.max(0, Math.round(sy)));
          const so = (syy * w + sxx) * 4;
          const dl = Math.abs(lumaAt(data, so) - l0);
          let wgt = mode === 1 ? Math.exp(-(dl / th * (dl / th))) : dl <= th ? 1 : 0;
          if (wgt <= 1e-3) continue;
          if (wgt > 1) wgt = 1;
          accumulate(src, sx, sy, false, wgt, acc, tmp);
        }
      }
      flushAcc(out.data, o, acc);
    }
  }
  return out;
}
function colorHalftone(src, size) {
  const { width: w, height: h, data } = src;
  const out = makeBuffer(w, h);
  const period = Math.max(2, size);
  const scr = [
    { angle: 15 * Math.PI / 180, ink: 0 },
    { angle: 75 * Math.PI / 180, ink: 0 },
    { angle: 0, ink: 0 },
    { angle: 45 * Math.PI / 180, ink: 0 }
  ];
  const cos = scr.map((s) => Math.cos(s.angle));
  const sin = scr.map((s) => Math.sin(s.angle));
  const k = Math.PI / period;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const cInk = 1 - data[o] / 255;
      const mInk = 1 - data[o + 1] / 255;
      const yInk = 1 - data[o + 2] / 255;
      const kInk = Math.min(cInk, mInk, yInk);
      const denom = Math.max(1e-4, 1 - kInk);
      const levels = [(cInk - kInk) / denom, (mInk - kInk) / denom, (yInk - kInk) / denom, kInk];
      const dots = [0, 0, 0, 0];
      for (let i = 0; i < 4; i += 1) {
        const sx = x * cos[i] - y * sin[i];
        const sy = x * sin[i] + y * cos[i];
        const pattern = Math.sin(sx * k) * Math.sin(sy * k);
        if (pattern + 2 * levels[i] - 1 >= 0) dots[i] = 1;
      }
      const rr = Math.min(1, dots[0] + dots[3]);
      const gg = Math.min(1, dots[1] + dots[3]);
      const bb = Math.min(1, dots[2] + dots[3]);
      out.data[o] = (1 - rr) * 255;
      out.data[o + 1] = (1 - gg) * 255;
      out.data[o + 2] = (1 - bb) * 255;
      out.data[o + 3] = data[o + 3];
    }
  }
  return out;
}
function rgbToHsb(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = (g - b) / d % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  h *= 60;
  if (h < 0) h += 360;
  return [h, max === 0 ? 0 : d / max, max / 255];
}
function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r / 255) h = (g / 255 - b / 255) / d % 6;
  else if (max === g / 255) h = (b / 255 - r / 255) / d + 2;
  else h = (r / 255 - g / 255) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, s, l];
}
function hsbHsl(src, mode) {
  const { width: w, height: h, data } = src;
  const out = makeBuffer(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const triple = mode === 1 ? rgbToHsl(data[o], data[o + 1], data[o + 2]) : rgbToHsb(data[o], data[o + 1], data[o + 2]);
      out.data[o] = triple[0] / 360 * 255;
      out.data[o + 1] = triple[1] * 255;
      out.data[o + 2] = triple[2] * 255;
      out.data[o + 3] = data[o + 3];
    }
  }
  return out;
}

// src/engine/filters/glass.ts
var maps = /* @__PURE__ */ new Map();
var nextMapId = 1;
function registerTextureMap(data, width, height, name = "\u7F6E\u6362\u56FE") {
  const id = nextMapId;
  nextMapId += 1;
  maps.set(id, { data: new Uint8ClampedArray(data), width, height, name });
  return id;
}
function getTextureMap(id) {
  return maps.get(id);
}
function textureMapName(id) {
  return maps.get(id)?.name ?? null;
}
function clamp2(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
function hash2(x, y, seed) {
  let n = x * 374761393 + y * 668265263 + seed * 1442695041 | 0;
  n = Math.imul(n ^ n >>> 13, 1274126177);
  return ((n ^ n >>> 16) >>> 0) / 4294967295;
}
function smoothField(field, w, h, radius) {
  const r = Math.max(0, Math.round(radius));
  if (r === 0) return field;
  const tmp = new Float32Array(field.length);
  const out = new Float32Array(field.length);
  const win = r * 2 + 1;
  for (let y = 0; y < h; y += 1) {
    let sum = 0;
    for (let k = -r; k <= r; k += 1) sum += field[y * w + clamp2(k, 0, w - 1)];
    for (let x = 0; x < w; x += 1) {
      tmp[y * w + x] = sum / win;
      sum -= field[y * w + clamp2(x - r, 0, w - 1)];
      sum += field[y * w + clamp2(x + r + 1, 0, w - 1)];
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    for (let k = -r; k <= r; k += 1) sum += tmp[clamp2(k, 0, h - 1) * w + x];
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = sum / win;
      sum -= tmp[clamp2(y - r, 0, h - 1) * w + x];
      sum += tmp[clamp2(y + r + 1, 0, h - 1) * w + x];
    }
  }
  return out;
}
function glassField(w, h, kind, scale, mapId) {
  const out = new Float32Array(w * h);
  const z = 100 / Math.max(25, scale);
  if (kind === 0) {
    const cell = Math.max(4, Math.round(20 * z));
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const v = hash2(Math.floor(x * z / cell), Math.floor(y * z / cell), 11);
        out[y * w + x] = v * 2 - 1;
      }
    }
    return out;
  }
  if (kind === 1) {
    const period = Math.max(3, 11 * z);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const u = x * z / period;
        const v = y * z / period;
        const weave = Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
        const n = valueNoise(x * z / 5, y * z / 5, 23) - 0.5;
        out[y * w + x] = clamp2(weave * 0.85 + n * 0.3, -1, 1);
      }
    }
    return out;
  }
  if (kind === 2) {
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const a = valueNoise(x * z / 26, y * z / 26, 5);
        const b = valueNoise(x * z / 9, y * z / 9, 17);
        const c = valueNoise(x * z / 3, y * z / 3, 31);
        out[y * w + x] = clamp2((a - 0.5) * 1.2 + (b - 0.5) * 0.6 + (c - 0.5) * 0.25, -1, 1);
      }
    }
    return out;
  }
  if (kind === 3) {
    const cell = Math.max(5, Math.round(14 * z));
    for (let y = 0; y < h; y += 1) {
      const cy = Math.floor(y * z / cell);
      for (let x = 0; x < w; x += 1) {
        const cx = Math.floor(x * z / cell);
        const px = (cx + 0.25 + hash2(cx, cy, 41) * 0.5) * cell / z;
        const py = (cy + 0.25 + hash2(cx, cy, 43) * 0.5) * cell / z;
        const d = Math.hypot(x - px, y - py) / (cell / z / 2);
        out[y * w + x] = d >= 1 ? -1 : 1 - 2 * d * d;
      }
    }
    return out;
  }
  const map = getTextureMap(mapId);
  if (!map) return out;
  for (let y = 0; y < h; y += 1) {
    const my = clamp2(Math.floor(y / Math.max(1, h - 1) * (map.height - 1)), 0, map.height - 1);
    for (let x = 0; x < w; x += 1) {
      const mx = clamp2(Math.floor(x / Math.max(1, w - 1) * (map.width - 1)), 0, map.width - 1);
      const o = (my * map.width + mx) * 4;
      const luma2 = 0.299 * map.data[o] + 0.587 * map.data[o + 1] + 0.114 * map.data[o + 2];
      out[y * w + x] = clamp2((luma2 - 128) / 128, -1, 1);
    }
  }
  return out;
}
function warpByField(src, fx, fy, wrap) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const sx = x + fx[i];
      const sy = y + fy[i];
      const o = i * 4;
      if (wrap) {
        const wx = (Math.round(sx) % w + w) % w;
        const wy = (Math.round(sy) % h + h) % h;
        const from = (wy * w + wx) * 4;
        out.data[o] = src.data[from];
        out.data[o + 1] = src.data[from + 1];
        out.data[o + 2] = src.data[from + 2];
        out.data[o + 3] = src.data[from + 3];
      } else {
        sampleBilinear(src, sx, sy, out.data, o);
      }
    }
  }
  return out;
}
function glass(src, distortion, smoothness, texture, scale, invert, mapId) {
  const { width: w, height: h } = src;
  const field = glassField(w, h, texture, scale, mapId);
  const smooth = smoothField(field, w, h, (smoothness - 1) * 0.6);
  const sign = invert ? -1 : 1;
  const amount = clamp2(distortion, 0, 100) / 100 * Math.min(w, h) * 0.06;
  if (amount <= 0) return cloneBuffer(src);
  const fx = new Float32Array(w * h);
  const fy = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      fx[i] = sign * smooth[i] * amount;
      fy[i] = sign * smooth[w - 1 - x + y * w] * amount * 0.7;
    }
  }
  return warpByField(src, fx, fy, false);
}
function reedGlass(src, spacing, distortion, smoothness, direction, jitter) {
  const { width: w, height: h } = src;
  const period = Math.max(4, spacing);
  const amount = clamp2(distortion, 0, 100) / 100 * period * 0.55;
  const rough = clamp2(jitter, 0, 100) / 100;
  const fx = new Float32Array(w * h);
  const fy = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const pos = direction === 1 ? y : direction === 2 ? (x + y) * 0.7071 : x;
      const wave2 = Math.sin(pos / period * Math.PI * 2);
      const fine = valueNoise(x / 7, y / 7, 67) - 0.5;
      const v = wave2 + fine * rough;
      if (direction === 1) {
        fx[i] = fine * rough * amount * 0.3;
        fy[i] = v * amount;
      } else if (direction === 2) {
        fx[i] = v * amount * 0.7071;
        fy[i] = v * amount * 0.7071;
      } else {
        fx[i] = v * amount;
        fy[i] = fine * rough * amount * 0.3;
      }
    }
  }
  const gx = smoothField(fx, w, h, smoothness * 0.6);
  const gy = smoothField(fy, w, h, smoothness * 0.6);
  return warpByField(src, gx, gy, false);
}
function displaceWithMap(src, hAmount, vAmount, mode, edge, mapId, fit) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const map = getTextureMap(mapId);
  const wrap = edge === 1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let dx;
      let dy;
      if (map) {
        const mx = fit === 0 ? Math.min(map.width - 1, Math.floor(x / Math.max(1, w - 1) * (map.width - 1))) : x % map.width;
        const my = fit === 0 ? Math.min(map.height - 1, Math.floor(y / Math.max(1, h - 1) * (map.height - 1))) : y % map.height;
        const o2 = (my * map.width + mx) * 4;
        dx = (map.data[o2] - 128) / 255 * hAmount;
        dy = (map.data[o2 + 1] - 128) / 255 * vAmount;
      } else {
        const cell = 32;
        const m = mode === 1 ? valueNoise(x / 24, y / 24, 3) - 0.5 : mode === 2 ? Math.sin(
          Math.hypot(x / Math.max(1, w - 1) - 0.5, y / Math.max(1, h - 1) - 0.5) * Math.PI * 4
        ) * 0.5 : (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0 ? 0.5 : -0.5;
        dx = m * hAmount;
        dy = m * vAmount;
      }
      const sx = x + dx;
      const sy = y + dy;
      const o = (y * w + x) * 4;
      if (wrap) {
        const wx = (Math.round(sx) % w + w) % w;
        const wy = (Math.round(sy) % h + h) % h;
        const from = (wy * w + wx) * 4;
        out.data[o] = src.data[from];
        out.data[o + 1] = src.data[from + 1];
        out.data[o + 2] = src.data[from + 2];
        out.data[o + 3] = src.data[from + 3];
      } else {
        sampleBilinear(src, sx, sy, out.data, o);
      }
    }
  }
  return out;
}

// src/engine/filters/renderFx.ts
function blendPixel(d, o, r, g, b, a) {
  if (a <= 0) return;
  const ia = 1 - a;
  d[o] = r * a + d[o] * ia;
  d[o + 1] = g * a + d[o + 1] * ia;
  d[o + 2] = b * a + d[o + 2] * ia;
  d[o + 3] = a * 255 + d[o + 3] * ia;
}
function paintDisc(d, w, h, cx, cy, radius, rgb, soft) {
  const r = Math.max(0.5, radius);
  const x0 = Math.max(0, Math.floor(cx - r - soft));
  const x1 = Math.min(w - 1, Math.ceil(cx + r + soft));
  const y0 = Math.max(0, Math.floor(cy - r - soft));
  const y1 = Math.min(h - 1, Math.ceil(cy + r + soft));
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist > r + soft) continue;
      const edge = soft <= 0 ? 1 : Math.min(1, (r + soft - dist) / (soft * 2));
      blendPixel(d, (y * w + x) * 4, rgb[0], rgb[1], rgb[2], edge);
    }
  }
}
function paintLine(d, w, h, x0, y0, x1, y1, thick, rgb) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    paintDisc(d, w, h, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, thick / 2, rgb, thick > 3 ? 1.2 : 0.6);
  }
}
function lensFlare(src, xPct, yPct, brightness, type) {
  const { width: w, height: h } = src;
  const out = { data: new Uint8ClampedArray(src.data), width: w, height: h };
  const fx = (w - 1) * xPct / 100;
  const fy = (h - 1) * yPct / 100;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const unit = Math.max(1, Math.min(w, h) / 2);
  const k = brightness / 100;
  const ghosts = type === 1 ? [
    { t: 0.35, size: 0.1, tint: [120, 160, 255] },
    { t: 0.55, size: 0.06, tint: [255, 190, 120] },
    { t: 0.8, size: 0.14, tint: [160, 220, 255] }
  ] : type === 2 ? [
    { t: 0.45, size: 0.08, tint: [255, 200, 140] },
    { t: 0.62, size: 0.05, tint: [150, 190, 255] },
    { t: 0.72, size: 0.11, tint: [255, 240, 200] },
    { t: 0.9, size: 0.04, tint: [200, 160, 255] }
  ] : [
    { t: 0.4, size: 0.07, tint: [255, 210, 150] },
    { t: 0.6, size: 0.12, tint: [140, 180, 255] },
    { t: 0.85, size: 0.05, tint: [255, 170, 220] }
  ];
  const layer = new Uint8ClampedArray(w * h * 4);
  for (let i = 3; i < layer.length; i += 4) layer[i] = 255;
  paintDisc(layer, w, h, fx, fy, unit * 0.06, [255, 255, 255], unit * 0.12);
  paintDisc(layer, w, h, fx, fy, unit * 0.02 * k, [255, 255, 255], unit * 0.05);
  for (let i = -1; i <= 1; i += 2) {
    paintLine(layer, w, h, fx, fy, fx + i * unit * 0.9, fy + i * unit * 0.06, 3, [255, 250, 230]);
  }
  for (const g of ghosts) {
    const gx = fx + (cx - fx) * 2 * g.t;
    const gy = fy + (cy - fy) * 2 * g.t;
    paintDisc(layer, w, h, gx, gy, unit * g.size, g.tint, unit * g.size * 0.25);
  }
  paintDisc(layer, w, h, fx, fy, unit * 0.28, [200, 210, 255], unit * 0.02);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const a = layer[o + 3] / 255;
      if (a <= 0) continue;
      for (let c = 0; c < 3; c += 1) {
        const v = out.data[o + c] + layer[o + c] * a * k;
        out.data[o + c] = v > 255 ? 255 : v;
      }
    }
  }
  return out;
}
function tree(src, seed, spreadDeg, depth, leaves) {
  const { width: w, height: h } = src;
  const out = { data: new Uint8ClampedArray(src.data), width: w, height: h };
  const rand = rng(seed || 1);
  const bark = [92, 66, 48];
  const leafRgb = leaves === 1 ? [232, 170, 200] : leaves === 2 ? [244, 208, 96] : [74, 150, 72];
  const baseLen = Math.max(6, h * 0.18);
  const spread = spreadDeg * Math.PI / 180;
  const grow = (x, y, ang, len, thick, level) => {
    if (level > depth || len < 1.5 || thick < 0.4) return;
    const jitter = (rand() - 0.5) * spread * 0.5;
    const a = ang + jitter;
    const x1 = x + Math.cos(a) * len;
    const y1 = y + Math.sin(a) * len;
    paintLine(out.data, w, h, x, y, x1, y1, thick, bark);
    if (level === depth) {
      paintDisc(out.data, w, h, x1, y1, Math.max(1.5, len * 0.55), leafRgb, Math.max(1, len * 0.3));
    }
    grow(x1, y1, a - spread * (0.7 + rand() * 0.5), len * 0.74, thick * 0.66, level + 1);
    grow(x1, y1, a + spread * (0.7 + rand() * 0.5), len * 0.74, thick * 0.66, level + 1);
    if (rand() > 0.65) grow(x1, y1, a + (rand() - 0.5) * 0.4, len * 0.6, thick * 0.6, level + 1);
  };
  grow(w / 2, h * 0.98, -Math.PI / 2, baseLen, Math.max(2, h * 0.022), 1);
  return out;
}
function flame(src, seed, turbulence, brightness, mode) {
  const { width: w, height: h } = src;
  const out = { data: new Uint8ClampedArray(src.data), width: w, height: h };
  const k = brightness / 100;
  if (mode === 1) {
    const acc = new Float32Array(w * h);
    const counts = new Float32Array(w * h);
    let x = 0.1;
    let y = 0.1;
    const rand = rng(seed || 3);
    const iters = Math.min(4e5, Math.max(2e4, Math.round(w * h * 1.5)));
    for (let i = 0; i < iters; i += 1) {
      const r = rand();
      let nx;
      let ny;
      if (r < 0.34) {
        nx = Math.sin(x) + Math.cos(y);
        ny = Math.sin(y) - Math.cos(x);
      } else if (r < 0.67) {
        const rr = Math.hypot(x, y) || 1e-6;
        nx = x / rr * (Math.sin(rr * 2.1) + 0.6);
        ny = y / rr * (Math.cos(rr * 2.1) + 0.6);
      } else {
        nx = (x + y) * 0.7 - 0.2;
        ny = (y - x) * 0.7 + 0.3;
      }
      x = nx;
      y = ny;
      if (i < 200) continue;
      const px = Math.round((x + 3) / 6 * (w - 1));
      const py = Math.round((y + 3) / 6 * (h - 1));
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      acc[py * w + px] += 1;
      counts[py * w + px] += 1;
    }
    let maxV = 0;
    for (let i = 0; i < acc.length; i += 1) if (acc[i] > maxV) maxV = acc[i];
    if (maxV <= 0) return out;
    for (let y2 = 0; y2 < h; y2 += 1) {
      for (let x2 = 0; x2 < w; x2 += 1) {
        const i = y2 * w + x2;
        if (acc[i] <= 0) continue;
        const t = Math.pow(acc[i] / maxV, 0.4) * k;
        const o = i * 4;
        out.data[o] = Math.min(255, out.data[o] + 255 * t);
        out.data[o + 1] = Math.min(255, out.data[o + 1] + 210 * t * t);
        out.data[o + 2] = Math.min(255, out.data[o + 2] + 120 * t * t * t);
      }
    }
    return out;
  }
  const turb = turbulence / 100;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const u = x / Math.max(1, w - 1) - 0.5;
      const v = y / Math.max(1, h - 1);
      const wobble = (valueNoise(x / 26, y / 26 + v * 2, seed) - 0.5) * turb * (0.25 + v);
      const halfWidth = Math.max(0.01, 0.42 * (1 - v) ** 0.7 + 0.02);
      const d = Math.abs(u + wobble) / halfWidth;
      if (d >= 1) continue;
      const heat = Math.max(0, 1 - d) * Math.max(0, 1 - v * 0.55) * k;
      const o = (y * w + x) * 4;
      out.data[o] = Math.min(255, out.data[o] + 255 * heat);
      out.data[o + 1] = Math.min(255, out.data[o + 1] + 200 * heat ** 1.6);
      out.data[o + 2] = Math.min(255, out.data[o + 2] + 90 * heat ** 2.6);
    }
  }
  return out;
}
function pictureFrame(src, thickness, style) {
  const { width: w, height: h } = src;
  const out = { data: new Uint8ClampedArray(src.data), width: w, height: h };
  const t = Math.max(1, Math.round(thickness));
  const frame = style === 2 ? [42, 30, 22] : [58, 58, 62];
  const hi = [214, 206, 190];
  const lo = [18, 16, 14];
  const corner = style === 2 ? t * 1.6 : 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = Math.min(x, w - 1 - x);
      const dy = Math.min(y, h - 1 - y);
      let inside = dx < t || dy < t;
      if (corner > 0) {
        const rx = Math.min(x, w - 1 - x) - t;
        const ry = Math.min(y, h - 1 - y) - t;
        if (rx < 0 && ry < 0 && Math.hypot(rx, ry) > corner) inside = true;
      }
      if (!inside) continue;
      const edge = Math.min(dx, dy);
      const rgb = edge === 0 || edge === t - 1 ? x + y > w / 2 + h / 2 - t * 2 ? lo : hi : frame;
      blendPixel(out.data, (y * w + x) * 4, rgb[0], rgb[1], rgb[2], 1);
    }
  }
  if (style === 1) {
    for (let i = 0; i < w; i += 1) {
      blendPixel(out.data, (t * 2 * w + i) * 4, hi[0], hi[1], hi[2], 0.8);
      blendPixel(out.data, ((h - 1 - t * 2) * w + i) * 4, hi[0], hi[1], hi[2], 0.8);
    }
    for (let i = 0; i < h; i += 1) {
      blendPixel(out.data, (i * w + t * 2) * 4, hi[0], hi[1], hi[2], 0.8);
      blendPixel(out.data, (i * w + (w - 1 - t * 2)) * 4, hi[0], hi[1], hi[2], 0.8);
    }
  }
  return out;
}
function lightingEffects(src, angleDeg, elevationDeg, ambientPct, glossPct, materialPct, exposurePct) {
  const { width: w, height: h, data } = src;
  const out = { data: new Uint8ClampedArray(data), width: w, height: h };
  const az = angleDeg * Math.PI / 180;
  const el = Math.min(89, Math.max(1, elevationDeg)) * Math.PI / 180;
  const lx = Math.cos(el) * Math.cos(az);
  const ly = Math.cos(el) * Math.sin(az);
  const lz = Math.sin(el);
  const hx = lx;
  const hy = ly;
  const hz = lz + 1;
  const hl = Math.hypot(hx, hy, hz) || 1;
  const ambient = ambientPct / 100;
  const gloss = glossPct / 100;
  const material = materialPct / 100;
  const exposure = exposurePct / 100;
  const shininess = 4 + gloss * 60;
  const bump = 2 + gloss * 6;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) lum[i] = luma(data, i * 4) / 255;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const o = i * 4;
      const l = lum[Math.min(h - 1, y + 1) * w + x] - lum[Math.max(0, y - 1) * w + x];
      const r = lum[y * w + Math.min(w - 1, x + 1)] - lum[y * w + Math.max(0, x - 1)];
      const nx = -r * bump * 8;
      const ny = -l * bump * 8;
      const nl = Math.hypot(nx, ny, 1) || 1;
      const ux = nx / nl;
      const uy = ny / nl;
      const uz = 1 / nl;
      const diff = Math.max(0, ux * lx + uy * ly + uz * lz);
      const specDot = Math.max(0, (ux * hx + uy * hy + uz * hz) / hl);
      const spec = Math.pow(specDot, shininess) * gloss;
      const shade = ambient + (1 - ambient) * diff;
      for (let c = 0; c < 3; c += 1) {
        const metallic = material > 0.5 ? 1 : 0;
        const base = data[o + c] * shade * exposure;
        const tinted = data[o + c] / 255;
        const specColor = (metallic ? tinted : 1) * spec * 255;
        const v = base + specColor;
        out.data[o + c] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }
  return out;
}
function luma(d, o) {
  return 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
}

// src/engine/algos/lensDistortion.ts
function genericProfile(focal35mm) {
  const table = [
    [12, -0.16, 0.04, -0.6, 0.15],
    [16, -0.11, 0.025, -0.5, 0.12],
    [24, -0.06, 0.012, -0.38, 0.08],
    [35, -0.025, 4e-3, -0.28, 0.05],
    [50, 0, 0, -0.22, 0.04],
    [85, 0.012, 0, -0.16, 0.02],
    [200, 0.02, 0, -0.1, 0.01]
  ];
  const f2 = Math.min(table[table.length - 1][0], Math.max(table[0][0], focal35mm));
  let k = 0;
  while (k < table.length - 2 && f2 > table[k + 1][0]) k += 1;
  const a = table[k];
  const b = table[k + 1];
  const t = (Math.log(f2) - Math.log(a[0])) / (Math.log(b[0]) - Math.log(a[0]));
  const mix = (x, y) => x + (y - x) * t;
  return {
    name: `\u901A\u7528\u955C\u5934 ${Math.round(focal35mm)}mm`,
    k1: mix(a[1], b[1]),
    k2: mix(a[2], b[2]),
    p1: 0,
    p2: 0,
    vignette: [mix(a[3], b[3]), mix(a[4], b[4]), 0],
    caRed: 0,
    caBlue: 0
  };
}
function brownConrady(x, y, k1, k2, p1, p2) {
  const r2 = x * x + y * y;
  const radial = 1 + k1 * r2 + k2 * r2 * r2;
  const dx = 2 * p1 * x * y + p2 * (r2 + 2 * x * x);
  const dy = p1 * (r2 + 2 * y * y) + 2 * p2 * x * y;
  return [x * radial + dx, y * radial + dy];
}
function vignetteFalloff(profile, r) {
  const r2 = r * r;
  return Math.max(0.05, 1 + profile.vignette[0] * r2 + profile.vignette[1] * r2 * r2 + profile.vignette[2] * r2 ** 3);
}
function sample(src, x, y, out, o) {
  const { width: w, height: h, data } = src;
  const cx = Math.min(w - 1, Math.max(0, x));
  const cy = Math.min(h - 1, Math.max(0, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  for (let c = 0; c < 4; c += 1) {
    const p00 = data[(y0 * w + x0) * 4 + c];
    const p10 = data[(y0 * w + x1) * 4 + c];
    const p01 = data[(y1 * w + x0) * 4 + c];
    const p11 = data[(y1 * w + x1) * 4 + c];
    out[o + c] = (p00 * (1 - fx) + p10 * fx) * (1 - fy) + (p01 * (1 - fx) + p11 * fx) * fy;
  }
}
function applyLensProfile(src, profile, opts = {}) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const R = Math.max(1, Math.hypot(cx, cy));
  const k1 = profile.k1;
  const k2 = profile.k2 + (opts.k2 ?? 0);
  const p1 = profile.p1 + (opts.p1 ?? 0);
  const p2 = profile.p2 + (opts.p2 ?? 0);
  const ca = opts.ca ?? 0;
  const vig = (opts.vignette ?? 0) / 100;
  const mid = Math.min(0.98, Math.max(0.02, opts.midpoint ?? 50) / 100);
  const undoVig = opts.undoProfileVignette ?? true;
  const vk = opts.vertical ?? 0;
  const hk = opts.horizontal ?? 0;
  const hasPerspective = Math.abs(vk) > 1e-6 || Math.abs(hk) > 1e-6;
  const angle = (opts.angle ?? 0) * Math.PI / 180;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const invScale = 100 / Math.max(10, opts.scale ?? 100);
  const hasRotScale = Math.abs(angle) > 1e-9 || Math.abs(invScale - 1) > 1e-6;
  const hasCa = Math.abs(ca) > 0.01 || Math.abs(profile.caRed) > 1e-6 || Math.abs(profile.caBlue) > 1e-6;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let nx = (x - cx) / R;
      let ny = (y - cy) / R;
      const r = Math.hypot(nx, ny);
      if (hasRotScale) {
        const rx = (nx * cosA + ny * sinA) * invScale;
        const ry = (-nx * sinA + ny * cosA) * invScale;
        nx = rx;
        ny = ry;
      }
      if (hasPerspective) {
        const px = vk !== 0 ? nx * (1 + vk * ny) : nx;
        const py = hk !== 0 ? ny * (1 + hk * px) : ny;
        nx = px;
        ny = py;
      }
      const [mx, my] = brownConrady(nx, ny, k1, k2, p1, p2);
      const sx = cx + mx * R;
      const sy = cy + my * R;
      const o = (y * w + x) * 4;
      if (hasCa) {
        const cr = 1 + profile.caRed + (r > 1e-6 ? ca / (r * R) : 0);
        const cb = 1 + profile.caBlue - (r > 1e-6 ? ca / (r * R) : 0);
        sample(src, cx + mx * cr * R, cy + my * cr * R, out.data, o);
        const gm = new Uint8ClampedArray(4);
        sample(src, sx, sy, gm, 0);
        const bm = new Uint8ClampedArray(4);
        sample(src, cx + mx * cb * R, cy + my * cb * R, bm, 0);
        out.data[o + 1] = gm[1];
        out.data[o + 2] = bm[2];
        out.data[o + 3] = gm[3];
      } else {
        sample(src, sx, sy, out.data, o);
      }
      if (undoVig && r > 1e-6) {
        const gain = 1 / vignetteFalloff(profile, r);
        for (let c = 0; c < 3; c += 1) out.data[o + c] *= gain;
      }
      if (vig !== 0) {
        const t = Math.max(0, (r - mid) / Math.max(0.02, 1 - mid));
        const gain = 1 - vig * t * t;
        for (let c = 0; c < 3; c += 1) out.data[o + c] *= gain;
      }
    }
  }
  return out;
}

// src/engine/filters/lens.ts
function sampleChannel(src, x, y, ch) {
  const { width: w, height: h, data } = src;
  const cx = Math.min(w - 1, Math.max(0, x));
  const cy = Math.min(h - 1, Math.max(0, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const p00 = data[(y0 * w + x0) * 4 + ch];
  const p10 = data[(y0 * w + x1) * 4 + ch];
  const p01 = data[(y1 * w + x0) * 4 + ch];
  const p11 = data[(y1 * w + x1) * 4 + ch];
  return (p00 * (1 - fx) + p10 * fx) * (1 - fy) + (p01 * (1 - fx) + p11 * fx) * fy;
}
function sampleRgba(src, x, y, out, o) {
  for (let c = 0; c < 4; c += 1) out[o + c] = sampleChannel(src, x, y, c);
}
function lensCorrection(src, distortion, vertical, horizontal, ca, vignette, midpoint, opts = {}) {
  if ((opts.focal ?? 0) > 0) {
    const profile = genericProfile(opts.focal);
    profile.k1 += distortion / 100 * 0.5;
    return applyLensProfile(src, profile, {
      k2: opts.k2,
      p1: opts.p1,
      p2: opts.p2,
      ca,
      vignette,
      midpoint,
      vertical: vertical / 100 * 0.5,
      horizontal: horizontal / 100 * 0.5,
      angle: opts.angle,
      scale: opts.scale
    });
  }
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const R = Math.max(1, Math.hypot(cx, cy));
  const k = distortion / 100 * 0.5;
  const vk = vertical / 100 * 0.5;
  const hk = horizontal / 100 * 0.5;
  const caR = ca;
  const vig = vignette / 100;
  const mid = Math.min(0.98, Math.max(0.02, midpoint / 100));
  const hasCa = Math.abs(ca) > 0.01;
  const angle = (opts.angle ?? 0) * Math.PI / 180;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const invScale = 100 / Math.max(10, opts.scale ?? 100);
  const hasRotScale = Math.abs(angle) > 1e-9 || Math.abs(invScale - 1) > 1e-6;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let nx = (x - cx) / R;
      let ny = (y - cy) / R;
      if (hasRotScale) {
        const rx = (nx * cosA + ny * sinA) * invScale;
        const ry = (-nx * sinA + ny * cosA) * invScale;
        nx = rx;
        ny = ry;
      }
      if (vk !== 0) nx *= 1 + vk * ny;
      if (hk !== 0) ny *= 1 + hk * nx;
      if (k !== 0) {
        const r2 = nx * nx + ny * ny;
        const f2 = 1 + k * r2;
        nx *= f2;
        ny *= f2;
      }
      const sx = cx + nx * R;
      const sy = cy + ny * R;
      const o = (y * w + x) * 4;
      if (hasCa) {
        const rl = Math.hypot(nx, ny) || 1e-6;
        const kr = 1 + caR / (rl * R);
        const kb = 1 - caR / (rl * R);
        out.data[o] = sampleChannel(src, cx + nx * kr * R, cy + ny * kr * R, 0);
        out.data[o + 1] = sampleChannel(src, sx, sy, 1);
        out.data[o + 2] = sampleChannel(src, cx + nx * kb * R, cy + ny * kb * R, 2);
        out.data[o + 3] = sampleChannel(src, sx, sy, 3);
      } else {
        sampleRgba(src, sx, sy, out.data, o);
      }
      if (vig !== 0) {
        const rd = Math.hypot((x - cx) / R, (y - cy) / R);
        const t = Math.max(0, (rd - mid) / Math.max(0.02, 1 - mid));
        const gain = 1 - vig * t * t;
        for (let c = 0; c < 3; c += 1) {
          const v = out.data[o + c] * gain;
          out.data[o + c] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
      }
    }
  }
  return out;
}
function adaptiveWideAngle(src, strength, mode) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const R = Math.max(1, Math.hypot(cx, cy));
  const t = 0.35 + Math.min(100, Math.max(1, strength)) / 100 * 3;
  const at = Math.atan(t);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const nx = (x - cx) / R;
      const ny = (y - cy) / R;
      const r = Math.hypot(nx, ny);
      const o = (y * w + x) * 4;
      if (r < 1e-6) {
        sampleRgba(src, x, y, out.data, o);
        continue;
      }
      const rs = mode === 1 ? Math.tan(r * at) / t : Math.atan(r * t) / at;
      const f2 = rs / r;
      sampleRgba(src, cx + nx * f2 * R, cy + ny * f2 * R, out.data, o);
    }
  }
  return out;
}

// src/engine/filters/defs.ts
function filterParams(def) {
  const out = {};
  for (const p of def.params) out[p.id] = p.def;
  return out;
}
function filterDef(id) {
  return FILTER_DEFS.find((d) => d.id === id);
}
var BLUR_DEFS = [
  {
    id: "filter.blur.gaussianBlur",
    label: "\u9AD8\u65AF\u6A21\u7CCA",
    group: "blur",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 0.1, max: 250, step: 0.1, def: 4, dec: 1, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => gaussianBlur(b, p.radius)
  },
  {
    id: "filter.blur.blur",
    label: "\u6A21\u7CCA",
    group: "blur",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 1, max: 100, step: 1, def: 3, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => boxBlur(b, p.radius)
  },
  {
    id: "filter.blur.boxBlur",
    label: "\u65B9\u6846\u6A21\u7CCA",
    group: "blur",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 1, max: 250, step: 1, def: 8, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => boxBlur(b, p.radius)
  },
  {
    id: "filter.blur.blurMore",
    label: "\u8FDB\u4E00\u6B65\u6A21\u7CCA",
    group: "blur",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 1, max: 100, step: 1, def: 6, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => boxBlur(boxBlur(b, p.radius), p.radius)
  },
  {
    id: "filter.blur.motionBlur",
    label: "\u52A8\u611F\u6A21\u7CCA",
    group: "blur",
    params: [
      { id: "angle", label: "\u89D2\u5EA6", min: -90, max: 90, step: 1, def: 0, unit: "\xB0" },
      { id: "distance", label: "\u8DDD\u79BB", min: 1, max: 999, step: 1, def: 20, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => motionBlur(b, p.angle, p.distance)
  },
  {
    id: "filter.blur.radialBlur",
    label: "\u5F84\u5411\u6A21\u7CCA",
    group: "blur",
    params: [
      {
        id: "method",
        label: "\u65B9\u6CD5",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "\u65CB\u8F6C", value: 0 },
          { label: "\u7F29\u653E", value: 1 }
        ]
      },
      { id: "amount", label: "\u6570\u91CF", min: 1, max: 100, step: 1, def: 20, unit: "%" },
      { id: "quality", label: "\u54C1\u8D28\uFF08\u91C7\u6837\u6B65\u6570\uFF09", min: 2, max: 32, step: 1, def: 10 }
    ],
    apply: (b, p) => p.method === 1 ? radialZoom(b, p.amount, p.quality) : radialSpin(b, p.amount, p.quality)
  },
  {
    id: "filter.blur.surfaceBlur",
    label: "\u7279\u6B8A\u6A21\u7CCA\uFF08\u8868\u9762\uFF09",
    group: "blur",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 1, max: 100, step: 1, def: 5, unit: " \u50CF\u7D20" },
      { id: "threshold", label: "\u9608\u503C", min: 1, max: 255, step: 1, def: 24, unit: " \u8272\u9636" }
    ],
    apply: (b, p) => surfaceBlur(b, p.radius, p.threshold)
  }
];
var SHARPEN_DEFS = [
  {
    id: "filter.sharpen.sharpen",
    label: "\u9510\u5316",
    group: "sharpen",
    params: [],
    apply: (b) => convolve3x3(b, sharpenKernel(1))
  },
  {
    id: "filter.sharpen.sharpenMore",
    label: "\u8FDB\u4E00\u6B65\u9510\u5316",
    group: "sharpen",
    params: [],
    apply: (b) => convolve3x3(b, sharpenKernel(2))
  },
  {
    id: "filter.sharpen.sharpenEdges",
    label: "\u9510\u5316\u8FB9\u7F18",
    group: "sharpen",
    params: [
      { id: "strength", label: "\u5F3A\u5EA6", min: 1, max: 10, step: 1, def: 2 }
    ],
    apply: (b, p) => convolve3x3(b, sharpenKernel(p.strength))
  },
  {
    id: "filter.sharpen.unsharpMask",
    label: "USM \u9510\u5316",
    group: "sharpen",
    params: [
      { id: "amount", label: "\u6570\u91CF", min: 0, max: 500, step: 1, def: 100, unit: "%" },
      { id: "radius", label: "\u534A\u5F84", min: 0.1, max: 100, step: 0.1, def: 2, dec: 1, unit: " \u50CF\u7D20" },
      { id: "threshold", label: "\u9608\u503C", min: 0, max: 255, step: 1, def: 3, unit: " \u8272\u9636" }
    ],
    apply: (b, p) => unsharpMask(b, p.radius, p.amount, p.threshold)
  },
  {
    id: "filter.sharpen.smartSharpen",
    label: "\u667A\u80FD\u9510\u5316",
    group: "sharpen",
    params: [
      { id: "amount", label: "\u6570\u91CF", min: 0, max: 300, step: 1, def: 100, unit: "%" },
      { id: "radius", label: "\u534A\u5F84", min: 0.1, max: 50, step: 0.1, def: 1.5, dec: 1, unit: " \u50CF\u7D20" },
      { id: "threshold", label: "\u51CF\u5C11\u6742\u8272\uFF08\u9608\u503C\uFF09", min: 0, max: 100, step: 1, def: 12, unit: "%" }
    ],
    apply: (b, p) => {
      const denoised = reduceNoise(b, p.threshold * 0.5);
      return unsharpMask(denoised, p.radius, p.amount, 2);
    }
  }
];
var NOISE_DEFS = [
  {
    id: "filter.noise.addNoise",
    label: "\u6DFB\u52A0\u6742\u8272",
    group: "noise",
    params: [
      { id: "amount", label: "\u6570\u91CF", min: 0, max: 100, step: 1, def: 5, unit: "%" },
      {
        id: "monochrome",
        label: "\u5206\u5E03",
        min: 0,
        max: 1,
        step: 1,
        def: 1,
        choices: [
          { label: "\u5F69\u8272", value: 0 },
          { label: "\u5355\u8272", value: 1 }
        ]
      }
    ],
    apply: (b, p) => addNoise(b, p.amount, p.monochrome === 1)
  },
  {
    id: "filter.noise.despeckle",
    label: "\u53BB\u6591",
    group: "noise",
    params: [],
    apply: (b) => median(b, 1)
  },
  {
    id: "filter.noise.median",
    label: "\u4E2D\u95F4\u503C",
    group: "noise",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 1, max: 16, step: 1, def: 2, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => median(b, p.radius)
  },
  {
    id: "filter.noise.dustAndScratches",
    label: "\u8499\u5C18\u4E0E\u5212\u75D5",
    group: "noise",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 1, max: 16, step: 1, def: 2, unit: " \u50CF\u7D20" },
      { id: "threshold", label: "\u9608\u503C", min: 0, max: 128, step: 1, def: 20, unit: " \u8272\u9636" }
    ],
    apply: (b, p) => dustAndScratch(b, p.radius, p.threshold)
  },
  {
    id: "filter.noise.reduceNoise",
    label: "\u51CF\u5C11\u6742\u8272",
    group: "noise",
    params: [
      { id: "strength", label: "\u5F3A\u5EA6", min: 0, max: 100, step: 1, def: 50, unit: "%" }
    ],
    apply: (b, p) => reduceNoise(b, p.strength)
  }
];
var PIXELATE_DEFS = [
  {
    id: "filter.pixelate.mosaic",
    label: "\u5F69\u5757\u5316",
    group: "pixelate",
    params: [
      { id: "size", label: "\u5355\u5143\u683C\u5927\u5C0F", min: 2, max: 200, step: 1, def: 12, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => mosaic(b, p.size)
  },
  {
    id: "filter.pixelate.crystallize",
    label: "\u6676\u683C\u5316",
    group: "pixelate",
    params: [
      { id: "size", label: "\u5355\u5143\u683C\u5927\u5C0F", min: 2, max: 200, step: 1, def: 16, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => crystallize(b, p.size)
  },
  {
    id: "filter.pixelate.fragment",
    label: "\u788E\u7247",
    group: "pixelate",
    params: [
      { id: "offset", label: "\u504F\u79FB", min: 1, max: 20, step: 1, def: 4, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => fragment(b, p.offset)
  },
  {
    id: "filter.pixelate.mezzotint",
    label: "\u94DC\u7248\u96D5\u523B",
    group: "pixelate",
    params: [
      { id: "density", label: "\u5BC6\u5EA6", min: 1, max: 100, step: 1, def: 25, unit: "%" }
    ],
    apply: (b, p) => mezzotint(b, p.density)
  }
];
var DISTORT_DEFS = [
  {
    id: "filter.distort.twirl",
    label: "\u65CB\u8F6C\u626D\u66F2",
    group: "distort",
    params: [
      { id: "angle", label: "\u89D2\u5EA6", min: -999, max: 999, step: 1, def: 180, unit: "\xB0" },
      { id: "radius", label: "\u534A\u5F84", min: 1, max: 100, step: 1, def: 100, unit: "%" }
    ],
    apply: (b, p) => twirl(b, p.angle, p.radius)
  },
  {
    id: "filter.distort.wave",
    label: "\u6CE2\u6D6A",
    group: "distort",
    params: [
      { id: "amplitude", label: "\u6CE2\u5E45", min: 0, max: 100, step: 1, def: 8, unit: " \u50CF\u7D20" },
      { id: "wavelength", label: "\u6CE2\u957F", min: 2, max: 400, step: 1, def: 60, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => wave(b, p.amplitude, p.wavelength)
  },
  {
    id: "filter.distort.ripple",
    label: "\u6CE2\u7EB9",
    group: "distort",
    params: [
      { id: "amount", label: "\u6570\u91CF", min: 0, max: 200, step: 1, def: 40, unit: "%" },
      { id: "size", label: "\u6CE2\u7EB9\u95F4\u8DDD", min: 2, max: 400, step: 1, def: 48, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => ripple(b, p.amount, p.size)
  },
  {
    id: "filter.distort.pinch",
    label: "\u6324\u538B",
    group: "distort",
    params: [
      { id: "amount", label: "\u6570\u91CF", min: -100, max: 100, step: 1, def: 50, unit: "%" }
    ],
    apply: (b, p) => pinch(b, p.amount)
  },
  {
    id: "filter.distort.spherize",
    label: "\u7403\u9762\u5316",
    group: "distort",
    params: [
      { id: "amount", label: "\u6570\u91CF", min: -100, max: 100, step: 1, def: -50, unit: "%" }
    ],
    apply: (b, p) => pinch(b, p.amount)
  }
];
var STYLIZE_DEFS = [
  {
    id: "filter.stylize.findEdges",
    label: "\u67E5\u627E\u8FB9\u7F18",
    group: "stylize",
    params: [],
    apply: (b) => findEdges(b)
  },
  {
    id: "filter.stylize.emboss",
    label: "\u6D6E\u96D5\u6548\u679C",
    group: "stylize",
    params: [
      { id: "angle", label: "\u89D2\u5EA6", min: -180, max: 180, step: 1, def: 135, unit: "\xB0" },
      { id: "height", label: "\u9AD8\u5EA6", min: 1, max: 20, step: 1, def: 3, unit: " \u50CF\u7D20" },
      { id: "amount", label: "\u6570\u91CF", min: 1, max: 300, step: 1, def: 100, unit: "%" }
    ],
    apply: (b, p) => emboss(b, p.angle, p.height, p.amount)
  },
  {
    id: "filter.stylize.solarize",
    label: "\u66DD\u5149\u8FC7\u5EA6",
    group: "stylize",
    params: [],
    apply: (b) => solarize(b)
  },
  {
    id: "filter.stylize.wind",
    label: "\u98CE",
    group: "stylize",
    params: [
      { id: "strength", label: "\u5F3A\u5EA6", min: 1, max: 80, step: 1, def: 20, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => wind(b, p.strength)
  },
  {
    id: "filter.stylize.oilPaint",
    label: "\u6CB9\u753B",
    group: "stylize",
    params: [
      { id: "radius", label: "\u7B14\u89E6\u534A\u5F84", min: 1, max: 6, step: 1, def: 3, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => oilPaint(b, p.radius)
  }
];
var SKETCH_DEFS = [
  {
    id: "filter.sketch.halftone",
    label: "\u534A\u8C03\u56FE\u6848",
    group: "sketch",
    params: [
      { id: "size", label: "\u5355\u5143\u683C\u5927\u5C0F", min: 2, max: 64, step: 1, def: 8, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => halftone(b, p.size)
  }
];
var TEXTURE_DEFS = [
  {
    id: "filter.texture.grain",
    label: "\u9897\u7C92",
    group: "texture",
    params: [
      { id: "amount", label: "\u5F3A\u5EA6", min: 1, max: 100, step: 1, def: 12, unit: "%" }
    ],
    apply: (b, p) => grain(b, p.amount)
  },
  {
    id: "filter.texture.patchwork",
    label: "\u62FC\u7F00\u56FE",
    group: "texture",
    params: [
      { id: "size", label: "\u65B9\u5757\u5927\u5C0F", min: 2, max: 100, step: 1, def: 12, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => patchwork(b, p.size)
  }
];
var ARTISTIC_DEFS = [
  {
    id: "filter.artistic.watercolor",
    label: "\u6C34\u5F69",
    group: "artistic",
    params: [
      { id: "smoothing", label: "\u753B\u7B14\u7EC6\u8282", min: 1, max: 6, step: 1, def: 2, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => watercolor(b, p.smoothing)
  }
];
var BLUR_EXTRA_DEFS = [
  {
    id: "filter.blur.average",
    label: "\u5E73\u5747",
    group: "blur",
    params: [],
    apply: (b) => average(b)
  }
];
var OTHER_DEFS = [
  {
    id: "filter.other.highPass",
    label: "\u9AD8\u53CD\u5DEE\u4FDD\u7559",
    group: "other",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 0.1, max: 250, step: 0.1, def: 4, dec: 1, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => highPass(b, p.radius)
  },
  {
    id: "filter.other.maximum",
    label: "\u6700\u5927\u503C",
    group: "other",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 1, max: 10, step: 1, def: 1, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => maximum(b, p.radius)
  },
  {
    id: "filter.other.minimum",
    label: "\u6700\u5C0F\u503C",
    group: "other",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 1, max: 10, step: 1, def: 1, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => minimum(b, p.radius)
  },
  {
    id: "filter.other.offset",
    label: "\u4F4D\u79FB",
    group: "other",
    params: [
      { id: "dx", label: "\u6C34\u5E73", min: -500, max: 500, step: 1, def: 100, unit: " \u50CF\u7D20" },
      { id: "dy", label: "\u5782\u76F4", min: -500, max: 500, step: 1, def: 0, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => offset(b, p.dx, p.dy)
  },
  {
    id: "filter.other.custom",
    label: "\u81EA\u5B9A",
    group: "other",
    params: [
      { id: "k0", label: "\u6838 1", min: -20, max: 20, step: 1, def: 0 },
      { id: "k1", label: "\u6838 2", min: -20, max: 20, step: 1, def: 0 },
      { id: "k2", label: "\u6838 3", min: -20, max: 20, step: 1, def: 0 },
      { id: "k3", label: "\u6838 4", min: -20, max: 20, step: 1, def: 0 },
      { id: "k4", label: "\u6838 5\uFF08\u4E2D\u5FC3\uFF09", min: -20, max: 20, step: 1, def: 1 },
      { id: "k5", label: "\u6838 6", min: -20, max: 20, step: 1, def: 0 },
      { id: "k6", label: "\u6838 7", min: -20, max: 20, step: 1, def: 0 },
      { id: "k7", label: "\u6838 8", min: -20, max: 20, step: 1, def: 0 },
      { id: "k8", label: "\u6838 9", min: -20, max: 20, step: 1, def: 0 },
      { id: "divisor", label: "\u7F29\u653E", min: -50, max: 50, step: 1, def: 1 },
      { id: "bias", label: "\u4F4D\u79FB\u91CF", min: -255, max: 255, step: 1, def: 0 }
    ],
    apply: (b, p) => convolve3x3(
      b,
      [p.k0, p.k1, p.k2, p.k3, p.k4, p.k5, p.k6, p.k7, p.k8],
      p.divisor,
      p.bias
    )
  }
];
var PIXELATE_EXTRA_DEFS = [
  {
    id: "filter.pixelate.facet",
    label: "\u591A\u9762\u4F53",
    group: "pixelate",
    params: [
      { id: "threshold", label: "\u9608\u503C", min: 1, max: 50, step: 1, def: 10, unit: " \u8272\u9636" }
    ],
    apply: (b, p) => facet(b, p.threshold)
  },
  {
    id: "filter.pixelate.pointillize",
    label: "\u70B9\u72B6\u5316",
    group: "pixelate",
    params: [
      { id: "size", label: "\u5355\u5143\u683C\u5927\u5C0F", min: 2, max: 100, step: 1, def: 8, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => pointillize(b, p.size)
  }
];
var DISTORT_EXTRA_DEFS = [
  {
    id: "filter.distort.zigZag",
    label: "\u952F\u9F7F",
    group: "distort",
    params: [
      { id: "amount", label: "\u6570\u91CF", min: 1, max: 100, step: 1, def: 10, unit: " \u50CF\u7D20" },
      { id: "ridges", label: "\u8D77\u4F0F", min: 1, max: 20, step: 1, def: 5 }
    ],
    apply: (b, p) => zigZag(b, p.amount, p.ridges)
  },
  {
    id: "filter.distort.shear",
    label: "\u5207\u53D8",
    group: "distort",
    params: [
      { id: "amount", label: "\u6570\u91CF", min: 0, max: 200, step: 1, def: 20, unit: " \u50CF\u7D20" },
      { id: "phase", label: "\u76F8\u4F4D", min: -180, max: 180, step: 1, def: 0, unit: "\xB0" }
    ],
    apply: (b, p) => shear(b, p.amount, p.phase)
  },
  {
    id: "filter.distort.polarCoordinates",
    label: "\u6781\u5750\u6807",
    group: "distort",
    params: [
      {
        id: "mode",
        label: "\u65B9\u5F0F",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "\u77E9\u5F62\u5230\u6781\u5750\u6807", value: 0 },
          { label: "\u6781\u5750\u6807\u5230\u77E9\u5F62", value: 1 }
        ]
      }
    ],
    apply: (b, p) => polarCoordinates(b, p.mode)
  }
];
var STYLIZE_EXTRA_DEFS = [
  {
    id: "filter.stylize.diffuse",
    label: "\u6269\u6563",
    group: "stylize",
    params: [
      { id: "amount", label: "\u6570\u91CF", min: 1, max: 20, step: 1, def: 3, unit: " \u50CF\u7D20" },
      {
        id: "mode",
        label: "\u65B9\u5F0F",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "\u6B63\u5E38", value: 0 },
          { label: "\u53D8\u6697", value: 1 },
          { label: "\u53D8\u4EAE", value: 2 }
        ]
      }
    ],
    apply: (b, p) => diffuse(b, p.amount, p.mode)
  },
  {
    id: "filter.stylize.tiles",
    label: "\u62FC\u8D34",
    group: "stylize",
    params: [
      { id: "size", label: "\u62FC\u8D34\u5927\u5C0F", min: 2, max: 100, step: 1, def: 12, unit: " \u50CF\u7D20" },
      { id: "offset", label: "\u504F\u79FB", min: 0, max: 100, step: 1, def: 6, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => tiles(b, p.size, p.offset)
  },
  {
    id: "filter.stylize.traceContour",
    label: "\u7B49\u9AD8\u7EBF",
    group: "stylize",
    params: [
      { id: "level", label: "\u8272\u9636", min: 0, max: 255, step: 1, def: 128 }
    ],
    apply: (b, p) => traceContour(b, p.level)
  },
  {
    id: "filter.stylize.extrude",
    label: "\u51F8\u51FA",
    group: "stylize",
    params: [
      { id: "size", label: "\u5927\u5C0F", min: 2, max: 100, step: 1, def: 12, unit: " \u50CF\u7D20" },
      { id: "depth", label: "\u6DF1\u5EA6", min: 1, max: 50, step: 1, def: 8, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => extrude(b, p.size, p.depth)
  }
];
var LENS_DEFS = [
  {
    id: "filter.lensCorrection",
    label: "\u955C\u5934\u6821\u6B63",
    group: "distort",
    params: [
      { id: "distortion", label: "\u6876\u5F62/\u6795\u5F62\u7578\u53D8", min: -100, max: 100, step: 1, def: 0, unit: "%" },
      { id: "vertical", label: "\u5782\u76F4\u900F\u89C6", min: -100, max: 100, step: 1, def: 0, unit: "%" },
      { id: "horizontal", label: "\u6C34\u5E73\u900F\u89C6", min: -100, max: 100, step: 1, def: 0, unit: "%" },
      { id: "ca", label: "\u8272\u5DEE\u6821\u6B63", min: -20, max: 20, step: 1, def: 0, unit: " \u50CF\u7D20" },
      { id: "vignette", label: "\u6655\u5F71", min: -100, max: 100, step: 1, def: 0, unit: "%" },
      { id: "midpoint", label: "\u6655\u5F71\u4E2D\u70B9", min: 1, max: 98, step: 1, def: 50, unit: "%" },
      { id: "angle", label: "\u89D2\u5EA6", min: -180, max: 180, step: 0.5, def: 0, unit: "\xB0" },
      { id: "scale", label: "\u6BD4\u4F8B", min: 50, max: 200, step: 1, def: 100, unit: "%" },
      { id: "focal", label: "\u955C\u5934\u7126\u8DDD\uFF080=\u4E0D\u542F\u7528\u914D\u7F6E\u6587\u4EF6\uFF09", min: 0, max: 200, step: 1, def: 0, unit: "mm" },
      { id: "k2", label: "\u4E8C\u9636\u5F84\u5411\u7578\u53D8", min: -100, max: 100, step: 1, def: 0 },
      { id: "p1", label: "\u5207\u5411\u7578\u53D8 P1", min: -100, max: 100, step: 1, def: 0 },
      { id: "p2", label: "\u5207\u5411\u7578\u53D8 P2", min: -100, max: 100, step: 1, def: 0 }
    ],
    apply: (b, p) => lensCorrection(
      b,
      p.distortion ?? 0,
      p.vertical ?? 0,
      p.horizontal ?? 0,
      p.ca ?? 0,
      p.vignette ?? 0,
      p.midpoint ?? 50,
      {
        focal: p.focal ?? 0,
        k2: (p.k2 ?? 0) / 1e3,
        p1: (p.p1 ?? 0) / 1e4,
        p2: (p.p2 ?? 0) / 1e4,
        angle: p.angle ?? 0,
        scale: p.scale ?? 100
      }
    )
  },
  {
    id: "filter.adaptiveWideAngle",
    label: "\u81EA\u9002\u5E94\u5E7F\u89D2",
    group: "distort",
    params: [
      { id: "strength", label: "\u89C6\u91CE\u5F3A\u5EA6", min: 1, max: 100, step: 1, def: 45, unit: "%" },
      {
        id: "mode",
        label: "\u65B9\u5411",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "\u9C7C\u773C \u2192 \u76F4\u7EBF\uFF08\u53BB\u7578\u53D8\uFF09", value: 0 },
          { label: "\u76F4\u7EBF \u2192 \u9C7C\u773C\uFF08\u52A0\u7578\u53D8\uFF09", value: 1 }
        ]
      }
    ],
    apply: (b, p) => adaptiveWideAngle(b, p.strength, p.mode)
  }
];
var BLUR_GALLERY_DEFS = [
  {
    id: "filter.blurGallery.fieldBlur",
    label: "\u573A\u666F\u6A21\u7CCA",
    group: "blurGallery",
    params: [
      { id: "amount", label: "\u6A21\u7CCA", min: 0, max: 100, step: 1, def: 12, unit: " \u50CF\u7D20" },
      { id: "start", label: "\u8D77\u59CB\u7AEF\u4FDD\u7559", min: 0, max: 100, step: 1, def: 100, unit: "%" },
      {
        id: "dir",
        label: "\u6E10\u53D8\u65B9\u5411",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "\u5782\u76F4", value: 0 },
          { label: "\u6C34\u5E73", value: 1 }
        ]
      }
    ],
    apply: (b, p) => fieldBlur(b, p.amount, p.start, p.dir)
  },
  {
    id: "filter.blurGallery.irisBlur",
    label: "\u5149\u5708\u6A21\u7CCA",
    group: "blurGallery",
    params: [
      { id: "radius", label: "\u6A21\u7CCA", min: 0, max: 100, step: 1, def: 16, unit: " \u50CF\u7D20" },
      { id: "cx", label: "\u5706\u5FC3 X", min: 0, max: 100, step: 1, def: 50, unit: "%" },
      { id: "cy", label: "\u5706\u5FC3 Y", min: 0, max: 100, step: 1, def: 50, unit: "%" },
      { id: "iris", label: "\u6E05\u6670\u533A", min: 5, max: 100, step: 1, def: 30, unit: "%" },
      { id: "feather", label: "\u7FBD\u5316", min: 5, max: 200, step: 1, def: 60, unit: "%" }
    ],
    apply: (b, p) => irisBlur(b, p.radius, p.cx, p.cy, p.iris, p.feather)
  },
  {
    id: "filter.blurGallery.tiltShift",
    label: "\u79FB\u8F74\u6444\u5F71",
    group: "blurGallery",
    params: [
      { id: "radius", label: "\u6A21\u7CCA", min: 0, max: 100, step: 1, def: 18, unit: " \u50CF\u7D20" },
      { id: "center", label: "\u6E05\u6670\u4F4D\u7F6E", min: 0, max: 100, step: 1, def: 50, unit: "%" },
      { id: "keep", label: "\u6E05\u6670\u5E26\u9AD8\u5EA6", min: 0, max: 100, step: 1, def: 8, unit: "%" },
      { id: "feather", label: "\u8FC7\u6E21\u7FBD\u5316", min: 1, max: 100, step: 1, def: 40, unit: "%" }
    ],
    apply: (b, p) => tiltShift(b, p.radius, p.center, p.keep, p.feather)
  },
  {
    id: "filter.blurGallery.pathBlur",
    label: "\u8DEF\u5F84\u6A21\u7CCA",
    group: "blurGallery",
    params: [
      { id: "distance", label: "\u8DEF\u5F84\u957F\u5EA6", min: 0, max: 200, step: 1, def: 40, unit: " \u50CF\u7D20" },
      { id: "angle", label: "\u8D77\u59CB\u89D2\u5EA6", min: -180, max: 180, step: 1, def: 0, unit: "\xB0" },
      { id: "curvature", label: "\u5F2F\u66F2", min: -180, max: 180, step: 1, def: 30, unit: "\xB0" },
      { id: "taper", label: "\u4E24\u7AEF\u6E10\u9690", min: 0, max: 100, step: 1, def: 40, unit: "%" },
      {
        id: "flash",
        label: "\u95EA\u5149\u540C\u6B65",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "\u6807\u51C6", value: 0 },
          { label: "\u524D\u5E18\u540C\u6B65\u95EA\u5149", value: 1 },
          { label: "\u540E\u5E18\u540C\u6B65\u95EA\u5149", value: 2 }
        ]
      }
    ],
    apply: (b, p) => pathBlur(
      b,
      p.distance,
      p.angle,
      p.curvature,
      p.taper,
      p.flash === 1 ? "front" : p.flash === 2 ? "rear" : "none"
    )
  },
  {
    id: "filter.blurGallery.spinBlur",
    label: "\u65CB\u8F6C\u6A21\u7CCA",
    group: "blurGallery",
    params: [
      { id: "angle", label: "\u65CB\u8F6C\u91CF", min: 0, max: 360, step: 1, def: 20, unit: "\xB0" },
      { id: "cx", label: "\u4E2D\u5FC3 X", min: 0, max: 100, step: 1, def: 50, unit: "%" },
      { id: "cy", label: "\u4E2D\u5FC3 Y", min: 0, max: 100, step: 1, def: 50, unit: "%" }
    ],
    apply: (b, p) => spinBlur(b, p.angle, p.cx, p.cy)
  }
];
var BLUR_ADVANCED_DEFS = [
  {
    id: "filter.blur.lensBlur",
    label: "\u955C\u5934\u6A21\u7CCA",
    group: "blur",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 1, max: 100, step: 1, def: 18, unit: " \u50CF\u7D20" },
      { id: "threshold", label: "\u9AD8\u5149\u9608\u503C", min: 0, max: 254, step: 1, def: 200 },
      { id: "boost", label: "\u6563\u666F\u5F3A\u5EA6", min: 0, max: 200, step: 1, def: 80, unit: "%" }
    ],
    apply: (b, p) => lensBlur(b, p.radius, p.threshold, p.boost)
  },
  {
    id: "filter.blur.shapeBlur",
    label: "\u5F62\u72B6\u6A21\u7CCA",
    group: "blur",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 1, max: 40, step: 1, def: 6, unit: " \u50CF\u7D20" },
      { id: "iterations", label: "\u8FED\u4EE3", min: 1, max: 6, step: 1, def: 2 },
      {
        id: "shape",
        label: "\u5F62\u72B6",
        min: 0,
        max: 3,
        step: 1,
        def: 0,
        choices: [
          { label: "\u5706\u5F62", value: 0 },
          { label: "\u83F1\u5F62", value: 1 },
          { label: "\u65B9\u5F62", value: 2 },
          { label: "\u516D\u8FB9\u5F62", value: 3 }
        ]
      }
    ],
    apply: (b, p) => shapeBlur(b, p.radius, p.iterations, p.shape)
  },
  {
    id: "filter.blur.smartBlur",
    label: "\u667A\u80FD\u6A21\u7CCA",
    group: "blur",
    params: [
      { id: "radius", label: "\u534A\u5F84", min: 1, max: 50, step: 1, def: 8, unit: " \u50CF\u7D20" },
      { id: "threshold", label: "\u9608\u503C", min: 1, max: 255, step: 1, def: 30 },
      {
        id: "quality",
        label: "\u54C1\u8D28",
        min: 0,
        max: 2,
        step: 1,
        def: 1,
        choices: [
          { label: "\u4F4E", value: 0 },
          { label: "\u4E2D", value: 1 },
          { label: "\u9AD8", value: 2 }
        ]
      },
      {
        id: "mode",
        label: "\u6A21\u5F0F",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "\u6B63\u5E38", value: 0 },
          { label: "\u5E73\u6ED1\u8FC7\u6E21", value: 1 }
        ]
      }
    ],
    apply: (b, p) => smartBlur(b, p.radius, p.threshold, p.quality, p.mode)
  }
];
var DISTORT_ADVANCED_DEFS = [
  {
    id: "filter.distort.displace",
    label: "\u7F6E\u6362",
    group: "distort",
    params: [
      { id: "h", label: "\u6C34\u5E73\u6BD4\u4F8B", min: -200, max: 200, step: 1, def: 20, unit: " \u50CF\u7D20" },
      { id: "v", label: "\u5782\u76F4\u6BD4\u4F8B", min: -200, max: 200, step: 1, def: 20, unit: " \u50CF\u7D20" },
      {
        id: "fit",
        label: "\u7F6E\u6362\u56FE\u9002\u5E94\u65B9\u5F0F",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "\u4F38\u5C55\u4EE5\u9002\u5408", value: 0 },
          { label: "\u62FC\u8D34", value: 1 }
        ]
      },
      {
        id: "edge",
        label: "\u672A\u5B9A\u4E49\u533A\u57DF",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "\u91CD\u590D\u8FB9\u7F18\u50CF\u7D20", value: 0 },
          { label: "\u6298\u56DE", value: 1 }
        ]
      },
      { id: "mapId", label: "\u7F6E\u6362\u56FE", min: 0, max: 9999, step: 1, def: 0, file: true },
      {
        id: "mode",
        label: "\u7A0B\u5E8F\u7F6E\u6362\u56FE",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "\u68CB\u76D8\u683C", value: 0 },
          { label: "\u6E4D\u6D41", value: 1 },
          { label: "\u5F84\u5411", value: 2 }
        ]
      }
    ],
    apply: (b, p) => displaceWithMap(b, p.h, p.v, p.mode, p.edge, p.mapId, p.fit)
  },
  {
    id: "filter.distort.glass",
    label: "\u73BB\u7483",
    group: "distort",
    params: [
      { id: "distortion", label: "\u626D\u66F2\u5EA6", min: 0, max: 100, step: 1, def: 50 },
      { id: "smoothness", label: "\u5E73\u6ED1\u5EA6", min: 1, max: 20, step: 1, def: 5 },
      {
        id: "texture",
        label: "\u7EB9\u7406",
        min: 0,
        max: 4,
        step: 1,
        def: 2,
        choices: [
          { label: "\u5757", value: 0 },
          { label: "\u753B\u5E03", value: 1 },
          { label: "\u6BDB\u9762", value: 2 },
          { label: "\u5FAE\u6676\u4F53", value: 3 },
          { label: "\u8F7D\u5165\u7EB9\u7406", value: 4 }
        ]
      },
      { id: "scale", label: "\u7F29\u653E", min: 50, max: 200, step: 1, def: 100, unit: "%" },
      {
        id: "invert",
        label: "\u53CD\u76F8",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "\u5173\u95ED", value: 0 },
          { label: "\u53CD\u76F8\u7EB9\u7406", value: 1 }
        ]
      },
      { id: "mapId", label: "\u81EA\u5B9A\u7EB9\u7406\u56FE", min: 0, max: 9999, step: 1, def: 0, file: true }
    ],
    apply: (b, p) => glass(b, p.distortion, p.smoothness, p.texture, p.scale, p.invert, p.mapId)
  },
  {
    id: "filter.distort.reededGlass",
    label: "\u957F\u8679\u73BB\u7483",
    group: "distort",
    params: [
      { id: "spacing", label: "\u6761\u7EB9\u95F4\u8DDD", min: 4, max: 120, step: 1, def: 18, unit: " \u50CF\u7D20" },
      { id: "distortion", label: "\u6298\u5C04\u5F3A\u5EA6", min: 0, max: 100, step: 1, def: 65 },
      { id: "smoothness", label: "\u5E73\u6ED1\u5EA6", min: 1, max: 20, step: 1, def: 4 },
      {
        id: "direction",
        label: "\u6761\u7EB9\u65B9\u5411",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "\u7AD6\u76F4\u6761\u7EB9", value: 0 },
          { label: "\u6C34\u5E73\u6761\u7EB9", value: 1 },
          { label: "45\xB0 \u659C\u7EB9", value: 2 }
        ]
      },
      { id: "jitter", label: "\u78E8\u7802\u9897\u7C92", min: 0, max: 100, step: 1, def: 20 }
    ],
    apply: (b, p) => reedGlass(b, p.spacing, p.distortion, p.smoothness, p.direction, p.jitter)
  }
];
var PIXELATE_ADVANCED_DEFS = [
  {
    id: "filter.pixelate.colorHalftone",
    label: "\u5F69\u8272\u534A\u8C03",
    group: "pixelate",
    params: [
      { id: "size", label: "\u7F51\u70B9\u5927\u5C0F", min: 2, max: 40, step: 1, def: 6, unit: " \u50CF\u7D20" }
    ],
    apply: (b, p) => colorHalftone(b, p.size)
  }
];
var OTHER_ADVANCED_DEFS = [
  {
    id: "filter.other.hsbHsl",
    label: "HSB/HSL",
    group: "other",
    params: [
      {
        id: "mode",
        label: "\u8272\u5F69\u6A21\u578B",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "HSB\uFF08\u8272\u76F8/\u9971\u548C\u5EA6/\u660E\u5EA6\uFF09", value: 0 },
          { label: "HSL\uFF08\u8272\u76F8/\u9971\u548C\u5EA6/\u4EAE\u5EA6\uFF09", value: 1 }
        ]
      }
    ],
    apply: (b, p) => hsbHsl(b, p.mode)
  }
];
var RENDER_DEFS = [
  {
    id: "filter.render.clouds",
    label: "\u4E91\u5F69",
    group: "render",
    params: [
      { id: "scale", label: "\u7F29\u653E", min: 1, max: 20, step: 1, def: 4 }
    ],
    apply: (b, p) => clouds(b, p.scale)
  },
  {
    id: "filter.render.differenceClouds",
    label: "\u5206\u5C42\u4E91\u5F69",
    group: "render",
    params: [
      { id: "scale", label: "\u7F29\u653E", min: 1, max: 20, step: 1, def: 4 }
    ],
    apply: (b, p) => differenceClouds(b, p.scale)
  },
  {
    id: "filter.render.lensFlare",
    label: "\u955C\u5934\u5149\u6655",
    group: "render",
    params: [
      { id: "x", label: "\u5149\u5FC3 X", min: 0, max: 100, step: 1, def: 30, unit: "%" },
      { id: "y", label: "\u5149\u5FC3 Y", min: 0, max: 100, step: 1, def: 28, unit: "%" },
      { id: "brightness", label: "\u4EAE\u5EA6", min: 10, max: 300, step: 1, def: 100, unit: "%" },
      {
        id: "type",
        label: "\u955C\u5934\u7C7B\u578B",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "50-300 \u6BEB\u7C73\u53D8\u7126", value: 0 },
          { label: "35 \u6BEB\u7C73\u5B9A\u7126", value: 1 },
          { label: "105 \u6BEB\u7C73\u5B9A\u7126", value: 2 }
        ]
      }
    ],
    apply: (b, p) => lensFlare(b, p.x, p.y, p.brightness, p.type)
  },
  {
    id: "filter.render.tree",
    label: "\u6811",
    group: "render",
    params: [
      { id: "seed", label: "\u968F\u673A\u79CD\u5B50", min: 1, max: 999, step: 1, def: 42 },
      { id: "spread", label: "\u679D\u5E72\u5F20\u5F00", min: 5, max: 80, step: 1, def: 28, unit: "\xB0" },
      { id: "depth", label: "\u5206\u53C9\u5C42\u6570", min: 2, max: 10, step: 1, def: 7 },
      {
        id: "leaves",
        label: "\u53F6\u8272\u65B9\u6848",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "\u7EFF\u53F6", value: 0 },
          { label: "\u6A31\u82B1", value: 1 },
          { label: "\u79CB\u53F6", value: 2 }
        ]
      }
    ],
    apply: (b, p) => tree(b, p.seed, p.spread, p.depth, p.leaves)
  },
  {
    id: "filter.render.flame",
    label: "\u706B\u7130",
    group: "render",
    params: [
      { id: "seed", label: "\u968F\u673A\u79CD\u5B50", min: 1, max: 999, step: 1, def: 7 },
      { id: "turbulence", label: "\u6270\u52A8", min: 0, max: 100, step: 1, def: 45, unit: "%" },
      { id: "brightness", label: "\u4EAE\u5EA6", min: 10, max: 200, step: 1, def: 100, unit: "%" },
      {
        id: "mode",
        label: "\u7C7B\u578B",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "\u81EA\u7136\u706B\u7130", value: 0 },
          { label: "\u5206\u5F62\u706B\u7130", value: 1 }
        ]
      }
    ],
    apply: (b, p) => flame(b, p.seed, p.turbulence, p.brightness, p.mode)
  },
  {
    id: "filter.render.pictureFrame",
    label: "\u753B\u6846",
    group: "render",
    params: [
      { id: "thickness", label: "\u8FB9\u6846\u5BBD\u5EA6", min: 1, max: 80, step: 1, def: 12, unit: " \u50CF\u7D20" },
      {
        id: "style",
        label: "\u6837\u5F0F",
        min: 0,
        max: 2,
        step: 1,
        def: 0,
        choices: [
          { label: "\u7B80\u7EA6", value: 0 },
          { label: "\u53CC\u7EBF", value: 1 },
          { label: "\u5706\u89D2\u659C\u9762", value: 2 }
        ]
      }
    ],
    apply: (b, p) => pictureFrame(b, p.thickness, p.style)
  },
  {
    id: "filter.render.lightingEffects",
    label: "\u5149\u7167\u6548\u679C",
    group: "render",
    params: [
      { id: "angle", label: "\u5149\u7167\u89D2\u5EA6", min: -180, max: 180, step: 1, def: -45, unit: "\xB0" },
      { id: "elevation", label: "\u4EF0\u89D2", min: 1, max: 89, step: 1, def: 45, unit: "\xB0" },
      { id: "ambient", label: "\u73AF\u5883\u5149", min: 0, max: 100, step: 1, def: 30, unit: "%" },
      { id: "gloss", label: "\u5149\u6CFD", min: 0, max: 100, step: 1, def: 50, unit: "%" },
      { id: "material", label: "\u5851\u6599\u6548\u679C", min: 0, max: 100, step: 1, def: 60, unit: "%" },
      { id: "exposure", label: "\u66DD\u5149\u5EA6", min: 0, max: 200, step: 1, def: 100, unit: "%" }
    ],
    apply: (b, p) => lightingEffects(b, p.angle, p.elevation, p.ambient, p.gloss, p.material, p.exposure)
  },
  {
    id: "filter.render.fibers",
    label: "\u7EA4\u7EF4",
    group: "render",
    params: [
      { id: "strength", label: "\u5F3A\u5EA6", min: 1, max: 100, step: 1, def: 30, unit: "%" },
      { id: "variance", label: "\u5DEE\u5F02", min: 0, max: 50, step: 1, def: 10 }
    ],
    apply: (b, p) => fibers(b, p.strength, p.variance)
  }
];
var VIDEO_DEFS = [
  {
    id: "filter.video.ntscColors",
    label: "NTSC \u989C\u8272",
    group: "video",
    params: [],
    apply: (b) => ntscColors(b)
  },
  {
    id: "filter.video.deInterlace",
    label: "\u9010\u884C",
    group: "video",
    params: [
      {
        id: "field",
        label: "\u6D88\u9664",
        min: 0,
        max: 1,
        step: 1,
        def: 0,
        choices: [
          { label: "\u5076\u6570\u884C", value: 0 },
          { label: "\u5947\u6570\u884C", value: 1 }
        ]
      }
    ],
    apply: (b, p) => deInterlace(b, p.field)
  }
];
var FILTER_DEFS = [
  ...BLUR_DEFS,
  ...BLUR_EXTRA_DEFS,
  ...BLUR_ADVANCED_DEFS,
  ...BLUR_GALLERY_DEFS,
  ...SHARPEN_DEFS,
  ...NOISE_DEFS,
  ...PIXELATE_DEFS,
  ...PIXELATE_EXTRA_DEFS,
  ...PIXELATE_ADVANCED_DEFS,
  ...DISTORT_DEFS,
  ...DISTORT_EXTRA_DEFS,
  ...DISTORT_ADVANCED_DEFS,
  ...LENS_DEFS,
  ...STYLIZE_DEFS,
  ...STYLIZE_EXTRA_DEFS,
  ...SKETCH_DEFS,
  ...TEXTURE_DEFS,
  ...ARTISTIC_DEFS,
  ...OTHER_DEFS,
  ...OTHER_ADVANCED_DEFS,
  ...RENDER_DEFS,
  ...VIDEO_DEFS
];

// src/engine/algos/quantize.ts
var clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
function rgbToLab(r, g, b) {
  const rl = srgbToLinear(r);
  const gl = srgbToLinear(g);
  const bl = srgbToLinear(b);
  const x = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  const y = 0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl;
  const z = (0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl) / 1.08883;
  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function labToRgb(l, a, b) {
  const fy = (l + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const x = labFInv(fx) * 0.95047;
  const y = labFInv(fy);
  const z = labFInv(fz) * 1.08883;
  return [
    clamp255(linearToSrgb(3.2404542 * x - 1.5371385 * y - 0.4985314 * z)),
    clamp255(linearToSrgb(-0.969266 * x + 1.8760108 * y + 0.041556 * z)),
    clamp255(linearToSrgb(0.0556434 * x - 0.2040259 * y + 1.0572252 * z))
  ];
}
function srgbToLinear(v) {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function linearToSrgb(v) {
  const c = Math.max(0, Math.min(1, v));
  return (c <= 31308e-7 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255;
}
function labF(t) {
  return t > 8856e-6 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}
function labFInv(t) {
  const c = t ** 3;
  return c > 8856e-6 ? c : (t - 16 / 116) / 7.787;
}
function weightedCut(samples, n) {
  let boxes = [samples];
  while (boxes.length < n) {
    let best = -1;
    let bestRange = 0;
    for (let i = 0; i < boxes.length; i += 1) {
      const box2 = boxes[i];
      if (box2.length < 2) continue;
      let range = 0;
      for (let d = 0; d < 3; d += 1) {
        let lo = Infinity;
        let hi = -Infinity;
        for (const s of box2) {
          if (s.v[d] < lo) lo = s.v[d];
          if (s.v[d] > hi) hi = s.v[d];
        }
        range = Math.max(range, hi - lo);
      }
      if (range > bestRange) {
        bestRange = range;
        best = i;
      }
    }
    if (best < 0 || bestRange <= 1e-9) break;
    const box = boxes[best];
    let dim = 0;
    let widest = -Infinity;
    for (let d = 0; d < 3; d += 1) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const s of box) {
        if (s.v[d] < lo) lo = s.v[d];
        if (s.v[d] > hi) hi = s.v[d];
      }
      if (hi - lo > widest) {
        widest = hi - lo;
        dim = d;
      }
    }
    box.sort((a, b) => a.v[dim] - b.v[dim]);
    let total = 0;
    for (const s of box) total += s.weight;
    let acc = 0;
    let cut = 0;
    for (; cut < box.length - 1; cut += 1) {
      acc += box[cut].weight;
      if (acc >= total / 2) break;
    }
    const left = box.slice(0, cut + 1);
    const right = box.slice(cut + 1);
    boxes = boxes.filter((_, i) => i !== best);
    if (left.length) boxes.push(left);
    if (right.length) boxes.push(right);
  }
  return boxes;
}
function centroid(box) {
  let w = 0;
  const v = [0, 0, 0];
  for (const s of box) {
    w += s.weight;
    v[0] += s.v[0] * s.weight;
    v[1] += s.v[1] * s.weight;
    v[2] += s.v[2] * s.weight;
  }
  const d = Math.max(1e-9, w);
  return [v[0] / d, v[1] / d, v[2] / d];
}
function kmeans(samples, centers, iters = 3) {
  for (let iter = 0; iter < iters; iter += 1) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const s of samples) {
      let best = 0;
      let bd = Infinity;
      for (let i = 0; i < centers.length; i += 1) {
        const c = centers[i];
        const d = (c[0] - s.v[0]) ** 2 + (c[1] - s.v[1]) ** 2 + (c[2] - s.v[2]) ** 2;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      const acc = sums[best];
      acc[0] += s.v[0] * s.weight;
      acc[1] += s.v[1] * s.weight;
      acc[2] += s.v[2] * s.weight;
      acc[3] += s.weight;
    }
    for (let i = 0; i < centers.length; i += 1) {
      const acc = sums[i];
      if (acc[3] <= 0) continue;
      centers[i] = [acc[0] / acc[3], acc[1] / acc[3], acc[2] / acc[3]];
    }
  }
}
function samplePixels(src, limit = 2e4) {
  const { width: w, height: h, data } = src;
  const step = Math.max(1, Math.floor(Math.sqrt(w * h / limit)));
  const out = [];
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const p = y * w + x;
      if (data[p * 4 + 3] >= 8) out.push(p);
    }
  }
  return out;
}
var WEB_LEVELS = [0, 51, 102, 153, 204, 255];
function webSafePalette(colors = 216) {
  const all = [];
  for (const r of WEB_LEVELS) for (const g of WEB_LEVELS) for (const b of WEB_LEVELS) all.push([r, g, b]);
  const n = Math.max(1, Math.min(all.length, Math.round(colors)));
  if (n === all.length) return all;
  return Array.from({ length: n }, (_, i) => all[Math.round(i * (all.length - 1) / (n - 1))]);
}
function uniformPalette(colors) {
  const n = Math.max(1, Math.min(256, Math.round(colors)));
  const side = Math.max(1, Math.round(Math.cbrt(n)));
  const out = [];
  for (let r = 0; r < side && out.length < n; r += 1) {
    for (let g = 0; g < side && out.length < n; g += 1) {
      for (let b = 0; b < side && out.length < n; b += 1) {
        out.push([
          Math.round(r * 255 / Math.max(1, side - 1)),
          Math.round(g * 255 / Math.max(1, side - 1)),
          Math.round(b * 255 / Math.max(1, side - 1))
        ]);
      }
    }
  }
  return out;
}
function dedupe(palette) {
  const seen = /* @__PURE__ */ new Set();
  return palette.filter((p) => {
    const k = `${p[0]},${p[1]},${p[2]}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
function buildPalette(src, kind, colors, forced = []) {
  const n = Math.max(1, Math.min(256, Math.round(colors)));
  const data = src.data;
  const picked = samplePixels(src);
  let palette;
  if (kind === "web") {
    palette = webSafePalette(n);
  } else if (kind === "uniform") {
    palette = uniformPalette(n);
  } else if (kind === "exact" || picked.length <= n) {
    const counts = /* @__PURE__ */ new Map();
    for (const p of picked) {
      const i = p * 4;
      const c = [data[i], data[i + 1], data[i + 2]];
      const k = `${c[0]},${c[1]},${c[2]}`;
      const prev = counts.get(k);
      if (prev) prev.count += 1;
      else counts.set(k, { c, count: 1 });
    }
    palette = [...counts.values()].sort((a, b) => b.count - a.count).slice(0, n).map((e) => e.c);
  } else if (kind === "adaptive") {
    const hist = /* @__PURE__ */ new Map();
    for (const p of picked) {
      const i = p * 4;
      const r = data[i] >> 3;
      const g = data[i + 1] >> 3;
      const b = data[i + 2] >> 3;
      const key = r << 10 | g << 5 | b;
      const prev = hist.get(key);
      if (prev) prev.weight += 1;
      else hist.set(key, { c: [r * 8 + 4, g * 8 + 4, b * 8 + 4], weight: 1 });
    }
    const samples = [...hist.values()].map((e) => ({ v: e.c, weight: e.weight }));
    const centers = weightedCut(samples, n).map(centroid);
    kmeans(samples, centers);
    palette = centers.map((c) => [clamp255(c[0]), clamp255(c[1]), clamp255(c[2])]);
  } else {
    const samples = picked.map((p) => {
      const i = p * 4;
      return { v: rgbToLab(data[i], data[i + 1], data[i + 2]), weight: 1 };
    });
    const centers = weightedCut(samples, n).map(centroid);
    kmeans(samples, centers);
    palette = centers.map((c) => labToRgb(c[0], c[1], c[2]));
    if (kind === "selective") {
      palette = palette.map((c) => {
        let best = c;
        let bd = 26 * 26;
        for (const web of WEB_LEVELS) {
          for (const wg of WEB_LEVELS) {
            for (const wb of WEB_LEVELS) {
              const d = (web - c[0]) ** 2 + (wg - c[1]) ** 2 + (wb - c[2]) ** 2;
              if (d < bd) {
                bd = d;
                best = [web, wg, wb];
              }
            }
          }
        }
        return best;
      });
    }
  }
  const out = dedupe([...forced, ...palette]).slice(0, n);
  return out.length ? out : [[0, 0, 0]];
}
var BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5]
];
function nearestIndex(palette, r, g, b) {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < palette.length; i += 1) {
    const p = palette[i];
    const dr = p[0] - r;
    const dg = p[1] - g;
    const db = p[2] - b;
    const d = 0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}
function noiseAt(p, seed) {
  let x = (p ^ seed) >>> 0;
  x = x + 1831565813 >>> 0;
  x = Math.imul(x ^ x >>> 15, x | 1);
  x ^= x + Math.imul(x ^ x >>> 7, x | 61);
  return ((x ^ x >>> 14) >>> 0) / 4294967296;
}
function quantizeRgba(src, palette, opts = {}) {
  if (!palette.length) throw new Error("quantizeRgba: empty palette");
  const { width: w, height: h, data } = src;
  const dither = opts.dither ?? "none";
  const amount = Math.max(0, Math.min(100, opts.amount ?? 100)) / 100;
  const transparentIndex = Math.max(0, Math.min(255, opts.transparentIndex ?? 0));
  const seed = opts.seed ?? 12345;
  const out = {
    data: new Uint8ClampedArray(w * h * 4),
    width: w,
    height: h
  };
  const indices = new Uint8Array(w * h);
  const work = new Float32Array(w * h * 3);
  for (let p = 0; p < w * h; p += 1) {
    const i = p * 4;
    work[p * 3] = data[i];
    work[p * 3 + 1] = data[i + 1];
    work[p * 3 + 2] = data[i + 2];
  }
  const spread = (p, x, y, k, er, eg, eb) => {
    const nx = x + (p === 0 ? 1 : p === 1 ? -1 : p === 2 ? 0 : 1);
    const ny = y + (p === 0 ? 0 : 1);
    if (nx < 0 || nx >= w || ny < 0 || ny >= h) return;
    const q = ny * w + nx;
    work[q * 3] += er * k * amount;
    work[q * 3 + 1] += eg * k * amount;
    work[q * 3 + 2] += eb * k * amount;
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = y * w + x;
      const o = p * 4;
      if (data[o + 3] < 8) {
        indices[p] = transparentIndex;
        out.data[o + 3] = data[o + 3];
        continue;
      }
      let r = work[p * 3];
      let g = work[p * 3 + 1];
      let b = work[p * 3 + 2];
      if (dither === "pattern") {
        const t = (BAYER4[y & 3][x & 3] + 0.5) / 16 - 0.5;
        r += t * 64 * amount;
        g += t * 64 * amount;
        b += t * 64 * amount;
      } else if (dither === "noise") {
        const t = noiseAt(p, seed) - 0.5;
        r += t * 64 * amount;
        g += t * 64 * amount;
        b += t * 64 * amount;
      }
      const idx = nearestIndex(palette, r, g, b);
      const c = palette[idx];
      indices[p] = idx;
      out.data[o] = c[0];
      out.data[o + 1] = c[1];
      out.data[o + 2] = c[2];
      out.data[o + 3] = data[o + 3];
      if (dither !== "diffusion") continue;
      const er = r - c[0];
      const eg = g - c[1];
      const eb = b - c[2];
      spread(0, x, y, 7 / 16, er, eg, eb);
      spread(1, x, y, 3 / 16, er, eg, eb);
      spread(2, x, y, 5 / 16, er, eg, eb);
      spread(3, x, y, 1 / 16, er, eg, eb);
    }
  }
  return { buf: out, indices };
}

// src/core/colorMode.ts
var clamp2552 = (v) => v < 0 ? 0 : v > 255 ? 255 : v;
function toBitmap(src, threshold, halftoneCell = 0) {
  const { width: w, height: h, data } = src;
  const out = makeBuffer(w, h);
  const th = Math.min(255, Math.max(0, threshold));
  const cell = Math.max(0, Math.round(halftoneCell));
  const k = Math.PI / Math.max(2, cell);
  const cos = Math.cos(Math.PI / 4);
  const sin = Math.sin(Math.PI / 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const lum = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
      let on;
      if (cell === 0) {
        on = lum > th;
      } else {
        const sx = x * cos - y * sin;
        const sy = x * sin + y * cos;
        const pattern = Math.sin(sx * k) * Math.sin(sy * k);
        on = pattern + 2 * (lum / 255) - 1 > 0;
      }
      const v = on ? 255 : 0;
      out.data[o] = v;
      out.data[o + 1] = v;
      out.data[o + 2] = v;
      out.data[o + 3] = data[o + 3];
    }
  }
  return out;
}
function toDuotone(src, dark, light, strength = 100) {
  const { width: w, height: h, data } = src;
  const out = makeBuffer(w, h);
  const k = Math.min(100, Math.max(0, strength)) / 100;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const lum = (0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]) / 255;
      for (let c = 0; c < 3; c += 1) {
        const ramp = dark[c] + (light[c] - dark[c]) * lum;
        out.data[o + c] = data[o + c] * (1 - k) + ramp * k;
      }
      out.data[o + 3] = data[o + 3];
    }
  }
  return out;
}
function makeBox(pixels, data) {
  let rMin = 255;
  let rMax = 0;
  let gMin = 255;
  let gMax = 0;
  let bMin = 255;
  let bMax = 0;
  for (const p of pixels) {
    const i = p * 4;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
    if (b < bMin) bMin = b;
    if (b > bMax) bMax = b;
  }
  return { pixels, rMin, rMax, gMin, gMax, bMin, bMax };
}
function medianCutPalette(src, colors) {
  const { width: w, height: h, data } = src;
  const n = Math.max(2, Math.min(256, Math.round(colors)));
  const all = [];
  const step = Math.max(1, Math.floor(Math.sqrt(w * h / 2e4)));
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const p = y * w + x;
      if (data[p * 4 + 3] < 8) continue;
      all.push(p);
    }
  }
  if (all.length === 0) return [[0, 0, 0]];
  let boxes = [makeBox(all, data)];
  while (boxes.length < n) {
    let best = -1;
    let bestRange = 0;
    for (let i = 0; i < boxes.length; i += 1) {
      const b = boxes[i];
      if (b.pixels.length < 2) continue;
      const range = Math.max(b.rMax - b.rMin, b.gMax - b.gMin, b.bMax - b.bMin);
      if (range > bestRange) {
        bestRange = range;
        best = i;
      }
    }
    if (best < 0 || bestRange === 0) break;
    const box = boxes[best];
    const useR = box.rMax - box.rMin >= box.gMax - box.gMin && box.rMax - box.rMin >= box.bMax - box.bMin;
    const useG = !useR && box.gMax - box.gMin >= box.bMax - box.bMin;
    const ch = useR ? 0 : useG ? 1 : 2;
    box.pixels.sort((a, b) => data[a * 4 + ch] - data[b * 4 + ch]);
    const mid = box.pixels.length >> 1;
    const left = box.pixels.slice(0, mid);
    const right = box.pixels.slice(mid);
    boxes = boxes.filter((_, i) => i !== best);
    if (left.length) boxes.push(makeBox(left, data));
    if (right.length) boxes.push(makeBox(right, data));
  }
  return boxes.map((b) => {
    let r = 0;
    let g = 0;
    let bl = 0;
    for (const p of b.pixels) {
      const i = p * 4;
      r += data[i];
      g += data[i + 1];
      bl += data[i + 2];
    }
    const c = b.pixels.length || 1;
    return [Math.round(r / c), Math.round(g / c), Math.round(bl / c)];
  });
}
function nearest(palette, r, g, b) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < palette.length; i += 1) {
    const p = palette[i];
    const dr = p[0] - r;
    const dg = p[1] - g;
    const db = p[2] - b;
    const d = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
function toIndexed(src, colors, dither, opts = {}) {
  const kind = dither === true ? "diffusion" : dither === false ? "none" : dither;
  const palette = buildPalette(src, opts.paletteKind ?? "perceptual", colors, opts.forced);
  const { buf } = quantizeRgba(src, palette, {
    dither: kind,
    amount: opts.amount ?? 100,
    seed: 12345
  });
  return { buf, palette };
}
function applyPalette(src, palette) {
  const { width: w, height: h, data } = src;
  const out = makeBuffer(w, h);
  for (let p = 0; p < w * h; p += 1) {
    const o = p * 4;
    if (data[o + 3] < 8) continue;
    const idx = nearest(palette, data[o], data[o + 1], data[o + 2]);
    out.data[o] = palette[idx][0];
    out.data[o + 1] = palette[idx][1];
    out.data[o + 2] = palette[idx][2];
    out.data[o + 3] = data[o + 3];
  }
  return out;
}
function toCmyk(src, inkLimit, ucr) {
  const { width: w, height: h, data } = src;
  const out = makeBuffer(w, h);
  const limit = Math.min(400, Math.max(100, inkLimit)) / 100;
  const u = Math.min(100, Math.max(0, ucr)) / 100;
  for (let p = 0; p < w * h; p += 1) {
    const o = p * 4;
    const r = data[o] / 255;
    const g = data[o + 1] / 255;
    const b = data[o + 2] / 255;
    let k = 1 - Math.max(r, g, b);
    k = Math.min(1, k * (1 + u));
    let c = 0;
    let m = 0;
    let y = 0;
    if (k < 1) {
      c = (1 - r - k) / (1 - k);
      m = (1 - g - k) / (1 - k);
      y = (1 - b - k) / (1 - k);
    }
    c = c < 0 ? 0 : c;
    m = m < 0 ? 0 : m;
    y = y < 0 ? 0 : y;
    let total = c + m + y + k;
    if (total > limit && total > 0) {
      const f2 = limit / total;
      c *= f2;
      m *= f2;
      y *= f2;
      k *= f2;
      total = limit;
    }
    void total;
    out.data[o] = clamp2552((1 - c) * (1 - k) * 255);
    out.data[o + 1] = clamp2552((1 - m) * (1 - k) * 255);
    out.data[o + 2] = clamp2552((1 - y) * (1 - k) * 255);
    out.data[o + 3] = data[o + 3];
  }
  return out;
}
function srgbToLinear2(v) {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linearToSrgb2(v) {
  const c = v <= 31308e-7 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return c * 255;
}
function f(t) {
  return t > 8856e-6 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}
function finv(t) {
  return t > 0.206893 ? t * t * t : (t - 16 / 116) / 7.787;
}
function toLab(src, chroma) {
  const { width: w, height: h, data } = src;
  const out = makeBuffer(w, h);
  const maxC = Math.max(0, chroma);
  for (let p = 0; p < w * h; p += 1) {
    const o = p * 4;
    const rl = srgbToLinear2(data[o]);
    const gl = srgbToLinear2(data[o + 1]);
    const bl = srgbToLinear2(data[o + 2]);
    const X = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
    const Y = 0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl;
    const Z = (0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl) / 1.08883;
    const fx = f(X);
    const fy = f(Y);
    const fz = f(Z);
    let L = 116 * fy - 16;
    let a = 500 * (fx - fy);
    let b2 = 200 * (fy - fz);
    if (maxC > 0) {
      const c = Math.hypot(a, b2);
      if (c > maxC) {
        const k = maxC / c;
        a *= k;
        b2 *= k;
      }
    }
    const fy2 = (L + 16) / 116;
    const X2 = finv(fy2 + a / 500) * 0.95047;
    const Y2 = finv(fy2);
    const Z2 = finv(fy2 - b2 / 200) * 1.08883;
    const r2 = 3.2404542 * X2 - 1.5371385 * Y2 - 0.4985314 * Z2;
    const g2 = -0.969266 * X2 + 1.8760108 * Y2 + 0.041556 * Z2;
    const b3 = 0.0556434 * X2 - 0.2040259 * Y2 + 1.0572252 * Z2;
    out.data[o] = clamp2552(linearToSrgb2(Math.max(0, r2)));
    out.data[o + 1] = clamp2552(linearToSrgb2(Math.max(0, g2)));
    out.data[o + 2] = clamp2552(linearToSrgb2(Math.max(0, b3)));
    out.data[o + 3] = data[o + 3];
    void L;
  }
  return out;
}
function splitChannels(src) {
  const { width: w, height: h, data } = src;
  const make = (pick) => {
    const b = makeBuffer(w, h);
    for (let p = 0; p < w * h; p += 1) {
      const o = p * 4;
      const v = pick(o);
      b.data[o] = v;
      b.data[o + 1] = v;
      b.data[o + 2] = v;
      b.data[o + 3] = 255;
    }
    return b;
  };
  return {
    channels: [
      make((o) => data[o]),
      make((o) => data[o + 1]),
      make((o) => data[o + 2]),
      make((o) => data[o + 3])
    ],
    names: ["\u7EA2", "\u7EFF", "\u84DD", "Alpha"]
  };
}
function quantizeTo8(src) {
  const out = makeBuffer(src.width, src.height);
  for (let i = 0; i < src.data.length; i += 1) {
    out.data[i] = Math.round(src.data[i] / 1) * 1;
  }
  return out;
}

// src/core/seamCarve.ts
function energyMap(src) {
  const { width: w, height: h, data } = src;
  const out = new Float32Array(w * h);
  const lum = (o) => 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const xl = (y * w + Math.max(0, x - 1)) * 4;
      const xr = (y * w + Math.min(w - 1, x + 1)) * 4;
      const yu = (Math.max(0, y - 1) * w + x) * 4;
      const yd = (Math.min(h - 1, y + 1) * w + x) * 4;
      const gx = lum(xr) - lum(xl);
      const gy = lum(yd) - lum(yu);
      out[y * w + x] = Math.abs(gx) + Math.abs(gy);
    }
  }
  return out;
}
function findVerticalSeam(energy, w, h, opts = {}) {
  const bias = opts.protectBias ?? 1e5;
  const cost = new Float32Array(w * h);
  const from = new Int32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x2 = 0; x2 < w; x2 += 1) {
      const i = y * w + x2;
      let e = energy[i];
      if (opts.protect && opts.protect[i] > 0) e += bias * (opts.protect[i] / 255);
      if (opts.remove && opts.remove[i] > 0) e = 0;
      if (y === 0) {
        cost[i] = e;
        from[i] = -1;
        continue;
      }
      let best2 = cost[i - w];
      let bx = x2;
      if (x2 > 0 && cost[i - w - 1] < best2) {
        best2 = cost[i - w - 1];
        bx = x2 - 1;
      }
      if (x2 < w - 1 && cost[i - w + 1] < best2) {
        best2 = cost[i - w + 1];
        bx = x2 + 1;
      }
      cost[i] = e + best2;
      from[i] = bx;
    }
  }
  let x = 0;
  let best = cost[(h - 1) * w];
  for (let cx = 1; cx < w; cx += 1) {
    if (cost[(h - 1) * w + cx] < best) {
      best = cost[(h - 1) * w + cx];
      x = cx;
    }
  }
  const seam = new Array(h);
  for (let y = h - 1; y >= 0; y -= 1) {
    seam[y] = x;
    const p = from[y * w + x];
    x = p < 0 ? x : p;
  }
  return seam;
}
function findHorizontalSeam(energy, w, h, opts = {}) {
  const te = new Float32Array(w * h);
  const tp = opts.protect ? new Uint8ClampedArray(w * h) : void 0;
  const tr = opts.remove ? new Uint8ClampedArray(w * h) : void 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      te[x * h + y] = energy[y * w + x];
      if (tp) tp[x * h + y] = opts.protect[y * w + x];
      if (tr) tr[x * h + y] = opts.remove[y * w + x];
    }
  }
  const tseam = findVerticalSeam(te, h, w, {
    protect: tp,
    remove: tr,
    protectBias: opts.protectBias
  });
  return tseam;
}
function removeVerticalSeam(src, seam) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w - 1, h);
  for (let y = 0; y < h; y += 1) {
    const sx = seam[y];
    let o = y * (w - 1) * 4;
    for (let x = 0; x < w; x += 1) {
      if (x === sx) continue;
      const s = (y * w + x) * 4;
      out.data[o] = src.data[s];
      out.data[o + 1] = src.data[s + 1];
      out.data[o + 2] = src.data[s + 2];
      out.data[o + 3] = src.data[s + 3];
      o += 4;
    }
  }
  return out;
}
function insertVerticalSeam(src, seam) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w + 1, h);
  for (let y = 0; y < h; y += 1) {
    const sx = seam[y];
    let o = y * (w + 1) * 4;
    for (let x = 0; x < w + 1; x += 1) {
      const copyAt = x;
      const from = copyAt <= sx ? copyAt : copyAt - 1;
      const s = (y * w + from) * 4;
      let r = src.data[s];
      let g = src.data[s + 1];
      let b = src.data[s + 2];
      let a = src.data[s + 3];
      if (copyAt === sx) {
        const sl = (y * w + Math.max(0, sx - 1)) * 4;
        r = (r + src.data[sl]) / 2;
        g = (g + src.data[sl + 1]) / 2;
        b = (b + src.data[sl + 2]) / 2;
      }
      out.data[o] = r;
      out.data[o + 1] = g;
      out.data[o + 2] = b;
      out.data[o + 3] = a;
      o += 4;
    }
  }
  return out;
}
function removeHorizontalSeam(src, seam) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h - 1);
  for (let x = 0; x < w; x += 1) {
    const sy = seam[x];
    let o = x * 4;
    for (let y = 0; y < h; y += 1) {
      if (y === sy) continue;
      const s = (y * w + x) * 4;
      out.data[o] = src.data[s];
      out.data[o + 1] = src.data[s + 1];
      out.data[o + 2] = src.data[s + 2];
      out.data[o + 3] = src.data[s + 3];
      o += w * 4;
    }
  }
  return out;
}
function insertHorizontalSeam(src, seam) {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h + 1);
  for (let x = 0; x < w; x += 1) {
    const sy = seam[x];
    for (let y = 0; y < h + 1; y += 1) {
      const from = y <= sy ? y : y - 1;
      const s = (from * w + x) * 4;
      let r = src.data[s];
      let g = src.data[s + 1];
      let b = src.data[s + 2];
      const a = src.data[s + 3];
      if (y === sy) {
        const su = (Math.max(0, sy - 1) * w + x) * 4;
        r = (r + src.data[su]) / 2;
        g = (g + src.data[su + 1]) / 2;
        b = (b + src.data[su + 2]) / 2;
      }
      const o = (y * w + x) * 4;
      out.data[o] = r;
      out.data[o + 1] = g;
      out.data[o + 2] = b;
      out.data[o + 3] = a;
    }
  }
  return out;
}
function contentAwareScale(src, targetW, targetH, opts = {}) {
  let cur = src;
  const dw = Math.round(targetW) - src.width;
  const dh = Math.round(targetH) - src.height;
  const vertical = Math.abs(dw);
  const horizontal = Math.abs(dh);
  for (let i = 0; i < vertical; i += 1) {
    const energy = energyMap(cur);
    const seam = findVerticalSeam(energy, cur.width, cur.height, opts);
    cur = dw > 0 ? insertVerticalSeam(cur, seam) : removeVerticalSeam(cur, seam);
  }
  for (let i = 0; i < horizontal; i += 1) {
    const energy = energyMap(cur);
    const seam = findHorizontalSeam(energy, cur.width, cur.height, opts);
    cur = dh > 0 ? insertHorizontalSeam(cur, seam) : removeHorizontalSeam(cur, seam);
  }
  return cur;
}

// src/engine/grading.ts
var P = (id, label, group, min, max, def = 0, step = 1, unit = "") => ({ id, label, min, max, step, def, unit, group });
var SLICER_RANGES = [
  { key: "red", label: "\u7EA2\u8272", center: 0 },
  { key: "skin", label: "\u76AE\u80A4", center: 25 },
  { key: "yellow", label: "\u9EC4\u8272", center: 60 },
  { key: "green", label: "\u7EFF\u8272", center: 120 },
  { key: "cyan", label: "\u9752\u8272", center: 180 },
  { key: "blue", label: "\u84DD\u8272", center: 240 },
  { key: "magenta", label: "\u54C1\u7EA2", center: 300 }
];
var GRADE_WHEELS = [
  { key: "dark", label: "\u6697\u90E8 Dark" },
  { key: "shad", label: "\u9634\u5F71 Shadow" },
  { key: "light", label: "\u4EAE\u90E8 Light" },
  { key: "glob", label: "\u5168\u5C40 Global" }
];
var GRADE_PARAMS = [
  /* 一级校色 */
  P("temp", "\u8272\u6E29", "\u4E00\u7EA7 \xB7 \u767D\u5E73\u8861", -100, 100, 0, 1),
  P("tint", "\u8272\u8C03", "\u4E00\u7EA7 \xB7 \u767D\u5E73\u8861", -100, 100, 0, 1),
  P("contrast", "\u5BF9\u6BD4\u5EA6", "\u4E00\u7EA7 \xB7 \u8272\u8C03", -100, 100, 0, 1),
  P("pivot", "\u8F74\u5FC3", "\u4E00\u7EA7 \xB7 \u8272\u8C03", 0, 100, 50, 1),
  P("midDetail", "\u4E2D\u95F4\u8C03\u5BF9\u6BD4", "\u4E00\u7EA7 \xB7 \u8272\u8C03", -100, 100, 0, 1),
  P("liftR", "\u6697\u90E8 R", "\u4E00\u7EA7 \xB7 \u6697\u90E8 Lift", -100, 100, 0, 1),
  P("liftG", "\u6697\u90E8 G", "\u4E00\u7EA7 \xB7 \u6697\u90E8 Lift", -100, 100, 0, 1),
  P("liftB", "\u6697\u90E8 B", "\u4E00\u7EA7 \xB7 \u6697\u90E8 Lift", -100, 100, 0, 1),
  P("gammaR", "\u4E2D\u95F4\u8C03 R", "\u4E00\u7EA7 \xB7 \u4E2D\u95F4\u8C03 Gamma", -100, 100, 0, 1),
  P("gammaG", "\u4E2D\u95F4\u8C03 G", "\u4E00\u7EA7 \xB7 \u4E2D\u95F4\u8C03 Gamma", -100, 100, 0, 1),
  P("gammaB", "\u4E2D\u95F4\u8C03 B", "\u4E00\u7EA7 \xB7 \u4E2D\u95F4\u8C03 Gamma", -100, 100, 0, 1),
  P("gainR", "\u4EAE\u90E8 R", "\u4E00\u7EA7 \xB7 \u4EAE\u90E8 Gain", -100, 100, 0, 1),
  P("gainG", "\u4EAE\u90E8 G", "\u4E00\u7EA7 \xB7 \u4EAE\u90E8 Gain", -100, 100, 0, 1),
  P("gainB", "\u4EAE\u90E8 B", "\u4E00\u7EA7 \xB7 \u4EAE\u90E8 Gain", -100, 100, 0, 1),
  P("shadow", "\u9634\u5F71", "\u4E00\u7EA7 \xB7 \u6574\u4F53", -100, 100, 0, 1),
  P("highlight", "\u9AD8\u5149", "\u4E00\u7EA7 \xB7 \u6574\u4F53", -100, 100, 0, 1),
  P("sat", "\u9971\u548C\u5EA6", "\u4E00\u7EA7 \xB7 \u6574\u4F53", -100, 100, 0, 1),
  P("hue", "\u8272\u76F8", "\u4E00\u7EA7 \xB7 \u6574\u4F53", -180, 180, 0, 1, "\xB0"),
  P("blackOffset", "\u9ED1\u573A\u504F\u79FB", "\u4E00\u7EA7 \xB7 \u6574\u4F53", -100, 100, 0, 1),
  /* 色轮 */
  ...GRADE_WHEELS.flatMap((w) => [
    P(`${w.key}X`, "\u8272\u76F8 X", `\u8272\u8F6E \xB7 ${w.label}`, -100, 100, 0, 1),
    P(`${w.key}Y`, "\u8272\u76F8 Y", `\u8272\u8F6E \xB7 ${w.label}`, -100, 100, 0, 1),
    P(`${w.key}Exp`, "\u66DD\u5149", `\u8272\u8F6E \xB7 ${w.label}`, -100, 100, 0, 1),
    P(`${w.key}Sat`, "\u9971\u548C", `\u8272\u8F6E \xB7 ${w.label}`, -100, 100, 0, 1)
  ]),
  /* 色彩切片器 */
  ...SLICER_RANGES.flatMap((r) => [
    P(`sl_${r.key}_hue`, `${r.label} \xB7 \u8272\u76F8`, `\u5207\u7247\u5668 \xB7 ${r.label}`, -60, 60, 0, 1, "\xB0"),
    P(`sl_${r.key}_sat`, `${r.label} \xB7 \u9971\u548C`, `\u5207\u7247\u5668 \xB7 ${r.label}`, -100, 100, 0, 1),
    P(`sl_${r.key}_lum`, `${r.label} \xB7 \u4EAE\u5EA6`, `\u5207\u7247\u5668 \xB7 ${r.label}`, -100, 100, 0, 1)
  ])
];
function neutralGrade() {
  const out = {};
  for (const d of GRADE_PARAMS) out[d.id] = d.def;
  return out;
}
function gradeIsNeutral(p) {
  for (const d of GRADE_PARAMS) {
    const v = p[d.id] ?? d.def;
    if (Math.abs(v - d.def) > 1e-6) return false;
  }
  return true;
}
var clamp012 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;
var lumaOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
function rgbToHsl2(r, g, b) {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToRgb(h, s, l) {
  if (s <= 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f2 = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [f2(h + 1 / 3), f2(h), f2(h - 1 / 3)];
}
function curveToTable(pts) {
  const t = new Float32Array(256);
  if (!pts || pts.length < 2) {
    for (let i = 0; i < 256; i += 1) t[i] = i / 255;
    return t;
  }
  for (let i = 0; i < 256; i += 1) t[i] = clamp012(monotoneAt(pts, i / 255));
  return t;
}
function monotoneAt(points, x) {
  const n = points.length;
  if (n === 0) return x;
  if (n === 1) return points[0].y;
  if (x <= points[0].x) return points[0].y;
  if (x >= points[n - 1].x) return points[n - 1].y;
  const m = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(n - 1, i + 1)];
    const dx = next.x - prev.x;
    m[i] = dx > 1e-9 ? (next.y - prev.y) / dx : 0;
  }
  let k = 0;
  while (k < n - 2 && x > points[k + 1].x) k += 1;
  const h = points[k + 1].x - points[k].x;
  if (h <= 1e-9) return points[k].y;
  const t = (x - points[k].x) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * points[k].y + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * points[k + 1].y + (t3 - t2) * h * m[k + 1];
}
function wheelVector(x, y) {
  const len = Math.hypot(x, y);
  if (len < 1e-6) return [0, 0, 0];
  const hue = (Math.atan2(x, -y) / (Math.PI * 2) % 1 + 1) % 1;
  const [r, g, b] = hslToRgb(hue, 1, 0.5);
  const amp = Math.min(1, len) * 0.28;
  return [(r - 1 / 3) * amp * 3, (g - 1 / 3) * amp * 3, (b - 1 / 3) * amp * 3];
}
function gradeChannelLuts(p, curves) {
  const num = (k, def = 0) => {
    const v = p[k];
    return typeof v === "number" && Number.isFinite(v) ? v : def;
  };
  const pivot = clamp012(num("pivot", 50) / 100);
  const contrast = 1 + num("contrast") / 100 * 0.9;
  const temp = num("temp") / 100;
  const tint = num("tint") / 100;
  const chGain = [
    1 + temp * 0.25 + tint * 0.05,
    1 - tint * 0.16,
    1 - temp * 0.25 + tint * 0.05
  ];
  const lift = [
    num("liftR") / 100 * 0.5,
    num("liftG") / 100 * 0.5,
    num("liftB") / 100 * 0.5
  ];
  const gain = [
    1 + num("gainR") / 100,
    1 + num("gainG") / 100,
    1 + num("gainB") / 100
  ];
  const gammaExp = [
    1 / Math.max(0.05, 1 + num("gammaR") / 100 * 0.9),
    1 / Math.max(0.05, 1 + num("gammaG") / 100 * 0.9),
    1 / Math.max(0.05, 1 + num("gammaB") / 100 * 0.9)
  ];
  const master = curveToTable(curves?.rgb);
  const perCh = [curveToTable(curves?.r), curveToTable(curves?.g), curveToTable(curves?.b)];
  const build = (c) => {
    const t = new Float32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let v = i / 255;
      v *= gain[c];
      v = lift[c] + v * (1 - lift[c]);
      v = Math.pow(clamp012(v), gammaExp[c]);
      v *= chGain[c];
      v = (v - pivot) * contrast + pivot;
      v = clamp012(v);
      v = master[Math.round(v * 255)];
      v = perCh[c][Math.round(clamp012(v) * 255)];
      t[i] = clamp012(v);
    }
    return t;
  };
  return { r: build(0), g: build(1), b: build(2) };
}
function applyGrade(src, p, curves) {
  const out = makeBuffer(src.width, src.height);
  const d = src.data;
  const o = out.data;
  const num = (k, def = 0) => {
    const v = p[k];
    return typeof v === "number" && Number.isFinite(v) ? v : def;
  };
  const luts = gradeChannelLuts(p, curves);
  const wheels = {
    dark: wheelVector(num("darkX") / 100, num("darkY") / 100),
    shad: wheelVector(num("shadX") / 100, num("shadY") / 100),
    light: wheelVector(num("lightX") / 100, num("lightY") / 100),
    glob: wheelVector(num("globX") / 100, num("globY") / 100),
    darkSat: num("darkSat") / 100,
    shadSat: num("shadSat") / 100,
    lightSat: num("lightSat") / 100,
    globSat: num("globSat") / 100,
    darkExp: num("darkExp") / 100,
    shadExp: num("shadExp") / 100,
    lightExp: num("lightExp") / 100,
    globExp: num("globExp") / 100
  };
  const shadow = num("shadow") / 100;
  const highlight = num("highlight") / 100;
  const midDetail = num("midDetail") / 100;
  const blackOffset = num("blackOffset") / 100 * 0.12;
  const globalSat = num("sat") / 100;
  const globalHue = num("hue") / 360;
  const slicers = SLICER_RANGES.map((r) => ({
    center: r.center / 360,
    hue: num(`sl_${r.key}_hue`) / 360,
    sat: num(`sl_${r.key}_sat`) / 100,
    lum: num(`sl_${r.key}_lum`) / 100
  })).filter((s) => s.hue !== 0 || s.sat !== 0 || s.lum !== 0);
  const anyWheel = wheels.dark.some((v) => v !== 0) || wheels.shad.some((v) => v !== 0) || wheels.light.some((v) => v !== 0) || wheels.glob.some((v) => v !== 0);
  const anyWheelSat = wheels.darkSat !== 0 || wheels.shadSat !== 0 || wheels.lightSat !== 0 || wheels.globSat !== 0;
  const anyWheelExp = wheels.darkExp !== 0 || wheels.shadExp !== 0 || wheels.lightExp !== 0 || wheels.globExp !== 0;
  const needPixel = anyWheel || anyWheelSat || anyWheelExp || shadow !== 0 || highlight !== 0 || midDetail !== 0 || blackOffset !== 0 || globalSat !== 0 || globalHue !== 0 || slicers.length > 0;
  const n = src.width * src.height;
  for (let i = 0; i < n; i += 1) {
    const k = i * 4;
    if (d[k + 3] === 0) {
      o[k + 3] = 0;
      continue;
    }
    let r = luts.r[d[k]];
    let g = luts.g[d[k + 1]];
    let b = luts.b[d[k + 2]];
    if (needPixel) {
      let l = lumaOf(r, g, b);
      const wDark = (1 - l) * (1 - l) * (1 - l);
      const wLight = l * l * l;
      const wMid = Math.max(0, 1 - Math.abs(2 * l - 1));
      const wShad = wMid * (1 - l) * 2;
      const wGlob = 1;
      if (shadow !== 0) {
        const add = shadow * 0.32 * wDark;
        r += add;
        g += add;
        b += add;
      }
      if (highlight !== 0) {
        const add = highlight * 0.32 * wLight;
        r += add;
        g += add;
        b += add;
      }
      if (midDetail !== 0) {
        const k2 = 1 + midDetail * 0.8 * wMid;
        r = (r - 0.5) * k2 + 0.5;
        g = (g - 0.5) * k2 + 0.5;
        b = (b - 0.5) * k2 + 0.5;
      }
      if (anyWheel) {
        const dw = [wDark, wShad, wLight, wGlob];
        const banks = [wheels.dark, wheels.shad, wheels.light, wheels.glob];
        for (let k3 = 0; k3 < 4; k3 += 1) {
          const w = dw[k3];
          if (w <= 0) continue;
          r += banks[k3][0] * w;
          g += banks[k3][1] * w;
          b += banks[k3][2] * w;
        }
      }
      if (anyWheelExp) {
        const exps = [wheels.darkExp, wheels.shadExp, wheels.lightExp, wheels.globExp];
        const dw = [wDark, wShad, wLight, wGlob];
        let f2 = 1;
        for (let k3 = 0; k3 < 4; k3 += 1) if (exps[k3] !== 0) f2 *= 1 + exps[k3] * 0.6 * dw[k3];
        r *= f2;
        g *= f2;
        b *= f2;
      }
      if (anyWheelSat) {
        const sats = [wheels.darkSat, wheels.shadSat, wheels.lightSat, wheels.globSat];
        const dw = [wDark, wShad, wLight, wGlob];
        let amt = 0;
        for (let k3 = 0; k3 < 4; k3 += 1) if (sats[k3] !== 0) amt += sats[k3] * dw[k3];
        if (amt !== 0) {
          const ll = lumaOf(r, g, b);
          const f2 = 1 + amt;
          r = ll + (r - ll) * f2;
          g = ll + (g - ll) * f2;
          b = ll + (b - ll) * f2;
        }
      }
      if (blackOffset !== 0) {
        r += blackOffset;
        g += blackOffset;
        b += blackOffset;
      }
      if (slicers.length > 0 || globalSat !== 0 || globalHue !== 0) {
        r = clamp012(r);
        g = clamp012(g);
        b = clamp012(b);
        let [h, s, li] = rgbToHsl2(r, g, b);
        for (const sl of slicers) {
          let dh = Math.abs(h - sl.center);
          if (dh > 0.5) dh = 1 - dh;
          if (dh > 0.09) continue;
          const w = 0.5 * (1 + Math.cos(dh / 0.09 * Math.PI));
          h += sl.hue * w;
          s = clamp012(s * (1 + sl.sat * w));
          li = clamp012(li * (1 + sl.lum * 0.6 * w));
        }
        if (globalHue !== 0) h += globalHue;
        if (globalSat !== 0) s = clamp012(s * (1 + globalSat));
        h = (h % 1 + 1) % 1;
        const [r2, g2, b2] = hslToRgb(h, s, li);
        r = r2;
        g = g2;
        b = b2;
      }
    }
    o[k] = Math.round(clamp012(r) * 255);
    o[k + 1] = Math.round(clamp012(g) * 255);
    o[k + 2] = Math.round(clamp012(b) * 255);
    o[k + 3] = d[k + 3];
  }
  return out;
}

// src/engine/meshWarp.ts
var EPS = 1e-8;
function mlsWarp(src, pins, mode = "similarity") {
  const { width: w, height: h } = src;
  const out = makeBuffer(w, h);
  const minPins = mode === "affine" ? 3 : 2;
  if (pins.length < minPins || !hasSpan(pins)) {
    out.data.set(src.data);
    return out;
  }
  const n = pins.length;
  const qx = new Float64Array(n);
  const qy = new Float64Array(n);
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    qx[i] = pins[i].x;
    qy[i] = pins[i].y;
    px[i] = pins[i].ox;
    py[i] = pins[i].oy;
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      let sw = 0;
      let pcx = 0;
      let pcy = 0;
      let qcx = 0;
      let qcy = 0;
      let onPin = -1;
      for (let i = 0; i < n; i += 1) {
        const dx = x - qx[i];
        const dy = y - qy[i];
        const d2 = dx * dx + dy * dy;
        if (d2 < EPS) {
          onPin = i;
          break;
        }
        const wi = 1 / d2;
        sw += wi;
        pcx += wi * px[i];
        pcy += wi * py[i];
        qcx += wi * qx[i];
        qcy += wi * qy[i];
      }
      if (onPin >= 0) {
        sampleBilinear(src, px[onPin], py[onPin], out.data, o);
        continue;
      }
      pcx /= sw;
      pcy /= sw;
      qcx /= sw;
      qcy /= sw;
      let cre = 0;
      let cim = 0;
      let f11 = 0;
      let f12 = 0;
      let f22 = 0;
      let g11 = 0;
      let g12 = 0;
      let g21 = 0;
      let g22 = 0;
      for (let i = 0; i < n; i += 1) {
        const dx = x - qx[i];
        const dy = y - qy[i];
        const wi = 1 / (dx * dx + dy * dy);
        const phx = px[i] - pcx;
        const phy = py[i] - pcy;
        const qhx = qx[i] - qcx;
        const qhy = qy[i] - qcy;
        cre += wi * (phx * qhx + phy * qhy);
        cim += wi * (phy * qhx - phx * qhy);
        f11 += wi * qhx * qhx;
        f12 += wi * qhx * qhy;
        f22 += wi * qhy * qhy;
        g11 += wi * phx * qhx;
        g12 += wi * phx * qhy;
        g21 += wi * phy * qhx;
        g22 += wi * phy * qhy;
      }
      const vhx = x - qcx;
      const vhy = y - qcy;
      let sx;
      let sy;
      if (mode === "affine") {
        const det = f11 * f22 - f12 * f12;
        if (det < EPS) {
          sx = x + (pcx - qcx);
          sy = y + (pcy - qcy);
        } else {
          const i11 = f22 / det;
          const i12 = -f12 / det;
          const i21 = i12;
          const i22 = f11 / det;
          const fx = i11 * vhx + i12 * vhy;
          const fy = i21 * vhx + i22 * vhy;
          sx = pcx + g11 * fx + g12 * fy;
          sy = pcy + g21 * fx + g22 * fy;
        }
      } else {
        const mu = f11 + f22;
        if (mu < EPS) {
          sampleBilinear(src, x, y, out.data, o);
          continue;
        }
        const are = cre / mu;
        const aim = cim / mu;
        sx = pcx + are * vhx - aim * vhy;
        sy = pcy + aim * vhx + are * vhy;
      }
      sampleBilinear(src, sx, sy, out.data, o);
    }
  }
  return out;
}
function hasSpan(pins) {
  const x0 = pins[0].x;
  const y0 = pins[0].y;
  for (let i = 1; i < pins.length; i += 1) {
    if (Math.hypot(pins[i].x - x0, pins[i].y - y0) > 1) return true;
  }
  return false;
}

// src/engine/algos/focusArea.ts
var WORK_PX = 1e6;
function clamp3(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
function cleanMask(mask, w, h) {
  const n = w * h;
  const minSize = Math.max(8, Math.floor(n * 2e-3));
  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  for (let seed = 0; seed < n; seed += 1) {
    if (!mask[seed] || seen[seed]) continue;
    let head = 0;
    let tail = 0;
    stack[tail++] = seed;
    seen[seed] = 1;
    const pixels = [];
    while (head < tail) {
      const i = stack[head++];
      pixels.push(i);
      const x = i % w;
      const y = i / w | 0;
      const neighbors = [
        x > 0 ? i - 1 : -1,
        x + 1 < w ? i + 1 : -1,
        y > 0 ? i - w : -1,
        y + 1 < h ? i + w : -1
      ];
      for (const j of neighbors) {
        if (j < 0 || seen[j] || !mask[j]) continue;
        seen[j] = 1;
        stack[tail++] = j;
      }
    }
    if (pixels.length >= minSize) continue;
    for (const i of pixels) mask[i] = 0;
  }
}
function focusAreaHit(d, w, h, threshold) {
  const full = w * h;
  if (w < 4 || h < 4 || d.length < full * 4) return null;
  const step = Math.max(1, Math.ceil(Math.sqrt(full / WORK_PX)));
  const ww = Math.ceil(w / step);
  const hh = Math.ceil(h / step);
  const n = ww * hh;
  const guide = new Float32Array(n * 3);
  const luma2 = new Float32Array(n);
  for (let y = 0; y < hh; y += 1) {
    for (let x = 0; x < ww; x += 1) {
      const sx = Math.min(w - 1, x * step);
      const sy = Math.min(h - 1, y * step);
      const src = (sy * w + sx) * 4;
      const dst = y * ww + x;
      const r = d[src] / 255;
      const g = d[src + 1] / 255;
      const b = d[src + 2] / 255;
      guide[dst * 3] = r;
      guide[dst * 3 + 1] = g;
      guide[dst * 3 + 2] = b;
      luma2[dst] = 0.299 * r + 0.587 * g + 0.114 * b;
    }
  }
  const lap = new Float32Array(n);
  const at = (x, y) => luma2[clamp3(y, 0, hh - 1) * ww + clamp3(x, 0, ww - 1)];
  for (let y = 0; y < hh; y += 1) {
    for (let x = 0; x < ww; x += 1) {
      const i = y * ww + x;
      const c = luma2[i];
      lap[i] = Math.abs(2 * c - at(x - 1, y) - at(x + 1, y)) + Math.abs(2 * c - at(x, y - 1) - at(x, y + 1));
    }
  }
  const radius = Math.max(3, Math.floor(Math.min(ww, hh) / 60));
  const energy = boxMean(lap, ww, hh, radius);
  const sorted = energy.slice().sort();
  const p99Raw = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
  const p99 = Number.isFinite(p99Raw) && p99Raw > 0 ? p99Raw : 1e-6;
  const sharp = new Float32Array(n);
  for (let i = 0; i < n; i += 1) sharp[i] = Math.min(1, energy[i] / p99);
  const range = clamp3(threshold / 100, 0, 1);
  const t = 0.05 + 0.9 * (1 - range) ** 2;
  const bin = new Float32Array(n);
  for (let i = 0; i < n; i += 1) bin[i] = sharp[i] >= t ? 1 : 0;
  const gfRadius = Math.max(2, Math.floor(Math.min(ww, hh) / 50));
  const smooth = guidedFilterColor(guide, bin, ww, hh, gfRadius, 0.01);
  const workMask = new Uint8Array(n);
  let any = 0;
  for (let i = 0; i < n; i += 1) {
    if (smooth[i] >= 0.5) {
      workMask[i] = 1;
      any += 1;
    }
  }
  if (any === 0) return null;
  cleanMask(workMask, ww, hh);
  const hit = new Uint8Array(full);
  let count = 0;
  for (let y = 0; y < h; y += 1) {
    const wy = Math.min(hh - 1, Math.floor(y / step));
    for (let x = 0; x < w; x += 1) {
      const wx = Math.min(ww - 1, Math.floor(x / step));
      const wi = wy * ww + wx;
      if (!workMask[wi]) continue;
      const steep = clamp3((smooth[wi] - 0.5) * 3 + 0.5, 0, 1);
      const value = steep >= 0.5 ? 1 : 0;
      hit[y * w + x] = value;
      count += value;
    }
  }
  return count >= 4 ? hit : null;
}

// src/core/smartSelect.ts
function colorRangeHit(d, w, h, rgb, tolerance) {
  const tol = Math.max(0, tolerance) * tolerance * 4;
  const hit = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p += 1) {
    const i = p * 4;
    const dr = d[i] - rgb[0];
    const dg = d[i + 1] - rgb[1];
    const db = d[i + 2] - rgb[2];
    if (dr * dr + dg * dg + db * db <= tol) hit[p] = 1;
  }
  return hit;
}
function growHit(sel, d, w, h, tolerance) {
  const out = sel.slice();
  const queue = [];
  for (let p = 0; p < w * h; p += 1) if (sel[p]) queue.push(p);
  if (queue.length === 0) return out;
  const tol = Math.max(0, tolerance) * tolerance * 4;
  let head = 0;
  while (head < queue.length) {
    const p = queue[head];
    head += 1;
    const x = p % w;
    const y = p / w | 0;
    const i = p * 4;
    for (let k = 0; k < 4; k += 1) {
      const nx = x + (k === 0 ? -1 : k === 1 ? 1 : 0);
      const ny = y + (k === 2 ? -1 : k === 3 ? 1 : 0);
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const np = ny * w + nx;
      if (out[np]) continue;
      const j = np * 4;
      const dr = d[j] - d[i];
      const dg = d[j + 1] - d[i + 1];
      const db = d[j + 2] - d[i + 2];
      const da = d[j + 3] - d[i + 3];
      if (dr * dr + dg * dg + db * db + da * da <= tol) {
        out[np] = 1;
        queue.push(np);
      }
    }
  }
  return out;
}
function subjectHit(d, w, h) {
  const band = Math.max(2, Math.round(Math.min(w, h) * 0.03));
  const rs = [];
  const gs = [];
  const bs = [];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (!(x < band || y < band || x >= w - band || y >= h - band)) continue;
      const i = (y * w + x) * 4;
      if (d[i + 3] < 32) continue;
      rs.push(d[i]);
      gs.push(d[i + 1]);
      bs.push(d[i + 2]);
    }
  }
  if (rs.length < 16) return null;
  const med = (arr) => {
    arr.sort((a, b) => a - b);
    return arr[arr.length >> 1];
  };
  const br = med(rs);
  const bg = med(gs);
  const bb = med(bs);
  let varSum = 0;
  for (let n = 0; n < rs.length; n += 1) {
    const dr = rs[n] - br;
    const dg = gs[n] - bg;
    const db = bs[n] - bb;
    varSum += dr * dr + dg * dg + db * db;
  }
  const sigma = Math.sqrt(varSum / rs.length);
  const thr = Math.min(120, sigma * 2 + 40);
  const thr2 = thr * thr;
  const hit = new Uint8Array(w * h);
  let count = 0;
  for (let p = 0; p < w * h; p += 1) {
    const i = p * 4;
    const dr = d[i] - br;
    const dg = d[i + 1] - bg;
    const db = d[i + 2] - bb;
    if (dr * dr + dg * dg + db * db > thr2) {
      hit[p] = 1;
      count += 1;
    }
  }
  if (count === 0) return null;
  return hit;
}
function skyHit(d, w, h) {
  const hit = new Uint8Array(w * h);
  let any = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      if (d[i + 3] < 32) continue;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max === min || max === 0) continue;
      const sat = (max - min) / max;
      const val = max / 255;
      if (val < 0.35 || sat < 0.12) continue;
      const hu = max === b ? 60 * (4 + (r - g) / (max - min)) : max === g ? 60 * (2 + (b - r) / (max - min)) : 60 * (((g - b) / (max - min) + 6) % 6);
      if (hu >= 170 && hu <= 260) {
        hit[y * w + x] = 1;
        any += 1;
      }
    }
  }
  if (any === 0) return null;
  const keep = new Uint8Array(w * h);
  const stack = [];
  const topLimit = Math.max(1, Math.round(h * 0.25));
  for (let y = 0; y < topLimit; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = y * w + x;
      if (hit[p] && !keep[p]) {
        keep[p] = 1;
        stack.push(p);
      }
    }
  }
  while (stack.length > 0) {
    const p = stack.pop();
    const x = p % w;
    const y = p / w | 0;
    if (x > 0 && hit[p - 1] && !keep[p - 1]) {
      keep[p - 1] = 1;
      stack.push(p - 1);
    }
    if (x < w - 1 && hit[p + 1] && !keep[p + 1]) {
      keep[p + 1] = 1;
      stack.push(p + 1);
    }
    if (y > 0 && hit[p - w] && !keep[p - w]) {
      keep[p - w] = 1;
      stack.push(p - w);
    }
    if (y < h - 1 && hit[p + w] && !keep[p + w]) {
      keep[p + w] = 1;
      stack.push(p + w);
    }
  }
  return keep;
}
function focusHit(d, w, h, threshold) {
  return focusAreaHit(d, w, h, threshold);
}

// src/core/stackOps.ts
function lumaOf2(buf) {
  const out = new Float32Array(buf.width * buf.height);
  for (let p = 0; p < out.length; p += 1) {
    const i = p * 4;
    out[p] = 0.299 * buf.data[i] + 0.587 * buf.data[i + 1] + 0.114 * buf.data[i + 2];
  }
  return out;
}
function smoothLum(lum, w, h) {
  let cur = lum;
  for (let pass = 0; pass < 2; pass += 1) {
    const next = new Float32Array(cur.length);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let sum = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            sum += cur[yy * w + xx];
            n += 1;
          }
        }
        next[y * w + x] = sum / n;
      }
    }
    cur = next;
  }
  return cur;
}
function halve(lum, w, h) {
  const nw = Math.max(1, w >> 1);
  const nh = Math.max(1, h >> 1);
  const out = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y += 1) {
    for (let x = 0; x < nw; x += 1) {
      const x0 = x * 2;
      const y0 = y * 2;
      const a = lum[y0 * w + x0];
      const b = lum[y0 * w + Math.min(w - 1, x0 + 1)];
      const c = lum[Math.min(h - 1, y0 + 1) * w + x0];
      const d = lum[Math.min(h - 1, y0 + 1) * w + Math.min(w - 1, x0 + 1)];
      out[y * nw + x] = (a + b + c + d) / 4;
    }
  }
  return { lum: out, w: nw, h: nh };
}
function bestShift(a, b, w, h, range) {
  let best = { dx: 0, dy: 0 };
  let bestScore = Infinity;
  const step = range > 20 ? 2 : 1;
  for (let dy = -range; dy <= range; dy += step) {
    for (let dx = -range; dx <= range; dx += step) {
      let sum = 0;
      let count = 0;
      const x0 = Math.max(0, dx);
      const y0 = Math.max(0, dy);
      const x1 = Math.min(w, w + dx);
      const y1 = Math.min(h, h + dy);
      if (x1 - x0 < 8 || y1 - y0 < 8) continue;
      const sample2 = Math.max(1, Math.floor(Math.sqrt((x1 - x0) * (y1 - y0) / 6e3)));
      for (let y = y0; y < y1; y += sample2) {
        for (let x = x0; x < x1; x += sample2) {
          sum += Math.abs(a[y * w + x] - b[(y - dy) * w + (x - dx)]);
          count += 1;
        }
      }
      if (count === 0) continue;
      const score = sum / count;
      if (score < bestScore) {
        bestScore = score;
        best = { dx, dy };
      }
    }
  }
  return best;
}
function estimateShift(reference, moving, coarseRange = 64) {
  const w = Math.min(reference.width, moving.width);
  const h = Math.min(reference.height, moving.height);
  const ra = halve(
    smoothLum(lumaOf2(reference), reference.width, reference.height),
    reference.width,
    reference.height
  );
  const mb = halve(
    smoothLum(lumaOf2(moving), moving.width, moving.height),
    moving.width,
    moving.height
  );
  const ww = Math.min(ra.w, mb.w);
  const hh = Math.min(ra.h, mb.h);
  const coarse = bestShift(ra.lum, mb.lum, ww, hh, Math.max(2, Math.round(coarseRange / 2)));
  const fa = smoothLum(lumaOf2(reference), reference.width, reference.height);
  const fb = smoothLum(lumaOf2(moving), moving.width, moving.height);
  const cx = coarse.dx * 2;
  const cy = coarse.dy * 2;
  let best = { dx: cx, dy: cy };
  let bestScore = Infinity;
  for (let dy = cy - 6; dy <= cy + 6; dy += 1) {
    for (let dx = cx - 6; dx <= cx + 6; dx += 1) {
      const x0 = Math.max(0, dx);
      const y0 = Math.max(0, dy);
      const x1 = Math.min(w, w + dx);
      const y1 = Math.min(h, h + dy);
      if (x1 - x0 < 16 || y1 - y0 < 16) continue;
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          sum += Math.abs(fa[y * w + x] - fb[(y - dy) * w + (x - dx)]);
          count += 1;
        }
      }
      if (count === 0) continue;
      const score = sum / count;
      if (score < bestScore) {
        bestScore = score;
        best = { dx, dy };
      }
    }
  }
  return best;
}
function sharpnessWeights(src, radius = 6) {
  const { width: w, height: h, data } = src;
  const lum = lumaOf2(src);
  const raw = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const p2 = y * w + x;
      const lap = 4 * lum[p2] - lum[p2 - 1] - lum[p2 + 1] - lum[p2 - w] - lum[p2 + w];
      raw[p2] = Math.abs(lap);
    }
  }
  void data;
  const p = premultiply({ data: toRgba(raw), width: w, height: h });
  const blurred = boxBlurPass(p, w, h, Math.max(1, Math.round(radius)));
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) out[i] = blurred[i * 4] / 255;
  return out;
}
function toRgba(v) {
  const out = new Uint8ClampedArray(v.length * 4);
  for (let i = 0; i < v.length; i += 1) {
    out[i * 4] = v[i];
    out[i * 4 + 1] = v[i];
    out[i * 4 + 2] = v[i];
    out[i * 4 + 3] = 255;
  }
  return out;
}

// src/core/colorProfile.ts
var PROFILE_LABELS = {
  srgb: "sRGB IEC61966-2.1",
  "display-p3": "Display P3",
  "adobe-rgb": "Adobe RGB (1998)",
  gray: "\u7070\u5EA6 Gamma 2.2"
};
var TO_XYZ = {
  srgb: [0.4124564, 0.3575761, 0.1804375, 0.2126729, 0.7151522, 0.072175, 0.0193339, 0.119192, 0.9503041],
  "display-p3": [0.4865709, 0.2656677, 0.1982173, 0.2289746, 0.6917385, 0.0792869, 0, 0.0451134, 1.0439444],
  "adobe-rgb": [0.5767309, 0.185554, 0.1881852, 0.2973769, 0.6273491, 0.0752741, 0.0270343, 0.0706872, 0.9911085]
};
var FROM_XYZ = {
  srgb: [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252],
  "display-p3": [2.4934969, -0.9313836, -0.4027108, -0.829489, 1.7626641, 0.0236247, 0.0358458, -0.0761724, 0.9568845],
  "adobe-rgb": [2.041369, -0.5649464, -0.3446944, -0.969266, 1.8760108, 0.041556, 0.0134474, -0.1183897, 1.0154096]
};
function toLinear(v, profile) {
  const c = v / 255;
  if (profile === "adobe-rgb") return Math.pow(c, 2.19921875);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function fromLinear(v, profile) {
  const c = Math.max(0, v);
  if (profile === "adobe-rgb") return Math.pow(c, 1 / 2.19921875) * 255;
  const s = c <= 31308e-7 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return s * 255;
}
var clamp2553 = (v) => v < 0 ? 0 : v > 255 ? 255 : v;
function convertProfile(src, from, to) {
  const out = makeBuffer(src.width, src.height);
  if (from === to) {
    out.data.set(src.data);
    return out;
  }
  const d = src.data;
  for (let p = 0; p < src.width * src.height; p += 1) {
    const o = p * 4;
    if (from === "gray") {
      const g = d[o];
      out.data[o] = g;
      out.data[o + 1] = g;
      out.data[o + 2] = g;
      out.data[o + 3] = d[o + 3];
      continue;
    }
    const rl = toLinear(d[o], from);
    const gl = toLinear(d[o + 1], from);
    const bl = toLinear(d[o + 2], from);
    const m = TO_XYZ[from];
    const X = m[0] * rl + m[1] * gl + m[2] * bl;
    const Y = m[3] * rl + m[4] * gl + m[5] * bl;
    const Z = m[6] * rl + m[7] * gl + m[8] * bl;
    if (to === "gray") {
      const y = clamp2553(fromLinear(Y, "srgb"));
      out.data[o] = y;
      out.data[o + 1] = y;
      out.data[o + 2] = y;
      out.data[o + 3] = d[o + 3];
      continue;
    }
    const n = FROM_XYZ[to];
    const rr = n[0] * X + n[1] * Y + n[2] * Z;
    const gg = n[3] * X + n[4] * Y + n[5] * Z;
    const bb = n[6] * X + n[7] * Y + n[8] * Z;
    out.data[o] = clamp2553(fromLinear(rr, to));
    out.data[o + 1] = clamp2553(fromLinear(gg, to));
    out.data[o + 2] = clamp2553(fromLinear(bb, to));
    out.data[o + 3] = d[o + 3];
  }
  return out;
}

// src/core/photoCrop.ts
function estimateBackground(data, w, h) {
  const rs = [];
  const gs = [];
  const bs = [];
  const push = (x, y) => {
    const i = (y * w + x) * 4;
    if (data[i + 3] < 8) return;
    rs.push(data[i]);
    gs.push(data[i + 1]);
    bs.push(data[i + 2]);
  };
  const band = Math.max(1, Math.round(Math.min(w, h) * 0.02));
  for (let x = 0; x < w; x += 1) {
    for (let k = 0; k < band; k += 1) {
      push(x, k);
      push(x, h - 1 - k);
    }
  }
  for (let y = 0; y < h; y += 1) {
    for (let k = 0; k < band; k += 1) {
      push(k, y);
      push(w - 1 - k, y);
    }
  }
  if (rs.length === 0) return [255, 255, 255];
  const mid = (arr) => {
    arr.sort((a, b) => a - b);
    return arr[Math.floor(arr.length / 2)];
  };
  return [mid(rs), mid(gs), mid(bs)];
}
function findPhotoRegions(data, w, h, tolerance = 32, minArea = 5e-3) {
  const total = w * h;
  if (total === 0) return { boxes: [], singleBlob: false, background: [255, 255, 255] };
  const bg = estimateBackground(data, w, h);
  const [br, bgc, bb] = bg;
  const thr2 = tolerance * tolerance;
  const fg = new Uint8Array(total);
  for (let p = 0; p < total; p += 1) {
    const i = p * 4;
    if (data[i + 3] < 8) continue;
    const dr = data[i] - br;
    const dg = data[i + 1] - bgc;
    const db = data[i + 2] - bb;
    if (dr * dr + dg * dg + db * db > thr2) fg[p] = 1;
  }
  const parent = new Int32Array(total).fill(-1);
  const find = (a) => {
    let x = a;
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = y * w + x;
      if (!fg[p]) continue;
      parent[p] = p;
      if (x > 0 && fg[p - 1]) union(p, p - 1);
      if (y > 0 && fg[p - w]) union(p, p - w);
    }
  }
  const boxes = /* @__PURE__ */ new Map();
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = y * w + x;
      if (!fg[p] || parent[p] < 0) continue;
      const root = find(p);
      const cur = boxes.get(root);
      if (!cur) {
        boxes.set(root, { x0: x, y0: y, x1: x, y1: y, n: 1 });
      } else {
        if (x < cur.x0) cur.x0 = x;
        if (y < cur.y0) cur.y0 = y;
        if (x > cur.x1) cur.x1 = x;
        if (y > cur.y1) cur.y1 = y;
        cur.n += 1;
      }
    }
  }
  const minPixels = Math.max(16, Math.floor(total * minArea));
  const out = [];
  for (const b of boxes.values()) {
    if (b.n < minPixels) continue;
    const pad = 2;
    const x = Math.max(0, b.x0 - pad);
    const y = Math.max(0, b.y0 - pad);
    const x1 = Math.min(w - 1, b.x1 + pad);
    const y1 = Math.min(h - 1, b.y1 + pad);
    out.push({
      x,
      y,
      w: x1 - x + 1,
      h: y1 - y + 1,
      area: (x1 - x + 1) * (y1 - y + 1) / total
    });
  }
  out.sort((a, b) => Math.abs(a.y - b.y) > a.h * 0.5 ? a.y - b.y : a.x - b.x);
  const singleBlob = out.length === 0 || out.length === 1 && out[0].area > 0.82;
  return { boxes: out, singleBlob, background: bg };
}

// src/core/lut.ts
var CUBE_SIZE = 33;
function identityLut(size) {
  const width = size * size;
  const height = size;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        const x = b * size + r;
        const y = g;
        const i = (y * width + x) * 4;
        data[i] = Math.round(r / (size - 1) * 255);
        data[i + 1] = Math.round(g / (size - 1) * 255);
        data[i + 2] = Math.round(b / (size - 1) * 255);
        data[i + 3] = 255;
      }
    }
  }
  return { data, width, height };
}
function lutToCube(data, width, size, title = "Strata LUT") {
  const lines = [];
  lines.push(`TITLE "${title.replace(/"/g, "'")}"`);
  lines.push(`LUT_3D_SIZE ${size}`);
  lines.push("DOMAIN_MIN 0.0 0.0 0.0");
  lines.push("DOMAIN_MAX 1.0 1.0 1.0");
  const fmt = (v) => (v / 255).toFixed(6);
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        const x = b * size + r;
        const i = (g * width + x) * 4;
        lines.push(`${fmt(data[i])} ${fmt(data[i + 1])} ${fmt(data[i + 2])}`);
      }
    }
  }
  return `${lines.join("\n")}
`;
}
function identityCube(size) {
  const { data, width } = identityLut(size);
  return lutToCube(data, width, size, "Identity");
}

// src/core/proofread.ts
var TYPOS = {
  teh: "the",
  adn: "and",
  recieve: "receive",
  recieved: "received",
  seperate: "separate",
  definately: "definitely",
  occured: "occurred",
  untill: "until",
  wich: "which",
  thier: "their",
  becuase: "because",
  alot: "a lot",
  accomodate: "accommodate",
  arguement: "argument",
  calender: "calendar",
  enviroment: "environment",
  existance: "existence",
  goverment: "government",
  independant: "independent",
  neccessary: "necessary",
  occassion: "occasion",
  publically: "publicly",
  reccomend: "recommend",
  succesful: "successful",
  tommorow: "tomorrow",
  werid: "weird"
};
var CJK = /[\u4e00-\u9fff]/;
var LATIN = /[A-Za-z0-9]/;
function checkText(content) {
  const issues = [];
  const text = content.replace(/\r\n?/g, "\n");
  let m;
  const dupEn = /\b([A-Za-z]{2,})(\s+\1\b)/g;
  while ((m = dupEn.exec(text)) !== null) {
    issues.push({ kind: "duplicate", index: m.index, found: m[0], fix: m[1], message: "\u91CD\u590D\u8BCD" });
  }
  const dupCjk = /([\u4e00-\u9fff]{2,4})\1/g;
  while ((m = dupCjk.exec(text)) !== null) {
    issues.push({ kind: "duplicate", index: m.index, found: m[0], fix: m[1], message: "\u91CD\u590D\u8BCD" });
  }
  for (let i = 1; i < text.length; i += 1) {
    const prev = text[i - 1];
    const cur = text[i];
    if (CJK.test(prev) && LATIN.test(cur) || LATIN.test(prev) && CJK.test(cur)) {
      issues.push({
        kind: "spacing",
        index: i - 1,
        found: prev + cur,
        fix: `${prev} ${cur}`,
        message: "\u4E2D\u82F1\u6587\u4E4B\u95F4\u5EFA\u8BAE\u52A0\u7A7A\u683C"
      });
    }
  }
  const halfPunct = /[,;:!?]/g;
  while ((m = halfPunct.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 6), m.index);
    if (CJK.test(before)) {
      const map = { ",": "\uFF0C", ";": "\uFF1B", ":": "\uFF1A", "!": "\uFF01", "?": "\uFF1F" };
      issues.push({
        kind: "fullwidth",
        index: m.index,
        found: m[0],
        fix: map[m[0]],
        message: "\u4E2D\u6587\u91CC\u7528\u4E86\u534A\u89D2\u6807\u70B9"
      });
    }
  }
  const spaceRe = / {2,}/g;
  while ((m = spaceRe.exec(text)) !== null) {
    issues.push({
      kind: "doubleSpace",
      index: m.index,
      found: `${m[0].length} \u4E2A\u7A7A\u683C`,
      fix: " ",
      message: "\u591A\u4F59\u7684\u7A7A\u683C"
    });
  }
  const periodRe = /[\u4e00-\u9fff]\.(?=\s|$|[A-Za-z])/g;
  while ((m = periodRe.exec(text)) !== null) {
    issues.push({
      kind: "period",
      index: m.index + 1,
      found: "\u3002",
      fix: "\u3002",
      message: "\u4E2D\u6587\u53E5\u672B\u5EFA\u8BAE\u7528\u300C\u3002\u300D"
    });
  }
  const wordRe = /\b[A-Za-z]+\b/g;
  while ((m = wordRe.exec(text)) !== null) {
    const lower = m[0].toLowerCase();
    const right = TYPOS[lower];
    if (!right) continue;
    const fixed = m[0][0] === m[0][0].toUpperCase() ? right[0].toUpperCase() + right.slice(1) : right;
    issues.push({
      kind: "typo",
      index: m.index,
      found: m[0],
      fix: fixed,
      message: "\u5E38\u89C1\u9519\u62FC"
    });
  }
  return issues.sort((a, b) => a.index - b.index);
}
function applyFixes(content, issues) {
  let out = content;
  const sorted = issues.slice().sort((a, b) => b.index - a.index);
  for (const it of sorted) {
    const len = it.kind === "doubleSpace" ? Number.parseInt(it.found, 10) || 2 : it.found.length;
    out = out.slice(0, it.index) + it.fix + out.slice(it.index + len);
  }
  return out;
}
var ISSUE_LABEL = {
  duplicate: "\u91CD\u590D",
  spacing: "\u7A7A\u683C",
  fullwidth: "\u6807\u70B9",
  doubleSpace: "\u7A7A\u683C",
  period: "\u6807\u70B9",
  typo: "\u62FC\u5199"
};

// src/core/tracePath.ts
function traceAlphaLoops(data, width, height, threshold = 128) {
  const solid = (x, y) => x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3] >= threshold;
  const edges = /* @__PURE__ */ new Map();
  const key = (x, y) => y * (width + 1) + x;
  const addEdge = (ax, ay, bx, by) => {
    const k = key(ax, ay);
    const list = edges.get(k);
    if (list) list.push(key(bx, by));
    else edges.set(k, [key(bx, by)]);
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!solid(x, y)) continue;
      if (!solid(x, y - 1)) addEdge(x, y, x + 1, y);
      if (!solid(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1);
      if (!solid(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1);
      if (!solid(x - 1, y)) addEdge(x, y + 1, x, y);
    }
  }
  const loops = [];
  const toPt = (k) => ({ x: k % (width + 1), y: Math.floor(k / (width + 1)) });
  while (edges.size > 0) {
    const startK = edges.keys().next().value;
    const loop = [];
    let cur = startK;
    let guard = 0;
    const limit = width * height * 4 + 8;
    for (; ; ) {
      const outs = edges.get(cur);
      if (!outs || outs.length === 0) break;
      const nextK = outs.pop();
      if (outs.length === 0) edges.delete(cur);
      loop.push(toPt(cur));
      cur = nextK;
      guard += 1;
      if (guard > limit) break;
      if (cur === startK) break;
    }
    if (loop.length >= 4) loops.push(mergeCollinear(loop));
  }
  return loops;
}
function mergeCollinear(loop) {
  if (loop.length < 3) return loop;
  const out = [];
  for (let i = 0; i < loop.length; i += 1) {
    const a = out[out.length - 1] ?? loop[loop.length - 1];
    const b = loop[i];
    const c = loop[(i + 1) % loop.length];
    const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (cross !== 0) out.push(b);
  }
  return out;
}
function loopsToSvgPath(loops) {
  return loops.map((lp) => {
    const head = lp[0];
    const rest = lp.slice(1).map((p) => `L${p.x} ${p.y}`).join("");
    return `M${head.x} ${head.y}${rest}Z`;
  }).join("");
}
function loopsToSvg(loops, width, height, fill = "#000000") {
  const d = loopsToSvgPath(loops);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<path d="${d}" fill="${fill}" fill-rule="evenodd"/>`,
    "</svg>",
    ""
  ].join("\n");
}

// src/engine/gif.ts
function lzwEncode(indices, minCodeSize) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  const dict = /* @__PURE__ */ new Map();
  const bytes = [];
  let bitBuf = 0;
  let bitCnt = 0;
  const emit = (code) => {
    bitBuf |= code << bitCnt;
    bitCnt += codeSize;
    while (bitCnt >= 8) {
      bytes.push(bitBuf & 255);
      bitBuf >>= 8;
      bitCnt -= 8;
    }
  };
  if (indices.length === 0) {
    emit(clearCode);
    emit(eoiCode);
    if (bitCnt > 0) bytes.push(bitBuf & 255);
    return bytes;
  }
  emit(clearCode);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i += 1) {
    const k = indices[i];
    const key = prefix << 8 | k;
    const hit = dict.get(key);
    if (hit !== void 0) {
      prefix = hit;
      continue;
    }
    emit(prefix);
    dict.set(key, nextCode);
    if (nextCode === 1 << codeSize && codeSize < 12) codeSize += 1;
    nextCode += 1;
    if (nextCode === 4096) {
      emit(clearCode);
      dict.clear();
      nextCode = eoiCode + 1;
      codeSize = minCodeSize + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoiCode);
  if (bitCnt > 0) bytes.push(bitBuf & 255);
  return bytes;
}
function toSubBlocks(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += 255) {
    const chunk = bytes.slice(i, i + 255);
    out.push(chunk.length, ...chunk);
  }
  out.push(0);
  return out;
}
var NearestPalette = class {
  constructor(palette) {
    this.palette = palette;
  }
  palette;
  cache = /* @__PURE__ */ new Map();
  indexOf(r, g, b) {
    const key = r >> 3 << 10 | g >> 3 << 5 | b >> 3;
    const hit = this.cache.get(key);
    if (hit !== void 0) return hit;
    let best = 0;
    let bestD = Infinity;
    const pal = this.palette;
    for (let i = 0; i < pal.length; i += 1) {
      const dr = r - pal[i][0];
      const dg = g - pal[i][1];
      const db = b - pal[i][2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    this.cache.set(key, best);
    return best;
  }
};
function quantizeFrame(frame) {
  const buf = {
    data: frame.data instanceof Uint8ClampedArray ? frame.data : new Uint8ClampedArray(frame.data),
    width: frame.width,
    height: frame.height
  };
  const palette = medianCutPalette(buf, 256);
  const nearest2 = new NearestPalette(palette);
  const n = frame.width * frame.height;
  const indices = new Uint8Array(n);
  const d = buf.data;
  for (let p = 0; p < n; p += 1) {
    const i = p * 4;
    indices[p] = d[i + 3] < 8 ? 0 : nearest2.indexOf(d[i], d[i + 1], d[i + 2]);
  }
  while (palette.length < 256) palette.push([0, 0, 0]);
  return { indices, palette };
}
var U16 = (v) => [v & 255, v >> 8 & 255];
function encodeGif(frames, loop = 0) {
  if (frames.length === 0) throw new Error("\u6CA1\u6709\u53EF\u5BFC\u51FA\u7684\u5E27");
  const w = frames[0].width;
  const h = frames[0].height;
  for (const f2 of frames) {
    if (f2.width !== w || f2.height !== h) {
      throw new Error("\u5404\u5E27\u5C3A\u5BF8\u4E0D\u4E00\u81F4\uFF0C\u65E0\u6CD5\u5408\u6210 GIF");
    }
  }
  const out = [];
  out.push(71, 73, 70, 56, 57, 97);
  out.push(...U16(w), ...U16(h), 112, 0, 0);
  out.push(33, 255, 11);
  for (const c of "NETSCAPE2.0") out.push(c.charCodeAt(0));
  out.push(3, 1, ...U16(loop), 0);
  for (const frame of frames) {
    const { indices, palette } = quantizeFrame(frame);
    const delay = Math.max(2, Math.round(frame.delay * 100));
    out.push(33, 249, 4, 4, ...U16(delay), 0, 0);
    out.push(44, ...U16(0), ...U16(0), ...U16(w), ...U16(h), 135);
    for (const c of palette) out.push(c[0] & 255, c[1] & 255, c[2] & 255);
    out.push(8);
    out.push(...toSubBlocks(lzwEncode(indices, 8)));
  }
  out.push(59);
  return new Uint8Array(out);
}
function encodeGifFromBuffers(bufs, fps, loop = 0) {
  return encodeGif(
    bufs.map((b) => ({ data: b.data, width: b.width, height: b.height, delay: 1 / fps })),
    loop
  );
}
function gifHeaderInfo(bytes) {
  const dv = (i) => bytes[i] | bytes[i + 1] << 8;
  let p = 13;
  let frames = 0;
  while (p < bytes.length) {
    const b = bytes[p];
    if (b === 59) break;
    if (b === 33) {
      p += 2;
      while (bytes[p] !== 0) p += bytes[p] + 1;
      p += 1;
      continue;
    }
    if (b === 44) {
      frames += 1;
      p += 9;
      const packed = bytes[p - 1];
      if (packed & 128) p += 3 * (2 << (packed & 7));
      p += 1;
      while (bytes[p] !== 0) p += bytes[p] + 1;
      p += 1;
      continue;
    }
    p += 1;
  }
  return { w: dv(6), h: dv(8), frames };
}

// src/core/pdf.ts
function ascii(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  return s;
}
function buildPdf(pages) {
  if (pages.length === 0) throw new Error("\u6CA1\u6709\u9875\u9762\u53EF\u5BFC\u51FA");
  const chunks = [];
  let length = 0;
  const push = (data) => {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const pageObjIds = [];
  const offsets = [];
  const total = pages.length;
  let next = 3;
  const layout = pages.map((p) => {
    const pageId = next;
    const contentId = next + 1;
    const imageId = next + 2;
    next += 3;
    pageObjIds.push(pageId);
    return { pageId, contentId, imageId, page: p };
  });
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const writeObj = (id, body, stream) => {
    offsets[id] = length;
    push(`${id} 0 obj
${body}
`);
    if (stream) {
      push(`<< ${stream.dict} /Length ${stream.data.length} >>
stream
`);
      push(stream.data);
      push("\nendstream\n");
    }
    push("endobj\n");
  };
  writeObj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  writeObj(
    2,
    `<< /Type /Pages /Count ${total} /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] >>`
  );
  for (const item of layout) {
    const dpi = item.page.dpi && item.page.dpi > 1 ? item.page.dpi : 72;
    const wPt = item.page.width / dpi * 72;
    const hPt = item.page.height / dpi * 72;
    writeObj(
      item.pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt.toFixed(2)} ${hPt.toFixed(2)}] /Resources << /XObject << /Im0 ${item.imageId} 0 R >> >> /Contents ${item.contentId} 0 R >>`
    );
    const content = `q
${wPt.toFixed(2)} 0 0 ${hPt.toFixed(2)} 0 0 cm
/Im0 Do
Q
`;
    writeObj(
      item.contentId,
      "",
      { data: new TextEncoder().encode(content), dict: "" }
    );
    writeObj(
      item.imageId,
      "",
      {
        data: item.page.jpeg,
        dict: `/Type /XObject /Subtype /Image /Width ${item.page.width} /Height ${item.page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`
      }
    );
  }
  const xrefStart = length;
  const maxId = next;
  let xref = `xref
0 ${maxId}
0000000000 65535 f 
`;
  for (let i = 1; i < maxId; i += 1) {
    const off = offsets[i] ?? 0;
    xref += `${String(off).padStart(10, "0")} 00000 n 
`;
  }
  push(xref);
  push(`trailer
<< /Size ${maxId} /Root 1 0 R >>
startxref
${xrefStart}
%%EOF
`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
function pdfHead(bytes) {
  return ascii(bytes.slice(0, 8));
}
function countPdfPages(bytes) {
  const text = ascii(bytes);
  return (text.match(/\/Type \/Page[^s]/g) ?? []).length;
}
export {
  CUBE_SIZE,
  FILTER_DEFS,
  GRADE_PARAMS,
  GRADE_WHEELS,
  ISSUE_LABEL,
  PROFILE_LABELS,
  SLICER_RANGES,
  applyFixes,
  applyGrade,
  applyPalette,
  buildPdf,
  checkText,
  colorRangeHit,
  contentAwareScale,
  convertProfile,
  countPdfPages,
  curveToTable,
  displaceWithMap,
  encodeGif,
  encodeGifFromBuffers,
  energyMap,
  estimateShift,
  filterDef,
  filterParams,
  findHorizontalSeam,
  findPhotoRegions,
  findVerticalSeam,
  focusHit,
  getTextureMap,
  gifHeaderInfo,
  glass,
  gradeIsNeutral,
  growHit,
  identityCube,
  identityLut,
  insertHorizontalSeam,
  insertVerticalSeam,
  loopsToSvg,
  loopsToSvgPath,
  lutToCube,
  lzwEncode,
  medianCutPalette,
  mlsWarp,
  neutralGrade,
  pdfHead,
  quantizeTo8,
  reedGlass,
  registerTextureMap,
  removeHorizontalSeam,
  removeVerticalSeam,
  sharpnessWeights,
  skyHit,
  splitChannels,
  subjectHit,
  textureMapName,
  toBitmap,
  toCmyk,
  toDuotone,
  toIndexed,
  toLab,
  traceAlphaLoops
};
