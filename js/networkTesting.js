/**
 * Network Testing Module
 *
 * Handles download, upload, and ping measurements against Cloudflare.
 * Every helper returns a sample object. Failures are never replaced with
 * simulated numbers.
 *
 * @module NetworkTesting
 */

import { CONSTANTS, SERVER_ENDPOINTS, TEST_SIZES } from './constants.js';

/**
 * @typedef {Object} Sample
 * @property {number} t - Timestamp in ms
 * @property {'download'|'upload'|'ping'} metric
 * @property {boolean} ok
 * @property {number|null} value
 * @property {string|null} reason
 */

export class NetworkTester {
  /**
   * Create a new Network Tester
   * @param {Object} config - Server configuration
   */
  constructor(config = {}) {
    this.serverConfig = {
      download: { ...SERVER_ENDPOINTS.download, ...(config.download || {}) },
      upload: { ...SERVER_ENDPOINTS.upload, ...(config.upload || {}) },
      ping: config.ping || SERVER_ENDPOINTS.ping,
    };
    this.currentSizeIndex = 0;
    this.currentUploadSizeIndex = 0;
  }

  /**
   * Build a successful sample
   * @param {'download'|'upload'|'ping'} metric
   * @param {number} value
   * @returns {Sample}
   */
  successSample(metric, value) {
    return { t: Date.now(), metric, ok: true, value, reason: null };
  }

  /**
   * Build a failed sample
   * @param {'download'|'upload'|'ping'} metric
   * @param {string} reason
   * @returns {Sample}
   */
  failSample(metric, reason) {
    return { t: Date.now(), metric, ok: false, value: null, reason };
  }

  /**
   * Map a thrown fetch error to a short reason code
   * @param {unknown} error
   * @returns {string}
   * @private
   */
  reasonFromError(error) {
    if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') {
      return 'timeout';
    }
    return 'network';
  }

  /**
   * Fetch with an abort timeout
   * @param {string} url
   * @param {RequestInit} options
   * @param {number} timeoutMs
   * @returns {Promise<Response>}
   * @private
   */
  async fetchWithTimeout(url, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Measure network latency against Cloudflare
   * @returns {Promise<Sample>} Median ping sample in milliseconds
   */
  async measurePing() {
    const results = [];
    const endpoint = Array.isArray(this.serverConfig.ping)
      ? this.serverConfig.ping[0]
      : this.serverConfig.ping;
    const attempts = CONSTANTS.PING_ENDPOINTS_TO_TEST;

    for (let i = 0; i < attempts; i++) {
      try {
        const startTime = performance.now();
        const response = await this.fetchWithTimeout(
          endpoint,
          { method: 'GET', cache: 'no-cache' },
          CONSTANTS.PING_TIMEOUT_MS
        );

        if (!response.ok) {
          continue;
        }

        await response.arrayBuffer();
        const pingTime = performance.now() - startTime;

        if (pingTime >= CONSTANTS.MIN_VALID_PING_MS && pingTime <= CONSTANTS.MAX_VALID_PING_MS) {
          results.push(pingTime);
        }
      } catch (error) {
        console.error('Ping to Cloudflare failed:', error);
      }
    }

    if (results.length === 0) {
      return this.failSample('ping', 'network');
    }

    results.sort((a, b) => a - b);
    return this.successSample('ping', results[Math.floor(results.length / 2)]);
  }

  /**
   * Measure download speed using progressive file sizes
   * @returns {Promise<Sample>} Download sample in Mbps
   */
  async measureDownloadSpeed() {
    const testSize = TEST_SIZES.download[
      Math.min(this.currentSizeIndex, TEST_SIZES.download.length - 1)
    ];

    const sample = await this.testDownloadWithCloudflare(testSize);
    if (sample.ok && this.currentSizeIndex < TEST_SIZES.download.length - 1) {
      this.currentSizeIndex++;
    }
    return sample;
  }

  /**
   * Test download speed using Cloudflare CDN
   * @param {number} bytes - Number of bytes to download
   * @returns {Promise<Sample>} Download sample in Mbps
   */
  async testDownloadWithCloudflare(bytes) {
    try {
      const url = `${this.serverConfig.download.primary}${bytes}`;
      const response = await this.fetchWithTimeout(
        url,
        { method: 'GET', cache: 'no-cache' },
        CONSTANTS.DOWNLOAD_TIMEOUT_MS
      );

      if (!response.ok) {
        return this.failSample('download', 'http');
      }

      if (!response.body) {
        return this.failSample('download', 'invalid');
      }

      const reader = response.body.getReader();
      let receivedBytes = 0;
      let dataStartTime = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (dataStartTime === null) {
          dataStartTime = performance.now();
        }
        receivedBytes += value.length;
      }

      if (dataStartTime === null || receivedBytes <= 0) {
        return this.failSample('download', 'invalid');
      }

      const duration = (performance.now() - dataStartTime) / 1000;
      if (duration <= 0) {
        return this.failSample('download', 'invalid');
      }

      const mbps = (receivedBytes * 8) / (duration * 1000000);
      if (mbps > CONSTANTS.MIN_VALID_SPEED_MBPS && mbps < CONSTANTS.MAX_VALID_SPEED_MBPS) {
        return this.successSample('download', mbps);
      }

      return this.failSample('download', 'invalid');
    } catch (error) {
      console.error('Cloudflare download failed:', error);
      return this.failSample('download', this.reasonFromError(error));
    }
  }

  /**
   * Measure upload speed using progressive file sizes
   * @returns {Promise<Sample>} Upload sample in Mbps
   */
  async measureUploadSpeed() {
    const testSize = TEST_SIZES.upload[
      Math.min(this.currentUploadSizeIndex, TEST_SIZES.upload.length - 1)
    ];

    const sample = await this.testUploadWithCloudflare(testSize);
    if (sample.ok && this.currentUploadSizeIndex < TEST_SIZES.upload.length - 1) {
      this.currentUploadSizeIndex++;
    }
    return sample;
  }

  /**
   * Test upload speed using Cloudflare
   * @param {number} bytes - Number of bytes to upload
   * @returns {Promise<Sample>} Upload sample in Mbps
   */
  async testUploadWithCloudflare(bytes) {
    try {
      const testData = this.generateTestData(bytes);
      const startTime = performance.now();
      const response = await this.fetchWithTimeout(
        this.serverConfig.upload.primary,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: testData,
        },
        CONSTANTS.UPLOAD_TIMEOUT_MS
      );
      const durationMs = performance.now() - startTime;

      if (!response.ok) {
        return this.failSample('upload', 'http');
      }

      const speedMbps = this.calculateSpeed(bytes, durationMs);
      if (
        speedMbps > CONSTANTS.MIN_VALID_SPEED_MBPS &&
        speedMbps < CONSTANTS.MAX_REASONABLE_UPLOAD_MBPS
      ) {
        return this.successSample('upload', speedMbps);
      }

      return this.failSample('upload', 'invalid');
    } catch (error) {
      console.error('Cloudflare upload failed:', error);
      return this.failSample('upload', this.reasonFromError(error));
    }
  }

  /**
   * Generate test data for uploads
   * @param {number} size - Size in bytes
   * @returns {Uint8Array} Test data
   * @private
   */
  generateTestData(size) {
    if (size > CONSTANTS.LARGE_FILE_THRESHOLD_BYTES) {
      return this.generateLargeTestData(size);
    }

    const data = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      data[i] = Math.floor(Math.random() * 256);
    }
    return data;
  }

  /**
   * Generate large test data using patterns for efficiency
   * @param {number} size - Size in bytes
   * @returns {Uint8Array} Test data
   * @private
   */
  generateLargeTestData(size) {
    const patternSize = CONSTANTS.PATTERN_SIZE_BYTES;
    const pattern = new Uint8Array(patternSize);

    for (let i = 0; i < patternSize; i++) {
      pattern[i] = (i * 137 + 71) % 256;
    }

    const data = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      data[i] = pattern[i % patternSize];
    }

    return data;
  }

  /**
   * Calculate speed from bytes and duration
   * @param {number} bytes - Number of bytes transferred
   * @param {number} durationMs - Duration in milliseconds
   * @returns {number} Speed in Mbps
   * @private
   */
  calculateSpeed(bytes, durationMs) {
    const durationSeconds = durationMs / 1000;
    return (bytes * 8) / (durationSeconds * 1000000);
  }

  /**
   * Reset size indices to start progressive testing over
   */
  reset() {
    this.currentSizeIndex = 0;
    this.currentUploadSizeIndex = 0;
  }
}
