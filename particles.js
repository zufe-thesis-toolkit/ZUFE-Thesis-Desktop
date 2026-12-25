// A small, self-contained WebGL scene. The book, diagrams and orbit are all
// generated here, so the player never waits for a model, font or texture.
(() => {
  "use strict";
  const canvas = document.querySelector("#dust");
  const sky = document.querySelector(".sky");
  const player = document.querySelector("#demo");
  const dialog = document.querySelector("#downloads");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const tau = 2 * Math.PI;
  const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(x, hi));
  const smooth = p => p * p * (3 - 2 * p);
  const count = innerWidth < 720 ? 28000 : 64000;

  // A fixed seed gives consecutive frames the same distribution of page edges,
  // flecks of ink and dust. The fourth coordinate represents optical density.
  function cloud(topic) {
    let seed = 137;
    const random = () => (seed = 16807 * seed % 2147483647) / 2147483647;
    const signed = () => 2 * random() - 1;
    const normal = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(tau * random());
    const either = () => random() < .5 ? -1 : 1;
    const data = new Float32Array(4 * count);
    let cursor = 0;

    function point(x, y, z, ink, spread = .004) {
      const haze = random() > .88;
      const sigma = haze ? .116 * random() : spread;
      data[cursor++] = x + normal() * sigma;
      data[cursor++] = y + normal() * sigma;
      data[cursor++] = z + normal() * sigma;
      data[cursor++] = haze ? ink * .55 : ink;
    }

    function spiral() {
      const r = 1.68 * Math.pow(random(), 1.42);
      const phi = (either() + 1) * Math.PI / 2 + 4 * Math.log(.33 + r) + normal() * .28;
      point(r * Math.cos(phi), normal() * (.18 - r * .065), r * Math.sin(phi), .62, .034);
    }

    // Curved leaves share a binding along the Z axis. The page surfaces are
    // sampled more sparsely than their cut edges and printed lines.
    function book() {
      const side = either();
      const r = random();
      const layer = r < .19 ? 0 : r < .6 ? Math.floor(random() * 6 + 1) / 6 : 1;
      const lift = r < .67 ? 0 : (r < .85 ? .35 : .85) * (side > 0 ? 1 : .75);
      let u = random(), v = signed();
      let ink = .33;
      const mark = random();
      if (mark < .28) {
        v = either();
        ink = 1;
      } else if (mark < .41) {
        u = 1;
        ink = .94;
      } else if (mark < .47) {
        u = 0;
        ink = .7;
      } else if (mark < .68 && layer === 1) {
        const line = Math.floor(random() * 12);
        u = .125 + u * (line % 4 === 3 ? .52 : .73);
        v = -.78 + line * .137;
        ink = .65;
      }
      const width = 1.075 - .072 * layer - .24 * lift;
      const x = side * u * width;
      const z = v * (.714 - .024 * layer);
      const arch = Math.sin(Math.PI * u);
      const y = -.29 + layer * .088 + .13 * (1 - Math.exp(-5 * u))
        + layer * (.24 * arch + .12 * u) + lift * (.69 * u + .09 * arch) + .04 * u * v;
      point(x, y, z, ink, .0055);
    }

    function chapters() {
      const n = Math.floor(random() * 3) - 1;
      let u = signed(), v = signed();
      const k = random();
      if (k < .3) v = either();
      else if (k < .5) u = either();
      else if (k < .79) {
        const row = Math.floor(random() * 6);
        v = -.66 + .245 * row;
        u = -.71 + random() * (row % 3 === 0 ? .85 : 1.44);
      }
      point(.77 * u + n * .095, n * .475, .62 * v, k < .5 ? .94 : k < .79 ? .6 : .22);
    }

    // Make solid strokes with depth, including the serif of the summation sign.
    const strokes = {
      markdown: [[-.18,.57,-.37,-.57],[.37,.57,.18,-.57],[-.54,.2,.63,.2],[-.63,-.2,.54,-.2]],
      equations: [[-.5,.61,.5,.61],[.5,.61,.51,.37],[-.5,.61,.035,-.015],[.035,-.015,-.51,-.61],[-.51,-.61,.5,-.61],[.5,-.61,.53,-.38]],
      code: [[-.46,.37,-.94,0],[-.94,0,-.46,-.37],[.46,.37,.94,0],[.94,0,.46,-.37],[.21,.56,-.21,-.56]],
      references: [[-.44,.54,-.74,.54],[-.74,.54,-.74,-.54],[-.74,-.54,-.44,-.54],[.44,.54,.74,.54],[.74,.54,.74,-.54],[.74,-.54,.44,-.54],[-.17,.25,.02,.4],[.02,.4,.02,-.4],[-.19,-.4,.23,-.4]],
    };
    function type() {
      const paths = strokes[topic];
      const [x, y, endX, endY] = paths[Math.floor(random() * paths.length)];
      const u = random(), a = Math.atan2(endY - y, endX - x);
      const depth = random() < .5;
      const w = .068 * (depth ? signed() : either());
      const z = .132 * (depth ? either() : signed());
      point(x + u * (endX - x) - w * Math.sin(a), y + u * (endY - y) + w * Math.cos(a),
        z, depth ? .46 : .56, .011);
    }

    function table() {
      const k = random(), row = Math.floor(random() * 4), col = Math.floor(random() * 4);
      let u = signed(), v = signed();
      if (k < .24) u = either();
      else if (k < .48) v = either();
      point(.43 * (col - 1.5) + u * .186, .303 * (1.5 - row) + v * .12,
        .08 * signed() + (row ? 0 : .09), k < .48 ? .9 : row ? .24 : .55);
    }

    function landscape() {
      const k = random(), u = signed();
      if (k < .15) return point(.94 * u, .57 * either(), 0, .8);
      if (k < .25) return point(.94 * either(), .57 * u, 0, .8);
      if (k < .37) {
        const a = random() * tau, r = .121 * Math.sqrt(random());
        return point(-.44 + r * Math.cos(a), .235 + r * Math.sin(a), 0, .64);
      }
      const peak = Math.max(.37 - Math.abs(u - .34) * 1.12, .01 - Math.abs(u + .41) * .98);
      const y = Math.max(-.57, peak);
      const offset = random() < .26 ? 0 : random();
      point(u * .94, y - offset * (y + .57), .2 * Math.sin(3 * offset), offset ? .32 : .88, .006);
    }

    const sample = { galaxy: spiral, properties: book, chapters, images: landscape, tables: table }[topic] || type;
    while (cursor < data.length) sample();
    return data;
  }

  const vertex = `#version 300 es
    precision highp float;
    in vec4 previous, next, seed;
    uniform vec2 screen, origin, cursor, velocity, tilt;
    uniform float scale, ratio, progress, clock, reach, drag, wings, margin, lift;
    out vec4 ink;
    out vec2 axis;

    mat2 turn(float angle) {
      float s = sin(angle), c = cos(angle);
      return mat2(c, s, -s, c);
    }
    void main() {
      const float tau = 6.2831853;
      bool ring = seed.a > .665;
      float phase = seed.x * tau;
      float t = smoothstep(.14 * seed.z, .82 + .18 * seed.y, progress);
      float scatter = sin(t * 3.14159);
      vec4 mark = mix(previous, next, t);
      vec3 p = mark.xyz;
      float shade = mark.w;
      float bright = .5 + .5 * sin(clock * (1. + 1.8 * seed.w) + 4. * phase);
      float inkMix;

      if (ring) {
        // Two rotating spiral arms, tilted towards the reader.
        float tail = seed.z * seed.z;
        float angle = 3.35 * seed.x + (seed.a > .835 ? 3.14159 : 0.)
                    + clock * .17 + seed.y * .12 + scatter * (1. + seed.y);
        float radius = .87 + 1.08 * seed.x + (seed.y - .5) * (.055 + tail * .94);
        vec2 ellipse = vec2(cos(angle), sin(angle));
        p = vec3(ellipse.x * radius, (seed.y - .5) * (.056 + tail * .75), ellipse.y * radius);
        p.y += .07 * sin(4. * angle + clock * .8 + tail * 6.);
        p.yz = turn(.265 + tilt.y * .32 + .045 * sin(.39 * clock)) * p.yz;
        p.xy = turn(.21 + tilt.x * .25) * p.xy;
        shade = (.28 + .4 * bright) * (1. - .38 * seed.x);
        shade *= smoothstep(0., .23, seed.x) * (1. - smoothstep(.78, 1., seed.x));
        if (p.z < 0.) shade *= .67;
        inkMix = .42 + .47 * sin(angle + 1.7);
      } else {
        // The fold of each leaf is attached to the spine. Only its edge lifts.
        p.y += lift * sin(clock * .98 + p.z * 1.1 + p.y * 2.) * .072 * abs(p.x);
        p.xz = turn(-.38 + .16 * sin(.44 * clock) + tilt.x) * p.xz;
        p.yz = turn(tilt.y + .048 * sin(.68 * clock)) * p.yz;
        p.xy = turn(.018 * sin(.53 * clock) - .065 * lift) * p.xy;
        inkMix = clamp(.39 + .33 * p.x - .32 * p.z + .24 * p.y + .12 * seed.z, 0., 1.);
        p.xy += vec2(sin(phase + clock * .88), cos(phase + clock)) * (.002 + seed.y * .004);
        p.xy += vec2(cos(phase), sin(phase)) * scatter * (.1 + .41 * seed.y);
        p.xy = turn(scatter * (.42 + .86 * seed.z)) * p.xy;
        shade *= 1. - .5 * scatter;
      }
      float depth = 4.5 / (4.5 - p.z);
      vec2 q = p.xy * depth;
      vec2 at = origin + vec2(q.x, -q.y) * scale;
      float opacity = smoothstep(-1.87, -1.3, q.x) * (1. - smoothstep(1.6, 2.05, q.x));

      // As the viewer comes into view the same particles stream along its edges.
      if (wings > 0.) {
        float side = seed.y < .5 ? -1. : 1.;
        float v = seed.z;
        float y = (v * 1.38 - .19) * screen.y;
        float wave = v * 9.2 + .32 * clock + side * 1.7 + seed.a * 1.4;
        float radius = (.5 + .55 * sin(wave)) * margin;
        float x = radius + (seed.x - .5) * (32. + 2.6 * margin * pow(seed.a, 3.));
        vec2 flow = vec2(side < 0. ? x : screen.x - x, y + 12. * sin(phase + clock));
        at = mix(at, flow, wings);
        opacity = mix(opacity, min(.36, .0018 * margin), wings);
        opacity *= 1. - .9 * sin(wings * 3.14159);
      }

      // A soft vortex around the pointer. Dragging exerts a stronger pull.
      vec2 delta = at - cursor;
      float influence = exp(-dot(delta, delta) / max(1., scale * scale * .26)) * reach;
      vec2 force = turn(.5 + drag * 2.2) * delta - delta;
      at += influence * (force + delta * .44 + velocity * (.55 + seed.x));
      float size = (1.9 + 2.4 * seed.y + 2.5 * pow(seed.z, 13.)) * depth;
      if (ring) size *= 1.06;
      size *= clamp(scale / 168., .63, 1.24);
      gl_PointSize = max(1., size * ratio);
      gl_Position = vec4(at / screen * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
      axis = vec2(cos(phase), sin(phase));
      vec3 color = mix(vec3(.018, .218, .76), vec3(.035, .473, 1.), inkMix);
      color = mix(color, vec3(.04, .77, .94), smoothstep(.79, 1., inkMix) * .73);
      ink = vec4(color, opacity * shade * (.62 + .37 * bright));
    }`;

  const fragment = `#version 300 es
    precision mediump float;
    in vec4 ink;
    in vec2 axis;
    out vec4 pixel;
    void main() {
      vec2 q = gl_PointCoord - vec2(.5);
      float d = dot(q, axis);
      float a = ink.a * exp(-17. * (dot(q, q) + .66 * d * d));
      pixel = vec4(ink.rgb * a, a);
    }`;

  function renderer(gl) {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program));
    }
    gl.useProgram(program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(program, i);
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    const attribute = name => {
      const id = gl.getAttribLocation(program, name);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(id);
      gl.vertexAttribPointer(id, 4, gl.FLOAT, false, 0, 0);
      return data => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      };
    };
    const seeds = new Float32Array(count * 4);
    let random = 125;
    for (let i = 0; i < seeds.length; i++) seeds[i] = (random = 48271 * random % 2147483647) / 2147483647;
    attribute("seed")(seeds);
    const setFrom = attribute("previous");
    const setTo = attribute("next");
    let density, width, height;
    function size() {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      density = Math.min(devicePixelRatio, 2, Math.sqrt(3300000 / (width * height)));
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uniforms.screen, width, height);
      gl.uniform1f(uniforms.ratio, density);
    }
    function draw(state, hand, amount) {
      gl.uniform2f(uniforms.origin, state.x, state.y);
      gl.uniform1f(uniforms.scale, state.scale);
      gl.uniform1f(uniforms.margin, state.margin);
      gl.uniform1f(uniforms.wings, state.wings);
      gl.uniform2f(uniforms.cursor, hand.x, hand.y);
      gl.uniform2f(uniforms.velocity, hand.vx, hand.vy);
      gl.uniform2f(uniforms.tilt, hand.yaw, hand.pitch + state.pitch);
      gl.uniform1f(uniforms.drag, hand.press);
      gl.uniform1f(uniforms.reach, hand.reach);
      gl.uniform1f(uniforms.clock, state.time);
      gl.uniform1f(uniforms.lift, state.lift);
      gl.uniform1f(uniforms.progress, amount);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.POINTS, 0, count);
    }
    return { setFrom, setTo, size, draw };
  }

  const hand = {
    x: 0, y: 0, vx: 0, vy: 0, reach: 0, press: 0, pitch: 0, yaw: 0,
    hover: false, down: false, dx: 0, dy: 0,
  };
  const pitch = { galaxy: .64, properties: .52, chapters: .51, tables: .27 };
  const state = { time: 0 };
  let gl, scene, resources, frame, last, elapsed, current, topic, fromPitch, fromLift, pending;
  let visible, resize = true, layout = true;

  function measure() {
    const box = sky.getBoundingClientRect();
    state.margin = player.getBoundingClientRect().left;
    state.x = box.left + box.width * .51;
    state.y = box.top + box.height * .5;
    state.scale = Math.min(box.width / 3.65, box.height / 2.55);
    state.wings = smooth(clamp((scrollY - 10) / Math.max(1, scrollY + box.bottom - 95)));
    visible = box.bottom > 0 || state.margin > 36;
    layout = false;
  }

  function select(name, start = false) {
    if (!start && topic === name) return;
    if (start) {
      current = cloud("galaxy");
      state.pitch = pitch.galaxy;
      state.lift = 0;
    }
    scene.setFrom(current);
    fromPitch = state.pitch;
    fromLift = state.lift;
    current = cloud(name);
    scene.setTo(current);
    elapsed = start ? -.18 : 0;
    topic = name;
  }

  function render(now) {
    frame = 0;
    if (document.hidden || player.classList.contains("theater") || !scene) return;
    const animating = player.hasAttribute("data-playing") && !dialog.open;
    // The wisps in the margins move slowly. Keep the hero and dragging smooth
    // without driving a full-screen canvas at the monitor's maximum refresh rate.
    if (animating && !resize && !layout && !hand.down && !hand.hover
        && now - last < (state.wings > .99 ? 31 : 14)) {
      wake();
      return;
    }
    if (resize) {
      scene.size();
      resize = false;
      layout = true;
    }
    if (layout) measure();
    if (pending && (elapsed > .91 || !visible)) {
      select(pending);
      pending = null;
    }
    const dt = Math.min(.05, (now - last) / 1000 || 0);
    last = now;
    state.time += animating ? dt : 0;
    elapsed += dt;
    const t = clamp(elapsed / 1.24);
    state.pitch = fromPitch + ((pitch[topic] ?? .04) - fromPitch) * smooth(t);
    state.lift = fromLift + ((topic === "properties" ? 1 : 0) - fromLift) * smooth(t);
    const ease = 1 - Math.exp(-8 * dt);
    hand.yaw += (hand.dx - hand.yaw) * ease;
    hand.pitch += (hand.dy - hand.pitch) * ease;
    hand.press += (Number(hand.down) - hand.press) * ease;
    hand.reach += (Number(hand.hover || hand.down) - hand.reach) * ease;
    hand.vx *= 1 - ease;
    hand.vy *= 1 - ease;
    if (!visible) {
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    scene.draw(state, hand, t);
    if (!sky.classList.contains("live")) sky.classList.add("live");
    const moving = Math.abs(hand.dx - hand.yaw) + Math.abs(hand.dy - hand.pitch) > .004
      || Math.abs(Number(hand.hover || hand.down) - hand.reach) > .01
      || Math.abs(Number(hand.down) - hand.press) > .01
      || Math.abs(hand.vx) + Math.abs(hand.vy) > .12;
    if (animating || t < 1 || moving) wake();
  }
  function wake() {
    if (scene && !frame && !document.hidden) frame = requestAnimationFrame(render);
  }
  function move(event) {
    const { clientX: x, clientY: y } = event;
    const radius = Math.max(60, state.scale);
    if (hand.hover || hand.down) {
      hand.vx = clamp(hand.vx + x - hand.x, -65, 65);
      hand.vy = clamp(hand.vy + y - hand.y, -65, 65);
    }
    hand.hover = true;
    hand.x = x;
    hand.y = y;
    hand.dx = hand.down ? (x - hand.startX) * 1.7 / radius : .12 * (x - state.x) / radius;
    hand.dy = hand.down ? clamp((hand.startY - y) / radius, -.85, .85) : .12 * (y - state.y) / radius;
    wake();
  }
  function release() {
    hand.down = hand.hover = false;
    hand.dx = hand.dy = 0;
    wake();
  }

  function init() {
    sky.classList.remove("live");
    scene = null;
    pending = null;
    canvas.hidden = true;
    if (reduce.matches || navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType)) {
      sky.dispatchEvent(new Event("fallback"));
      return;
    }
    try {
      gl = canvas.getContext("webgl2", { antialias: false, depth: false, powerPreference: "low-power" });
      if (!gl || gl.isContextLost()) {
        sky.dispatchEvent(new Event("fallback"));
        return;
      }
      // A motion preference change keeps the context and its buffers intact.
      resources ??= renderer(gl);
      scene = resources;
      select(player.dataset.topic || "properties", true);
      resize = true;
      canvas.hidden = false;
      wake();
    } catch (error) {
      scene = null;
      sky.dispatchEvent(new Event("fallback"));
      console.warn("粒子场景使用静态插画。", error);
    }
  }

  sky.addEventListener("pointermove", move);
  sky.addEventListener("pointerdown", event => {
    if (!scene || !event.isPrimary || event.button !== 0) return;
    hand.startX = event.clientX;
    hand.startY = event.clientY;
    move(event);
    hand.down = true;
    sky.setPointerCapture(event.pointerId);
  });
  sky.addEventListener("lostpointercapture", release);
  sky.addEventListener("pointerleave", () => { if (!hand.down) release(); });
  window.addEventListener("blur", release);
  window.addEventListener("scroll", () => { layout = true; wake(); }, { passive: true });
  window.addEventListener("resize", () => { resize = true; wake(); });
  document.addEventListener("visibilitychange", wake);
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    scene = null;
    resources = null;
    sky.classList.remove("live");
    sky.dispatchEvent(new Event("fallback"));
  });
  canvas.addEventListener("webglcontextrestored", init);
  reduce.addEventListener("change", init);
  const observer = new MutationObserver(() => {
    pending = player.dataset.topic === topic ? null : player.dataset.topic;
    layout = true;
    wake();
  });
  observer.observe(player, { attributes: true, attributeFilter: ["data-topic", "class", "data-playing"] });
  observer.observe(dialog, { attributes: true, attributeFilter: ["open"] });
  init();
})();
