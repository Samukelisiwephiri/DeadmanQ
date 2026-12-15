#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include <devctl.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>
#include <sys/dispatch.h>
#include <sys/resmgr.h>

#include "deadmanq_protocol.h"

static resmgr_connect_funcs_t connect_funcs;
static resmgr_io_funcs_t io_funcs;
static iofunc_attr_t attr;

static uint32_t current_seq;
static int32_t current_output;
static unsigned current_fault;
static int safe_hold;
static pthread_mutex_t state_lock = PTHREAD_MUTEX_INITIALIZER;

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

static void trip(unsigned fault)
{
    safe_hold = 1;
    current_fault = fault;
    current_output = 0;
}

static const char *fault_name(unsigned fault)
{
    switch (fault) {
    case DEADMANQ_FAULT_BAD_CRC:
        return "BAD_CRC";
    case DEADMANQ_FAULT_OUT_OF_BOUNDS:
        return "OUT_OF_BOUNDS";
    case DEADMANQ_FAULT_SEQ_REPLAY:
        return "SEQ_REPLAY";
    default:
        return "NONE";
    }
}

static int io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb)
{
    char status[160];
    int length;
    int count;
    int verify;

    verify = iofunc_read_verify(ctp, msg, ocb, NULL);
    if (verify != EOK) {
        return verify;
    }

    pthread_mutex_lock(&state_lock);
    length = snprintf(status, sizeof(status),
                      "state=%s fault=%s seq=%u output=%d\n",
                      safe_hold ? "SAFE_HOLD" : "ACTIVE",
                      fault_name(current_fault), current_seq, current_output);
    if (length < 0 || (size_t)length >= sizeof(status)) {
        pthread_mutex_unlock(&state_lock);
        return EIO;
    }
    pthread_mutex_unlock(&state_lock);

    if (ocb->offset >= length || msg->i.nbytes == 0) {
        return 0;
    }
    count = length - (int)ocb->offset;
    if (count > (int)msg->i.nbytes) {
        count = (int)msg->i.nbytes;
    }
    if (MsgReply(ctp->rcvid, count, status + ocb->offset, count) == -1) {
        return errno;
    }
    ocb->offset += count;
    return _RESMGR_NOREPLY;
}

static int io_write(resmgr_context_t *ctp, io_write_t *msg, RESMGR_OCB_T *ocb)
{
    deadmanq_frame_t frame;
    int verify;
    int status;

    verify = iofunc_write_verify(ctp, msg, ocb, NULL);
    if (verify != EOK) {
        return verify;
    }
    if (msg->i.nbytes != sizeof(frame)) {
        return EINVAL;
    }
    status = MsgRead(ctp->rcvid, &frame, sizeof(frame), sizeof(msg->i));
    if (status != sizeof(frame)) {
        return status < 0 ? errno : EIO;
    }

    pthread_mutex_lock(&state_lock);
    if (!safe_hold) {
        if (frame.magic != DEADMANQ_MAGIC ||
            frame.crc16 != compute_crc16((const uint8_t *)&frame,
                                         sizeof(frame) - sizeof(frame.crc16))) {
            trip(DEADMANQ_FAULT_BAD_CRC);
        } else if (frame.seq <= current_seq) {
            trip(DEADMANQ_FAULT_SEQ_REPLAY);
        } else if (frame.cmd < DEADMANQ_MIN_CMD || frame.cmd > DEADMANQ_MAX_CMD) {
            current_seq = frame.seq;
            trip(DEADMANQ_FAULT_OUT_OF_BOUNDS);
        } else {
            current_seq = frame.seq;
            current_output = frame.cmd;
            current_fault = DEADMANQ_FAULT_NONE;
        }
    }
    pthread_mutex_unlock(&state_lock);

    if (MsgReply(ctp->rcvid, sizeof(frame), NULL, 0) == -1) {
        return errno;
    }
    return _RESMGR_NOREPLY;
}

static int io_devctl(resmgr_context_t *ctp, io_devctl_t *msg, RESMGR_OCB_T *ocb)
{
    int verify = iofunc_devctl_verify(
        ctp, msg, ocb, _IO_DEVCTL_VERIFY_LEN | _IO_DEVCTL_VERIFY_MSG_LEN);
    if (verify != EOK) {
        return verify;
    }

    if (msg->i.dcmd == DCMD_DEADMANQ_REARM) {
        pthread_mutex_lock(&state_lock);
        safe_hold = 0;
        current_fault = DEADMANQ_FAULT_NONE;
        current_output = 0;
        pthread_mutex_unlock(&state_lock);
        msg->o.ret_val = EOK;
        msg->o.nbytes = 0;
        return _RESMGR_PTR(ctp, &msg->o, sizeof(msg->o));
    }
    return iofunc_devctl_default(ctp, msg, ocb);
}

int main(void)
{
    dispatch_t *dispatch;
    thread_pool_t *pool;
    resmgr_attr_t resmgr_attr;
    thread_pool_attr_t pool_attr;

    dispatch = dispatch_create();
    if (dispatch == NULL) {
        perror("dispatch_create");
        return EXIT_FAILURE;
    }

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs,
                     _RESMGR_IO_NFUNCS, &io_funcs);
    iofunc_attr_init(&attr, S_IFCHR | 0666, NULL, NULL);
    io_funcs.read = io_read;
    io_funcs.write = io_write;
    io_funcs.devctl = io_devctl;

    memset(&resmgr_attr, 0, sizeof(resmgr_attr));
    resmgr_attr.nparts_max = 1;
    resmgr_attr.msg_max_size = 2048;

    if (resmgr_attach(dispatch, &resmgr_attr, "/dev/deadmanq",
                      _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &attr) == -1) {
        perror("resmgr_attach");
        return EXIT_FAILURE;
    }

    memset(&pool_attr, 0, sizeof(pool_attr));
    pool_attr.handle = dispatch;
    pool_attr.context_alloc = dispatch_context_alloc;
    pool_attr.block_func = dispatch_block;
    pool_attr.unblock_func = dispatch_unblock;
    pool_attr.handler_func = dispatch_handler;
    pool_attr.context_free = dispatch_context_free;
    pool_attr.lo_water = 2;
    pool_attr.hi_water = 4;
    pool_attr.increment = 1;
    pool_attr.maximum = 8;

    pool = thread_pool_create(&pool_attr, POOL_FLAG_EXIT_SELF);
    if (pool == NULL) {
        perror("thread_pool_create");
        return EXIT_FAILURE;
    }
    if (thread_pool_start(pool) < 0) {
        perror("thread_pool_start");
        return EXIT_FAILURE;
    }
    return EXIT_SUCCESS;
}
