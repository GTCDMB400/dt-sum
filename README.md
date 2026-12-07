# Slingshot Reflex — build + code guide

Two micro:bits, two Hummingbird Bits, four target LEDs, six distance sensors.
Board A runs the game and owns H1 + H3. Board B is a satellite and owns H2 + H4.
The two boards talk over the micro:bit radio.

Files:

| File | Goes on | What it does |
|---|---|---|
| `board_A_controller.js` | micro:bit A | picks the target, runs the 1.5 s window, keeps score, drives H1/H3 LEDs, listens to its own 3 sensors and to B's radio reports |
| `board_B_target.js` | micro:bit B | drives H2/H4 LEDs, reads its 3 sensors, radios every ball it sees, mirrors `activated_hole` and the score |

---

## 1. Wiring

**Board A** — mounted at the left side of the board (H1 above H3)

| Hummingbird port | Plug in | What it is |
|---|---|---|
| LED 1 | single-colour LED | target light **H1** |
| LED 2 | single-colour LED | target light **H3** |
| Sensor 1 | distance sensor | at H1, angled at **H4** |
| Sensor 2 | distance sensor | at H1, second angle at **H4** |
| Sensor 3 | distance sensor | at H1, pointing down at **H3** |

**Board B** — mounted at the right side (H2 above H4)

| Hummingbird port | Plug in | What it is |
|---|---|---|
| LED 1 | single-colour LED | target light **H2** |
| LED 2 | single-colour LED | target light **H4** |
| Sensor 1 | distance sensor | at H2, angled at **H3** |
| Sensor 2 | distance sensor | at H2, second angle at **H3** |
| Sensor 3 | distance sensor | at H2, pointing down at **H4** |

Each Hummingbird Bit has exactly 3 sensor ports and 3 LED ports, so two boards is the
right number for 6 sensors + 4 LEDs. Both Hummingbird battery packs must be switched on.

### How one sensor watches two holes

The sensors sit at a **top** hole and look down through it. So one sensor sees two
different distances:

* **near (< 14 cm)** — the ball is passing through the sensor's *own* top hole → report H1 (board A) or H2 (board B)
* **far (14 cm+)** — the ball is passing through the hole the sensor is angled at → report `SENSOR_HOLE`
* **no return (> 120 cm)** — at point-blank range these sensors report a huge number instead of a small one; that is
  also treated as the top hole, so a close ball on H1/H2 can never be credited to H4 (`OCCLUDE_CM`)

That is how 3 sensors per board cover all 4 holes:

```
H1  <- near reading on A's S1, S2, S3
H4  <- far reading on A's S1, S2   +   far reading on B's S3
H3  <- far reading on A's S3       +   far reading on B's S1, S2
H2  <- near reading on B's S1, S2, S3
```

---

## 2. Loading the code (MakeCode)

Do this **twice**, once per micro:bit, in two separate MakeCode projects.

1. Go to <https://makecode.microbit.org> → **New Project**.
2. **Advanced → Extensions**, search `hummingbird`, add **Hummingbird Bit**
   (package `pxt-hummingbird-bit`, by BirdBrain Technologies).
3. Switch the editor from **Blocks** to **JavaScript** (top of the page).
4. Select everything in the editor and paste the whole file
   (`board_A_controller.js` for board A, `board_B_target.js` for board B).
5. Rename the project (`Slingshot A` / `Slingshot B`) and press **Download**.
6. Plug in the micro:bit and drag the `.hex` onto the `MICROBIT` drive.

Both programs call `radio.setGroup(137)`. **If another team is also on 137, change
`RADIO_GROUP` to a different number in BOTH files** (any 0–255) and re-download both.

Start-up takes ~2 seconds — `startHummingbird()` deliberately waits for the
Hummingbird board to boot. A heart appears when the board is ready.

---

## 3. How to play

| Action | Board A | Board B |
|---|---|---|
| Start game | press **A** | — (starts when A says so) |
| Stop game | press **B** | — |
| Check a sensor | **A + B** while idle (shows S1, S2, S3 in turn) | **B** while idle |
| Show score | **B** while idle | **A** |

A round: one hole's LED lights at full brightness and fades over **1.5 s**.
Hit that hole before it goes dark → score +1, two rising notes, score on the display.
Miss → streak resets, low note, the missed hole blinks twice.
The game is endless; `hits` / `shots` are kept in the variables for stats.

`activated_hole` exists on **both** boards, is printed to the serial console, and
is carried in every radio message, so either board can be the one that reports it.

---

## 4. Tuning it to your real board (do this first)

Mount everything, then:

1. Press **A + B** on board A with nothing in front of it. Write down the three
   numbers. They are the resting distances in cm (e.g. `30, 30, 28`).
2. Open the MakeCode console (the small monitor icon under the simulator, or
   **Show console**) — the program prints
   `s=30,30,30 base=30,30,30 score=0` every 250 ms, and `TRIP s1=6 -> H1`
   whenever a sensor fires. Use this while someone rolls a ball through each hole.
3. Set the two numbers that matter:

| Constant | Default | Change it when |
|---|---|---|
| `DELTA_CM` | `5` | a ball through a hole does **not** trigger → lower to 3. Random triggers with nothing there → raise to 8–10 |
| `NEAR_CM` | `14` | a ball through the **top** hole reports a bottom hole → raise it. A bottom-hole ball reports the top hole → lower it |
| `OCCLUDE_CM` | `120` | a point-blank ball reports a huge "no return" value → treated as the top hole. Set `999` to switch this rule off |
| `MAX_HIT_CM` | `60` | readings further than this are ignored, so a person or a wall behind the board cannot trigger a hit |
| `USE_ABSOLUTE` / `ABSOLUTE_CM` | `false` / `20` | set `true` if you want "anything closer than 20 cm = a ball", in addition to the change detector |
| `SENSOR_HOLE` | A `[4,4,3]`, B `[3,3,4]` | after testing, if port 1 actually watches a different hole, just change the number |
| `SENSOR_MODE` | `["d","d","d"]` | change a port to `"l"` if you swap that distance sensor for a light sensor (it then triggers on a drop of `LIGHT_DELTA`, and always reports `SENSOR_HOLE`) |

Debug printing is on by default (`DEBUG = true`). Turn it off for the final demo —
it costs a little time in the main loop.

---

## 5. Game constants

| Constant | Default | Meaning |
|---|---|---|
| `WINDOW_MS` | 1500 | time to reload, aim and shoot |
| `SETTLE_MS` | 800 | pause between rounds |
| `COOLDOWN_MS` | 400 | same sensor cannot fire again this fast |
| `REARM_MS` | 350 | sensor must read clean this long before it can fire again |
| `GRACE_MS` | 80 | extra time allowed for a radio-reported hit |
| `SOUND_ON` | true | tones need a micro:bit **v2** (built-in speaker) or headphones |

1.5 s is genuinely tight for a slingshot. For 10–12 year olds, try `WINDOW_MS = 2500`
first, then work down as they improve. That is a one-line change on board A.

---

## 6. Radio protocol (for your design write-up)

All messages are ASCII strings, `:` separated, group 137.

| Direction | Message | Meaning |
|---|---|---|
| A → B | `S` | start / reset |
| A → B | `T:<hole>:<pct>` | this hole is live, LED brightness 0–100 (repeated ~10×/s, so the fade stays in sync and a lost packet self-heals) |
| A → B | `H:<hole>:<score>` | hit confirmed, here is the new score |
| A → B | `M:<hole>` | window expired |
| A → B | `Q` | game over |
| B → A | `EV:<hole>:<sensor>` | my sensor just saw a ball (sent twice, in case one is lost) |

Board A is the single authority: it decides the target, the timing and the score.
That is why the two boards can never disagree, and why a ball detected by B still
adds exactly one point.

---

## 7. Testing without hardware

`sim/run_sim.js` runs both programs on a virtual clock with a fake Hummingbird and a
fake radio, and plays a scripted game — all four holes, a radio-reported hit, a
wrong-hole shot, a timeout and a duplicate-trigger test.

```
node sim/run_sim.js
```

```
ALL 35 CHECKS PASSED
```

Useful if you change the logic and want to check it before re-flashing both boards.

---

## 8. If something is wrong

| Symptom | Likely cause |
|---|---|
| Only one board's LEDs light | radio group differs, or the boards are flashed with the same file (A and B are different programs) |
| A target never scores | that hole's sensor is aimed badly or out of range — press A+B and watch the reading while a ball goes through |
| Score jumps with nothing there | `DELTA_CM` too low, or the board is vibrating / someone walked behind it — raise `DELTA_CM`, check `MAX_HIT_CM` is 60, make sure the sensors are rigid |
| Hits on the top holes score the bottom holes | `NEAR_CM` too low, or the sensor is mounted further from the hole than 14 cm — raise it |
| Distance reads a constant high number | the hole is beyond the sensor's range (the common Hummingbird distance sensor is short-range, roughly 4–30 cm). Move the sensor closer / re-aim, or use a light sensor |
| Nothing works, display shows a heart then nothing | Hummingbird battery pack off or flat; `startHummingbird()` waits 2 s for it |

---

## 9. Things I had to assume — tell me if any is wrong

1. ~~The top holes are targets too~~ — **confirmed**: all four holes score. A ball
   through H1/H2 is caught at close range by the sensors mounted on those holes
   (the `NEAR_CM` / `OCCLUDE_CM` rules).
2. **"This goes the same for H-2 and H-3"** — I read that as H2 (sensors on H2 aimed
   at H3 and H4), not H3.
3. **LED/port order** — A: LED 1 = H1, LED 2 = H3; B: LED 1 = H2, LED 2 = H4. Swap the
   numbers in `LED_HOLE` if your wiring is different.
4. **No lives / no penalty for a wrong hole** — the brief did not mention either, so
   the game is endless and a wrong-hole shot is simply ignored. Easy to add.
