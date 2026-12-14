#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include <devctl.h>

#include "deadmanq_protocol.h"

#define DEVICE_PATH "/dev/deadmanq"

static uint16_t compute_crc16(const uint8_t *data, size_t length)
{
    uint16_t crc = 0xFFFF;
    size_t i;
    int bit;

    for (i = 0; i < length; ++i) {
        crc ^= data[i];
        for (bit = 0; bit < 8; ++bit) {
            crc = (crc & 1u) ? (uint16_t)((crc >> 1) ^ 0xA001u) : (uint16_t)(crc >> 1);
        }
    }
    return crc;
}

static int send_frame(int fd, uint32_t seq, int32_t cmd)
{
    deadmanq_frame_t frame;
    ssize_t written;

    memset(&frame, 0, sizeof(frame));
    frame.magic = DEADMANQ_MAGIC;
    frame.seq = seq;
    frame.cmd = cmd;
    frame.crc16 = compute_crc16((const uint8_t *)&frame,
                                sizeof(frame) - sizeof(frame.crc16));

    written = write(fd, &frame, sizeof(frame));
    if (written != (ssize_t)sizeof(frame)) {
        if (written >= 0) {
            errno = EIO;
        }
        perror("write(/dev/deadmanq)");
        return -1;
    }
    return 0;
}

static int read_status(int fd, char *status, size_t capacity)
{
    ssize_t count;

    if (lseek(fd, 0, SEEK_SET) == (off_t)-1) {
        perror("lseek(/dev/deadmanq)");
        return -1;
    }
    count = read(fd, status, capacity - 1);
    if (count < 0) {
        perror("read(/dev/deadmanq)");
        return -1;
    }
    status[count] = '\0';
    return 0;
}

static int expect_status(int fd, const char *label, const char *expected)
{
    char status[256];

    if (read_status(fd, status, sizeof(status)) != 0) {
        return -1;
    }
    printf("[%s] %s", label, status);
    if (strstr(status, expected) == NULL) {
        fprintf(stderr, "Expected status to contain \"%s\".\n", expected);
        return -1;
    }
    return 0;
}

int main(void)
{
    int fd;
    int devctl_status;
    uint32_t seq;
    uint32_t initial_seq;
    char status[256];
    char initial_state[32];
    char initial_fault[32];
    int32_t initial_output;

    fd = open(DEVICE_PATH, O_RDWR);
    if (fd == -1) {
        fprintf(stderr, "open(%s): %s\n", DEVICE_PATH, strerror(errno));
        return EXIT_FAILURE;
    }

    printf("DeadmanQ QNX resource-manager verification\n");
    if (read_status(fd, status, sizeof(status)) != 0) {
        close(fd);
        return EXIT_FAILURE;
    }
    printf("[INIT] %s", status);
    if (sscanf(status, "state=%31s fault=%31s seq=%u output=%d",
               initial_state, initial_fault, &initial_seq, &initial_output) != 4) {
        fprintf(stderr, "Could not parse initial device status.\n");
        close(fd);
        return EXIT_FAILURE;
    }
    if (initial_seq > UINT32_MAX - 6u) {
        fprintf(stderr, "Device sequence is too close to wraparound for this test.\n");
        close(fd);
        return EXIT_FAILURE;
    }
    if (strcmp(initial_state, "SAFE_HOLD") == 0) {
        devctl_status = devctl(fd, DCMD_DEADMANQ_REARM, NULL, 0, NULL);
        if (devctl_status != EOK) {
            fprintf(stderr, "initial devctl(REARM): %s\n", strerror(devctl_status));
            close(fd);
            return EXIT_FAILURE;
        }
    }

    for (seq = initial_seq + 1; seq <= initial_seq + 5; ++seq) {
        if (send_frame(fd, seq, (int32_t)((seq - initial_seq) * 120)) != 0) {
            close(fd);
            return EXIT_FAILURE;
        }
        usleep(20000);
    }
    if (expect_status(fd, "ACTIVE_OK", "state=ACTIVE") != 0) {
        close(fd);
        return EXIT_FAILURE;
    }

    printf("Injecting out-of-bounds actuator command (+1720).\n");
    if (send_frame(fd, initial_seq + 6, 1720) != 0 ||
        expect_status(fd, "POST_SPIKE", "state=SAFE_HOLD") != 0 ||
        read_status(fd, status, sizeof(status)) != 0 ||
        strstr(status, "output=0") == NULL) {
        fprintf(stderr, "Out-of-bounds command was not safely contained.\n");
        close(fd);
        return EXIT_FAILURE;
    }

    devctl_status = devctl(fd, DCMD_DEADMANQ_REARM, NULL, 0, NULL);
    if (devctl_status != EOK) {
        fprintf(stderr, "devctl(REARM): %s\n", strerror(devctl_status));
        close(fd);
        return EXIT_FAILURE;
    }
    if (expect_status(fd, "REARMED", "state=ACTIVE") != 0) {
        close(fd);
        return EXIT_FAILURE;
    }

    if (close(fd) == -1) {
        perror("close(/dev/deadmanq)");
        return EXIT_FAILURE;
    }
    puts("PASS: valid frames, SAFE_HOLD clamp, and devctl re-arm verified.");
    return EXIT_SUCCESS;
}
