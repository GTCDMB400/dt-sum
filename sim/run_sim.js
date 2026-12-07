/* Offline test bench for the two micro:bit programs.
   Stubs the MakeCode + Hummingbird Bit API, runs both boards in separate
   VM contexts on one virtual clock and one virtual radio bus, then plays
   a scripted game and checks the score / LEDs / radio traffic.

   run: node sim/run_sim.js
*/
const fs = require("fs");
const vm = require("vm");
const path = require("path");

const ROOT = path.join(__dirname, "..");

// ----------------------------- virtual world -----------------------------
const clock = { now: 0 };
const boards = [];
let failures = 0;
let checks = 0;

function ok(cond, label, extra) {
    checks++;
    if (cond) {
        console.log("  PASS  " + label);
    } else {
        failures++;
        console.log("  FAIL  " + label + (extra ? "   [" + extra + "]" : ""));
    }
}

function makeRandomQueue(values, fallback) {
    let i = 0;
    return function (a, b) {
        const v = i < values.length ? values[i++] : fallback;
        return v;
    };
}

// ------------------------------- board ----------------------------------
function makeBoard(name, file, randomQueue, isMaster) {
    const board = {
        name,
        isMaster,
        leds: [0, 0, 0],
        readings: [30, 30, 30],
        injections: [],
        log: [],
        shown: "",
        forever: null,
        onMsg: null,
        radioOn: false,
        group: 0,
        hummingbirdStarted: false
    };

    const sandbox = {};
    sandbox.console = console;
    sandbox.Math = Object.create(Math);
    sandbox.Math.randomRange = randomQueue;

    sandbox.ThreePort = { One: 1, Two: 2, Three: 3 };
    sandbox.SensorType = { Light: 1, Dial: 2, Distance: 3, Sound: 4, Other: 5 };
    sandbox.IconNames = {
        Heart: "Heart", SmallHeart: "SmallHeart", Yes: "Yes", No: "No", Sad: "Sad",
        Happy: "Happy", Square: "Square", Diamond: "Diamond"
    };
    sandbox.Button = { A: "A", B: "B", AB: "AB" };

    sandbox.basic = {
        forever: function (fn) { board.forever = fn; },
        pause: function (ms) { clock.now += ms; },
        showNumber: function (n, interval) {
            const digits = String(n).length;
            board.shown = String(n);
            clock.now += (interval || 150) * digits;
        },
        showString: function (s, interval) {
            board.shown = String(s);
            clock.now += (interval || 80) * (String(s).length + 1);
        },
        showIcon: function (icon, interval) {
            board.shown = icon;
            clock.now += interval || 600;
        },
        clearScreen: function () { board.shown = ""; }
    };

    sandbox.control = { millis: function () { return clock.now; } };

    sandbox.input = {
        onButtonPressed: function (btn, fn) { board["btn" + btn] = fn; }
    };

    sandbox.serial = {
        writeLine: function (s) { board.log.push({ t: clock.now, msg: s }); }
    };

    sandbox.music = {
        playTone: function (freq, ms) { clock.now += ms || 100; }
    };

    sandbox.radio = {
        setGroup: function (g) { board.group = g; board.radioOn = true; },
        setTransmitPower: function () { },
        sendString: function (msg) {
            board.log.push({ t: clock.now, msg: "TX " + msg });
            bus.push({
                from: board.name,
                msg: msg,
                at: clock.now + 2
            });
        },
        onReceivedString: function (fn) { board.onMsg = fn; }
    };

    sandbox.hummingbird = {
        startHummingbird: function () { board.hummingbirdStarted = true; },
        setLED: function (port, value) { board.leds[port - 1] = value; },
        getSensor: function (type, port) { return board.readings[port - 1]; }
    };

    vm.createContext(sandbox);
    let src = fs.readFileSync(path.join(ROOT, file), "utf8");
    const fields = isMaster
        ? "activated_hole: activated_hole, score: score, streak: streak, hits: hits, shots: shots, running: running, live: live, base: base, last_v: last_v, armed: armed"
        : "activated_hole: activated_hole, score: score, running: running, base: base, last_v: last_v, armed: armed";
    src += "\n;globalThis.__state = function () { return {" + fields + "}; };\n";
    vm.runInContext(src, sandbox, { filename: file });

    board.sandbox = sandbox;
    board.state = function () { return sandbox.__state(); };
    boards.push(board);
    return board;
}

const bus = [];
function deliver() {
    for (let i = bus.length - 1; i >= 0; i--) {
        if (bus[i].at > clock.now) continue;
        const m = bus[i];
        bus.splice(i, 1);
        const target = boards.find(function (b) { return b.name !== m.from; });
        if (process.env.BUS_DEBUG) console.log("BUS", Math.round(clock.now), m.from, "->", target && target.name, m.msg);
        if (target && target.onMsg) target.onMsg(m.msg);
    }
}

function applyInjections(b) {
    b.readings = [30, 30, 30];
    for (let i = b.injections.length - 1; i >= 0; i--) {
        const inj = b.injections[i];
        if (clock.now >= inj.at && clock.now < inj.at + inj.ms) {
            b.readings[inj.port] = inj.value;
        } else if (clock.now >= inj.at + inj.ms) {
            b.injections.splice(i, 1);
        }
    }
}

function tick() {
    clock.now += 3;
    for (const b of boards) applyInjections(b);
    deliver();
    for (const b of boards) {
        if (b.forever) b.forever();
    }
    deliver();
}

function runFor(ms) {
    const end = clock.now + ms;
    let guard = 0;
    while (clock.now < end) {
        if (guard++ > 100000) throw new Error("runaway loop");
        tick();
    }
}

function runUntil(pred, maxMs) {
    const end = clock.now + maxMs;
    while (clock.now < end) {
        if (pred()) return true;
        tick();
    }
    return pred();
}

function ball(board, port, value, ms) {
    board.injections.push({ port: port, value: value, at: clock.now, ms: ms || 15 });
}

// ------------------------------- script ---------------------------------
const master = makeBoard("A", "board_A_controller.js", makeRandomQueue([1, 2, 3, 4, 1, 2, 1], 1), true);
const slave = makeBoard("B", "board_B_target.js", makeRandomQueue([], 1), false);

console.log("\n=== boot ===");
ok(master.hummingbirdStarted, "board A starts Hummingbird");
ok(slave.hummingbirdStarted, "board B starts Hummingbird");
ok(master.group === 137 && slave.group === 137, "both radios on group 137");
ok(master.radioOn && slave.radioOn, "both radios on");

console.log("\n=== press A: game starts, first target = H1 ===");
master.btnA();
runUntil(function () { return master.state().live; }, 3000);
runFor(10);
let st = master.state();
ok(st.live, "master is live");
ok(st.activated_hole === 1, "activated_hole is 1", "got " + st.activated_hole);
ok(master.leds[0] === 100 && master.leds[1] === 0, "board A LEDs: H1 on, H3 off", JSON.stringify(master.leds));
ok(slave.state().activated_hole === 1, "activated_hole mirrored to board B", "got " + slave.state().activated_hole);
ok(slave.leds[0] === 0 && slave.leds[1] === 0, "board B LEDs both off for H1", JSON.stringify(slave.leds));

console.log("\n=== ball through H1 (near reading on A sensor 1) ===");
ball(master, 0, 6, 15);
runFor(80);
st = master.state();
ok(st.score === 1, "score is 1", "got " + st.score);
ok(st.hits === 1, "hits is 1");
ok(!st.live, "window closed after the hit");
ok(master.leds[0] === 100, "H1 LED stays lit on hit");
ok(slave.state().score === 1, "score mirrored to board B", "got " + slave.state().score);

console.log("\n=== next target = H2, ball through the top hole on board B ===");
runUntil(function () { return master.state().live; }, 3000);
runFor(10);
st = master.state();
ok(st.activated_hole === 2, "activated_hole is 2", "got " + st.activated_hole);
ok(slave.leds[0] === 100 && slave.leds[1] === 0, "board B LEDs: H2 on, H4 off", JSON.stringify(slave.leds));
ball(slave, 0, 6, 15);
runFor(120);
st = master.state();
ok(st.score === 2, "radio-reported hit scored on board A", "got " + st.score);
ok(slave.state().score === 2, "score mirrored back to board B", "got " + slave.state().score);

console.log("\n=== target H3, ball through the far hole (A sensor 3, 22 cm) ===");
runUntil(function () { return master.state().live; }, 3000);
runFor(10);
st = master.state();
ok(st.activated_hole === 3, "activated_hole is 3", "got " + st.activated_hole);
ok(master.leds[1] === 100 && master.leds[0] === 0, "board A LEDs: H3 on, H1 off", JSON.stringify(master.leds));
ball(master, 2, 22, 15);
runFor(80);
ok(master.state().score === 3, "far-hole hit scored", "got " + master.state().score);

console.log("\n=== target H4, ball through the far hole on board B ===");
runUntil(function () { return master.state().live; }, 3000);
runFor(10);
st = master.state();
ok(st.activated_hole === 4, "activated_hole is 4", "got " + st.activated_hole);
ok(slave.leds[1] === 100 && slave.leds[0] === 0, "board B LEDs: H4 on, H2 off", JSON.stringify(slave.leds));
ball(slave, 2, 22, 15);
runFor(120);
ok(master.state().score === 4, "board B far hit scored", "got " + master.state().score);

console.log("\n=== target H1, ball so close the sensor reports no-return (298) ===");
runUntil(function () { return master.state().live; }, 3000);
runFor(10);
st = master.state();
ok(st.activated_hole === 1, "activated_hole is 1", "got " + st.activated_hole);
ball(master, 0, 298, 15);
runFor(80);
ok(master.state().score === 5, "point-blank ball scores H1, not H4", "got " + master.state().score);

console.log("\n=== target H2, point-blank ball on board B ===");
runUntil(function () { return master.state().live; }, 3000);
runFor(10);
st = master.state();
ok(st.activated_hole === 2, "activated_hole is 2", "got " + st.activated_hole);
ball(slave, 0, 298, 15);
runFor(120);
ok(master.state().score === 6, "point-blank radio hit scores H2", "got " + master.state().score);

console.log("\n=== target H1, wrong hole hit + timeout = one miss, no score ===");
runUntil(function () { return master.state().live; }, 3000);
runFor(10);
ok(master.state().activated_hole === 1, "activated_hole is 1 again");
ball(master, 2, 22, 15);            // ball goes through H3, not H1
runFor(120);
ok(master.state().score === 6, "wrong hole does not score", "got " + master.state().score);
ok(master.state().live, "round still open after a wrong-hole ball");
runFor(1700);
st = master.state();
ok(st.score === 6, "score unchanged after timeout");
ok(st.streak === 0, "streak reset by the miss", "got " + st.streak);
ok(!st.live, "round closed by timeout");

console.log("\n=== duplicate triggers cannot double-score ===");
runUntil(function () { return master.state().live; }, 3000);
runFor(10);
const before = master.state().score;
const h = master.state().activated_hole;
if (h === 1) ball(master, 0, 6, 120);
else if (h === 2) ball(slave, 0, 6, 120);
else if (h === 3) ball(master, 2, 22, 120);
else ball(slave, 2, 22, 120);
runFor(300);
ok(master.state().score === before + 1, "one ball = one point", "got " + master.state().score + " for H" + h);

// ------------------------------- report ---------------------------------
console.log("\n=== radio traffic (board A) ===");
master.log.filter(function (l) { return l.msg.indexOf("TX ") === 0; }).slice(0, 12).forEach(function (l) {
    console.log("  " + Math.round(l.t) + "ms  " + l.msg);
});
console.log("  ... " + master.log.filter(function (l) { return l.msg.indexOf("TX ") === 0; }).length + " packets total");

console.log("\n=== board A serial log ===");
master.log.filter(function (l) { return l.msg.indexOf("TX ") !== 0; }).forEach(function (l) {
    console.log("  " + Math.round(l.t) + "ms  " + l.msg);
});

console.log("\n" + (failures === 0 ? "ALL " + checks + " CHECKS PASSED" : failures + " / " + checks + " CHECKS FAILED"));
process.exit(failures === 0 ? 0 : 1);
