# Sky renderer fallback and performance assumptions

The landing scene in `src/components/sky/` is decorative. It sits behind the page, it is
hidden from assistive technology, and it never takes pointer input. This note explains how the
renderer is chosen, how to force the fallback locally, and how to collect traces that can be
compared between machines without a particular graphics card.

## When each renderer is chosen

`SkyScene` mounts one canvas and one SVG overlay, then decides in `useEffect`:

1. If `IntersectionObserver` is missing, nothing is mounted at all. The CSS background in
   `SkyScene.module.css` stays as the only decoration.
2. The observer waits for the canvas to come into view. Only then does it arm a 350 ms defer,
   so a scene that is never looked at costs nothing.
3. If `navigator.connection.saveData` is true, the WebGL import is skipped entirely, because
   the visitor has asked for less data. The pointer path can still mount the SVG fallback.
4. Otherwise the renderer module is imported and `mountSky` runs. If it returns no stop
   function, if the import rejects, or if the context is lost later, the SVG fallback is
   mounted instead.
5. A pointer that arrives before the canvas reports `data-ready="true"` also mounts the SVG
   fallback early, so the scene responds to the pointer on slow machines instead of waiting.

`canvas[data-ready="true"]` is the observable signal that WebGL is running.
`svg[data-sky-fallback]` is the signal that the SVG path is running. Both are what the browser
scripts wait for.

## Forcing the fallback locally

Any one of these makes the SVG path run, and none needs a code change:

- Block the renderer chunk. In DevTools, open Network request blocking and add `sky-renderer`,
  then reload. The dynamic import rejects and the fallback mounts.
- Disable WebGL for one launch, for example
  `chrome --disable-webgl --user-data-dir=/tmp/sky-check http://localhost:3000/`, or turn on
  the equivalent block in Firefox with `webgl.disabled` set to true in `about:config`.
- Turn on save data in DevTools Network conditions and move the pointer over the scene. The
  WebGL import is skipped and the pointer mounts the SVG fallback.

To confirm which path is live, check for `document.querySelector("canvas[data-ready]")` and
`document.querySelector("svg[data-sky-fallback]")`. Exactly one should be present after the
scene settles.

## Collecting comparable traces

The repository ships four browser scripts that drive an already running site. They are
read only and never sign or submit anything.

```bash
npm run dev                                   # or npm run start after a build
npm run test:browser                          # smoke: page, wallet controls, scene state
npm run test:browser:trace                    # performance trace with a fixed provider delay
npm run test:browser:sky-assets               # block and delay the sky artwork
node scripts/browser-motion.mjs               # motion and preference checks
```

The asset script holds back every `/sky/` request, first by aborting it and then by delaying it,
and checks that the hero copy and the bridge controls stay visible inside a fixed budget. It
also compares the hero, panel and amount boxes before and after the scene settles, so a missing
or late texture can only end in a stable empty or SVG fallback state.

The knobs that make runs comparable:

- `HYPERION_BROWSER_URL` points a script at the site under test. The trace and smoke scripts
  default to `http://127.0.0.1:3100` and the motion script defaults to `http://localhost:3000/`.
- `HYPERION_BROWSER` chooses `chromium` or `firefox` for the trace script.
- `HYPERION_BROWSER_EXECUTABLE` points at any installed browser binary, which is how a run
  works without Playwright downloading its own browsers.
- `HYPERION_BROWSER_CDP_URL` attaches the motion script to an existing browser session.
- `HYPERION_PROVIDER_DELAY_MS` fixes the simulated quote provider delay from 0 to 5000 ms.
  Comparing two machines only means something when this value matches.
- `HYPERION_TRACE_FILE` writes the trace report as JSON, which is the artifact to attach to a
  review.

## What the numbers can and cannot say

The scene is a decoration, so a slow frame is not a correctness failure. Frame timing depends
on the machine's GPU, the compositor and the display refresh rate, and the renderer
deliberately caps pixel density at 1.5 and scales it down for large surfaces to keep the work
bounded. Read a trace as a comparison between two runs of the same commit on the same machine
and the same provider delay, never as a promise about a particular device.

What is portable across machines:

- The renderer decision order above, which the deterministic test suite pins.
- The pointer gate in `src/components/sky/pointer-gate.ts`: while a native dialog is open the
  scene ignores presses and movement, clears effects that are already visible, and resumes when
  the dialog closes. Dialog controls keep their own interactions.
- The frame buffer rule in `src/components/sky/sky-frame.ts`: the backing store ratio is the
  smallest of 1.5, the device pixel ratio and the ratio that keeps the canvas inside 475,000
  pixels. The cap applies only to the canvas; text and controls keep the browser's normal
  device-pixel rendering.
- The budgets in `scripts/bundle-budget.mjs`, which cap the client bytes the scene can add.
- The CSS contract in `SkyScene.module.css`: the scene stays behind content
  (`z-index: -2`), ignores pointer input (`pointer-events: none`), and never appears in the
  accessibility tree (`aria-hidden="true"` on the wrapper).

`test/sky-frame.test.ts` checks the frame rule at representative high-DPI fixtures. Start the
site and run `npm run test:browser:sky-dpr` to compare the live canvas backing store and the CSS
size of the heading, amount field and sky control at 1x, 2x, 3x and 4x.
