import { CLI_NAME } from '@app/shared';
import { SoftwareUpdateModule as PlatformSoftwareUpdateModule } from '@marinoscar/platform-api/software-update';

import { jobsModule } from '../jobs/jobs.config';
import { SoftwareUpdateHostModule } from './software-update-host.module';

// =============================================================================
// The software update slice, as this app binds it (#840)
// =============================================================================
//
// `/api/admin/software-update` (`software_update:read|write`), and the jobs
// `software_update.prepare` and `software_update.reconcile`, from
// `@marinoscar/platform-api/software-update`. The spool directory and the
// shared secret come from `UPDATE_SPOOL_DIR` and `UPDATE_RUNNER_SECRET` (the
// compose wiring `<cli> deploy install|update` writes); the host runner is
// installed by `<cli> deploy runner install`. The CLI name is `CLI_NAME`. The two browser events are
// registered in `platform/notifications/notification.manifest.ts`; the
// permissions and the `SoftwareUpdateRun` ownership come with the platform
// manifest.
// =============================================================================

export const softwareUpdateModule = PlatformSoftwareUpdateModule.forRoot({
  cliName: CLI_NAME,
  imports: [jobsModule, SoftwareUpdateHostModule],
});
