import { endpointSloThresholds, runEcommerceJourney } from './common.js';
import { setup } from './setup.js';

export { setup };

const targetRate = Math.max(1, Number(__ENV.TARGET_RATE || 10));

export const options = {
  scenarios: {
    modelo_aberto: {
      executor: 'ramping-arrival-rate',
      startRate: 0,
      timeUnit: '1s',
      preAllocatedVUs: Math.min(50, Math.max(20, targetRate * 2)),
      maxVUs: 50,
      stages: [
        { duration: '10s', target: targetRate },
        { duration: '30s', target: targetRate },
        { duration: '10s', target: 0 },
      ],
      gracefulStop: '1s',
      tags: { model: 'open' },
    },
  },
  thresholds: {
    ...endpointSloThresholds,
    'http_req_duration{phase:load}': ['p(95)<1000'],
    'ecommerce_app_errors{phase:load}': ['rate<0.01'],
    'checks{phase:load}': ['rate>0.99'],
    ecommerce_request_success: ['rate>0.99'],
    ecommerce_journey_duration: ['p(95)<2000'],
    dropped_iterations: ['count<1'],
  },
};

export default function (data) {
  runEcommerceJourney(data, 'open');
}
