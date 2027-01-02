# Right-to-left layout and stable identity rendering

The interface now supports right-to-left text direction without changing the order of addresses, transaction hashes, chain names or exact amounts. Hashes, recipient addresses and amount fields use `dir="ltr"` and `bdi` isolation. Spacing, drawer placement, dialogs, the skip link and the navigation indicator use logical properties or mirrored right-to-left rules. Dialog keyboard focus follows the visible reading order, including rows laid out from right to left.

The CSS build rewrites `:dir(rtl)` to language-only selectors, which do not match an explicit `dir="rtl"` attribute on the English page. Right-to-left rules therefore use `[dir="rtl"]` selectors directly.

## Verification

- `npm run check` on Node 22.22.1 passed: formatting, house rules, contrast, 48 test files and 779 tests passed with 4 skipped, lint with 0 errors and 4 pre-existing warnings, typecheck and production build with bundle budgets.
- `HYPERION_BROWSER_ARTIFACTS=docs/review/rtl-layout npm run test:browser:rtl` passed in Chromium 159.0.8154.6 against the production server. It checks the bridge form and recipient field, destination dialog reading order, recovery details and hash order, activity navigation indicator, activity search input and transfer detail without horizontal overflow.
- Pre-existing browser smoke blockers on `main`, not changed here: the root `proxy.ts` is not loaded by Next.js 16.4.6 when the app uses `src/app`, so the CSP assertions fail; the malformed `unresolved-checkpoint` fixture in `browser-smoke.mjs` now locks the bridge form.

## Captures

- [Bridge form in right-to-left layout](rtl-bridge-form.png)
- [Saved transfer recovery in right-to-left layout](rtl-review-recovery.png)
- [Transfer activity in right-to-left layout](rtl-activity.png)
