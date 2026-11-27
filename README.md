# Total Football

Football in the browser. Demo match: Barcelona vs Real Madrid, 2026-27 squads.

Play it at https://ashwin.top/total-football/

- Full 11 v 11 matches with fouls, offsides, set pieces, halves and goal replays.
- Ball physics with drag, spin, bounces, posts and nets.
- Team AI that finds space, makes runs, presses and covers. Three difficulty levels.
- Keyboard, Xbox controller and phone touch controls.

## Controls (keyboard, EA FC layout)

| Key | Button | Attack | Defence |
| --- | --- | --- | --- |
| W A S D | Left stick | Move | Move |
| Down arrow | A | Pass | Contain (hold) |
| Right arrow | B | Shoot | Tackle |
| Left arrow | X | Lofted pass / cross | Slide tackle |
| Up arrow | Y | Through ball | Keeper rush (hold) |
| Left Shift | RT | Sprint | Sprint |
| Right Shift | LT | Close control / shield | Jockey |
| E | LB | Switch player | Switch player |
| / or Right Alt | RB | | Teammate press (hold) |

Phone: joystick on the left (push to the edge to sprint), Shoot, Pass and Through on the right, tap anywhere on the pitch for a lofted pass.

## Build

`index.html` is the whole game in one file, built from `src/`.

```bash
npm install
npm run build          # writes index.html
npm run sim            # headless CPU vs CPU matches
```
