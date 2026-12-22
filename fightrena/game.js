(function () {
  'use strict';

  var canvas = document.getElementById('game');
  var gl = null;
  try {
    gl = canvas.getContext('webgl', { antialias: true, alpha: false }) ||
         canvas.getContext('experimental-webgl', { antialias: true, alpha: false });
  } catch (e) { gl = null; }
  if (!gl) {
    document.body.classList.add('nogl');
    return;
  }

  var HALF = 7;            // inner half-size of arena
  var WALL_H = 3.2;
  var EYE = 1.62;
  var PR = 0.42;           // player radius
  var GRAV = 17;
  var JUMP_V = 6.2;
  var MAX_PARTS = 260;

  var COVERS = [
    { x: -2.7, z: -2.7, hx: 0.7, hz: 0.7, h: 1.15 },
    { x:  2.7, z: -2.7, hx: 0.7, hz: 0.7, h: 1.15 },
    { x: -2.7, z:  2.7, hx: 0.7, hz: 0.7, h: 1.15 },
    { x:  2.7, z:  2.7, hx: 0.7, hz: 0.7, h: 1.15 }
  ];

  /* ------------------------- tiny math ------------------------- */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function m4persp(o, fovy, aspect, near, far) {
    var f = 1 / Math.tan(fovy / 2);
    for (var i = 0; i < 16; i++) o[i] = 0;
    o[0] = f / aspect; o[5] = f;
    o[10] = (far + near) / (near - far);
    o[11] = -1;
    o[14] = (2 * far * near) / (near - far);
  }

  function m4lookAt(o, ex, ey, ez, tx, ty, tz) {
    var fx = tx - ex, fy = ty - ey, fz = tz - ez;
    var l = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1;
    fx /= l; fy /= l; fz /= l;
    // right = cross(f, up) with up = (0,1,0)
    var rx = -fz, ry = 0, rz = fx;
    l = Math.sqrt(rx * rx + rz * rz);
    if (l < 1e-6) { rx = 1; rz = 0; l = 1; }
    rx /= l; rz /= l;
    // u = cross(r, f)
    var ux = ry * fz - rz * fy;
    var uy = rz * fx - rx * fz;
    var uz = rx * fy - ry * fx;
    o[0] = rx; o[1] = ux; o[2] = -fx; o[3] = 0;
    o[4] = ry; o[5] = uy; o[6] = -fy; o[7] = 0;
    o[8] = rz; o[9] = uz; o[10] = -fz; o[11] = 0;
    o[12] = -(rx * ex + ry * ey + rz * ez);
    o[13] = -(ux * ex + uy * ey + uz * ez);
    o[14] = fx * ex + fy * ey + fz * ez;
    o[15] = 1;
  }

  function m4mul(o, a, b) {
    for (var c = 0; c < 4; c++) {
      var b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      o[c * 4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
      o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
      o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return o;
  }

  // T * Ry(ry) * Rx(rx) * Rz(rz) * S
  function composeModel(o, x, y, z, rx, ry, rz, sx, sy, sz) {
    var cx = Math.cos(rx), rx_s = Math.sin(rx);
    var cy = Math.cos(ry), ry_s = Math.sin(ry);
    var cz = Math.cos(rz), rz_s = Math.sin(rz);
    // column 0
    o[0] = (cy * cz + ry_s * rx_s * rz_s) * sx;
    o[1] = (cx * rz_s) * sx;
    o[2] = (-ry_s * cz + cy * rx_s * rz_s) * sx;
    o[3] = 0;
    // column 1
    o[4] = (-cy * rz_s + ry_s * rx_s * cz) * sy;
    o[5] = (cx * cz) * sy;
    o[6] = (ry_s * rz_s + cy * rx_s * cz) * sy;
    o[7] = 0;
    // column 2
    o[8] = (ry_s * cx) * sz;
    o[9] = (-rx_s) * sz;
    o[10] = (cy * cx) * sz;
    o[11] = 0;
    // translation
    o[12] = x; o[13] = y; o[14] = z; o[15] = 1;
    return o;
  }

  // matrix that maps local +Z onto dir d, X onto right, Y onto up
  function drawBoxDir(o, px, py, pz, dx, dy, dz, rad, len) {
    var l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= l; dy /= l; dz /= l;
    var rx = -dz, ry = 0, rz = dx;
    l = Math.sqrt(rx * rx + rz * rz);
    if (l < 1e-6) { rx = 1; ry = 0; rz = 0; l = 1; }
    rx /= l; rz /= l;
    var ux = ry * dz - rz * dy;
    var uy = rz * dx - rx * dz;
    var uz = rx * dy - ry * dx;
    o[0] = rx * rad; o[1] = ry * rad; o[2] = rz * rad; o[3] = 0;
    o[4] = ux * rad; o[5] = uy * rad; o[6] = uz * rad; o[7] = 0;
    o[8] = dx * len; o[9] = dy * len; o[10] = dz * len; o[11] = 0;
    o[12] = px; o[13] = py; o[14] = pz; o[15] = 1;
    return o;
  }

  /*GL setup*/
  var VS = [
    'attribute vec3 aPos;',
    'attribute vec3 aNormal;',
    'uniform mat4 uModel;',
    'uniform mat4 uVP;',
    'varying vec3 vN;',
    'varying vec3 vW;',
    'void main(){',
    '  vec4 w = uModel * vec4(aPos, 1.0);',
    '  vW = w.xyz;',
    '  vN = uModel[0].xyz * aNormal.x + uModel[1].xyz * aNormal.y + uModel[2].xyz * aNormal.z;',
    '  gl_Position = uVP * w;',
    '}'
  ].join('\n');

  var FS = [
    'precision mediump float;',
    'varying vec3 vN;',
    'varying vec3 vW;',
    'uniform vec3 uColor;',
    'uniform float uEmissive;',
    'uniform vec3 uCam;',
    'void main(){',
    '  vec3 n = normalize(vN);',
    '  vec3 v = normalize(uCam - vW);',
    '  vec3 L = normalize(vec3(-0.35, 0.9, 0.3));',
    '  float dif = max(dot(n, L), 0.0);',
    '  float hemi = 0.5 + 0.5 * n.y;',
    '  vec3 amb = mix(vec3(0.07, 0.09, 0.13), vec3(0.24, 0.30, 0.38), hemi);',
    '  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0) * 0.35;',
    '  vec3 col = uColor * (amb + dif * vec3(0.95, 0.90, 0.82)) + rim * vec3(0.35, 0.55, 0.2);',
    '  col = mix(col, uColor, clamp(uEmissive, 0.0, 1.0));',
    '  float d = length(uCam - vW);',
    '  float fog = smoothstep(20.0, 60.0, d);',
    '  col = mix(col, vec3(0.016, 0.024, 0.040), fog);',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(s) || 'shader compile failed');
    }
    return s;
  }

  var prog, uModel, uVP, uColor, uEmissive, uCam, aPos, aNormal;
  try {
    prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'program link failed');
    }
  } catch (err) {
    document.body.classList.add('nogl');
    return;
  }
  gl.useProgram(prog);

  uModel = gl.getUniformLocation(prog, 'uModel');
  uVP = gl.getUniformLocation(prog, 'uVP');
  uColor = gl.getUniformLocation(prog, 'uColor');
  uEmissive = gl.getUniformLocation(prog, 'uEmissive');
  uCam = gl.getUniformLocation(prog, 'uCam');
  aPos = gl.getAttribLocation(prog, 'aPos');
  aNormal = gl.getAttribLocation(prog, 'aNormal');

  // unit cube: 6 faces * 2 tris * 3 verts, pos + normal interleaved
  var cubeData = (function () {
    var faces = [
      { n: [ 1, 0, 0], v: [[ .5, -.5, -.5], [ .5, .5, -.5], [ .5, .5,  .5], [ .5, -.5,  .5]] },
      { n: [-1, 0, 0], v: [[-.5, -.5,  .5], [-.5, .5,  .5], [-.5, .5, -.5], [-.5, -.5, -.5]] },
      { n: [ 0, 1, 0], v: [[-.5,  .5, -.5], [-.5,  .5,  .5], [ .5,  .5,  .5], [ .5,  .5, -.5]] },
      { n: [ 0,-1, 0], v: [[-.5, -.5,  .5], [-.5, -.5, -.5], [ .5, -.5, -.5], [ .5, -.5,  .5]] },
      { n: [ 0, 0, 1], v: [[-.5, -.5,  .5], [ .5, -.5,  .5], [ .5,  .5,  .5], [-.5,  .5,  .5]] },
      { n: [ 0, 0,-1], v: [[ .5, -.5, -.5], [-.5, -.5, -.5], [-.5,  .5, -.5], [ .5,  .5, -.5]] }
    ];
    var out = [];
    for (var f = 0; f < faces.length; f++) {
      var fc = faces[f];
      var idx = [0, 1, 2, 0, 2, 3];
      for (var k = 0; k < idx.length; k++) {
        var p = fc.v[idx[k]];
        out.push(p[0], p[1], p[2], fc.n[0], fc.n[1], fc.n[2]);
      }
    }
    return new Float32Array(out);
  })();

  var cubeBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, cubeBuf);
  gl.bufferData(gl.ARRAY_BUFFER, cubeData, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(aNormal);
  gl.vertexAttribPointer(aNormal, 3, gl.FLOAT, false, 24, 12);

  gl.enable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);
  gl.clearColor(0.016, 0.024, 0.040, 1);

  var _m = new Float32Array(16);
  var _a = new Float32Array(16);
  var _b = new Float32Array(16);
  var _root = new Float32Array(16);
  var _gun = new Float32Array(16);
  var _bb = new Float32Array(16);
  var _proj = new Float32Array(16);
  var _view = new Float32Array(16);
  var _vp = new Float32Array(16);
  var _proj2 = new Float32Array(16);

  function drawBox(model, r, g, b, em) {
    gl.uniformMatrix4fv(uModel, false, model);
    gl.uniform3f(uColor, r, g, b);
    gl.uniform1f(uEmissive, em || 0);
    gl.drawArrays(gl.TRIANGLES, 0, 36);
  }

  function box(x, y, z, sx, sy, sz, r, g, b, em, rx, ry, rz) {
    composeModel(_m, x, y, z, rx || 0, ry || 0, rz || 0, sx, sy, sz);
    drawBox(_m, r, g, b, em || 0);
  }

  /*   DOM refs   */
  var body = document.body;
  var overlay = document.getElementById('overlay');
  var ovSub = document.getElementById('ovSub');
  var ovStats = document.getElementById('ovStats');
  var ovBtn = document.getElementById('ovBtn');
  var shareBtn = document.getElementById('shareBtn');
  var stWave = document.getElementById('stWave');
  var stKills = document.getElementById('stKills');
  var stScore = document.getElementById('stScore');
  var btnPause = document.getElementById('btnPause');
  var homeLink = document.getElementById('home');
  var hpWrap = document.getElementById('hpWrap');
  var hpBar = document.getElementById('hpBar');
  var waveNum = document.getElementById('waveNum');
  var enemyCount = document.getElementById('enemyCount');
  var scoreNum = document.getElementById('scoreNum');
  var cross = document.getElementById('cross');
  var hurtEl = document.getElementById('hurt');
  var banner = document.getElementById('banner');
  var banMain = document.getElementById('banMain');
  var banSub = document.getElementById('banSub');
  var stick = document.getElementById('stick');
  var knob = document.getElementById('knob');
  var btnFire = document.getElementById('btnFire');
  var btnJump = document.getElementById('btnJump');

  var SENS = 0.0022;
  var T_LOOK = 0.0048;
  var STICK_R = 46;

  /* game state  */
  var G = {
    state: 'menu',          // menu | playing | paused | dead
    wave: 0,
    score: 0,
    kills: 0,
    bots: [],
    bullets: [],
    parts: [],
    time: 0,
    nextWaveT: 0.9,
    cleared: true,
    locked: false,
    touchMode: false,
    silentPause: false,
    fireHeld: false,
    jumpQ: false,
    hurt: 0,
    shake: 0
  };

  var P = {
    x: 0, y: 0, z: 5,
    vx: 0, vy: 0, vz: 0,
    kx: 0, kz: 0,
    yaw: 0, pitch: 0,
    hp: 100,
    onGround: true,
    bob: 0,
    fireCd: 0,
    lastHit: 99,
    recoil: 0,
    shootAnim: 0,
    swayX: 0, swayY: 0
  };

  var keys = {};
  var joy = { x: 0, y: 0 };

  /* audio (WebAudio synth)  */
  var actx = null;
  var noiseBuf = null;

  function initAudio() {
    if (actx) {
      if (actx.state === 'suspended' && actx.resume) { try { actx.resume(); } catch (e) {} }
      return;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      actx = new AC();
      var n = Math.floor(actx.sampleRate * 0.5);
      noiseBuf = actx.createBuffer(1, n, actx.sampleRate);
      var d = noiseBuf.getChannelData(0);
      for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    } catch (e) { actx = null; }
  }

  function tone(f0, f1, dur, type, vol, delay) {
    if (!actx) return;
    try {
      var t = actx.currentTime + (delay || 0);
      var o = actx.createOscillator();
      var g = actx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(f0, t);
      if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(actx.destination);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) {}
  }

  function noise(dur, vol, freq, q, delay) {
    if (!actx || !noiseBuf) return;
    try {
      var t = actx.currentTime + (delay || 0);
      var s = actx.createBufferSource();
      s.buffer = noiseBuf;
      var f = actx.createBiquadFilter();
      f.type = 'bandpass'; f.frequency.value = freq || 1200; f.Q.value = q || 0.8;
      var g = actx.createGain();
      g.gain.setValueAtTime(vol || 0.1, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f); f.connect(g); g.connect(actx.destination);
      s.start(t); s.stop(t + dur + 0.02);
    } catch (e) {}
  }

  function sfxShot() {
    noise(0.09, 0.26, 1500, 0.7);
    tone(190, 55, 0.1, 'triangle', 0.18);
  }
  function sfxEnemyShot() {
    noise(0.08, 0.09, 700, 0.9);
    tone(120, 60, 0.09, 'square', 0.045);
  }
  function sfxHit() { tone(900, 720, 0.05, 'square', 0.06); }
  function sfxKill() {
    tone(520, 1040, 0.09, 'triangle', 0.1);
    tone(780, 1560, 0.12, 'triangle', 0.08, 0.07);
  }
  function sfxHurt() {
    tone(200, 80, 0.2, 'sawtooth', 0.13);
    noise(0.12, 0.16, 420, 0.7);
  }
  function sfxJump() { tone(300, 520, 0.1, 'sine', 0.06); }
  function sfxWave() {
    tone(220, 220, 0.16, 'sawtooth', 0.05);
    tone(330, 330, 0.2, 'sawtooth', 0.045, 0.13);
    tone(440, 440, 0.3, 'sawtooth', 0.045, 0.27);
  }
  function sfxClear() {
    tone(523, 523, 0.14, 'triangle', 0.08);
    tone(659, 659, 0.14, 'triangle', 0.08, 0.1);
    tone(784, 784, 0.24, 'triangle', 0.08, 0.2);
  }
  function sfxDead() {
    tone(300, 60, 0.7, 'sawtooth', 0.12);
    tone(150, 40, 0.9, 'triangle', 0.12, 0.08);
  }

  /*  HUD helpers  */
  var lastHud = { hp: -1, low: false, wave: -1, enemies: -1, score: -1 };

  function aliveCount() {
    var n = 0;
    for (var i = 0; i < G.bots.length; i++) if (G.bots[i].alive) n++;
    return n;
  }

  function updateHUD() {
    var hp = Math.max(0, Math.ceil(P.hp));
    if (hp !== lastHud.hp) {
      lastHud.hp = hp;
      hpBar.style.width = clamp(hp, 0, 100) + '%';
      var low = hp <= 30;
      if (low !== lastHud.low) {
        lastHud.low = low;
        hpWrap.classList.toggle('low', low);
      }
    }
    if (G.wave !== lastHud.wave) {
      lastHud.wave = G.wave;
      waveNum.textContent = Math.max(1, G.wave);
    }
    var en = aliveCount();
    if (en !== lastHud.enemies) {
      lastHud.enemies = en;
      enemyCount.textContent = en + ' LEFT';
    }
    if (G.score !== lastHud.score) {
      lastHud.score = G.score;
      scoreNum.textContent = G.score;
    }
  }

  function showBanner(main, sub) {
    banMain.textContent = main;
    banSub.textContent = sub || '';
    banner.classList.remove('show');
    void banner.offsetWidth;
    banner.classList.add('show');
  }

  var hitTimer = 0;
  function crossHit() {
    cross.classList.add('hit');
    clearTimeout(hitTimer);
    hitTimer = setTimeout(function () { cross.classList.remove('hit'); }, 90);
  }

  /*  overlay/state */
  function showOverlay(kind) {
    body.classList.remove('playing');
    overlay.classList.remove('hidden');
    G.fireHeld = false;
    clearHoldButtons();
    shareBtn.hidden = kind !== 'dead';
    if (kind === 'menu') {
      ovSub.textContent = 'Hold the arena against waves of bots. One gun, one small arena, no mercy.';
      ovStats.hidden = true;
      ovBtn.textContent = 'PLAY';
    } else if (kind === 'paused') {
      ovSub.textContent = 'Paused. Catch your breath — they are still coming.';
      stWave.textContent = Math.max(1, G.wave);
      stKills.textContent = G.kills;
      stScore.textContent = G.score;
      ovStats.hidden = false;
      ovBtn.textContent = 'RESUME';
    } else {
      ovSub.textContent = 'You fell on wave ' + Math.max(1, G.wave) + '.';
      stWave.textContent = Math.max(1, G.wave);
      stKills.textContent = G.kills;
      stScore.textContent = G.score;
      ovStats.hidden = false;
      ovBtn.textContent = 'PLAY AGAIN';
    }
  }

  function hideOverlay() {
    overlay.classList.add('hidden');
    body.classList.add('playing');
  }

  function requestLock() {
    if (G.touchMode) return;
    try {
      var p = canvas.requestPointerLock();
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  var lockTimer = 0;

  function startGame() {
    P.x = 0; P.y = 0; P.z = 5;
    P.vx = P.vy = P.vz = 0;
    P.kx = P.kz = 0;
    P.yaw = 0; P.pitch = 0;
    P.hp = 100;
    P.onGround = true;
    P.bob = 0;
    P.fireCd = 0;
    P.lastHit = 99;
    P.recoil = 0;
    P.shootAnim = 0;
    P.swayX = 0; P.swayY = 0;

    G.wave = 0;
    G.score = 0;
    G.kills = 0;
    G.bots = [];
    G.bullets = [];
    G.parts = [];
    G.nextWaveT = 0.9;
    G.cleared = true;
    G.fireHeld = false;
    G.jumpQ = false;
    G.hurt = 0;
    G.shake = 0;

    lastHud.hp = -1; lastHud.low = false; lastHud.wave = -1; lastHud.enemies = -1; lastHud.score = -1;

    G.state = 'playing';
    G.silentPause = false;
    body.classList.remove('silent-paused');
    btnPause.setAttribute('aria-label', 'Pause');
    hideOverlay();
    updateHUD();
    releaseTouches();

    if (!G.touchMode) {
      requestLock();
      clearTimeout(lockTimer);
      lockTimer = setTimeout(function () {
        if (G.state === 'playing' && document.pointerLockElement !== canvas && !G.touchMode) pauseGame(true);
      }, 700);
    }
  }

  // Pausing freezes the whole simulation (bots included) without putting the
  // menu back up. Passing false keeps the old overlay-style pause available.
  function pauseGame(silent) {
    if (G.state !== 'playing') return;
    G.state = 'paused';
    G.silentPause = silent !== false;
    G.fireHeld = false;
    G.jumpQ = false;
    releaseTouches();
    clearTimeout(lockTimer);
    if (G.silentPause) {
      body.classList.add('silent-paused');
      btnPause.setAttribute('aria-label', 'Resume');
    } else {
      showOverlay('paused');
    }
    if (document.pointerLockElement === canvas) {
      try { document.exitPointerLock(); } catch (e) {}
    }
  }

  function resumeGame() {
    if (G.state !== 'paused') return;
    initAudio();
    G.silentPause = false;
    body.classList.remove('silent-paused');
    btnPause.setAttribute('aria-label', 'Pause');
    if (G.touchMode) {
      G.state = 'playing';
      hideOverlay();
      return;
    }
    requestLock();
    clearTimeout(lockTimer);
    lockTimer = setTimeout(function () {
      if (G.state === 'playing' && document.pointerLockElement !== canvas) pauseGame(true);
    }, 700);
  }

  function die() {
    if (G.state !== 'playing') return;
    G.state = 'dead';
    G.silentPause = false;
    body.classList.remove('silent-paused');
    btnPause.setAttribute('aria-label', 'Pause');
    G.fireHeld = false;
    G.jumpQ = false;
    clearTimeout(lockTimer);
    releaseTouches();
    if (document.pointerLockElement === canvas) {
      try { document.exitPointerLock(); } catch (e) {}
    }
    sfxDead();
    showOverlay('dead');
  }

  /* ------------------------- particles ------------------------- */
  function spawnParts(x, y, z, vx, vy, vz, count, spread, size, r, g, b, life) {
    for (var i = 0; i < count; i++) {
      if (G.parts.length >= MAX_PARTS) return;
      var a = Math.random() * Math.PI * 2;
      var up = (Math.random() - 0.35) * spread;
      var hs = Math.random() * spread;
      G.parts.push({
        x: x, y: y, z: z,
        vx: (vx || 0) + Math.cos(a) * hs,
        vy: (vy || 0) + up,
        vz: (vz || 0) + Math.sin(a) * hs,
        life: (life || 0.5) * (0.55 + Math.random() * 0.7),
        max: life || 0.5,
        s: size || 0.06,
        r: r, g: g, b: b
      });
    }
  }

  function updateParts(dt) {
    var parts = G.parts;
    for (var i = parts.length - 1; i >= 0; i--) {
      var p = parts[i];
      p.life -= dt;
      if (p.life <= 0) { parts.splice(i, 1); continue; }
      p.vy -= 9 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.02) {
        p.y = 0.02;
        p.vy *= -0.35;
        p.vx *= 0.6;
        p.vz *= 0.6;
      }
    }
  }

  function drawParts() {
    for (var i = 0; i < G.parts.length; i++) {
      var p = G.parts[i];
      var f = clamp(p.life / p.max, 0, 1);
      var s = p.s * (0.4 + 0.6 * f);
      box(p.x, p.y, p.z, s, s, s, p.r, p.g, p.b, 0.9 * f);
    }
  }

  /* ------------------------- collision helpers ------------------------- */
  function pushOutCircle(o, r) {
    var lim = HALF - r;
    if (o.x > lim) o.x = lim;
    if (o.x < -lim) o.x = -lim;
    if (o.z > lim) o.z = lim;
    if (o.z < -lim) o.z = -lim;
    for (var i = 0; i < COVERS.length; i++) {
      var c = COVERS[i];
      var minx = c.x - c.hx - r, maxx = c.x + c.hx + r;
      var minz = c.z - c.hz - r, maxz = c.z + c.hz + r;
      if (o.x > minx && o.x < maxx && o.z > minz && o.z < maxz) {
        var dl = o.x - minx, dr = maxx - o.x, db = o.z - minz, df = maxz - o.z;
        var m = Math.min(dl, dr, db, df);
        if (m === dl) o.x = minx;
        else if (m === dr) o.x = maxx;
        else if (m === db) o.z = minz;
        else o.z = maxz;
      }
    }
  }

  function segmentClear(x0, z0, x1, z1) {
    var dx = x1 - x0, dz = z1 - z0;
    for (var i = 0; i < COVERS.length; i++) {
      var c = COVERS[i];
      var minx = c.x - c.hx - 0.05, maxx = c.x + c.hx + 0.05;
      var minz = c.z - c.hz - 0.05, maxz = c.z + c.hz + 0.05;
      var t0 = 0, t1 = 1;
      if (Math.abs(dx) < 1e-9) {
        if (x0 < minx || x0 > maxx) continue;
      } else {
        var a = (minx - x0) / dx, b = (maxx - x0) / dx;
        if (a > b) { var tmp = a; a = b; b = tmp; }
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
        if (t0 > t1) continue;
      }
      if (Math.abs(dz) < 1e-9) {
        if (z0 < minz || z0 > maxz) continue;
      } else {
        var a2 = (minz - z0) / dz, b2 = (maxz - z0) / dz;
        if (a2 > b2) { var tmp2 = a2; a2 = b2; b2 = tmp2; }
        if (a2 > t0) t0 = a2;
        if (b2 < t1) t1 = b2;
        if (t0 > t1) continue;
      }
      return false;
    }
    return true;
  }

  /* ------------------------- player ------------------------- */
  function shootPlayer() {
    P.fireCd = 0.135;
    var cp = Math.cos(P.pitch), sp = Math.sin(P.pitch);
    var cy = Math.cos(P.yaw), sy = Math.sin(P.yaw);
    var dx = -sy * cp, dy = sp, dz = -cy * cp;

    // touch aim assist: blend toward a bot near the crosshair
    if (G.touchMode) {
      var ex0 = P.x, ey0 = P.y + EYE, ez0 = P.z;
      var best = null, bestDot = Math.cos(0.1745); // ~10 deg cone
      for (var i = 0; i < G.bots.length; i++) {
        var b = G.bots[i];
        if (!b.alive || b.spawnT > 0) continue;
        var ax = b.x - ex0, ay = (1.15 + b.yOff) - ey0, az = b.z - ez0;
        var al = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
        ax /= al; ay /= al; az /= al;
        var d = ax * dx + ay * dy + az * dz;
        if (d > bestDot) { bestDot = d; best = [ax, ay, az]; }
      }
      if (best) {
        dx = dx * 0.25 + best[0] * 0.75;
        dy = dy * 0.25 + best[1] * 0.75;
        dz = dz * 0.25 + best[2] * 0.75;
      }
    }

    var spread = 0.011;
    dx += (Math.random() - 0.5) * 2 * spread;
    dy += (Math.random() - 0.5) * 2 * spread;
    dz += (Math.random() - 0.5) * 2 * spread;
    var l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= l; dy /= l; dz /= l;

    G.bullets.push({
      x: P.x + dx * 0.3,
      y: P.y + EYE + dy * 0.3,
      z: P.z + dz * 0.3,
      vx: dx * 46, vy: dy * 46, vz: dz * 46,
      life: 2.2, dmg: 15, owner: 0
    });

    P.recoil = Math.min(1.2, P.recoil + 0.55);
    P.shootAnim = 1;
    G.shake = Math.min(0.5, G.shake + 0.05);
    P.pitch = clamp(P.pitch + 0.0035, -1.45, 1.45);
    sfxShot();
  }

  function updatePlayer(dt) {
    // input direction
    var ix = 0, iz = 0;
    if (keys['KeyW'] || keys['ArrowUp']) iz -= 1;
    if (keys['KeyS'] || keys['ArrowDown']) iz += 1;
    if (keys['KeyA'] || keys['ArrowLeft']) ix -= 1;
    if (keys['KeyD'] || keys['ArrowRight']) ix += 1;
    ix += joy.x; iz += joy.y;
    var il = Math.hypot(ix, iz);
    if (il > 1) { ix /= il; iz /= il; }

    var cy = Math.cos(P.yaw), sy = Math.sin(P.yaw);
    var mf = -iz;
    var wx = ix * cy - mf * sy;
    var wz = -ix * sy - mf * cy;

    var SPEED = 5.7;
    var rate = P.onGround ? 16 : 4.5;
    var k = 1 - Math.exp(-rate * dt);
    P.vx += (wx * SPEED - P.vx) * k;
    P.vz += (wz * SPEED - P.vz) * k;

    if (G.jumpQ && P.onGround) {
      P.vy = JUMP_V;
      P.onGround = false;
      sfxJump();
    }
    G.jumpQ = false;

    P.vy -= GRAV * dt;

    P.x += (P.vx + P.kx) * dt;
    P.z += (P.vz + P.kz) * dt;
    P.y += P.vy * dt;

    var kd = Math.exp(-5 * dt);
    P.kx *= kd; P.kz *= kd;

    if (P.y <= 0) {
      if (!P.onGround && P.vy < -4) G.shake = Math.max(G.shake, Math.min(0.35, -P.vy * 0.03));
      P.y = 0; P.vy = 0; P.onGround = true;
    }

    pushOutCircle(P, PR);

    var hs = Math.hypot(P.vx, P.vz);
    if (P.onGround) P.bob += dt * (2 + hs * 1.8);

    if (P.lastHit > 4.5 && P.hp < 100) P.hp = Math.min(100, P.hp + 7 * dt);

    P.fireCd -= dt;
    if (G.fireHeld && P.fireCd <= 0) shootPlayer();

    P.recoil *= Math.exp(-12 * dt);
    P.shootAnim *= Math.exp(-18 * dt);
    P.swayX *= Math.exp(-10 * dt);
    P.swayY *= Math.exp(-10 * dt);
  }

  /* ------------------------- bots ------------------------- */
  function findSpawn() {
    for (var k = 0; k < 60; k++) {
      var a = Math.random() * Math.PI * 2;
      var r = 3.6 + Math.random() * 2.6;
      var x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (Math.abs(x) > HALF - 0.9 || Math.abs(z) > HALF - 0.9) continue;
      if (Math.hypot(x - P.x, z - P.z) < 3.8) continue;
      var bad = false, i;
      for (i = 0; i < COVERS.length; i++) {
        var c = COVERS[i];
        if (Math.abs(x - c.x) < c.hx + 0.9 && Math.abs(z - c.z) < c.hz + 0.9) { bad = true; break; }
      }
      if (bad) continue;
      for (i = 0; i < G.bots.length; i++) {
        var b = G.bots[i];
        if (b.alive && Math.hypot(x - b.x, z - b.z) < 1.3) { bad = true; break; }
      }
      if (bad) continue;
      return { x: x, z: z };
    }
    return { x: 0, z: -3 };
  }

  function spawnWave() {
    G.wave++;
    var n = Math.min(2 + G.wave, 7);
    for (var i = 0; i < n; i++) {
      var s = findSpawn();
      var hp = 46 + G.wave * 9;
      G.bots.push({
        x: s.x, z: s.z, yOff: -1.9,
        vx: 0, vz: 0, kx: 0, kz: 0,
        yaw: 0, hp: hp, maxHp: hp,
        strafe: Math.random() < 0.5 ? -1 : 1,
        strafeT: 0.5 + Math.random() * 1.5,
        fireCd: 0.6 + Math.random() * 0.9,
        flash: 0, muzzle: 0,
        walk: Math.random() * 6,
        spawnT: 0.4, alive: true
      });
    }
    showBanner('WAVE ' + G.wave, n + ' HOSTILES INBOUND');
    sfxWave();
  }

  function botShoot(b) {
    var sx = b.x, sy = 1.15 + b.yOff, sz = b.z;
    var px = P.x, pz = P.z, py = P.y + 1.05;
    var sp = 14 + G.wave * 0.5;
    var ddx = px - sx, ddy = py - sy, ddz = pz - sz;
    var dist = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz) || 1;
    // half-lead on player velocity
    var t = dist / sp * 0.5;
    var dx = (px + P.vx * t) - sx;
    var dy = py - sy;
    var dz = (pz + P.vz * t) - sz;
    var l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= l; dy /= l; dz /= l;
    var spread = 0.055;
    dx += (Math.random() - 0.5) * 2 * spread;
    dy += (Math.random() - 0.5) * 2 * spread * 0.6;
    dz += (Math.random() - 0.5) * 2 * spread;
    l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= l; dy /= l; dz /= l;

    G.bullets.push({
      x: sx + dx * 0.75, y: sy + dy * 0.75, z: sz + dz * 0.75,
      vx: dx * sp, vy: dy * sp, vz: dz * sp,
      life: 1.8, dmg: 8 + Math.min(4, G.wave * 0.6), owner: 1
    });
    b.muzzle = 1;
    sfxEnemyShot();
  }

  function updateBots(dt) {
    var bots = G.bots;
    var i, j, b, o;

    for (i = 0; i < bots.length; i++) {
      b = bots[i];
      if (!b.alive) continue;

      if (b.spawnT > 0) {
        b.spawnT -= dt;
        b.yOff = -1.9 * clamp(b.spawnT / 0.4, 0, 1);
        var sdx = P.x - b.x, sdz = P.z - b.z;
        b.yaw = Math.atan2(-sdx, -sdz);
        continue;
      }
      if (b.spawnT < 0) b.spawnT = 0;
      b.yOff = 0;

      b.flash *= Math.exp(-14 * dt);
      b.muzzle *= Math.exp(-22 * dt);

      var dx = P.x - b.x, dz = P.z - b.z;
      var dist = Math.hypot(dx, dz) || 1e-4;
      var nx = dx / dist, nz = dz / dist;
      b.yaw = Math.atan2(-dx, -dz);

      b.strafeT -= dt;
      if (b.strafeT <= 0) {
        b.strafeT = 1.2 + Math.random() * 1.8;
        b.strafe = Math.random() < 0.5 ? -1 : 1;
      }

      var mx = 0, mz = 0;
      if (dist > 6.3) { mx = nx; mz = nz; }
      else if (dist < 3.3) { mx = -nx; mz = -nz; }
      else { mx = -nz * b.strafe; mz = nx * b.strafe; }

      // keep apart from other bots while moving
      for (j = 0; j < bots.length; j++) {
        if (j === i) continue;
        o = bots[j];
        if (!o.alive || o.spawnT > 0) continue;
        var sx = b.x - o.x, sz = b.z - o.z;
        var sd = Math.hypot(sx, sz);
        if (sd < 1.15 && sd > 1e-4) {
          var f = (1.15 - sd) * 1.6;
          mx += (sx / sd) * f; mz += (sz / sd) * f;
        }
      }
      var ml = Math.hypot(mx, mz);
      if (ml > 1) { mx /= ml; mz /= ml; }

      var sp = Math.min(3.7, 2.25 + G.wave * 0.13);
      var k = 1 - Math.exp(-8 * dt);
      b.vx += (mx * sp - b.vx) * k;
      b.vz += (mz * sp - b.vz) * k;

      b.x += (b.vx + b.kx) * dt;
      b.z += (b.vz + b.kz) * dt;
      var kd = Math.exp(-6 * dt);
      b.kx *= kd; b.kz *= kd;

      b.walk += dt * Math.hypot(b.vx, b.vz) * 3.2;

      b.fireCd -= dt;
      if (b.fireCd <= 0 && dist < 14 && segmentClear(b.x, b.z, P.x, P.z)) {
        botShoot(b);
        b.fireCd = Math.max(0.55, 1.35 - G.wave * 0.06) * (0.8 + Math.random() * 0.5);
      }
    }

    // hard separation + arena/crate collisions
    for (i = 0; i < bots.length; i++) {
      b = bots[i];
      if (!b.alive || b.spawnT > 0) continue;
      for (j = i + 1; j < bots.length; j++) {
        o = bots[j];
        if (!o.alive || o.spawnT > 0) continue;
        var ax = b.x - o.x, az = b.z - o.z;
        var ad = Math.hypot(ax, az);
        if (ad < 1.0 && ad > 1e-4) {
          var push = (1.0 - ad) * 0.5;
          b.x += ax / ad * push; b.z += az / ad * push;
          o.x -= ax / ad * push; o.z -= az / ad * push;
        }
      }
      var pdx = b.x - P.x, pdz = b.z - P.z;
      var pd = Math.hypot(pdx, pdz);
      if (pd < 0.9 && pd > 1e-4) {
        var pp = (0.9 - pd);
        b.x += pdx / pd * pp; b.z += pdz / pd * pp;
      }
      pushOutCircle(b, 0.5);
    }
  }

  /* ------------------------- bullets ------------------------- */
  function sparkBurst(x, y, z, r, g, bl, count, vx, vy, vz) {
    spawnParts(x, y, z, vx || 0, vy || 0, vz || 0, count, 2.6, 0.055, r, g, bl, 0.35);
  }

  function hitBot(b, bul) {
    b.hp -= bul.dmg;
    b.flash = 1;
    b.kx += bul.vx * 0.035;
    b.kz += bul.vz * 0.035;
    sparkBurst(bul.x, bul.y, bul.z, 1.0, 0.85, 0.4, 7, bul.vx * 0.08, 0.6, bul.vz * 0.08);
    if (b.hp <= 0) {
      b.hp = 0;
      b.alive = false;
      G.kills++;
      G.score += 100;
      spawnParts(b.x, 1.1 + b.yOff, b.z, 0, 1.5, 0, 22, 4.2, 0.085, 1.0, 0.55, 0.25, 0.7);
      spawnParts(b.x, 1.1 + b.yOff, b.z, 0, 1.0, 0, 8, 2.5, 0.07, 0.7, 1.0, 0.35, 0.6);
      sfxKill();
    } else {
      sfxHit();
      crossHit();
    }
  }

  function hitPlayer(bul) {
    // From wave 3 onward bots hit a little softer so the later waves stay fair.
    var dmg = bul.dmg * (G.wave >= 3 ? 0.75 : 1);
    P.hp -= dmg;
    P.lastHit = 0;
    G.hurt = Math.min(1, G.hurt + 0.75);
    G.shake = Math.min(0.6, G.shake + 0.22);
    var kl = Math.hypot(bul.vx, bul.vz) || 1;
    P.kx += (bul.vx / kl) * 1.6;
    P.kz += (bul.vz / kl) * 1.6;
    sparkBurst(bul.x, bul.y, bul.z, 1.0, 0.35, 0.25, 6, -bul.vx * 0.06, 0.5, -bul.vz * 0.06);
    sfxHurt();
    if (P.hp <= 0) {
      P.hp = 0;
      die();
    }
  }

  // returns true when the bullet should be removed
  function collideBullet(b) {
    var i;

    if (b.y <= 0.02) {
      sparkBurst(b.x, 0.05, b.z, 1.0, 0.85, 0.45, 4, b.vx * 0.05, 0.9, b.vz * 0.05);
      return true;
    }
    for (i = 0; i < COVERS.length; i++) {
      var c = COVERS[i];
      if (b.y < c.h + 0.06 && Math.abs(b.x - c.x) <= c.hx + 0.05 && Math.abs(b.z - c.z) <= c.hz + 0.05) {
        sparkBurst(b.x, b.y, b.z, 0.75, 0.8, 0.9, 5, -b.vx * 0.04, 0.8, -b.vz * 0.04);
        return true;
      }
    }
    if ((Math.abs(b.x) > HALF || Math.abs(b.z) > HALF) && b.y < WALL_H + 0.2) {
      sparkBurst(b.x, b.y, b.z, 0.75, 1.0, 0.45, 5, -b.vx * 0.05, 0.8, -b.vz * 0.05);
      return true;
    }
    if (Math.abs(b.x) > HALF + 4 || Math.abs(b.z) > HALF + 4 || b.y > 14) return true;

    if (b.owner === 0) {
      for (i = 0; i < G.bots.length; i++) {
        var bot = G.bots[i];
        if (!bot.alive || bot.spawnT > 0) continue;
        if (Math.abs(b.y - (1.05 + bot.yOff)) < 0.8 &&
            Math.hypot(b.x - bot.x, b.z - bot.z) < 0.52) {
          hitBot(bot, b);
          return true;
        }
      }
    } else if (G.state === 'playing' && P.hp > 0) {
      if (Math.abs(b.y - (P.y + 1.05)) < 0.8 &&
          Math.hypot(b.x - P.x, b.z - P.z) < 0.5) {
        hitPlayer(b);
        return true;
      }
    }
    return false;
  }

  function updateBullets(dt) {
    var list = G.bullets;
    for (var i = list.length - 1; i >= 0; i--) {
      var b = list[i];
      b.life -= dt;
      if (b.life <= 0) { list.splice(i, 1); continue; }
      var dist = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz) * dt;
      var steps = Math.max(1, Math.ceil(dist / 0.28));
      var sdt = dt / steps;
      var dead = false;
      for (var s = 0; s < steps && !dead; s++) {
        b.x += b.vx * sdt;
        b.y += b.vy * sdt;
        b.z += b.vz * sdt;
        dead = collideBullet(b);
      }
      if (dead) list.splice(i, 1);
    }
  }

  /* ------------------------- update ------------------------- */
  function update(dt) {
    P.lastHit += dt;
    G.hurt *= Math.exp(-3.2 * dt);
    G.shake *= Math.exp(-7 * dt);

    updatePlayer(dt);
    updateBots(dt);
    updateBullets(dt);
    updateParts(dt);

    // drop dead bots
    var any = false;
    for (var i = 0; i < G.bots.length; i++) if (!G.bots[i].alive) { any = true; break; }
    if (any) {
      var alive = [];
      for (var j = 0; j < G.bots.length; j++) if (G.bots[j].alive) alive.push(G.bots[j]);
      G.bots = alive;
    }

    // wave flow
    if (aliveCount() === 0) {
      if (G.cleared) {
        G.nextWaveT -= dt;
        if (G.nextWaveT <= 0) {
          spawnWave();
          G.cleared = false;
          G.nextWaveT = 0;
        }
      } else {
        G.cleared = true;
        G.score += 150;
        P.hp = Math.min(100, P.hp + 25);
        G.nextWaveT = 1.8;
        showBanner('WAVE CLEAR', '+150 · HEALTH RESTORED');
        sfxClear();
      }
    }

    hurtEl.style.opacity = (G.hurt * 0.9).toFixed(3);
    updateHUD();
  }

  /* ------------------------- render ------------------------- */
  function drawArena() {
    var i;
    // floor
    box(0, -0.15, 0, HALF * 2, 0.3, HALF * 2, 0.065, 0.085, 0.115, 0);
    // grid
    for (i = -6; i <= 6; i++) {
      box(i, 0.004, 0, 0.028, 0.01, HALF * 2, 0.24, 0.52, 0.16, 0.55);
      box(0, 0.004, i, HALF * 2, 0.01, 0.028, 0.24, 0.52, 0.16, 0.55);
    }
    // bright border strips
    box(-(HALF - 0.05), 0.012, 0, 0.10, 0.03, HALF * 2, 0.62, 1.0, 0.28, 0.85);
    box( (HALF - 0.05), 0.012, 0, 0.10, 0.03, HALF * 2, 0.62, 1.0, 0.28, 0.85);
    box(0, 0.012, -(HALF - 0.05), HALF * 2, 0.03, 0.10, 0.62, 1.0, 0.28, 0.85);
    box(0, 0.012,  (HALF - 0.05), HALF * 2, 0.03, 0.10, 0.62, 1.0, 0.28, 0.85);

    // walls
    var WC = HALF + 0.35, WT = 0.7, L = 2 * (HALF + 0.7);
    box(-WC, WALL_H / 2, 0, WT, WALL_H, L, 0.10, 0.13, 0.18, 0);
    box( WC, WALL_H / 2, 0, WT, WALL_H, L, 0.10, 0.13, 0.18, 0);
    box(0, WALL_H / 2, -WC, L, WALL_H, WT, 0.10, 0.13, 0.18, 0);
    box(0, WALL_H / 2,  WC, L, WALL_H, WT, 0.10, 0.13, 0.18, 0);
    // wall glow trims
    box(-WC, WALL_H + 0.03, 0, WT + 0.04, 0.07, L, 0.6, 1.0, 0.28, 0.9);
    box( WC, WALL_H + 0.03, 0, WT + 0.04, 0.07, L, 0.6, 1.0, 0.28, 0.9);
    box(0, WALL_H + 0.03, -WC, L, 0.07, WT + 0.04, 0.6, 1.0, 0.28, 0.9);
    box(0, WALL_H + 0.03,  WC, L, 0.07, WT + 0.04, 0.6, 1.0, 0.28, 0.9);
    // inner face strips
    box(-(HALF - 0.02), 0.42, 0, 0.035, 0.09, HALF * 2, 0.5, 0.95, 0.25, 0.7);
    box( (HALF - 0.02), 0.42, 0, 0.035, 0.09, HALF * 2, 0.5, 0.95, 0.25, 0.7);
    box(0, 0.42, -(HALF - 0.02), HALF * 2, 0.09, 0.035, 0.5, 0.95, 0.25, 0.7);
    box(0, 0.42,  (HALF - 0.02), HALF * 2, 0.09, 0.035, 0.5, 0.95, 0.25, 0.7);

    // corner posts
    var signs = [-1, 1];
    for (var a = 0; a < 2; a++) {
      for (var b = 0; b < 2; b++) {
        var px = signs[a] * WC, pz = signs[b] * WC;
        box(px, (WALL_H + 0.35) / 2, pz, 0.85, WALL_H + 0.35, 0.85, 0.13, 0.16, 0.22, 0);
        box(px, WALL_H + 0.37, pz, 0.9, 0.08, 0.9, 0.6, 1.0, 0.28, 0.9);
      }
    }

    // cover crates
    for (i = 0; i < COVERS.length; i++) {
      var c = COVERS[i];
      box(c.x, c.h / 2, c.z, c.hx * 2, c.h, c.hz * 2, 0.155, 0.19, 0.24, 0);
      box(c.x, c.h + 0.02, c.z, c.hx * 2 + 0.06, 0.06, c.hz * 2 + 0.06, 0.55, 0.95, 0.25, 0.8);
      box(c.x, c.h * 0.55, c.z, c.hx * 2 + 0.03, 0.06, c.hz * 2 + 0.03, 0.30, 0.36, 0.45, 0.12);
    }
  }

  function part(root, lx, ly, lz, rx, ry, rz, sx, sy, sz, r, g, b, em, fl) {
    if (fl) {
      r += (1 - r) * fl;
      g += (1 - g) * fl;
      b += (1 - b) * fl;
    }
    composeModel(_a, lx, ly, lz, rx, ry, rz, sx, sy, sz);
    m4mul(_b, root, _a);
    drawBox(_b, r, g, b, em || 0);
  }

  function drawBot(b, camYaw) {
    var root = composeModel(_root, b.x, b.yOff, b.z, 0, b.yaw, 0, 1, 1, 1);
    var fl = b.flash;
    var moving = Math.hypot(b.vx, b.vz) > 0.35;
    var wf = b.walk;

    // legs
    for (var s = -1; s <= 1; s += 2) {
      var th = moving ? Math.sin(wf + (s > 0 ? 0 : Math.PI)) * 0.55 : 0;
      var cs = Math.cos(th), sn = Math.sin(th);
      part(root, s * 0.16, 0.84 - 0.37 * cs, -0.37 * sn, th, 0, 0, 0.19, 0.74, 0.22, 0.30, 0.11, 0.11, 0, fl);
      // boots
      part(root, s * 0.16, 0.10 + 0.16 * cs, -0.16 * sn - 0.05, 0, 0, 0, 0.21, 0.14, 0.32, 0.12, 0.12, 0.15, 0, fl);
    }
    // hips + torso
    part(root, 0, 0.86, 0, 0, 0, 0, 0.50, 0.18, 0.34, 0.24, 0.10, 0.10, 0, fl);
    part(root, 0, 1.24, 0, 0, 0, 0, 0.62, 0.72, 0.40, 0.50, 0.15, 0.13, 0, fl);
    // shoulder pads
    part(root, -0.41, 1.44, 0, 0, 0, 0, 0.24, 0.26, 0.38, 0.38, 0.12, 0.12, 0, fl);
    part(root,  0.41, 1.44, 0, 0, 0, 0, 0.24, 0.26, 0.38, 0.38, 0.12, 0.12, 0, fl);
    // chest core (emissive)
    part(root, 0, 1.30, -0.205, 0, 0, 0, 0.18, 0.18, 0.03, 1.0, 0.55, 0.2, 0.9, fl);
    // head + visor
    part(root, 0, 1.76, 0, 0, 0, 0, 0.36, 0.34, 0.36, 0.44, 0.14, 0.12, 0, fl);
    part(root, 0, 1.78, -0.185, 0, 0, 0, 0.30, 0.11, 0.04, 1.0, 0.55, 0.2, 1.0, fl);
    // arms
    part(root, -0.40, 1.36, -0.20, 0, -0.30, 0, 0.15, 0.15, 0.50, 0.30, 0.11, 0.11, 0, fl);
    part(root,  0.40, 1.36, -0.20, 0,  0.30, 0, 0.15, 0.15, 0.50, 0.30, 0.11, 0.11, 0, fl);
    // gun
    part(root, 0.02, 1.33, -0.60, 0, 0, 0, 0.11, 0.15, 0.62, 0.13, 0.14, 0.17, 0, fl);
    // muzzle flash
    if (b.muzzle > 0.06) {
      var m = b.muzzle;
      part(root, 0.02, 1.33, -0.93, 0, 0, 0, 0.18 * m + 0.03, 0.18 * m + 0.03, 0.30 * m, 1.0, 0.8, 0.35, 1.0, 0);
    }

    // billboard health bar
    if (b.spawnT <= 0) {
      var ratio = clamp(b.hp / b.maxHp, 0, 1);
      var bb = composeModel(_bb, b.x, 2.2 + b.yOff, b.z, 0, camYaw, 0, 1, 1, 1);
      composeModel(_a, 0, 0, 0, 0, 0, 0, 0.92, 0.115, 0.02);
      m4mul(_b, bb, _a);
      drawBox(_b, 0.02, 0.03, 0.045, 0.35);
      var w = 0.86 * ratio;
      var ox = -(0.86 - w) / 2;
      var hr = 1.0 + (0.62 - 1.0) * ratio;
      var hg = 0.35 + (1.0 - 0.35) * ratio;
      var hb = 0.25 + (0.28 - 0.25) * ratio;
      // keep the fill in front of the track so the two faces never z-fight
      composeModel(_a, ox, 0, 0.025, 0, 0, 0, Math.max(0.001, w), 0.075, 0.02);
      m4mul(_b, bb, _a);
      drawBox(_b, hr, hg, hb, 0.95);
    }
  }

  function drawBullets() {
    for (var i = 0; i < G.bullets.length; i++) {
      var b = G.bullets[i];
      if (b.owner === 0) {
        drawBoxDir(_m, b.x, b.y, b.z, b.vx, b.vy, b.vz, 0.035, 0.62);
        drawBox(_m, 1.0, 0.86, 0.36, 1.0);
      } else {
        drawBoxDir(_m, b.x, b.y, b.z, b.vx, b.vy, b.vz, 0.055, 0.24);
        drawBox(_m, 1.0, 0.40, 0.2, 1.0);
      }
    }
  }

  function gpart(lx, ly, lz, rx, ry, rz, sx, sy, sz, r, g, b, em) {
    composeModel(_a, lx, ly, lz, rx || 0, ry || 0, rz || 0, sx, sy, sz);
    m4mul(_b, _gun, _a);
    drawBox(_b, r, g, b, em || 0);
  }

  function drawGun(aspect) {
    var halfH = Math.tan(0.48) * 0.62;
    var halfW = halfH * aspect;
    var gx = halfW * 0.40;
    var gy = -halfH * 0.62;

    var rec = P.recoil;
    var ground = P.onGround ? 1 : 0.35;
    var bobX = Math.cos(P.bob * 0.5) * 0.006 * ground;
    var bobY = Math.sin(P.bob) * 0.006 * ground;
    var swx = P.swayX * 0.004, swy = P.swayY * 0.004;

    var rx = swy * 0.5 + rec * 0.12 + bobY;
    var ry = -swx * 0.5 + 0.02;
    var rz = -swx * 0.3 + 0.03;
    var px = gx - swx * 0.03 + bobX;
    var py = gy - swy * 0.02 + bobY + rec * 0.02;
    var pz = -0.62 + rec * 0.09;

    composeModel(_gun, px, py, pz, rx, ry, rz, 1, 1, 1);

    var metal = [0.17, 0.19, 0.23], dark = [0.10, 0.11, 0.14], lime = [0.62, 1.0, 0.28];

    gpart(0, 0, -0.05, 0, 0, 0, 0.17, 0.19, 0.50, metal[0], metal[1], metal[2], 0);
    gpart(0, 0.02, -0.38, 0, 0, 0, 0.075, 0.075, 0.32, dark[0], dark[1], dark[2], 0);
    gpart(0, 0.118, -0.04, 0, 0, 0, 0.06, 0.035, 0.34, dark[0], dark[1], dark[2], 0);
    gpart(0, 0.152, -0.27, 0, 0, 0, 0.03, 0.06, 0.03, lime[0], lime[1], lime[2], 1);
    gpart(0, 0.152, 0.09, 0, 0, 0, 0.075, 0.06, 0.03, lime[0], lime[1], lime[2], 0.85);
    gpart(0, -0.085, -0.38, 0, 0, 0, 0.085, 0.02, 0.22, lime[0], lime[1], lime[2], 0.7);
    gpart(0, -0.20, 0.12, -0.22, 0, 0, 0.12, 0.27, 0.14, dark[0], dark[1], dark[2], 0);
    gpart(0, -0.17, -0.07, 0, 0, 0, 0.10, 0.24, 0.14, metal[0], metal[1], metal[2], 0);

    if (P.shootAnim > 0.08) {
      var s = P.shootAnim;
      gpart(0, 0.02, -0.58 - s * 0.10, 0, 0, 0, 0.20 * s + 0.04, 0.20 * s + 0.04, 0.34 * s + 0.04, 1.0, 0.85, 0.35, 1.0);
    }
  }

  function render() {
    var cw = canvas.clientWidth || 1, ch = canvas.clientHeight || 1;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var W = Math.max(1, Math.round(cw * dpr));
    var H = Math.max(1, Math.round(ch * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.viewport(0, 0, W, H);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(true);

    var aspect = W / H;
    var ex, ey, ez, tx, ty, tz, fov, camYaw;

    if (G.state === 'playing' || G.state === 'paused') {
      var yaw = P.yaw, pitch = P.pitch;
      var bobY = P.onGround ? Math.sin(P.bob) * 0.03 : 0;
      var sh = G.shake;
      ex = P.x + (Math.random() - 0.5) * sh * 0.09;
      ey = P.y + EYE + bobY + (Math.random() - 0.5) * sh * 0.09;
      ez = P.z + (Math.random() - 0.5) * sh * 0.05;
      var cp = Math.cos(pitch);
      tx = ex - Math.sin(yaw) * cp;
      ty = ey + Math.sin(pitch);
      tz = ez - Math.cos(yaw) * cp;
      fov = 1.2;
      camYaw = yaw;
    } else {
      var a = G.time * 0.12;
      ex = Math.sin(a) * 9.6;
      ey = 4.4;
      ez = Math.cos(a) * 9.6;
      tx = 0; ty = 1.1; tz = 0;
      fov = 1.0;
      camYaw = a;
    }

    m4persp(_proj, fov, aspect, 0.05, 90);
    m4lookAt(_view, ex, ey, ez, tx, ty, tz);
    m4mul(_vp, _proj, _view);

    gl.uniformMatrix4fv(uVP, false, _vp);
    gl.uniform3f(uCam, ex, ey, ez);

    drawArena();
    for (var i = 0; i < G.bots.length; i++) {
      if (G.bots[i].alive) drawBot(G.bots[i], camYaw);
    }
    drawBullets();
    drawParts();

    if (G.state === 'playing') {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      m4persp(_proj2, 0.96, aspect, 0.01, 6);
      gl.uniformMatrix4fv(uVP, false, _proj2);
      gl.uniform3f(uCam, 0, 0, 0);
      drawGun(aspect);
    }
  }

  /* ------------------------- input: keyboard ------------------------- */
  window.addEventListener('keydown', function (e) {
    if (e.code === 'Enter') {
      if (G.state !== 'playing') {
        e.preventDefault();
        ovBtn.click();
      }
      return;
    }
    if (e.code === 'Escape') {
      if (e.repeat) return;
      e.preventDefault();
      if (G.state === 'playing') pauseGame(true);
      else if (G.state === 'paused') resumeGame();
      return;
    }
    keys[e.code] = true;
    if (G.state === 'playing') {
      if (e.code === 'Space') {
        if (!e.repeat) G.jumpQ = true;
        e.preventDefault();
      } else if (e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
      }
    }
  });

  window.addEventListener('keyup', function (e) { keys[e.code] = false; });

  window.addEventListener('blur', function () {
    for (var k in keys) if (keys.hasOwnProperty(k)) keys[k] = false;
    G.fireHeld = false;
  });

  /* ------------------------- input: mouse / pointer lock ------------------------- */
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  canvas.addEventListener('mousedown', function (e) {
    if (e.button !== 0 || G.touchMode) return;
    if (G.state === 'paused') {
      e.preventDefault();
      resumeGame();
      return;
    }
    if (G.state === 'playing') {
      if (document.pointerLockElement !== canvas) {
        requestLock();
        return;
      }
      G.fireHeld = true;
      e.preventDefault();
    }
  });

  window.addEventListener('mouseup', function (e) {
    if (e.button === 0) G.fireHeld = false;
  });

  document.addEventListener('mousemove', function (e) {
    if (G.state !== 'playing' || G.touchMode) return;
    if (document.pointerLockElement !== canvas) return;
    var mx = e.movementX || 0, my = e.movementY || 0;
    mx = clamp(mx, -150, 150);
    my = clamp(my, -150, 150);
    P.yaw -= mx * SENS;
    P.pitch = clamp(P.pitch - my * SENS, -1.45, 1.45);
    P.swayX = clamp(P.swayX + mx * 0.5, -14, 14);
    P.swayY = clamp(P.swayY + my * 0.5, -14, 14);
  });

  document.addEventListener('pointerlockchange', function () {
    G.locked = document.pointerLockElement === canvas;
    if (G.locked) {
      if (G.state === 'paused' || G.state === 'playing') {
        G.state = 'playing';
        G.silentPause = false;
        body.classList.remove('silent-paused');
        btnPause.setAttribute('aria-label', 'Pause');
        hideOverlay();
      }
    } else if (G.state === 'playing' && !G.touchMode) {
      pauseGame(true);
    }
  });

  document.addEventListener('pointerlockerror', function () {
    if (G.state === 'playing' && !G.touchMode) pauseGame(true);
  });

  /* ------------------------- input: touch ------------------------- */
  var stickId = null, stickOX = 0, stickOY = 0;
  var lookId = null, lookX = 0, lookY = 0;

  function releaseTouches() {
    stickId = null; lookId = null;
    stick.style.display = 'none';
    knob.style.transform = 'translate(0px,0px)';
    joy.x = 0; joy.y = 0;
    clearHoldButtons();
  }

  function clearHoldButtons() {
    btnFire.classList.remove('active');
    btnJump.classList.remove('active');
  }

  canvas.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' || G.state !== 'playing') return;
    e.preventDefault();
    if (e.clientX < window.innerWidth * 0.5 && stickId === null) {
      stickId = e.pointerId;
      stickOX = e.clientX; stickOY = e.clientY;
      stick.style.left = e.clientX + 'px';
      stick.style.top = e.clientY + 'px';
      stick.style.display = 'block';
      knob.style.transform = 'translate(0px,0px)';
      joy.x = 0; joy.y = 0;
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    } else if (lookId === null) {
      lookId = e.pointerId;
      lookX = e.clientX; lookY = e.clientY;
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    }
  });

  canvas.addEventListener('pointermove', function (e) {
    if (e.pointerId === stickId) {
      var dx = e.clientX - stickOX, dy = e.clientY - stickOY;
      var len = Math.hypot(dx, dy);
      if (len > STICK_R) { dx = dx / len * STICK_R; dy = dy / len * STICK_R; }
      knob.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)';
      joy.x = dx / STICK_R; joy.y = dy / STICK_R;
    } else if (e.pointerId === lookId) {
      var lx = e.clientX - lookX, ly = e.clientY - lookY;
      lookX = e.clientX; lookY = e.clientY;
      lx = clamp(lx, -120, 120); ly = clamp(ly, -120, 120);
      P.yaw -= lx * T_LOOK;
      P.pitch = clamp(P.pitch - ly * T_LOOK, -1.45, 1.45);
      P.swayX = clamp(P.swayX + lx * 0.4, -14, 14);
      P.swayY = clamp(P.swayY + ly * 0.4, -14, 14);
    }
  });

  function endTouch(e) {
    if (e.pointerId === stickId) {
      stickId = null;
      stick.style.display = 'none';
      knob.style.transform = 'translate(0px,0px)';
      joy.x = 0; joy.y = 0;
    }
    if (e.pointerId === lookId) lookId = null;
  }

  canvas.addEventListener('pointerup', endTouch);
  canvas.addEventListener('pointercancel', endTouch);
  canvas.addEventListener('lostpointercapture', endTouch);

  function bindHold(el, onDown, onUp) {
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      initAudio();
      el.classList.add('active');
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
      onDown();
    });
    function up() {
      el.classList.remove('active');
      if (onUp) onUp();
    }
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  }

  bindHold(btnFire, function () { G.fireHeld = true; }, function () { G.fireHeld = false; });
  bindHold(btnJump, function () { G.jumpQ = true; }, null);

  // coarse pointer => touch mode from the start; any real touch also enables it
  if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
    G.touchMode = true;
    body.classList.add('touch');
  }
  /* ------------------------- mobile fullscreen + landscape ------------------------- */
  // Only for touch devices. Browsers need a user gesture, so this runs on
  // the first touch and on PLAY.
  function isTouchDevice() {
    return G.touchMode ||
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
      (navigator.maxTouchPoints || 0) > 0;
  }

  // True while the browser can lock the screen to landscape (Android Chrome).
  // iOS Safari and most in-app browsers have no orientation lock.
  var orientationLockAvailable =
    !!((screen.orientation && typeof screen.orientation.lock === 'function') ||
       typeof screen.lockOrientation === 'function');

  function updateRotateHint() {
    var portrait = window.innerHeight > window.innerWidth;
    body.classList.toggle('show-rotate', isTouchDevice() && portrait && !orientationLockAvailable);
  }

  function enterMobileFullscreen() {
    if (!isTouchDevice()) return;
    if (document.fullscreenElement || document.webkitFullscreenElement) return;

    function lockLandscape() {
      try {
        if (screen.orientation && screen.orientation.lock) {
          var lp = screen.orientation.lock('landscape');
          if (lp && lp.then) {
            lp.then(function () {
              orientationLockAvailable = true;
              updateRotateHint();
            }, function () {
              orientationLockAvailable = false;
              updateRotateHint();
            });
          }
        } else if (screen.lockOrientation) {
          screen.lockOrientation('landscape');
        } else {
          orientationLockAvailable = false;
        }
      } catch (e) { orientationLockAvailable = false; }
      updateRotateHint();
    }

    var el = document.documentElement;
    var req = el.requestFullscreen || el.webkitRequestFullscreen || el.webkitRequestFullScreen ||
              el.mozRequestFullScreen || el.msRequestFullscreen;
    if (!req) { lockLandscape(); return; }
    var p = null;
    try { p = req.call(el); } catch (e) { p = null; }
    if (p && p.then) p.then(lockLandscape, lockLandscape);
    else lockLandscape();
  }

  window.addEventListener('touchstart', function () {
    if (!G.touchMode) {
      G.touchMode = true;
      body.classList.add('touch');
    }
    updateRotateHint();
  }, { capture: true, passive: true });

  window.addEventListener('resize', updateRotateHint);
  window.addEventListener('orientationchange', updateRotateHint);
  updateRotateHint();

  /* ------------------------- share result ------------------------- */
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function siteRootUrl() {
    try {
      return new URL('../', window.location.href).href;
    } catch (e) {
      return window.location.origin + '/';
    }
  }

  function downloadScoreCard() {
    var wave = Math.max(1, G.wave);
    var c = document.createElement('canvas');
    c.width = 1000;
    c.height = 1250;
    var x = c.getContext('2d');
    if (!x) return;

    // Rounded corners for the result card.
    x.save();
    roundRect(x, 0, 0, c.width, c.height, 56);
    x.clip();

    var bg = x.createLinearGradient(0, 0, 0, c.height);
    bg.addColorStop(0, '#0d160f');
    bg.addColorStop(1, '#04060a');
    x.fillStyle = bg;
    x.fillRect(0, 0, c.width, c.height);

    var halo = x.createRadialGradient(500, 300, 40, 500, 300, 640);
    halo.addColorStop(0, 'rgba(156,255,46,0.16)');
    halo.addColorStop(1, 'rgba(156,255,46,0)');
    x.fillStyle = halo;
    x.fillRect(0, 0, c.width, c.height);

    x.strokeStyle = '#76C922';
    x.lineWidth = 6;
    roundRect(x, 28, 28, c.width - 56, c.height - 56, 40);
    x.stroke();

    x.textAlign = 'center';
    x.textBaseline = 'middle';

    // Same font stack as the main website (system UI font, not Roboto).
    var ui = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Helvetica Neue", "Segoe UI", Roboto, Arial, sans-serif';

    x.fillStyle = '#76C922';
    x.font = '700 30px ' + ui;
    x.fillText('LINO LV · MINI GAME', 500, 120);

    x.fillStyle = '#f2f8e9';
    x.font = '132px "Aldo the Apache", ' + ui;
    x.fillText('FIGHTRENA', 500, 245);

    x.fillStyle = '#aeb9c6';
    x.font = '700 38px ' + ui;
    x.fillText('You fell on wave ' + wave + '.', 500, 350);

    var stats = [
      { label: 'WAVE', value: String(wave) },
      { label: 'KILLS', value: String(G.kills) },
      { label: 'SCORE', value: String(G.score) }
    ];
    var boxW = 268, boxH = 250, gap = 24;
    var totalW = boxW * 3 + gap * 2;
    var startX = (c.width - totalW) / 2;
    for (var i = 0; i < stats.length; i++) {
      var bx = startX + i * (boxW + gap);
      var by = 470;
      x.fillStyle = 'rgba(255,255,255,0.05)';
      x.strokeStyle = 'rgba(156,255,46,0.28)';
      x.lineWidth = 2;
      roundRect(x, bx, by, boxW, boxH, 28);
      x.fill();
      x.stroke();

      x.fillStyle = '#ffffff';
      x.font = '92px "Aldo the Apache", ' + ui;
      x.fillText(stats[i].value, bx + boxW / 2, by + 100);

      x.fillStyle = '#8a97a6';
      x.font = '700 26px ' + ui;
      x.fillText(stats[i].label, bx + boxW / 2, by + 185);
    }

    x.fillStyle = '#9CFF2E';
    x.font = '700 40px ' + ui;
    var playUrl = siteRootUrl();
    x.fillText('Play here: ' + playUrl, 500, c.height - 150);
    x.restore();

    var filename = 'fightrena-wave-' + wave + '-score-' + G.score + '.png';
    var shareText = 'Play here: ' + playUrl;
    function triggerDownload(url) {
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    function finishCanvas() {
      function fallbackDownload() {
        if (c.toBlob) {
          c.toBlob(function (blob) {
            if (!blob) return;
            var url = URL.createObjectURL(blob);
            triggerDownload(url);
            setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
          }, 'image/png');
        } else {
          triggerDownload(c.toDataURL('image/png'));
        }
      }
      // Mobile: open the native share sheet (Android share menu, iOS share sheet).
      if (isTouchDevice() && navigator.share && c.toBlob) {
        c.toBlob(function (blob) {
          if (!blob) { fallbackDownload(); return; }
          var withFile = null;
          try {
            var file = new File([blob], filename, { type: 'image/png' });
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
              withFile = { files: [file], text: shareText, title: 'Fightrena' };
            }
          } catch (e) { withFile = null; }
          var data = withFile || { text: shareText, title: 'Fightrena', url: shareText };
          navigator.share(data).catch(function (err) {
            if (err && err.name === 'AbortError') return;
            fallbackDownload();
          });
        }, 'image/png');
      } else {
        fallbackDownload();
      }
    }
    // Wait for the site fonts so the card uses them on the first share too.
    if (document.fonts && document.fonts.load) {
      Promise.all([
        document.fonts.load('132px "Aldo the Apache"'),
        document.fonts.load('92px "Aldo the Apache"')
      ]).catch(function () {}).then(finishCanvas);
    } else {
      finishCanvas();
    }
  }

  /* ------------------------- buttons ------------------------- */
  ovBtn.addEventListener('click', function () {
    initAudio();
    enterMobileFullscreen();
    if (G.state === 'menu' || G.state === 'dead') startGame();
    else if (G.state === 'paused') resumeGame();
  });

  btnPause.addEventListener('click', function () {
    if (G.state === 'playing') pauseGame(true);
    else if (G.state === 'paused') resumeGame();
  });

  shareBtn.addEventListener('click', downloadScoreCard);

  homeLink.addEventListener('click', function () { G.fireHeld = false; });

  /* ------------------------- main loop ------------------------- */
  var last = performance.now();

  function frame(now) {
    var dt = (now - last) / 1000;
    last = now;
    if (!(dt > 0)) dt = 0.016;
    if (dt > 0.05) dt = 0.05;

    G.time += dt;

    if (G.state === 'playing') {
      update(dt);
    } else if (G.state === 'menu' || G.state === 'dead') {
      updateParts(dt);
      drawItemsIdle(dt);
    }

    render();
    requestAnimationFrame(frame);
  }

  // bots still flash / fade a little while the overlay is up
  function drawItemsIdle(dt) {
    for (var i = 0; i < G.bots.length; i++) {
      var b = G.bots[i];
      b.flash *= Math.exp(-10 * dt);
      b.muzzle *= Math.exp(-18 * dt);
    }
  }

  showOverlay('menu');
  updateHUD();
  requestAnimationFrame(frame);

})();
