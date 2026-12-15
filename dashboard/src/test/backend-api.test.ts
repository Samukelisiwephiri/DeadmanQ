import { describe, expect, it } from "vitest";

import { engineFromSnapshot, parseBackendSnapshot } from "@/lib/backend-api";

describe("backend telemetry adapter", () => {
  it("maps live black-box frames and incident records into the dashboard model", () => {
    const snapshot = parseBackendSnapshot({
      mode: "HOST_SIMULATOR",
      state: "ACTIVE",
      fault: "NONE",
      seq: 42,
      output: 250,
      frozen: false,
      anomaly: "NOMINAL",
      latency_ewma_us: 24,
      post_fault_frames_remaining: 0,
      blackbox: [
        {
          timestamp_ms: 1000,
          seq: 42,
          actuator_cmd: 250,
          output: 250,
          ipc_latency_us: 24,
          crc16: "0x1234",
          fault: "NONE",
        },
      ],
      incidents: [{ id: 8, timestamp_ms: 900, seq: 39, fault: "BAD_CRC" }],
    });

    expect(engineFromSnapshot(snapshot)).toMatchObject({
      fault: null,
      lastSeq: 42,
      output: 250,
      frames: [
        {
          seq: 42,
          command: 250,
          output: 250,
          latency: 24,
          crc: true,
          fault: null,
        },
      ],
    });
    expect(snapshot.incidents[0]?.fault).toBe("BAD_CRC");
  });

  it("rejects malformed backend telemetry instead of showing stale simulator data", () => {
    expect(() => parseBackendSnapshot({ mode: "HOST_SIMULATOR" })).toThrow(
      "Backend returned an incomplete telemetry snapshot",
    );
  });
});
