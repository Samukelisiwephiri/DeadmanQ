CC = qcc
ARCH ?= ntox86_64
QCC_VARIANT := -Vgcc_$(ARCH)
CFLAGS ?= -O2 -Wall -Wextra -Werror -pthread

TARGETS := deadmanq_resmgr test_client
.PHONY: all clean

all: $(TARGETS)

deadmanq_resmgr: deadmanq_resmgr.c deadmanq_protocol.h
	$(CC) $(QCC_VARIANT) $(CFLAGS) -o $@ deadmanq_resmgr.c

test_client: test_client.c deadmanq_protocol.h
	$(CC) $(QCC_VARIANT) $(CFLAGS) -o $@ test_client.c

clean:
	rm -f $(TARGETS)
