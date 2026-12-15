import { describe, expect, it } from 'vitest';
import { acceptFrame, initialEngine, injectFault, rearm, tick, type Frame } from './deadmanq';
describe('DeadmanQ safety rules', () => {
  const frame = (command: number, time = 2020): Frame => ({ seq: 101, time, command, output: 0, latency: 110, crc: true, fault: null });
  it('accepts the inclusive actuator limits of -1000 and +1000', () => { for (const value of [-1000, 1000]) expect(acceptFrame(initialEngine(), frame(value)).output).toBe(value); });
  it('clamps a +1720 spike to zero', () => { const s = injectFault(initialEngine(), 'OUT_OF_BOUNDS'); expect(s.fault).toBe('OUT_OF_BOUNDS'); expect(s.output).toBe(0); });
  it('trips after the 50ms deadline but not at the deadline', () => { expect(acceptFrame(initialEngine(), frame(10, 2050)).fault).toBeNull(); expect(acceptFrame(initialEngine(), frame(10, 2051)).fault).toBe('DEADMAN_TIMEOUT'); });
  it('rejects an invalid checksum', () => { expect(injectFault(initialEngine(), 'BAD_CRC').fault).toBe('BAD_CRC'); });
  it('rejects replayed sequence numbers', () => { expect(injectFault(initialEngine(), 'SEQ_REPLAY').fault).toBe('SEQ_REPLAY'); });
  it('freezes the black box while faulted', () => { const s = injectFault(initialEngine(), 'BAD_CRC'); expect(tick(s)).toBe(s); });
  it('rearms with zero output and accepts healthy frames again', () => { const s = rearm(injectFault(initialEngine(), 'BAD_CRC')); expect(s.output).toBe(0); expect(s.fault).toBeNull(); expect(tick(s).lastSeq).toBe(101); });
});
