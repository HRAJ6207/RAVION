import { describe, it, expect, beforeEach } from 'vitest';
import { platformEventBus } from '../src/packages/core-runtime/eventBus.ts';
import { INITIAL_TELEMETRY, getSimulatedTelemetrySample } from '../src/packages/core-runtime/telemetry.ts';

describe('RAVION Core Runtime & Event Bus', () => {
  beforeEach(() => {
    platformEventBus.clear();
  });

  it('publishes and receives strongly-typed platform events', () => {
    let receivedPayload: unknown = null;
    const unsub = platformEventBus.subscribe('test.ping', (event) => {
      receivedPayload = event.payload;
    });

    platformEventBus.publish('test.ping', { status: 'ONLINE' });
    expect(receivedPayload).toEqual({ status: 'ONLINE' });

    unsub();
    platformEventBus.publish('test.ping', { status: 'SECOND' });
    expect(receivedPayload).toEqual({ status: 'ONLINE' }); // Not called after unsubscribe
  });

  it('provides platform telemetry with explicit simulated flag', () => {
    expect(INITIAL_TELEMETRY.platformState).toBe('ONLINE');
    expect(INITIAL_TELEMETRY.systemMode).toBe('LOCAL_MODE');
    expect(INITIAL_TELEMETRY.isSimulated).toBe(true);
    expect(INITIAL_TELEMETRY.neuralLinkActive).toBe(false);
    expect(INITIAL_TELEMETRY.neuralLinkStatus).toBe('NOT CONFIGURED');

    const sample = getSimulatedTelemetrySample(INITIAL_TELEMETRY);
    expect(sample.isSimulated).toBe(true);
    expect(sample.neuralLinkActive).toBe(false);
    expect(sample.neuralLinkStatus).toBe('NOT CONFIGURED');
    expect(sample.cpuUsagePercent).toBeGreaterThanOrEqual(15);
    expect(sample.cpuUsagePercent).toBeLessThanOrEqual(85);
  });
});
