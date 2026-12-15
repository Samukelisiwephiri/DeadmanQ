export const DEADLINE_MS = 50;
export const OUTPUT_LIMIT = 1000;
export type Fault = 'DEADMAN_TIMEOUT' | 'BAD_CRC' | 'OUT_OF_BOUNDS' | 'SEQ_REPLAY';
export type Frame = { seq: number; time: number; command: number; output: number; latency: number; crc: boolean; fault: Fault | null };
export type Engine = { frames: Frame[]; fault: Fault | null; lastSeq: number; lastPulse: number; output: number };
export function initialEngine(): Engine {
  const frames = Array.from({ length: 100 }, (_, i): Frame => ({ seq: i + 1, time: (i + 1) * 20, command: Math.round(Math.sin(i / 7) * 380 + Math.sin(i / 3) * 65), output: Math.round(Math.sin(i / 7) * 380 + Math.sin(i / 3) * 65), latency: 110 + Math.round(Math.sin(i * 2) * 16), crc: true, fault: null }));
  return { frames, fault: null, lastSeq: 100, lastPulse: 2000, output: frames.at(-1)?.output ?? 0 };
}
export function acceptFrame(state: Engine, frame: Frame): Engine {
  if (state.fault) return state;
  const fault: Fault | null = frame.time - state.lastPulse > DEADLINE_MS ? 'DEADMAN_TIMEOUT' : !frame.crc ? 'BAD_CRC' : Math.abs(frame.command) > OUTPUT_LIMIT ? 'OUT_OF_BOUNDS' : frame.seq <= state.lastSeq ? 'SEQ_REPLAY' : null;
  const output = fault ? 0 : frame.command;
  const next = { ...frame, output, fault };
  return { frames: [...state.frames, next].slice(-256), fault, output, lastSeq: fault ? state.lastSeq : frame.seq, lastPulse: fault ? state.lastPulse : frame.time };
}
export function tick(state: Engine): Engine {
  const seq = state.lastSeq + 1;
  return acceptFrame(state, { seq, time: state.lastPulse + 20, command: Math.round(Math.sin(seq / 7) * 380 + Math.sin(seq / 3) * 65), output: 0, latency: 110 + Math.round(Math.sin(seq * 2) * 16), crc: true, fault: null });
}
export function injectFault(state: Engine, kind: Fault): Engine {
  return acceptFrame(state, { seq: kind === 'SEQ_REPLAY' ? state.lastSeq : state.lastSeq + 1, time: state.lastPulse + (kind === 'DEADMAN_TIMEOUT' ? 51 : 20), command: kind === 'OUT_OF_BOUNDS' ? 1720 : 340, output: 0, latency: 112, crc: kind !== 'BAD_CRC', fault: null });
}
export function rearm(state: Engine): Engine { return { ...state, fault: null, output: 0 }; }
