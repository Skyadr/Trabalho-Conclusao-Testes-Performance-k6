import { endpointSloThresholds, runEcommerceJourney } from './common.js';
import { setup } from './setup.js';

export { setup };

export const options = {
  scenarios: {
    modelo_fechado: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: 50 },
        { duration: '30s', target: 50 },
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '1s',
      gracefulStop: '1s',
      tags: { model: 'closed' },
    },
  },
  thresholds: {
    ...endpointSloThresholds,
    'http_req_duration{phase:load}': ['p(95)<1000'],
    'ecommerce_app_errors{phase:load}': ['rate<0.01'],
    'checks{phase:load}': ['rate>0.99'],
    ecommerce_request_success: ['rate>0.99'],
    ecommerce_journey_duration: ['p(95)<2000'],
  },
};

export default function (data) {
  runEcommerceJourney(data, 'closed');
}
