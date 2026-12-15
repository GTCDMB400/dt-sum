// ===== SLAVE (Bottom micro:bit) =====
// Radio group 48
// LED1 = Hole 3, LED2 = Hole 4
// Sensors 1 & 2 = Hole 3, Sensor 3 = Hole 4

hummingbird.startHummingbird()
radio.setGroup(48)

let currentHole = 0
let windowOpen = false
let baseline1 = 0
let baseline2 = 0
let baseline3 = 0
const THRESHOLD = 5

radio.onReceivedString(function (receivedString) {
    if (receivedString.startsWith("LIGHT:")) {
        currentHole = parseInt(receivedString.split(":")[1])
        windowOpen = true
        
        // Light local LED if this hole belongs to us
        hummingbird.setLED(ThreePort.One, 0)
        hummingbird.setLED(ThreePort.Two, 0)
        if (currentHole == 3) hummingbird.setLED(ThreePort.One, 100)
        if (currentHole == 4) hummingbird.setLED(ThreePort.Two, 100)
        
        // Take baselines
        baseline1 = hummingbird.getSensor(SensorType.Distance, ThreePort.One)
        baseline2 = hummingbird.getSensor(SensorType.Distance, ThreePort.Two)
        baseline3 = hummingbird.getSensor(SensorType.Distance, ThreePort.Three)
    }
    
    if (receivedString == "OFF" || receivedString == "END") {
        windowOpen = false
        currentHole = 0
        hummingbird.setLED(ThreePort.One, 0)
        hummingbird.setLED(ThreePort.Two, 0)
    }
})

basic.forever(function () {
    if (windowOpen) {
        let d1 = hummingbird.getSensor(SensorType.Distance, ThreePort.One)
        let d2 = hummingbird.getSensor(SensorType.Distance, ThreePort.Two)
        let d3 = hummingbird.getSensor(SensorType.Distance, ThreePort.Three)
        
        let hit = false
        if (currentHole == 3 && (Math.abs(d1 - baseline1) > THRESHOLD || Math.abs(d2 - baseline2) > THRESHOLD)) {
            hit = true
        }
        if (currentHole == 4 && Math.abs(d3 - baseline3) > THRESHOLD) {
            hit = true
        }
        
        if (hit) {
            radio.sendString("HIT:" + currentHole)
            windowOpen = false
        }
    }
})
