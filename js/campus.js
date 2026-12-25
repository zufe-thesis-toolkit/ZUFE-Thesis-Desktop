// The two illustrations are also the input to this renderer. Each sample
// represents a small elliptical ink mark, oriented along a local edge.
(() => {
  "use strict";

  const intro = document.querySelector(".intro");
  const stage = intro.querySelector(".campus");
  const pictures = [...stage.querySelectorAll("img[data-file]")];
  const canvas = document.getElementById("campus");
  const { motion, saveData, downloads } = site;
  if (saveData || location.protocol === "file:") return;

  function sample(image, side, width) {
    const height = Math.round(width * image.naturalHeight / image.naturalWidth);
    const sheet = document.createElement("canvas");
    sheet.width = width;
    sheet.height = height;
    const ctx = sheet.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const points = new Float32Array(width * height * 8);
    let seed = 131 + side;
    const rand = () => (seed = 48271 * seed % 2147483647) / 2147483647;
    let n = 0;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = (width * y + x) * 4;
        // Most of the sky is empty. Dark blue strokes carry more pigment.
        const depth = (255 - pixels[i]) / 255;
        if (depth < .065 || depth < .12 && rand() > depth * 7) continue;
        const gx = pixels[i + 4] - pixels[i - 4];
        const gy = pixels[i + width * 4] - pixels[i - width * 4];
        const length = Math.sqrt(gx * gx + gy * gy);
        const spread = length > 30 ? .19 : .51;
        points[n++] = (x + .5 + (rand() - .5) * spread) / width;
        points[n++] = (y + .5 + (rand() - .5) * spread) / height;
        points[n++] = side;
        points[n++] = depth;
        points[n++] = length > 12 ? gx / length : 0;
        points[n++] = length > 12 ? gy / length : 1;
        points[n++] = rand();
        points[n++] = rand();
      }
    }
    return points.subarray(0, n);
  }

  const vertex = `#version 300 es
    precision highp float;
    layout(location=0) in vec4 point;
    layout(location=1) in vec4 brush;
    uniform vec2 viewport, cursor, trail;
    uniform vec4 bounds[2];
    uniform float density, spacing, radius, strength, reveal;
    out vec4 ink;
    out vec3 stroke;

    void main() {
      vec4 box = bounds[int(point.z)];
      vec2 p = box.xy + point.xy * box.zw;
      float water = smoothstep(.668, .706, point.y);
      float pigment = point.w;
      float z = clamp(.23 * point.y + .73 * pigment + .27 * brush.w, .1, 1.);
      float phase = 6.283185 * brush.z;
      vec2 jitter = vec2(cos(phase), sin(phase));
      float loose = smoothstep(.64, 1., brush.w);

      // Interpolate a stroke between the pointer and its lagging position.
      // A quick pass pulls the foreground further than a stationary pointer.
      vec2 sweep = cursor - trail;
      float path = clamp(dot(p - trail, sweep) / (dot(sweep, sweep) + .01), 0., 1.);
      vec2 delta = p - (trail + path * sweep);
      float travel = length(sweep) / radius;
      float speed = min(1., travel);
      float weight = exp(-dot(delta, delta) / (radius * radius * .44))
                     * strength * mix(.46, 1., path);
      vec2 drag = sweep * (.79 + 2.5 * loose * z) / (1. + travel);
      vec2 swirl = vec2(delta.y, -delta.x) * (.11 + speed * .47) * (.48 + loose);
      // Particles near the same line of motion flow together. Pin the bank
      // and flatten the reflected strokes where the gust crosses the lake.
      vec2 normal = vec2(-sweep.y, sweep.x) / max(length(sweep), 1.);
      float wave = sin(5. * dot(delta, normal) / radius - 2. * path);
      vec2 flow = normal * (.08 + .15 * speed) * wave * smoothstep(0., .12, travel);
      vec2 gust = delta * (.06 + .68 * loose) + swirl + drag;
      gust += radius * ((.75 + loose) * flow + loose * (jitter * (.09 + .12 * speed) - vec2(0., .29)));
      gust.y *= 1. - .8 * water;
      p += weight * gust;

      // A brief, staggered arrival follows the waterline towards the buildings.
      float delay = point.y * .23 + .3 * brush.w;
      float fade = 1. - smoothstep(delay, delay + .47, reveal);
      p += fade * (box.z * .085) * (jitter * loose + vec2(point.z - .5, -.28));
      float size = spacing * (2.92 + brush.z * .49 + .31 * pigment);
      float flatten = .46 + 1.38 * water;
      size *= 1. + (.26 + .54 * loose) * weight + .23 * water;
      gl_Position = vec4(p / viewport * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
      gl_PointSize = max(1.6, size * density);
      stroke = vec3(brush.xy, flatten);
      float mixBlue = clamp(.54 * brush.w + .27 * water + .28 * brush.z + .51 * weight, 0., 1.);
      vec3 blue = mix(vec3(.01, .22, .73), vec3(.04, .64, 1.), mixBlue);
      float opacity = pigment * (.66 + .35 * z);
      opacity *= (1. - .52 * fade) * (1. - .18 * weight) * (1. - .35 * water);
      opacity *= smoothstep(.0, .135, point.y) * (1. - smoothstep(.87, .99, point.y));
      ink = vec4(blue, opacity);
    }`;

  const fragment = `#version 300 es
    precision mediump float;
    in vec4 ink;
    in vec3 stroke;
    out vec4 color;
    void main() {
      vec2 p = gl_PointCoord - vec2(.5);
      float d = dot(p, stroke.xy);
      float a = ink.a * exp(-17. * (dot(p, p) + stroke.z * d * d));
      color = vec4(ink.rgb * a, a);
    }`;

  function renderer(gl) {
    const program = gl.createProgram();
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    let columns = 0, count = 0;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const channel of [0, 1]) {
      gl.enableVertexAttribArray(channel);
      gl.vertexAttribPointer(channel, 4, gl.FLOAT, false, 32, 16 * channel);
    }

    const uniform = name => gl.getUniformLocation(program, name);
    const cursor = uniform("cursor");
    const trail = uniform("trail");
    const strength = uniform("strength");
    const reveal = uniform("reveal");
    function resample(width) {
      // Keep a stable dot pattern while resizing, but rebuild it after a big
      // change, such as rotating a phone or moving to a larger display.
      const target = Math.min(730, Math.max(300, Math.round(width * 1.08)));
      if (columns && target < columns * 1.35 && target > columns / 1.35) return;
      const clouds = pictures.map((image, side) => sample(image, side, target));
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, clouds[0].byteLength + clouds[1].byteLength, gl.STATIC_DRAW);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, clouds[0]);
      gl.bufferSubData(gl.ARRAY_BUFFER, clouds[0].byteLength, clouds[1]);
      count = (clouds[0].length + clouds[1].length) / 8;
      columns = target;
    }
    function size() {
      const rect = stage.getBoundingClientRect();
      const density = Math.min(devicePixelRatio, 2, Math.sqrt(3100000 / (rect.width * rect.height)));
      canvas.width = Math.round(rect.width * density);
      canvas.height = Math.round(rect.height * density);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uniform("viewport"), rect.width, rect.height);
      gl.uniform1f(uniform("density"), density);
      const boxes = pictures.map(image => image.getBoundingClientRect());
      resample(boxes[0].width);
      gl.uniform4fv(uniform("bounds[0]"), boxes.flatMap(b => [b.left - rect.left, b.top - rect.top, b.width, b.height]));
      gl.uniform1f(uniform("spacing"), boxes[0].width / columns);
      gl.uniform1f(uniform("radius"), Math.min(122, boxes[0].width * .24));
    }
    function draw(hand, amount) {
      gl.uniform2f(cursor, hand.x, hand.y);
      gl.uniform2f(trail, hand.tx, hand.ty);
      gl.uniform1f(strength, hand.power);
      gl.uniform1f(reveal, amount);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.POINTS, 0, count);
    }
    return { size, draw };
  }

  const hand = { x: 0, y: 0, tx: 0, ty: 0, power: 0, active: false };
  let scene, started, previous, frame;
  let visible = true;
  let resized = true;
  // init() handles motion preference changes. Reading the media query from
  // inside a drawing frame can consume its pending change event in Chrome.
  const enabled = () => !canvas.hidden && !document.hidden && !downloads.open && visible;

  function wake() {
    if (scene && !frame && enabled()) frame = requestAnimationFrame(draw);
  }
  function draw(now) {
    frame = 0;
    if (!enabled() || !scene) return;
    if (resized) {
      try {
        scene.size();
      } catch {
        scene = null;
        return fallback();
      }
      resized = false;
    }
    started ??= now;
    const amount = Math.min(1, (now - started) / 1100);
    const dt = Math.min(.045, (now - previous) / 1000 || .016);
    previous = now;
    const ease = 1 - Math.exp(-8 * dt);
    hand.tx += (hand.x - hand.tx) * ease;
    hand.ty += (hand.y - hand.ty) * ease;
    // A still pointer lets the facade re-form, even before leaving the banner.
    const target = hand.active && now - hand.lastMove < 110 ? 1 : 0;
    hand.power += (target - hand.power) * ease;
    const moving = Math.abs(hand.x - hand.tx) + Math.abs(hand.y - hand.ty) > .25;
    const fading = Math.abs(target - hand.power) > .002;
    if (!fading) hand.power = target;
    scene.draw(hand, amount);
    if (!stage.classList.contains("live")) stage.classList.add("live");
    if (amount < 1 || moving || fading || target) wake();
  }

  function fallback() {
    canvas.hidden = true;
    stage.classList.remove("live");
    hand.active = false;
    hand.power = 0;
  }
  function init() {
    if (motion.matches) return fallback();
    if (!pictures.every(image => image.complete && image.naturalWidth > 0)) return;
    try {
      const context = canvas.getContext("webgl2", { antialias: false, depth: false, powerPreference: "low-power" });
      if (!context || context.isContextLost()) return fallback();
      scene ??= renderer(context);
      canvas.hidden = false;
      resized = true;
      wake();
    } catch (error) {
      fallback();
      console.warn("校园插画使用静态模式。", error);
    }
  }
  function touch(event) {
    if (!scene || !event.isPrimary || !enabled()) return;
    const rect = stage.getBoundingClientRect();
    hand.x = event.clientX - rect.left;
    hand.y = event.clientY - rect.top;
    if (!hand.active || performance.now() - hand.lastMove > 220) {
      hand.tx = hand.x;
      hand.ty = hand.y;
    }
    hand.active = true;
    hand.lastMove = performance.now();
    wake();
  }
  function release() {
    hand.active = false;
    wake();
  }
  intro.addEventListener("pointermove", touch, { passive: true });
  intro.addEventListener("pointerdown", touch, { passive: true });
  intro.addEventListener("pointerleave", release);
  intro.addEventListener("pointercancel", release);
  intro.addEventListener("pointerup", event => { if (event.pointerType !== "mouse") release(); });
  window.addEventListener("blur", release);
  window.addEventListener("scroll", () => { if (hand.active) release(); }, { passive: true });
  document.addEventListener("visibilitychange", release);
  new MutationObserver(release).observe(downloads, { attributes: true, attributeFilter: ["open"] });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) wake();
  }).observe(intro);
  new ResizeObserver(() => { resized = true; wake(); }).observe(stage);
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    scene = null;
    fallback();
  });
  canvas.addEventListener("webglcontextrestored", init);
  motion.addEventListener("change", init);
  for (const image of pictures) image.addEventListener("load", init, { once: true });
  init();
})();
