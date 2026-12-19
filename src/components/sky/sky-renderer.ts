import { fragmentShader, vertexShader } from "./sky-shader";
import { decorativePointerBlocked, watchModalOpening } from "./pointer-gate";

const textureNames = ["sky", "eye", "hand", "poses"] as const;
const textureFiles = ["sky", "eye", "hand", "hands"] as const;
const tearLimit = 18;
const frameInterval = 1000 / 24;
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => clamp(value) ** 2 * (3 - 2 * clamp(value));

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

export async function mountSky(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  onUnavailable: () => void,
  onReady: () => void,
  recentPointer: () => PointerEvent | undefined,
) {
  const stage = canvas.parentElement?.parentElement;
  const aborted = () => signal.aborted;
  if (!stage || aborted()) return;
  const viewport: HTMLElement = stage;
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return;
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexShader);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentShader);
  const program = gl.createProgram() as WebGLProgram | null;
  const buffer = gl.createBuffer() as WebGLBuffer | null;
  const textures: WebGLTexture[] = [];
  const removeResources = () => {
    for (const texture of textures) gl.deleteTexture(texture);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
  };
  if (!vertex || !fragment || !program || !buffer) {
    removeResources();
    return;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    removeResources();
    return;
  }
  const ratios = new Float32Array(textureNames.length);
  const upload = async (index: number) => {
    const image = new Image();
    image.decoding = "async";
    image.src = `/sky/${textureFiles[index]}.webp`;
    await image.decode();
    if (aborted()) return false;
    const texture = gl.createTexture() as WebGLTexture | null;
    if (!texture) return false;
    textures.push(texture);
    ratios[index] = image.naturalWidth / image.naturalHeight;
    gl.activeTexture(gl.TEXTURE0 + index);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return true;
  };
  const uploaded = await Promise.allSettled(textureNames.map((_, index) => upload(index)));
  if (aborted() || uploaded.some((result) => result.status !== "fulfilled" || !result.value)) {
    removeResources();
    return;
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "position");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const resolution = uniform("resolution");
  const ripField = uniform("tears[0]");
  const pointerField = uniform("pointer");
  const time = uniform("time");
  const opening = uniform("opening");
  const motion = uniform("motion");
  gl.uniform4fv(uniform("imageAspect"), ratios);
  textureNames.forEach((name, index) => {
    gl.uniform1i(uniform(name), index);
  });

  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  const pointer = { x: 0, y: 0, inside: false };
  const tears: { x: number; y: number; born: number; life: number; radius: number }[] = [];
  const tearBuffer = new Float32Array(tearLimit * 4);
  let lastTear: { x: number; y: number } | undefined;
  let visible = false;
  let stopped = false;
  let raf = 0;
  let lastFrame = 0;
  let activeTime = 0;
  let resized = true;

  const render = (now: number) => {
    if (resized) {
      const { width, height } = viewport.getBoundingClientRect();
      if (!width || !height) return;
      const density = Math.min(1.5, devicePixelRatio || 1, Math.sqrt(475_000 / (width * height)));
      canvas.width = Math.max(1, Math.round(width * density));
      canvas.height = Math.max(1, Math.round(height * density));
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(resolution, canvas.width, canvas.height);
      resized = false;
    }
    if (lastFrame && !preference.matches) activeTime += now - lastFrame;
    lastFrame = now;
    const age = preference.matches ? 0 : activeTime / 1000;
    const progress = clamp((age - 0.35) / 1.5);
    const aperture = 1 - (1 - progress) ** 4 + Math.sin(Math.PI * progress) ** 4 * 0.035;
    tearBuffer.fill(0);
    for (const [index, tear] of tears.entries()) {
      const fraction = (age - tear.born) / tear.life;
      if (fraction < 0 || fraction >= 1 || preference.matches) continue;
      const radius = tear.radius * smooth(fraction / 0.07) * (1 - smooth((fraction - 0.14) / 0.86));
      tearBuffer.set([tear.x, tear.y, 0, radius], index * 4);
    }
    gl.uniform4fv(ripField, tearBuffer);
    gl.uniform3f(pointerField, pointer.x, pointer.y, Number(pointer.inside));
    gl.uniform1f(time, age);
    gl.uniform1f(opening, preference.matches ? 1 : aperture);
    gl.uniform1f(motion, Number(!preference.matches));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!canvas.dataset.ready) {
      canvas.dataset.ready = "true";
      onReady();
    }
  };

  function tick(now: number) {
    raf = 0;
    if (!canRender()) return;
    if (!lastFrame || resized || now - lastFrame >= frameInterval - 2 || preference.matches)
      render(now);
    if (!preference.matches) raf = requestAnimationFrame(tick);
  }

  function canRender() {
    return visible && !document.hidden && !stopped;
  }

  function schedule() {
    if (raf || !canRender()) return;
    raf = requestAnimationFrame(tick);
  }

  function reevaluate() {
    cancelAnimationFrame(raf);
    raf = 0;
    lastFrame = 0;
    schedule();
  }

  const observer = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting);
    if (!visible) leave();
    reevaluate();
  });
  const resize = new ResizeObserver(() => {
    resized = true;
    schedule();
  });

  function track(event: PointerEvent) {
    if (decorativePointerBlocked()) {
      leave();
      return;
    }
    if (
      stopped ||
      (event.pointerType === "touch" && !event.buttons && event.type !== "pointerdown")
    )
      return;
    const bounds = viewport.getBoundingClientRect();
    if (
      !bounds.height ||
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    ) {
      leave();
      return;
    }
    pointer.x = (event.clientX - bounds.left - bounds.width / 2) / bounds.height;
    pointer.y = (bounds.height / 2 - event.clientY + bounds.top) / bounds.height;
    pointer.inside = true;
    schedule();
    if (preference.matches) return;
    const click = event.type === "pointerdown";
    if (!click && lastTear && Math.hypot(pointer.x - lastTear.x, pointer.y - lastTear.y) < 0.055)
      return;
    lastTear = { x: pointer.x, y: pointer.y };
    if (tears.length === tearLimit) tears.shift();
    tears.push({
      ...lastTear,
      born: activeTime / 1000,
      life: click ? 4.2 : 2.8,
      radius: click ? 0.17 : 0.085 + Math.random() * 0.03,
    });
  }

  function leave() {
    pointer.inside = false;
    lastTear = undefined;
    schedule();
  }

  function fallback() {
    stopped = true;
    delete canvas.dataset.ready;
    reevaluate();
  }

  function contextLost() {
    fallback();
    onUnavailable();
  }

  observer.observe(canvas);
  resize.observe(stage);
  stage.addEventListener("pointerenter", track, { passive: true, signal });
  stage.addEventListener("pointermove", track, { passive: true, signal });
  stage.addEventListener("pointerdown", track, { passive: true, signal });
  stage.addEventListener("pointerleave", leave, { signal });
  stage.addEventListener("pointercancel", leave, { signal });
  stage.addEventListener(
    "pointerup",
    (event) => {
      if (event.pointerType === "touch") leave();
    },
    { signal },
  );
  canvas.addEventListener("webglcontextlost", contextLost, { signal });
  document.addEventListener("visibilitychange", reevaluate, { signal });
  watchModalOpening(() => {
    tears.length = 0;
    leave();
  }, signal);
  preference.addEventListener("change", reevaluate, { signal });
  const initial = recentPointer();
  if (initial) track(initial);
  return () => {
    fallback();
    observer.disconnect();
    resize.disconnect();
    removeResources();
  };
}
