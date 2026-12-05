// IR hub for the desk cat. ESP32 + IR board: SND -> GPIO 4, REC -> GPIO 14.
// The Mac sends one text command per line over USB serial (115200 baud):
//   SEND <name>   send a saved button (power, bright, dim, red, white, or a learned one)
//   LEARN <name>  wait 10 s for a remote button, then save it under that name
//   LIST          list saved buttons
//   PING          reply PONG
// Every reply starts with OK or ERR. Every code heard from a remote is printed as RX ...

#include <Arduino.h>
#include <IRremoteESP8266.h>
#include <IRrecv.h>
#include <IRsend.h>
#include <IRutils.h>

const uint16_t SEND_PIN = 4;
const uint16_t RECV_PIN = 14;

IRsend irsend(SEND_PIN);
IRrecv irrecv(RECV_PIN, 1024, 15, true);
decode_results results;

struct Button {
  String name;
  decode_type_t proto;
  uint64_t value;
  uint16_t bits;
};
const int MAX_BUTTONS = 24;
Button buttons[MAX_BUTTONS];
int count = 0;

// The lamp remote is NEC, address 0x00. Commands were read as ESPHome 0xAB54 etc.;
// the low byte is the command, the high byte its inverse.
void addNec(const char* name, uint8_t cmd) {
  buttons[count++] = { String(name), NEC, irsend.encodeNEC(0x00, cmd), 32 };
}

Button* find(const String& name) {
  for (int i = 0; i < count; i++) if (buttons[i].name == name) return &buttons[i];
  return nullptr;
}

void sendButton(Button* b) {
  if (b->proto == NEC) irsend.sendNEC(b->value, b->bits, 1);
  else irsend.send(b->proto, b->value, b->bits);
}

void handleLine(String line) {
  line.trim();
  if (!line.length()) return;
  int sp = line.indexOf(' ');
  String cmd = sp < 0 ? line : line.substring(0, sp);
  String arg = sp < 0 ? "" : line.substring(sp + 1);
  cmd.toUpperCase();
  arg.trim();
  arg.toLowerCase();

  if (cmd == "PING") { Serial.println("PONG"); return; }

  if (cmd == "LIST") {
    String s = "OK";
    for (int i = 0; i < count; i++) s += " " + buttons[i].name;
    Serial.println(s);
    return;
  }

  if (cmd == "SEND") {
    Button* b = find(arg);
    if (!b) { Serial.println("ERR unknown button " + arg); return; }
    irrecv.disableIRIn();           // do not hear ourselves while sending
    sendButton(b);
    irrecv.enableIRIn();
    Serial.println("OK SEND " + arg);
    return;
  }

  if (cmd == "LEARN") {
    if (!arg.length()) { Serial.println("ERR LEARN needs a name"); return; }
    Serial.println("OK WAITING 10s press the button now");
    unsigned long end = millis() + 10000;
    while (millis() < end) {
      if (irrecv.decode(&results)) {
        bool repeat = results.repeat;
        if (!repeat && results.decode_type != UNKNOWN) {
          Button* b = find(arg);
          if (!b) {
            if (count >= MAX_BUTTONS) { Serial.println("ERR too many buttons"); irrecv.resume(); return; }
            b = &buttons[count++];
            b->name = arg;
          }
          b->proto = results.decode_type;
          b->value = results.value;
          b->bits = results.bits;
          Serial.println("OK LEARNED " + arg + " " + typeToString(results.decode_type) + " 0x" + uint64ToString(results.value, 16));
          irrecv.resume();
          return;
        }
        irrecv.resume();
      }
      delay(5);
    }
    Serial.println("ERR LEARN timeout");
    return;
  }

  Serial.println("ERR unknown command " + cmd);
}

String lineBuf;

void setup() {
  Serial.begin(115200);
  irsend.begin();
  irrecv.enableIRIn();
  addNec("power", 0x54);
  addNec("bright", 0x16);
  addNec("dim", 0x08);
  addNec("red", 0x1A);
  addNec("white", 0x15);
  delay(200);
  Serial.println("READY ir-hub");
}

void loop() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n') { handleLine(lineBuf); lineBuf = ""; }
    else if (c != '\r' && lineBuf.length() < 80) lineBuf += c;
  }
  if (irrecv.decode(&results)) {
    if (!results.repeat && results.decode_type != UNKNOWN) {
      Serial.println("RX " + typeToString(results.decode_type) + " 0x" + uint64ToString(results.value, 16) +
                     " addr=0x" + String(results.address, HEX) + " cmd=0x" + String(results.command, HEX));
    }
    irrecv.resume();
  }
}
