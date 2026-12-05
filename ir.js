// Talks to the ESP32 IR hub over USB serial (see firmware/ir-hub/ir-hub.ino).
const { SerialPort } = require('serialport');
const { ReadlineParser } = require('@serialport/parser-readline');

const PATH = process.env.IR_PORT || '/dev/cu.usbserial-0001';
const BUTTONS = ['power', 'bright', 'dim', 'red', 'white'];

let port = null;
let ready = null;      // promise that resolves when the board has booted
let waiting = null;    // the command waiting for its OK/ERR reply
const queue = [];

function open() {
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    port = new SerialPort({ path: PATH, baudRate: 115200 }, (err) => {
      if (err) { ready = null; port = null; return reject(err); }
      const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));
      parser.on('data', (raw) => {
        const line = raw.trim();
        if (line.startsWith('RX ')) console.log('IR heard:', line);
        if (waiting && /^(OK|ERR)/.test(line.replace(/^[^OE]*/, ''))) {
          const w = waiting; waiting = null;
          clearTimeout(w.timer);
          w.resolve(line.replace(/^[^OE]*/, ''));
          next();
        }
      });
      port.on('close', () => { ready = null; port = null; });
      // opening the port resets the ESP32, so give it time to boot
      setTimeout(resolve, 2500);
    });
  });
  return ready;
}

function next() {
  if (waiting || !queue.length) return;
  const w = waiting = queue.shift();
  port.write(w.line + '\n');
  w.timer = setTimeout(() => {
    if (waiting === w) { waiting = null; w.reject(new Error('IR hub did not answer')); next(); }
  }, 12000);
}

async function command(line) {
  await open();
  return new Promise((resolve, reject) => {
    queue.push({ line, resolve, reject });
    next();
  });
}

async function send(name) {
  if (!BUTTONS.includes(name)) throw new Error('unknown button ' + name);
  return command('SEND ' + name);
}

module.exports = { send, command, BUTTONS, open };
