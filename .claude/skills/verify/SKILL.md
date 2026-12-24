---
name: verify
description: Run the Today app in a phone-sized browser with invented data, use it, and try to break it. Use after any change to the app's HTML, CSS or JS, before saying it works.
---

1. Run `node tools/verify/run.js <a scratch folder>` (about 10 seconds). It needs Playwright with Chromium, and never touches the real database.
2. Look at the screenshots it lists, at least `today`, `today-dark` and `today-small-big-text`, against `docs/DESIGN.md`. Passing checks don't mean it looks right.
3. For the change you just made, add a check to `tools/verify/run.js` that would fail without it. Invented data goes in `tools/verify/fake.js`; never copy real data.
4. Then try to break it: offline, empty, very long text, two quick taps, midnight, a swipe that starts on a button.

It can't check: real sign-in, the live database's access rules, phone notifications, the iPhone widget, or iPhone-only behaviour such as haptics. Say so when a change touches those.
