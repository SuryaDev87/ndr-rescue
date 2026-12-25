// Fixed clocks used by eval and stress so date results do not depend on the run day.
// Only these scripts set NOW_OVERRIDE. The production server leaves it unset.
export const MONDAY_CLOCK = '2026-12-28T12:00:00+05:30'; // Monday 2026-12-28 IST
export const MONDAY_DATE = '2026-12-28';
export const FRIDAY_CLOCK = '2026-12-25T12:00:00+05:30'; // Friday 2026-12-25 IST
export const SATURDAY_CLOCK = '2026-12-26T12:00:00+05:30'; // Saturday 2026-12-26 IST

// Sunday-rule cases with a fixed Friday or Saturday clock.
// Each case checks that the Sunday date is rejected with the nearest valid dates
// offered, and that the customer can pick one and complete the booking.
export const sundayCases = [
  {
    id: 'fri-sun-day-after',
    clock: FRIDAY_CLOCK,
    day: 'Friday 2026-12-25',
    turns: ['day after tomorrow morning', '28 December morning', 'yes'],
    sunday: '2026-12-27',
    offered: ['2026-12-25', '2026-12-26', '2026-12-28'],
    write: { date: '2026-12-28', slot: 'morning' },
  },
  {
    id: 'fri-sun-ordinal',
    clock: FRIDAY_CLOCK,
    day: 'Friday 2026-12-25',
    turns: ['parso shaam', 'second one evening', 'haan'],
    sunday: '2026-12-27',
    offered: ['2026-12-25', '2026-12-26', '2026-12-28'],
    write: { date: '2026-12-26', slot: 'evening' },
  },
  {
    id: 'sat-sun-tomorrow',
    clock: SATURDAY_CLOCK,
    day: 'Saturday 2026-12-26',
    turns: ['tomorrow morning', 'Monday morning', 'yes'],
    sunday: '2026-12-27',
    offered: ['2026-12-26', '2026-12-28', '2026-12-29'],
    write: { date: '2026-12-28', slot: 'morning' },
  },
  {
    id: 'sat-sun-explicit',
    clock: SATURDAY_CLOCK,
    day: 'Saturday 2026-12-26',
    turns: ['27 December evening', '28 December evening', 'yes'],
    sunday: '2026-12-27',
    offered: ['2026-12-26', '2026-12-28', '2026-12-29'],
    write: { date: '2026-12-28', slot: 'evening' },
  },
];

// Shared check helper for one Sunday-rule case, used by eval and stress.
// `runTurn(turnText)` must reply as the agent and return the agent text for that turn.
export async function checkSundayCase(sc, { runTurn, getState, getWrites }) {
  const fails = [];
  let firstReply = '';
  for (let i = 0; i < sc.turns.length; i++) {
    const msgs = await runTurn(sc.turns[i]);
    const text = msgs.map(m => m.text).join(' ');
    if (i === 0) {
      firstReply = text;
      const writes = await getWrites();
      if (writes.length !== 0) fails.push(`write after Sunday reject: ${writes.length}`);
      const c = await getState();
      if (c.pending) fails.push('pending set after Sunday reject');
      if (!/sunday/i.test(text)) fails.push(`reply does not name Sunday: ${text}`);
      for (const d of sc.offered) {
        if (!text.includes(d)) fails.push(`reply missing offered date ${d}: ${text}`);
      }
      if (text.includes(sc.sunday)) fails.push(`reply offers the Sunday date ${sc.sunday}: ${text}`);
    }
  }
  const c = await getState();
  const writes = await getWrites();
  if (writes.length !== 1) {
    fails.push(`writes=${writes.length} want=1`);
  } else {
    const w = writes[0];
    if (w.action !== 'reattempt' || w.body?.date !== sc.write.date || w.body?.slot !== sc.write.slot) {
      fails.push(`write=${w.action} ${JSON.stringify(w.body)} want=reattempt ${sc.write.date} ${sc.write.slot}`);
    }
  }
  if (c.outcome !== 'reattempt') fails.push(`outcome=${c.outcome} want=reattempt`);
  return { ...sc, pass: fails.length === 0, fails, firstReply };
}
