#ifndef DEADMANQ_PROTOCOL_H
#define DEADMANQ_PROTOCOL_H

#include <stdint.h>

#include <sys/dcmd_misc.h>
#include <devctl.h>

#define DEADMANQ_MAGIC 0x44454144u
#define DEADMANQ_MIN_CMD (-1000)
#define DEADMANQ_MAX_CMD 1000

#define DEADMANQ_FAULT_NONE 0u
#define DEADMANQ_FAULT_BAD_CRC 1u
#define DEADMANQ_FAULT_OUT_OF_BOUNDS 2u
#define DEADMANQ_FAULT_SEQ_REPLAY 3u

#define DCMD_DEADMANQ_REARM __DION(_DCMD_MISC, 1)

typedef struct __attribute__((packed)) {
    uint32_t magic;
    uint32_t seq;
    int32_t cmd;
    uint16_t crc16;
} deadmanq_frame_t;

#endif
