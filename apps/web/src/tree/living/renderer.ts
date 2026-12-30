import { atlas, mountains, understory, barkField } from "./textures";
import { VS, FS, fullVS, sky } from "./shaders";
const { cos, sin } = Math;
export type Light = { sun: number; inner: number; wind: number[]; warmth: number };
export type Renderer = ReturnType<typeof renderer>;
export type Mesh = ReturnType<Renderer["bake"]>;
export function renderer(canvas: HTMLCanvasElement, poster = false) {
  const context = canvas.getContext("webgl2", { alpha: poster, antialias: true, preserveDrawingBuffer: poster });
  if (!context) throw Error("WebGL2 unavailable");
  const gl = context;
  function program(v: string, f: string) {
    const pr = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, v],
      [gl.FRAGMENT_SHADER, f],
    ] as const) {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(sh) ?? "WebGL shader");
      gl.attachShader(pr, sh);
      gl.deleteShader(sh);
    }
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(pr) ?? "WebGL program");
    const location = (name: string) => gl.getUniformLocation(pr, name);
    return {
      program: pr,
      cam: location("cam"),
      basis: location("basis"),
      world: location("world"),
      kind: location("kind"),
      frame: location("frame"),
      sweep: location("sweep"),
      signalLight: location("signalLight"),
      wind: location("wind"),
      fit: location("fit"),
    };
  }
  const art = program(VS, FS),
    bg = program(fullVS, sky);
  const textures = [atlas(gl), mountains(gl), understory(gl), barkField(gl)];
  gl.useProgram(art.program);
  gl.uniform1i(gl.getUniformLocation(art.program, "bark"), 4);
  const gaps = gl.createTexture();
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, gaps);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([191, 191, 191, 255]),
  );
  gl.activeTexture(gl.TEXTURE0);
  let stripWidth = 0;
  function sampleOpening() {
    gl.activeTexture(gl.TEXTURE3);
    const y = Math.min(canvas.height - 32, Math.round(0.771 * canvas.height) - 16);
    if (stripWidth !== canvas.width) {
      stripWidth = canvas.width;
      // The opaque default framebuffer is RGB, so the copy must also be RGB.
      gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB, 0, y, stripWidth, 32, 0);
    } else gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, y, stripWidth, 32);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE0);
  }
  for (const u of [art, bg]) {
    gl.useProgram(u.program);
    gl.uniform1i(gl.getUniformLocation(u.program, "shadeMap"), 2);
    gl.uniform1i(gl.getUniformLocation(u.program, "gapMap"), 3);
  }
  let wind = [0, 0, 0, 0];
  gl.useProgram(bg.program);
  gl.uniform1i(gl.getUniformLocation(bg.program, "horizon"), 1);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let seconds = 0;
  function setup(
    u: typeof art,
    yaw: number,
    pitch: number,
    near: number,
    fade: number,
    warmth: number,
    amount: number,
  ) {
    gl.useProgram(u.program);
    gl.uniform2f(u.frame, canvas.width, canvas.height);
    if (u.fit) {
      const scale = Math.min(canvas.width / 390, canvas.height / 844);
      gl.uniform2f(u.fit, (390 * scale) / canvas.width, (844 * scale) / canvas.height);
    }
    gl.uniform4f(u.basis, cos(yaw), sin(yaw), pitch, seconds);
    gl.uniform4f(u.world, near, fade, warmth, amount);
    gl.uniform4fv(u.wind, wind);
  }
  function field(phase: number, yaw: number, near: number, warmth: number, amount: number) {
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);
    setup(bg, yaw, 0, near, 1, warmth, amount);
    gl.uniform1i(bg.kind, phase);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function mesh(input: number[], type: number, idx: number[]) {
    const vertices = new Float32Array(input),
      count = vertices.length / 12,
      indexCount = type === 0 ? idx.length : 0;
    const data = type === 1 ? vertices : new Float32Array(0);
    const vao = gl.createVertexArray(),
      buffer = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, type === 1 ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 48, i * 12);
      if (type !== 0) gl.vertexAttribDivisor(i, 1);
    }
    let element: WebGLBuffer | null = null;
    if (type === 0) {
      element = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, element);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW);
    }
    // Alpha blending, back to front. Do not write depth at translucent edges.
    // Two linear passes replace a per-frame comparison sort.
    const sorted = new Float32Array(type === 1 ? data.length : 0),
      heads = new Int32Array(type === 1 ? 1536 : 0),
      links = new Int32Array(type === 1 ? count : 0);
    let angle = NaN;
    function order(yaw: number, pitch: number) {
      if (type !== 1 || (Math.abs(yaw - angle) < 0.0002 && pitch === 0)) return;
      const ca = cos(yaw),
        sa = sin(yaw);
      heads.fill(-1);
      for (let i = 0; i < count; i++) {
        const j = i * 12,
          z = data[j + 2] * ca - data[j] * sa;
        const bin = Math.min(
          1535,
          Math.max(0, (905 + (pitch ? z * cos(pitch) - (data[j + 1] - 422) * sin(pitch) : z)) | 0),
        );
        links[i] = heads[bin];
        heads[bin] = i;
      }
      let cursor = 0;
      for (let k = 0; k < heads.length; k++)
        for (let i = heads[k]; i !== -1; i = links[i]) {
          for (let l = i * 12; l < i * 12 + 12; l++) sorted[cursor++] = data[l];
        }
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, sorted);
      angle = yaw;
    }
    return {
      draw(yaw: number, pitch = 0) {
        order(yaw, pitch);
        gl.uniform1i(art.kind, type);
        gl.bindVertexArray(vao);
        if (type === 0) gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_INT, 0);
        else gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      },
      free() {
        gl.deleteVertexArray(vao);
        gl.deleteBuffer(buffer);
        if (element) gl.deleteBuffer(element);
      },
    };
  }
  return {
    dispose() {
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.useProgram(null);
      for (const tex of [...textures, gaps]) gl.deleteTexture(tex);
      gl.deleteProgram(bg.program);
      gl.deleteProgram(art.program);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
    tick(t: number, owner = -1, age = 0, pinned = false) {
      seconds = t;
      gl.useProgram(art.program);
      gl.uniform3f(art.signalLight, owner, age, pinned ? 1 : 0);
    },
    orient(state: number[]) {
      wind = state;
    },
    begin(amount = 1, yaw = 0, near = 0, warmth = 0) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      field(0, yaw, near, warmth, amount);
    },
    finish(yaw: number, near: number, warmth: number) {
      if (near > 0.001) sampleOpening();
      field(1, yaw, near, warmth, 1);
    },
    blendLight(oldLight: Light, newLight: Light, amount: number) {
      // Read the composite only once. Crossfade each habitat's actual
      // shafts, rather than switching masks half way through the dolly.
      if (oldLight.inner || amount > 0) sampleOpening();
      for (const [state, strength] of [
        [oldLight, 1 - amount],
        [newLight, amount],
      ] as const) {
        if (strength <= 0) continue;
        wind = state.wind;
        field(1, state.sun, state.inner, state.warmth, strength);
      }
    },
    bake(parts: number[][], idx: number[], near: boolean, warmth: number) {
      const partsLight = parts[3].length > 0;
      const objects = parts.map((p, i) => mesh(p, i, idx));

      return {
        draw(cam: number[], yaw: number, pitch: number, alpha = 1, reveal = 1, q = 0) {
          if (alpha < 0.003) return;
          gl.enable(gl.DEPTH_TEST);
          gl.depthMask(true);
          setup(art, yaw, pitch, near ? 1 : 0, reveal, warmth, alpha);
          gl.uniform1f(art.sweep, q);
          gl.uniform4fv(art.cam, cam);

          objects[0].draw(yaw);
          gl.depthMask(false);
          objects[1].draw(yaw, 0);
          if (reveal > 0.98) objects[2].draw(yaw);
          if (partsLight && reveal > 0.52) objects[3].draw(yaw);
        },
        free() {
          for (const m of objects) m.free();
        },
      };
    },
  };
}
