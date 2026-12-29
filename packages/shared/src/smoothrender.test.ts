import { expect, it } from "vitest";
import { GameHost } from "./gamehost";

// The browser host's timer runs late and unevenly while the page is drawing. Karts must still move evenly on screen.
it("renders even motion when timer ticks land unevenly between frames", () => {
  const gh = new GameHost(0, { sendSnapshot() {}, sendEvt() {} }, { hostPlayer: { name: "T", character: 0, input: () => ({ steer: 0, throttle: 1, brake: 0, useItem: false }) } });
  let t = 0;
  gh.advance(t);
  gh.startRace();
  const run = (ms: number) => {
    for (const end = t + ms; t < end; ) gh.advance((t += 10));
  };
  run(4200); // countdown, then about a second of acceleration on the opening straight
  expect(gh.localState()!.speed).toBeGreaterThan(15);
  const frame = 1000 / 60;
  let last = gh.renderKarts(t)[0]!;
  for (let i = 1; i <= 30; i++) {
    const now = t + i * frame;
    gh.advance(now);
    if (i % 3 === 0) gh.advance(now + 6); // a timer message that ran after the frame's timestamp was taken
    const k = gh.renderKarts(now)[0]!;
    expect(Math.hypot(k.x - last.x, k.z - last.z) / ((gh.localState()!.speed * frame) / 1000)).toBeCloseTo(1, 1);
    last = k;
  }
});
