# Devices and samples

A sample is raw audio and the only thing that costs ARAM; a device is the instrument that plays
samples through its zones. This document covers how a sample becomes BRR data the hardware can play.

## BRR encoding chooses filters against the real decoder

The decoder in `src/brr/brr.ts` follows the S-DSP's integer arithmetic exactly, including the
16-bit wrap-around after doubling and the invalid shifts 13–15. The encoder tries every filter and
shift for each block and picks the nibble for each sample by running that same decoder, so it optimises
for what the hardware will actually output, including the drift of the prediction filters.

The first block and the loop-start block always use filter 0. Their prediction history differs
between the first pass and later loop passes, and filter 0 is the only one that ignores it.

## Loops are aligned by resampling, and the pitch is compensated

The hardware can only loop to the start of a 9-byte block, and the loop always ends at the end of the
sample, so both the loop start and the loop length must be multiples of 16 samples. The sample build
handles the length by resampling the whole sample by a tiny factor until the loop is a multiple of 16
long, and the start by padding silence in front. Resampling avoids the click that cutting or stretching
only the loop would cause.

The resampling changes the sample's real playback rate, so `BuiltSample.effectiveRate` carries the
exact rate and the compiler uses it in the pitch calculation. The note plays in tune, and the sample
panel and diagnostics report what was changed.
