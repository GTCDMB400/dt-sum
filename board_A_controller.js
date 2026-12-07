/* =====================================================================
   SLINGSHOT REFLEX  —  BOARD A  (game controller)
   micro:bit A  +  Hummingbird Bit A
   ---------------------------------------------------------------------
   WIRING FOR THIS BOARD
     Hummingbird LED port 1      -> LED for H1
     Hummingbird LED port 2      -> LED for H3
     Hummingbird sensor port 1   -> sensor at H1, aimed at H4   (near = H1, far = H4)
     Hummingbird sensor port 2   -> sensor at H1, aimed at H4   (second angle)
     Hummingbird sensor port 3   -> sensor at H1, aimed at H3   (near = H1, far = H3)

   HOW THE SENSORS ARE READ
     The 3 sensors sit at the top hole and look down through it. A ball
     passing through H1 is only a few cm from the lens ("near" => H1).
     A ball passing through H3 or H4 is 20-30 cm away ("far" => the hole
     that sensor is aimed at, from SENSOR_HOLE below). So one sensor can
     guard two holes: near reading = its own top hole, far reading = the
     hole it is angled at.

   RADIO PROTOCOL  (group 137, both boards must match)
     A -> B   S                    start / reset game
     A -> B   T:<hole>:<pct>       hole is live, LED brightness pct (repeated ~10x/s)
     A -> B   H:<hole>:<score>     hit confirmed
     A -> B   M:<hole>             window expired, miss
     A -> B   Q                    game over
     B -> A   EV:<hole>:<sensor>   "my sensor just saw a ball"

   WHAT THIS BOARD OWNS
     The rules: random target, the 1.5 s window, the score, the display,
     and the LEDs for H1 + H3. Board B is a satellite: it drives the LEDs
     for H2 + H4 and reports its own 3 sensors over the radio.

   MAKECODE
     1. makecode.microbit.org -> Advanced -> Extensions
     2. search "hummingbird" -> add "Hummingbird Bit"  (pxt-hummingbird-bit)
     3. paste this file into the JavaScript tab, download to micro:bit A
   ===================================================================== */

// ------------------------------- CONFIG ------------------------------
const RADIO_GROUP = 137        // change this if another team uses 137
const WINDOW_MS = 1500         // time to reload, aim and shoot
const SETTLE_MS = 800          // breathing room between rounds
const COOLDOWN_MS = 400        // ignore the same sensor re-firing this fast
const REARM_MS = 350           // sensor must read clean this long before it can fire again
const GRACE_MS = 80            // radio travel allowance on a remote hit

const DELTA_CM = 5             // change from resting distance that counts as a ball
const NEAR_CM = 14             // closer than this = the sensor's own (top) hole
const OCCLUDE_CM = 120         // reading this high = no return, i.e. something is right at the lens
const MAX_HIT_CM = 60          // a ball is never further than this; ignores movement behind the board
const USE_ABSOLUTE = false     // true = also fire when closer than ABSOLUTE_CM
const ABSOLUTE_CM = 20
const LIGHT_DELTA = 15         // light-sensor mode: brightness change that counts as a ball

const SENSOR_MODE = ["d", "d", "d"]   // "d" = distance sensor, "l" = light sensor
const SELF_HOLE = 1                   // the top hole this board is mounted on
const SENSOR_HOLE = [4, 4, 3]         // far hole each sensor is aimed at
const LED_HOLE = [1, 3]               // Hummingbird LED port 1 -> H1, port 2 -> H3

const SOUND_ON = true
const DEBUG = true             // prints sensor values to the MakeCode console

// -------------------------------- STATE ------------------------------
let activated_hole = 0         // the hole lit right now (0 = none)
let score = 0
let streak = 0
let best_streak = 0
let hits = 0
let shots = 0

let running = false
let live = false               // true only while the 1.5 s window is open
let t_round = 0                // when the current target lit up
let t_pulse = 0
let next_round_at = 0

let base = [0, 0, 0]           // resting reading of each sensor
let last_v = [0, 0, 0]
let armed = [true, true, true]
let clean_since = [0, 0, 0]
let last_trip = [-9999, -9999, -9999]
let last_debug = 0

// ------------------------------ HELPERS ------------------------------
function port3(n) {
    if (n == 1) return ThreePort.One
    if (n == 2) return ThreePort.Two
    return ThreePort.Three
}

function readSensor(i) {
    if (SENSOR_MODE[i] == "l") {
        return hummingbird.getSensor(SensorType.Light, port3(i + 1))
    }
    return hummingbird.getSensor(SensorType.Distance, port3(i + 1))
}

function tripped(i, v) {
    if (SENSOR_MODE[i] == "l") {
        // light sensor: a ball (or shadow) drops the reading
        if (v <= 0) return false
        return Math.abs(v - base[i]) > LIGHT_DELTA
    }
    // distance sensor: something suddenly entered the beam
    if (v <= 0) return base[i] > 10      // lens covered / ball at the lens
    if (v > OCCLUDE_CM) {
        // "no return": only a change counts, so a sensor looking at empty
        // space stays quiet instead of firing every loop
        return base[i] <= OCCLUDE_CM && Math.abs(v - base[i]) > DELTA_CM
    }
    if (v > MAX_HIT_CM) return false     // person/wall behind the board moved
    if (USE_ABSOLUTE && v < ABSOLUTE_CM) return true
    return Math.abs(v - base[i]) > DELTA_CM
}

function holeFor(i, v) {
    if (SENSOR_MODE[i] == "l") return SENSOR_HOLE[i]
    if (v <= 0) return SELF_HOLE         // ball right against the lens = own hole
    if (v < NEAR_CM) return SELF_HOLE    // ball inside the top hole
    // a ball pressed against the lens makes these sensors report "no return"
    // (a very large number) instead of a small distance
    if (v > OCCLUDE_CM) return SELF_HOLE
    return SENSOR_HOLE[i]                // ball at the far hole
}

function calibrate() {
    for (let i = 0; i < 3; i++) {
        let v = readSensor(i)
        if (v > 0) {
            base[i] = v
            armed[i] = true
        } else {
            // 0 means the sensor is unplugged or has no reading: keep it
            // disarmed so it cannot fire a phantom hit on this round
            base[i] = 0
            armed[i] = false
        }
        clean_since[i] = 0
    }
}

function lightHole(hole, brightness) {
    for (let i = 0; i < LED_HOLE.length; i++) {
        hummingbird.setLED(port3(i + 1), LED_HOLE[i] == hole ? brightness : 0)
    }
}

// ------------------------------- SENSORS -----------------------------
function pollSensors() {
    let now = control.millis()
    for (let i = 0; i < 3; i++) {
        let v = readSensor(i)
        last_v[i] = v

        if (!armed[i]) {
            // wait until the beam is clean again before this sensor can fire
            if (!tripped(i, v)) {
                if (clean_since[i] == 0) clean_since[i] = now
                if (now - clean_since[i] >= REARM_MS) {
                    armed[i] = true
                    clean_since[i] = 0
                    if (v > 0) base[i] = v
                }
            } else {
                clean_since[i] = 0
            }
            continue
        }

        if (tripped(i, v)) {
            armed[i] = false
            clean_since[i] = 0
            if (now - last_trip[i] >= COOLDOWN_MS) {
                last_trip[i] = now
                onTrip(holeFor(i, v), i, v)
            }
        } else if (v > 0) {
            base[i] = base[i] + (v - base[i]) * 0.05   // track slow drift
        }
    }
}

function onTrip(hole, sensor, v) {
    if (DEBUG) serial.writeLine("TRIP s" + (sensor + 1) + "=" + v + " -> H" + hole)
    if (!live) return
    if (hole != activated_hole) return
    endRound(true)
}

// -------------------------------- GAME -------------------------------
function beginRound() {
    let pick = Math.randomRange(1, 4)
    if (pick == activated_hole) pick = (pick % 4) + 1   // never the same hole twice

    activated_hole = pick
    shots += 1
    calibrate()                     // fresh baseline, the board may have been hit

    live = true
    t_round = control.millis()
    t_pulse = t_round
    lightHole(activated_hole, 100)
    radio.sendString("T:" + activated_hole + ":100")
    serial.writeLine("TARGET H" + activated_hole + "  window=" + WINDOW_MS + "ms")
}

function endRound(hit) {
    live = false
    next_round_at = control.millis() + SETTLE_MS

    if (hit) {
        score += 1
        hits += 1
        streak += 1
        if (streak > best_streak) best_streak = streak

        lightHole(activated_hole, 100)
        radio.sendString("H:" + activated_hole + ":" + score)
        if (SOUND_ON) {
            music.playTone(1047, 70)
            music.playTone(1568, 90)
        }
        basic.showNumber(score, 70)
        basic.clearScreen()
        serial.writeLine("HIT   activated_hole=" + activated_hole + " score=" + score)
    } else {
        streak = 0
        radio.sendString("M:" + activated_hole)
        lightHole(0, 0)
        if (SOUND_ON) music.playTone(165, 220)
        lightHole(activated_hole, 45)
        basic.pause(90)
        lightHole(activated_hole, 0)
        basic.showIcon(IconNames.Sad, 220)
        basic.clearScreen()
        serial.writeLine("MISS  activated_hole=" + activated_hole + " score=" + score)
    }
}

function startGame() {
    score = 0
    streak = 0
    hits = 0
    shots = 0
    activated_hole = 0
    running = true
    live = false
    calibrate()
    next_round_at = control.millis() + 600
    radio.sendString("S")
    basic.showString("GO")
    basic.clearScreen()
    serial.writeLine("GAME START")
}

function stopGame() {
    running = false
    live = false
    activated_hole = 0
    radio.sendString("Q")
    lightHole(0, 0)
    basic.showString("S" + score)
    basic.clearScreen()
}

function pulseTarget(elapsed) {
    let pct = 100 - Math.floor(elapsed * 90 / WINDOW_MS)   // 100 -> 10 over the window
    if (pct < 10) pct = 10
    lightHole(activated_hole, pct)
    radio.sendString("T:" + activated_hole + ":" + pct)
}

// ------------------------------- INPUTS ------------------------------
input.onButtonPressed(Button.A, function () {
    if (!running) startGame()
})

input.onButtonPressed(Button.B, function () {
    if (running) {
        stopGame()
    } else {
        basic.showString("S" + score)
        basic.clearScreen()
    }
})

// sensor check with both buttons, handy while setting up
input.onButtonPressed(Button.AB, function () {
    if (running) return
    for (let i = 0; i < 3; i++) {
        basic.showString("S" + (i + 1))
        basic.showNumber(readSensor(i), 120)
        basic.pause(250)
    }
    basic.clearScreen()
})

// -------------------------------- RADIO ------------------------------
radio.onReceivedString(function (msg) {
    if (!running) return
    let p = msg.split(":")
    if (p[0] != "EV") return
    if (!live) return

    let h = parseInt(p[1])
    if (h != activated_hole) return
    if (control.millis() - t_round > WINDOW_MS + GRACE_MS) return
    endRound(true)
})

// -------------------------------- LOOP -------------------------------
basic.forever(function () {
    if (!running) return

    pollSensors()
    let now = control.millis()

    if (live) {
        if (now - t_round >= WINDOW_MS) {
            endRound(false)
        } else if (now - t_pulse >= 100) {
            t_pulse = now
            pulseTarget(now - t_round)
        }
    } else if (now >= next_round_at) {
        beginRound()
    }

    if (DEBUG && now - last_debug >= 250) {
        last_debug = now
        serial.writeLine("s=" + last_v[0] + "," + last_v[1] + "," + last_v[2] +
            " base=" + Math.round(base[0]) + "," + Math.round(base[1]) + "," + Math.round(base[2]) +
            " score=" + score)
    }
})

// -------------------------------- START ------------------------------
radio.setGroup(RADIO_GROUP)
radio.setTransmitPower(7)
hummingbird.startHummingbird()
basic.showIcon(IconNames.Heart, 300)
basic.clearScreen()
serial.writeLine("BOARD A ready")
