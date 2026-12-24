# How it looks and talks

- **Few words.** A number, a name or an icon beats a sentence. No explanations on screen, no subtitles, no tips.
- Soft, round, mostly black and white. The green-to-lime gradient (`--sel`) means *done* and nothing else.
- Use the variables at the top of `styles.css` and the existing pieces (`.card`, `.pill`, `.chip`, `.round`, `.btn`, sheet, toast) before making new ones.
- Tap targets are at least 44px. Text size is the owner's choice (`--body`); layouts must survive the biggest one on a 320px screen.
- Light and dark both matter. Respect reduced motion.
- Every tap reacts at once; saving happens behind it. Deleting offers Undo, never "Are you sure?".
- Tap does the main thing, hold opens the menu, swipe changes the day. Anything reachable by gesture also works with a keyboard or in a menu.
