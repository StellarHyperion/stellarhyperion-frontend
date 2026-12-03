export const vertexShader = `
attribute vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;

export const fragmentShader = `
precision highp float;
uniform vec2 resolution;
uniform vec4 imageAspect;
uniform vec4 tears[18];
uniform vec3 pointer;
uniform float time;
uniform float opening;
uniform float motion;
uniform sampler2D sky, eye, hand, poses;

float hash(vec2 cell) {
  vec3 seed = fract(vec3(cell.xyx) * .1031);
  seed += dot(seed, seed.yzx + 33.33);
  return fract((seed.x + seed.y) * seed.z);
}
float noise(vec2 point) {
  vec2 tile = floor(point), offset = fract(point);
  offset = offset * offset * (3.0 - 2.0 * offset);
  return mix(mix(hash(tile), hash(tile + vec2(1,0)), offset.x),
    mix(hash(tile + vec2(0,1)), hash(tile + vec2(1,1)), offset.x), offset.y) * 2.0 - 1.0;
}
float unionField(float first, float second) {
  float blend = max(.045 - abs(first - second), 0.0) / .045;
  return max(first, second) + blend * blend * .01125;
}
vec2 cover(vec2 point, float aspect, float zoom, vec2 offset) {
  float frame = resolution.x / resolution.y;
  vec2 scale = min(vec2(frame / aspect, aspect / frame), vec2(1.0));
  return vec2(.5) + (point * vec2(1.0, -1.0) / vec2(frame, 1.0)) * scale / zoom + offset;
}
vec4 handAt(vec2 point, vec2 center) {
  vec2 uv = (point - center) * vec2(1.0, -1.0) / .44 + .5;
  if (min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) return vec4(0.0);
  vec4 pigment = texture2D(hand, uv);
  pigment.a *= smoothstep(.05, .49, uv.y) * (1.0 - smoothstep(.91, 1.0, uv.x));
  return pigment;
}
float halftone(vec2 uv) {
  float portrait = step(resolution.x / resolution.y, 1.35);
  vec2 grid = vec2(mix(172.0, 87.0, portrait), resolution.y / resolution.x * mix(84.0, 43.0, portrait));
  vec2 cell = floor(uv * grid);
  vec2 dotUV = (cell + .5) / grid;
  float right = step(.5, dotUV.x);
  float cycle = mod(time, 20.0);
  float phase = time * .314159 + right * 3.14159;
  float seed = mix(hash(cell), hash(vec2(cell.y, 7.7)), .43);
  float start = mix(6.2, 2.4, right), finish = mix(14.6, 10.4, right);
  float change = smoothstep(start, start + 1.6, cycle) * (1.0 - smoothstep(finish, finish + 1.6, cycle));
  float pose = step(seed, change);
  float tick = floor(time * 7.0);
  float glitch = step(.975, hash(vec2(cell.y, tick))) * (hash(vec2(tick, cell.y)) - .5) * 6.0 * motion;
  float local = mix(dotUV.x, 1.0 - dotUV.x, right) + glitch / grid.x;
  float reach = sin(phase) * .026 * motion;
  float size = .52 * (1.0 + .045 * sin(phase + .9) * motion);
  float x = (local + .025 - reach) / size;
  float height = size * .48 * resolution.x / resolution.y;
  float y = (dotUV.y - mix(.51, .43, portrait)) / height + .5 + local * sin(phase + 2.1) * .08 * motion;
  if (min(x, y) < 0.0 || max(x, y) > 1.0) return 0.0;
  vec2 tile = vec2(right > .5 ? .53 + (1.0 - x) * .47 : x * .47,
    mix(.06, .55, pose) + (1.0 - y) * .40);
  float ink = clamp((.84 - texture2D(poses, tile).r) / .42, 0.0, 1.0);
  ink *= .86 + .14 * sin(time * 3.2 + seed * 40.0) * motion;
  if (change > .001 && change < .999) ink *= mix(.35, 1.0, smoothstep(0.0, .12, abs(seed - change)));
  float level = min(4.0, floor((ink + .13) * 4.0)) / 4.0;
  float quiet = smoothstep(.16, .48, abs(dotUV.x - .5));
  float distanceToDot = length((fract(uv * grid) - .5) * vec2(1.0, 2.05));
  return (1.0 - smoothstep(max(level * .44 - .068, 0.0), level * .44 + .024, distanceToDot)) * step(.2, level) * quiet;
}
void main() {
  vec2 uv = gl_FragCoord.xy / resolution;
  float frame = resolution.x / resolution.y;
  vec2 point = (uv - .5) * vec2(frame, 1.0);
  vec2 tearCenter = vec2(0.0, .18);
  vec2 diff = point - tearCenter;
  float base = .224 * opening - length(diff * vec2(1.15, 1.0));
  base += .066 * noise(diff * 7.5) * opening - (1.0 - opening) * .12;
  float field = base;
  for (int index = 0; index < 18; index++) {
    vec4 tear = tears[index];
    if (tear.w > 0.0) field = unionField(field, tear.w - length(point - tear.xy));
  }
  if (pointer.z > .0) field = unionField(field, .102 - length(point - pointer.xy));
  float edge = .045 * noise(point * 13.0) + .021 * noise(point * 42.0) + .006 * noise(point * 120.0);
  field += edge;
  float grain = hash(gl_FragCoord.xy + floor(time * 12.0)) - .5;
  vec2 drift = vec2(sin(time * .052) * .012, 0.0) + noise(point * 1.4 + time * .035) * .006;
  vec2 parallax = clamp(pointer.xy, -.8, .8) * pointer.z * motion;
  vec3 cloud = texture2D(sky, cover(point, imageAspect.x, 1.06, drift + parallax * .006)).rgb;
  float cloudTone = dot(cloud, vec3(.27, .55, .18));
  vec3 paper = vec3(.037, .026, .078) + cloudTone * vec3(.16, .108, .28);
  vec2 star = uv * vec2(150.0, 150.0 / frame);
  float starSeed = hash(floor(star));
  float stars = step(.961, starSeed) * (1.0 - smoothstep(.045, .205, length(fract(star) - .5)));
  float orbit = point.y - (.392 - point.x * point.x * .29);
  float plasma = .59 + .41 * noise(vec2(point.x * 10.0 - time * .52, time * .55));
  float streak = pow(.5 + .5 * sin(point.x * 10.0 - time * 1.4), 16.0);
  float rim = exp(-abs(orbit) * 60.0) * (plasma + streak * .42) + exp(-abs(orbit) * 9.0) * .38;
  paper += (stars * .43 + rim * .45) * vec3(.59, .34, 1.0);
  paper += halftone(uv) * vec3(.43, .29, .66);
  float focus = 1.0 - smoothstep(.02, .65, length((uv - vec2(.5, .18)) / vec2(.62, .85)));
  float fade = max(focus, 1.0 - smoothstep(0.0, .42, uv.y));
  paper = mix(paper, vec3(.0353, .0275, .0627), fade);
  float lip = smoothstep(-.064, -.009, field) * .22;
  float width = .008 + .014 * (.5 + .5 * noise(point * 78.0));
  float fiber = noise(point * vec2(180.0, 86.0)) * .055;
  vec3 core = vec3(.91, .88, 1.0) * (.71 + .29 * smoothstep(-.011, -.002, -field) + fiber);
  vec3 painting = texture2D(eye, cover(point + vec2(0.0, -.18), imageAspect.y, 1.08, -parallax * .016)).rgb;
  painting = mix(painting, painting * vec3(.69, .66, 1.0), .33);
  float nearEye = 1.0 - smoothstep(.17, .34, length(diff));
  vec3 night = vec3(.065, .041, .144) + stars * vec3(.62, .54, .86);
  vec3 inner = mix(night, painting * (1.0 - focus * .56), nearEye);
  inner *= mix(.42, 1.0, smoothstep(0.0, .075, field));
  vec3 color = mix(paper * (1.0 - lip), core, smoothstep(-width - .003, -width + .002, field));
  color = mix(color, inner, smoothstep(-.002, .002, field));
  vec2 handCenter = tearCenter + vec2(.043, -.159 + (1.0 - opening) * .05);
  float arrival = smoothstep(.5, .94, opening);
  vec4 shadow = handAt(point + vec2(-.014, .013), handCenter);
  color *= 1.0 - shadow.a * .34 * arrival * (1.0 - step(0.0, field));
  vec4 paintedHand = handAt(point, handCenter);
  paintedHand.rgb *= mix(1.0, .65, smoothstep(-.012, .015, field));
  color = mix(color, paintedHand.rgb, paintedHand.a * arrival * .88);
  gl_FragColor = vec4(color + grain * .017, 1.0);
}
`;
