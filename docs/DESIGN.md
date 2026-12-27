# How it looks and talks

## The feel
**Plush: a few glossy toys on a quiet white shelf.** The room is black, white and soft grey, so the only things that catch the eye are the habits and what's done.

It borrows from:
- **An iPhone home screen.** Habits are square icons with one word under them, not rows in a table.
- **Glossy plastic toys.** One 3D object per habit, bright and slightly shiny, always seen from the same angle. Made with `tools/icons/`, never emoji or stock icons.
- **iOS itself.** The phone's own rounded font, floating round buttons, sheets that pull down, a small bounce on tap.
- **One big number.** Money opens on the figure that matters; the detail is underneath.

It is not a stats dashboard, a spreadsheet or a game: no walls of charts, badges, confetti or streak flames.

## The pieces
| | |
|---|---|
| Colour | Black and white. Green to lime is *done*, or *chosen* (an item sent to Today). Green, orange and blue only as chart colours in Money. |
| Background | Warm off-white, or near-black. Never pure white or pure black behind cards. |
| Shape | Pills and circles for buttons, big round corners for cards. No sharp corners, few lines. |
| Depth | One faint shadow. Only the tab bar, menus and the player float higher. |
| Type | Heavy titles, medium text, grey for the second thing. Sentence case. |
| Movement | Short, with a little bounce. It answers a tap, and never plays by itself. |

New screen? Put it next to Today: if it looks louder, take something out.

## Rules
- **Few words.** A number, a name or an icon beats a sentence. No explanations on screen, no subtitles, no tips.
- Soft, round, mostly black and white. The green-to-lime gradient (`--sel`) means *done* or *chosen*, never decoration.
- Use the variables at the top of `styles.css` and the existing pieces (`.card`, `.pill`, `.chip`, `.round`, `.btn`, sheet, toast) before making new ones.
- Tap targets are at least 44px. Text size is the owner's choice (`--body`); layouts must survive the biggest one on a 320px screen.
- Light and dark both matter. Respect reduced motion.
- Every tap reacts at once; saving happens behind it. Deleting offers Undo, never "Are you sure?".
- Tap does the main thing, hold opens the menu, swipe changes the day. Anything reachable by gesture also works with a keyboard or in a menu.
