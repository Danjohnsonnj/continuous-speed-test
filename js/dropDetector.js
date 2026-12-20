/**
 * Drop Detector
 *
 * Flags failed samples immediately, then sharp falls from this run's
 * baseline and ping spikes after warmup.
 *
 * @module DropDetector
 */

import { CONSTANTS } from './constants.js';

/**
 * @param {Sample} sample
 * @returns {boolean}
 */
function isPending(sample) {
  return Boolean(sample && sample.reason === 'pending');
}

/**
 * @param {Sample[]} samples
 * @returns {Sample[]}
 */
function successfulSamples(samples) {
  return (samples || []).filter(
    (sample) => sample && sample.ok && typeof sample.value === 'number'
  );
}

/**
 * @param {number[]} values
 * @returns {number}
 */
function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Baseline from the successful samples that precede the given index
 * @param {Sample[]} successes
 * @param {number} index
 * @returns {number|null}
 */
function baselineBefore(successes, index) {
  if (index < CONSTANTS.BASELINE_WINDOW_SAMPLES) {
    return null;
  }
  const window = successes
    .slice(index - CONSTANTS.BASELINE_WINDOW_SAMPLES, index)
    .map((sample) => sample.value);
  if (window.length < CONSTANTS.BASELINE_WINDOW_SAMPLES) {
    return null;
  }
  return median(window);
}

/**
 * @param {Sample[]} samples
 * @param {string} metricLabel
 * @param {boolean} floorEnabled
 * @returns {string[]}
 */
function evaluateSpeedMetric(samples, metricLabel, floorEnabled) {
  const reasons = [];
  const usable = (samples || []).filter((sample) => !isPending(sample));

  if (usable.some((sample) => sample && sample.ok === false)) {
    reasons.push(`${metricLabel} failed`);
  }

  const successes = successfulSamples(usable);
  if (successes.length > CONSTANTS.WARMUP_MEASUREMENTS) {
    const afterWarmup = successes.slice(CONSTANTS.WARMUP_MEASUREMENTS);
    const needed =
      CONSTANTS.BASELINE_WINDOW_SAMPLES + CONSTANTS.DROP_CONSECUTIVE_SAMPLES;

    if (afterWarmup.length >= needed) {
      let consecutive = 0;
      for (let i = 0; i < afterWarmup.length; i++) {
        const baseline = baselineBefore(afterWarmup, i);
        const value = afterWarmup[i].value;
        const dropped =
          baseline !== null &&
          value < baseline * CONSTANTS.DROP_RATIO &&
          baseline - value >= CONSTANTS.DROP_MIN_ABS_MBPS;
        consecutive = dropped ? consecutive + 1 : 0;
      }
      if (consecutive >= CONSTANTS.DROP_CONSECUTIVE_SAMPLES) {
        reasons.push(`${metricLabel} dropped from baseline`);
      }
    }

    if (floorEnabled && successes.length > 0) {
      const latest = successes[successes.length - 1].value;
      if (latest < CONSTANTS.SLOW_SPEED_THRESHOLD_MBPS) {
        reasons.push(
          `${metricLabel} below ${CONSTANTS.SLOW_SPEED_THRESHOLD_MBPS} Mbps floor`
        );
      }
    }
  }

  return reasons;
}

/**
 * @param {Sample[]} samples
 * @returns {string[]}
 */
function evaluatePing(samples) {
  const reasons = [];
  const usable = (samples || []).filter((sample) => !isPending(sample));

  if (usable.some((sample) => sample && sample.ok === false)) {
    reasons.push('Ping failed');
  }

  const successes = successfulSamples(usable);
  if (successes.length > CONSTANTS.WARMUP_MEASUREMENTS) {
    const afterWarmup = successes.slice(CONSTANTS.WARMUP_MEASUREMENTS);
    const needed =
      CONSTANTS.BASELINE_WINDOW_SAMPLES + CONSTANTS.DROP_CONSECUTIVE_SAMPLES;

    if (afterWarmup.length >= needed) {
      let consecutive = 0;
      for (let i = 0; i < afterWarmup.length; i++) {
        const baseline = baselineBefore(afterWarmup, i);
        const value = afterWarmup[i].value;
        const spiked =
          baseline !== null &&
          value > baseline * CONSTANTS.PING_SPIKE_MULTIPLIER &&
          value - baseline >= CONSTANTS.PING_SPIKE_MIN_ABS_MS;
        consecutive = spiked ? consecutive + 1 : 0;
      }
      if (consecutive >= CONSTANTS.DROP_CONSECUTIVE_SAMPLES) {
        reasons.push('Ping spike');
      }
    }
  }

  return reasons;
}

/**
 * Evaluate drop, failure, ping-spike, and optional floor conditions
 * @param {{ download?: Sample[], upload?: Sample[], ping?: Sample[] }} series
 * @param {{ floorEnabled?: boolean }} options
 * @returns {{ active: boolean, reasons: string[] }}
 */
export function evaluateDrops(series = {}, options = {}) {
  const floorEnabled = Boolean(options.floorEnabled);
  const reasons = [
    ...evaluateSpeedMetric(series.download || [], 'Download', floorEnabled),
    ...evaluateSpeedMetric(series.upload || [], 'Upload', floorEnabled),
    ...evaluatePing(series.ping || []),
  ];

  return {
    active: reasons.length > 0,
    reasons,
  };
}
