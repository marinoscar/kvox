// =============================================================================
// The notification registries, filled (issue #470, epic #467)
// =============================================================================
//
// IMPORTED BY `notifications.config.ts` BEFORE `NotificationsModule.forRoot`
// composes, and it must run before the application is created: the registries
// freeze when it bootstraps. A side-effect module, idempotent per process (a
// second registration of one key is a `DUPLICATE_ID` error and Jest may import
// this from several specs).
//
// ORDER IS LOAD-BEARING, because each step validates against the one before it:
//
//   1. the platform channels (`email`, `browser`, `push`) and the webhooks slice's
//      `webhook` channel; no Android channel, this app has no Android client;
//   2. the email rendering context (layout theme and the brand mark);
//   3. the platform email templates (`user-welcome`, `broadcast`,
//      `backup-failed`, ...);
//   4. this app's email templates;
//   5. the notifications. A binding may only name a template registered in 3 or
//      4, and the array order is the order of the `/settings/notifications`
//      preferences matrix.
//
// KEYS, CHANNEL IDS AND TEMPLATE NAMES ARE PERSISTED in users' stored
// `notifications` preferences and in delivery rows: never rename one.
// =============================================================================

import {
  BROADCASTS_NOTIFICATIONS,
  NODES_NOTIFICATIONS,
  OPS_NOTIFICATIONS,
  registerNotificationChannels,
  registerNotifications,
  registerPlatformNotificationChannels,
} from '@marinoscar/platform-api/notifications';
import {
  ALERTS_NOTIFICATIONS,
  registerAlertsEmailTemplates,
} from '@marinoscar/platform-api/alerts';
import {
  WEBHOOKS_NOTIFICATIONS,
  WEBHOOK_NOTIFICATION_CHANNEL,
  registerWebhooksEmailTemplates,
  withWebhookChannel,
} from '@marinoscar/platform-api/webhooks';
import {
  configureEmailRendering,
  registerEmailTemplates,
  registerPlatformEmailTemplates,
} from '@marinoscar/platform-api/email';
import { SOFTWARE_UPDATE_NOTIFICATIONS } from '@marinoscar/platform-api/software-update';

import { KVOX_EMAIL_TEMPLATES, registerKvoxEmailTemplateOverrides } from '../../email-templates';
import { ALLOWLIST_REMINDER_NOTIFICATIONS } from '../../notifications-registry/allowlist-reminder.notifications';
import { DB_BACKUP_NOTIFICATIONS } from '../../notifications-registry/db-backup.notifications';
import { EXPORTS_NOTIFICATIONS } from '../../notifications-registry/exports.notifications';
import { IDENTITY_NOTIFICATIONS } from '../../notifications-registry/identity.notifications';
import { NOTES_NOTIFICATIONS } from '../../kvox/notes/notification-templates';
import { SHARING_NOTIFICATIONS } from '../../notifications-registry/sharing.notifications';
import { TRANSCRIPTS_NOTIFICATIONS } from '../../kvox/transcripts/notification-templates';
import { EMAIL_MODULE_OPTIONS } from '../email/email.options';

let registered = false;

if (!registered) {
  registered = true;

  registerPlatformNotificationChannels();
  // The webhooks slice's channel: a member's notifications, forwarded to their own webhook
  // endpoints (`notification.<eventKey>`). Its sender comes with `WebhooksModule`. Events opt in
  // with `withWebhookChannel` below; security, operational and broadcast events stay off it.
  registerNotificationChannels([WEBHOOK_NOTIFICATION_CHANNEL]);
  configureEmailRendering(EMAIL_MODULE_OPTIONS);
  registerPlatformEmailTemplates();
  registerEmailTemplates(KVOX_EMAIL_TEMPLATES);
  // The alerts slice's two templates and the webhooks slice's one.
  registerAlertsEmailTemplates();
  registerWebhooksEmailTemplates();
  // This app's wording for `user-welcome` and `allowlist-invitation` (#470).
  registerKvoxEmailTemplateOverrides();

  registerNotifications([
    ...IDENTITY_NOTIFICATIONS,
    ...ALLOWLIST_REMINDER_NOTIFICATIONS,
    ...BROADCASTS_NOTIFICATIONS,
    ...OPS_NOTIFICATIONS,
    ...NODES_NOTIFICATIONS,
    ...DB_BACKUP_NOTIFICATIONS,
    ...withWebhookChannel(TRANSCRIPTS_NOTIFICATIONS),
    ...withWebhookChannel(SHARING_NOTIFICATIONS),
    ...withWebhookChannel(NOTES_NOTIFICATIONS),
    ...withWebhookChannel(EXPORTS_NOTIFICATIONS),
    ...ALERTS_NOTIFICATIONS,
    // `webhooks.endpoint_disabled`: sent to the owner of a switched-off endpoint.
    ...WEBHOOKS_NOTIFICATIONS,
    // The software-update slice's two browser events (#840), appended after the others.
    ...SOFTWARE_UPDATE_NOTIFICATIONS,
  ]);
}
