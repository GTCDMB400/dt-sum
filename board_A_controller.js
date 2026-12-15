// ===== MASTER (Top micro:bit) =====
// Radio group 48
// LED1 = Hole 1, LED2 = Hole 2
// Sensors 1 & 2 = Hole 1, Sensor 3 = Hole 2

hummingbird.startHummingbird()
radio.setGroup(48)

let score = 0
let gameRunning = false
let currentHole = 0
let windowOpen = false
let baseline1 = 0
let baseline2 = 0
let baseline3 = 0
const THRESHOLD = 5   // cm – change after testing

input.onButtonPressed(Button.AB, function () {
    if (!gameRunning) {
        startGame()
    }
})

function startGame() {
    score = 0
    gameRunning = true
    basic.showString("GO")
    basic.showNumber(score)
    
    let startTime = input.runningTime()
    
    while (input.runningTime() - startTime < 90000 && gameRunning) {
        // Pick random hole
        currentHole = randint(1, 4)
        radio.sendString("LIGHT:" + currentHole)
        
        // Light local LED
        hummingbird.setLED(ThreePort.One, 0)
        hummingbird.setLED(ThreePort.Two, 0)
        if (currentHole == 1) hummingbird.setLED(ThreePort.One, 100)
        if (currentHole == 2) hummingbird.setLED(ThreePort.Two, 100)
        
        // Take baselines
        baseline1 = hummingbird.getSensor(SensorType.Distance, ThreePort.One)
        baseline2 = hummingbird.getSensor(SensorType.Distance, ThreePort.Two)
        baseline3 = hummingbird.getSensor(SensorType.Distance, ThreePort.Three)
        
        windowOpen = true
        basic.pause(1500)
        windowOpen = false
        
        // Turn everything off
        hummingbird.setLED(ThreePort.One, 0)
        hummingbird.setLED(ThreePort.Two, 0)
        radio.sendString("OFF")
        basic.pause(250)
    }
    
    // Game over
    gameRunning = false
    windowOpen = false
    radio.sendString("END")
    hummingbird.setLED(ThreePort.One, 0)
    hummingbird.setLED(ThreePort.Two, 0)
    basic.showString("SCORE")
    basic.showNumber(score)
}

// Continuous sensor check (runs in parallel with the pauses)
basic.forever(function () {
    if (windowOpen && gameRunning) {
        let d1 = hummingbird.getSensor(SensorType.Distance, ThreePort.One)
        let d2 = hummingbird.getSensor(SensorType.Distance, ThreePort.Two)
        let d3 = hummingbird.getSensor(SensorType.Distance, ThreePort.Three)
        
        let hit = false
        if (currentHole == 1 && (Math.abs(d1 - baseline1) > THRESHOLD || Math.abs(d2 - baseline2) > THRESHOLD)) {
            hit = true
        }
        if (currentHole == 2 && Math.abs(d3 - baseline3) > THRESHOLD) {
            hit = true
        }
        
        if (hit) {
            score += 1
            basic.showNumber(score)
            windowOpen = false
        }
    }
})

// Hits reported by the slave
radio.onReceivedString(function (receivedString) {
    if (receivedString.startsWith("HIT:") && windowOpen && gameRunning) {
        let hole = parseInt(receivedString.split(":")[1])
        if (hole == currentHole) {
            score += 1
            basic.showNumber(score)
            windowOpen = false
        }
    }
})
