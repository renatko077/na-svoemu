import { defineRailway, github, preserve, project, service, volume } from 'railway/iac';

export default defineRailway(() => {
  const orders = volume('vitryna-volume', { region: 'sfo', sizeMB: 5000 });
  const storefront = service('vitryna', {
    source: github('renatko077/na-svoemu', { branch: 'main' }),
    healthcheck: '/health',
    healthcheckTimeout: 90,
    env: { ADMIN_PASSWORD: preserve(), PAYMENT_CARD: preserve(), STATEMENT_KEY: preserve() },
    volumeMounts: { '/data': orders }
  });
  return project('na-svoiemu', { resources: [storefront, orders] });
});
