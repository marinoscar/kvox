# API Reference

## Base URL

- **Development**: http://localhost:3535/api
- **Production**: https://yourdomain.com/api

## Authentication

All endpoints require JWT Bearer token authentication unless explicitly marked as **Public**.

**Authorization Header:**
```
Authorization: Bearer <access_token>
```

Access tokens are short-lived (15 minutes by default). Use the refresh token flow to obtain new access tokens.

## Response Format

### Success Response

```json
{
  "data": <response_data>,
  "meta": {
    "timestamp": "2024-01-01T00:00:00.000Z"
  }
}
```

### Error Response

Every error body is built by the platform `HttpExceptionFilter` (`@marinoscar/platform-api/host`, mounted by `PlatformHostCoreModule`; the app's own filter was deleted by #464) from a fixed key set, and is **not** wrapped in the `data` envelope:

```json
{
  "statusCode": 400,
  "code": "BAD_REQUEST",
  "message": "Human readable error message",
  "details": {},
  "timestamp": "2024-01-01T00:00:00.000Z",
  "path": "/api/example"
}
```

`code` is derived from the status unless the thrown error carries a registered error `code` for that same status, in which case it is kept. `details` appears only when the failure carried structured data, and it is the only place endpoint-specific data survives (a custom top-level field is dropped). A validation (Zod) error adds `details.issues`, an array of `{ path, message }` that never echoes the submitted value. A `429` carries a `Retry-After` header. Every response carries `x-request-id` (the incoming header, or a generated UUID) and `x-trace-id`.

A few routes send a verbatim body instead (`withVerbatimErrorBody`, which the filter honours through a shared `Symbol.for` key); each documents its own shape.

## Pagination

Endpoints returning lists support pagination with the following query parameters:

| Parameter | Type | Default | Max | Description |
|-----------|------|---------|-----|-------------|
| `page` | number | 1 | - | Page number (1-indexed) |
| `pageSize` | number | 20 | 100 | Items per page |

**Paginated Response Format:**
```json
{
  "data": [...],
  "meta": {
    "total": 150,
    "page": 1,
    "pageSize": 20,
    "totalPages": 8
  }
}
```

## Time zones

Every date the API derives from an **instant** or from "now" follows the signed-in user's time zone: the stored profile zone (`profile.timezone`), else the `X-Time-Zone` request header the web client sends with the device zone (a user on "Automatic"), else `UTC`. An invalid value is ignored. **Calendar-only values** (a relation's valid range, an item's `occurred_at` / `due_at`, date attributes, a bare `as_of`) are floating dates at UTC midnight and never shift with a zone. A bare `YYYY-MM-DD` in a `since`, `from` or `to` that filters timestamps (`GET /graph/entities?sort=mentions&since=`, `GET /graph/activity`, `GET /graph/overview`, `GET /graph/entities/:id/brief?since=`) is **local midnight** in the requester's zone. Where it matters the zone is echoed (`timeZone` on `GET /graph/activity`) or captured when the work is queued (the `ask.respond` and export job payloads); the Ask prompt states the asker's local date, weekday, time and zone, and an export request from another zone is rendered again (the zone is part of the content address of the note exports and the PDF transcript export).

---

## Endpoints

### Authentication

> **Packaged routes.** Everything under `/api/auth`, plus `/api/users`, `/api/allowlist` (except the two reminder routes), `/api/pat`, `/api/roles`, `/api/org/*` and `/api/admin/organizations`, is served by the platform identity slice (`IdentityModule.forRoot`, from the platform's identity package), not by the app's own controllers. The app runs it in single-organization mode (`TENANCY_MODE` unset). The generated reference at `/api/docs` is the source of truth for field names; the shapes below are checked against it. Do not pin a platform response with an exact-equality assertion in an app test: assert the fields you rely on.

#### GET /auth/providers
**Public endpoint** - List enabled sign-in providers. `google` is listed when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set.

**Response:**
```json
{
  "data": {
    "providers": [
      {
        "name": "google",
        "enabled": true
      }
    ]
  }
}
```

A provider an app registered with `mode: 'custom'` also carries `"mode": "custom"`. This app registers none.

---

#### GET /auth/google
**Public endpoint** - Initiate Google OAuth flow. Redirects to Google consent screen.

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `select_account` | `1` | No | Make Google show its account chooser instead of re-using the signed-in account |

**Response:** HTTP 302 redirect to Google

---

#### GET /auth/google/callback
**Public endpoint** - OAuth callback handler (called by Google).

**Response:** HTTP 302 redirect to the frontend `/auth/callback` page
- On success: `/auth/callback?token=<accessToken>&expiresIn=<seconds>`, and the HttpOnly `refresh_token` cookie is set
- On any failure: `/auth/callback?error=<code>`, where `<code>` is one of `not_allowlisted`, `account_disabled`, `access_denied`, `authentication_failed`, `server_misconfigured` or `no_organization`

**Error Cases (redirect `error` codes):**
- Email not in allowlist: `not_allowlisted`
- Account disabled: `account_disabled`
- The user declined at Google: `access_denied`
- Any other OAuth failure: `authentication_failed`

---

#### GET /auth/{providerId} and GET /auth/{providerId}/callback
**Public endpoints** - Initiate sign-in with, and handle the callback of, any extra provider an app registered with `registerAuthProvider` in `redirect` mode. 404 for an unknown, `custom` or not configured provider. The app registers no extra provider, so every id other than the built-in `google` answers 404. The callback redirects exactly as the Google callback does, with the same refresh cookie.

---

#### GET /auth/me
**Requires Authentication** - Get current user profile.

**Response:**
```json
{
  "data": {
    "id": "uuid",
    "email": "user@example.com",
    "displayName": "John Doe",
    "profileImageUrl": "/api/users/uuid/avatar/uuid",
    "providerProfileImageUrl": "https://lh3.googleusercontent.com/a/example",
    "hasUploadedProfileImage": false,
    "isActive": true,
    "roles": [
      { "name": "admin" }
    ],
    "permissions": ["users:read", "users:write", "system_settings:read", ...],
    "tenancyMode": "single",
    "activeOrg": { "id": "uuid", "name": "Default", "slug": "default" },
    "memberships": [
      { "orgId": "uuid", "name": "Default", "slug": "default", "role": "org_admin" }
    ]
  }
}
```

**Fields:**
| Field | Type | Description |
|-------|------|-------------|
| `roles` | `{ name }[]` | The system roles (`admin`) plus the role on the active organization's membership (`org_admin`, `contributor`, `viewer`). An admin therefore lists `admin` and `org_admin` |
| `permissions` | string[] | The union of the permissions of those roles. The app's domain permissions (`transcripts:*`, `notes:*`, `note_templates:*`, `graph:*`) are org-scoped and appear here only through the membership role |
| `tenancyMode` | `single` \| `multi` | Always `single` in this app |
| `activeOrg` | object \| null | The organization this session acts in (the default organization in single-org mode) |
| `memberships` | object[] | The organizations the user can switch to, each with the user's org role |
| `extensions` | object | Optional app extension data |
| `profileImageUrl` | string \| null | The picture representing the user, resolved from `profile.imageSource`: `null` for `none`, the provider picture for `provider`, or a same-origin `/api/users/:userId/avatar/:objectId` path for `upload`. May be an absolute URL or a root-relative path. |
| `providerProfileImageUrl` | string \| null | The OAuth provider's picture, regardless of the currently selected source; refreshed from the provider on each login. |
| `hasUploadedProfileImage` | boolean | Whether the caller has an uploaded picture stored (`profile.imageObjectId` is set), regardless of the currently selected source. To preview those bytes, fetch `GET /user-settings/profile-image` (bearer auth) rather than building a URL from this field. |

---

#### POST /auth/refresh
**Public endpoint** - Refresh access token using refresh token cookie.

**Request:** No body required (uses HttpOnly cookie)

**Response:** a new access token (`accessToken`, `expiresIn`, in seconds), inside the `data` envelope.

Sets a new refresh token in the HttpOnly cookie (token rotation; reuse of a rotated token is detected).

**Error Cases:**
- 401 Unauthorized - Missing, invalid or expired refresh token
- 403 Forbidden - User is disabled

---

#### POST /auth/switch-org
**Requires Authentication** - Re-issue the session for another organization the caller is an active member of: the presented refresh token is revoked, a new one bound to `orgId` is set, and a new access token whose `org` claim is `orgId` is returned (same shape as `POST /auth/refresh`). Writes the `auth:org_switched` audit event. In single-organization mode only the default organization qualifies, so switching to it is a no-op re-issue.

**Request Body:** `{ "orgId": "uuid" }`

**Error Cases:**
- 400 Bad Request - `orgId` is not a UUID
- 401 Unauthorized - Missing or invalid access token or refresh token
- 403 Forbidden - The credential is a personal access token or a device credential, which is bound to one organization for life
- 404 Not Found - Not an organization the caller is an active member of

---

#### POST /auth/logout
**Requires Authentication** - Logout and revoke refresh token.

**Request:** No body required

**Response:** HTTP 204 No Content
- Clears refresh token cookie
- Revokes refresh token in database

---

#### POST /auth/logout-all
**Requires Authentication** - Logout from all devices and revoke all refresh tokens.

**Request:** No body required

**Response:** HTTP 204 No Content
- Clears refresh token cookie
- Revokes ALL refresh tokens for the current user across all devices

**Use Case:** Security feature to force re-authentication on all sessions (e.g., after a suspected compromise).

---

### Device Authorization (RFC 8628)

The Device Authorization Flow enables input-constrained devices (CLI tools, IoT devices, Smart TVs) to obtain user authorization. See [DEVICE-AUTH.md](DEVICE-AUTH.md) for comprehensive guide and integration examples.

#### POST /auth/device/code
**Public endpoint** - Generate device code pair to initiate device authorization flow.

**Request Body:**
```json
{
  "clientInfo": {
    "deviceName": "My CLI Tool",
    "userAgent": "my-cli/1.0.0",
    "tokenType": "pat"
  }
}
```

**Fields:**
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `clientInfo` | object | No | Optional metadata about client device. Only the three fields below are accepted; unknown keys are silently stripped |
| `clientInfo.deviceName` | string | No | Human-readable device/app name (untrusted: the route is unauthenticated) |
| `clientInfo.userAgent` | string | No | Free-form client identifier |
| `clientInfo.tokenType` | `session` \| `pat` | No | Credential minted when the device polls after approval. Defaults to `session`; `pat` mints a long-lived revocable personal access token. An unrecognised value is a 400 |

**Response:**
```json
{
  "data": {
    "deviceCode": "a4f3b8c9d2e1f5a6b7c8d9e0f1a2b3c4",
    "userCode": "ABCD-1234",
    "verificationUri": "http://localhost:3535/activate",
    "verificationUriComplete": "http://localhost:3535/activate?code=ABCD-1234",
    "expiresIn": 900,
    "interval": 5
  }
}
```

**Response Fields:**
| Field | Type | Description |
|-------|------|-------------|
| `deviceCode` | string | Opaque code for device polling (keep secret) |
| `userCode` | string | Human-readable code for user entry (XXXX-XXXX format) |
| `verificationUri` | string | URL where user should authorize |
| `verificationUriComplete` | string | URL with user code pre-filled |
| `expiresIn` | number | Code lifetime in seconds (default: 900) |
| `interval` | number | Minimum polling interval in seconds (default: 5) |

---

#### POST /auth/device/token
**Public endpoint** - Poll for authorization status and obtain tokens when approved.

**Request Body:**
```json
{
  "deviceCode": "a4f3b8c9d2e1f5a6b7c8d9e0f1a2b3c4"
}
```

**Response (200 OK - Authorized, `session` credential):**
```json
{
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "refreshToken": "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6",
    "tokenType": "Bearer",
    "expiresIn": 900
  }
}
```

**Response (200 OK - Authorized, `pat` credential, when `clientInfo.tokenType` was `pat`):** `accessToken` is a `pat_...` token, there is no `refreshToken`, and `credentialType: "pat"`, `expiresAt`, `tokenId` and `tokenName` are present. Branch on `credentialType`, never on the absence of `refreshToken`. The credential is minted on this poll, not at approval. See [DEVICE-AUTH.md](DEVICE-AUTH.md#credential-kinds-session-vs-pat).

**Error Responses (400 Bad Request):**

These error bodies (400 and 401) are the **only** responses in the API that are not the shared error envelope: RFC 8628 fixes the body as top-level `{ error, error_description }`, with no `statusCode` or `code`. Read `error`.


While authorization is pending:
```json
{
  "error": "authorization_pending",
  "error_description": "User has not yet authorized this device"
}
```

Device polling too frequently:
```json
{
  "error": "slow_down",
  "error_description": "Polling too frequently. Please slow down."
}
```

Code has expired:
```json
{
  "error": "expired_token",
  "error_description": "The device code has expired"
}
```

User denied authorization:
```json
{
  "error": "access_denied",
  "error_description": "User denied the authorization request"
}
```

**Error Response (401 Unauthorized):**

Invalid device code:
```json
{
  "error": "invalid_grant",
  "error_description": "Invalid device code"
}
```

**Usage:**
1. Device requests code from `/auth/device/code`
2. Device displays `userCode` and `verificationUri` to user
3. Device polls this endpoint every `interval` seconds
4. User visits verification page and approves device
5. Polling returns tokens when approved

---

#### GET /auth/device/activate
**Requires Authentication** - Get activation page information and validate user code.

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `code` | string | No | User verification code to validate |

**Request (No Code):**
```http
GET /auth/device/activate
Authorization: Bearer <token>
```

**Response (No Code):**
```json
{
  "data": {
    "verificationUri": "http://localhost:3535/activate"
  }
}
```

**Request (With Code):**
```http
GET /auth/device/activate?code=ABCD-1234
Authorization: Bearer <token>
```

**Response (With Valid Code):**
```json
{
  "data": {
    "verificationUri": "http://localhost:3535/activate",
    "userCode": "ABCD-1234",
    "clientInfo": {
      "deviceName": "My CLI Tool",
      "userAgent": "my-cli/1.0.0"
    },
    "expiresAt": "2024-01-01T12:15:00.000Z"
  }
}
```

**Error Cases:**
- 404 Not Found - Invalid user code
- 400 Bad Request - Code has expired or already been processed

---

#### POST /auth/device/authorize
**Requires Authentication** - Approve or deny device authorization request.

**Request Body:**
```json
{
  "userCode": "ABCD-1234",
  "approve": true
}
```

**Fields:**
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `userCode` | string | Yes | User code from the device |
| `approve` | boolean | Yes | true to approve, false to deny |

**Response:**
```json
{
  "data": {
    "success": true,
    "message": "Device authorized successfully"
  }
}
```

**Error Cases:**
- 404 Not Found - Invalid user code
- 400 Bad Request - Code has expired or already been processed

---

#### GET /auth/device/sessions
**Requires Authentication** - List the current user's live device sessions: requests approved but not yet collected by the device, and sessions whose device has collected its credential and whose credential has not expired. Revoked sessions are not listed.

**Query Parameters:**
| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `page` | number | No | 1 | Page number |
| `limit` | number | No | 10 | Items per page |

**Response:**
```json
{
  "data": {
    "sessions": [
      {
        "id": "uuid-1234",
        "userCode": "ABCD-1234",
        "status": "approved",
        "clientInfo": {
          "deviceName": "My CLI Tool",
          "userAgent": "my-cli/1.0.0"
        },
        "createdAt": "2024-01-01T12:00:00.000Z",
        "expiresAt": "2024-01-01T12:15:00.000Z",
        "collectedAt": "2024-01-01T12:00:30.000Z",
        "credentialExpiresAt": "2024-01-08T12:00:30.000Z",
        "credentialType": "session"
      }
    ],
    "total": 5,
    "page": 1,
    "limit": 10
  }
}
```

`status` is `pending`, `approved`, `denied` or `expired`. `collectedAt` and `credentialExpiresAt` are `null` until the device has collected its credential; `credentialType` is `pat`, `session` or `null`.

**Use Case:** View all devices that have been authorized to access the account.

---

#### DELETE /auth/device/sessions/:id
**Requires Authentication** - Revoke a specific device session.

**Parameters:**
- `id` (UUID) - Session ID to revoke

**Response:** HTTP 200
```json
{
  "data": {
    "success": true,
    "message": "Device session revoked successfully"
  }
}
```

Revokes the session together with the credential it issued: an uncollected request is denied, a collected PAT is revoked, and a collected `session` credential stops working immediately (its access token is rejected on the next request and its refresh tokens are revoked). Revoking an already-revoked session succeeds.

**Error Cases:**
- 404 Not Found - Session not found or doesn't belong to current user

**Use Case:** Revoke access for lost or compromised devices.

---

### Test Authentication (Development/Test Only)

**Security Notice:** This endpoint exists solely to enable automated E2E testing without requiring real OAuth credentials. It is mounted by `IdentityModule.forRoot({ enableTestAuth: process.env.NODE_ENV !== 'production' })`, and the slice refuses to start with it enabled when `NODE_ENV` is `production`.

#### POST /auth/test/login
**Development/Test Only** - Authenticate as a test user without OAuth.

**Request Body:**
```json
{
  "email": "test@test.local",
  "role": "admin",
  "displayName": "Test Admin"
}
```

**Fields:**
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | string | Yes | Email address for test user |
| `role` | string | No | A registered role: `admin`, `contributor` or `viewer` (the app's default is `viewer`) |
| `displayName` | string | No | Display name for the user |

**Response:** HTTP **302**. The access token is in the `Location` header, not in a JSON body: `Location: <APP_URL>/auth/callback?token=<accessToken>&expiresIn=<seconds>`. Read it without following the redirect, for example `curl -s -o /dev/null -D - -X POST .../api/auth/test/login ...` and take the `token` query parameter. The HttpOnly refresh cookie is set as in the OAuth flow.
- Creates the user if not exists and assigns the role the same way `PUT /users/:id/roles` does in single-org mode: `admin` is the system `admin` role plus `org_admin` on the default-organization membership; `contributor` and `viewer` are that membership's role with no system role. Logging the same email in under another role replaces the previous one.

**Error Cases:**
- 400 Bad Request - Invalid email, or a role nothing registered
- Not mounted in production (the route does not exist there)

**Use Case:** Playwright E2E tests use this endpoint to authenticate without Google OAuth.

---

### Users

**User endpoints require `users:read` (reads) or `users:write` (updates), and `rbac:manage` for role changes.** Served by the platform identity slice; list responses are `{ "data": { "items": [...], "total", "page", "pageSize", "totalPages" } }` (the items are under `data.items`, not a bare array with a `meta` block).

#### GET /users
List all users with pagination and filtering.

**Requires:** `users:read` permission

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `page` | number | 1 | Page number |
| `pageSize` | number | 20 | Items per page (max 100) |
| `search` | string | - | Search by email or display name |
| `isActive` | `true` \| `false` | - | Filter by active status |
| `role` | string | - | Filter by role name |
| `sortBy` | enum | - | Sort field: `email`, `createdAt`, `updatedAt` |
| `sortOrder` | enum | - | Sort order: `asc`, `desc` |

**Response:**
```json
{
  "data": {
    "items": [
      {
        "id": "uuid",
        "email": "user@example.com",
        "displayName": "John Doe",
        "providerDisplayName": "John Doe",
        "profileImageUrl": "https://...",
        "providerProfileImageUrl": "https://lh3.googleusercontent.com/...",
        "isActive": true,
        "roles": ["contributor"],
        "createdAt": "2024-01-01T00:00:00.000Z",
        "updatedAt": "2024-01-01T00:00:00.000Z"
      }
    ],
    "total": 50,
    "page": 1,
    "pageSize": 20,
    "totalPages": 3
  }
}
```

**Note:** `roles` is an array of role names (strings): the user's system roles plus the role on their organization membership. `providerDisplayName` and `providerProfileImageUrl` may be null if not available from the OAuth provider. `profileImageUrl` is resolved from each user's settings the same way `GET /auth/me` resolves it (not a directly stored URL) — see the Settings section's `profile.imageSource` fields below.

---

#### GET /users/:id
Get user by ID.

**Requires:** `users:read` permission

**Parameters:**
- `id` (UUID) - User ID

**Response:** the list item above plus `identities`:
```json
{
  "data": {
    "id": "uuid",
    "email": "user@example.com",
    "displayName": "John Doe",
    "providerDisplayName": "John Doe",
    "profileImageUrl": "https://...",
    "providerProfileImageUrl": "https://lh3.googleusercontent.com/...",
    "isActive": true,
    "roles": ["contributor"],
    "createdAt": "2024-01-01T00:00:00.000Z",
    "updatedAt": "2024-01-01T00:00:00.000Z",
    "identities": [
      {
        "provider": "google",
        "providerEmail": "user@example.com",
        "createdAt": "2024-01-01T00:00:00.000Z"
      }
    ]
  }
}
```

**Error Cases:**
- 404 Not Found - User not found

---

#### PATCH /users/:id
Update user properties (activation status, display name).

**Requires:** `users:read` and `users:write` permissions

**Parameters:**
- `id` (UUID) - User ID

**Request Body:**
```json
{
  "isActive": false,
  "displayName": "New Name"
}
```

**Fields:**
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `isActive` | boolean | No | Activate or deactivate user |
| `displayName` | string | No | Update user's display name (max 100 characters) |

**Response:** the updated user (the list item shape), inside `data`.

**Error Cases:**
- 403 Forbidden - Cannot deactivate yourself, or missing permission
- 404 Not Found - User not found

---

#### PUT /users/:id/roles
Update user roles.

**Requires:** `rbac:manage` permission

**Role semantics.** `admin` is a **system** role; `org_admin`, `contributor` and `viewer` are **organization** roles. In this single-organization deployment the route maps the names onto both: `admin` sets the system administrator role **and** `org_admin` on the default-organization membership; `contributor` or `viewer` set the membership role (the highest named wins). In multi-organization mode the route changes system roles only, and an organization role name is refused with 400. `GET /roles` lists which roles are assignable.

**Parameters:**
- `id` (UUID) - User ID

**Request Body:**
```json
{
  "roleNames": ["admin"]
}
```

**Fields:**
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `roleNames` | string[] | Yes | Role names to assign (min: 1) |

**Response:** HTTP 200, the updated user with its new `roles`, inside `data`.

**Validation Rules:**
- Cannot remove own admin role (prevents accidental lockout)
- At least one role must be assigned
- Role names must be registered

**Error Cases:**
- 400 Bad Request - Invalid role names, empty array, or (multi-org mode) an organization role name
- 401 Unauthorized - Not authenticated
- 403 Forbidden - Missing `rbac:manage` permission, or attempting to remove own admin role
- 404 Not Found - User not found

---

#### GET /users/:userId/avatar/:objectId
**Public endpoint** - no bearer token required or accepted (a plain `<img src>` cannot send one). Streams a user's uploaded profile picture.

**Parameters:**
- `userId` (UUID) - Owning user's ID
- `objectId` (UUID) - Storage object ID (from `profile.imageObjectId`)

**Response:** `200` with the raw image bytes, only while `objectId` is exactly the user's *currently selected* uploaded avatar (`profile.imageSource === "upload" && profile.imageObjectId === objectId`, the underlying storage object still `ready`, owned by that user, under the `avatars/<userId>/` key prefix, and a validated avatar mime type).

**Response Headers:**
| Header | Value |
|--------|-------|
| `Content-Type` | The detected image type (from magic bytes at upload time, never client-declared) |
| `X-Content-Type-Options` | `nosniff` |
| `Content-Disposition` | `inline` |
| `Content-Security-Policy` | `default-src 'none'; sandbox` |
| `Cache-Control` | `private, max-age=86400` |
| `Content-Length` | The image size, when known |

**Error Cases:**
- 404 Not Found - Every failure case returns an identical 404 ("Not found"): malformed UUID, unknown user, wrong/stale `objectId`, a deselected avatar, or missing bytes. This is deliberate — an identical response for every failure prevents using this endpoint to enumerate users or objects.

**Note:** Deleting the avatar object via the generic `DELETE /storage/objects/:id` also makes this endpoint 404 for it. Subject to the app's maintenance-mode gate like other public routes.

---

### Roles

#### GET /roles
**Requires Authentication only** (any signed-in user) - List the roles the application knows.

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `scope` | `system` \| `org` | No | Only that scope. `system` needs `users:read`, `org` needs `org_members:read`; a scope the caller may not read answers 403. Without `scope`, every scope the caller may read is listed |

**Response:**
```json
{
  "data": [
    {
      "id": "viewer",
      "label": "Viewer",
      "description": "Read-only organization member - view content and manage own settings",
      "scope": "org",
      "assignable": true
    }
  ]
}
```

`assignable` says whether the invite, member and user-role routes may assign the role. The roles are `admin` (system), `org_admin`, `contributor` and `viewer` (org).

---

### Allowlist

**Allowlist endpoints require `allowlist:read` (reads) or `allowlist:write` (changes)**

The allowlist restricts application access to pre-authorized email addresses. Users must have their email in the allowlist before they can complete OAuth login; `INITIAL_ADMIN_EMAIL` always bypasses it. `GET`, `POST` and `DELETE` on `/allowlist` are the platform's. The two **reminder routes** below are **app-owned** (`apps/api/src/allowlist-reminders/`) because the platform has no seam for them; their paths do not collide with the platform's.

#### GET /allowlist
List allowlisted emails with pagination, filtering, and sorting.

**Requires:** `allowlist:read` permission

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `page` | number | 1 | Page number |
| `pageSize` | number | 20 | Items per page (max 100) |
| `search` | string | - | Search by email |
| `status` | enum | `all` | Filter by status: `all`, `pending`, `claimed` |
| `sortBy` | enum | - | Sort by: `email`, `addedAt`, `claimedAt` |
| `sortOrder` | enum | - | Sort order: `asc`, `desc` |

**Response:**
```json
{
  "data": {
    "items": [
      {
        "id": "uuid",
        "email": "user@example.com",
        "addedById": "uuid",
        "addedAt": "2024-01-01T00:00:00.000Z",
        "claimedById": "uuid",
        "claimedAt": "2024-01-02T00:00:00.000Z",
        "notes": "New team member",
        "addedBy": { "id": "uuid", "email": "admin@example.com" },
        "claimedBy": { "id": "uuid", "email": "user@example.com" }
      }
    ],
    "total": 100,
    "page": 1,
    "pageSize": 20,
    "totalPages": 5
  }
}
```

A pending entry has `claimedById`, `claimedAt` and `claimedBy` set to `null`. The platform entry carries **no** reminder fields: read them from `GET /allowlist/reminders`.

**Status Filters:**
- `all` - All allowlist entries
- `pending` - Emails not yet claimed by a user
- `claimed` - Emails claimed by registered users

---

#### POST /allowlist
Add email to allowlist.

**Requires:** `allowlist:write` permission

**Request Body:**
```json
{
  "email": "newuser@example.com",
  "notes": "Marketing team member - starts next week"
}
```

**Fields:**
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | string | Yes | Valid email address (case-insensitive) |
| `notes` | string | No | Optional notes about this user (max 500 characters) |

**Response:** HTTP 201, the new entry (the list item shape) inside `data`.

**Error Cases:**
- 409 Conflict - Email already exists in allowlist
- 400 Bad Request - Invalid email format

---

#### POST /allowlist/:id/reminder
**App-owned.** Email the invitee again about an invitation they have not yet used (issue #301).

**Requires:** `allowlist:write` permission — the same permission that adds an entry; sending a reminder is that authority exercised again, not a new one.

**Parameters:**
- `id` (UUID) - Allowlist entry ID

**Response:** HTTP 200
```json
{
  "data": {
    "reminderCount": 2,
    "lastReminderAt": "2024-01-05T00:00:00.000Z"
  }
}
```

`reminderCount` is incremented in the database and `lastReminderAt` is set to the send time. The response no longer carries the allowlist entry itself (it did before the platform identity slice took over `/allowlist`).

**Error Cases:**
- 401 Unauthorized / 403 Forbidden - Not authenticated, or missing `allowlist:write`
- 404 Not Found - Allowlist entry not found
- 409 Conflict - Entry already claimed - there is nobody left to remind (`details.reason` is `already_claimed`)

**Side effects:** one `allowlist.reminder_sent` audit row through the platform audit sink, and the `allowlist.invitation_reminder` notification, fired **after** the write commits (outside any transaction).

**Note:** Manual by design - there is no cron, no job type and no settings namespace behind this endpoint. An administrator presses the button once per send; the bounds an automated sweep would need (a maximum count, a minimum gap between sends, a delay before the first reminder, an off switch) all collapse into "somebody decided to send this one," so none of them exist.

⚠ **`reminderCount`/`lastReminderAt` record that a reminder was requested and handed to the notification dispatcher, not that it was delivered.** The email is sent through `notifyAddress`, which is detached, never rejects, and turns a send failure into a row in the notification delivery log rather than an exception here. Read this pair as "an admin asked for N reminders," never as "N reminders arrived" — delivery status lives in the delivery log, not on this row.

The reminder is a separate notification event (`allowlist.invitation_reminder`), not a flag on the original `allowlist.invitation` event: a recipient who wants the invitation but not the chasing has no way to say so under one shared key, and the copy genuinely differs ("you were invited" vs. "you were invited a while ago and haven't signed in"). Like the invitation, it is email-only — the recipient still has no account and no open tab.

---

#### GET /allowlist/reminders
**App-owned.** Reminder state for a page of allowlist entries.

**Requires:** `allowlist:read` permission

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `ids` | string | Yes | Comma-separated allowlist entry ids (UUIDs, at most 200) |

**Response:** HTTP 200
```json
{
  "data": [
    {
      "allowedEmailId": "uuid",
      "reminderCount": 2,
      "lastReminderAt": "2024-01-05T00:00:00.000Z"
    }
  ]
}
```

Only entries reminded at least once are returned; an entry never reminded is absent (read that as count 0). The state lives in the side table `kvox_allowlist_reminders`, which has no foreign key to `allowed_emails`, so the route first deletes rows whose entry no longer exists, with one bounded `DELETE ... WHERE NOT EXISTS`, and then reads. The web app's Reminders tab on `/admin/settings/users` is the consumer.

---

#### DELETE /allowlist/:id
Remove email from allowlist.

**Requires:** `allowlist:write` permission

**Parameters:**
- `id` (UUID) - Allowlist entry ID

**Response:** HTTP 204 No Content

**Error Cases:**
- 404 Not Found - Allowlist entry not found
- 400 Bad Request - Cannot remove entry that has been claimed by a user

**Note:** Entries that have been claimed (user has logged in) cannot be removed. This prevents accidentally removing access for existing users.

---

### Organizations

Served by the platform identity slice. The app runs in single-organization mode, so the web app's organization pages stay hidden (`feature: 'orgs'` is off), but the routes are mounted. `/api/docs` (group "Organizations") has the request and response shapes.

| Method | Path | Permission | Purpose |
|--------|------|------------|---------|
| `GET` | `/org/members` | `org_members:read` | List the active organization's members |
| `PATCH` | `/org/members/:userId` | `org_members:write` | Change a member's org role or status |
| `DELETE` | `/org/members/:userId` | `org_members:write` | Remove a member from the active organization |
| `GET` | `/org/invites` | `org_invites:read` | List the active organization's invitations |
| `POST` | `/org/invites` | `org_invites:write` | Invite someone to the active organization |
| `DELETE` | `/org/invites/:id` | `org_invites:write` | Revoke an invitation |
| `GET` | `/admin/organizations` | `organizations:read` | List organizations |
| `POST` | `/admin/organizations` | `organizations:write` | Create an organization |
| `PATCH` | `/admin/organizations/:id` | `organizations:write` | Rename an organization |

---

### Settings

`/user-settings`, `/system-settings` and `/org-settings` are served by the platform settings slice (`SettingsModule.forRoot`, mounted in `apps/api/src/platform/settings/settings.config.ts`; issue #466). Which namespaces exist, their defaults and their merge rules are declared in registries, not in controllers: the platform's own namespaces plus the app's `transcription` and `ai` (system) and `onboarding` and `graph` (user), registered in `apps/api/src/settings/registry/`. The stored rows are unchanged. The profile-image routes below (`/user-settings/profile-image`) are still the app's. The shapes in the live document at `/api/docs` are authoritative.

Conventions that hold on every route in this group:

- `PATCH` accepts an optional `If-Match: <version>` header. When it is sent and stale the response is **409 Conflict**; when it is absent the write is not guarded. (The generated OpenAPI document lists the lowercase `if-match` header parameter as required; the controllers read it as optional.)
- A system-settings `PUT` or `PATCH` writes an audit event (`system_settings:replace`, `system_settings:patch`). User-settings writes write none.
- Permissions are `user_settings:read|write`, `system_settings:read|write` and, for `/org-settings`, `org_settings:read|write`.

#### GET /user-settings
**Requires Authentication** - Get current user's settings.

**Response:**
```json
{
  "theme": "light",
  "profile": {
    "displayName": "John Doe",
    "imageSource": "provider",
    "imageObjectId": null
  },
  "updatedAt": "2024-01-01T00:00:00.000Z",
  "version": 1
}
```

The optional namespaces (`dataTables`, `navigation`, `notifications`, `onboarding`, `graph`) appear **only when set**; a user who never changed one gets the shape above.

**Fields:**
| Field | Type | Description |
|-------|------|-------------|
| `theme` | enum | UI theme: `light`, `dark`, `system` |
| `profile.displayName` | string \| null | User's display name override (optional, max 100 chars) |
| `profile.imageSource` | enum | Which picture represents the user: `none`, `provider` (OAuth sign-in provider's picture), or `upload` (a picture uploaded via `POST /user-settings/profile-image`) |
| `profile.imageObjectId` | string \| null | The uploaded avatar's storage object ID; present only when relevant, `null` when no avatar has been uploaded/selected |
| `dataTables` | object | Optional, platform namespace. Per-table layout, keyed by table id: `visibleColumns`, `density` (`compact`, `standard`, `comfortable`), `sort`, `pageSize`, `savedViews[]` and an open `extra` bag |
| `navigation` | object | Optional, platform namespace. `railCollapsed` (boolean) |
| `notifications` | object | Optional, platform namespace. Per-event, per-channel switches: `{ "<eventKey>": { "<channel>": boolean } }`. Channel names are no longer restricted to an enum |
| `onboarding` | object | Optional, app namespace (issue #272): `welcomeSeenAt`, `dismissedAt`, `adminDismissedAt`, `skipped[]`. See [Onboarding](#onboarding) |
| `graph` | object | Optional, app namespace (issue #369): connected-knowledge preferences, below |
| `updatedAt` | string | ISO 8601 timestamp of last update |
| `version` | number | Version number for optimistic concurrency control |

**Note:** Rows written before this shape existed carried `useProviderImage`/`customImageUrl` instead; they are normalized to the shape above on every read (`useProviderImage === false` becomes `imageSource: "none"`, anything else becomes `provider`) rather than by a data migration.

---

#### PUT /user-settings
**Requires Authentication** - Replace all user settings.

**Request Body:**
```json
{
  "theme": "dark",
  "profile": {
    "displayName": "Jane Doe",
    "imageSource": "upload",
    "imageObjectId": "0b6f1c2e-7a53-4a8e-9d0c-2f6a1e9b7c11"
  }
}
```

**Response:**
```json
{
  "theme": "dark",
  "profile": {
    "displayName": "Jane Doe",
    "imageSource": "upload",
    "imageObjectId": "0b6f1c2e-7a53-4a8e-9d0c-2f6a1e9b7c11"
  },
  "updatedAt": "2024-01-01T12:00:00.000Z",
  "version": 2
}
```

**Note:** This replaces the entire settings object. Use PATCH for partial updates. Omitting `profile.imageObjectId` keeps the currently stored value (never orphans an uploaded avatar); an explicit `null` clears it. Switching to `none`/`provider` while an `imageObjectId` is present keeps it stored, so switching back to `upload` later doesn't require re-uploading.

**Error Cases:**
- 400 Bad Request - `profile.imageSource: "upload"` with no resolvable `imageObjectId` (after the keep/clear logic above): `"profile.imageSource \"upload\" requires profile.imageObjectId. Upload a picture with POST /api/user-settings/profile-image first."`
- 400 Bad Request - `profile.imageObjectId` does not reference an avatar object the caller uploaded: `"profile.imageObjectId must reference a profile image you uploaded with POST /api/user-settings/profile-image."`

---

#### PATCH /user-settings
**Requires Authentication** - Partially update user settings.

**Request Body:**
```json
{
  "theme": "dark"
}
```

**Request Headers (Optional):**
```
If-Match: 1
```

**Response:**
```json
{
  "theme": "dark",
  "profile": {
    "displayName": "John Doe",
    "imageSource": "provider",
    "imageObjectId": null
  },
  "updatedAt": "2024-01-01T12:00:00.000Z",
  "version": 2
}
```

**Optimistic Concurrency Control:**
- Include `If-Match: <version>` header to ensure settings haven't been modified by another request
- Returns **409 Conflict** if version mismatch detected
- Prevents lost updates in concurrent scenarios

**Note:** This performs a shallow merge with existing settings, using JSON Merge Patch semantics for `profile.imageObjectId`: an explicit `null` clears it, an absent field leaves it untouched.

**Error Cases:**
- 400 Bad Request - Same `profile.imageSource`/`profile.imageObjectId` validation as `PUT /user-settings` above.
- 409 Conflict - `If-Match` version mismatch.

**The `graph` namespace (issue #369, epic #346):** per-user connected-knowledge
preferences — docs/specs/ontology.md §7, §10, §13. **Absent means every
default** (it is never seeded into a new row); a present sub-object always
carries all of its fields.

| Field | Values | Default |
|---|---|---|
| `graph.extraction.autoExtract` | boolean — queue an extraction proposal when a note is ready | `true` |
| `graph.resolution.mode` | `precheck_confident` \| `review_all` | `precheck_confident` |
| `graph.resolution.autoLinkThreshold` | 0.80–0.99 | `0.90` |
| `graph.resolution.newThreshold` | 0.30–0.94, and at least 0.05 below `autoLinkThreshold` | `0.55` |
| `graph.resolution.adjudication` | `llm` \| `off` — ask the AI (on the caller's own key) about uncertain matches | `llm` |
| `graph.voiceprints` | object `{ enabled, consentAt }` — speaker voiceprints ([ontology §8.1](specs/ontology.md#81-voiceprint-suggestions-epic-821-calibration-822)); biometric, so **off until you opt in**. `enabled` boolean (default `false`); `consentAt` ISO time or `null`, stamped by the server when `enabled` turns on. Turning it off keeps stored voiceprints (delete them with `DELETE /graph/voiceprints`); `null` resets it | `{ enabled: false, consentAt: null }` |
| `graph.domains.work` | boolean — `core` is always on and never stored | `true` |
| `graph.domains.personal` | boolean — the `personal` ontology domain (family, friends, interests, trips, life events; #383). Enabling it is not consent to show personal facts to a model | `false` |

PATCH merges it **per sub-object**: send only what changed
(`{ "graph": { "resolution": { "autoLinkThreshold": 0.93 } } }` — the other
resolution fields are filled from the stored value or the defaults). `null`
on a field restores its default, `null` on a sub-object
(`{ "graph": { "resolution": null } }`) resets that sub-object, and
`{ "graph": null }` resets everything. **400** for an out-of-range value,
an unknown key, a non-boolean domain switch, or a threshold pair out of order — including
one only the merge with the stored value reveals. A write whose resolved
preferences actually change emits the in-process `graph.preferences_changed`
event (no audit event, consistent with every other user-settings namespace).
The platform service emits no change event of its own, so a global interceptor
(`apps/api/src/platform/settings/user-settings-change.interceptor.ts`,
`PLATFORM-ADOPTION-SHIM(#466)`) re-emits `user-settings.namespace-changed` around
`PUT`/`PATCH /api/user-settings`, which `GraphPreferencesChangeForwarder` turns
into `graph.preferences_changed`.
The `Knowledge graph` settings card (`/settings/knowledge-graph`, gated
`graph:write`) is the UI over this namespace and #355's attribute definitions;
its *Personal life* switch asks for confirmation before turning the domain on
(third-party consent, spec §15) and saves at once when turning it off — rows
already accepted stay in the graph either way.

---

> **Implementation.** The three `/user-settings/profile-image` routes and `GET /users/:userId/avatar/:objectId` are served by the platform's `ProfileImageModule` (`apps/api/src/platform/storage/storage.config.ts`); this repository holds no controller or image-validation code for them. They need object storage to be configured (a 503 until it is).

#### GET /user-settings/profile-image
**Requires:** `user_settings:read` permission (bearer auth)

Streams the caller's own stored uploaded picture (`profile.imageObjectId`), whatever `profile.imageSource` currently selects. Unlike the public `GET /users/:userId/avatar/:objectId` route above, this ignores the selected source — it exists so a settings UI can preview the "upload" option while "none" or "provider" is the active selection, without loosening the public route to do it. Because the caller's identity comes from the authenticated principal rather than a URL parameter, this route can safely be broader: it can only ever serve the caller's own picture.

**Response:** `200` with the raw image bytes of the caller's stored upload.

**Response Headers:**
| Header | Value |
|--------|-------|
| `Content-Type` | The detected image type (from magic bytes at upload time, never client-declared) |
| `Content-Length` | The image size, when known |
| `X-Content-Type-Options` | `nosniff` |
| `Content-Disposition` | `inline` |
| `Content-Security-Policy` | `default-src 'none'; sandbox` |
| `Cache-Control` | `private, no-store` |

**Error Cases:**
- 404 Not Found - No picture is uploaded, the stored object is not a valid avatar of the caller, or the bytes are unavailable.

**Note:** See also `GET /users/:userId/avatar/:objectId` above, which serves only the currently selected picture and requires no auth.

---

#### POST /user-settings/profile-image
**Requires:** `user_settings:write` permission

Upload a profile picture. Multipart/form-data with a single field named `file`.

**Request:** `multipart/form-data`
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `file` | file | Yes | JPEG, PNG, GIF or WebP image, ≤5MB |

The image type is validated by **magic bytes only** — the declared MIME type and filename are ignored. On success the object is stored at `avatars/<userId>/<uuid>.<ext>` as an already-`ready` `storage_objects` row with `metadata.purpose: "avatar"`, `profile.imageSource` is set to `"upload"`, `profile.imageObjectId` is set to the new object, and the previously uploaded avatar object (if different) is best-effort deleted.

**Response:** `200`
```json
{
  "data": {
    "settings": {
      "theme": "dark",
      "profile": {
        "displayName": "Jane Doe",
        "imageSource": "upload",
        "imageObjectId": "0b6f1c2e-7a53-4a8e-9d0c-2f6a1e9b7c11"
      },
      "updatedAt": "2024-01-01T12:00:00.000Z",
      "version": 3
    },
    "profileImageUrl": "/api/users/uuid/avatar/0b6f1c2e-7a53-4a8e-9d0c-2f6a1e9b7c11"
  }
}
```
`profileImageUrl` is resolved the same way `GET /auth/me` resolves it.

**Error Cases:**
- 400 Bad Request - Missing or wrong field name (must be `file`)
- 400 Bad Request - `"Unsupported image type. Upload a JPEG, PNG, GIF or WebP image."` (includes SVG, which is rejected outright)
- 413 Payload Too Large - File exceeds 5MB (`AVATAR_MAX_BYTES`), mapped to error code `PAYLOAD_TOO_LARGE`

**Audit Event:** `user_settings:profile_image:upload` (meta includes `objectId`, `size`, `mimeType`, `previousObjectId`)

---

#### DELETE /user-settings/profile-image
**Requires:** `user_settings:write` permission

Deletes the uploaded avatar object (if any) and clears `profile.imageObjectId`. If `imageSource` was `"upload"` it falls back to `"provider"` (never back to `"none"`). Idempotent — calling it with no avatar stored just returns the current state, no error.

**Response:** `200`, same response shape as `POST /user-settings/profile-image` above.

**Audit Event:** `user_settings:profile_image:delete`

---

#### GET /system-settings
**Requires:** `system_settings:read` permission (Admin only)

Get system-wide settings. The `ui` and `features` namespaces were removed as
unused by issue #366 — nothing at runtime ever read either one. The stored
value models exactly seven namespaces, in this order: the platform's
`notifications`, `jobs`, `nodes`, `databaseBackup` and `maintenance`, then
the app's `transcription` and `ai` (the `ai` namespace is the platform's, extended by this application; its added fields are what `GET /ai-tasks/settings` serves), plus the computed `security` block. Every
namespace is always present in the response: an absent stored block reads as its
default. Registration order is the stored key order; a new namespace is appended.

**Response:**
```json
{
  "security": {
    "jwtAccessTtlMinutes": 15,
    "refreshTtlDays": 14
  },
  "notifications": {
    "browserEnabled": true,
    "disabledEvents": []
  },
  "jobs": {
    "history": {
      "retentionDays": 30,
      "purgeEnabled": true
    },
    "stuckThresholdMinutes": 30
  },
  "nodes": {
    "staleHeartbeatSeconds": 90,
    "offlineStaleMultiplier": 4,
    "offlineRetentionDays": 30,
    "jobSecretBrokerEnabled": false
  },
  "databaseBackup": {
    "enabled": false,
    "frequency": "daily",
    "dayOfWeek": 0,
    "dayOfMonth": 1,
    "timeOfDay": "02:00",
    "timezone": "UTC",
    "retentionCount": 7,
    "storageProvider": "s3",
    "runStaleMinutes": 120,
    "compressionLevel": 6,
    "restoreRollbackMode": "retain_database",
    "oldDatabaseRetentionHours": 48,
    "nodeOffloadEnabled": false
  },
  "maintenance": {
    "enabled": false,
    "message": "This service is temporarily unavailable for scheduled maintenance. Please try again shortly.",
    "allowAdmins": true,
    "startedAt": null,
    "startedById": null
  },
  "transcription": {
    "enabled": false,
    "provider": null,
    "providers": { "assemblyai": { "region": "us", "speechModel": "universal-3-5-pro, universal-2" } },
    "audioDelivery": "presigned_url",
    "presignedUrlTtlMinutes": 360,
    "deleteRemoteAfterIngest": true,
    "defaultLanguage": null,
    "transcodeNodeOffloadEnabled": true,
    "abandonedUploadHours": 3,
    "playback": { "bitrateKbps": 64 }
  },
  "ai": {
    "enabled": false,
    "provider": "openai",
    "providers": {
      "openai": { "baseUrl": "https://api.openai.com/v1", "allowedModels": [], "defaultModel": "gpt-5.4-mini" }
    },
    "maxInputTokens": null,
    "maxOutputTokens": null,
    "requestTimeoutMs": 600000,
    "reasoningEffort": "none",
    "maxDocumentBytes": 26214400,
    "taskModels": {},
    "graphEnabled": false
  },
  "updatedAt": "2024-01-01T00:00:00.000Z",
  "updatedBy": {
    "id": "uuid",
    "email": "admin@example.com"
  },
  "version": 1
}
```

**Fields:**
| Field | Type | Description |
|-------|------|-------------|
| `security.jwtAccessTtlMinutes` | number | **Read-only.** JWT access token TTL in minutes, read from the `JWT_ACCESS_TTL_MINUTES` deploy-time environment variable — not stored settings, and not writable through this API |
| `security.refreshTtlDays` | number | **Read-only.** Refresh token TTL in days, read from the `JWT_REFRESH_TTL_DAYS` deploy-time environment variable — not stored settings, and not writable through this API |
| `notifications.browserEnabled` | boolean | Whether browser notifications are enabled deployment-wide. **Enforced** (issue #226): when `false`, the `browser` channel is dropped from `GET /notifications/events`'s advertised channels, from the dispatcher's channel resolution, and from delivery — the SSE stream's `toast` field is set to `false`. Mandatory events (e.g. `security.role_changed`) are the one exception: their channel list is never filtered and the `notifications` row is always written; only the browser toast is suppressed for them |
| `notifications.disabledEvents` | string[] | Notification event keys (e.g. `security.role_changed`, from the notification event registry) suppressed deployment-wide, regardless of per-user preference. Max 100 entries on the wire (each key lowercase, at most 64 characters). **Enforced** (issue #226) the same way as `browserEnabled` above — including the same mandatory-event exception |
| `notifications.channels` | object | Optional per-channel switches, `{ "<channel>": { "enabled": boolean } }`, added by the platform declaration. Absent unless an administrator sets one |
| `jobs.history.retentionDays` / `jobs.history.purgeEnabled` | number / boolean | How long completed job history is kept, and whether the purge cron runs at all |
| `jobs.stuckThresholdMinutes` | number | How long a claimed job may go without progress before the lease reaper treats it as abandoned |
| `nodes.staleHeartbeatSeconds` / `nodes.offlineStaleMultiplier` / `nodes.offlineRetentionDays` | number | Worker-node fleet health thresholds — see `docs/specs/worker-nodes.md` |
| `nodes.jobSecretBrokerEnabled` | boolean | Whether a worker node may be issued short-lived, job-scoped database credentials at all (epic #345). Default off |
| `databaseBackup.*` | — | Backup schedule and retention policy — see `GET /admin/db-backup/config` and `docs/specs/database-backup.md`. The platform declaration is wider than the app's old one: `frequency` also accepts `cron`, and `cron` and `retention` (`count`, `maxAgeDays`) exist. `storageProvider` keeps the app's default `s3` (the platform's is empty). **Known behaviour change, closed by #467:** `PUT /admin/db-backup/config` now also accepts `frequency: "cron"`, without the minimum-interval validation the other frequencies get |
| `transcription.*` | — | Speech-to-text policy. Registered by the app (`kvox/transcription/transcription.system-settings.ts`); see `GET /transcription-settings` and `docs/specs/transcription.md`. Carries no API key |
| `ai.*` | — | AI policy. The platform AI slice's namespace, extended by the app (`platform/ai/ai-settings.extension.ts`); see `GET /ai-tasks/settings`, the platform `/api/admin/ai/*` routes and `docs/specs/notes.md`. Carries no API key |
| `maintenance.*` | — | Maintenance-window state — see `GET /admin/maintenance` and `docs/specs/maintenance-mode.md` |
| `updatedAt` | string | ISO 8601 timestamp of last update |
| `updatedBy` | object | User who last updated settings |
| `version` | number | Version number for optimistic concurrency control |

`GET /notifications/config` exposes just the `browserEnabled` half of this
policy, plus the Web Push half added by #229/#230/#355 —
`{ browserEnabled, pushEnabled, vapidPublicKey }` — to any authenticated
user, with no `system_settings:read` requirement, since a non-admin (e.g. a
viewer) cannot call `GET /system-settings` directly but still needs to know
whether notifications are enabled deployment-wide. `pushEnabled` reflects
whether an active VAPID key pair is currently configured (admin UI only
since #470, there is no environment fallback — see `docs/runbooks/vapid-keys.md`), and
`vapidPublicKey` carries that key pair's public half when one is active, so
the web client can pass it to `pushManager.subscribe()` (issue #365; see
`docs/specs/browser-notifications.md` Section 12). Both are `false`/`null`
only when no VAPID configuration is active, not unconditionally.
`disabledEvents` is deliberately not exposed here — per-event suppression
travels with each event as the stream's `toast` flag instead.

The notification stream (`GET /notifications/stream`, SSE) sends each new
inbox row as a `notification` frame carrying two server-computed booleans:
`toast` (whether the page may raise an OS toast, from the browser-channel
policy) and `pushed` (issue #451: `true` when the dispatch's final resolved
channel list includes `push`, meaning a Web Push will be attempted; it does not
prove delivery or that this browser is subscribed, and a missing field reads
as `false`). The page uses `pushed` to skip its own OS toast for a
backgrounded tab when an active push subscription will show it; see
[`docs/specs/browser-notifications.md`](specs/browser-notifications.md)
Section 7.

---

#### PUT /system-settings
**Requires:** `system_settings:write` permission (Admin only)

Replace all system settings.

**Request Body:**
```json
{
  "notifications": {
    "browserEnabled": true,
    "disabledEvents": []
  }
}
```

`security` is not part of the request body — it is a read-only, server-derived
block (see the GET fields table above). Sending it is not an error; the global
`ZodValidationPipe` silently strips unknown keys, so it has no effect.
`notifications` IS required in the PUT body — omitting it returns
**400 VALIDATION_ERROR** rather than resetting it, because the value that
would be reset is an operator's decision to turn a delivery channel off for
everyone. Every other namespace (`jobs`, `nodes`, `databaseBackup`,
`maintenance`, `transcription`, `ai`) is optional in the PUT body: omitting one
leaves it at its stored value rather than resetting it to the default (the
platform's `SystemSettingsService.replaceSettings`). A stored key no registered
namespace declares is preserved on a write, never dropped.

**Response:**
```json
{
  "security": {
    "jwtAccessTtlMinutes": 15,
    "refreshTtlDays": 14
  },
  "notifications": {
    "browserEnabled": true,
    "disabledEvents": []
  },
  "jobs": {
    "history": {
      "retentionDays": 30,
      "purgeEnabled": true
    },
    "stuckThresholdMinutes": 30
  },
  "nodes": {
    "staleHeartbeatSeconds": 90,
    "offlineStaleMultiplier": 4,
    "offlineRetentionDays": 30,
    "jobSecretBrokerEnabled": false
  },
  "databaseBackup": {
    "enabled": false,
    "frequency": "daily",
    "dayOfWeek": 0,
    "dayOfMonth": 1,
    "timeOfDay": "02:00",
    "timezone": "UTC",
    "retentionCount": 7,
    "storageProvider": "s3",
    "runStaleMinutes": 120,
    "compressionLevel": 6,
    "restoreRollbackMode": "retain_database",
    "oldDatabaseRetentionHours": 48,
    "nodeOffloadEnabled": false
  },
  "maintenance": {
    "enabled": false,
    "message": "This service is temporarily unavailable for scheduled maintenance. Please try again shortly.",
    "allowAdmins": true,
    "startedAt": null,
    "startedById": null
  },
  "updatedAt": "2024-01-01T12:00:00.000Z",
  "updatedBy": {
    "id": "uuid",
    "email": "admin@example.com"
  },
  "version": 2
}
```

---

#### PATCH /system-settings
**Requires:** `system_settings:write` permission (Admin only)

Partially update system settings.

**Request Body:**
```json
{
  "jobs": {
    "stuckThresholdMinutes": 45
  }
}
```

Or, to suppress one notification event without touching anything else:
```json
{
  "notifications": {
    "disabledEvents": ["security.role_changed"]
  }
}
```

Every namespace (`notifications`, `jobs`, `nodes`, `databaseBackup`,
`maintenance`, `transcription`, `ai`) is optional in PATCH, and merges field by
field through that namespace's own declared `merge` — sending one field of one
namespace leaves every other field, in every other namespace, at its stored
value (a `PATCH` to `transcription` leaves `ai` and the rest unchanged). `notifications.disabledEvents`, when sent, REPLACES the
stored array wholesale rather than merging entries; send `disabledEvents: []`
to lift every suppression.

**Request Headers (Optional):**
```
If-Match: 1
```

**Response:**
```json
{
  "security": {
    "jwtAccessTtlMinutes": 15,
    "refreshTtlDays": 14
  },
  "notifications": {
    "browserEnabled": true,
    "disabledEvents": []
  },
  "jobs": {
    "history": {
      "retentionDays": 30,
      "purgeEnabled": true
    },
    "stuckThresholdMinutes": 45
  },
  "nodes": {
    "staleHeartbeatSeconds": 90,
    "offlineStaleMultiplier": 4,
    "offlineRetentionDays": 30,
    "jobSecretBrokerEnabled": false
  },
  "databaseBackup": {
    "enabled": false,
    "frequency": "daily",
    "dayOfWeek": 0,
    "dayOfMonth": 1,
    "timeOfDay": "02:00",
    "timezone": "UTC",
    "retentionCount": 7,
    "storageProvider": "s3",
    "runStaleMinutes": 120,
    "compressionLevel": 6,
    "restoreRollbackMode": "retain_database",
    "oldDatabaseRetentionHours": 48,
    "nodeOffloadEnabled": false
  },
  "maintenance": {
    "enabled": false,
    "message": "This service is temporarily unavailable for scheduled maintenance. Please try again shortly.",
    "allowAdmins": true,
    "startedAt": null,
    "startedById": null
  },
  "updatedAt": "2024-01-01T12:00:00.000Z",
  "updatedBy": {
    "id": "uuid",
    "email": "admin@example.com"
  },
  "version": 2
}
```

**Optimistic Concurrency Control:**
- Include `If-Match: <version>` header to ensure settings haven't been modified by another request
- Returns **409 Conflict** if version mismatch detected
- Prevents lost updates when multiple admins modify settings concurrently

---

#### GET /org-settings
**Requires:** `org_settings:read` permission

Per-organization overrides of the namespaces the platform lets an organization override. Mounted by the platform settings slice (`orgLayer: 'auto'`) but **unused in single-organization mode**: the `org_settings` table stays empty and no the app screen calls it.

**Response:** `data` is `{ orgId, value, effective, version, namespaces, updatedAt }`: the stored overrides, the system value merged with them per namespace, the row version for `If-Match` (`0` while the organization has no row), and a descriptor of every org-overridable namespace (`key`, `description`, `merge` of `override` or `tighten`, `writable`, `fields[]`). A namespace whose own read permission the caller lacks is omitted.

---

#### PATCH /org-settings
**Requires:** `org_settings:write` permission

Partially update the active organization's overrides. Optional `If-Match: <version>` (`0` matches a missing row). Each namespace branch is validated against that namespace's org schema; `null` clears a namespace, or a field inside one, so the system value applies again. A namespace that is unknown or cannot be overridden per organization is **400**; one whose write permission the caller lacks is **403**; a stale `If-Match` is **409**. There is no `PUT`.

---

### Storage Objects

The storage system provides file upload and management capabilities with support for large files (GB scale) through resumable multipart uploads.

> **Implementation.** `/api/storage/objects`, `GET /api/storage/status`, `/api/admin/storage-config` and the profile-image routes are served by the platform storage slice (`@marinoscar/platform-api/storage`, mounted in `apps/api/src/platform/storage/storage.config.ts`); this repository holds no controller for them. The object store is **runtime-configured** (provider, bucket, region, endpoint and keys at `/admin/settings/storage`; runbook: [`runbooks/storage-configuration.md`](runbooks/storage-configuration.md)), and every route below that touches the bucket answers **503** until a configuration is saved. The application adds three routes of its own, marked **(application route)** below: `POST` and `GET /api/storage/objects/:id/upload/parts` (`apps/api/src/kvox-objects/kvox-multipart.controller.ts`) and `GET /api/kvox/files` (`kvox-files.controller.ts`). It also vetoes the generic `DELETE` for objects other modules own (`managed-delete.hook.ts`). The deliberate differences from the platform slice are listed in [`platform-adoption/local-exceptions.md`](platform-adoption/local-exceptions.md).

**Which object a route sees.** Objects owned by the transcripts, notes or graph modules (a transcript's source audio and exports, a note's source document and exports, a graph export or import) are recorded in the `kvox_object_ownership` side table. They are excluded from `GET /api/kvox/files` and refuse the generic `DELETE` with a 409. Every other route works on them as on any object, for the owner.

**Object storage errors.** While no configuration is saved (or it is incomplete) a storage call answers **503** with `details.reason: "storage_not_configured"`, `details.missing` naming the empty fields and `details.remedy` naming `/admin/settings/storage`.

#### Initialize Resumable Upload

`POST /api/storage/objects/upload/init`

**Requires** `storage:write` - Initialize a multipart upload for large files. Returns presigned URLs for direct-to-bucket uploads.

**Request Body:**
```json
{
  "name": "document.pdf",
  "size": 104857600,
  "mimeType": "application/pdf"
}
```

All three fields are required. This is the platform's route and it does not infer a content type: a browser reports an empty string for `.amr`, and `application/octet-stream` or nothing for `.m4a` on several Android builds, and that value is checked as sent. The transcript upload (`POST /api/transcripts`, see `### Transcripts`) is different: it resolves the type from the file extension (`.m4a .mp3 .wav .flac .ogg .opus .aac .amr .webm .wma .mp4 .m4b .3gp .aiff .aif .caf .wv`) before storing it. A client of this generic route should resolve the type itself.

**Response:**
```json
{
  "data": {
    "objectId": "uuid",
    "uploadId": "provider-upload-id",
    "partSize": 10485760,
    "totalParts": 10,
    "presignedUrls": [
      { "partNumber": 1, "url": "https://..." },
      { "partNumber": 2, "url": "https://..." }
    ]
  }
}
```

**`partSize` is one deployment-wide number.** It is `STORAGE_PART_SIZE` (default 10 MiB, minimum 5 MiB) for every upload; it is no longer raised per upload for a large file and no longer stored on the object. `totalParts` is `ceil(size / partSize)`. Slice the file with exactly the `partSize` returned here, and keep using that number for the life of the upload. **The operator rule:** `STORAGE_PART_SIZE` must never be changed while uploads are in flight (a resumed upload would renumber its parts), and `partSize x 10,000` must be at least the largest file accepted (about 97.6 GiB at the default). See [`runbooks/storage-configuration.md`](runbooks/storage-configuration.md) section 5.

**`presignedUrls` is the first batch, not the whole upload.** At most ten URLs come back, as a fast path for a small file. Ask `POST /api/storage/objects/:id/upload/parts` for the rest, in batches, as you go: signed URLs expire (`SIGNED_URL_EXPIRY`, one hour by default) and a multi-GB upload outlives its own first batch. A client that never asks silently fails any file over ten parts.

The object key is `uploads/<organization id>/<timestamp>/<uuid><ext>`.

**Error Cases:**
- 400 Bad Request - The file needs more than 10,000 parts at the configured part size
- 413 Payload Too Large - File exceeds `MAX_FILE_SIZE`; the message names the actual limit and the actual size
- 415 Unsupported Media Type - Content type is not in `ALLOWED_MIME_TYPES` (default `image/*,application/pdf,video/*,audio/*`); the message names the type that was rejected
- 503 Service Unavailable - Object storage is not configured

  ⚠ **For transcripts this list is a second gate, not the policy.** `POST /api/transcripts` (issue #79) does **not** route its own content-type check through `ALLOWED_MIME_TYPES`: it enforces its own, fixed `audio/*,video/*` list regardless of what an operator has configured here, for the reason given under `### Transcripts` below. The platform's init then applies this list as well, so a list without `audio/*` and `video/*` makes the transcript upload answer 415 (which does name this setting); a 400 from the application's own check never does.

---

#### Sign More Upload Part URLs (application route)

`POST /api/storage/objects/:id/upload/parts`

**Requires** `storage:write` - Issue signed `PUT` URLs for a further batch of parts of an in-progress upload. The platform has no equivalent: its init presigns only the first ten parts.

**Request Body:**
```json
{
  "partNumbers": [11, 12, 13]
}
```

`partNumbers` holds 1 to **100** distinct integers. Each must be in `1..totalParts` for this upload, where `totalParts` is derived from the object's size and the current deployment-wide part size.

**Response:** HTTP 200
```json
{
  "data": [
    { "partNumber": 11, "url": "https://..." },
    { "partNumber": 12, "url": "https://..." },
    { "partNumber": 13, "url": "https://..." }
  ]
}
```

There is no `expiresAt`: the URLs inherit the signed-URL lifetime (`SIGNED_URL_EXPIRY`), so ask for a fresh batch well inside it.

**Error Cases:**
- 400 Bad Request - More than 100 part numbers, a duplicate, a part number outside `1..totalParts`, or an upload that is no longer `pending`/`uploading`
- 404 Not Found - Upload not found **or not yours**. Never 403: the response does not reveal whether another user's object exists
- 503 Service Unavailable - Object storage is not configured

---

#### List Uploaded Parts (application route)

`GET /api/storage/objects/:id/upload/parts`

**Requires** `storage:write` - Read the parts the storage provider is actually holding for an in-progress upload (S3 `ListParts`), ascending by part number. This is what a resuming client asks, and what a browser passes to complete: a browser cannot read the `ETag` of a cross-origin `PUT` response unless the bucket exposes it, and the web client deliberately never does.

**Response:**
```json
{
  "data": [
    { "partNumber": 1, "etag": "\"9b2cf535f27731c974343645a3985328\"", "size": 10485760 },
    { "partNumber": 2, "etag": "\"6f5902ac237024bdd0c176cb93063dc4\"", "size": 10485760 },
    { "partNumber": 4, "etag": "\"0c78aef83f66abc1fa1e8477f296d394\"", "size": 10485760 }
  ]
}
```

The gaps are exactly the parts a resuming client must re-upload. Listing needs `s3:ListMultipartUploadParts` on the credential.

**Error Cases:**
- 400 Bad Request - The upload is no longer `pending`/`uploading`
- 404 Not Found - Upload not found or not yours
- 501 Not Implemented - `details.reason: "list_parts_unsupported"`: the active storage driver is not in the S3 family
- 502 Bad Gateway - The storage provider could not answer. The body carries no provider text, keys or secrets
- 503 Service Unavailable - Object storage is not configured

---

#### Get Upload Status

`GET /api/storage/objects/:id/upload/status`

**Requires** `storage:write` - Check progress of an in-progress upload.

**Response:**
```json
{
  "data": {
    "objectId": "uuid",
    "status": "uploading",
    "uploadedParts": [1, 2, 4],
    "totalParts": 10,
    "uploadedBytes": "31457280",
    "totalBytes": "104857600"
  }
}
```

⚠ **This is the platform's route and it answers from this application's own records**, not from the bucket. `uploadedParts` is the list of parts recorded in the database, and the platform records them only when the upload is **completed**, so it is empty while parts are still being uploaded. `totalParts` is recomputed from the **current** part size, and there is no `partSize` field. A resuming client must therefore take the part list from `GET /api/storage/objects/:id/upload/parts` above, which is authoritative, and the part size from the value `upload/init` returned.

`uploadedBytes` and `totalBytes` are **strings**; a byte count at this scale loses precision as a JSON number.

**Error Cases:**
- 403 Forbidden - Caller does not own the upload
- 404 Not Found - Upload not found

---

#### Complete Upload

`POST /api/storage/objects/:id/upload/complete`

**Requires** `storage:write` - Finalize a multipart upload after all parts are uploaded.

**Request Body:**
```json
{
  "parts": [
    { "partNumber": 1, "eTag": "\"etag1\"" },
    { "partNumber": 2, "eTag": "\"etag2\"" }
  ]
}
```

`parts` is **required** and must hold at least one entry (the platform's contract). A browser builds it from `GET /api/storage/objects/:id/upload/parts`, mapping each `etag` to `eTag`, rather than from response headers it cannot read; an omitted or empty list is rejected with 400. Before this change `parts` was optional and the server listed the parts itself.

**Response:** the object (`status` is `processing`, then `ready` or `failed` once the object processors have run)
```json
{
  "data": {
    "id": "uuid",
    "name": "document.pdf",
    "size": "104857600",
    "mimeType": "application/pdf",
    "status": "processing",
    "metadata": null,
    "createdAt": "2024-01-01T00:00:00.000Z",
    "updatedAt": "2024-01-01T00:00:00.000Z"
  }
}
```

Completing queues the `storage.object.process` job, which runs the registered object processors against the object. The one this application registers (`kvox.ports.uploaded`, the object-store port's processor) hands the event to the handlers the domain slices subscribed; the transcripts slice's upload hook starts the transcription pipeline for a transcript's source audio and does nothing for any other object. A job is queued only for an audio or video file. There is no `storage.object.uploaded` event and no listener to attach any more: add an `ObjectProcessor` instead.

---

#### Abort Upload

`DELETE /api/storage/objects/:id/upload/abort`

**Requires** `storage:write` - Cancel an in-progress upload and clean up resources: the multipart upload is aborted at the provider, which frees its uploaded parts. For a plain upload the row is deleted.

**Response:** HTTP 204 No Content

**Error Cases:**
- 400 Bad Request - The object has no multipart upload to abort
- 403 Forbidden - Caller does not own the upload
- 404 Not Found - Upload not found
- 503 Service Unavailable - Only for a managed object: the ownership lookup or the in-process forward failed (see below)

**Managed objects (application behaviour).** A transcript's source audio, a note's source document and a graph import are referenced by their owner with a `Restrict` foreign key, so the platform's abort, which deletes the row, cannot run on them. The same Fastify `onRequest` hook that vetoes the generic `DELETE` (`managed-delete.hook.ts`) looks the object up in `kvox_object_ownership` and, when it is managed, forwards this request in-process to an application route, `DELETE /api/storage/objects/:id/upload/abort-managed` (`storage:write`, 204). That route aborts the multipart upload, **keeps the `storage_objects` row** with status `failed` and no upload id, and, for a transcripts-owned object, marks the transcript `failed` with `failure_reason: "upload_aborted"` where its status is still `uploading`. The client keeps calling `/upload/abort`; the `-managed` route is an implementation detail and is not meant to be called directly. An unmanaged object passes through to the platform handler unchanged. An anonymous request also passes through, so the platform answers 401. A failed lookup or forward answers 503.

**Transcripts, other paths.** An upload abandoned past `transcription.abandonedUploadHours`, or reclaimed by the platform's 72-hour stale-upload sweep, emits no event. `transcripts.housekeeping`, which runs every **10 minutes**, finds `uploading` transcripts whose source object is `failed`, gone or stale and marks them `failed` with `failure_reason: "upload_aborted"` (at most 500 per run), and purges the failed row on a later cycle. A user's own cancel is reflected at once by the route above; these other paths take **up to one housekeeping cycle**.

---

#### Simple Upload

`POST /api/storage/objects`

**Requires** `storage:write` - Direct upload for small files using multipart/form-data. The ceiling is the smaller of 100 MB and `MAX_FILE_SIZE`.

**Request:**
- Content-Type: `multipart/form-data`
- Body: File attached as form data with key `file`

**Response:**
```json
{
  "data": {
    "id": "uuid",
    "name": "document.pdf",
    "size": "0",
    "mimeType": "application/pdf",
    "status": "ready",
    "metadata": null,
    "createdAt": "2024-01-01T00:00:00.000Z",
    "updatedAt": "2024-01-01T00:00:00.000Z"
  }
}
```

`size` is `"0"` in this response: the byte count of a streamed body is not known until it has been consumed, so the final size is set when processing settles. `status` is `ready`, or `processing` while an object processor still has work to do.

**Error Cases:**
- 413 Payload Too Large - File exceeds the simple-upload limit
- 415 Unsupported Media Type - Content type is not in `ALLOWED_MIME_TYPES`

---

#### List Files (application route)

`GET /api/kvox/files`

**Requires** `storage:read` - The caller's plain uploads, with objects owned by another module excluded: a transcript's source audio, a note's source document, a graph export. **This is the list every client of this application uses** (the web Files view calls it). It takes the platform list's query, returns the platform list's body and item shape, and adds one filter: `id NOT IN (SELECT object_id FROM kvox_object_ownership)`.

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `page` | number | 1 | Page number |
| `pageSize` | number | 20 | Items per page (max 100) |
| `status` | enum | - | Filter by status: `pending`, `uploading`, `processing`, `ready`, `failed` |
| `sortBy` | enum | `createdAt` | Sort field: `createdAt`, `name`, `size` |
| `sortOrder` | enum | `desc` | Sort order: `asc`, `desc` |

**Response:**
```json
{
  "data": {
    "items": [
      {
        "id": "uuid",
        "name": "document.pdf",
        "size": "104857600",
        "mimeType": "application/pdf",
        "status": "ready",
        "metadata": null,
        "createdAt": "2024-01-01T00:00:00.000Z",
        "updatedAt": "2024-01-01T00:00:00.000Z"
      }
    ],
    "meta": {
      "page": 1,
      "pageSize": 20,
      "totalItems": 50,
      "totalPages": 3
    }
  }
}
```

`size` is a string (a byte count at this scale loses precision as a JSON number).

---

#### List Objects (platform route)

`GET /api/storage/objects`

**Requires** `storage:read` - The platform's list of the caller's objects, same query parameters and response body as `GET /api/kvox/files` above.

⚠ **It does not hide managed objects.** A transcript's source audio, a note's source document and a graph export are uploaded in the caller's name, so this route lists them. That discloses only the caller's **own** objects, and a delete through it is refused (see below), so it is documented rather than closed. Use `GET /api/kvox/files` for anything a person looks at.

---

#### Get Object

`GET /api/storage/objects/:id`

**Requires** `storage:read` - Get storage object metadata.

**Response:**
```json
{
  "data": {
    "id": "uuid",
    "name": "document.pdf",
    "size": "104857600",
    "mimeType": "application/pdf",
    "status": "ready",
    "metadata": {
      "customField": "value"
    },
    "createdAt": "2024-01-01T00:00:00.000Z",
    "updatedAt": "2024-01-01T00:00:00.000Z"
  }
}
```

---

#### Get Download URL

`GET /api/storage/objects/:id/download`

**Requires** `storage:read` - Get a signed download URL for the object.

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `expiresIn` | number | 3600 | URL expiration in seconds |

**Response:**
```json
{
  "data": {
    "url": "https://s3.amazonaws.com/...",
    "expiresAt": "2024-01-01T01:00:00.000Z"
  }
}
```

---

#### Delete Object

`DELETE /api/storage/objects/:id`

**Requires** `storage:write` - Delete a storage object from the bucket and the database. The owner may always delete their own object; a caller who also holds `storage:delete_any` may delete another user's, except another user's profile image.

This route deletes the object and its row. It does **not** abort an unfinished multipart upload: cancel one with `DELETE /api/storage/objects/:id/upload/abort`, or leave it to the stale-upload sweep.

**Response:** HTTP 204 No Content

**Error Cases:**
- 404 Not Found - Object not found
- 403 Forbidden - User does not own object (non-admin), or it is another user's profile image
- **409 Conflict** - The object is managed by another module and must be deleted through that module:
  ```json
  {
    "statusCode": 409,
    "code": "CONFLICT",
    "message": "This object is managed by transcripts and cannot be deleted directly.",
    "timestamp": "2024-01-01T00:00:00.000Z",
    "path": "/api/storage/objects/<id>",
    "details": { "reason": "managed_by_module", "module": "transcripts" }
  }
  ```
  `module` is `transcripts`, `notes` or `graph`. This is 409 and not 403 on purpose: the caller genuinely owns the bytes, and the refusal is about the object's state, since something else depends on it. The veto is an application hook that runs before the platform handler (one indexed read of `kvox_object_ownership`, no call to the provider); an unauthenticated request is passed through so the platform answers 401, and if the ownership read itself fails the delete is refused with 503 rather than let through. Reading, downloading and editing the metadata of a managed object all remain available to its owner.

---

#### Update Metadata

`PATCH /api/storage/objects/:id/metadata`

**Requires** `storage:write` - Update custom metadata for an object.

**Request Body:**
```json
{
  "metadata": {
    "customField": "value",
    "tags": ["document", "important"]
  }
}
```

**Response:**
```json
{
  "data": {
    "id": "uuid",
    "name": "document.pdf",
    "metadata": {
      "customField": "value",
      "tags": ["document", "important"]
    },
    "updatedAt": "2024-01-01T12:00:00.000Z"
  }
}
```

---

#### Storage Status and Configuration

`GET /api/storage/status` (`storage:read`) reports whether object storage is configured, without exposing the configuration.

`/api/admin/storage-config` (`storage_config:read` / `storage_config:write`, admin only) is the page behind `/admin/settings/storage`:

| Route | Purpose |
|---|---|
| `GET /api/admin/storage-config` | The active provider, its settings, the masked secret status and the registered drivers. The secret access key is never returned. |
| `PUT /api/admin/storage-config` | Save the provider, its settings and, optionally, a new secret (blank keeps the stored one). Optional `If-Match: <version>` (`0` for "nothing stored yet"); a stale version is 409. Repointing a deployment that still holds objects or backups at a different bucket, endpoint or provider is 409 until the body carries the typed switch confirmation. It acknowledges the stranded objects, it does not copy them. |
| `POST /api/admin/storage-config/test` | Run four checks against the submitted configuration (credentials, bucket, write/read/delete round trip, presigned URL) without saving it. |
| `POST /api/admin/storage-config/bucket` | Create and harden the submitted bucket, or return the equivalent commands when the credential lacks the permission. |

The configuration is held in the `storage` system-settings namespace plus the credential store; see [`runbooks/storage-configuration.md`](runbooks/storage-configuration.md).

---

### Personal Access Tokens

Long-lived, user-created bearer tokens (`pat_…`) for non-browser clients such as the CLI or CI. Served by the platform identity slice (`/api/pat`). Four routes, all `@Auth()` with **no permission string** — deliberately: the resource is the caller's own token, scoped by `userId` in the query itself, the same ownership-scoped posture `/api/user-settings` and `/api/user-data` take. A PAT presents as `Authorization: Bearer pat_…` and carries the permissions of the user who minted it. Only a SHA-256 hash of the token is stored.

#### POST /pat
Create a new personal access token.

**Request Body:**
```json
{ "name": "ci-deploy", "durationValue": 90, "durationUnit": "days" }
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | string | Yes | 1–100 characters (trimmed) |
| `durationValue` | integer | Yes | 1–999 |
| `durationUnit` | `minutes` \| `days` \| `months` | Yes | Unit for `durationValue`; `expiresAt` is computed from them at creation |
| `orgId` | uuid | No | Organization to bind the token to; defaults to the caller's. A value the caller is not an active member of is a 400 |

**Response:** HTTP 201. The raw token is **shown exactly once** — store it securely; it cannot be retrieved again.
```json
{
  "data": {
    "token": "pat_XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
    "id": "uuid",
    "name": "ci-deploy",
    "tokenPrefix": "pat_1a2b",
    "expiresAt": "2024-04-01T00:00:00.000Z",
    "createdAt": "2024-01-01T00:00:00.000Z",
    "orgId": "uuid"
  }
}
```

#### GET /pat
List the current user's tokens, across every organization. The raw token is never returned — only `tokenPrefix` for identification.

**Response:** an array of `{ id, name, tokenPrefix, durationValue, durationUnit, expiresAt, lastUsedAt (null if never used), createdAt, revokedAt (null if active), orgId }`. The list is not filtered: a revoked or expired token stays until the `auth.token.cleanup` job deletes it (expired, or revoked more than 30 days ago).

#### DELETE /pat/:id
Revoke a token. Revoking sets `revokedAt`; the row is not removed, so the token stays in `GET /pat` until it is deleted with `DELETE /pat/:id/permanent` or purged by the cleanup job.

**Response:** HTTP 204 No Content.

**Error Cases:**
- 404 Not Found - Token not found, not yours, or already revoked

#### DELETE /pat/:id/permanent
Permanently delete one of the caller's own tokens that is already revoked or expired. Same `@Auth()` as revoke: a session or PAT credential works, an OAuth access token is refused. The `pat:deleted` audit event (meta: `name`, `orgId`, `reason` = `revoked` | `expired`) is written in the same transaction as the delete.

**Path parameter:** `id` (UUID; a non-UUID is a 400).

**Response:** HTTP 204 No Content.

**Error Cases:**
- 404 Not Found - Token does not exist or belongs to another user
- 409 Conflict - Token is still active (not revoked, not expired): "Revoke the token before deleting it"

---

### Jobs (Background Queue)

> **Implementation.** These routes are served by `@marinoscar/platform-api/jobs` (`JobsModule.forRoot`, mounted in `apps/api/src/platform/jobs/jobs.config.ts`); this repository holds no controller for them. Rows carry `orgId` (null for housekeeping and system jobs). The Admin Jobs and Job Insights pages are the platform's.

**All routes require Admin role, split `jobs:read` (the four reads below) / `jobs:write` (the four writes)** — see [`docs/specs/job-queue.md`](specs/job-queue.md) for the queue's design (the atomic `FOR UPDATE SKIP LOCKED` claim, retry/rate-limit budgets, the lease reaper) and rejected alternatives; this section documents only the request/response contract.

Every literal route below (`stats`, `insights`, `insights/reset-history`, `retry-failed`, `reset-stuck`) is matched before `:id` — Nest matches in declaration order, and reordering would make e.g. `POST /admin/jobs/reset-stuck` a 400 malformed-UUID error instead of running the sweep.

#### GET /admin/jobs/stats
Queue summary: totals, a per-status and per-type breakdown, how many pending jobs are in backoff, and how many running jobs the lease reaper would reclaim right now. Cached in-process for ~2 seconds.

**Response:**
```json
{
  "data": {
    "total": 1024,
    "byStatus": { "pending": 12, "running": 3, "succeeded": 990, "failed": 19 },
    "byType": [
      { "type": "media.audio.transcode", "label": "Audio transcode", "total": 500, "byStatus": { "pending": 2, "running": 1, "succeeded": 490, "failed": 7 } }
    ],
    "scheduled": 4,
    "stuckRunning": 0,
    "stuckThresholdMinutes": 30,
    "generatedAt": "2024-01-01T00:00:00.000Z"
  }
}
```

**Note:** `byStatus` keys are always present, zero included — "no failures" and "the key is missing" are the same thing on the wire. `stuckRunning` is counted with the reaper's own predicate against `stuckThresholdMinutes`, so this number and what `reset-stuck` would touch can never disagree.

---

#### GET /admin/jobs/insights?windowDays=
Throughput and completion estimates the summary cannot answer: duration percentiles over a bounded window (default 7 days, max 90), a per-type ETA, and all-time totals merged from `job_stats_rollup`. Computed on demand from pure `SELECT`s — no snapshot table, no background refresh.

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `windowDays` | number | 7 | 1–90. Rejected with 400 if out of range, not silently clamped. |

**Response (abridged):**
```json
{
  "data": {
    "windowDays": 7,
    "generatedAt": "2024-01-01T00:00:00.000Z",
    "concurrency": 2,
    "live": { "total": 15, "byStatus": { "...": "..." }, "byType": ["..."], "scheduled": 4, "rateLimited": 0, "retried": 1 },
    "history": {
      "windowStart": "2023-12-25T00:00:00.000Z",
      "throughputSince": "2023-12-31T23:00:00.000Z",
      "overall": { "samples": 490, "avgMs": 820, "p50Ms": 700, "p95Ms": 2100, "throughputPerMin": 3.2 },
      "byType": ["..."]
    },
    "eta": [
      { "type": "media.audio.transcode", "label": "Audio transcode", "pending": 2, "running": 1, "remaining": 3, "avgMs": 820, "basis": "live", "estimatedMs": 1230 }
    ],
    "lifetime": [
      { "type": "media.audio.transcode", "label": "Audio transcode", "succeeded": 5400, "failed": 22, "total": 5422, "avgMs": 810, "durationSamples": 5400 }
    ]
  }
}
```

**Note:** `avgMs`/`p50Ms`/`p95Ms` are `null`, never `0`, when a type has no succeeded jobs in the window — `0` would be multiplied into an ETA and turn "no data" into "already done". `basis` says where an ETA's average came from: `live` (this type's own history), `partial` (the overall average, borrowed), or `none` (a shipped constant placeholder). `lifetime` has counts and averages only — percentiles cannot be reconstructed from purged rows.

**Error Cases:**
- 400 Bad Request - `windowDays` out of range

---

#### POST /admin/jobs/insights/reset-history
Deletes every `job_stats_rollup` row (one per job type) and returns how many were removed. Live job rows are untouched — no job is deleted or changes state. On the write side despite touching no job, because a corrupted or fictional rollup is otherwise unrecoverable: the rows that would disprove it were already purged.

**Response:**
```json
{ "data": { "reset": 4 } }
```

---

#### POST /admin/jobs/retry-failed
Moves failed jobs back to `pending` with attempt and rate-limit budgets reset. Idempotent, capped at 500 rows per call.

**Request Body:**
```json
{ "type": "media.audio.transcode" }
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `type` | string | No | Restrict the sweep to one job type. Omitted retries every failed job. |

**Response:**
```json
{ "data": { "retried": 42, "skipped": 3, "remaining": 0 } }
```

**Note:** `skipped` counts jobs whose deduplication key is already held by a pending/running job — the work it describes is already queued.

---

#### POST /admin/jobs/reset-stuck
Runs the lease reaper on demand: running jobs whose claim aged out, or whose lease expired, are requeued; those that have spent their attempt budget are permanently failed.

**Request Body (optional, empty body allowed):**
```json
{ "olderThanMinutes": 45 }
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `olderThanMinutes` | number | No | Overrides the `jobs.stuckThresholdMinutes` system setting for this call only. |

**Response:**
```json
{ "data": { "requeued": 1, "failed": 0, "thresholdMinutes": 30 } }
```

---

#### GET /admin/jobs
List jobs, newest first, filterable and paginated. Payloads are **not** included (unbounded JSONB in a paginated list is the shape that cannot be made safe — see the spec).

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `page` | number | 1 | Page number |
| `pageSize` | number | 20 | Items per page (max 100) |
| `status` | enum | - | `pending`, `running`, `succeeded`, `failed` |
| `type` | string | - | Exact job type |
| `subjectType` / `subjectId` | string | - | What the job is about |
| `scheduled` | `'true'`\|`'false'` | - | `true` selects pending jobs in backoff and **overrides** `status` |
| `processedWithin` | enum | - | Filters on `finishedAt` (falling back to `createdAt`) |

**Response:**
```json
{
  "data": {
    "items": [
      {
        "id": "uuid",
        "type": "media.audio.transcode",
        "typeLabel": "Audio transcode",
        "subjectType": "storage_object",
        "subjectId": "uuid",
        "dedupKey": null,
        "status": "succeeded",
        "reason": "upload",
        "priority": 0,
        "providerKey": null,
        "modelVersion": null,
        "attempts": 1,
        "lastError": null,
        "createdAt": "2024-01-01T00:00:00.000Z",
        "startedAt": "2024-01-01T00:00:01.000Z",
        "finishedAt": "2024-01-01T00:00:02.000Z",
        "scheduledFor": null,
        "rateLimitedAt": null,
        "rateLimitHits": 0,
        "claimedByNodeId": null,
        "leaseExpiresAt": null,
        "executor": "server"
      }
    ],
    "total": 1024,
    "page": 1,
    "pageSize": 20,
    "totalPages": 52
  }
}
```

**Note:** `attempts` counts attempts **started**, charged at claim time — never 0 for a job that has run at least once.

---

#### POST /admin/jobs/:id/retry
Resets one job to `pending` with its attempt count, error, schedule and claim all cleared.

**Parameters:** `id` (UUID)

**Response:** the job, in the shape above.

**Error Cases:**
- 400 Bad Request - The job is `running` and cannot be retried (use `reset-stuck` if its executor is gone)
- 404 Not Found - Job not found
- 409 Conflict - Another pending/running job already holds this job's deduplication key

---

#### DELETE /admin/jobs/:id
Deletes the row.

**Parameters:** `id` (UUID)

**Response:** HTTP 204 No Content

**Error Cases:**
- 400 Bad Request - The job is `running` and cannot be deleted
- 404 Not Found - Job not found

---

### Worker Nodes

> **Implementation.** All three route groups below are served by `@marinoscar/platform-api/nodes` (`NodesModule.forRoot` and `NodeCredentialModule`, mounted in `apps/api/src/platform/jobs/jobs.config.ts`); this repository holds no controller for them. The Admin Worker Nodes page is the platform's.

Distributed execution for node-eligible job types. See [`docs/specs/worker-nodes.md`](specs/worker-nodes.md) for the control/data-plane split, the lease, and why `nodes:*` is a permission pair separate from `jobs:*`. Three route groups, each with a different caller and a different blast radius.

#### `/api/nodes/*` — what a node talks to

**`nodes:read`** for the two GETs, **`nodes:write`** for everything else. Reachable by a `nod_…` node credential (the *only* path prefix that credential family can reach — `JwtAuthGuard`'s allowlist) or by a session/PAT holding `nodes:*`; every route is scoped to the caller's own nodes.

##### POST /nodes/register
Register, or reattach to, this machine's row. Idempotent on `(owner, name)` — registering an existing name refreshes hostname, platform, CLI version, eligible types and concurrency rather than creating a second row. Always **200**, never 201 — `reattached` in the body says which happened, so a client never branches on status code to learn it.

**Request Body:**
```json
{
  "name": "worker-1",
  "hostname": "worker-1.local",
  "platform": "linux-x64",
  "cliVersion": "1.2.0",
  "eligibleTypes": ["media.audio.transcode"],
  "concurrency": 4
}
```

**Response:**
```json
{
  "data": {
    "node": {
      "id": "uuid",
      "name": "worker-1",
      "hostname": "worker-1.local",
      "platform": "linux-x64",
      "cliVersion": "1.2.0",
      "eligibleTypes": ["media.audio.transcode"],
      "concurrency": 4,
      "status": "online",
      "capabilities": null,
      "registeredAt": "2024-01-01T00:00:00.000Z",
      "lastHeartbeatAt": null
    },
    "reattached": false
  }
}
```

---

##### GET /nodes/job-types
Every node-eligible job type (both `nodeResultSchema` and `persistNodeResult` present on the handler), each with its result contract as JSON Schema — generated from the server's own Zod definition, never a hand-copied one.

**Response:**
```json
{ "data": { "types": [{ "type": "media.audio.transcode", "resultSchema": { "type": "object", "...": "..." } }] } }
```

---

##### GET /nodes
List the caller's own nodes. **Response:** `{ "data": [ <node>, ... ] }` — plain array, not paginated.

##### GET /nodes/:id
One node the caller owns. 404 if it does not exist.

##### POST /nodes/:id/deregister
Marks `offline`. Deliberately does **not** requeue jobs the node holds — nothing proves a shutting-down process actually stopped. Held jobs return through the lease reaper once their lease expires.

##### POST /nodes/:id/heartbeat
Liveness, plus an optional live refresh of `capabilities`/`concurrency`/`status` (`online`/`offline` only — `draining`/`disabled` are operator-only and a heartbeat can never clear either).

##### POST /nodes/:id/claim
Claims up to the node's `concurrency` runnable jobs under a server-derived lease, through the same atomic claim the in-process worker uses. Requested `types` are intersected with the node's registered `eligibleTypes` (a node may narrow, never widen). A `draining` node gets an empty list; a `disabled` one gets 403.

**Request Body:**
```json
{ "types": ["media.audio.transcode"], "limit": 4 }
```

**Response:**
```json
{
  "data": {
    "jobs": [
      {
        "job": { "id": "uuid", "type": "media.audio.transcode", "subjectType": "storage_object", "subjectId": "uuid", "priority": 0, "attempts": 1, "startedAt": "2024-01-01T00:00:00.000Z", "leaseExpiresAt": "2024-01-01T00:10:00.000Z" },
        "params": { "objectId": "uuid" }
      }
    ]
  }
}
```

**Note:** An empty `jobs` array is the common, non-error answer. Presigned data-plane URLs are **not** included here — see `download-url`/`upload-url` below; minting them at claim time would spend a short expiry on the wrong clock.

##### POST /nodes/:id/jobs/:jobId/renew
Extends the lease by the server's lease interval. `409` once the lease has already expired.

##### POST /nodes/:id/jobs/:jobId/download-url
Signed **GET** for the job's input object, fetched directly from the storage provider — bytes never pass through this API. `409` on an expired lease; `422` when the job names no resolvable input (permanent — report `failure`, do not retry).

##### POST /nodes/:id/jobs/:jobId/upload-url
Signed **PUT** for one whole object, plus **the key the server chose** — a node-supplied `key` is refused with 400 (a signed PUT is an unconditional overwrite; a node-chosen key is a write primitive over the whole bucket).

##### POST /nodes/:id/jobs/:jobId/secret
Issues the one short-lived, job-scoped credential this job's type declares it needs (epic #345, issue #349) — e.g. the PostgreSQL role `db.backup.run` needs to run `pg_dump`. Bounded by the job's own lease (never a second clock of its own), returned **once**, and revoked when the job settles or by the periodic sweep. Send an empty body — any field is refused with `400`. Re-callable while the lease is live: the same grant is extended, never a second one issued.

**Response:** `material`'s shape is the broker's own business, passed through uninterpreted — discrete fields, deliberately never a single DSN string (a `postgresql://user:pass@host/db` is one accidental log line from a leaked password).
```json
{
  "data": {
    "kind": "postgres.readonly",
    "expiresAt": "2024-01-01T00:10:00.000Z",
    "material": { "driver": "postgresql", "host": "db.internal", "port": 5432, "database": "appdb", "user": "appjob_ab12cd34_x7k2", "password": "...", "sslMode": "require" }
  }
}
```

**Error Cases:**
- 400 Bad Request - The request body carried a field a node may not set (send an empty body)
- 403 Forbidden - This deployment does not issue per-job credentials at all (`nodes.jobSecretBrokerEnabled` is off)
- 404 Not Found - This job's type declares no secret broker (will not change on a retry)
- 409 Conflict - The lease has already expired; drop the work
- 503 Service Unavailable - The broker exists but cannot mint a credential right now, carrying an operator-facing `remedy` in `details` (a database that cannot grant `CREATEROLE` is the ordinary case — see [`docs/runbooks/node-job-secrets.md`](runbooks/node-job-secrets.md))

##### POST /nodes/:id/jobs/:jobId/result
Submits a result, validated against the handler's `nodeResultSchema` and persisted through `persistNodeResult`. `400` on a type mismatch, a non-node-persistable type, or a schema failure; `409` on an expired lease (nothing persisted); `500` if persisting threw (the server already settled the job through its own failure path — do not resubmit).

**Response:**
```json
{ "data": { "jobId": "uuid", "outcome": "succeeded", "willRetry": false } }
```

##### POST /nodes/:id/jobs/:jobId/failure
Reports a failure through the same terminal state machine a thrown error in `process()` uses. `rateLimited: true` defers rather than charging an attempt.

**Request Body:**
```json
{ "error": "provider returned 429", "rateLimited": true, "retryAfterMs": 30000 }
```

**Response:** same `JobSettlementResponseDto` shape as `result` above. `willRetry` in the response is the **server's** decision — a `willRetry` sent in the request is advisory only.

---

#### `/api/node-credentials` — minting and revoking worker credentials

Deliberately **unreachable by a `nod_` credential itself** — only a session or `pat_` token — so a leaked node token can never mint another one. `nodes:write` for create/revoke, `nodes:read` for the list (not a bare `@Auth()` the way `GET /api/pat` is: this is fleet inventory, an operational question about the deployment, not a private one about the caller).

##### POST /node-credentials
Mints a `nod_…` credential and returns it **in full, exactly once**.

**Request Body:**
```json
{ "name": "worker-1 prod credential", "expiresInDays": 90 }
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | string | Yes | 1–100 characters |
| `expiresInDays` | number | No | 1–3650. Omitted means **never expires** — the intended default for an unattended node; revocation, not a clock, is the control. |

**Response:**
```json
{
  "data": {
    "token": "nod_XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
    "id": "uuid",
    "name": "worker-1 prod credential",
    "tokenPrefix": "nod_1a2b",
    "expiresAt": null,
    "createdAt": "2024-01-01T00:00:00.000Z"
  }
}
```

##### GET /node-credentials
Lists the caller's own credentials, masked (`tokenPrefix` only — never the token, never the stored hash). **Response:** `{ "data": [ <credential, minus token>, ... ] }`.

##### DELETE /node-credentials/:id
Revokes a credential. Takes effect on the node's very next request — nothing cached, no TTL. **Response:** HTTP 204. `404` for not found, not yours, or already revoked (deliberately indistinguishable).

---

#### `/api/admin/nodes/*` — the whole fleet (Admin-only)

`nodes:read` for the three reads, `nodes:write` for the two deletes. Mounted on a **different prefix** than `/api/nodes` so it sits outside the `nod_` allowlist by construction — these routes expose another operator's email and can delete anyone's node or credential. The `credentials` literals are matched before `:id` (Nest declaration order) — see the spec for why.

##### GET /admin/nodes
Every node in the deployment, with owner and per-status job counts. **Response:** `{ "data": [ <node + owner + jobCounts + health>, ... ] }`.

**Note:** `status` is operator state; `health` (`healthy`/`stale`/`offline`) is **derived** from `lastHeartbeatAt` at read time, never stored — read the two together, not one instead of the other.

##### GET /admin/nodes/:id
One node, whoever owns it. 404 if none; never 403 — an administrator's scope is the whole deployment.

##### DELETE /admin/nodes/:id
Deletes the node record. Jobs are **not** deleted — `claimedByNodeId` is cleared and the lease reaper picks them up normally. Does **not** revoke the node's credential (the same token could register a new node).

##### GET /admin/nodes/credentials
Every node credential in the deployment, with its owner. Revoked credentials are included (`revokedAt` set) — part of the audit trail.

##### DELETE /admin/nodes/credentials/:id
Revokes any credential, whoever owns it. `404` if already revoked.

---

### Maintenance

Served by the platform host slice (`@marinoscar/platform-api/host`, mounted in `apps/api/src/platform/host-core.config.ts`) since #464; the paths, bodies and the `MAINTENANCE_MODE` override are unchanged. While a window is open every other route answers `503` through the packaged `MaintenanceGuard`, the application's only global guard.

**No dedicated permission** — this is a system setting (`system_settings:read`/`system_settings:write`), stored in the `maintenance` namespace. See [`docs/specs/maintenance-mode.md`](specs/maintenance-mode.md) and [`docs/runbooks/maintenance-mode.md`](runbooks/maintenance-mode.md). Both routes are exempt from the maintenance guard itself (`@AllowDuringMaintenance()`), so the switch that turns a window off is always reachable — `@Auth()` still applies underneath.

#### GET /admin/maintenance
Effective state, plus each contributing layer (`env`, `memory`, `persisted`) so an operator can see which one is deciding the answer.

**Requires:** `system_settings:read`

**Response:**
```json
{
  "data": {
    "enabled": false,
    "message": "This service is temporarily unavailable for scheduled maintenance. Please try again shortly.",
    "allowAdmins": true,
    "startedAt": null,
    "startedById": null,
    "source": "persisted",
    "layers": {
      "env": { "present": false, "enabled": null },
      "memory": { "present": false, "override": null },
      "persisted": { "readable": true, "value": { "enabled": false, "message": "...", "allowAdmins": true, "startedAt": null, "startedById": null } }
    }
  }
}
```

#### PUT /admin/maintenance
Opens or closes the window. Writes the persisted `maintenance` namespace and records an audit event; opening stamps `startedAt`/`startedById`, closing clears both. An environment override (`MAINTENANCE_MODE`), if present, still outranks whatever this writes — check `source` in the response.

**Requires:** `system_settings:write`

**Request Body:**
```json
{ "enabled": true, "message": "Deploying a database migration.", "allowAdmins": true }
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `enabled` | boolean | Yes | The only required field. |
| `message` | string | No | Omitted keeps whatever message is stored. |
| `allowAdmins` | boolean | No | ⚠ `false` locks administrators out too — the break-glass is `MAINTENANCE_MODE=false` in the environment, not this endpoint. |

**Response:** same shape as `GET` above, reflecting the write.

**Error Cases:**
- 400 Bad Request - Validation error

---

### About (Admin-only)

What is deployed here (issue #124, epic #118). One read-only route reporting the deployment record the CLI wrote at deploy time, plus what only the running process and a live database connection can answer. Since #464 (epic #462) it is the platform's `AboutModule` (`@marinoscar/platform-api/host`, bound in `apps/api/src/platform/about/about.config.ts`), not app code. Gated on `system_settings:read` — **deliberately not a permission of its own** (epic #118 decision 8): "what is deployed here" is an administrator's configuration read, and the web card at `/admin/settings/about` carries this exact string per the Settings UI Pattern rule 3. Not exempt from the maintenance window — it is an admin page, and administrators bypass the window already unless `allowAdmins` is `false`.

**This endpoint never performs network I/O.** The container has neither the git checkout nor a GitHub credential, and an admin page must not make an outbound call on every load. The `remote` block is what the deploy CLI last recorded (`deploy update --check` / `status`), never a call made here.

#### GET /admin/about
**Requires:** `system_settings:read`

Reads `deploy-info/info.json` (the path in `DEPLOY_INFO_PATH`, default `/app/deploy-info/info.json`, bind-mounted read-only by the CLI) **on every request**, so rewriting the file takes effect on the next response with no restart. **Always answers 200**: the local dev stack and CI have no such file and must still render the page.

**Response:**
```json
{
  "data": {
    "api": { "version": "1.2.2", "deploymentMode": "production" },
    "deployInfoStatus": "ok",
    "deployInfoPath": "/app/deploy-info/info.json",
    "deployInfoError": null,
    "app": { "name": "example-app", "version": "1.4.0", "commitSha": "3f2a9c1d…", "ref": "main" },
    "installedAt": "2026-08-01T09:15:00.000Z",
    "updatedAt": "2026-09-14T22:41:07.000Z",
    "deployedBy": { "cli": "example-cli", "version": "1.4.0" },
    "domain": "app.example.com",
    "remote": { "commitsBehind": 2, "checkedAt": "2026-09-15T06:00:00.000Z" },
    "run": { "completed": [], "failedStep": null, "outcome": null },
    "lastCommand": "update",
    "bindPort": 3535,
    "proxy": null,
    "host": { "hostname": "vps-01", "os": "Ubuntu 24.04.1 LTS", "kernel": "6.8.0-45-generic", "arch": "x64", "cpus": 4, "memoryBytes": 8323072000, "dockerVersion": "27.1.1", "composeVersion": "2.29.1", "capturedAt": "2026-09-14T22:41:00.000Z" },
    "history": null,
    "runtime": { "processStartedAt": "2026-09-14T22:41:30.000Z", "nodeVersion": "v22.11.0", "environment": "production" },
    "database": { "status": "up", "responseTime": "3ms" },
    "databaseError": null,
    "extras": [
      { "id": "transcription", "label": "Transcription", "facts": { "provider": "assemblyai", "model": "best" } },
      { "id": "deployment", "label": "Deployment", "facts": { "repoUrl": "https://example.com/example-org/example-app", "remoteSha": "9b8c7d6e…", "runCompleted": true } }
    ]
  },
  "meta": { "timestamp": "2026-09-15T10:40:00.000Z" }
}
```

The values above are illustrative; the shape is the document the running server publishes (`npm run openapi:dump`).

**Fields:**

| Field | Type | Description |
|-------|------|-------------|
| `api` | object | `version` (this app's `resolveApiVersion`: `APP_VERSION`, else the npm version, else `package.json`) and `deploymentMode`. |
| `deployInfoStatus` | string | Whether the record could be read (`ok`, `absent`, `unreadable` or `invalid`, as the platform reports it). `absent` is the ordinary state outside a CLI deploy. |
| `deployInfoPath` / `deployInfoError` | string \| null | The path read, and the read or parse message when the status is not `ok`. |
| `app`, `installedAt`, `updatedAt`, `deployedBy`, `domain`, `remote`, `run`, `lastCommand`, `bindPort`, `proxy`, `host`, `history` | object \| null | The documented subset of the deploy record. Every field inside is nullable. A key matching `password`, `secret`, `key` or `token` is stripped. `run.outcome` is always `null` for the deploy CLI's files (it writes a boolean `run.completed`, which the platform reader does not map). |
| `runtime` | object | `processStartedAt`, `nodeVersion`, `environment`. |
| `database` / `databaseError` | object \| null | A liveness probe (`status`, `responseTime`). `null` with `databaseError` set when it fails; the route still answers 200. |
| `extras` | array | One `{ id, label, facts }` per About contributor. The app registers two (`apps/api/src/app-registrations/host.ts`): **Transcription** (`provider` id and `model` only, never a key; `provider` is `none` when unset) and **Deployment** (the deploy-info fields the platform reader drops: `repoUrl`, `remoteSha`, `runCompleted`, `runAttemptedAt`, `adoptedAt`, `hostCpuModel`, `hostDiskBytes`, `hostNodeVersion`; read by `apps/api/src/platform/about/deploy-extras.ts`). |

**Known gap (#482).** `runtime.apiVersion`, `uptimeSeconds`, `serverTimeUtc`, `database.serverVersion`, `migrations` and `updateAvailable` no longer exist. The CLI's `deploy about` API block still expects them and degrades to "the API answered something this build cannot read" until #482 updates it. The web About page is the packaged one and is unaffected.

**Error Cases:**
- 401 Unauthorized - Missing or invalid token
- 403 Forbidden - Caller lacks `system_settings:read`

---

### Database Backup (Admin-only)

Three permissions: `db_backup:read` (config read, list, single get, download), `db_backup:write` (config write, manual trigger, cancel, delete), and `db_backup:restore` — **deliberately separate from `db_backup:write`** — for restore and rollback. See [`docs/specs/database-backup.md`](specs/database-backup.md) and [`docs/specs/database-restore.md`](specs/database-restore.md) for the streaming/verification contract, the pre-flight gates, and the rejected alternatives; this section documents only the request/response contract. Literal routes (`config`, `runs`) are matched before `runs/:id`.

#### GET /admin/db-backup/node-credential-preflight
Whether a worker node can be handed a short-lived, SELECT-only database credential to take a backup (epic #345). Two independent facts, never conflated: `outcome` is the **capability** — a live probe of whether this database can grant `CREATEROLE` — and `brokerEnabled` is the **policy** (`nodes.jobSecretBrokerEnabled`). ⚠ `outcome: "guided"` is a **200**, never a 4xx — a managed PostgreSQL denying `CREATEROLE` is the ordinary case, not a failure, and the response carries paste-ready SQL an operator runs once to grant it. See [`docs/runbooks/node-job-secrets.md`](runbooks/node-job-secrets.md).

**Requires:** `db_backup:read`

**Response (`outcome: "guided"`):** `outcome` is the capability (can this deployment's role mint at all, right now), `brokerEnabled` is the policy (`nodes.jobSecretBrokerEnabled`) — an operator can face either independently of the other. `guidance` is present only when `outcome` is `"guided"`.
```json
{
  "data": {
    "outcome": "guided",
    "kind": "postgres.readonly",
    "databaseRole": "app_user",
    "targetDatabase": "appdb",
    "brokerEnabled": false,
    "detail": "The database role this API connects as cannot grant roles (CREATEROLE); run the SQL below once to allow it.",
    "guidance": { "reason": "current role lacks CREATEROLE", "commands": "ALTER ROLE app_user CREATEROLE;", "runbook": "docs/runbooks/node-job-secrets.md" }
  }
}
```

---

#### GET /admin/db-backup/config
The stored `databaseBackup` settings namespace plus two fields computed on every read: `nextRunAt` (projected in UTC by the same function the scheduler uses; `null` when disabled, also `null` — with a 200, not an error — when the stored timezone can't be resolved) and `activeRunId` (a display value only, never a pre-flight check — the partial unique index is the real arbiter of "is one already running").

**Requires:** `db_backup:read`

**Response:**
```json
{
  "data": {
    "enabled": true,
    "frequency": "daily",
    "dayOfWeek": 0,
    "dayOfMonth": 1,
    "timeOfDay": "03:00",
    "timezone": "UTC",
    "retentionCount": 14,
    "storageProvider": "s3",
    "runStaleMinutes": 120,
    "compressionLevel": 6,
    "restoreRollbackMode": "retain_database",
    "oldDatabaseRetentionHours": 72,
    "nextRunAt": "2024-01-02T03:00:00.000Z",
    "activeRunId": null
  }
}
```

#### PUT /admin/db-backup/config
Partial update — every field optional; unknown timezone is refused with 400 **at save time**, before anything is written.

**Requires:** `db_backup:write`

**Request Body:** any subset of the fields in the `GET` response above (excluding the two computed ones).

**Response:** the config, in the shape above.

---

#### POST /admin/db-backup/runs
Takes a backup now (`trigger: 'manual'`). Returns as soon as the run row is created — the dump streams in the background.

**Requires:** `db_backup:write`

**Response:**
```json
{ "data": { "id": "uuid", "status": "running", "trigger": "manual", "startedAt": "2024-01-01T00:00:00.000Z", "...": "..." } }
```

**Error Cases:**
- 409 Conflict - A run is already active (`details.activeRunId`)

---

#### GET /admin/db-backup/runs
Paginated, newest first.

**Requires:** `db_backup:read`

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `page` | number | 1 | Page number |
| `pageSize` | number | 20 | Items per page (max 100) |
| `status` | enum | - | `pending`, `running`, `completed`, `failed`, `stale` |
| `trigger` | enum | - | `manual`, `scheduled`, `pre_restore` |

**Response:**
```json
{
  "data": {
    "items": [
      {
        "id": "uuid",
        "status": "completed",
        "trigger": "scheduled",
        "startedAt": "2024-01-01T03:00:00.000Z",
        "finishedAt": "2024-01-01T03:04:12.000Z",
        "sizeBytes": "1073741824",
        "bytesWritten": "1073741824",
        "storageKey": "backups/2024-01-01T03-00-00.dump",
        "error": null,
        "restoreStatus": null,
        "restoreError": null,
        "restoredAt": null,
        "restoredById": null,
        "restoreScratchDb": null,
        "restoreOldDb": null,
        "swappedAt": null,
        "preRestoreBackupId": null
      }
    ],
    "total": 30,
    "page": 1,
    "pageSize": 20,
    "totalPages": 2
  }
}
```

**Note:** `sizeBytes`/`bytesWritten` are published as **decimal strings**, not numbers — both are `BigInt` columns (a dump can exceed 2 GiB, well past a 32-bit column and past `Number`'s safe-integer precision), so a JSON number would silently lose precision above 2^53. `restoreStatus` and its sibling columns are `null` until a restore is started against this run (#286); poll them via `GET runs/{id}` while `restoreStatus` cycles `restoring` → `verifying` → `swapping` → `completed`/`failed`.

---

#### GET /admin/db-backup/runs/:id
One run, same shape as above — for progress polling.

**Requires:** `db_backup:read`

#### GET /admin/db-backup/runs/:id/download
A short-lived signed URL for the archive.

**Requires:** `db_backup:read` (a read, despite being the single most powerful thing on this controller — its short expiry, not a fourth permission, is what makes that acceptable)

**Response:**
```json
{ "data": { "url": "https://...", "expiresIn": 300 } }
```

#### DELETE /admin/db-backup/runs/:id
Deletes the object, then the row.

**Requires:** `db_backup:write`

**Response:** `{ "data": { "objectDeleted": true } }` — `false` (row still deleted) when the object was already gone.

#### POST /admin/db-backup/runs/:id/cancel
Cancels a running backup.

**Requires:** `db_backup:write`

**Response:** `{ "data": { "result": "signalled" } }` — or `"not_running_here"` when this process is not the one holding the run (another API replica is).

**Error Cases:**
- 400 Bad Request - The run has already settled

---

#### POST /admin/db-backup/runs/:id/restore
Restores the database from this backup. **The status code is not the answer — `mode` is; all three normal outcomes are 200.**

**Requires:** `db_backup:restore` (not `db_backup:write` — a deliberately separate grant; see above)

**Request Body:**
```json
{ "confirmation": "RESTORE" }
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `confirmation` | literal `"RESTORE"` | Yes | Checked by the global validation pipe before any handler code runs. A missing/wrong value is a 400 that starts **nothing** — no lookup, no probe, no download. |
| `overrideSchemaCheck` | boolean | No (default `false`) | Proceeds past a schema-compatibility mismatch. Set only after reading a `blocked` response's `preflight.archiveMigration`/`liveMigration`. |

**Response — `mode: "running"`:** the gates passed and the restore is under way in the background (it takes hours — poll `GET runs/{id}`, watching `restoreStatus`).
```json
{ "data": { "mode": "running", "runId": "uuid", "scratchDatabase": "app_restore_scratch", "oldDatabase": "app_old_20240101", "preflight": { "...": "..." } } }
```

**Response — `mode: "guided"`:** a capability gate failed (e.g. managed PostgreSQL denying `CREATEDB`). Not an error — the deliverable is a paste-ready command block for a human to run by hand.
```json
{ "data": { "mode": "guided", "runId": "uuid", "guidance": { "reason": "...", "commands": "psql ...", "runbook": "docs/runbooks/database-restore.md" }, "preflight": { "...": "..." } } }
```

**Response — `mode: "blocked"`:** a gate refused and nothing was started.
```json
{ "data": { "mode": "blocked", "runId": "uuid", "block": { "gateId": "schema_compatibility", "message": "...", "overridable": true, "overrideParameter": "overrideSchemaCheck" }, "preflight": { "...": "..." } } }
```

**Error Cases:**
- 400 Bad Request - Missing/wrong `confirmation`, or the run is not restorable
- 404 Not Found - Run not found
- 409 Conflict - Another restore/backup is already active (`details.activeRunId`)

---

#### POST /admin/db-backup/runs/:id/rollback
Undoes a completed restore. Same "mode is the answer, all three are 200" contract.

**Requires:** `db_backup:restore`

**Request Body:**
```json
{ "confirmation": "ROLLBACK" }
```

`confirmation` must be the literal `"ROLLBACK"` — a different word from the restore route's on purpose, so a body copied from one route to the other is refused rather than silently accepted.

**Response — `mode: "renamed"`** (`retain_database` mode): the retained pre-swap database was renamed back into place. ⚠ **The process exits moments after this response is flushed** — its connection pool is bound to a database just renamed out from under it; expect the next request to fail until the supervisor restarts the process.
```json
{ "data": { "mode": "renamed", "runId": "uuid", "promoted": "app", "parked": "app_restore_scratch", "detail": "..." } }
```

**Response — `mode: "restore_started"`** (`drop_database`/`pre_restore_dump` mode): rolling back is itself a multi-hour restore, from the automatic pre-restore backup.
```json
{ "data": { "mode": "restore_started", "runId": "uuid", "preRestoreRunId": "uuid", "detail": "..." } }
```

**Response — `mode: "unavailable"`:** nothing left to roll back to (the retained database's retention window passed, or none was taken). Reported honestly as a 200, not a failure.
```json
{ "data": { "mode": "unavailable", "runId": "uuid", "detail": "..." } }
```

---

### Notifications

> Served by the platform notifications slice (`@marinoscar/platform-api/notifications`) since #470; the paths and bodies are the ones this app has always exposed, plus `GET /notifications/channels`. Design: [`specs/browser-notifications.md`](specs/browser-notifications.md). Every route is `@Auth()` with **no permission** and scoped to the caller's own rows.

| Method | Path | Effect |
|---|---|---|
| `GET` | `/notifications/events` | The event registry for the caller's preferences matrix: `key`, `label`, `description`, `mandatory`, `defaultEnabled`, `channels` (capability intersected with administrator policy) and `declaredChannels` (the unfiltered capability; **additive since #470**: the platform route returns it on every event, and the web client tolerates it). Order is the registration order in `platform/notifications/notification.manifest.ts` |
| `GET` | `/notifications/channels` | **New in #470.** Every registered channel (`email`, `browser`, `push`) with its label, whether a user may toggle it, whether a critical broadcast may rely on it (`criticalCapable`) and whether a broadcast can be sent over it (`broadcastCapable`). Carries no configuration and no secret |
| `GET` | `/notifications/config` | `{ browserEnabled, pushEnabled, vapidPublicKey }` (see System Settings above) |
| `GET` | `/notifications/stream` | SSE (`text/event-stream`), the caller's own `notification` frames carrying `toast` and `pushed`. Liveness, not delivery: `GET /notifications` is the truth |
| `GET` | `/notifications` | The caller's inbox, newest first. Query: `page`, `pageSize`, `unreadOnly` |
| `GET` | `/notifications/unread-count` | `{ count }`, the bell badge |
| `POST` | `/notifications/:id/read` | Mark one read; returns the new unread count; `404` for a row that is not the caller's |
| `POST` | `/notifications/read-all` | Mark all read; returns the new unread count |
| `POST` | `/notifications/push/subscriptions` | Register or refresh the caller's browser `PushSubscription` (upsert by `endpoint`); `409` when no VAPID key pair is active |
| `DELETE` | `/notifications/push/subscriptions` | Remove the caller's subscription for an `endpoint`; `204`, or `404` when it is not the caller's |

The response shapes are in the OpenAPI document (`/api/docs`, tag Notifications).

---

### Email Settings (Admin-only)

> Served by the platform email slice (`@marinoscar/platform-api/email`) since #470. The path and the permissions are the same as the former app controller; the body is a superset.

| Method | Path | Permission | Effect |
|---|---|---|---|
| `GET` | `/email-settings` | `system_settings:read` | The configuration plus masked credential status. **No secret is ever returned** |
| `PUT` | `/email-settings` | `system_settings:write` | Replace the configuration. `If-Match` carries the expected `version` (`0` asserts nothing is stored). A password field is write-only: send it to set or rotate, omit it or send it empty to keep the stored value. `400` on validation, `409` on a version conflict |
| `POST` | `/email-settings/test` | `system_settings:write` | Send the test email **to the caller's own address** (there is no recipient field). Always `HTTP 200`: read `success`, and `error` carries the provider's own message with credentials redacted |

What changed with #470 (additive, the former fields are all still accepted and returned): `provider` is any registered transport id rather than a fixed enum (`smtp` and `ses` ship), `PUT` gains the optional `transports`, `sesAccessKeyId`, `sesSecretAccessKey` (write-only) and `secrets` (`{ <transportId>: { <secret>: value } }`, write-only) fields; `smtpPassword` is unchanged (blank keeps the stored value). The response gains `transports`, `descriptors` (the form fields each transport needs, which the packaged page draws), `secretStatuses`, `sesAccessKeyId` and `sesSecretAccessKeyStatus`; `smtpPasswordStatus` is kept as a deprecated alias. SMTP is unaffected: the same `email` settings row and credential purpose `smtp`, name `default`.

**Operator step for Amazon SES.** The access key ID is stored in the `email` settings row and the secret in the credential `email_ses` / `default`. The former environment variables `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` are **no longer read**, so a deployment that sends through Amazon SES must re-enter the access key ID and the secret access key at `/admin/settings/email` after the deploy. `S3_REGION` is kept only as a default for the SES region when none is saved (`sesRegionFallback` in `apps/api/src/platform/email/email.options.ts`).

---

### Notification Broadcasts

**Served by the platform `BroadcastsModule` since #470. Every route accepts either `broadcasts:read|write` or the organization-scoped `org_broadcasts:read|write`** (held by the `org_admin` role). The former code also required the `admin` role; that requirement is gone, so an `org_admin` can reach these routes, scoped to the active organization (in this single-organization deployment, every active user). A request body may carry `targetOrgId`, which must be the caller's own organization for an `org_broadcasts` caller.

Send a message to every active user — composed in the app, sent immediately or scheduled for later. See [`docs/specs/notification-broadcasts.md`](specs/notification-broadcasts.md) for the fan-out mechanism, the audience definition, and why several of these routes behave the way they do; this section documents only the request/response contract.

Every literal route below (`/audience`, `/test`) is matched before `/:id` — Nest matches routes in declaration order, and reordering them would make `GET /admin/broadcasts/audience` 400 as a malformed UUID instead of returning a count.

#### GET /admin/broadcasts/audience
Count the active users a broadcast created right now would target — the same predicate the fan-out itself pages with, so this number cannot disagree with what a send later reports.

**Response:**
```json
{
  "data": {
    "activeUsers": 1284
  }
}
```

---

#### POST /admin/broadcasts/test
Dispatch the composition to the **calling admin only**, over the channels selected. Writes no broadcast row and queues no job — nothing appears in the list and nobody else is contacted. There is no recipient field; the endpoint always sends to the authenticated caller.

**Requires:** `broadcasts:write` permission

**Request Body:** same shape as `POST /admin/broadcasts` below. `scheduledFor`, if present, is accepted and ignored — a test send has no schedule.

**Response:**
```json
{
  "data": {
    "eventKey": "admin.broadcast",
    "channels": ["email", "browser"],
    "sentToUserId": "uuid"
  }
}
```

A 200 means the dispatch was attempted, not that every channel succeeded — per-channel outcomes are recorded as delivery rows, exactly as for a real send.

**Error Cases:**
- 400 Bad Request - Validation error (see `POST /admin/broadcasts` for the full rule set)

---

#### GET /admin/broadcasts
List broadcasts, newest first, optionally filtered by status.

**Query Parameters:**
| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `page` | number | 1 | Page number |
| `pageSize` | number | 20 | Items per page (max 100) |
| `status` | enum | - | Filter by lifecycle status: `draft`, `scheduled`, `sending`, `sent`, `canceled`, `failed` |

**Response:**
```json
{
  "data": {
    "items": [
      {
        "id": "uuid",
        "title": "Planned maintenance this Saturday",
        "body": "We will be performing scheduled maintenance...",
        "link": "/status",
        "ctaLabel": "View status page",
        "eventKey": "admin.broadcast",
        "channels": ["email", "browser"],
        "status": "sent",
        "scheduledFor": null,
        "startedAt": "2024-01-01T00:00:00.000Z",
        "finishedAt": "2024-01-01T00:05:00.000Z",
        "canceledAt": null,
        "audienceCutoff": "2024-01-01T00:00:00.000Z",
        "recipientsTargeted": 1284,
        "recipientsDispatched": 1284,
        "lastError": null,
        "createdById": "uuid",
        "createdAt": "2024-01-01T00:00:00.000Z",
        "updatedAt": "2024-01-01T00:05:00.000Z"
      }
    ],
    "total": 12,
    "page": 1,
    "pageSize": 20,
    "totalPages": 1
  }
}
```

**Note:** `draft` is a real status value even though no route in this API can currently produce it — see the spec's schema section for why the enum carries it anyway.

---

#### POST /admin/broadcasts
Compose and queue a broadcast. Records it as `scheduled` and enqueues its fan-out; omit `scheduledFor` to send as soon as the queue claims the job, or supply a future timestamp to schedule it.

**Requires:** `broadcasts:write` permission

**Request Body:**
```json
{
  "title": "Planned maintenance this Saturday",
  "body": "We will be performing scheduled maintenance on Saturday from 2am to 4am UTC.\n\nExpect brief interruptions during this window.",
  "link": "/status",
  "ctaLabel": "View status page",
  "channels": ["email", "browser"],
  "scheduledFor": "2024-01-06T02:00:00.000Z",
  "critical": false
}
```

**Fields:**
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `title` | string | Yes | 1–120 characters. Becomes the email subject and the notification headline. |
| `body` | string | Yes | 1–2000 characters. Plain text; blank lines separate paragraphs, everything is escaped on render. |
| `link` | string | No | Root-relative only (starts with `/`, not `//`; no control characters or spaces). Destination for the call-to-action. |
| `ctaLabel` | string | No | 1–40 characters. Requires `link` to be present. |
| `channels` | string[] | Yes | Non-empty, duplicate-free subset of `email`, `browser`, `push`. Narrows what this send delivers over. |
| `scheduledFor` | string (ISO 8601, offset required) | No | Must be strictly in the future. Absent means send immediately. |
| `critical` | boolean | No (default `false`) | Marks this as unmuteable (`admin.broadcast_critical`). **Requires `channels` to include `browser`** — the durable in-app notification is the only record a recipient can go back and read. |

**Response:**
```json
{
  "data": {
    "broadcast": {
      "id": "uuid",
      "title": "Planned maintenance this Saturday",
      "body": "We will be performing scheduled maintenance...",
      "link": "/status",
      "ctaLabel": "View status page",
      "eventKey": "admin.broadcast",
      "channels": ["email", "browser"],
      "status": "scheduled",
      "scheduledFor": "2024-01-06T02:00:00.000Z",
      "startedAt": null,
      "finishedAt": null,
      "canceledAt": null,
      "audienceCutoff": null,
      "recipientsTargeted": null,
      "recipientsDispatched": 0,
      "lastError": null,
      "createdById": "uuid",
      "createdAt": "2024-01-01T00:00:00.000Z",
      "updatedAt": "2024-01-01T00:00:00.000Z"
    },
    "warnings": []
  }
}
```

**Note:** `eventKey` is always derived server-side from `critical` (`admin.broadcast` or `admin.broadcast_critical`) — it cannot be set by the client, and any `eventKey` in the request body is ignored. `warnings` is a non-fatal array, populated (but the broadcast still created) when `browser` is selected while the deployment-wide browser kill switch is currently off.

**Error Cases:**
- 400 Bad Request - Validation error, including: title/body/link/ctaLabel over length, empty or duplicate `channels`, `ctaLabel` without `link`, `scheduledFor` not in the future, or `critical: true` without `browser` in `channels`

---

#### GET /admin/broadcasts/:id
Get one broadcast, including an approximate delivery breakdown.

**Parameters:**
- `id` (UUID) - Broadcast ID

**Response:**
```json
{
  "data": {
    "id": "uuid",
    "title": "Planned maintenance this Saturday",
    "body": "We will be performing scheduled maintenance...",
    "link": "/status",
    "ctaLabel": "View status page",
    "eventKey": "admin.broadcast",
    "channels": ["email", "browser"],
    "status": "sent",
    "scheduledFor": null,
    "startedAt": "2024-01-01T00:00:00.000Z",
    "finishedAt": "2024-01-01T00:05:00.000Z",
    "canceledAt": null,
    "audienceCutoff": "2024-01-01T00:00:00.000Z",
    "recipientsTargeted": 1284,
    "recipientsDispatched": 1284,
    "lastError": null,
    "createdById": "uuid",
    "createdAt": "2024-01-01T00:00:00.000Z",
    "updatedAt": "2024-01-01T00:05:00.000Z",
    "approximateDeliveryAttempts": [
      { "channel": "email", "status": "sent", "count": 1270 },
      { "channel": "email", "status": "failed", "count": 14 },
      { "channel": "browser", "status": "sent", "count": 1284 }
    ]
  }
}
```

**Note:** `approximateDeliveryAttempts` is exactly that — approximate. It is computed by grouping `notification_deliveries` rows for this broadcast's `eventKey` within `[startedAt, finishedAt ?? now]`, and a second broadcast raised under the same event key during this window would contribute to the same total. Empty for a broadcast that has not started sending.

**Error Cases:**
- 404 Not Found - Broadcast not found

---

#### POST /admin/broadcasts/:id/cancel
Cancel a scheduled or in-flight broadcast — the only recall mechanism this feature has.

**Requires:** `broadcasts:write` permission

**Parameters:**
- `id` (UUID) - Broadcast ID

**Response:**
```json
{
  "data": {
    "id": "uuid",
    "title": "Planned maintenance this Saturday",
    "body": "We will be performing scheduled maintenance...",
    "link": "/status",
    "ctaLabel": "View status page",
    "eventKey": "admin.broadcast",
    "channels": ["email", "browser"],
    "status": "canceled",
    "scheduledFor": null,
    "startedAt": "2024-01-01T00:00:00.000Z",
    "finishedAt": null,
    "canceledAt": "2024-01-01T00:02:00.000Z",
    "audienceCutoff": "2024-01-01T00:00:00.000Z",
    "recipientsTargeted": 1284,
    "recipientsDispatched": 340,
    "lastError": null,
    "createdById": "uuid",
    "createdAt": "2024-01-01T00:00:00.000Z",
    "updatedAt": "2024-01-01T00:02:00.000Z"
  }
}
```

**Note:** ⚠ Cancelling a broadcast that is already `sending` may still let one in-flight chunk (up to 200 recipients) go out — the fan-out only re-checks status between batches. Cancel stops everything after that point; it cannot recall what has already been sent. The row and any queued job rows are kept, not deleted.

**Error Cases:**
- 404 Not Found - Broadcast not found
- 409 Conflict - The broadcast is not `scheduled`, `sending` or `failed` (already `sent` or `canceled`). Since #470 cancelling a `failed` broadcast is accepted: it closes the record of a broadcast that will not be resumed

---

#### POST /admin/broadcasts/:id/resume
**New in #470.** Continue a `failed` broadcast from where its fan-out stopped: a compare-and-swap `failed` to `sending`, a new `admin.broadcast.start` job, and the audit action `notification_broadcast.resumed`.

**Requires:** `broadcasts:write` (or `org_broadcasts:write`)

**Response:** the resumed broadcast (`data`).

**Error Cases:**
- 404 Not Found - No such broadcast
- 409 Conflict - The broadcast is not `failed`

---

#### DELETE /admin/broadcasts/:id
Delete a broadcast's record.

**Requires:** `broadcasts:write` permission

**Parameters:**
- `id` (UUID) - Broadcast ID

**Response:** HTTP 204 No Content

**Error Cases:**
- 404 Not Found - Broadcast not found
- 409 Conflict - The broadcast is currently `sending` (cancel it first)

---

### Push Configuration (Admin-only)

Runtime-configurable Web Push (VAPID) keys — issue #355; served by the platform notifications slice since #470 (same paths, permissions, confirmation literals and stored data; **there is no environment fallback**, so a deployment that relied on `VAPID_*` variables must generate keys here). Two permissions:
`push:read` (get) and `push:write` (every write) — **deliberately separate
from `system_settings:*`**, mirroring why `broadcasts:*`/`nodes:*`/
`db_backup:*` were split out rather than folded into an existing pair:
generating or rotating key material has a real blast radius (every existing
push subscriber goes dark until it re-subscribes) that should not ride along
with routine settings edits. See
[`docs/specs/browser-notifications.md`](specs/browser-notifications.md) for
the always-registered channel design and the `webPush` settings/credential
split, and [`docs/runbooks/vapid-keys.md`](runbooks/vapid-keys.md) for the
operator-facing flow. **The VAPID private key is never returned by any
endpoint below** — every response carries only a masked
`privateKeyStatus` (`configured`, `hint`, `updatedAt`, `updatedByUserId`).

#### GET /admin/push-config
Current configuration plus `privateKeyStatus`. `configured` is `true` only
when both a public key is stored and a private-key credential exists — the
admin page renders its empty ("Generate & enable") state exactly when this is
`false`.

**Requires:** `push:read`

**Response:**
```json
{
  "data": {
    "enabled": true,
    "publicKey": "BF3z...",
    "subject": "mailto:admin@example.com",
    "configured": true,
    "privateKeyStatus": {
      "configured": true,
      "hint": "••••x9fQ",
      "updatedAt": "2024-01-01T00:00:00.000Z",
      "updatedByUserId": "uuid"
    },
    "settingsError": null,
    "version": 3,
    "updatedAt": "2024-01-01T00:00:00.000Z",
    "updatedBy": { "id": "uuid", "email": "admin@example.com" }
  }
}
```

---

#### PUT /admin/push-config
Full replace of `{ enabled, subject }`. **This endpoint flips the switch; it
does not manufacture keys** — neither VAPID key is settable here.

**Requires:** `push:write`

**Headers:** `If-Match: <version>` (optional) — expected `version` for
optimistic concurrency; use `0` to assert nothing is stored yet, or omit to
overwrite unconditionally.

**Request Body:**
```json
{ "enabled": true, "subject": "mailto:admin@example.com" }
```

**Response:** the configuration, in the shape above.

**Error Cases:**
- 400 Bad Request - Validation error (e.g. `subject` is not a `mailto:`/`http(s)://` value)
- 409 Conflict - Version mismatch (`If-Match` didn't match the stored version), or `enabled: true` was requested with no key pair generated yet

---

#### POST /admin/push-config/test
Sends a real, signed test Web Push to **the calling admin's own** push
subscriptions (never anyone else's) and reports, link by link, what it found:
config integrity, whether this browser's subscription matches the active key,
the push service's result per device, and plain-English `hints`. Issue #449.

**Requires:** `push:write`

**Request Body** (all fields optional; unknown fields are rejected):
```json
{ "endpoint": "https://fcm.googleapis.com/fcm/send/...", "applicationServerKey": "BF3z..." }
```

| Field | Type | Description |
|-------|------|-------------|
| `endpoint` | URL string (max 2048) | This browser's `PushSubscription.endpoint`; marks which listed subscription is "this browser". Never echoed back in full. |
| `applicationServerKey` | base64url string (max 200) | The key this browser's subscription was created with; compared against the active public key. |

**Response:**
```json
{
  "data": {
    "ranAt": "2024-01-01T00:00:00.000Z",
    "durationMs": 412,
    "overall": "sent",
    "testId": "push-test-uuid",
    "config": {
      "source": "admin", "enabled": true, "active": true,
      "publicKey": "BF3z...", "publicKeyValid": true,
      "privateKeyMatchesPublicKey": true,
      "subject": "mailto:admin@example.com", "subjectValid": true,
      "problems": []
    },
    "browser": { "endpointProvided": true, "endpointRegistered": true, "keyMatchesServer": true },
    "events": [
      { "eventKey": "admin.broadcast", "label": "Announcements", "mandatory": false,
        "policyAllows": true, "preferenceAllows": true }
    ],
    "subscriptions": [
      {
        "id": "uuid", "pushService": "fcm.googleapis.com",
        "endpointPreview": "fcm.googleapis.com/...a1b2c3d4",
        "isThisBrowser": true, "userAgent": "Mozilla/5.0 ...",
        "createdAt": "2024-01-01T00:00:00.000Z", "lastSuccessAt": null, "failureCount": 0,
        "result": { "status": "sent", "statusCode": 201, "message": null, "responseBody": null, "durationMs": 180 }
      }
    ],
    "hints": []
  }
}
```

`overall` is one of `sent`, `partial`, `failed`, `not_configured`,
`no_subscriptions`; `config.source` is `admin`, `env` or `none`; each
subscription `result.status` is `sent`, `failed`, `pruned` or `skipped`.

**Behavior:** always `200` — a failed send is the diagnostic, reported in
`overall` and per subscription. A `404`/`410` from the push service prunes
that subscription, as a real delivery does. No `notifications` or
`notification_deliveries` row is written. Each send has a 10 s timeout. Audited
as `push_config:test`. The VAPID private key, a subscription's `p256dh`/`auth`
and any full endpoint are never returned.

**Error Cases:**
- 400 Bad Request - Validation error (unknown field, non-URL `endpoint`, non-base64url `applicationServerKey`)

---

#### POST /admin/push-config/generate
First-time-only key generation: a fresh VAPID key pair via `web-push`, the
private key stored in the encrypted credential store, the public key stored
and `enabled` set to `true`. **Not idempotent** — a second call is refused
rather than silently replacing a live key pair with no confirmation step.

**Requires:** `push:write`

**Request Body:**
```json
{ "subject": "mailto:admin@example.com" }
```
`subject` is optional; omitted or blank falls back to the generic default at
send time.

**Response:** the generated configuration, in the shape above.

**Error Cases:**
- 409 Conflict - Web Push is already configured; use rotate instead

---

#### POST /admin/push-config/rotate
Generates a fresh VAPID key pair and replaces the stored one. **Disruptive**:
every existing push subscriber stops receiving pushes until it re-subscribes
(there is no automatic re-subscribe-on-reopen mechanism in this codebase —
see the runbook). `enabled` is left exactly as it was; rotating is not a
decision about whether push should be on.

**Requires:** `push:write`

**Request Body:**
```json
{ "confirmation": "ROTATE", "subject": "mailto:admin@example.com" }
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `confirmation` | literal `"ROTATE"` | Yes | Checked before the service is touched. A body copied from the remove endpoint's confirmation is rejected — the two use deliberately different words. |
| `subject` | string | No | Replaces the stored subject; omitted keeps it. |

**Response:** the rotated configuration, in the shape above.

**Error Cases:**
- 400 Bad Request - Missing/incorrect confirmation, or nothing is configured yet (use `generate` instead)

---

#### DELETE /admin/push-config
Deletes both the stored VAPID private-key credential and the `webPush`
settings row, then returns the resulting (empty) configuration — the same
shape every other route on this controller returns, so a client can render
the post-removal state with no follow-up GET. **Destructive and immediate**
— every existing push subscription becomes unusable, and there is no way to
bring the same key pair back; a subsequent `generate` mints an entirely new
one.

**Requires:** `push:write`

**Request Body:**
```json
{ "confirmation": "REMOVE" }
```
`confirmation` must be the literal `"REMOVE"` — a different word from the
rotate route's on purpose, so a body copied from one route to the other is
refused rather than silently accepted.

**Response:** the resulting (now empty) configuration.

**Error Cases:**
- 400 Bad Request - Missing or incorrect confirmation

---

### Transcripts

Audio in, a diarized and timestamped transcript out — issue #25, epic #19. The
design, including the three state machines, the provider contract and the
access model this section only summarises, is
[`docs/specs/transcription.md`](specs/transcription.md).

Two permissions, `transcripts:read` and `transcripts:write`, both **org-scoped and
granted to all three org roles (`org_admin`, `contributor`, `viewer`; the system `admin` reaches them through its `org_admin` membership)**: creating a transcript is the action this
whole feature exists to enable, and a brand-new account's default role is
Viewer. A permission model that made a fresh signup unable to record their
first conversation would contradict the product's own onboarding.

**Per-transcript access is separate from the permission.** The owner reaches
everything; anybody they shared it with reaches what their share role allows
(`viewer` reads, `editor` also edits). **A caller with no access gets 404,
never 403** — a 403 would confirm that a specific transcript id exists and
merely refuse the caller, and the existence of a private conversation's id is
itself something a stranger has no business learning. `edit` additionally
requires `transcripts:write`: a share caps the *ceiling* an RBAC permission can
raise a user to, never the floor.

**There is deliberately no `transcripts:read_any`.** An administrator who
configures which provider this deployment uses has no path, through any
permission this application grants, to read a transcript they do not own or
hold a share on. Configuring the pipe is not the authority to read what flows
through it.

Three status fields, not one, because the transcode and the transcription run
**concurrently** and a single enum would need one member per combination:

| Field | Values |
|---|---|
| `status` | `uploading` → `processing` → `ready`, plus `failed` and `deleting` |
| `transcriptionStatus` | `waiting_input` → `queued` → `submitting` → `submitted` → `processing` → `completed`, plus `failed` and `cancelled` |
| `playbackStatus` | `pending`, `processing`, `ready`, `failed`, `not_needed` |

`GET /transcripts?status=` filters on the **top-level** field only. Filtering by
a sub-pipeline status would require the caller to know that `processing` can
mean either sub-pipeline, or both.

#### POST /transcripts
Creates the transcript **and** initialises the resumable multipart upload its
audio arrives through, in one call — one user action, one request, both rows or
neither. A client that had to make two calls could get the first to succeed and
the second to fail, leaving a transcript in `uploading` with no upload behind
it.

**Requires:** `transcripts:write`

**Request:**
```json
{
  "title": "Board meeting, 3 March",
  "language": "en",
  "speakersExpected": 4,
  "keyterms": ["Avery Example", "Kubernetes"],
  "source": { "name": "meeting.m4a", "size": 148372910, "mimeType": "audio/mp4" }
}
```

`title` defaults to the filename without its extension. `language` omitted or
null asks the provider to detect it. `speakersExpected` is a **hint** a provider
may bias diarization with, never a constraint, and is ignored entirely by a
provider whose `speakersExpectedHint` capability is false.

`keyterms` (issue #327) is a **recognition hint**, not a constraint: names and
domain terms the caller already knows appear in the recording, sent to the
active transcription provider as a bias on its own guess. Up to 200 terms of
at most 6 words each are accepted here — deliberately tighter than any
vendor's own limit — and are **stored regardless of what the active provider
supports**; they are clamped to that provider's own capability only at submit
time (`GET /api/transcription/config`'s `keytermsSupported`/`maxKeyterms` say
what the active provider can currently use). A provider with no keyterm
capability simply never sees them — the field is accepted and stored anyway,
so switching to a capable provider later honours terms already typed, on a
retry. See [`docs/specs/transcript-name-correction.md`](specs/transcript-name-correction.md#2-feed-forward-keyterms-327).

`source.mimeType` is optional because mobile browsers report audio types
inconsistently — `application/octet-stream`, or nothing at all, for `.m4a` and
`.amr` is the ordinary case — and the file extension decides when it is absent.

**Response:** `201`
```json
{
  "data": {
    "transcript": { "id": "…", "status": "uploading", "…": "…" },
    "upload": {
      "objectId": "…",
      "uploadId": "…",
      "partSize": 10485760,
      "totalParts": 9,
      "presignedUrls": [{ "partNumber": 1, "url": "https://…" }]
    }
  }
}
```

Upload the parts, signing batches with `POST /storage/objects/:id/upload/parts`
and listing what the bucket holds with `GET /storage/objects/:id/upload/parts`,
and finish with `POST /storage/objects/:id/upload/complete` carrying that list,
exactly as for any other resumable upload (see `### Storage Objects`). `partSize`
is the deployment-wide `STORAGE_PART_SIZE`, the same for every upload. Completing
it queues `storage.object.process`, whose port processor (`kvox.ports.uploaded`) hands the
event to the transcripts slice's upload hook, which starts the pipeline.

An upload that is cancelled or abandoned is reflected on the transcript by
`transcripts.housekeeping` (marked `failed`, `failure_reason: "upload_aborted"`),
not at once: allow up to one 10-minute cycle.

Three pre-flight checks run **before** anything is created, so a rejected
request leaves no half-started upload behind for the stale sweep to find:

| Code | When |
|---|---|
| `409` | Transcription is not configured for this deployment: disabled, no provider chosen, a provider this build does not include, or **no API key stored**. The request was well formed; the deployment is not ready, and a 400 would blame the caller for an administrator's unfinished setup |
| `400` | The file is larger than the active provider accepts (5 GB for AssemblyAI), or is not audio or video at all |
| `403` | The caller does not hold `transcripts:write` |

**The `400` type check is `audio/*,video/*`, a fixed allowlist this endpoint
enforces itself — not the operator-configured `ALLOWED_MIME_TYPES` the generic
`POST /api/storage/objects*` surface reads (issue #79).** A deployment whose
`.env` predates issue #21 lists `image/*,application/pdf,video/*` with no
`audio/*` entry, which used to reject every Android `.m4a` recording with a
message about images and PDFs — for a type AssemblyAI's own accepted list
already contains. Recording is this feature's core action, so it cannot be
silently disabled by an unrelated setting written for arbitrary file uploads;
see [`docs/specs/transcription.md` §9.6](specs/transcription.md#96-content-type-allowlist-transcript_source_mime_types-not-storageallowedmimetypes-issue-79)
for the full reasoning. Also note the check is deliberately **wider** than
what AssemblyAI accepts directly: a video file passes here because
`media.audio.transcode` extracts a rendition the provider does accept, decided
later by `selectTranscriptionInput` once that rendition exists.

The upload object is owned by the transcripts module (a `kvox_object_ownership`
row), which makes it **absent** from `GET /kvox/files` and makes a generic
`DELETE` against it return 409 — only this transcript being deleted removes it.

⚠ **`ALLOWED_MIME_TYPES` still applies afterwards.** The transcript check above is the application's own pre-check; the platform's upload start then checks the same type against `ALLOWED_MIME_TYPES` and answers **415**. A deployment whose `ALLOWED_MIME_TYPES` omits `audio/*` or `video/*` therefore rejects transcript uploads, so keep both in it.

⚠ `source.size` is the client's claim, and every check here is made against it.
That is not a trust decision: it is the only number available before a byte has
moved, and refusing a 12 GB file before the upload starts is the entire value of
checking here. The real size is enforced again when the multipart upload
completes.

#### POST /transcripts/imports
Create a transcript from a `kvox.transcript/v1` JSON file, the document `POST /transcripts/{id}/exports` writes for the `json` format. Issue #571, spec §8.6.

`multipart/form-data` with a single `file` part (a part under another name is a 400). The transcript is owned by the caller and answers **201** `{ data: <the transcript detail> }`, already `status: ready`, `transcriptionStatus: completed`, `playbackStatus: not_needed`, `provider: "import"`. Segments, speakers, speaker names and word timings (only if the file carries them) are stored; `recordedAt` is the file's `transcript.recordedAt`, else its `createdAt`. Version 1 is `ai_original` with no author. Named speakers are recorded as identified, as if named by hand.

The import is **synchronous** and bounded by the size limit; no transcription, transcode or ready-notification job is created, and `GET /transcripts/{id}/audio` answers 404 for it. The uploaded JSON is kept as the transcript's managed source object and removed with it.

| Status | Meaning |
|---|---|
| **201** | Imported |
| **400** | No file, a part not named `file`, or not multipart; or the file is refused, with `details.reason` below |
| **413** | The file is over `maxImportBytes` (25 MiB by default) |

| `details.reason` | Meaning |
|---|---|
| `not_json` | Not UTF-8 JSON |
| `unsupported_schema` | JSON, but not `kvox.transcript/v1`; `details.schema` echoes the value it names |
| `invalid_document` | Fails the published schema or holds a value a transcript cannot store; `details.issues` lists up to 20 `{ path, message }` |
| `duplicate_id` | Two speakers, or two segments, share an id |
| `unknown_speaker` | A segment names an undeclared speaker |
| `empty_transcript` | No segments |

Ids, the version number, the provider and edit authors are **not** preserved; word timings survive only if the export used `includeWords`.

**Requires:** `transcripts:write`

#### GET /transcripts
The transcripts this caller can open. Ordered by `updatedAt` descending and
paginated by an **opaque cursor** rather than a page number — every pipeline
transition rewrites `updatedAt`, and offset paging over a list that reorders
itself while a user scrolls skips rows and repeats others.

**Requires:** `transcripts:read`

| Query | Meaning |
|---|---|
| `scope` | `owned`, `shared`, or `all` (default) |
| `status` | One top-level status |
| `q` | Case-insensitive title substring |
| `cursor` | `nextCursor` from the previous page |
| `limit` | 1–100, default 20 |

**Response:** `{ "data": { "items": [...], "total": 42, "nextCursor": "…" | null } }`

`total` (issue #190) is how many transcripts **match the current filters**, ignoring
paging. It is counted over the same predicate the page is read with, minus the
keyset cursor clause, and both reads happen in one transaction — so it is
identical on page one and on every subsequent page of an unchanged filter set,
and a client can render "42 transcripts" once without watching the number fall as the
user pages. It is **not** "how many are left", and it is **not** `items.length`.

Each item carries an `access` field — `owner`, `editor` or `viewer` — describing
how **this caller** reaches that row, not the owner's relationship to it.

#### GET /transcripts/summary
Four lists and four counts in one request, for the home page: `inProgress`,
`recent` (eight), `sharedWithMe` (eight), `failed` (eight) and
`counts: { owned, shared, inProgress, failed }`. Exists so the home page
renders in one round trip rather than five.

`failed` is the home page's "Needs attention" section (issue #171, epic #166):
the caller's **own** failed transcripts, newest first. It is **owner-scoped**,
unlike `inProgress`, which unions the caller's shares — retry is owner-only, so
a transcript somebody else owns is a failure this caller cannot act on.

⚠ `counts.failed` is the **true total**, never the length of `failed`. A caller
with thirty failed recordings reads `30` in the count and eight rows in the
list; the cap is a property of the summary, not of how much is wrong. The full
set is `GET /transcripts?status=failed&scope=owned`.

**Requires:** `transcripts:read`

#### GET /transcripts/{id}
Metadata, speakers, all three pipeline statuses, `currentVersion`, and the role
the caller holds.

Carries a **weak ETag** — `W/"v<currentVersion>"`, or
`W/"v<currentVersion>-<fingerprint>"` once a speaker has been named (issue
#323) — and honours `If-None-Match` with a `304` carrying **no body**. Issue
#30's transcript view polls this route on an adaptive schedule while a
transcript is in flight; the ETag is what makes the common case — nothing has
moved — cost headers instead of a payload. It is *weak* because two responses
at the same version are semantically, not byte-for-byte, equivalent:
`updatedAt` moves when a poll writes `lastPolledAt`, and the version does not
identify that.

Naming an AI-detected speaker for the first time ("Speaker A" → "Orlo")
changes this response's `speakers` without moving `currentVersion` — it is an
identification, not a version (see `POST /operations` below) — so the
validator carries a **fingerprint**: the first twelve hex digits of a SHA-256
over the sorted `speakerIdentities` map, present only while that map is
non-empty. Every ETag issued before issue #323 stays a valid `W/"v<n>"`.
Treat the whole value as **opaque** — never parse a version number out of
it.

Weak comparison is used, which is the only comparison RFC 9110 permits for
`If-None-Match`, so `"v3"` from a proxy that stripped the prefix still matches
`W/"v3"`, and `*` and comma-separated lists both work.

**Requires:** `transcripts:read`, plus `view` access. **404**, never 403, with
no access.

`sourceSizeBytes` is a **decimal string**, not a number: a multi-gigabyte
recording is the ordinary case here and `JSON.stringify` throws on a BigInt
rather than rounding it.

`recordedAt` (issue #352) is on this response and on every list/summary item
too: when the recording was made, ISO 8601, defaulting to the upload instant
and correctable by the owner or an editor through `PATCH /transcripts/{id}`
below. It is the meeting date connected knowledge reads, deliberately distinct
from `createdAt` (the upload instant) and never versioned.

#### GET /transcripts/{id}/segments
Every segment in reading order, **without word timings** — those are the single
largest thing in this schema, and a segment list carrying them would be tens of
megabytes for a view that renders text. Same weak ETag and 304 as the detail
route.

**Requires:** `transcripts:read`, plus `view` access

#### GET /transcripts/{id}/words?fromMs&toMs
Per-word start, end and confidence for every segment overlapping
`[fromMs, toMs)`, for word-level highlighting during playback.

A **window**, never the whole transcript: a ten-hour recording's word index is
hundreds of megabytes. `toMs` defaults to five minutes past `fromMs` and is
capped at thirty minutes past it; a wider request is **silently narrowed**
rather than refused, and the response echoes the window actually served.

Segments are selected by **overlap**, not containment — one straddling the
window's start carries the words the player is about to highlight.

**Requires:** `transcripts:read`, plus `view` access

#### GET /transcripts/{id}/audio
A short-lived signed GET for the audio: the small, seekable playback rendition
when one is ready, the original upload otherwise. Six-hour TTL, because an
`<audio>` element holds the URL for as long as somebody is listening and a
three-hour recording outlives a one-hour URL halfway through.

`kind` (`playback` | `original`) says which file was signed, so a client can
decide whether to trust the browser to play it.

**Requires:** `transcripts:read`, plus `view` access

#### PATCH /transcripts/{id}
Renames the transcript, sets when it was recorded, or both. **Not versioned**:
a title and a recording date are metadata about the recording, not content of
it, so recording either as a version would put a no-op in the edit history
that a later restore could "undo" into a name or date nobody chose.

**Body:** `{ title?, recordedAt? }` — at least one required. `recordedAt` is
ISO 8601 **with an explicit offset** (`z.iso.datetime({ offset: true })`), the
same field every list/summary/detail response now carries: when the recording
was made, defaulting to the upload instant and readable/writable by the owner
or an editor. It is the meeting date connected knowledge reads (`docs/specs/
ontology.md` §5.4) — never the upload date, which is what `createdAt` already
means.

**Response:** `200` with the full `TranscriptDetail`, ETag unchanged
(`W/"v<currentVersion>[-fingerprint]"` — neither field moves `currentVersion`).

| Status | When |
|---|---|
| `400` | Empty body; an invalid or offset-less `recordedAt`; `recordedAt` before `1970-01-01T00:00:00Z`; `recordedAt` more than 24 hours after the server's clock ("A recording cannot be dated in the future.") |
| `404` | No access — unchanged posture, never 403 |

A changed `recordedAt` writes an audit row `transcript.recorded_at_changed`
with `{ previous, next }`, because this date drives graph dating and "who
re-dated this meeting?" should have an answer. A title-only change stays
unaudited, as today.

**Requires:** `transcripts:write`, plus `edit` access (owner or `editor` share)

#### DELETE /transcripts/{id}
Owner only. Moves the transcript to `deleting` and queues `transcript.purge`,
which removes **every** managed storage object it ever owned — the original
upload, the playback rendition, the gzipped raw provider result, every snapshot,
every export — deletes the provider's own copy if it still holds one, and only
then deletes the rows.

`deleting` is a real, visible status rather than an immediate row delete because
purging multi-gigabyte objects and calling a third party's delete endpoint is
long-running work. **There is no path back.**

**Requires:** `transcripts:write`, plus `own` access · **Response:** `204`

#### POST /transcripts/{id}/retry
Owner only. Re-runs the stage that failed — and **the stage is derived from the
row, not chosen by the caller**: a transcript the provider already accepted is
re-polled, and only one that never got a provider job is re-submitted. Letting
a client name the stage would allow a second remote job, and a second bill, for
one recording.

The audio is not re-uploaded; it is still in storage. **409** when it is not, or
when the transcript is already complete, still uploading, or being deleted.

**Requires:** `transcripts:write`, plus `own` access

#### POST /transcripts/{id}/cancel
Owner only. Cancels the job on the provider when the provider supports
cancellation, and marks the transcript `failed` / `cancelled` **either way** — a
vendor that will not answer must not stop the owner from stopping waiting. A
cancelled transcript can be retried, which re-submits rather than polling the
abandoned remote job.

**Requires:** `transcripts:write`, plus `own` access

#### POST /transcripts/{id}/operations
Apply up to **200 correction ops in one transaction** and record them as a new
version. This is the write half of *"AI proposes. The user controls the truth."*

**Body:** `{ baseVersion, clientBatchId, ops[] }` ·
**Response:** `{ version, summary, idempotentReplay, speakers[], segments[], merges[] }`

| Op | Payload |
|---|---|
| `segment.update_text` | `{ segmentId, rev, text }` |
| `segment.set_speaker` | `{ segmentId, rev, speakerId }` |
| `segment.split` | `{ segmentId, rev, atWordIndex \| atCharOffset, newSpeakerId? }` — exactly one of the two positions |
| `segment.join` | `{ segmentIds: [a, b], revs: [ra, rb] }` — **adjacent only** |
| `segment.delete` | `{ segmentId, rev }` |
| `speaker.rename` | `{ speakerId, rev, displayName }` |
| `speaker.create` | `{ displayName }` |
| `speaker.merge` | `{ sourceIds[], targetId, keepName? }` |
| `transcript.find_replace` | `{ find, replace, matchCase?, wholeWord?, speakerId? }` |

**`transcript.find_replace` is expanded server-side into concrete
`segment.update_text` ops before the version is recorded.** That is the
load-bearing decision: a version that recorded the abstract call would replay
through a *future* matcher, so a Unicode table update or a bug fix in
word-boundary detection would silently change what a version from last year says
happened. Matching is **literal — never a regular expression** (ReDoS, and the
wrong tool for somebody correcting a misheard name), with optional case
sensitivity and **Unicode-aware** whole-word boundaries: a search for `os` does
not match inside `José`, which a `\b`-based implementation gets wrong.

Server-assigned identity is chosen **before** recording, never at replay time —
a split's `newSegmentId` and resolved `atWordIndex`, a `speaker.create`'s
`speakerId` and `colorIndex` — so replaying a version produces the same ids at
the same seams.

**A batch made only of `speaker.rename` ops that each identify a
still-placeholder speaker ("Speaker A" → "Orlo"), or change nothing, does
not create a version** (issue #323). Naming a speaker is metadata about the
recording, not a correction of it, so it is written straight to the live
speaker and to `speakerIdentities`, without bumping `currentVersion`, `rev`,
or the version history. The response's `version` equals the transcript's
**current** version, unchanged, and `summary` reads `"Named Speaker A as
Orlo"` (joined with `; ` for more than one) or `"No changes"`. Such a batch is
still audited, as `transcript.speaker_identified`. Renaming an
already-identified speaker ("Orlo" → "Jonty") is an ordinary correction and
stays versioned as before, and any batch mixing an identification with
another op — including a text edit — is one version, exactly like any other
mixed batch. Stale-`rev` conflicts on this path answer the identical `409`
shape as a versioned batch's. A **versioned** rename that puts a speaker back
on its placeholder retires its identification, so history before that point
shows the placeholder again too — see `docs/specs/transcription.md` §4.6 for
the full rule and its edge case.

**Concurrency.** `baseVersion` is *informational* and may be stale; what
actually guards each write is the per-entity `rev` on every op, checked inside
the same transaction that writes. Two editors correcting **different** lines
both succeed. `current_version` is allocated by a conditional
`UPDATE … WHERE current_version = $n`, which is also the lock — the loser blocks
on the row, then re-applies against the winner's state.

| Status | When |
|---|---|
| `400` | An op that can never apply — a split that would leave a half empty, a join of non-adjacent segments, a merge naming its own target |
| `403` | The caller can view the transcript but does not hold `transcripts:write` |
| `404` | No such transcript, no share, or a `viewer` share |
| `409` | A stale `rev`. `details` carries `{ currentVersion, conflicts: [{ entity, id, current }] }`, naming **every** conflict at once so one re-fetch resolves them all; `current` is `null` for an entity another editor deleted |

**Idempotency.** A repeated `clientBatchId` returns the **original** result with
`idempotentReplay: true` and creates no second version, so a retry after a
dropped connection or a backgrounded tab is always safe.

**Word timings survive the edit.** Unchanged words keep the provider's own
times; changed ones are re-aligned by token LCS (a substitution inherits the
timing of the word it replaced, an insertion is interpolated between its
neighbours) and the segment becomes `wordsAlignment: interpolated`. A split
divides the word array and a join concatenates it, so both stay `exact` —
nothing was invented. A full retype falls back to `none` with times spread
evenly.

**`merges[]`** carries, per `speaker.merge`, each source speaker and the segment
ids that were on it — the half of an inverse merge a client cannot reconstruct
once the merge has happened.

**Requires:** `transcripts:write`, plus `edit` access

#### GET /transcripts/{id}/search?q&matchCase&wholeWord&speakerId&limit
Every occurrence of `q`, with the segment it is in, where in the media that
segment starts, the offsets inside its text and a short excerpt. The same
literal matcher `transcript.find_replace` uses, so the preview and the
replacement can never disagree about what counts as a hit.

`total` is always the **exact** number of occurrences even when `matches` was
truncated to `limit` (default and maximum 500) — a preview that under-reported
would understate what a replacement is about to rewrite.

**Requires:** `transcripts:read`, plus `view` access

#### GET /transcripts/{id}/versions?cursor&limit
Every save, newest first, cursor-paginated: `{ version, kind, summary, author,
restoredFromVersion, hasSnapshot, opCount, createdAt }`.

**`author: null` means the AI**, not a missing value — version 1 is
`kind: ai_original` and is the provider's own output. It is permanent for the
life of the transcript; nothing in this API ever deletes a version row.

**Requires:** `transcripts:read`, plus `view` access

#### GET /transcripts/{id}/versions/{version}
The transcript as it stood at that version: the nearest snapshot at or before
it, with every later version's ops replayed through **the same pure reducers the
live edit path uses**. Segments come back **without word timings**, exactly as
`GET /transcripts/{id}/segments` does.

**409** while a version older than the first snapshot is still unreachable:
version 1 cannot be rebuilt from ops (it is what the provider *said*, not a
change to anything), so it becomes reachable once its `transcript.snapshot` job
has run.

**Requires:** `transcripts:read`, plus `view` access

#### POST /transcripts/{id}/versions/{version}/restore
**History is never rewritten.** A restore records a *new* version
(`kind: restore`, `ops: [{ op: "restore", fromVersion }]`,
`restored_from_version`), replaces the current-state tables with that version's
content in one transaction, and queues a snapshot. Every version in between —
including the one that existed immediately before the call — stays exactly as it
was, and **version 1, the AI original, is always retrievable**.

**Body:** `{ baseVersion }`, and unlike `POST /operations` it **must equal the
transcript's current version**: a correction batch carries a `rev` on every op
that says what it expects, and a restore carries no such thing, so a stale view
means asking to discard edits the caller has never seen. **409** otherwise, and
**409** for restoring the version that is already current.

**Requires:** `transcripts:write`, plus `edit` access

#### GET /transcripts/exporters
Every registered export format, with the options it accepts. Issue #28.

```json
{
  "data": {
    "exporters": [
      {
        "format": "json",
        "label": "JSON",
        "mimeType": "application/json",
        "extension": "json",
        "options": [
          {
            "key": "includeWords",
            "label": "Include word timings",
            "description": "Adds per-word start, end and confidence to every segment. Much larger, and only useful to something that lines the text up against the audio.",
            "type": "boolean",
            "default": false
          }
        ]
      }
    ]
  }
}
```

**Build the export UI from this response, not from a list of formats compiled
into a client.** The whole point of the exporter registry (spec §8.1) is that
adding a format is one new class on the server: a deployment that registers a
`docx` exporter offers it here, with its own options, and nothing in any client
changes. An option's `key` is what goes inside `options` on the request below;
`default` is the value used when the request omits it.

**Requires:** `transcripts:read`

#### POST /transcripts/{id}/exports
Render one version of this transcript into one format.

**Body:** `{ format, version?, options? }`. `version` defaults to the
transcript's current version and may be **any version in the history** — the
export contains *that* version's content, not the current one. `options` is
validated against the chosen format's own schema from `GET /transcripts/exporters`.

Two success codes, and they mean different things:

| Status | Meaning |
|---|---|
| **202** | No matching export existed; a render has been queued. Poll `GET /transcripts/{id}/exports/{exportId}` |
| **200** | An export of the same version, format and options already exists and has not expired. It is returned as-is; nothing was rendered |

The body carries `reused` for a client that cannot see the status line (a fetch
wrapper that unwraps `{ data }`, a proxy that rewrote it).

```json
{
  "data": {
    "id": "e7c1…",
    "transcriptId": "9f3a…",
    "version": 4,
    "format": "markdown",
    "options": { "includeTimestamps": true, "mergeConsecutive": false },
    "status": "pending",
    "reused": false,
    "mimeType": "text/markdown; charset=utf-8",
    "filename": "Weekly sync (v4).md",
    "sizeBytes": null,
    "error": null,
    "downloadUrl": null,
    "downloadExpiresAt": null,
    "expiresAt": "2026-09-21T12:00:00.000Z",
    "createdAt": "2026-09-14T12:00:00.000Z"
  }
}
```

**There is no synchronous path, at any size.** Every export is a
`transcript.export` job (`5m / 2 attempts`, priority `−10`). Spec §8.5 rejects a
size threshold explicitly: it is two code paths for the same operation, and the
inline one breaks the day a short recording turns out to have a dense correction
history, at the one moment nobody is watching for it. It also means an export
survives the phone that asked for it being backgrounded.

**Reuse is content-addressed**, on `sha256({ format, version, options })` —
plus, since issue #323, a fingerprint of `speakerIdentities` whenever that map
is non-empty, because naming a speaker changes what the same version renders
(§4.6) without a fresh render request otherwise being able to tell — with the
options **as parsed** — so `{}` and an explicit set of every default are the
same export and share one render. A `failed` row is **never** reused: a retry
must actually retry.

**400** for an unknown `format` (the message names the ones that exist) and for
an option the chosen format does not accept — an unknown key is refused rather
than silently ignored, because a stripped key would render without the option
and report success. **404** for a version that does not exist, and for no access.

**Requires:** `transcripts:read`, plus **view** access — an `editor` or `viewer`
share both satisfy it. Taking a conversation you were shown out of this
application is a read.

#### GET /transcripts/{id}/exports/{exportId}
The export's status, and — once `status` is `ready` — a short-lived signed
`downloadUrl` that serves the file as an attachment named
`<title> (v<n>).<ext>`. The `Content-Disposition` is signed **into** the URL, so
the filename cannot be added by a client afterwards and the URL should be handed
to the browser rather than fetched.

Poll while `status` is `pending`. A `failed` export carries the reason in
`error`; requesting the same export again queues a fresh render.

**Exports expire after 7 days**, and `transcripts.housekeeping` deletes both the
row and the file. Nothing is lost — an export is a byte-for-byte reproducible
artifact of a specific version and a specific set of options, so requesting the
identical export again produces the identical file.

**404** for an export id belonging to a different transcript: the lookup is
scoped by `transcriptId`, which *is* the authorisation.

**Requires:** `transcripts:read`, plus view access

#### Name Checks

AI-assisted detection of speech-recognition errors in names — epic #326.
After a speaker is renamed "Orlo," the transcript text still says what the
provider heard: "Rolo," "Or low." A name check finds spans that are probably
a mis-hearing of a known name and **proposes** a fix; nothing in the
transcript changes until a proposal is accepted. Full design — the phonetic
retrieval pass, the optional thorough discovery pass, LLM adjudication and
its over-correction guard, cost scaling, and the apply/stale/conflict
mechanics — is
[`docs/specs/transcript-name-correction.md`](specs/transcript-name-correction.md).

Five routes, sharing this section's permission pair and access posture
exactly: `transcripts:read` + view access for reads, `transcripts:write` +
edit access for writes, and **no access is a 404, never a 403**.

#### POST /transcripts/{id}/name-checks
Queues a `transcript.name_check` job. **202**, body carries the queued run
and its cost `estimate`.

**Requires:** `transcripts:write`, plus edit access

**Request:**
```json
{ "mode": "standard", "terms": ["Avalon"], "speakerIds": ["…"] }
```

`mode` is `standard` (verifies phonetic candidates only) or `thorough`
(additionally has the model read the whole transcript for mis-hearings a
phonetic match misses — several times the tokens, on the caller's own
provider account). `terms` and `speakerIds` are both optional: the names
checked for are the display names of the selected speakers (default every
speaker; generic labels like "Speaker A" are skipped), plus `terms`, plus the
transcript's own upload `keyterms`.

**400** when that combination leaves nothing to check, or an unknown speaker
id is given. **409** with `details.reason`: `ai_not_configured` (the
deployment has no AI provider configured), `ai_key_missing` (the caller has
not saved a key — a check runs on **their own** provider account),
`name_check_running` (one is already pending or running for this
transcript), or `transcript_not_ready`.

#### GET /transcripts/{id}/name-checks/estimate?mode
What `POST /name-checks` of the given `mode` (default `standard`) would cost
— input tokens, provider requests, candidate count — without creating
anything. Needs no API key (counting is free); still **409**
`ai_not_configured` when the deployment has no AI provider. A **lower bound**
for `thorough` mode: discovery's own findings are adjudicated too, and how
many there will be is exactly what discovery finds out.

**Requires:** `transcripts:read`, plus view access

#### GET /transcripts/{id}/name-checks/latest
The most recent run for this transcript (`run: null` if none has ever run),
its **pending** suggestions in reading order, and counts by status. Poll this
while `run.status` is `pending` or `running`.

**Requires:** `transcripts:read`, plus view access

**Response:**
```json
{
  "data": {
    "run": { "id": "…", "mode": "standard", "status": "ready", "suggestionCount": 3, "…": "…" },
    "suggestions": [
      {
        "id": "…", "segmentId": "…", "original": "Or low", "replacement": "Orlo",
        "confidence": 0.94, "source": "phonetic", "preview": "…said Or low was right…", "stale": false
      }
    ],
    "counts": { "pending": 3, "accepted": 0, "rejected": 0, "stale": 0 }
  }
}
```

Each suggestion's `start`/`end` and `preview` are computed against the
segment's **current** text, relocated when the line was edited since the
check ran (`original` still occurs exactly once as a whole word); `stale:
true` means it could not be relocated and applying it will skip it.

#### POST /transcripts/{id}/name-checks/{checkId}/apply
Writes the named **pending** suggestions into the transcript as ordinary
corrections: one `segment.update_text` op per affected line, through the same
path as `POST /api/transcripts/{id}/operations`, recorded as a new version
("Applied N AI name corrections"), in batches of up to 200 lines.

**Requires:** `transcripts:write`, plus edit access

**Request:**
```json
{ "suggestionIds": ["…", "…"] }
```

**Response:** the applied/stale counts, the transcript's new `version`, and
every segment/speaker (the same shape `POST /:id/operations` returns), so a
client can adopt the new state without a second fetch. A suggestion no longer
uniquely locatable in the current text is marked `stale` and skipped rather
than failing the call; so is one overlapping another suggestion in the same
request. Suggestions that are not `pending`, or belong to another check, are
ignored. A **409** from a concurrent edit is passed through unchanged (see
`POST /:id/operations`); suggestions not yet applied stay pending.

#### POST /transcripts/{id}/name-checks/{checkId}/reject
Marks the named pending suggestions `rejected`. The transcript is not
touched.

**Requires:** `transcripts:write`, plus edit access

**Request:**
```json
{ "suggestionIds": ["…", "…"] }
```

**Response:**
```json
{ "data": { "rejected": 2 } }
```

---

#### The three export formats

| Format | What it is |
|---|---|
| `json` | The **public, versioned export schema** published as [`docs/specs/transcript-export.v1.schema.json`](specs/transcript-export.v1.schema.json). Every document carries a literal `schema` field — that file's `$id` — and a consumer switches on it rather than assuming the shape of an unversioned blob. The contract is permanent: a field is added, never removed or repurposed, and a breaking change ships as a **v2** schema with its own `$id` beside this one. `transcript.recordedAt` (the meeting date) is an optional field added under that rule; older files lack it, and `POST /transcripts/imports` then uses `createdAt` |
| `markdown` | YAML front matter (title, date, duration, speakers, version) then `**Speaker** · 00:01:23` paragraphs. Every interpolated value is escaped for Markdown's own specials, because a speaker name and a line of speech are text, not markup |
| `pdf` | pdfkit, streamed, with bundled Noto faces: a cover block (title, date, duration, participants with talk time), speaker names in their own colours, a timestamp margin, a running header, and a footer reading `Page x of y · Version n · Exported from <app>` |

**CJK and right-to-left scripts are a documented v1 limitation of the PDF**, not
a silent gap: the bundled Noto Sans covers Latin, Greek and Cyrillic and has no
CJK glyphs, and pdfkit performs no bidirectional reordering. Both are fixed by
bundling the relevant Noto families and adding a bidi pass, and are out of this
epic's scope.

#### Snapshots, and what they are for

A snapshot is a **compaction of replay work, never a second source of truth**.
`transcript.snapshot` writes a gzipped JSON copy of a version's materialized
state to a managed object and links it from `snapshot_object_id`. Policy: always
for version 1 and for every restore; otherwise after **50 versions or 1 MB of
accumulated ops** since the last snapshot, whichever comes first. It is **never
taken inline** — `POST /operations` enqueues it and returns as soon as its own
transaction commits.

The job reads `current_version` and the state together inside one
`REPEATABLE READ` transaction and attaches the snapshot to the version that read
actually saw, not to the one its payload named: a snapshot labelled v7
containing v9's segments would be a lie `materialize()` would faithfully replay
ops on top of.

#### The pipeline behind these routes

Completing the upload raises an event whose listener **only enqueues** — it
never calls the provider inline, which would be a multi-minute network call with
no job row, no timeout, no retry and no visibility in `GET /admin/jobs`. Eight
job types carry the work; all of the ones that talk to the provider are
**server-only**, because the provider API key is a long-lived, account-level
secret no per-job broker can narrow.

| Job type | Profile | What it does |
|---|---|---|
| `media.audio.transcode` | issue #26 | The small, seekable playback rendition |
| `transcription.submit` | `2h / 3 attempts` | Presigns the input **when the job runs**, submits, records the provider handle immediately. Idempotent on that handle |
| `transcription.poll` | `2m / 5 attempts` | Re-enqueues itself with `skipDedup: true`. First delay `clamp(duration × 0.05, 30s, 5m)`, then ×1.5 to a 5-minute cap. Hard deadline `submittedAt + max(6h, 3 × duration)` |
| `transcription.ingest` | `15m / 3 attempts` | Writes speakers, segments, version 1 (`ai_original`) and `status: ready` in **one transaction**; stores the raw provider JSON gzipped for provenance; deletes the provider's copy |
| `transcript.snapshot` | `10m / 3 attempts` | A point-in-time copy of a version's materialized state, read under `REPEATABLE READ`. Server-only: the whole job is a multi-table consistent read |
| `transcript.export` | `5m / 2 attempts` | Renders one version into one format and writes it as a managed object. Priority **−10** — somebody is watching a spinner. Server-only in v1 **not** under one of rule 2's exemptions but because the renderers live in the API: a second copy in the CLI would make the output depend on which executor claimed the job |
| `transcript.purge` | deployment default | Everything a deleted transcript owned |
| `transcripts.housekeeping` | deployment default | Restarts a lost poll chain, fails transcripts whose upload was cleaned up, expires exports. Enqueued by a ten-minute cron that only enqueues |

**Domain failures do not spend a job attempt.** A bad API key, a file the
provider rejects, or the provider's own terminal error all set `failureReason`
and `status: failed`, and the **job returns normally** — it did its job
correctly by recognising the outcome, and retrying would re-ask a question whose
answer cannot change. A `429` throws `RateLimitError` and is deferred through
one shared throttle bucket across submit, poll and ingest, because all three
share one vendor account and one rate-limit budget; the transcript's own status
does not change, so from the owner's point of view a rate limit is invisible
backoff rather than a failure.

Two notifications reach the **owner alone**, never a permission fan-out:
`transcripts.transcript_ready` after ingest commits, and
`transcripts.transcript_failed` carrying the reason and a link to the retry
action. Neither is `mandatory` — being told your own upload finished is a
courtesy a user who transcribes twenty files a day may reasonably mute.

#### Sharing: platform grants, and four deprecated adapters (issue #485)

A transcript share is a row of the platform sharing slice's `grants` table
(`resourceType: "transcript"`, a user grantee, role `viewer` or `editor`).
Clients use the platform's routes, which are documented in the generated
OpenAPI reference under the `Sharing` tags and gated on `sharing:read` /
`sharing:write`:

| Route | Use |
|---|---|
| `GET /api/grants?resourceType=transcript&resourceId=…` | who a transcript is shared with (the owner only; a `share`-action holder) |
| `POST /api/grants` | share: `{ resourceType: "transcript", resourceId, grantee: { kind: "user", email }, role }`; sharing again changes the role |
| `PATCH /api/grants/{id}` | change the role |
| `DELETE /api/grants/{id}` | revoke; a grantee may always revoke their own grant ("leave") |
| `GET /api/grants/shared-with-me?resourceType=transcript` | the transcripts shared with the caller |

Only user grants of the roles `viewer` and `editor` are accepted for this
type: a group or link grant is a `422 ROLE_NOT_GRANTABLE`. A caller with no
access to a transcript gets the same `404` as for a missing one, and `write`
(`editor`) also needs `transcripts:write`.

The four routes below keep working for **one release** and are marked
`deprecated` in OpenAPI. They are thin adapters over the same grants with the
request and response shapes, status codes and 404 bodies they always had
(`:userId` is the *recipient's* user id; a share's `id` is now the grant's id).

| Route | Behaviour |
|---|---|
| `GET /api/transcripts/{id}/shares` | owner only; `{ items: [{ id, userId, email, displayName, role, grantedById, createdAt }] }`, oldest first. `404` for a non-owner (body `Transcript not found`) |
| `POST /api/transcripts/{id}/shares` | owner only, `transcripts:write`; body `{ email, role }`; `201` with the share. An unknown, deactivated or foreign address is `404` "No user with that email"; your own address is `400`; a run of misses is `429` |
| `PATCH /api/transcripts/{id}/shares/{userId}` | owner only, `transcripts:write`; body `{ role }`; `404` if that user holds no share |
| `DELETE /api/transcripts/{id}/shares/{userId}` | `204`. The owner revokes anybody; a recipient passes their own id to leave (`transcripts:read` is enough) |

The recipient of a new share or a promotion gets the platform's
`sharing.shared_with_you` notification (this replaces
`transcripts.transcript_shared`); a demotion and a revocation are silent.

---

### Transcription

Speech-to-text configuration — issue #23, epic #19. Two surfaces with two very
different audiences:

* `/transcription-settings` (Admin) is gated on `system_settings:read` /
  `system_settings:write`. **Not a permission pair of its own**, and
  deliberately so: this configuration IS a namespace (`transcription`) of the
  `global` `system_settings` row that `system-settings.controller.ts` already
  gates on exactly those strings, so a separate pair would make the same bytes
  reachable under two different authorities. (Contrast `push:*`, which was
  split out because rotating a VAPID key has a blast radius that should not
  ride along with routine settings edits. Deleting a transcription API key
  stops future jobs and destroys nothing already stored.)
* `/transcription/config` is readable by **any authenticated user** — a narrow
  capability probe, exactly like `GET /notifications/config`, because the users
  the capability governs do not hold `system_settings:read`.

**The provider API key is never returned by any endpoint below.** It lives in
the encrypted credential store at `(purpose 'transcription', name '<providerId>')`
— one row per provider, so switching vendors does not mean re-entering a key
that already works. Every response carries only a masked `keyStatuses[]` entry
(`configured`, `hint`, `updatedAt`, `updatedByUserId`). **Submitting `apiKey`
empty, or omitting it, preserves the stored key**; erasing is the dedicated
`DELETE` below and nothing else.

#### GET /transcription-settings
The stored policy, a masked key status for every registered provider, and the
provider catalogue (capabilities and form-field descriptors) the admin page
renders itself from — so adding a provider costs no frontend change.

AssemblyAI's `speechModel` field stays a plain string but is read as a
**comma-separated, ordered list** of model ids (e.g.
`"universal-3-5-pro, universal-2"`), sent to the vendor as its `speech_models`
array — AssemblyAI falls back through the list by language support. The
retired singular ids `universal`, `best`, `nano` and `slam-1` (case-insensitive)
are dropped on read; if nothing remains, the default list
`universal-3-5-pro, universal-2` is sent, so an existing deployment's stored
`"universal"` keeps working with no migration (2026-09-14, issue #95 — see
`docs/specs/transcription.md` §2.7).

`abandonedUploadHours` (default 3, 1–720) is how long a transcript's source
upload may sit idle — no part-URL batch, no status poll — before
`transcripts.housekeeping` purges the transcript. Measured from the source
object's `updated_at`, i.e. last upload activity, never from when the
transcript was created (issue #322; see `docs/specs/transcription.md` §1.5.8).

**Requires:** `system_settings:read`

**Response:**
```json
{
  "data": {
    "settings": {
      "enabled": true,
      "provider": "assemblyai",
      "providers": {
        "assemblyai": { "region": "us", "speechModel": "universal-3-5-pro, universal-2" }
      },
      "audioDelivery": "presigned_url",
      "presignedUrlTtlMinutes": 360,
      "deleteRemoteAfterIngest": true,
      "defaultLanguage": null,
      "transcodeNodeOffloadEnabled": true,
      "abandonedUploadHours": 3,
      "playback": { "bitrateKbps": 64 }
    },
    "keyStatuses": [
      {
        "providerId": "assemblyai",
        "configured": true,
        "hint": "••••2b3c",
        "updatedAt": "2024-01-01T00:00:00.000Z",
        "updatedByUserId": "uuid"
      }
    ],
    "providers": [
      {
        "id": "assemblyai",
        "label": "AssemblyAI",
        "capabilities": {
          "diarization": true,
          "wordTimestamps": true,
          "languageDetection": true,
          "speakersExpectedHint": true,
          "acceptsUrl": true,
          "acceptsUpload": true,
          "maxInputBytes": 5368709120,
          "maxDurationMs": 36000000,
          "acceptedMimeTypes": ["audio/mpeg", "audio/wav"],
          "remoteDelete": true,
          "cancel": false
        },
        "fieldDescriptors": [
          {
            "key": "region",
            "label": "Region",
            "type": "select",
            "options": [
              { "value": "us", "label": "United States" },
              { "value": "eu", "label": "European Union" }
            ],
            "required": true,
            "defaultValue": "us"
          }
        ]
      }
    ],
    "version": 5,
    "updatedAt": "2024-01-01T00:00:00.000Z",
    "updatedBy": { "id": "uuid", "email": "admin@example.com" }
  }
}
```

---

#### PUT /transcription-settings
Updates the configuration. **Every settings field is optional** — send only
what changed, including one field inside a nested block
(`{ "playback": { "bitrateKbps": 96 } }` is a legal body). Writes go through
`SystemSettingsService.patchSettings`, so the merge, the validation, the
unknown-key preservation and the version counter are the `global` row's own.

`apiKey` is **write-only**: send it to set or rotate the key for the provider
being saved, and **omit it or send it empty to keep the stored one**. It never
reaches `system_settings` and never appears in a response or an audit row.

**Requires:** `system_settings:write`

**Headers:** `If-Match: <version>` (optional) — expected `version` for
optimistic concurrency; use `0` to assert nothing is stored yet, or omit to
overwrite unconditionally.

**Request Body:**
```json
{
  "enabled": true,
  "provider": "assemblyai",
  "providers": { "assemblyai": { "region": "eu", "speechModel": "universal-3-5-pro, universal-2" } },
  "deleteRemoteAfterIngest": true,
  "defaultLanguage": null,
  "apiKey": "..."
}
```

**Response:** the settings, re-read from storage, in the `GET` shape above.

**Error Cases:**
- 400 Bad Request - Validation error, or an `apiKey` with no provider named and none stored (keys are stored per provider, so there would be nowhere to put it)
- 409 Conflict - Version mismatch (`If-Match` did not match the stored version)

---

#### POST /transcription-settings/test
Probes the provider with the supplied key, or with the stored key when none is
supplied. **The supplied key does not need to have been saved** — proving a key
before committing it is the workflow this endpoint exists for.

⚠ **This returns HTTP 200 even when the probe failed.** A refused probe is a
successful diagnosis, and it is the reason the endpoint exists: read `ok`, and
show `detail`, which distinguishes "the key is wrong, or belongs to the other
region", "the account is rate-limited" and "the endpoint was unreachable" —
three different fixes. Treating 200 as "the credential works" reports success
for every misconfiguration there is. The call is audited (outcome only, never
the key).

**Requires:** `system_settings:write` — probing is side-effecting (it spends a
request against a third party using a credential), and `:read` is held by
anyone who may look at settings. Looking is not probing.

**Request Body:**
```json
{ "provider": "assemblyai", "region": "eu", "apiKey": "..." }
```

**Response:**
```json
{
  "data": {
    "ok": false,
    "latencyMs": 88,
    "detail": "The EU endpoint rejected this API key (HTTP 401). Either the key is wrong, or it belongs to the other region — an AssemblyAI key is issued for one region and is refused by the other in exactly this way."
  }
}
```

**Error Cases:**
- 400 Bad Request - Unknown provider, or no key supplied and none stored (which is a different thing from a failed probe)

---

#### DELETE /transcription-settings/credentials/{provider}
Erases the stored API key for one provider. **The only way to remove a key** —
submitting an empty `apiKey` on `PUT` preserves the stored one, deliberately,
because the form renders that box empty.

Idempotent: removing a key that is not there succeeds. **It does not change the
settings** — removing the active provider's key leaves `enabled` and `provider`
as they were, so a key rotation (delete, then paste the new one) is not an
outage.

**Requires:** `system_settings:write`

**Response:** `204 No Content`

**Error Cases:**
- 400 Bad Request - Unknown provider

---

#### GET /transcription/config
What this deployment can transcribe, for a client deciding whether to offer the
feature and what file to let a user pick.

`available` is `true` only when **all four** of these hold: transcription is
enabled, a provider is chosen, that provider is registered in this build, and
an API key is stored for it. Reporting anything less as available moves the
failure from a disabled button to a failed job minutes later.

The limits are still reported when a provider is chosen but has no key — so a
disabled control can say what it *would* allow — and are zero/empty when no
provider is chosen at all.

**No configuration detail is published here**: not the region, not the model,
not the delivery mode, and no part of the API key. A capability probe hands out
the capability, not the configuration behind it.

**Requires:** `transcripts:read` — which is org-scoped and granted to **all three org roles**,
`org_admin`, `contributor` and `viewer` (`apps/api/src/app-registrations/permissions.ts`), so this stays readable
by every ordinary account. That is the property the argument above depends on:
naming a real permission rather than "authenticated and nothing else" costs
nothing here precisely because the permission is universal, while
`system_settings:read` is not.

`keytermsSupported` and `maxKeyterms` (issue #327) say whether the active
provider accepts recognition-hint names/terms at upload and how many
`POST /api/transcripts` will actually forward (the smaller of this API's own
limit of 200 and the provider's own). `false`/`0` when unsupported or no
provider is chosen at all.

**Response:**
```json
{
  "data": {
    "available": true,
    "providerLabel": "AssemblyAI",
    "maxUploadBytes": 5368709120,
    "maxDurationMs": 36000000,
    "acceptedExtensions": [".mp3", ".m4a", ".wav", ".flac", ".mov"],
    "acceptedMimeTypes": ["audio/mpeg", "audio/m4a", "audio/wav", "audio/flac", "video/quicktime"],
    "keytermsSupported": true,
    "maxKeyterms": 200
  }
}
```

---

### Notes

Turning a transcript, another note, or an uploaded document into an
AI-generated, user-correctable document — issue #48 (epic #45), with export
added by issue #54. The design — the two state machines, prompt assembly and
the token budget, the streaming contract, the access model, and the full
privacy statement of what leaves this deployment and under whose account — is
[`docs/specs/notes.md`](specs/notes.md); this section only summarises it.

Two permissions, `notes:read` and `notes:write`, both **org-scoped and granted to
all three org roles including `viewer`**: generating a note is the core product action this
epic exists to enable, and a brand-new account's default role is Viewer. A
permission model that made a fresh signup unable to make their first note
would contradict the product's own onboarding.

**There is deliberately no `notes:read_any`**, not even for an admin. A note
is derived from somebody's private conversation, exactly like a transcript,
and no permission string for reading another user's note exists anywhere in
this design, for any role, ever. **A caller with no access gets 404, never
403** — a 403 would confirm that a specific note id exists, and the existence
of a private conversation's id is itself something a stranger has no business
learning.

**Every write that changes the body carries a version conflict, not a
silent overwrite.** `PATCH /notes/{id}` requires `baseVersion` alongside
`body`; a mismatch is a **409** whose `details` names the reason and, for a
stale version, the note's actual current version:

```json
{
  "statusCode": 409,
  "code": "CONFLICT",
  "message": "…",
  "details": { "reason": "stale_base_version", "currentVersion": 4 }
}
```

`details.reason` is one of `stale_base_version`, `already_current`,
`generating`, `deleting`, `template_required`, `ai_not_configured`,
`ai_key_missing`, or `derived_notes_exist` (§ per-endpoint below). Two tabs
editing the same note is the ordinary case this exists to protect, not an
exotic one.

**`GET /notes/{id}` carries a weak ETag**, `W/"v<currentVersion>"`, and
honours `If-None-Match` with a **304 carrying no body** — the same
`versionETag`/`matchesETag` helper `GET /transcripts/{id}` uses, imported
rather than reimplemented. It is *weak* because two responses at the same
version are semantically, not byte-for-byte, equivalent.

**A note carries `titleSource` beside its `title`** (issue #180, epic #163) —
where the name came from, so an AI titling pass can tell a name it may improve
on from one it must leave alone. Two rules fix it, and nothing else writes it:
a non-blank `title` sent to `POST /notes` is `user`, and **any** `PATCH
/notes/{id}` that changes the title is `user` — including one that changes the
body in the same call. A body-only save never touches it.

| Field | Values |
|---|---|
| `notes.status` | `draft` → `generating` → `ready`/`failed`, plus `deleting`. `draft` means "never generated even once"; a note that already produced content goes back to `generating`, never to `draft` |
| `notes.titleSource` | `user` — a person typed this name, so it is **sticky and never overwritten by an AI titling path**; `template` — nobody named the note and it inherited the template's name; `ai` — a titling pass named it from the generated content |
| `notes.bodyFormat` | `markdown` (default) or `plain_text` (issue #334) — how `body` is written. Read-only on every note endpoint: it is never sent by a client, only snapshotted from the generating template's own `bodyFormat` |
| `note_generations.status` | `pending` → `streaming` → `succeeded`/`failed` |

#### POST /notes
Creates the note **and** queues its generation in one call — the same shape
`POST /transcripts` has: what the user asked for is "a note from this
recording," not "a row I will later ask you to fill in." Every check runs
before anything is created, so a refused request leaves no half-made note
behind.

**Requires:** `notes:write`

**Request:**
```json
{
  "title": "Weekly sync notes",
  "templateId": "…",
  "source": { "type": "transcript", "transcriptId": "…" },
  "contextText": "Focus on decisions, not discussion.",
  "contextAttachmentIds": ["…", "…"],
  "model": "gpt-4o"
}
```

`contextAttachmentIds` (optional, issue #810) lists up to 10 object ids returned
by [`POST /notes/context/attachments`](#post-notescontextattachments), in the
order the model should see them, no duplicates. Each must be yours and ready.
Documents' extracted text is rendered in the prompt's Context block under an
`Attached file: <name>` fence; images are sent as vision input and need a
vision-capable model.

`title` defaults to the template's name — sending one records `titleSource:
"user"`, omitting it records `"template"`. `source` is a discriminated union —
`{ "type": "transcript", "transcriptId" }`, `{ "type": "note", "noteId" }`, or
`{ "type": "document", "objectId" }` — exactly the three `NoteSourceType`
members. There is **no `body` field, and there never may be one**: a note's
first version is `ai_generated` by construction, so a client that could
supply the initial body could mint a note whose history claims the AI wrote
text a user pasted in. There is likewise **no `bodyFormat` field** (issue
#334): the note's body format is taken from `templateId`'s own `bodyFormat`
at generation time, never chosen by the caller independently of the template
that will actually produce the text.

**Response:** `201`
```json
{
  "data": {
    "note": { "id": "…", "status": "draft", "currentVersion": 0, "…": "…" },
    "generationId": "…",
    "jobId": "…",
    "providerId": "openai",
    "model": "gpt-4o"
  }
}
```

⚠ The generation is billed to **your** provider account, not the
deployment's. Watch it arrive on `GET /notes/{id}/stream`; it completes
identically with nobody watching.

**Error Cases:**
- `400` - The assembled prompt does not fit the model's context window (the message names the numbers), or the model is not one this deployment permits; or `details.reason: context_attachment_limit` (more than 10 attachments) or `context_attachment_unsupported_type`
- `404` - The caller cannot read the source, or the template is not theirs and not a built-in, or a `contextAttachmentIds` entry is not the caller's upload
- `409` - `ai_key_missing` (the caller has saved no API key) or `ai_not_configured` (the deployment has not enabled AI, or permits no model this build can run); `details.reason: context_attachment_not_ready` (a document is still extracting, or no text could be read from it); `details.reason: ai_model_no_vision` (an image is attached and the resolved model is known not to read images)

---

#### GET /notes
The caller's notes, `updatedAt` descending, paginated by an **opaque cursor**
— generation and every save rewrite `updatedAt`, so offset paging would skip
and repeat rows.

**Requires:** `notes:read`

| Query | Meaning |
|---|---|
| `status` | One of `draft`, `generating`, `ready`, `failed`, `deleting` |
| `sourceType` | `transcript`, `note`, or `document` |
| `sourceTranscriptId` / `sourceNoteId` / `sourceObjectId` | Every note generated from one specific source |
| `templateId` | Every note produced by one template |
| `q` | Case-insensitive title substring |
| `cursor` | `nextCursor` from the previous page |
| `limit` | 1–100, default 20 |

**Response:** `{ "data": { "items": [...], "total": 42, "nextCursor": "…" | null } }`

`total` (issue #190) is how many notes **match the current filters**, ignoring
paging. It is counted over the same predicate the page is read with, minus the
keyset cursor clause, and both reads happen in one transaction — so it is
identical on page one and on every subsequent page of an unchanged filter set,
and a client can render "42 notes" once without watching the number fall as the
user pages. It is **not** "how many are left", and it is **not** `items.length`.

**Template previews never appear here** — a preview has no note (`noteId:
null`) and creates none; this route reads `notes`. Each row carries an
`excerpt`, never the whole body: a plain-text summary with the markdown
syntax removed, prose first (headings, code, rules and bold-only label lines
are skipped; table rows are used only when the note has no prose, as
`Field: value`), at most 280 characters, cut on a word boundary with `…`.

Every row also carries **`sourceName`** (issue #192): the name of the
transcript, note or document the note was generated from, denormalised beside
`templateName` so a client renders "from *Q3 planning*" without a second
request. It is resolved for the whole page in a bounded number of queries — at
most one per source kind, never one per row.

⚠ **`sourceName: null` means "no name available", never "no source".** A
deleted source, a soft-deleted one, and one the **caller may no longer read**
all answer the same way: a transcript shared with a user and later unshared
leaves the note pointing at it forever, and every lookup here is scoped to what
the caller may actually see so that this field can never publish a title they
cannot otherwise reach. Clients render the category noun ("a transcript") for
`null`.

---

#### GET /notes/summary
Three lists and four counts in one request: `inProgress`, `recent` (eight),
`failed` (eight), and `counts: { total, ready, inProgress, failed }`. Exists
so the home page renders in one round trip rather than four.

**Requires:** `notes:read`

---

#### GET /notes/exporters
Every registered note export format, with the options it accepts. The export
dialog builds itself from this response rather than from a list compiled
into the client.

**Requires:** `notes:read`

**Response:**
```json
{
  "data": {
    "exporters": [
      {
        "format": "pdf",
        "label": "PDF",
        "mimeType": "application/pdf",
        "extension": "pdf",
        "options": [
          { "key": "includeProvenance", "label": "Include provenance header", "description": "…", "type": "boolean", "default": true }
        ]
      }
    ]
  }
}
```

---

#### GET /notes/exports/{exportId}/download
A short-lived (15 minute) signed URL that serves the rendered file as an
attachment named `<title> (v<n>).<ext>`, with `Content-Disposition` signed
**into** the URL. No note id in the path — the export names its own note, and
access is decided on that note. An export belonging to somebody else's note
answers the same **404** a non-existent export id gets.

**Requires:** `notes:read`

**Response:** `{ "data": { "url": "…", "expiresAt": "…", "filename": "…", "mimeType": "…", "sizeBytes": "…" } }`

**Error Cases:**
- `404` - No such export, not ready yet, expired, or no access to its note

---

#### GET /notes/{id}
The note as it stands: its `body`, `status`, `currentVersion`, which provider
and model produced the current text, and what it was generated from.

**Requires:** `notes:read`

**Response:** `304` on an `If-None-Match` match to `W/"v<currentVersion>"`, otherwise the note. `404` with no access — never 403.

`bodyFormat` (issue #334) is `markdown` or `plain_text` — how `body` is
written, snapshotted from the generating template at create/regenerate time
and carried on list, summary and version-detail responses too. `plain_text`
means "render this literally, never as Markdown" — the PDF/Word exporters and
the web note view both branch on it.

The note also carries **`originTranscript`** (issue #309) — the transcript it
was ultimately generated from, resolved server-side across a chain of source
notes so a client never has to walk `sourceNoteId` itself:

```json
{
  "originTranscript": {
    "id": "…",
    "title": "Q3 planning call",
    "durationMs": 1830000,
    "status": "ready",
    "playbackStatus": "ready",
    "via": "note_chain",
    "hops": 2
  }
}
```

`via` is `"direct"` (`sourceType: "transcript"`, `hops: 0`) or `"note_chain"`
(`sourceType: "note"`, walked up to `hops` intermediate notes, capped at 5).
**`originTranscript: null`** — for a document source, a chain longer than 5
notes, a cycle, an intermediate note the caller can no longer read (each must
be their own, not deleting or soft-deleted), or a transcript that is deleted,
`deleting`, or no longer shared with the caller. It is all-or-nothing: there
is no partial object, and any break in the chain answers `null` for the whole
field rather than a title with no id or an id the caller may not follow.

The note also carries **`contextAttachments`** (issue #810): the files attached
as context, in the order the model sees them, each `{ objectId, kind,
filename, mimeType }` with `kind` `document` or `image`. `[]` when there are
none. Like `originTranscript` and `contextText` it is detail-only: on this
response and on create, update, regenerate, restore and retitle, never on
`GET /notes` or `GET /notes/summary` rows.

⚠ **`originTranscript` is detail-only** — it is on this response and on
create/update/regenerate/restore/retitle, and deliberately **not** on
`GET /notes` or `GET /notes/summary` rows, where resolving it per row would
be an N+1. See [`docs/specs/notes.md`](specs/notes.md) §4.8.

---

#### GET /notes/{id}/source
A short-lived (15 minute) signed URL that serves the original file a note was
imported from (docx, pptx, pdf, md, txt) as an attachment under its original
file name (sanitized), with `Content-Disposition` signed into the URL. Offered
for a note whose `sourceType` is `document`.

**Requires:** `notes:read`

**Query:** `version` (optional integer) — a version of the note, default the
current one. Versions do not record their own file: the version must exist and
the file served is the one the note currently points at.

**Response:** `{ "data": { "url": "…", "filename": "…", "mimeType": "…", "expiresAt": "…" } }`

**Error Cases:**
- `404` - No such note or version, not the caller's note, the note was not imported from a document, or the stored file is gone (never 403)

---

#### GET /notes/{id}/versions
Every save, newest first, cursor-paginated. `author: null` means the AI —
version 1 is always the provider's own output. Nothing in this API ever
deletes a version row short of the note being purged. Each row carries its
own **`bodyFormat`** (issue #337) — see below.

**Requires:** `notes:read`

---

#### GET /notes/{id}/versions/{version}
The note **as it was** at this version, in full — a stored full-body
snapshot, not an operation-log replay: a note is a page or two of prose, so
every version holds the whole body. **Version 1 is always retrievable.**

**Requires:** `notes:read`

**`bodyFormat` is this version's own format** (issue #337), fixed when the
version was written — not a live read of the note's current `bodyFormat`. A
generation commit records the template's format; a manual edit records the
note's current format; a restore records the *restored* version's own
format. So a note whose current format differs from what an older version
was actually written in — a regenerate that switched the generating
template's `bodyFormat` — still reports each older version with the format
it was actually written in, and restoring that version brings its format
back onto the note along with its body (see `POST
/notes/{id}/versions/{version}/restore` below). Before issue #337,
`note_versions` carried no format column of its own and every version was
reported with the note's current format instead; the column is now
backfilled `'markdown'` for every pre-#337 version.

---

#### GET /notes/{id}/context
#### GET /notes/{id}/generations/{generationId}/context
The exact system prompt and user message a generation sent to its AI
provider (issue #307), recorded immediately before the request — so a
generation that failed still shows what it asked. The first form reads the
note's **current** generation; the second reads any generation of this note
by id. Neither is included in `GET /notes/{id}`, and neither carries an
ETag.

**Requires:** `notes:read`

**Response:**
```json
{
  "data": {
    "generationId": "…",
    "kind": "create",
    "status": "succeeded",
    "stored": true,
    "capturedAt": "…",
    "templateId": "…",
    "templateNameSnapshot": "Meeting notes",
    "provider": "openai",
    "model": "gpt-4o",
    "contextText": "Focus on decisions, not discussion.",
    "attachments": [
      { "objectId": "…", "kind": "document", "filename": "agenda.pdf", "mimeType": "application/pdf" }
    ],
    "sourceType": "transcript",
    "sourceVersion": 3,
    "sourceRedacted": false,
    "systemPrompt": "…",
    "userContent": "…",
    "promptTokens": 812,
    "completionTokens": 240
  }
}
```

`attachments` (issue #810) is the snapshot of the files attached as context
when the generation was requested, so it is unchanged by a later replace or
clear; `[]` for a generation without any. A document's extracted text is part
of `userContent`, under its `Attached file: <name>` fence.

`stored: false` marks a generation from before this feature existed:
`systemPrompt` is then **rebuilt from the template as it stands today** (or
`null` if the template has since been deleted) and `userContent` is `null`
— the source is never re-materialized, since it may have been corrected
since and showing today's text as "what was sent" would fabricate history.

`sourceRedacted: true` means the caller can no longer read the source (it
was unshared, deleted, or removed): `userContent` is cut at the `Source
material:` heading and a notice sentence takes its place, while the user's
own Context above it stays. Fails closed — a row assembled by a build this
service does not recognise is redacted in full.

**Error Cases:**
- `404` - No such note, no access to it (never 403), the generation is not this note's, or the note has no generation yet (`details.reason: "no_generation"`)

---

#### PATCH /notes/{id}
Changes the title, the body, or both. A **body** change requires
`baseVersion` and appends a `note_versions` row with the caller as its
author — the AI's original is never overwritten. A **title** change is
deliberately not versioned, for the identical reason
`PATCH /transcripts/{id}` does not version a rename — but it does set
`titleSource` to `user`, on either path, because a person typing a name is the
strongest signal this application gets about what a note should be called.

**Requires:** `notes:write`

**Request:** `{ "body": "…", "baseVersion": 3, "summary": "Fixed the date", "clientBatchId": "…" }`

Send `clientBatchId` to make a retry safe: a repeat returns the original
result and creates no second version.

**Error Cases:**
- `400` - `baseVersion` missing alongside `body`, or neither field sent
- `404` - No such note, or no access to it
- `409` - `stale_base_version` (body names `details.currentVersion`) or `generating` (a generation is streaming into the note; it is the only writer until it settles)

---

#### POST /notes/{id}/regenerate
The **only** retry path — `note.generate` never auto-retries (`maxAttempts:
1`), because a second attempt would call the same provider with the caller's
own key and show different text than the partial stream already watched
fail. Queues a brand-new job with a fresh one-attempt budget. **History is
kept**: the previous body is already a version and stays one.

**Requires:** `notes:write`

**Request:** `{ "templateId": "…", "contextText": null, "contextAttachmentIds": ["…"], "model": "…" }` — every field optional; an empty body re-runs exactly what the note already records.

`contextAttachmentIds` (issue #810) follows the keep, replace, clear rule
`contextText` has: omitted keeps the note's attachments, an array replaces them
(for this and every later generation), and `[]` or `null` clears them.

The web client sends **only the fields the user actually changed**: an
untouched form posts `{}`, and clearing the context box posts
`contextText: null` (the explicit clear this endpoint defines, distinct from
omitting the field). A changed `templateId` or `contextText` is persisted
onto the note and governs later regenerations too; `model` applies to this
generation alone.

⚠ Billed to **your** provider account.

**Error Cases:**
- `400` - `details.reason: context_attachment_limit` or `context_attachment_unsupported_type`
- `404` - No such note, template or source, or no access, or a `contextAttachmentIds` entry is not the caller's upload
- `409` - `generating` (already generating), `ai_key_missing`, or `ai_not_configured`; `details.reason: context_attachment_not_ready` or `ai_model_no_vision` (see `POST /notes`)

---

#### POST /notes/{id}/retitle
Name one note from what it actually says — the action behind "Suggest a
title" (issue #184, epic #163). Queues a `note.retitle` job and returns
**202** immediately: titling is a provider call, so it is queue work, not
something a request waits on. Re-read the note to see the new title.

The title comes from the same three ranks a freshly generated note is named
by (`docs/specs/notes.md` §3.4): the model that generated it is asked what it
would call it, falling back to the body's first heading or sentence, falling
back to the name it already has. **None of those fallbacks is an error** — a
caller with no API key saved gets a heading-derived title and a successful
job.

⚠ **This route will rename a note the caller named themselves**, and it is the
only one that will. Asking for a suggestion about a note in front of you is an
explicit choice, so it wins; the bulk sweep below never touches a name a
person chose, because it renames notes nobody is looking at. The previous
title is not kept anywhere — a title is metadata about the note, not versioned
content of it.

**Requires:** `notes:write` · **Response:** `202` with `{ "noteId": "…", "jobId": "…" }`

⚠ Billed to **your** provider account.

**Error Cases:**
- `404` - No such note, or no access to it
- `409` - `generating` (the generation names the note itself when it commits; two passes racing for one title spend tokens for one answer)

---

#### POST /notes/retitle
The bulk sweep: queue a `note.retitle` job for a capped page of the caller's
own notes that are **still named after the template that generated them**, and
report how many are left.

**Selected:** your own notes that are `ready`, not deleted, and whose
`titleSource` is still `template`. **Oldest `updatedAt` first** — a rename
touches the row, so a titled note moves to the back of that ordering and the
next call's page is the next hundred that still need it, with no cursor for
the caller to carry.

⚠ **A note whose `titleSource` is `user` or `ai` is never selected.** `user` is
a name a person chose. `ai` is a note this exact pass has already named from
its own content, and re-running it would spend the owner's money to re-derive
an answer they already have — which is also what makes the sweep terminate:
each success writes `titleSource: ai` and the note leaves the selection, so
`remaining` genuinely reaches `0`. Use `POST /notes/{id}/retitle` to re-name a
specific note regardless.

**Resumable and stoppable.** `queued` is what this call started; `remaining`
is what still matches, counted at request time, so it does not yet reflect the
jobs just queued. Call again once they settle. Stop by not calling again —
each note is its own job, independently retryable from the admin job list, and
no batch state is left behind. Calling twice does **not** queue a note twice:
a note with a `note.retitle` job already pending or running collapses into it.

At most **100** notes per call.

**Requires:** `notes:write` · **Response:** `202` with `{ "queued": 100, "remaining": 412 }`

⚠ Each note is a small completion billed to **your** provider account.

---

#### POST /notes/{id}/versions/{version}/restore
**History is never rewritten.** Appends a new version (`kind: restore`)
whose body is the old one's, recording `restoredFromVersion`. Every version
in between stays exactly as it was.

**Restores the version's `bodyFormat` too** (issue #337), not just its body:
the new version is written with the restored version's own format, and
`notes.bodyFormat` is set to match in the same write — so restoring, say, a
markdown version into a note a later regeneration had switched to
`plain_text` correctly brings the note back to markdown along with the text,
rather than leaving markdown source labelled `plain_text`.

**Requires:** `notes:write`

**Request:** `{ "baseVersion": 5, "summary": "Reverted to Tuesday's draft" }` — `baseVersion` **must equal** the note's current version; a mismatch is a **409** naming `details.currentVersion`.

**Error Cases:**
- `404` - No such note or version, or no access
- `409` - `stale_base_version`, `already_current` (that version is already current), or `generating`

---

#### DELETE /notes/{id}
Owner only. Moves the note to `deleting` and queues `note.purge`, which
removes its rows and the storage artifacts it owns — its exports, and the
uploaded source document only when this note is the last thing referencing
it. The source **transcript is never touched**.

**Requires:** `notes:write` · **Response:** `204`

**Error Cases:**
- `404` - No such note, or the caller is not its owner
- `409` - `generating` (a purge would race the job writing to it), or `derived_notes_exist` (another note names this one as its source — lists the notes standing in the way)

---

#### POST /notes/{id}/exports
Renders one version of this note into one format — `markdown`, `pdf` or
`docx` — as a **queue job**. There is no size threshold below which an
export runs inline.

**Requires:** `notes:write`

**Request:** `{ "format": "pdf", "version": 3, "options": { "includeProvenance": true } }` — `version` defaults to the current version; `options` is validated against the chosen exporter's own schema from `GET /notes/exporters` (an unknown key is `400`).

**Response:** `202` when a render was queued; `200` when an identical
unexpired export already exists. The `reused` field on the body says which
happened. Every rendered format carries a **provenance header** naming the
source, the template used, the version exported and the generation
timestamp — there is no option to suppress it. Exports expire after **7
days**. Rendering reads the exported **version's own** `bodyFormat` (issue
#337) — a markdown version exports as markdown, and a `plain_text` version
renders literally, regardless of what the note's current format is now. The
`(noteId, version, format, options)` reuse key already fixes the version, so
it fixes the format too, at no extra cost.

**Error Cases:**
- `400` - Unknown format, or an option that format does not accept
- `404` - No such note or version, or no access to it

---

#### GET /notes/{id}/exports
Every unexpired export of this note, newest first, each with its status and
— once `ready` — a short-lived signed `downloadUrl`. Requesting the same
export again queues a fresh render rather than returning a `failed` row, since
a failed row is never reused.

**Requires:** `notes:read`

---

#### POST /notes/import
Creates a note from a Markdown note export (issue #585). Multipart, single
`file` part. The title comes from the front matter (`title`), else the leading
`# heading`, else the file name; the exporter's title heading and provenance
block are not part of the body. Any Markdown or text file is accepted the same
way, so an export without front matter imports as a plain-body note. Version 1
is an `edit` by the caller (`Imported from <file>`); the file is kept as the
note's source document (`sourceType: document`) and its extraction is queued;
`kvox.notes.note_ready` is published. Spec: `docs/specs/notes.md` §8.7.

**Requires:** `notes:write`. Size limit: the notes slice option
`maxImportBytes` (5 MiB by default).

**Response:** `201` — the new note, exactly as `GET /notes/{id}` returns it.

**Error Cases:**
- `400` - Missing file or invalid multipart body; or `details.reason`:
  `not_text` (not UTF-8 text), `invalid_front_matter` (`details.line`),
  `unsupported_note_format` (`details.schema`), `empty_note`
- `413` - The file is over the import size limit

---

#### POST /notes/sources/documents
Uploads a document to generate a note from. Multipart, single `file` part.
Stored as a storage object owned by the notes module — absent from
`GET /kvox/files`, refusing the generic `DELETE` with a 409 — and a
`note.source.extract` job is queued to turn it into plain text.

**Requires:** `notes:write`. ⚠ It is `notes:write`, **not** `storage:write`
and not a new pair: uploading here is the first half of creating a note, and
gating it on `storage:write` would let a user who may upload arbitrary files
mint note-managed objects nothing will ever consume, while excluding a user
who may create notes but not upload arbitrary files from the feature.

Accepted types: `application/pdf`, `text/plain`, `text/markdown`. The size
ceiling is the `ai.maxDocumentBytes` system setting (25 MB by default) —
because every byte becomes input tokens on the uploading user's own vendor
account, not because of disk.

**Response:** `201`
```json
{
  "data": {
    "objectId": "…",
    "filename": "quarterly-plan.pdf",
    "mimeType": "application/pdf",
    "size": 214532,
    "jobId": "…",
    "status": "extracting"
  }
}
```

A password-protected, image-only, or corrupt PDF is **not** a failure of
this request: the upload succeeds, and extraction records a readable reason
the note UI shows. Optical character recognition is not supported.

**Error Cases:**
- `400` - Missing file, invalid multipart body, or a type this application cannot read
- `413` - Document exceeds `ai.maxDocumentBytes`

---

#### GET /notes/sources/documents/{objectId}
Extraction status of an uploaded source document (#596). The notes UI polls
this after `POST /notes/sources/documents` instead of reading the object
through `GET /storage/objects/:id`, so a host needs no storage object read for
notes. Read from the source object's `noteSourceExtraction` metadata block.

**Requires:** `notes:read`. Owner-scoped: a missing object, another user's, or
one the notes module does not manage answers `404`.

**Response:** `200`
```json
{
  "data": {
    "objectId": "…",
    "status": "extracted",
    "message": null,
    "characters": 18423
  }
}
```

`status` is `extracting` until the job records a result (also for a recorded
shape the server cannot read), then `extracted` or `unextractable` (no
readable text; `message` carries the reason). `message` and `characters` are
`null` when the recorded result carries none.

**Error Cases:**
- `400` - `objectId` is not a UUID
- `404` - No such object, or no access to it

---

#### POST /notes/context/attachments
Uploads a file to attach to a note as context (issue #810). Multipart, single
`file` part. The upload is not tied to a note: pass the returned `objectId` as
`contextAttachmentIds` on `POST /notes` or `POST /notes/{id}/regenerate`.

**Requires:** `notes:write` (for the same reason as `POST /notes/sources/documents`).

Accepted types:

- **Documents**: txt, md, pdf, docx, pptx. Stored like a source document, and a
  `note.source.extract` job is queued; the extracted text joins the prompt, so
  it works with every provider.
- **Images**: png, jpeg, webp, gif. The leading bytes must match the declared
  type. Nothing to extract, so `ready` at once; sent to the model as vision
  input, which needs a vision-capable model.

The size ceiling is the `ai.maxDocumentBytes` system setting. A note carries at
most 10 attachments.

**Response:** `201`
```json
{
  "data": {
    "objectId": "…",
    "kind": "document",
    "filename": "agenda.pdf",
    "mimeType": "application/pdf",
    "size": 90211,
    "status": "extracting",
    "jobId": "…"
  }
}
```

`status` is `extracting` for a document and `ready` for an image; `jobId` is
`null` for an image.

**Error Cases:**
- `400` - Missing file, invalid multipart body, an empty file, or `details.reason: context_attachment_unsupported_type` (a type that is neither a document nor an image, or an image whose bytes are not the image it claims to be)
- `413` - File exceeds `ai.maxDocumentBytes`

An upload that is never named by a create or regenerate request is not swept
(a known gap, `docs/specs/notes.md` §4.9).

---

#### GET /notes/context/attachments/{objectId}
Readiness of an uploaded context attachment (issue #810). Poll a document until
it leaves `extracting`.

**Requires:** `notes:read`. Owner-scoped: a missing id, an object the notes
module does not manage and another user's attachment all answer the same `404`.

**Response:** `200`
```json
{
  "data": {
    "objectId": "…",
    "kind": "document",
    "status": "ready",
    "message": null,
    "characters": 18423
  }
}
```

`status` is `extracting` (a document's text is not recorded yet), `ready` (an
image, or a document whose text exists; `characters` counts it) or
`unextractable` (no readable text; `message` says why, and the attachment
cannot be used). An image is always `ready` with `characters: null`.

**Error Cases:**
- `400` - `objectId` is not a UUID
- `404` - No such attachment, or no access to it

---

#### Context attachment error reasons
All four travel under `details.reason`, never in the top-level `code`:

| `details.reason` | Status | Meaning |
|---|---|---|
| `context_attachment_unsupported_type` | 400 | The file is not a supported document or image type |
| `context_attachment_limit` | 400 | More than 10 `contextAttachmentIds` |
| `context_attachment_not_ready` | 409 | A document is still extracting, or no text could be read from it |
| `ai_model_no_vision` | 409 | An image is attached and the resolved model is known not to accept images; answered before anything is created |

---

#### Note libraries and import batches

A note library is a folder the client reads on its own device; the server only
ever sees a manifest and the bytes it asks for. Libraries and batches are
owner-only: another user's answers `404`, never `403`. Spec:
`docs/specs/notes.md` §8.8; graph review of the result:
[ADR-0007](decisions/0007-bulk-graph-review-and-opt-in-auto-commit.md).

##### POST /notes/libraries

Creates a library. Body `{ "name": "Work notes" }` (1 to 120 characters).
`autoExtract` starts `true`, `autoCommit` starts `null` (follow your
`graph.review.autoCommitSafeRows` preference, on by default).

**Requires:** `notes:write`

**Response:** `201` — the library `{ id, name, autoExtract, autoCommit,
createdAt, updatedAt, lastScanAt, counts: { total, imported, failed, missing,
diverged, unsupported, pending } }`.

##### GET /notes/libraries

Your libraries, newest first, each with its file counts by status.

**Requires:** `notes:read`

**Response:** `200` `{ items: [library] }`

##### GET /notes/libraries/{id}

**Requires:** `notes:read`. **Response:** `200` — the library. **Error Cases:**
`404` - No such library, or not yours.

##### PATCH /notes/libraries/{id}

Any of `name`, `autoExtract` (extract graph proposals from each imported
note), `autoCommit` (`true` or `false` is this library's own choice for the
safe-policy auto-commit of ADR-0007 and overrides your `graph.review.autoCommitSafeRows`
preference; `null` follows the preference again); at least one is required.

**Requires:** `notes:write`. **Response:** `200` — the library. **Error
Cases:** `400` - No field sent · `404` - No such library, or not yours.

##### DELETE /notes/libraries/{id}

Deletes the library and its file rows. The notes made from its files are
kept; its import batches stay with no library.

**Requires:** `notes:write`. **Response:** `204`. **Error Cases:** `404`.

##### POST /notes/libraries/{id}/scan

Diffs a manifest against the library. Body `{ "entries": [{ "path", "size",
"mtime", "sha256"? }], "complete": true }` with at most 20,000 entries (a
larger library is sent in several `complete: false` chunks). Paths are
POSIX-normalised; an absolute path, a drive letter or a `..` segment is
refused. `complete: false` never marks a file missing.

**Requires:** `notes:write`

**Response:** `200`
```json
{
  "data": {
    "batchId": "…",
    "upload": ["notes/a.md"],
    "hashNeeded": ["notes/b.md"],
    "missing": ["old.docx"],
    "unchanged": 41,
    "estimate": { "files": 1, "bytes": 2048, "approxInputTokens": 512 }
  }
}
```

`upload` are the new or changed paths to send; `hashNeeded` are known files
whose size or mtime moved (send them again with `sha256`; a file whose hash is
unchanged only has its mtime stored). `batchId` is the batch the uploads
belong to, `null` when there is nothing to do.

**Error Cases:**
- `400` - Invalid body
- `404` - No such library, or not yours

##### POST /notes/import-batches

Opens an ad-hoc batch that belongs to no library, for files dropped on the
page. No body.

**Requires:** `notes:write`. **Response:** `201` `{ batchId }`.

##### GET /notes/import-batches

Recent batches, newest first. Query: `libraryId` (uuid, optional), `limit`
(default 20).

**Requires:** `notes:read`

**Response:** `200` `{ items: [batch] }`. A batch is `{ id, libraryId, status,
createdAt, finishedAt, counts, stageCounts }`. `status` is `scanning`,
`running`, `completed`, `completed_with_errors` or `cancelled`. `counts` is
the number of items per status (`queued`, `importing`, `imported`, `failed`,
`missing`, `skipped`); `stageCounts` is the number per derived pipeline stage
(`uploaded`, `parsed`, `formatting`, `indexed`, `extracting`, `extracted`,
`in_graph`, `failed`). Both are aggregates over the items, never stored columns.

##### GET /notes/import-batches/{id}

**Requires:** `notes:read`. **Response:** `200` — the batch. A running batch
that has no items after 30 minutes is read as `cancelled`. **Error Cases:**
`404`.

##### GET /notes/import-batches/{id}/items

Items oldest first, cursor-paginated. Query: `status` (an item status),
`q` (1 to 200 characters after trimming; keeps items whose filename or path
contains it, case-insensitive, `%` and `_` match literally), `updatedSince` (an
ISO-8601 datetime with offset; keeps items whose `updatedAt` is later), `cursor`,
`limit` (1 to 500, default 50). All filters combine. Without `updatedSince` the
order is creation time then id; with it the order is `updatedAt` then id, both
ascending, and `cursor` pages over whichever order applies. A client that holds
the full list polls with `updatedSince` set to the newest `updatedAt` it has and
merges the answer by item `id`.

**Requires:** `notes:read`

**Response:** `200` `{ items, nextCursor }`. An item is `{ id, filename, path,
action (new|changed|missing), status, stage, failureReason, failureMessage,
noteId, noteVersion, proposalId, proposalStatus, diverged, updatedAt }`.

**Error Cases:** `400` for an empty or over-long `q`, an `updatedSince` that is not an ISO-8601 datetime with offset, a `limit` outside 1 to 500 or not a number, an unknown `status`; `404` for a batch that is not the caller's or does not exist.

##### POST /notes/import-batches/{id}/files

Uploads one file into a batch. Multipart with a `file` part and optional
`path` (library-relative; defaults to the file name) and `mtime` (ms since the
epoch) fields. The server stores the file, adds the item and queues a
`note.library.import` job in one transaction; the note is made by the job. It
re-hashes the bytes and trusts only its own hash: a file the library already
imported byte for byte answers `skipped: true` and queues nothing. A
completed batch is re-opened.

**Requires:** `notes:write`. Size limit: the notes slice option
`maxDocumentImportBytes` (25 MiB by default). Formats: `md`, `markdown`, `txt`,
`text`, `pdf`, `docx`, `pptx`.

**Response:** `201` `{ data: { itemId, action, skipped } }`

**Error Cases:**
- `400` - No file or invalid multipart body; or `details.reason`:
  `invalid_path`, `unsupported_document`, `unsupported_office_format`
- `404` - No such batch, or not yours
- `409` - The batch was cancelled
- `413` - The file is over `maxDocumentImportBytes`

##### POST /notes/import-batches/{id}/retry

Re-queues every failed item whose stored file still exists. No body.

**Requires:** `notes:write`. **Response:** `200` `{ requeued }`. **Error
Cases:** `404`.

##### POST /notes/import-batches/{id}/close

Called by the client when it has finished uploading, or gave up. A batch with
no items becomes `cancelled`; one whose items have all settled is settled
(`completed` or `completed_with_errors`, and `kvox.notes.import_batch_settled`
is published); one still importing stays running and its last item settles it.
Idempotent.

**Requires:** `notes:write`. **Response:** `200` — the batch. **Error Cases:**
`404`.

---

### Note Templates

CRUD over the reusable "recipe" (instructions, output format, body format,
structure, tone, length, an optional per-template model override) a note is
generated from, plus preview — issue #50, epic #45; `bodyFormat` added by
issue #334. See [`docs/specs/notes.md`](specs/notes.md) §4.3, §7, §10.

**`bodyFormat`** is `markdown` (default) or `plain_text` — a second axis
beside `outputFormat`: `outputFormat` names the document's *shape* (meeting
notes, email, …), `bodyFormat` names the *syntax* its text is written in.
Optional on `POST /note-templates` and the inline `template` body
`POST /note-templates/preview` accepts, defaulting to `markdown`; optional on
`PATCH /note-templates/{id}`, where omitting it leaves the stored value
unchanged. `POST /note-templates/{id}/duplicate` copies it like every other
field. Every note generated from a template snapshots that template's
`bodyFormat` at generation time — see `### Notes` above.

Two permissions, `note_templates:read` and `note_templates:write`, both
org-scoped and granted to all three org roles — a **separate pair from `notes:*`**, not folded
in: templates and notes are governed by two different controllers with two
different write surfaces (editing a recipe versus generating content).

**The two refusals, side by side, because they look inconsistent and are
not:**

| Action | Outcome | Why |
|---|---|---|
| `PATCH`/`DELETE` a **built-in** template | **403** | Its existence is public — it is in every account's own catalogue |
| `PATCH`/`DELETE` **another user's** template | **404** | Its existence is private |

Both decisions are made in exactly one place
(`access/note-template-access.service.ts`), and both are asserted next to
each other in the integration suite so the difference reads as designed
rather than as a bug. Built-ins are immutable through this API under every
role, which keeps the seeded set a stable baseline — `POST /{id}/duplicate`
is how a user customises one.

#### GET /note-templates
The caller's own templates **plus every built-in**, in one list, each
flagged `builtIn`. Another user's templates are never included, under any
role.

**Requires:** `note_templates:read`

**Query:**
- `includeArchived` (default `false`) — include the caller's own archived templates; built-ins are never archived.
- `includeHidden` (default `false`, issue #310) — include templates the caller has hidden via `PUT /{id}/hidden` (built-ins included). Omitted, hidden templates are excluded from the list; every item, hidden or not, carries `hidden` for the caller.

**Response:** `{ "data": { "items": [...], "total": 12 } }` — not paginated. Each item includes `"hidden": false` (or `true` when `includeHidden=true` surfaced it).

---

#### POST /note-templates/preview
Try a template — saved or unsaved — against a real source, before trusting
it with a real note. Send either a saved `templateId` (the caller's own, or
a built-in) **or** an unsaved `template` body, exactly one of the two.

**Requires:** `note_templates:write`. ⚠ **This is a real generation, billed
to the caller's own provider account.** It is the same `note.generate` job,
the same prompt assembly, the same token budget and the same error taxonomy
a real note uses — there is no cheaper "simulated" path. `POST /:id/preview`
was the route `docs/specs/notes.md` §6.3 originally sketched; issue #50
supersedes it with the collection-level route above, on `note_templates:write`
because the action performed is "try this template," not a read of the
templates collection.

**Request:**
```json
{
  "templateId": "…",
  "source": { "type": "document", "objectId": "…" },
  "contextText": "…",
  "model": "gpt-4o-mini"
}
```

**Response:** `202`
```json
{
  "data": {
    "generationId": "…",
    "kind": "preview",
    "status": "pending",
    "jobId": "…",
    "templateId": "…",
    "templateName": "Meeting notes",
    "providerId": "openai",
    "model": "gpt-4o-mini",
    "expiresAt": "…"
  }
}
```

**A preview creates no template and no note.** Its generation row has
`noteId: null`, never appears in `GET /notes`, and is hard-deleted at
`expiresAt` (10 minutes) by `notes.housekeeping`.

**Error Cases:**
- `400` - Unpermitted model, or the prompt exceeds the token budget (the message names the numbers)
- `404` - No such template or source, for the caller — never 403
- `409` - AI is not configured, or the caller has no API key

---

#### GET /note-templates/{id}
The caller's own, or a built-in.

**Requires:** `note_templates:read` · **Error Cases:** `404` - No such template, for the caller

---

#### POST /note-templates
Creates a template owned by the caller. There is no `ownerId` field and
there never may be one: a client that could name an owner could name `null`,
which is exactly how a user would mint a built-in.

**Requires:** `note_templates:write`

**Request:** `{ "name": "Meeting notes", "instructions": "…", "outputFormat": "meeting_notes", "bodyFormat": "markdown", "structure": ["Overview", "Decisions"], "tone": null, "length": null, "model": null }`

Names are unique among the caller's own templates only. `instructions` over
its 20,000-character ceiling is a **400** naming both the submitted size and
the limit.

**Error Cases:**
- `400` - Invalid body, or oversized instructions
- `409` - The caller already has a template with that name

---

#### PATCH /note-templates/{id}
Edits one of the caller's own templates. Every field optional; an explicit
`null` on `tone`, `length` or `model` clears it.

**Requires:** `note_templates:write`

**Error Cases:**
- `400` - Invalid body, or oversized instructions
- `403` - Built-in templates are immutable
- `404` - No such template, for the caller
- `409` - The caller already has a template with that name

---

#### DELETE /note-templates/{id}
**Archives rather than deletes when notes still reference it**, and says
which happened in `outcome`. The referencing note keeps its `templateId`
either way.

**Requires:** `note_templates:write`

**Response:** `{ "data": { "id": "…", "outcome": "archived", "noteCount": 3 } }`

**Error Cases:**
- `403` - Built-in templates are immutable
- `404` - No such template, for the caller

---

#### POST /note-templates/{id}/duplicate
**This is how you customise a built-in.** Works against any template the
caller can read — a built-in, or another of their own — and produces a new
row owned by the caller, with a suffixed name. The original is untouched.
Every column is copied, not just `instructions`. No lineage is recorded.

**Requires:** `note_templates:write` · **Response:** `201`

**Error Cases:**
- `404` - No such template, for the caller

---

#### PUT /note-templates/{id}/hidden
Hides the template from **the caller's own** `GET /note-templates` list
(issue #310). Works on any template the caller can read — **built-ins
included**, since hiding changes nothing on the shared row and the built-in
403 immutability rule above does not apply here. Nobody else's list is
affected. A hidden template still works exactly as before: it can still be
read, generated from, previewed and duplicated by id, and notes already
generated from it are unaffected.

**Requires:** `note_templates:write` (the access check performed is
`'read'`, not the built-in-immutability check — this is a listing
preference, not an edit to the template)

**Response:** `204`, idempotent — hiding an already-hidden template still
answers `204`.

**Error Cases:**
- `404` - No such template, for the caller

---

#### DELETE /note-templates/{id}/hidden
Un-hides a template in the caller's own picker (issue #310). Built-ins
included.

**Requires:** `note_templates:write`

**Response:** `204`, idempotent — un-hiding a template that is not hidden
still answers `204`.

**Error Cases:**
- `404` - No such template, for the caller

---

### AI Tasks

Task routing for this application's AI calls — issues #473 and #477, epic #472. Everything about AI that is not specific to this application belongs to the platform AI slice (`@marinoscar/platform-api/ai`, mounted in `apps/api/src/platform/ai/`) and is documented in the platform's own reference at `/api/docs` (Scalar): `GET /api/ai/config`, `/api/ai/keys` (a user's own key; returns a hint only, never the key), `/api/ai/features`, `/api/admin/ai/*` (provider slots, key policy, the `ai_models` catalogue, model discovery and tests) and `GET /api/admin/ai/usage`. This group is what the application adds on top: the probe web reads before offering a connected-knowledge or notes surface, and the admin route for the fields this application adds to the `ai` settings namespace. See [`docs/specs/notes.md`](specs/notes.md) §2.5, §2.8.

⚠ **`GET /api/ai/config` and `/api/ai/keys` are the platform's routes** (platform response shapes, gated by `AiEnabledGuard` and `ai:use`). The application's own probe is `GET /ai-tasks/config` below. The application's former `/api/ai-settings` and `/api/ai-credentials` routes were removed by issue #477: the deployment policy is edited on the platform AI page (`/admin/settings/ai`, permission `ai_config:read` / `ai_config:write`), a user's key on `/settings/ai` (`ai:use`).

#### GET /ai-tasks/config
What this deployment permits, **and whether the calling user has a key** — for a client deciding whether to offer AI at all and, if so, whether to show the feature or the "set up your key" prompt. It sits outside `/api/ai/*`, so the platform rule that every `/api/ai/*` route carries `AiEnabledGuard` and `ai:use` does not apply: the users this capability governs must be able to read it while AI is off or before they hold a key.

**Requires:** `notes:read` — org-scoped and granted to all three org roles.

`available` is true when AI is enabled, the provider slot is on and at least one model is enabled. ⚠ **`keyConfigured` is the single boolean every AI surface in this application gates on** — false means show the "set up your AI key" prompt, true means show the feature. It is per-**caller**, read from `user_ai_keys` by existence only (the secret column is never selected), and deliberately **independent of `available`**: a user can save a key before an administrator finishes enabling the feature. `provider` and `providerLabel` name the vendor a key would belong to (`openai` / `OpenAI`); they are independent of `available` for the same reason.

**No configuration detail is published here** — not the base URL, not the request timeout, and nothing derived from anyone's key beyond the boolean fact that the caller has one. `models` are the **enabled `ai_models` rows** of the active provider, ordered by id.

- `maxInputTokens` / `maxOutputTokens` are `number | null`: the deployment's *optional* spend caps, or `null` when each model's own ceiling governs. Decide what one call can use from each `models[]` entry's own `contextWindowTokens` / `maxOutputTokens`, which are the **effective** figures (the model's own, narrowed by `computeTokenBudget` for the deployment's `reasoningEffort` and caps).
- Each model carries `source` (`catalogue` when the `ai_models` row has both numbers, otherwise `default`, the conservative floor of 128,000 / 16,384) and `derivedFrom` (always `null`; kept so the response shape did not change). The enum also admits `explicit` and `derived`; the current implementation does not produce them.
- Each model carries `structuredOutput` (required by connected-knowledge extraction, adjudication and digest) and `toolCalling` (required by the Ask agent), both read from the model row.
- `graphEnabled` mirrors the stored `ai.graphEnabled` switch. `taskModels` always carries all four task keys (`graph.extract`, `graph.adjudicate`, `graph.digest`, `graph.agent`), each computed for this caller with the same `chooseTaskModel` the run-time resolver (`KvoxAiTargetResolver`) uses: `model`, `source` (`task` / `default` / `none`), `reasoningEffort`, `requires` (the capabilities a per-run override must have), `usable`, and `reason` (`graph_disabled` / `model_lacks_capability` / `no_model`, or `null` when `usable` is true).

**Response:**
```json
{
  "data": {
    "available": true,
    "provider": "openai",
    "providerLabel": "OpenAI",
    "models": [
      { "id": "gpt-5.4-mini", "label": "GPT-5.4 mini", "contextWindowTokens": 400000, "maxOutputTokens": 128000, "source": "catalogue", "derivedFrom": null, "structuredOutput": true, "toolCalling": true }
    ],
    "defaultModel": "gpt-5.4-mini",
    "maxInputTokens": null,
    "maxOutputTokens": null,
    "keyConfigured": false,
    "graphEnabled": false,
    "taskModels": {
      "graph.extract": { "model": "gpt-5.4-mini", "source": "default", "reasoningEffort": "none", "requires": ["structuredOutput"], "usable": false, "reason": "graph_disabled" },
      "graph.adjudicate": { "model": "gpt-5.4-mini", "source": "default", "reasoningEffort": "none", "requires": ["structuredOutput"], "usable": false, "reason": "graph_disabled" },
      "graph.digest": { "model": "gpt-5.4-mini", "source": "default", "reasoningEffort": "none", "requires": ["structuredOutput"], "usable": false, "reason": "graph_disabled" },
      "graph.agent": { "model": "gpt-5.4-mini", "source": "default", "reasoningEffort": "none", "requires": ["toolCalling"], "usable": false, "reason": "graph_disabled" }
    }
  }
}
```

---

#### GET /ai-tasks/settings
The application's extension of the platform `ai` namespace, as the admin page renders it: the stored fields, the task definitions, the enabled models and what each task would run on right now. The same stored values appear under `ai` in `GET /api/system-settings`. The provider slots, key policy and model catalogue are the platform's (`/api/admin/ai/*`).

**Requires:** `ai_config:read` (system scope, Admin only)

**Response:**
```json
{
  "data": {
    "settings": {
      "taskModels": { "graph.extract": { "model": "gpt-5.4-mini", "reasoningEffort": "low" } },
      "graphEnabled": false,
      "defaultModel": null,
      "maxInputTokens": null,
      "maxOutputTokens": null,
      "requestTimeoutMs": 600000,
      "reasoningEffort": "none",
      "maxDocumentBytes": 26214400
    },
    "tasks": [
      { "key": "graph.extract", "label": "Graph extraction", "description": "…", "requires": ["structuredOutput"] }
    ],
    "models": [
      { "id": "gpt-5.4-mini", "label": "GPT-5.4 mini", "structuredOutput": true, "toolCalling": true }
    ],
    "taskModelStatus": [
      { "task": "graph.extract", "configuredModel": "gpt-5.4-mini", "effectiveModel": "gpt-5.4-mini", "source": "task", "missing": [], "problem": null, "staleTaskModel": false }
    ],
    "version": 12
  }
}
```

`taskModelStatus` is computed **without** the `graphEnabled` gate, so an administrator can configure tasks before switching the feature on. `staleTaskModel` is true when the configured task model is no longer enabled and the default is used instead. `version` is the `If-Match` token of the `PUT`.

Stored names are the application's previous ones, so a saved `taskModels` value survives with no rewrite. No field here can hold a key. `reasoningEffort` accepts `none | low | medium | high | xhigh`; the platform accepts `minimal | low | medium | high`, so at call time `none` omits `reasoning` and `xhigh` is sent as `high` (notes spec §2.8).

---

#### PUT /ai-tasks/settings
Updates the same fields. Every field optional (the body is the `settings` object above, partial). `taskModels` **replaces wholesale**: no per-key merge, and `{}` clears it. Each entry is validated against the **enabled `ai_models` rows** of the active provider before the write, then written through the platform `SystemSettingsService` with `If-Match`, so the write carries the platform's `system_settings` audit row. This endpoint never accepts a key.

**Requires:** `ai_config:write`

**Headers:** `If-Match: <version>` (optional) — `0` asserts nothing is stored yet.

**Response:** the updated view, re-read from storage, in the `GET` shape above.

**Error Cases:**
- `400` - Validation error
- `400` - A `taskModels` entry's model is not an enabled model: `details: { reason: "model_not_permitted", task, model }`
- `400` - A `taskModels` entry's model lacks a capability its task requires: `details: { reason: "model_lacks_capability", task, model, missing }`
- `409` - Version conflict

A write through the generic `PATCH /api/system-settings` skips the two model checks. That is accepted: a task model that is not enabled falls back at run time (`staleTaskModel`, one `warn` per process) instead of refusing.

---

### Note Generation Streams

Server-sent events over one `note_generations` row — issue #52, epic #45. See
[`docs/specs/notes.md`](specs/notes.md) §5.

Two routes, one reader:

- `GET /notes/{id}/stream` — attaches to the note's `currentGenerationId`
- `GET /note-generations/{id}/stream` — attaches to a generation by its own
  id, the **only** reachable form for a **template preview**, which has no
  note to be addressed through

Both resolve to a single `note_generations` row and hand it to the same
reader; the bytes they emit are identical. **Requires:** `notes:read` on
both — watching a note being written is reading it, and `notes:read` is
granted to all three org roles precisely because generating a note is the core
product action in this epic. A note (or generation) the caller cannot see
answers **404**, never 403, on both routes.

⚠ **A native browser `EventSource` cannot be used against either route.**
Both take the ordinary `Authorization: Bearer …` header, and `EventSource`
accepts no headers; a `?token=` query parameter is rejected because a URL is
written verbatim into the nginx access log, kept in browser history, and
forwarded in `Referer` — turning a live bearer credential into something
replayable out of a log file. `packages/kvox-web/src/core/headless/sse.ts` is the
fetch-based client built for this.

**Resuming with `Last-Event-ID`.** Every frame's `id:` is the **buffer
offset it ends at** (a UTF-16 code-unit index into the accumulated text, not
`note_generations.last_event_id`, which stays a separate "has anything
changed?" counter). Reconnect with the `Last-Event-ID` header (or
`?lastEventId=` for a client that cannot set headers — the header wins when
both are present) carrying the last id seen, and the response resumes from
exactly there: no repeated text, no lost text. A generation that has already
finished is not a special case — the endpoint replays whatever the caller's
offset was missing and then immediately emits `done`.

**Frame shapes:**

| Event | Data |
|---|---|
| `delta` | `{ "delta": "…", "offset": n }` — text appended since the client's position |
| `done` | `{ "status": "succeeded", "offset": n, "currentVersion": n \| null }` — `currentVersion` is `null` for a preview, which has no note |
| `error` | `{ "status": "failed", "offset": n, "errorClass": "auth" \| "refusal" \| "rate_limit" \| "other" \| "timeout" \| "gone", "reason": string \| null }` |

Plus `: heartbeat` comment lines roughly every 25 seconds, so a proxy does
not reap the connection during a long wait for the first token.

⚠ **`errorClass` carries two wire-only values that never exist in
`note_generations.error_class`**: `timeout` (the connection hit its duration
cap while the generation was still not terminal — the job may well be fine;
this is the reader giving up, not the work failing) and `gone` (the row
disappeared mid-connection — a preview's TTL sweep, or the parent note being
purged). The other four (`auth`, `refusal`, `rate_limit`, `other`) are the
stored classes, verbatim.

**Termination.** Terminal status; the client disconnecting; or a hard
duration cap derived from the generation job's own timeout, which answers
`error` with `errorClass: "timeout"` so a wedged job can never pin a
connection open. **The stream is additive** — the note completes identically
whether or not anyone ever connects.

**Example:**
```
: connected

event: delta
id: 27
data: {"delta":"# Weekly sync\n","offset":27}

event: done
id: 812
data: {"status":"succeeded","offset":812,"currentVersion":1}

```

---

### Graph

Your own connected knowledge — the entity-and-relationship graph built from
your transcripts and notes (issue #354, epic #344). Full design (the
ontology, extraction, review, retrieval, privacy) is
[`docs/specs/ontology.md`](specs/ontology.md). Today this group carries the
effective ontology, the manual entity edit, and your own attribute
definitions (issue #355), plus "forget this person" (issue #357),
extraction — asking for, and estimating, a draft proposal from a note
(issue #363), entity resolution — merging, un-merging and marking two
entities as distinct (issue #364) — the read layer — the entity index, an entity's page, its
neighbourhood, timeline, mentions and citations, plus the explorer's expand
(issue #370) and the top-k evidence-weighted **paths** between two nodes
(GIC-12, #673) — an entity's **brief**, "what's the latest on …?" in one
call (issue #372) — the whole-graph overview, read from a precomputed
snapshot, plus its manual refresh (issue #371) — reviewing, committing and
reverting proposals (issue #366) — the ontology itself as OWL/RDFS and
SHACL Turtle (issue #385) — and your graph's **data** as JSON-LD, Turtle or
N-Quads (issue #386); all follow the access posture below.

**Permissions.** `graph:read` gates every read; `graph:write` gates every
curation (committing proposals, editing, merging and forgetting entities,
managing attribute definitions). Both are org-scoped and granted to **all three org roles**,
`viewer` included, the same posture as `notes:*`, and reach existing
deployments through the idempotent seed rather than a migration. There is
deliberately **no `graph:read_any`**, not even for an administrator: a graph
is derived from somebody's private conversations and notes.

**Access: owner-only, and no access is always 404, never 403.** Every graph
row is authorised by one service, `GraphAccessService`, before anything
touches it. A missing row, another user's row, and — for entities,
relations and facts — a row that was never accepted into your graph
(`unreviewed` or `rejected`) all answer the **same 404 with the same
message** per kind (`Entity not found`, `Relation not found`,
`Item not found`, `Proposal not found`, `Attribute definition not found`,
`Evidence not found`, `Merge not found`), so the response cannot be used to
learn whether a given id exists. A merged entity is also a 404 unless the
route is one that redirects to the entity it was merged into. **No sharing
path exists**: a transcript shared with you never grants access to its
owner's graph. The one 403 is a permission 403 — a route you lack
`graph:read`/`graph:write` for, or editing your **own** row without
`graph:write` (`This action requires the graph:write permission.`), where
you can already see the row and a 404 would only mislead you.

**Conflicts.** A 409 from a graph route names its cause in
`details.reason` (`graph_disabled`, `ai_not_configured`, `ai_key_missing`,
`extraction_running`, `proposal_not_draft`, `stale_note_version`,
`revert_conflict`, `model_lacks_capability`, `note_not_ready`,
`proposal_not_committed`, `stale_segment_rev`); the
extraction routes below raise the AI four plus `extraction_running` and
`note_not_ready`.

**Every write goes through one service, and every fact keeps a citation.**
Nothing writes an entity, relation or fact except `GraphWriteService`, and an
accepted or edited one always carries at least one piece of evidence back to
a transcript segment, a note span or an import (§3.3). The service refuses an
evidence-less write with a 400 before anything is stored, and a deferred
database trigger refuses one at commit as a backstop — reaching that
backstop is a bug in a writer, answered as a 500. Evidence may cite only a
note you own (at a version that exists) or a transcript you can view (owned
or shared with you); an invalid citation is a 400 naming the index of every
bad row in `details.invalidEvidence`, never a 404.

#### GET /graph/ontology

Your **effective ontology**: the schema your graph is made of, and the one
response every graph form is generated from. It is the `core` domain, plus
every domain you have enabled (your `graph.domains` user-settings
preference, issue #369 — `work` by default; `personal`, #383, off by default), plus the attributes those domains mix into each
other's types (`work` adds a `title` to `Person` — retired since ontology 1.2.0, #440: a person's employer is a `WORKS_FOR` relation and their role and business unit a `HAS_ROLE` relation to that Organization, so `title` is `deprecated: true` and no longer extracted), plus your own attribute
definitions — **deprecated ones included**, flagged `deprecated: true`, so
values already stored under them stay readable. Relation endpoints and item
subjects are pruned to the types present.

**Requires:** `graph:read`. **Not** gated on the deployment's AI switch:
reading your own schema is not an AI call, and turning AI off must never make
an already-curated graph unreadable.

**Response:** `200`
```json
{
  "data": {
    "version": "1.3.0",
    "domains": [
      { "key": "core", "label": "Core", "enabled": true, "alwaysOn": true },
      { "key": "work", "label": "Work", "enabled": true, "alwaysOn": false },
      { "key": "personal", "label": "Personal life", "enabled": false, "alwaysOn": false }
    ],
    "entityTypes": [
      {
        "key": "Person",
        "domain": "core",
        "label": "Person",
        "pluralLabel": "People",
        "description": "…",
        "disambiguation": ["…"],
        "storage": "entity",
        "itemKind": null,
        "statuses": null,
        "subjectTypes": null,
        "subjectRequired": false,
        "sensitivityDefault": "business",
        "alignment": "schema:Person",
        "extractable": true,
        "deprecated": false,
        "attributes": [
          {
            "key": "title",
            "label": "Job title",
            "kind": "text",
            "required": false,
            "list": false,
            "options": null,
            "extractable": false,
            "description": "The person's job title, only if the source states it.",
            "sensitivity": "business",
            "source": "mixin",
            "domain": "work",
            "attributeDefId": null,
            "deprecated": true,
            "sortOrder": 0
          }
        ]
      }
    ],
    "relationTypes": [
      {
        "key": "WORKS_FOR",
        "domain": "work",
        "label": "Works for",
        "description": "…",
        "from": ["Person"],
        "to": ["Organization"],
        "allowedPairs": null,
        "temporal": true,
        "exclusive": "soft",
        "exclusiveScope": "from",
        "representation": { "kind": "edge" },
        "extractable": true,
        "alignment": "schema:worksFor",
        "deprecated": false,
        "props": []
      }
    ]
  },
  "meta": { "timestamp": "2026-09-26T12:00:00.000Z" }
}
```

`version` is the ontology version the schema was computed from. An
attribute's `source` is `builtin` (declared on the type), `mixin` (added by
another enabled domain; `domain` names it) or `user` (one of your own
definitions; `domain` is `null` and `attributeDefId` is its id). The example
is abridged; the published OpenAPI schema (`GraphOntologyDto`) is the full
contract.

Two relation fields appear **only when set** (#383), so neither changes the
entry of a `core`/`work` relation: `symmetric: true` on a relation where
`(a, b)` and `(b, a)` are the same fact, stored once (`SPOUSE_OF`,
`FRIEND_OF`; absent = directed), and `sensitivityDefault` on a relation that
declares one (every `personal`-domain relation: `"personal"`; absent =
`business`). With `personal` enabled the response adds `Interest`, `Trip` and
`Milestone` and the relations `SPOUSE_OF`, `PARENT_OF`, `FRIEND_OF`,
`INTERESTED_IN`, `TRAVELED_ON` and `HAS_MILESTONE`, every one
`sensitivityDefault: "personal"` — never pre-checked in review.

Ontology 1.3.0 (`docs/specs/ontology.md` §5.1, §5.2) adds the entity types
`Topic` (`core`) and `Product` (`work`), the item type `Risk` (`work`,
`storage: "item"`, `itemKind: "risk"`) and the relations `BROADER`
(`core`) and, in `work`, `INVOLVED_IN`, `USES`, `OFFERED_BY`, `CUSTOMER_OF`,
`PARTNER_OF`, `COMPETITOR_OF`, `CONCERNS` and `KNOWS_ABOUT`; `PARTNER_OF` and
`COMPETITOR_OF` carry `symmetric: true`. With the `work` domain off the
response has no `Product` or `Risk`, and the relations that need them are
pruned. Nothing about the response shape changes.

Ontology 1.4.0 (`docs/specs/ontology.md` §5.1, §5.2) adds the entity types
`Opportunity` (`work`) and `Document` (`core`, system-created, never
extracted), and the relations `ORGANIZED`, `WITH_CLIENT`, `PURSUED_BY` and
`COMPETING_FOR` (`work`) and `RECORDED_IN` and `PREPARED_FOR` (`core`). It also
adds attributes to `Meeting` (`occurredOn`, `meetingKind`) and `Claim`
(`claimKind`, `value`, `unit`), the props `ATTENDED.attendance` and
`USES.scale`, the `Opportunity` target and four roles on `INVOLVED_IN`, and
`Organization` to `Organization` under `PART_OF`. With the `work` domain off
the response has no `Opportunity` and the relations that need it are pruned.
Nothing about the response shape changes.

A relation prop may carry `identity: true`, **only when set** (#440): the
prop takes part in the relation's identity alongside its `required` props,
a null/absent value matching anything. Today only `HAS_ROLE.businessUnit`:
a unit change under the same title is a new role, an omitted unit restates
the known one.

**Errors:** `401` unauthenticated · `403` without `graph:read`.

#### GET /graph/ontology.ttl and GET /graph/ontology.shacl.ttl

The ontology as standard RDF, in Turtle (issue #385,
[`docs/specs/ontology.md`](specs/ontology.md) §18.1–§18.2): the vocabulary
(`ontology.ttl`, OWL/RDFS) and the constraints graph data satisfies
(`ontology.shacl.ttl`, SHACL). Both are **generated** from the ontology
definition file on request — never hand-maintained — over **every** domain,
not just the ones you enabled, so they describe every row that can exist; plus
your own attribute definitions as `kv:attr/<definition id>` (deprecated ones
flagged `owl:deprecated`). **Vocabulary only, never row data.** A `sensitive`
attribute definition appears in neither (it is never exported).

- `ontology.ttl` — `owl:versionInfo` is the ontology version; types are
  `owl:Class`es, attributes and relations `owl:DatatypeProperty`/
  `owl:ObjectProperty`s, aligned to Schema.org/PROV-O with
  `rdfs:subClassOf`/`rdfs:subPropertyOf`. `IDENTIFIED_AS`, `MENTIONS` and
  `SUPPORTED_BY` are not properties.
- `ontology.shacl.ttl` — one **closed** `sh:NodeShape` per type (an undeclared
  property is a violation), `required` → `sh:minCount 1`, selects → `sh:in`,
  relation endpoints → `sh:class`, URLs → `sh:pattern`, at least one
  `prov:wasDerivedFrom` on every node, and `kv:AssertionShape` for reified
  edges (every exported edge, temporal or not — #386). It also declares the
  row columns a data export writes (#386): exactly one
  `kv:<ItemType>.statement` per item, `kv:occurredAt`, an item's `kv:dueAt`
  and validity range (`prov:startedAtTime`/`prov:endedAtTime` +
  `kv:validPrecision`), and an entity's aliases (`skos:altLabel`).

**Requires:** `graph:read`.

**Response:** `200`, `Content-Type: text/turtle; charset=utf-8`, the Turtle
document itself — **not** the `{ data }` envelope:

```turtle
@prefix kv: <https://<app slug>.app/ns#> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix schema: <https://schema.org/> .

kv:
    a owl:Ontology ;
    rdfs:label "<app name> ontology" ;
    owl:versionInfo "1.0.1" .

kv:Person
    a owl:Class ;
    rdfs:comment "A human being: …" ;
    rdfs:label "Person" ;
    rdfs:subClassOf schema:Person .
```

**Implementation.** The Turtle is written by the hand-written
`graph/rdf/turtle-writer.ts` — no RDF library is in the request path (spec
§18.4) — and every IRI comes from `graph/rdf/iris.ts`, the same module the
data export (#386) uses, so the two cannot disagree. Rendered documents are
held in a 500-entry LRU keyed by the ETag below.

**Caching.** Both carry a weak `ETag` —
`W/"sha256(<ontology version>:<fingerprint of your attribute definitions>)"` —
so it changes exactly when the ontology version changes or you add, rename or
deprecate an attribute definition. A request whose `If-None-Match` matches is
answered **`304` with no body**. `Cache-Control: private, max-age=0,
must-revalidate`.

**Errors:** `401` unauthenticated · `403` without `graph:read`.

#### POST /graph/exports, GET /graph/exports/{id}, GET /graph/exports

Your graph's **data** as standard RDF (issue #386,
[`docs/specs/ontology.md`](specs/ontology.md) §18.2 item 3) — JSON-LD, Turtle
or N-Quads — rendered by the **`kg.export`** queue job into a file you
download through a short-lived signed URL, exactly the way a note export works.
Realized as this POST + GET pair rather than a single `GET /graph/export?format=`,
because a GET that enqueues work is unsafe to prefetch.

**What is in it.** Your reviewed (`accepted`/`edited`) entities, relations and
facts; **superseded** facts too (history is part of the graph), linked from
their replacement by `kv:SUPERSEDES` and `prov:wasRevisionOf`; and every
citation behind them as an `oa:Annotation` (quote in `oa:hasBody`, source
`kv:segment/<id>` or `kv:note/<id>/v<n>`, a `oa:FragmentSelector`
`t=<start>,<end>` for a timed segment and/or a `oa:TextPositionSelector`).
Every node cites its evidence with `prov:wasDerivedFrom`. Every edge is written
both as a direct triple (`kv:entity/<a> kv:WORKS_FOR kv:entity/<b>`, plus its
aligned property, e.g. `schema:worksFor`) and as a reified `kv:Assertion`
carrying its validity range (`prov:startedAtTime`/`prov:endedAtTime`, finite
bounds only), `kv:validPrecision`, props, `kv:confidence` and citations.
Every IRI follows the rules in §18.1 (`kv:entity/<uuid>`, `kv:item/<uuid>`, …),
and the file **validates against `GET /graph/ontology.shacl.ttl`** by
construction (CI checks it). JSON-LD is compacted with a generated `@context`
(`kv:` plus every standard vocabulary prefix). Output is deterministic: an
identical graph produces an identical file.

**What is never in it.** Merged tombstones, unreviewed and rejected rows,
speaker links, and — under any setting — `sensitive` person facts, their
evidence quotes, and attribute values whose definition is `sensitive`; those
are counted in `stats.excludedSensitive`. Nothing about you as the account
holder (no `dcterms:creator`).

**Requires:** `graph:read` on all three — taking your own graph out is a read.
Owner-scoped: another user's export id is a `404`, never a `403`; there is no
`graph:read_any`.

##### POST /graph/exports

**Request:** `{ "format": "jsonld" | "turtle" | "nquads" }`

**Response:** **`202`** `{ export, reused: false }` when a render was queued —
poll `GET /graph/exports/{id}`. **`200`** `{ export, reused: true }` when an
unexpired, non-failed export of the same format already exists for an
**unchanged** graph: exports are content-addressed on a fingerprint of the
ontology version, the format and your graph's rows (max `updated_at` and row
counts), so any committed change produces a new export and a failed one is
never reused.

```json
{
  "data": {
    "export": {
      "id": "8b2f…",
      "format": "turtle",
      "status": "pending",
      "ontologyVersion": "1.2.0",
      "stats": {},
      "errorMessage": null,
      "createdAt": "2026-09-01T12:00:00.000Z",
      "expiresAt": "2026-09-08T12:00:00.000Z",
      "downloadUrl": null,
      "filename": "<app slug>-graph-2026-09-01.ttl"
    },
    "reused": false
  }
}
```

**Errors:** `400` unknown format · `409` `details.reason: "graph_empty"` when
your graph has nothing readable to export.

##### GET /graph/exports/{id}

The export above. `status` is `pending`/`running` while the job works, then
`ready` or `failed` (`errorMessage` says why, never with row data). Once
`ready`, `stats` is `{ entities, relations, items, evidence,
excludedSensitive, bytes }` and `downloadUrl` is a **15-minute signed URL**
serving the file as an attachment named `filename`
(`<app slug>-graph-<YYYY-MM-DD>.<jsonld|ttl|nq>`) — the `Content-Disposition`
is signed into the URL.

**Errors:** `400` non-UUID id · `404` not yours, missing, or expired.

##### GET /graph/exports

Your unexpired exports, newest first, at most 20: `{ exports: [ … ] }`.

**Expiry.** An export and its file (owned by the graph module — absent from
`GET /kvox/files`, `409` on its generic `DELETE`) are deleted **7 days**
after the request by a daily sweep (the same `kg.export` job type, in sweep
mode). "Forget this person" and the Danger Zone's `content`/`everything` also
delete every export — a file written before still names the forgotten data.

#### POST /graph/imports — import an RDF file as a proposal

The other direction of the export above (issue #387,
[`docs/specs/ontology.md`](specs/ontology.md) §18.3): an RDF file — another
deployment's export, an RDF backup, a CRM/contacts export converted to RDF —
becomes an ordinary **`kind: import` proposal** you review and commit exactly
like an extraction. An import is **not** a third way into the graph: nothing
lands until you send it with `POST /graph/proposals/{id}/commit`, and nothing
lands at all unless the whole file first passes **your** SHACL shapes
(`GET /graph/ontology.shacl.ttl`).

**Request:** `multipart/form-data` with a single `file` part, at most **20 MiB**.
The format comes from the extension, then the declared type: `.ttl` /
`text/turtle` → Turtle, `.jsonld` / `.json` / `application/ld+json` → JSON-LD,
`.nq` / `application/n-quads` → N-Quads; anything else is a `400`.

**Response:** **`202`** `{ proposalId, jobId }`. The file is stored
as a graph-owned object (absent from `GET /kvox/files`), a proposal is
created in `extracting` and the **`kg.import`** job is queued, in one
transaction. Audited `graph.import_created` `{ proposalId, format, bytes }`.

**Errors:** `400` no/empty file, invalid multipart body, or an unreadable
format · `409` `details.reason: "graph_disabled"` (connected knowledge is off;
imports feed the same review pipeline) · `409` `"extraction_running"` — another
import of yours is still `extracting` (one at a time, decided by a partial
unique index at insert; the losing request's file is deleted again) · `413`
over 20 MiB.

**Requires:** `graph:write` — importing curates your graph (§12).

**What `kg.import` does** (server-only, `maxRuntimeMs` 30 min, **one**
attempt — a half-applied import must surface as failed, never resume):

1. **Parse** from storage — Turtle/N-Quads streamed through `n3`, JSON-LD
   through `jsonld.toRDF` with a loader that **refuses every remote context**
   (only this application's own bundled `@context` resolves; no IRI is ever
   dereferenced). More than **200,000** triples is `too_large`; a syntax error
   is `parse_error` (the message names a line, never content); no node typed
   with one of the ontology's classes is `empty`.
2. **Version negotiation** — `owl:versionInfo` on any `owl:Ontology` subject
   (or on the namespace IRI, where an export states it), else the most common
   `kv:ontologyVersion`, else "current". A **newer major** than this
   deployment is `ontology_version_newer` (upgrade first); your own rows still
   awaiting `kg.migrate` is `migration_pending` (the migration is queued); an
   **older** file is reshaped in memory with the declared migrations
   (`stats.migratedFrom`).
3. **Unknown properties** — every predicate a node's shape does not admit is
   **removed and offered** (`stats.unknownProperties`) rather than failing the
   file or being kept silently. One on a relation (`kv:Assertion`) can never
   become an attribute and is recorded already `rejected`.
4. **Validate** what remains against your shapes, in a child process. Any
   `sh:Violation` is `shacl_violations`: the report is stored and **nothing is
   imported** — all or nothing. Warnings are stored and never fail.
5. **Map** to proposal rows with exactly the extraction payloads (`origin:
   "user"`, flag `imported`): entities, relations (a reified `kv:Assertion`'s
   range, precision and props win over the bare triple; `kv:confidence` goes to
   `resolution.score`), items. **`sensitive` person facts are skipped**
   (counted — never ingested in bulk), and so are superseded items, a Meeting's
   `transcriptId`/`noteId` (another deployment's ids) and `entity_ref` values.
   Every row gets one citation of the file itself: `import_object_id`,
   `source_iri` (the node's IRI) and the file's own `oa:Annotation` body text
   for that node, else `"Imported from <filename>"`. Committing copies it onto
   the graph row, so the no-orphans rule holds for imported rows too.
6. **Resolve** — every proposal stage runs, resolution first: an imported
   "Jonty Sample" links to your existing Jonty exactly like an extracted mention.
   Adjudication spends your own AI key when your preferences ask for it; with
   no key the match stays a candidate, flagged, not pre-checked.
7. Pre-check, then `draft`. Any failure above sets `status: "failed"` and
   `stats.failureReason`; no proposal row and no graph row is written.

**Reading an import** reuses the proposal routes unchanged:
`GET /graph/proposals?kind=import&status=…` and `GET /graph/proposals/{id}`.
An import's evidence entries carry `source: "import"` with `importObjectId`
and `sourceIri`. Its `stats`:

```json
{
  "filename": "contacts.ttl",
  "format": "turtle",
  "bytes": 20481,
  "triples": 812,
  "sourceOntologyVersion": "1.1.0",
  "migratedFrom": null,
  "validation": { "conforms": true, "violations": [], "violationCount": 0 },
  "unknownProperties": [
    {
      "offerId": "o3f1c0a9b2d4e",
      "iri": "https://crm.example/ns#nickname",
      "label": "Nickname",
      "count": 12,
      "subjectTypes": ["Person"],
      "sampleValues": ["Jonno", "Mo", "Sam"],
      "suggestedKind": "text",
      "status": "offered"
    }
  ],
  "counts": { "entities": 40, "relations": 55, "items": 3, "skippedSensitive": 1 },
  "failureReason": null
}
```

`violations` holds the first 200 (`{ focusNode, path, message, severity }`,
blank nodes as `_:label`); `violationCount` is the true total. `failureReason`
is one of `parse_error`, `too_large`, `ontology_version_newer`,
`migration_pending`, `shacl_violations`, `empty`, or `null`. While
`extracting`, only `filename`/`format`/`bytes` exist. The stored file is
deleted by the Danger Zone and "Forget this person" (`kg.purge`), like an
export.

##### POST /graph/proposals/{id}/attribute-offers/{offerId}/accept

Body `{}` or `{ "label": "Nickname" }`. Creates the offered attribute
definition — one per entity type the property appeared on, through the same
rules as `POST /graph/attribute-defs`, kind from `suggestedKind`, label from
the body, else the file's own label, else the IRI's last segment — and moves
the property's values into the affected rows' `props` (and `editedPayload`
where you already edited the row), keyed by the new definition's `key`. An
`entity_ref` value keeps only when the row it names is linked to an existing
entity. **Response:** `200` `{ offer, attributeDefs, rowsUpdated,
valuesDropped }`. **Errors:** `400` the property sits only on relations, or no
carrying type is in your graph · `404` not yours / not an import / no such
offer · `409` `proposal_not_draft`, or `offer_decided` (already accepted or
rejected). Requires `graph:write`.

##### POST /graph/proposals/{id}/attribute-offers/{offerId}/reject

Body `{}`. Drops the property's values. **Response:** `200` `{ offer,
attributeDefs: [], rowsUpdated: 0, valuesDropped }`. Same errors as accept.

#### PATCH /graph/entities/{id}

Edit one of your entities by hand — one of the two ways anything changes in
your graph outside a reviewed proposal (§8). Every field is optional, but the
body must change something.

**Requires:** `graph:write`.

**Request:**
```json
{
  "label": "Sasha Example-Li",
  "props": { "title": "CTO", "u_k3v9x0a1bq": null },
  "addAliases": ["Sabby"],
  "removeAliasIds": ["7c9e6679-7425-40de-944b-e07fc1f90ae7"]
}
```

| Field | Rules |
|---|---|
| `label` | 1–200 characters. The **previous label is kept as an alias** (`source: "user"`), so matching still finds the entity by its old name. |
| `props` | A merge: `key → value` sets an attribute, `key → null` clears it, keys you do not send are unchanged. The **merged** result must validate against your effective ontology; an undeclared key is a 400. |
| `addAliases` | Up to 20, 1–200 characters each. One that normalizes to an alias the entity already has is ignored, not an error. |
| `removeAliasIds` | Up to 50. The alias that is the current label cannot be removed. |
| `type` | **Refused.** Change a type through a proposal. |

An `accepted` entity becomes `edited` once anything changes (an `edited` one
stays `edited`). Its evidence is untouched — an edit is curation of a fact
that already has citations. The edit is audited as `graph.entity_edited`
with the changed attribute keys and alias counts, never the values.
Afterwards (never failing the response) `kg.embed` and `kg.entity_digest` are
enqueued for the entity — each only while its handler is registered, the
digest also only while `ai.graphEnabled` is on.

**Response:** `200`
```json
{
  "data": {
    "id": "0b6f0c1e-3a57-4d6e-9d8a-2b0f7f1c9a11",
    "type": "Person",
    "label": "Sasha Example-Li",
    "props": { "title": "CTO" },
    "reviewStatus": "edited",
    "mergedIntoId": null,
    "occurredAt": null,
    "ontologyVersion": "1.0.0",
    "aliases": [
      { "id": "…", "alias": "Sasha Example", "normalized": "sasha example", "source": "extraction", "createdAt": "2026-09-20T10:00:00.000Z" },
      { "id": "…", "alias": "Sasha Example-Li", "normalized": "sasha example-li", "source": "user", "createdAt": "2026-09-26T12:00:00.000Z" }
    ],
    "createdAt": "2026-09-20T10:00:00.000Z",
    "updatedAt": "2026-09-26T12:00:00.000Z"
  },
  "meta": { "timestamp": "2026-09-26T12:00:00.000Z" }
}
```

An alias's `normalized` form (NFKC, lowercase, whitespace collapsed, leading
and trailing punctuation stripped) is what every exact-match lookup reads.

**Errors:** `400` invalid props (`details.issues`, one per path), `type`
sent, an empty body, or an alias that is empty once normalized · `401` ·
`403` your own entity without `graph:write` · `404` `Entity not found` — no
such entity, another user's, or merged.

#### POST /graph/entities/{id}/forget

"Forget this person" (issue #357, epic #344; `docs/specs/ontology.md` §15).
Queues a `kg.purge` job that removes this **Person** — and every entity
previously merged into it — plus everything your graph derived about them:
their aliases, every relation naming them on either end (including the link
from a diarized transcript speaker), every fact where they are the subject,
owner or counterparty, their mentions, their citations, and any draft
proposal item that would re-create them. **Your recordings and notes are
untouched** — they are your own content, and the person's name stays in
them exactly as recorded.

Only a **Person** may be forgotten; delete any other entity type by editing
or reverting the proposal that created it.

**Requires:** `graph:write`.

**Request:**
```json
{ "confirmation": "FORGET" }
```

The body must be exactly this — a stray click, or a replayed request with an
empty body, can never delete anything.

**Response:** `202`
```json
{
  "data": {
    "jobId": "b2e6e2b0-…",
    "entityId": "0b6f0c1e-3a57-4d6e-9d8a-2b0f7f1c9a11",
    "status": "pending"
  },
  "meta": { "timestamp": "2026-09-26T12:00:00.000Z" }
}
```

`status` is `pending` while the job waits for a worker, `running` once
claimed. The person stays visible until it completes — normally within
seconds. **Asking again while a deletion is pending or running for this
entity returns that same `jobId`** — the queue's ordinary active dedup, keyed
on this entity — rather than queuing a second one. The request is audited as
`graph.person_forget_requested`; the job's own completion is audited
separately as `graph.person_forgotten`, carrying row counts only (never a
label, alias or quote — those are exactly the facts about the person you
just asked this deployment to forget).

**Errors:** `400` confirmation missing or not exactly `FORGET`, or the
entity is not a Person · `401` · `403` your own entity without
`graph:write` · `404` `Entity not found` — no such entity, another user's,
or merged.

#### Speaker voiceprints and name suggestions

Voice-based name suggestions for unnamed transcript speakers (epic #821;
`docs/specs/ontology.md` §8.1). **Biometric: no response carries a voiceprint
or audio**, only counts, durations, ids and a suggestion's scores. Suggestions
come from the `kg.voice_match` job and exist only for owners who opted in with
the `graph.voiceprints` preference. No access answers **404**, never 403.

##### GET /graph/speaker-suggestions?transcriptId=

Pending suggestions that a still-unnamed speaker of the transcript is a Person
in your graph, best first. Only speakers that are still placeholders and
Persons that are still live are listed.

**Requires:** `graph:read` and read access to the transcript.

**Response:** `200`
```json
{
  "data": [
    {
      "id": "7c1d2e3f-0a4b-4c5d-8e6f-1a2b3c4d5e6f",
      "speakerId": "2f9a1b8c-3d4e-4f50-9a6b-7c8d9e0f1a2b",
      "entityId": "0b6f0c1e-3a57-4d6e-9d8a-2b0f7f1c9a11",
      "entityName": "Person A",
      "score": 0.71,
      "margin": 0.18,
      "createdAt": "2026-11-14T10:00:00.000Z"
    }
  ],
  "meta": { "timestamp": "2026-11-14T10:00:05.000Z" }
}
```

**Errors:** `400` `transcriptId` missing or not a UUID · `401` · `403` missing
`graph:read` · `404` no such transcript or no access.

##### POST /graph/speaker-suggestions/{id}/accept

Names the speaker with the Person's canonical name, the same way renaming it in
the transcript does (so the graph link follows through `kg.speaker_link`), and
marks the suggestion accepted. Accepting an accepted suggestion is a no-op.

**Requires:** `graph:write`, `transcripts:write` and edit access to the transcript.

**Response:** `200` `{ "data": { "id": "…", "status": "accepted", "decidedAt": "…" } }`

**Errors:** `401` · `403` · `404` no such pending suggestion of yours, or no
access to the transcript · `409` `details.reason: SPEAKER_ALREADY_NAMED`, the
speaker has been named since.

##### POST /graph/speaker-suggestions/{id}/dismiss

Marks the suggestion dismissed; the same speaker and Person pair is never
suggested again. No body.

**Requires:** `graph:write`, `transcripts:write` and edit access to the transcript.

**Response:** `200` `{ "data": { "id": "…", "status": "dismissed", "decidedAt": "…" } }`

**Errors:** `401` · `403` · `404` no such pending suggestion of yours, or no
access to the transcript.

##### GET /graph/voiceprints/summary

Whether voiceprints are on, when you agreed, and how much is stored.

**Requires:** `graph:read`.

**Response:** `200`
```json
{
  "data": { "enabled": true, "consentAt": "2026-11-01T09:30:00.000Z", "people": 4, "samples": 9 },
  "meta": { "timestamp": "2026-11-14T10:00:05.000Z" }
}
```

`people` counts Persons with at least one voiceprint; `samples` counts stored
voiceprints (at most 10 per Person).

##### DELETE /graph/voiceprints

Deletes every voiceprint sample and every pending name suggestion of yours.
Turning the preference off does **not** do this.

**Requires:** `graph:write`.

**Response:** `200` `{ "data": { "deletedSamples": 9, "deletedSuggestions": 2 } }`

##### GET /graph/entities/{id}/voiceprint

What is stored about a Person's voice. Never the voiceprint itself.

**Requires:** `graph:read`.

**Response:** `200`
```json
{
  "data": {
    "enrolled": true,
    "samples": 3,
    "speechMs": 94000,
    "lastUpdatedAt": "2026-11-12T16:20:00.000Z",
    "modelId": "campplus-en-voxceleb-16k"
  },
  "meta": { "timestamp": "2026-11-14T10:00:05.000Z" }
}
```

A Person with no voiceprint answers `enrolled: false`, `samples: 0`,
`speechMs: 0`, `lastUpdatedAt: null`, `modelId: null`.

**Errors:** `401` · `403` · `404` no such entity, not yours, merged, or not a Person.

##### DELETE /graph/entities/{id}/voiceprint

"Forget this voice": deletes your voiceprint samples of this Person and the
pending suggestions that point at them. The Person and your recordings are
unchanged.

**Requires:** `graph:write`.

**Response:** `204`, no body.

**Errors:** `401` · `403` · `404` no such Person.

#### POST /graph/entities/{id}/relations

Set a **Person**'s manager, employer or role by hand (issue #586) — part of
the manual edit, one of the two ways anything changes in your graph outside a
reviewed proposal (§8).

**Requires:** `graph:write`.

**Request:**
```json
{ "type": "HAS_ROLE", "toId": "3f2a…", "props": { "title": "VP", "businessUnit": "Finance" }, "validFrom": "2026-03-01" }
```

| Field | Rules |
|---|---|
| `type` | `REPORTS_TO` (→ a Person), `WORKS_FOR` (→ an Organization) or `HAS_ROLE` (→ an Organization). Anything else is a 400. |
| `toId` | One of your live entities of the type the relation allows. |
| `props` | `HAS_ROLE` only, and required there: `title` (1–200 characters), `businessUnit` (optional). Sent with another type, a 400. |
| `validFrom` | `YYYY-MM-DD`, day precision. Optional; default today (UTC). The relation stays open. |

The three relation types are normally exclusive (§5.4), so the edit applies
the same **closing rule** committing a proposal does: a still-open edge of the
same type from this person to someone else (for `HAS_ROLE`: another role at the
same organization) that started before `validFrom` is closed at that date and
linked to the new edge (`closedRelationIds`). The same fact already in your
graph — restated, inside a known period, or undated — is not duplicated: the
citation is added to it (`created: false`). An undated edge of a different
fact cannot be ordered against a date, so it stays open and `flags` carries
`unordered` (remove it if it is wrong). `overlaps` flags a range that still
overlaps another edge.

The relation is cited by **you**: one evidence row with `source.kind:
"manual"` and the quote "Set by hand: …" (`evidenceId`), so it has evidence
like every other fact and Ask can cite it. A new relation is `edited`. The
edit is audited as `graph.relation_set` (ids, the type and counts, never a
label); afterwards `graph.changed` is emitted and `kg.embed` /
`kg.entity_digest` are enqueued for both entities on the usual conditions.

**Response:** `200`
```json
{
  "data": {
    "relation": {
      "id": "8d1c…", "type": "REPORTS_TO", "fromId": "0b6f…", "toId": "3f2a…", "props": {},
      "valid": { "from": "2026-10-17T00:00:00.000Z", "to": null, "precision": "day" },
      "reviewStatus": "edited"
    },
    "created": true,
    "evidenceId": "e7a0…",
    "closedRelationIds": ["5c44…"],
    "flags": []
  }
}
```

**Errors:** `400` an invalid body, a relation to the entity itself, or an
endpoint of the wrong type (`details.issues`) · `401` · `403` your own
entity without `graph:write` · `404` `Entity not found` — either entity
missing, another user's, or merged.

#### DELETE /graph/entities/{id}/relations/{relationId}

Remove a `REPORTS_TO`, `WORKS_FOR` or `HAS_ROLE` relation from the entity
`{id}` as **wrong** (issue #586) — a correction, not an end date. The relation
is kept as `rejected` and never shown again; its range is left as it was. An
edge it closed when it was set is reopened (`reopenedRelationIds`). To record
that a true fact ended, set the next one instead. Audited as
`graph.relation_removed`.

**Requires:** `graph:write`.

**Response:** `200`
```json
{ "data": { "relationId": "8d1c…", "reviewStatus": "rejected", "reopenedRelationIds": ["5c44…"] } }
```

**Errors:** `400` another relation type · `401` · `403` your own entity
without `graph:write` · `404` either id missing, another user's, merged, or a
relation that does not start at `{id}`.

#### GET /graph/self, POST /graph/self/person

Who you are in your graph (issue #778; `docs/specs/ontology.md` §6.7). The choice is the
`graph.self.entityId` preference (`PATCH /api/user-settings`, `{ "graph": { "self": { "entityId": "<id>" } } }`;
`null` clears it; default `null`, read back as `preferences.self.entityId`).

`GET /graph/self` (`graph:read`) answers `{ self, suggestions, displayName }`: `self` is the chosen
Person resolved (`{ id, label, aliases }`: a Person merged into another is followed to it; one that
is no longer a live Person of yours reads as `null`); while `self` is `null`, `suggestions` lists up
to 5 live Persons whose label or alias equals your profile name. A suggestion is never applied for
you.

`POST /graph/self/person` (`graph:write`), body `{ "label": "<name>" }`, answers `201` with
`{ id, label, aliases }`: a new Person cited "Set by hand". It does not choose it.

**Marking the node.** `isSelf: true` appears on the one Person you chose, in the nodes of the graph
slices (`GET /graph/entities/{id}/neighborhood`, `POST /graph/explore/expand`, paths, connect) and
of `GET /graph/overview`; it is absent on every other node. A resolution row linked to your own
node reports `resolution.source: "self"`.

#### POST /graph/notes/{noteId}/extract

Extract a **draft proposal** from one of your notes (issue #363;
`docs/specs/ontology.md` §6, §8, §19, §20). Queues a `kg.extract` job that
reads the note at its current version, its source transcript (segments and
identified speakers), the meeting context you typed and your **effective
ontology**, makes **one** structured-output call on **your own** AI key, and
writes a proposal: people, organizations, projects, relations, decisions,
commitments, claims and person facts, each citing the transcript line or note
span it came from. Rows reach your graph only through a
commit of the proposal: yours, or the automatic commit of its **safe** rows
(`graph.review.autoCommitSafeRows`, on by default; a note library's own
`autoCommit` overrides it). Ambiguous or possible-duplicate matches, closings,
low-confidence rows and sensitive person facts always wait for you. Calling
this again for a note supersedes its earlier open draft once the new one is
ready, and answers `409 extraction_running` while a run is in flight, so a
repeat is safe. A ready note is also extracted automatically once, when
connected knowledge is on, you hold `graph:write` and your
`extraction.autoExtract` preference is on (the default) — the same job,
`reason: "note_ready"`.

**Requires:** `graph:write`. The note must be yours (`404` otherwise).

**Request** (every field optional; an empty body is `{}`):
```json
{
  "model": "gpt-5.4-mini",
  "userGuidance": {
    "pinnedEntityIds": ["0b6f0c1e-3a57-4d6e-9d8a-2b0f7f1c9a11"],
    "entityTypes": ["Person", "Organization", "Commitment"],
    "relationTypes": ["WORKS_FOR"],
    "instructions": "Only the commitments Lambda made."
  }
}
```

- `model` — run on this model instead of the `graph.extract` task model. It
  must be one this deployment permits (`400` otherwise) and support
  structured output (`409 model_lacks_capability`).
- `userGuidance` — narrows the run (§19.1): `pinnedEntityIds` (≤ 50) are
  live entities of yours to focus on; `entityTypes` / `relationTypes` (≤ 50
  each, ontology keys) limit what is proposed — absent means every type in
  your ontology; `instructions` (≤ 2,000 characters) are preferences that
  narrow or focus the proposal and never override the extraction rules. It is
  stored on the proposal.

**Response:** `202`
```json
{
  "data": {
    "proposal": {
      "id": "5d1c…",
      "noteId": "8a2f…",
      "noteVersion": 3,
      "status": "extracting",
      "model": "gpt-5.4-mini",
      "providerId": "openai",
      "createdAt": "2026-09-26T12:00:00.000Z"
    },
    "estimate": {
      "providerId": "openai",
      "model": "gpt-5.4-mini",
      "inputTokens": 11840,
      "maxOutputTokens": 8000,
      "availableInputTokens": 120000,
      "fits": true,
      "requests": 1,
      "keyConfigured": true
    }
  },
  "meta": { "timestamp": "2026-09-26T12:00:00.000Z" }
}
```

The proposal exists at once with `status: "extracting"`; it becomes `draft`
when the job finishes (or `failed`, with `stats.failure.errorClass` one of
`auth`, `refusal`, `rate_limit`, `budget`, `truncated`, `invalid_output`,
`network`, `timeout`, `unavailable`, `other` and a message; #759: `network`,
`timeout` and `unavailable` mean the provider could not be reached, did not
answer in time or answered 5xx, and the message says so; `other` carries the
job id as a reference and never a thrown message). A request that never left
the API host (DNS failure, connection refused) is retried inside the job with
a short back-off before it fails; a reset or timeout mid-call is not, because
it may have been billed. A newer draft for the same note **discards** the
older one (`stats.discardReason: "superseded"`). The model, provider, exact
system prompt and user content are recorded on the proposal **before** the
provider is called, so a failed run still shows what was asked. Every
proposed row cites at least one piece of evidence it was actually given; rows
that do not — or that name a type outside your ontology, break its attribute
rules, or point at a dropped row — are dropped and counted in `stats.dropped`
(`uncited`, `invalid`, `unknownType`, `dangling`). The request is audited as
`graph.extraction_requested` (`proposalId`, `model`, `reason`, and whether
guidance was given — never its text). The job is `maxAttempts: 1`: a
re-extraction is a person asking again, never an automatic retry on your key.

**`truncated` (issue #435)** is its own failure class, distinct from
`invalid_output`: the model's answer hit its output ceiling mid-object rather
than coming back malformed. Before proposing, the run sizes how many
entities/relations/items one answer may carry from the output ceiling it will
actually be given (row caps, told to the model as prompt copy and schema
`description`s, never a JSON Schema `maxItems`); if the answer is still
truncated, the job re-asks **once**, in the same run, with every row cap
halved and the prompt re-recorded (`stats.truncationRetry: true`) — a second
truncation is terminal `truncated`. `stats.usage` (`inputTokens`/
`outputTokens`) is **summed over every provider call the run made, failed
calls included**: a truncated answer still burned tokens and is billed all
the same, so it is recorded rather than left at zero. See
[`docs/specs/ontology.md`](specs/ontology.md) §6 for the row-cap sizing and
the retry.

**Errors:**
- `400` — a model this deployment does not permit; an unknown type key
  (`details.unknownTypes: string[]`); a pinned id that is not a live entity
  of yours (`details.invalidPinnedIds: string[]`); the prompt is over the
  token budget (the message names the numbers, and `details` carries
  `{ promptTokens, availableInputTokens, model }`) — refused, never
  truncated.
- `401` · `403` without `graph:write`.
- `404` `Note not found` — no such note, deleted, or not yours (the same
  answer for all three).
- `409` `details.reason`: `graph_disabled` (connected knowledge is switched
  off for this deployment), `ai_not_configured`, `ai_key_missing` (the run
  uses your own key), `model_lacks_capability`, `extraction_running` (this
  note already has an extraction in progress — decided by the database at
  insert (`kg_proposals_note_extracting_uniq_idx`), never by a lookup first,
  so two concurrent requests get one `202` and one `409`),
  `note_not_ready` (the note is not `ready`).

#### GET /graph/extract/estimate?noteId=&model=

What extracting a note would cost, without running it: tokens counted with
the provider's own tokenizer over the **exact** prompt a run would send
(reviewer guidance excluded — it is at most 2,000 characters), the budget it
must fit, and `requests: 1`. **Needs no API key** — `keyConfigured` reports
whether you have one rather than refusing.

**Requires:** `graph:read`. **Response:** `200` the `estimate` object shown
above. **Errors:** `400` an invalid `noteId` or a model this deployment does
not permit · `401` · `404` no such note, deleted, or not yours · `409`
`graph_disabled`, `ai_not_configured`, `model_lacks_capability`.

#### Entity resolution and merges

Resolution (issue #364, [`ontology.md` §7](specs/ontology.md#7-entity-resolution-kgresolve))
decides whether a mention is an entity you already have. It runs **inside
extraction** — every proposed entity row arrives with a `resolution` (its top
≤ 10 candidates, each with a `score` and the `signals` behind it:
`alias_exact`, `trigram`, `vector`, `same_meeting`, `org_co_mention`,
`shared_neighbour`, `recent`, `ambiguous`) — and as the bulk `kg.resolve`
job. Your `graph.resolution` preferences set the bands: at or above
`autoLinkThreshold` (default 0.90) the row is linked; below `newThreshold`
(0.55) it is new; between the two it is adjudicated by the `graph.adjudicate`
task model on your own key (`same` / `different` / `uncertain`, never
pre-checked when uncertain), or flagged `possible_duplicate` when
`adjudication` is `off`. A person a transcript speaker is identified as is
linked outright (`source: "speaker"`). Changing either threshold queues one
`kg.resolve` re-scan of your graph; its only output is a `resolution`
proposal of suggested merges for you to review — it never merges anything
itself.

All three routes require `graph:write`; every entity id is authorised as
above (another user's entity, a missing one and a merged tombstone are the
same `404`).

##### POST /graph/entities/:id/merge

Merges `:id` **into** `intoId` (the survivor). `:id` becomes a tombstone
(`reviewStatus: "merged"`, `mergedIntoId` set); every relation, fact,
citation, mention and alias that named it now names the survivor, and its
label becomes one of the survivor's aliases. Relations that became the same
fact (same type, endpoints and validity **and** the same identity props —
HAS_ROLE `{VP}` and `{SVP}` stay two roles, `{VP}` and `{VP, Consulting}`
fold, #445) fold into one — citations kept, and any declared prop the kept
relation lacked copied onto it — and a relation that would point at itself
is retired. Every change is
recorded for the reverse. Audited `graph.entity_merged`
(`{ mergeId, mergedId, source }`).

```json
{ "intoId": "5f0e2b1c-9d4a-4c3e-8b7f-1a2b3c4d5e6f" }
```

**Response:** `200`
```json
{ "data": {
  "merge": { "id": "…", "survivorId": "…", "mergedId": "…", "createdAt": "2026-09-26T12:00:00.000Z" },
  "survivor": { "id": "…", "type": "Person", "label": "Sasha Example", "aliasCount": 4 }
} }
```
**Errors:** `400` the same id twice, an unknown body key, or two different
types (`details.reason: "type_mismatch"`) · `401` · `403` without
`graph:write` · `404` either entity.

##### GET /graph/entities/:id/merges

The entities merged **into** `:id`, newest merge first. Requires `graph:read`;
`:id` must be yours and in your reviewed graph (otherwise `404`).

**Response:** `200`
```json
{ "data": { "merges": [
  { "mergeId": "…", "mergedEntity": { "id": "…", "label": "S. Example", "type": "Person" },
    "createdAt": "2026-09-26T12:00:00.000Z", "reversedAt": null, "reversible": true }
] } }
```
`reversible` is `false` once reversed, or when `:id` has itself been merged
since (reverse that merge first). Pass `mergeId` to `POST /graph/merges/{id}/reverse`.

##### POST /graph/merges/:id/reverse

Undoes one merge exactly: the tombstone is restored and every moved row is
given back. A row deleted or moved elsewhere since is listed in `skipped`
(`{ kind: relation|item|evidence|mention|alias, id, why: deleted_since|moved_since|changed_since }`)
instead of failing the reverse. A prop the merge copied onto a kept relation
is removed again only while it still holds the copied value; one edited since
stays and is reported `changed_since` (#445). Afterwards both entities are re-embedded and
the restored one is re-checked (`kg.resolve`, `reason: "merge_reversed"`).
Audited `graph.merge_reversed` (`{ mergeId, skipped }`). Body: `{}`.

**Response:** `200` `{ merge: { id, survivorId, mergedId, reversedAt }, restored: { id, type, label }, skipped: [] }`.
**Errors:** `400` a non-empty body · `401` · `403` · `404` no such merge,
not yours, or **already reversed** · `409` `revert_conflict` with
`details.conflicts: [{ entity: "survivor", id, mergedInto }]` — the survivor
has since been merged into another entity; reverse that merge first.

##### POST /graph/distinct-pairs

Records that two entities are **not** the same. Resolution never proposes one
as a match for the other again. Order-free and idempotent; audited
`graph.distinct_pair_recorded` (`{ aId, bId, source }`) when new.

```json
{ "aId": "…", "bId": "…" }
```
**Response:** `200` `{ "aId": "…", "bId": "…", "created": true }` — normalized
so `aId < bId`; `created: false` when it was already recorded.
**Errors:** `400` the same id twice · `401` · `403` · `404` either entity.

##### GET /graph/duplicates

Possible duplicates (issue #766): pairs of your own reviewed entities (accepted
or edited, not merged) that probably are one thing, best first. `graph:read`.
Query: `type` (only that entity type), `limit` (1 to 200, default 50). Pairs are
always the same type, and a pair you recorded as "not the same" is left out.

Two sources. `name_pass` is a fast, deterministic pass: one name is a whole-word
run inside the other (`name_contained`: "Avery" / "Avery Example"; "Al" is not
inside "Alan"), one is the initials of the other (`initials`: "OAC" / "Org Alpha
Consulting"), two entities share a normalized name or alias (`alias_match`), or the
labels are trigram-similar at 0.6 or more (`similar_name`), or the names of the two
fall in one group of your personal synonym dictionary (`synonym`, issue #767,
[`/graph/synonyms`](#get-graphsynonyms)). It reads the 2 000
most recently updated entities and at most 200 similar-spelling pairs, through
indexes (never all-pairs). `resolution_proposal` maps the pending rows of your
open `resolution` proposals that suggest a merge; `proposalItemId` names the row.
A pair found by both is listed once, with `source: "resolution_proposal"`.

**Response:** `200`
```json
{ "pairs": [ {
  "a": { "id": "…", "type": "Person", "label": "Avery", "aliases": [], "mentionCount": 4 },
  "b": { "id": "…", "type": "Person", "label": "Avery Example", "aliases": [], "mentionCount": 9 },
  "score": 0.8,
  "reasons": ["name_contained"],
  "source": "name_pass",
  "proposalItemId": "…"
} ] }
```
`score` is 0 to 1: the strongest signal (`alias_match` 0.95, `name_contained`
0.8, `initials` 0.75, `synonym` 0.9, `resolution_proposal` 0.7, `similar_name` its trigram
similarity, at least 0.6) plus 0.05 per further signal. `proposalItemId` is
present only for `resolution_proposal`. Nothing is merged: use
`POST /graph/entities/{id}/merge`.
**Errors:** `400` bad `type` or `limit` · `401` · `403`.

##### POST /graph/duplicates/scan

Queues a `kg.resolve` re-scan of your whole graph (`scope: "all"`, reason
`manual`) that writes a draft `resolution` proposal of suggested merges, on your
own AI key. `graph:write`. A scan already pending or running is joined, not an
error.

**Response:** `202` `{ "queued": true, "alreadyRunning": false, "jobId": "…" }`
**Errors:** `401` · `403` · `409` `details.reason: "graph_disabled"`.

##### GET /graph/synonyms

Your personal synonym dictionary (issue #767): groups of names that mean the
same thing, oldest first. `graph:read`. Always your own groups.

**Response:** `200`
```json
{ "groups": [ { "id": "…", "terms": ["OAC", "Org Alpha Consulting"], "entityType": null,
                "createdAt": "…", "updatedAt": "…" } ] }
```

What a group does (it never creates or merges an entity; it is not a graph write):
- **Resolution** (`kg.resolve`, the extraction resolution stage): a mention is also
  matched, by exact alias, against every other term of a group that contains one
  of its names, so "OAC" finds the entity "Org Alpha Consulting".
- **Possible duplicates**: two same-type live entities with names in one group are
  listed with reason `synonym` (score 0.9).
- **Entity search** (`GET /graph/entities?q=`): the whole query or one of its words
  in a group also finds entities known under the group's other names (at most 10
  extra names).

##### POST /graph/synonyms

`graph:write`. Body `{ "terms": ["OAC", "Org Alpha Consulting"], "entityType": "Organization" }`:
2 to 20 `terms` of 1 to 120 characters; `entityType` is optional (omit or `null`
for every type). Terms are compared with the alias normalization (case, spacing and
edge punctuation ignored) and de-duplicated; the first spelling is kept.

**Response:** `201` the group.
**Errors:** `400` `details.reason: "synonyms_too_few"` (fewer than two distinct
names once normalized), `"synonyms_invalid_term"` (no letter or digit) or
`"unknown_entity_type"` · `401` · `403` · `409` `details.reason: "synonyms_limit"`
(500 groups per user).

##### PATCH /graph/synonyms/{id}

`graph:write`. Replaces the group's `terms` and `entityType` (same body and rules
as `POST`). **Response:** `200` the group. **Errors:** `400` as `POST` · `401` ·
`403` · `404` no such group, or not yours.

##### DELETE /graph/synonyms/{id}

`graph:write`. **Response:** `204`. **Errors:** `401` · `403` · `404` no such
group, or not yours.

**Jobs.** `kg.resolve` (`{ maxRuntimeMs: 20 min, maxAttempts: 1 }`) and
`kg.embed` (`{ maxRuntimeMs: 5 min, maxAttempts: 3 }`, content-hash keyed so a
retry re-embeds nothing that is unchanged) are server-only, run on your own
AI key, and are throttled on your own provider bucket. `kg.embed` never embeds
a `sensitive` personal fact.

#### Topics from past meetings

Meetings extracted before Topics existed list their subjects only as plain
text (issue #666, epic #661; [`ontology.md` §11](specs/ontology.md#11-job-types)).
Both routes require `graph:write` and act only on **your own** meetings (no id
in the path, so there is nothing to answer `404` for).

##### POST /graph/topics/promote

Queues `kg.topics_promote` (`{ maxRuntimeMs: 30 min, maxAttempts: 3 }`,
server-only, on your own AI key). It matches each topic string to the Topics
you already have, then writes **draft proposals** to review at `/graph/review`:
one per Topic, holding the Topic (new or linked) and a "Meeting discussed Topic"
row per meeting, each citing the meeting's own source. Nothing reaches your
graph until you commit a proposal; running it again proposes nothing already
proposed or already in your graph. A request while a run is pending or running
joins it.

**Response:** `202` `{ "jobId": "…", "deduplicated": false }`
**Errors:** `401` · `403` · `409` `details.reason: "graph_disabled"` (connected
knowledge is off for this deployment).

##### GET /graph/topics/promote

**Response:** `200` `{ "job": { "id", "status": "pending" | "running" |
"succeeded" | "failed", "createdAt", "finishedAt" } | null, "proposedTopics": 0 }`
— your latest run (`null` if you never ran it) and the topic proposals waiting
for review, which grows while a run works.
**Errors:** `401` · `403`.

#### Proposals — review, commit, revert

A **proposal** is what extraction (and `kg.resolve`, and later imports)
produces instead of writing your graph: a set of rows — entities, relations,
facts, and `closing` edits to existing time-bounded relations — each with its
citations, waiting for your decision (issue #366,
[`ontology.md` §8, §19](specs/ontology.md#8-the-proposal-and-send-to-graph)).
Nothing reaches your graph until you **commit** it, and the commit is the one
transaction where the no-orphans rule is enforced. Every route below is
owner-only through `GraphAccessService`: another user's proposal and a missing
one are the same `404` (`Proposal not found`); your own without
`graph:write` is a `403`. Reads need `graph:read`, every write `graph:write`.

Lifecycle: `extracting → draft | failed`, `draft → committed | discarded`,
`failed → discarded`, `committed → reverted`. Review writes (decide, bulk,
add, commit) take a row lock on the proposal and answer **409**
`proposal_not_draft` once it has left `draft` — including the loser of two
concurrent commits.

**Shapes.** A *summary* is `{ id, kind (extraction|import|resolution), status,
noteId, noteTitle, noteVersion, noteCurrentVersion, model, providerId,
userGuidance, counts, stats, failure: { errorClass, message } | null,
createdAt, committedAt, revertedAt }`. `counts` is `{ total, pending, accepted
(accept+edit+merge_into), rejected, known, byGroup }` with **every** group key
present: `Person`, `Organization`, `Project`, `Meeting`, `Decision`,
`Commitment`, `Claim`, `PersonFact`, `Other` (any further entity type),
`relations`, `closings`. A *row* is `{ id, kind (entity|relation|item|closing),
origin (ai|user), groupKey, decision (pending|accept|edit|reject|merge_into),
payload, editedPayload, effectivePayload (editedPayload ?? payload), display:
{ title, subtitle }, resolution (+ refLabel) | null, mergeIntoId, distinctFrom,
flags, prechecked, evidence[], committedRefId, fills }`. `fills` (issue #444)
is set only on a `known` relation row whose props would add to the stored
relation it matched — e.g. `{ "businessUnit": "Consulting" }`, also spelled
into `display.subtitle` as `adds Business unit: Consulting` — and is `null`
otherwise. `display` is rendered by the
server — `"Sasha Example → works for → Org Lambda Robotics"`, `"Commitment · Sasha
Example · due Mar 10, 2026"`, `"Closes: Sasha Example works for OldCo, 2019 → Mar
2026"` — so a client never re-derives it. Each `evidence` entry is `{ id,
source: segment|note|import, transcriptId, segmentId, segmentRev, startMs, endMs,
noteId, noteVersion, charStart, charEnd, quote, importObjectId, sourceIri,
speakerName, stale }` (`import` — issue #387 — cites the uploaded file: never
stale);
`stale` is true once the segment's `rev` or the note's version has moved on,
or its source is gone. `prechecked` is what the extraction pre-check ticked,
kept even after you change the row.

##### GET /graph/proposals?status&kind&noteId&transcriptId&cursor&limit

Your proposals, newest first (`createdAt desc, id desc`). `status` defaults to
`draft`; `transcriptId` finds proposals whose note came from that transcript,
directly or through a chain of notes. `limit` 1–50 (default 20); `cursor` is
opaque — an unreadable one is a `400`, never a silent restart.
**Response:** `200` `{ items: Summary[], nextCursor: string | null }`.

##### GET /graph/proposals/:id?include=context

`200` `{ proposal: Summary, items: Row[], context }`. Rows are ordered by the
group order above, then `display.title`. `context` is `null` unless
`?include=context`, which returns `{ systemPrompt, userContent }` — the exact
prompt the extraction sent, your own data.

##### GET /graph/notes/:noteId/proposal

`200` `{ proposal: Detail | null }` — the newest proposal for the note whose
status is anything but `discarded`. `404` for a note you cannot see.

##### PATCH /graph/proposals/:id/items/:itemId

Record one decision:

```json
{ "decision": "edit",
  "editedPayload": { "type": "Person", "label": "Sasha Example", "aliases": [], "props": {} },
  "relinkTo": { "field": "to", "target": { "entityId": "…" } },
  "distinctFrom": ["…"],
  "evidence": { "add": [{ "source": "note", "noteVersion": 4, "charStart": 120, "charEnd": 131, "quote": "Sasha Example" }], "remove": ["…"] } }
```

- `accept` takes the payload (keeping an earlier edit); `edit` requires the
  **full** `editedPayload`, validated against your effective ontology with
  closed props (`details.issues`, each `{ path, message }`). An entity may
  change `type` — its link is cleared, only candidates of the new type stay,
  and it gains the `type_changed` flag. An item's `statementHash` is always
  recomputed. `reject`; `pending`; `merge_into` (entity rows only,
  `mergeIntoId` required): "this is the existing X" — at commit the proposed
  entity is not created, its label becomes an alias of X and its citations
  attach to X. `mergeIntoId` must be a live entity of yours (`404`) of the
  same type (`400`).
- `relinkTo` re-points one endpoint (`from`/`to` on a relation;
  `subject`/`owner`/`counterparty`/`meeting` on an item; `null` only for the
  last three). A `{ ref }` target must be an entity row of this proposal that
  is not rejected; a `{ entityId }` target a live entity of yours. The type
  must fit the relation's or item's allowed endpoint types.
- `distinctFrom` (entity rows): "not the same as" these candidates — they
  leave `resolution.candidates` (and `resolution.ref`, if it was one) and are
  recorded as distinct pairs at commit.
- `evidence.add` spans are validated (below); `evidence.remove` ids must be
  this row's citations, and a row can never be left with none (`400`
  `details.reason: "would_orphan"`).

**Response:** `200` `{ item: Row, counts }`. Per-row decisions are not
audited — the commit is.
**Errors:** `400` as above, or a field that does not go with the decision ·
`404` proposal, row, entity or evidence · `409` `proposal_not_draft`,
`stale_note_version`, `stale_segment_rev`.

**Span validation** (here and on add). A `note` span must name the note's
**current** version (`409` `stale_note_version` otherwise) with `0 ≤ charStart
< charEnd ≤ body length`, and `body.slice(charStart, charEnd)` must equal
`quote` after Unicode NFC and whitespace collapse on both sides (`400`
`span_mismatch`). A `segment` span must be a line of the note's **origin
transcript** (`400` `span_outside_source` for any other, even one you can
read), at its current `rev` (`409` `stale_segment_rev`), with the same quote
check; the stored citation carries the line's `startMs`/`endMs`. A
`source_text` span (#789) is a span of the full text the proposal's note was
generated from (an AI-generated note made from a document, whose extracted text
is stored): `0 ≤ charStart < charEnd ≤ text length` and the same quote check
(`400` `span_mismatch`); a note with no such text answers `400`
`span_outside_source`. The stored citation records the text object and its
length, and keeps the note for the deep link.

##### POST /graph/proposals/:id/items/bulk

`{ "itemIds": ["…"], "decision": "accept" | "reject" | "pending" }` (1–500).
**Response:** `200` `{ updated, skipped: [{ itemId, reason }], counts }`. A
sensitive person fact and a closing are **never** accepted in bulk
(`sensitive_requires_individual_accept`, `closing_requires_individual_accept`
— accept them one at a time); an id that is not a row of this proposal is
`not_found`. **Errors:** `404` · `409` `proposal_not_draft`.

##### POST /graph/proposals/:id/items

Add what the extraction missed, from a text selection:

```json
{ "kind": "relation",
  "payload": { "type": "WORKS_FOR", "from": { "ref": "e1" }, "to": { "entityId": "…" },
               "validFrom": null, "validTo": null, "precision": "unknown" },
  "evidence": [{ "source": "segment", "segmentId": "…", "segmentRev": 2, "charStart": 8, "charEnd": 18, "quote": "Sasha Example" }] }
```

The server assigns the row's `ref` (`u1`, `u2`, …), marks it `origin: "user"`
and `accept`s it; for an entity, `existingEntityId` makes it `merge_into` that
entity instead. 1–10 spans, validated as above. **Response:** `201` `{ item,
counts }`. **Errors:** `400` payload (`details.issues`), `span_mismatch`,
`span_outside_source` · `404` proposal or `existingEntityId` · `409`
`proposal_not_draft`, `stale_note_version`, `stale_segment_rev`.

##### POST /graph/proposals/:id/commit

"Send to graph". Body `{}`. **One Serializable transaction**:

1. every `accept`/`edit`/`merge_into` row is validated first — effective
   ontology, closed props, endpoint types, every `{ ref }` endpoint an
   accepted entity row, link and merge targets still there. Any failure is a
   `400` `details.items: [{ itemId, issues: [{ path, message, code? }] }]`
   (codes include `endpoint_not_accepted`, `merge_target_gone`,
   `link_target_gone`) and **nothing is written**;
2. entities: a row with `resolution.ref` or `merge_into` links — its
   citations attach to the existing entity and its label is learned as an
   alias; otherwise the entity is created (`edited` when you edited it);
3. relations, then facts, per the dedup verdict: `known` / `same` add the
   citations to the existing row (`same` on a commitment also applies its
   status / due-date change); `supersedes` inserts and retires the old row;
   anything else inserts — and a fact already in your graph verbatim is
   "known, skipped", its citations attached there. A `known` relation also
   **fills** the props it adds that the stored relation lacks (issue #444 —
   `{VP}` stored, `{VP, Consulting}` restated → the stored row gains
   `businessUnit`): declared, non-deprecated props only, and **never** an
   overwrite of a value already there. A start-only
   `WORKS_FOR`/`HAS_ROLE`/`REPORTS_TO` is a continuing state (`[from, )`);
4. closings: the old open relation's validity ends at `closeAt` and it points
   at the relation that closed it — skipped when that relation was not
   committed;
5. every row this commit created or linked is checked **inside the
   transaction** for at least one citation. A violation is a bug, not your
   input: `500`, logged, and the whole commit rolls back;
6. distinct pairs and note mentions are recorded; a `resolution` proposal's
   accepted suggestions become merges and its rejections distinct pairs.

The commit also writes an internal `commit_log` — the undo record `revert`
reads, never serialized to clients. Rows still `pending` are not sent and not remembered as rejected. Afterwards
(never failing the response) `kg.embed` and `kg.entity_digest` are queued for
what changed — each only while its handler is registered, the digest also
only while connected knowledge is enabled. Audited `graph.proposal_committed`
(the result plus `noteId`).

**Response:** `200` `{ proposal: Summary, result: { created: { entities,
relations, items }, linked, evidenceAdded, closingsApplied, closingsSkipped,
superseded, aliasesAdded, distinctPairsRecorded, skippedPending, propsFilled } }`
(`propsFilled` — the props `known` relations added, issue #444).
**Errors:** `400` as above · `404` · `409` `proposal_not_draft` · `500`
no-orphans violation.

##### POST /graph/proposals/:id/discard

Body `{}`. A `draft` or `failed` proposal becomes `discarded`. Audited
`graph.proposal_discarded` (`{ noteId }`). **Response:** `200` `{ proposal }`.
**Errors:** `404` · `409` `proposal_not_draft` for any other status.

##### POST /graph/proposals/:id/revert

`{ "confirmPartial": false }`. Undoes a commit — but only what nobody has
touched since. A created entity, relation or fact is reverted when it was not
edited since, has no citations beyond the commit's own, is not named by
anything created later, and was not merged since; a changed fact or closed
relation is restored when it still holds exactly what the commit wrote, and
a `known` relation's filled props (issue #444) are removed again when every
filled key still holds the value the commit wrote;
citations, learned aliases, mentions and distinct pairs are always removed;
merges are reversed. Everything else is **kept** and listed as `{ kind:
entity|relation|item|closing|alias|item_change|relation_fill, id, label, why:
edited_since|referenced_since|merged_since|evidence_since }` (an entity a kept
row still names is kept too, `referenced_since`).

With anything to keep and `confirmPartial: false`, the answer is **409**
`revert_conflict` with `details: { conflicts, revertible }` and **nothing
changes**; send `confirmPartial: true` to revert the rest. The proposal
becomes `reverted`; its rows keep their decisions. Audited
`graph.proposal_reverted` (`{ reverted, kept, partial }`).

**Response:** `200` `{ proposal: Summary, result: { reverted, kept } }`.
**Errors:** `404` · `409` `proposal_not_committed` (not, or no longer,
committed), `revert_conflict`.

##### GET /graph/review-queue

Your open draft proposals across notes, grouped by library, import batch
(`type: batch`) or `other` (notes imported on their own). Query: `limit` (1 to
500, default 500). For each draft: how many rows the safe policy would accept
(`safe`, which includes rows already accepted) and how many wait for a person
(`waiting`). A stale proposal (the note changed since extraction) counts no
safe rows. Counts use your `graph.review.minConfidence` preference (default
0.7), echoed as `minConfidence`.

**Requires:** `graph:read`

**Response:** `200` `{ groups: [{ key: { type, id, label }, proposals: [{
proposalId, noteId, noteTitle, noteVersion, stale, counts: { total, safe,
waiting }, createdAt }], totals }], totals: { proposals, stale, total, safe,
waiting }, minConfidence, truncated }`. `truncated` is `true` when more drafts
exist than `limit`; the newest are listed.

##### POST /graph/proposals/commit-batch

Commits the safe rows of many of your drafts. Body: exactly one of `batchId`,
`libraryId` or `proposalIds` (1 to 500 ids), and `policy: "safe"`. For each
draft in scope, in order: a stale one is skipped; the rows the safe policy
accepts are accepted; the proposal is committed on its own through the
ordinary commit (its own Serializable transaction); one proposal failing never
stops the others.

The safe policy never accepts a `sensitive` PersonFact, a closing, an
ambiguous resolution or a new merge, a row below `graph.review.minConfidence`,
a row flagged by the pre-check, or a row whose endpoint entity is not itself
accepted. Those rows **wait**, with one of the reasons `sensitive`, `closing`,
`ambiguous`, `merge`, `low_confidence`, `flagged`, `blocked_endpoint`.

A commit marks the whole proposal `committed` and leaves `pending` rows
undecided, so the waiting rows are moved into a new draft of the same note
(`remainderProposalId`; their ids and evidence follow). When the note already
has another draft, the rows stay where they are and `remainderProposalId` is
`null`. Audited `graph.proposals_batch_committed` (ids and counts only).

**Requires:** `graph:write`

**Response:** `200` `{ results: [{ proposalId, status (committed|skipped|failed),
accepted, waiting, reason?, remainderProposalId? }] }`. `reason` is `stale`,
`not_draft` or `nothing_to_commit` for a skip, and an error code for a failure.

**Error Cases:**
- `400` - Not exactly one selector, or a policy other than `safe`
- `404` - No such batch or library, or not yours

##### POST /graph/import-batches/{batchId}/retry-extractions

Queues graph extraction again for the notes of one of your import batches
whose latest attempt at the current version failed, or that were never
extracted. Runs at the low bulk priority (`KG_EXTRACT_BULK_PRIORITY = 50`) on
your own AI key. Nothing is queued for a note that is being extracted or
already has a draft.

**Requires:** `graph:write`

**Response:** `202` `{ requeued }` — how many notes were queued.

**Error Cases:**
- `404` - No such batch, or not yours

#### Attribute definitions

Your own attributes on the ontology's types — "Nickname" on `Person`, "Tier"
on `Organization` (§17.3). A definition appears in
[`GET /graph/ontology`](#get-graphontology) with `source: "user"`, and values
are stored in an entity's `props` under its key. Owner-only: another user's
definition is a `404` (`Attribute definition not found`). Each change is
audited (`graph.attribute_def_created`, `graph.attribute_def_updated`,
`graph.attribute_def_deprecated`) with `{ entityType, key, kind }` only.

Every route returns (or lists) this shape:
```json
{
  "id": "5f0e2b1c-9d4a-4c3e-8b7f-1a2b3c4d5e6f",
  "entityType": "Person",
  "key": "u_k3v9x0a1bq",
  "label": "Tier",
  "kind": "select",
  "options": { "choices": [{ "value": "gold", "label": "Gold" }] },
  "extractable": true,
  "extractionHint": "The customer tier, if the source names one.",
  "sensitivity": null,
  "sortOrder": 0,
  "deprecatedAt": null,
  "createdAt": "2026-09-26T12:00:00.000Z",
  "updatedAt": "2026-09-26T12:00:00.000Z"
}
```

##### GET /graph/attribute-defs

Your definitions, ordered by entity type, sort order, then creation time.
Query: `entityType` (only that type), `includeDeprecated` (`true`/`false`,
default `false`). **Requires:** `graph:read`. **Response:** `200`
`{ "data": { "items": [ … ] } }`.

##### POST /graph/attribute-defs

**Requires:** `graph:write`.

```json
{
  "entityType": "Person",
  "label": "Tier",
  "kind": "select",
  "options": { "choices": [{ "value": "gold", "label": "Gold" }] },
  "extractable": true,
  "extractionHint": "The customer tier, if the source names one.",
  "sensitivity": null,
  "sortOrder": 0
}
```

- `kind`: `text`, `number`, `date`, `boolean`, `select`, `multi_select`,
  `url` or `entity_ref`.
- `select`/`multi_select` need `options.choices` (1–100, unique values;
  value 1–60, label 1–80 characters). `entity_ref` needs
  `options.targetTypes`, each an entity type in your graph. No other kind
  takes `options`.
- `extractable: true` needs an `extractionHint` (1–500 characters) — it is
  what the model is asked.
- At most **50 live definitions** per entity type.

The **key is generated by the server** — `u_` plus ten lowercase
alphanumerics — and is permanent; the label stays renameable.

**Response:** `201` the definition. **Errors:** `400` unknown entity type,
options invalid for the kind, a missing hint, or the limit · `401` · `403`
without `graph:write`.

##### PATCH /graph/attribute-defs/{id}

**Requires:** `graph:write`. Body: any of `label`, `options`, `extractable`,
`extractionHint`, `sensitivity`, `sortOrder`, `deprecated`.

- `kind`, `entityType` and `key` are **immutable** (400 if sent).
- Choices can be added or relabelled but **never removed** — stored values
  would lose their label. The 400 names them in `details.removedChoices`.
- `deprecated: true` retires the definition; `false` restores it.

**Response:** `200` the definition. **Errors:** `400` · `401` · `403`
without `graph:write` · `404`.

##### DELETE /graph/attribute-defs/{id}

**Deprecates — never deletes** (§17.3): stored values keep their key and stay
readable, and the attribute leaves forms and extraction. Idempotent: a
second call returns the same definition with the same `deprecatedAt`.

**Requires:** `graph:write`. **Response:** `200` the definition with
`deprecatedAt` set. **Errors:** `401` · `403` without `graph:write` · `404`.

#### Reading your graph

The read layer (issue #370, epic #347): the entity index and an entity's
page, its bounded neighbourhood and timeline, its mentions, citation links,
and the explorer's one-hop expand. `packages/kvox-api/src/graph/read/` is the whole
surface, exported as `GraphReadService`, `GraphNeighborhoodService` and
`GraphEvidenceService` for the entity brief and the Ask agent to reuse
(later issues) rather than re-querying these tables themselves.

**Requires:** `graph:read` on every route below. **Owner-scoped and
404-never-403**, exactly as stated above: a row that does not exist, is
another owner's, was never accepted into the graph (`unreviewed`/
`rejected`), or is a merge tombstone all answer the identical 404. The
timeline is the one exception that shows more than the readable set — it
also returns `superseded` items, flagged, because a timeline's purpose is
history.

`as_of` (every as-of-aware route below) is `YYYY-MM-DD` (meaning
`00:00:00Z` that day) or a full ISO 8601 datetime with an offset; absent
means now. It evaluates temporal relations and items exactly as
`docs/specs/ontology.md` §5.4 defines "as of": half-open `[from, to)`
ranges, a `null` bound meaning unbounded. ⚠ **Deliberate deviation from
this issue's original text**: evaluating a relation `as_of` also considers
`superseded` relations, not only `accepted`/`edited` ones — matching
#353's own `AS_OF_STATUSES` engine exactly, because a relation an
`as_of` query is asking about may be exactly the one a later edit closed
and superseded (`docs/specs/ontology.md` §5.4's worked example). A bad
`as_of` is a **400**.

The neighbourhood, expand and timeline queries run under a **3-second
statement timeout**; a query that exceeds it is a **503** with
`details.reason: "graph_query_timeout"` rather than hanging the request.

##### GET /graph/entities

The entity index: your people, organizations, projects, topics, products and
meetings (every entity type in your effective ontology), keyset-paginated by `nextCursor`.

| Parameter | Notes |
|---|---|
| `type` | Comma-separated entity type keys, e.g. `Person,Organization`. Default: every type. An unknown key is a **400** naming it. |
| `q` | Fuzzy match (pg_trgm) on labels and aliases. Returns the top `limit` by similarity; `nextCursor` is always `null` and `sort` is ignored. |
| `transcriptId` | Only the Persons `IDENTIFIED_AS` a speaker in this transcript, each with the `speakerIds` identified as them. **404** without `view` access to the transcript. |
| `sort` | `updated` (default): most recently changed first. `viewed`: only entities you have opened (your `kg_entity_views`), most recent first. `mentions`: the most-mentioned first (see below). Ignored with `q`. |
| `since` | With `sort=mentions` only: `YYYY-MM-DD` (00:00:00Z that day) or an ISO 8601 datetime with an offset. Only mentions recorded on or after it count, and an entity with none is left out. Ignored for the other sorts. A value that is neither is a **400**. |
| `cursor` | `nextCursor` from a previous page of **this same route**; a cursor from another list is a **400**. |
| `limit` | 1–50, default 25. |

**Response:** `200`
```json
{
  "data": {
    "items": [
      {
        "id": "0b6f0c1e-3a57-4d6e-9d8a-2b0f7f1c9a11",
        "type": "Person",
        "label": "Sasha Example-Li",
        "aliases": ["Sasha Example"],
        "mentionCount": 4,
        "lastSeenAt": "2026-09-20T10:00:00.000Z",
        "speakerIds": ["A"]
      }
    ],
    "nextCursor": null
  }
}
```

`speakerIds` is present only with `?transcriptId=`.

**`sort=mentions`** (GIC-09, the explorer's "Who and what is active"): ranks your
entities by the number of distinct notes plus transcripts that mention them
(`kg_mentions`, the same readability rules as `mentionCount`), counting only
mentions with `created_at >= since` when `since` is given; ties break on the
entity id. It returns the top `limit` and no further pages (`nextCursor` is
always `null`, like `q`), and `type` still filters. `mentionCount` in each item
stays the all-time count. It reads only your own graph: another user's entity
or mention never counts, and nothing about access changes (no access is a
**404**, never a **403**).

**Errors:** `400` unknown `type` key, a malformed `since`, a cursor from another list, or no
`view` access is distinguished from "no such transcript" only by the 404
below · `401` · `403` without `graph:read` · `404` `transcriptId` does not
exist or you cannot view it.

##### GET /graph/entities/{id}

One entity: its attributes, every alias, when it was first and last seen in
a meeting, and the counts its page shows (`sensitive` person facts are not
counted).

**Response:** `200`
```json
{
  "data": {
    "id": "0b6f0c1e-3a57-4d6e-9d8a-2b0f7f1c9a11",
    "type": "Person",
    "label": "Sasha Example-Li",
    "props": { "title": "CTO" },
    "aliases": [{ "id": "…", "alias": "Sasha Example", "source": "extraction" }],
    "occurredAt": null,
    "reviewStatus": "edited",
    "ontologyVersion": "1.0.0",
    "firstSeenAt": "2026-01-10T09:00:00.000Z",
    "lastSeenAt": "2026-09-20T10:00:00.000Z",
    "counts": {
      "relations": 6,
      "mentions": 4,
      "evidence": 11,
      "items": { "commitment": 2, "decision": 0, "claim": 3, "person_fact": 1 },
      "openCommitments": 1,
      "relationsByType": { "WORKS_FOR": 1, "REPORTS_TO": 2, "ATTENDED": 3 },
      "relationsByNeighborType": { "Organization": 1, "Person": 2, "Meeting": 3 }
    },
    "createdAt": "2026-01-10T09:00:00.000Z",
    "updatedAt": "2026-09-20T10:00:00.000Z"
  }
}
```

`counts.relationsByType` and `counts.relationsByNeighborType` split the same
readable, currently valid relations that `counts.relations` counts, by
relation type and by the type of the entity at the other end (both
directions); each sums to `relations`. They feed the explorer inspector's
Expand menu ("Works for 3", "Person 2"): choosing one sends `types` or
`relationTypes` to `POST /graph/explore/expand`. An older API omits them.

A merged entity (a tombstone) returns `200` with `reviewStatus: "merged"` and
`mergedIntoId` set to the survivor's id, so a page can redirect; its `aliases`
are empty, its counts `0` and `firstSeenAt`/`lastSeenAt` `null`. A live entity
returns `mergedIntoId: null`.

**Errors:** `401` · `403` without `graph:read` · `404` no such entity, not
yours, or not yet reviewed (unreviewed or rejected).

##### GET /graph/entities/{id}/mentions

The notes and transcripts linked to this entity, one row per document,
newest first, keyset-paginated by `nextCursor`. A document that was
deleted, or a transcript whose share you lost, stays in the list with
`available: false` and `title: null`.

Query: `cursor`, `limit` (1–50, default 25).

**Response:** `200`
```json
{
  "data": {
    "items": [
      { "kind": "transcript", "id": "…", "title": "Q3 Pricing Review", "occurredAt": "2026-09-20T10:00:00.000Z", "available": true }
    ],
    "nextCursor": null
  }
}
```

**Errors:** `400` a cursor from another list · `401` · `403` without
`graph:read` · `404` no such entity, not yours, or merged.

##### GET /graph/entities/{id}/brief

"What's the latest on …?" in one call (issue #372, epic #347;
`docs/specs/ontology.md` §9.1, §9.2). **Assembled from stored rows only —
this request never calls an AI model and never answers 409.** Five
deterministic, cited sections, plus an optional sixth for risks; the latest AI-written digest as it was last
stored; and related sources fusing full-text/semantic search with the
documents your own graph cites for this entity.

- **`sections`** — **What changed** (items about the entity in the window) ·
  **Decisions** (`superseded` flagged) · **Open commitments** (`theirs`: this
  entity — or, for an Organization/Project, anyone with an open `WORKS_FOR`
  to it — owes the commitment; `yours`: it was promised to them) · **Risks /
  claims** · **People changes** (a `soft`-exclusive relation that started or
  ended in the window, touching the entity or its 1-hop Persons — a
  promotion surfaces as one `ended` + one `started`). Every entry cites at
  least one evidence id you own; `sensitive` person facts never appear.
  **`openRisks`** (optional, for a `Project`, `Product` or `Organization`):
  the open, not-superseded `Risk` items about the entity, highest `severity`
  first and then newest (at most 10), each cited. The key is absent when
  there is none, and always when the `work` domain is off.
- **`digest`** — the latest `kg.entity_digest` job's output, each statement
  citing the evidence it relies on, or `null` before the first run (or with
  `as_of`). When it is stale (nothing written since the entity's newest
  change) and nothing is already queued, **this request enqueues a
  refresh** (`digestPending: true`) after a configuration-only check —
  never a provider call — or reports why it cannot in `digestUnavailable`.
  A refresh less than 15 minutes after a failed one is not retried, so a
  down provider is not re-billed on every view.
- **`related`** — up to 8 transcripts/notes: `SearchService`'s hybrid
  full-text/semantic search over the entity's label, fused
  (`reciprocalRankFusion`) with the documents your graph cites for this
  entity, then weighted by recency and confidence. `inGraph` says whether
  the graph arm found it too — a hit the graph never linked still surfaces
  (§9.4: graph-only retrieval is forbidden by design).

**Query parameters:**

| Parameter | Notes |
|---|---|
| `since` | `YYYY-MM-DD` or an offset datetime. Start of the "what changed" window. Default: when you last opened this brief, else the digest's `coversUntil`, else 30 days before `asOf`. |
| `as_of` | Evaluate the brief as of this instant instead of now. `digest` is `null`, nothing is enqueued, and your last-viewed time is not moved. |
| `markViewed` | `true`/`false`, default `true`. Records this visit as "last looked" (ignored with `as_of`). |

**Response:** `200`
```json
{
  "data": {
    "entity": { "id": "0b6f0c1e-3a57-4d6e-9d8a-2b0f7f1c9a11", "label": "Org Kappa", "type": "Organization" },
    "window": {
      "since": "2026-08-27T00:00:00.000Z",
      "sinceSource": "last_viewed",
      "asOf": "2026-09-26T12:00:00.000Z",
      "lastViewedAt": "2026-08-27T00:00:00.000Z"
    },
    "digest": {
      "statements": [
        { "text": "Sasha Example-Li was promoted to CTO.", "evidenceIds": ["e1a2b3c4-…"] }
      ],
      "coversUntil": "2026-09-01T00:00:00.000Z",
      "generatedAt": "2026-09-01T00:05:00.000Z",
      "model": "gpt-5.4-mini"
    },
    "digestStale": true,
    "digestPending": true,
    "digestUnavailable": null,
    "sections": {
      "whatChanged": [
        {
          "itemId": "9a2e…", "kind": "commitment", "title": null,
          "statement": "Ship the Q3 pricing memo", "occurredAt": "2026-09-01T00:00:00.000Z",
          "precision": "day", "status": "open", "dueAt": "2026-09-15T00:00:00.000Z",
          "ownerPerson": { "id": "0b6f…", "label": "Sasha Example-Li", "type": "Person" },
          "counterparty": null, "superseded": false, "evidenceIds": ["e1a2b3c4-…"]
        }
      ],
      "decisions": [],
      "openCommitments": { "theirs": [], "yours": [] },
      "risksClaims": [],
      "peopleChanges": [
        {
          "relationId": "3c1f…", "type": "HAS_ROLE", "change": "started",
          "at": "2026-09-01T00:00:00.000Z", "precision": "day",
          "person": { "id": "0b6f…", "label": "Sasha Example-Li", "type": "Person" },
          "other": { "id": "…", "label": "Org Kappa", "type": "Organization" },
          "title": "CTO", "evidenceIds": ["e1a2b3c4-…"]
        }
      ]
    },
    "related": [
      {
        "kind": "transcript", "id": "…", "title": "Q3 Pricing Review",
        "snippetHtml": "...quarterly <mark>pricing</mark> review is scheduled for...",
        "startMs": 184200, "score": 0.94, "inGraph": true,
        "occurredAt": "2026-09-01T00:00:00.000Z"
      }
    ]
  },
  "meta": { "timestamp": "2026-09-26T12:00:00.000Z" }
}
```

`sinceSource` names which of the four window rules produced `since`:
`query`, `last_viewed`, `digest`, or `default`. `digestUnavailable` is one of
`graph_disabled`, `ai_not_configured`, `ai_key_missing`,
`model_lacks_capability` — the resolver's own reasons, read without a
network call — or `null` when a refresh was queued, is already pending, was
deferred by the 15-minute backoff, or the digest is not stale.

**Errors:** `400` an invalid `since`, `as_of`, or `markViewed` · `401` ·
`403` without `graph:read` · `404` `Entity not found` — no such entity, not
yours, not part of your reviewed graph, or merged.

##### GET /graph/entities/{id}/neighborhood

The entity and what is connected to it, one or two hops out, as a **graph
slice**: nodes (entities, and the commitments, decisions, claims and person
facts about them) and every edge between them.

- A walk never continues **through** an item — an item is always a leaf.
- Edges touching an item are **derived from the item's own columns**
  (`subject_id` → `ABOUT`, `owner_person_id` → `ASSIGNED_TO`,
  `counterparty_id` → `OWED_TO`, `meeting_id` → `CREATED_IN`/`DECIDED_IN`)
  and carry `virtual: true`; a stored relation always has its own id and
  wins over a virtual edge with the same `(type, from, to)`.
- `types` keeps only those entity types / item kinds (the seed is always
  kept); `relationTypes` walks only along those edge types. An unknown key
  in either is a **400**.
- At most `limit` nodes (≤ 300, default 150); `truncated` says more were
  reachable — the closest and best-connected nodes are kept.
- `sensitive` person facts are never part of a slice, at any `as_of`.
- Every edge carries `props` (#440): the relation's own attribute values,
  keyed by prop key — HAS_ROLE's `{ "title": "Managing Director",
  "businessUnit": "Consulting" }`. Only props the relation type declares in
  your effective ontology, never a deprecated or `sensitive` one, never a
  null value; `{}` for a `virtual` edge or a relation with none. Labels for
  the keys are the relation type's `props` in `GET /graph/ontology`.

Query: `hops` (1 or 2, default 1), `types`, `relationTypes`, `as_of`,
`limit` (1–300, default 150).

**Response:** `200` a `GraphSlice` (shared shape with expand, below):
```json
{
  "data": {
    "seedIds": ["0b6f0c1e-3a57-4d6e-9d8a-2b0f7f1c9a11"],
    "asOf": "2026-09-26T12:00:00.000Z",
    "nodes": [
      { "id": "0b6f…", "nodeKind": "entity", "type": "Person", "label": "Sasha Example-Li", "depth": 0, "degree": 6, "status": null, "occurredAt": null, "mentionCount": 14, "lastSeenAt": "2026-09-20T10:00:00.000Z" },
      { "id": "9a2e…", "nodeKind": "item", "type": "commitment", "label": "Ship the Q3 pricing memo", "depth": 1, "degree": 1, "status": "open", "occurredAt": "2026-09-01T00:00:00.000Z", "lastSeenAt": "2026-09-02T09:00:00.000Z" }
    ],
    "edges": [
      { "id": "virt:9a2e…:ASSIGNED_TO", "type": "ASSIGNED_TO", "source": "9a2e…", "target": "0b6f…", "valid": null, "confidence": null, "virtual": true, "props": {}, "evidenceCount": 2, "lastEvidenceAt": "2026-09-02T09:00:00.000Z" },
      { "id": "3c1f…", "type": "WORKS_FOR", "source": "0b6f…", "target": "7e4d…", "valid": { "from": "2024-01-15T00:00:00.000Z", "to": null, "precision": "day" }, "confidence": 0.92, "virtual": false, "props": {} },
      { "id": "5d27…", "type": "HAS_ROLE", "source": "0b6f…", "target": "7e4d…", "valid": { "from": "2024-01-15T00:00:00.000Z", "to": null, "precision": "day" }, "confidence": 0.9, "virtual": false, "props": { "title": "Director", "businessUnit": "Pricing" } },
      { "id": "8b40…", "type": "INVOLVED_IN", "source": "0b6f…", "target": "c2a9…", "valid": null, "confidence": 0.88, "virtual": false, "props": { "role": "approver", "stance": "skeptical" } }
    ],
    "truncated": false,
    "cap": 150
  }
}
```

Weights and recency (all optional; an older API omits them): a node carries
`mentionCount` (readable `linked`/`new` mentions, entities only) and
`lastSeenAt` (latest such mention, or for an item its latest evidence); an
edge carries `evidenceCount` and `lastEvidenceAt` (a `virtual` item edge
carries the item's). They are computed for the returned page only, and
evidence of a `sensitive` fact is never counted. Truncation order is
unchanged: depth, then degree, then id.

**Errors:** `400` invalid parameter or unknown `type`/`relationTypes` key ·
`401` · `403` without `graph:read` · `404` no such entity, not yours, or
merged · `503` `graph_query_timeout`.

##### GET /graph/paths

The top `k` evidence-weighted paths between two nodes, with the graph slice
they cover — the answer to "how is Jonty connected to the Product X rollout?"
(GIC-12, #673). A synchronous read with the neighbourhood's 3 s budget, not a
queue job.

- A search is a **bidirectional breadth-first walk**, one SQL statement per
  level, with the neighbourhood's predicates: readable rows only, `as_of`
  evaluated per relation and item, `IDENTIFIED_AS` never an edge.
- A path has at most `maxHops` edges and passes only through **entities**: an
  item (commitment, decision, claim, person fact) may be `from` or `to`, never
  a stop on the way. A `sensitive` person fact is never reachable: as `from`
  or `to` it is the same 404 as a node that does not exist.
- Every relation is walked **both ways** to find a connection (so a symmetric
  `FRIEND_OF` needs no special case), but each returned edge keeps its stored
  direction (`source` to `target`).
- **Score** = the mean of `log(1 + evidenceCount)` over the path's edges,
  multiplied by a hub factor `1 / (1 + 0.25 · ln(1 + max(0, degree - 10)))` for
  each intermediate node, so a well-evidenced route through a meeting beats an
  equally long one through a company that touches everything. Paths are
  **distinct** (no two share a node set; between the same two nodes the better
  evidenced parallel edge is used) and ordered best first, ties on fewer hops.
- Each BFS level reads at most 2,000 edge rows (a hub stops being read);
  `truncated: true` says a cap was hit, so a stronger path than those returned
  may exist. A hub reached only as a middle node of a short path costs nothing.
- `types` limits the entity types / item kinds a path may **pass through** (the
  endpoints are always kept); `relationTypes` limits the edges it may follow.
  An unknown key in either is a **400**.

Query: `from`, `to` (uuids, required, different), `k` (1–5, default 3),
`maxHops` (1–5, default 4), `types`, `relationTypes`, `as_of`.

**Response:** `200`
```json
{
  "data": {
    "from": "0b6f0c1e-3a57-4d6e-9d8a-2b0f7f1c9a11",
    "to": "4a9e51c2-7d0b-4f3a-8a61-5c2d9e7b0f33",
    "asOf": null,
    "paths": [
      { "nodeIds": ["0b6f…", "4a9e…"], "edgeIds": ["3c1f…"], "hops": 1, "score": 0.6931 },
      { "nodeIds": ["0b6f…", "7e4d…", "1d20…", "4a9e…"], "edgeIds": ["5d27…", "8b13…", "2f64…"], "hops": 3, "score": 0.5120 }
    ],
    "slice": {
      "seedIds": ["0b6f…", "4a9e…"],
      "asOf": "2026-10-21T12:00:00.000Z",
      "nodes": [ { "id": "0b6f…", "nodeKind": "entity", "type": "Person", "label": "Jonty", "depth": 0, "degree": 6, "status": null, "occurredAt": null, "mentionCount": 14, "lastSeenAt": "2026-10-20T10:00:00.000Z" } ],
      "edges": [ { "id": "3c1f…", "type": "ATTENDED", "source": "0b6f…", "target": "4a9e…", "valid": null, "confidence": 0.92, "virtual": false, "props": {}, "evidenceCount": 1, "lastEvidenceAt": "2026-10-20T10:00:00.000Z" } ],
      "truncated": false,
      "cap": 300
    },
    "truncated": false
  }
}
```

`slice` is the union of the nodes and edges of the returned paths (the two
endpoints are always in it, so a client can name them when `paths` is empty);
the endpoints are at `depth` 0, every other node at 1. `asOf` is `null` when
the request had no `as_of`, otherwise the instant applied. `paths: []` means
nothing connects the two within `maxHops` — it is not an error, and the client
may offer to raise `maxHops`.

**Errors:** `400` an invalid parameter, `from` equal to `to`, or an unknown
`types`/`relationTypes` key · `401` · `403` without `graph:read` · `404` either
node is not one of your readable nodes (the message never says which) · `503`
`graph_query_timeout`.

##### POST /graph/connect

What two or more of your notes, transcripts or entities have in common, and how
they bridge — "what connects these notes?" (GIC-14, #675). A **read**, even
though it is a `POST`: the id lists do not fit a query string. A synchronous
read with the neighbourhood's 3 s budget, not a queue job.

Body (all optional, but at least **two** distinct inputs in total; one note or
transcript on its own is also accepted and answers "what this note touches"):

| Field | Meaning |
|---|---|
| `noteIds` | up to 10 note ids |
| `transcriptIds` | up to 10 transcript ids |
| `entityIds` | up to 20 entity ids |
| `as_of` | `YYYY-MM-DD` or ISO 8601 with offset; relations are evaluated at that instant |
| `maxHops` | longest bridge path, in edges, 1–3 (default 2) |

- **Inputs.** A note or transcript touches the entities of its **readable
  mentions** (`kg_mentions` status `linked` or `new`, of readable entities; an
  `ignored` mention does not count). An entity input touches **itself and its
  one-hop neighbours**, so two entities share the people and projects both are
  related to. A transcript must be one you may view (a lost share is a 404).
- **`shared`** lists the entities touched by **two or more** inputs, ranked by
  how many inputs (coverage), then by mention count (relation count for an
  entity input), then by id. At most 100. No overlap is `shared: []`, not an
  error.
- **`paths`** are the bridges: for up to six pairs of inputs, the top path
  (`k` = 1) between each input's strongest entity that is not already shared,
  found by the same search as `GET /graph/paths` inside the one 3 s budget.
  `fromInput` / `toInput` are input ids. At most six, best score first. A pair
  that runs out of time only sets `truncated`.
- **`slice`** holds the shared entities (seeds, at most 20, plus the entity
  inputs) with their one-hop neighbourhood (60 nodes), merged with the nodes
  and edges of the bridges. A lone note's slice is seeded with its own
  strongest entities.
- `sensitive` person facts are never included: they are items, never entities,
  and the slice reads items with the neighbourhood's `sensitive` exclusion.

**Response:** `200`
```json
{
  "data": {
    "inputs": [
      { "kind": "note", "id": "5d27…", "title": "Company A call", "entityIds": ["0b6f…", "4a9e…"] },
      { "kind": "note", "id": "8b13…", "title": "Org Beta call", "entityIds": ["0b6f…", "7e4d…"] }
    ],
    "shared": [
      { "entityId": "0b6f…", "inputIds": ["5d27…", "8b13…"], "mentionCount": 7 }
    ],
    "paths": [
      { "fromInput": "5d27…", "toInput": "8b13…", "nodeIds": ["4a9e…", "1d20…", "7e4d…"], "edgeIds": ["3c1f…", "2f64…"], "score": 0.7 }
    ],
    "slice": { "seedIds": ["0b6f…"], "asOf": "2026-10-22T12:00:00.000Z", "nodes": [], "edges": [], "truncated": false, "cap": 300 },
    "truncated": false
  }
}
```

`inputs[].entityIds` is the input's entities, strongest first, at most 50.

**Errors:** `400` fewer than two distinct inputs, more than the limits, or an
invalid `as_of` · `401` · `403` without `graph:read` · `404` any input is not
yours to read — a missing, deleted or foreign note, an unviewable transcript, an
unreadable entity — with one message that never says which · `503`
`graph_query_timeout`.

##### GET /graph/activity

Evidence counts per week or month for a set of nodes and the relations among
them, stacked by type: the data of the explorer's **TimeBar** (GIC-15, #676).
One aggregate SQL statement under the neighbourhood's 3 s budget, driven by the
`(subject_kind, subject_id)` index of `kg_evidence`; not a queue job.

- **What is counted:** one unit per (citation, node) pair. A citation of an
  entity counts once for it; a citation of a **relation whose two ends are both
  in `ids`** counts once for each end; a citation of an item counts for the
  item, under its kind (`decision`, `commitment`, ...). `byType[T]` sums those
  units over the nodes of type `T`, and `total` is the sum of `byType`, so a
  stacked bar always adds up.
- **When:** a citation is dated by its transcript's `recorded_at` or its note's
  `created_at` (the meeting date; notes have no separate occurred-at column),
  falling back to the citation's own `created_at` when the source is gone or
  soft-deleted. Buckets are days of **your time zone** (the stored profile
  zone, else the `X-Time-Zone` header the web client sends, else UTC), echoed
  as `timeZone`; a `week` starts on Monday there, a `month` on the 1st, and a
  daylight-saving change moves nothing. `from` (inclusive) and `to` (exclusive)
  restrict that date; a bare `YYYY-MM-DD` is **local midnight** in that zone.
- **Readable rows only:** entities and relations pass the same predicates as
  the neighbourhood, items must be readable too, and a `sensitive` person fact
  contributes nothing (naming one in `ids` is the 404 below).
- Only buckets with evidence are returned, oldest first; a node with no
  evidence is absent from `byEntity`.

Query: `ids` (comma-separated uuids, **1 to 300**, required), `bucket`
(`week` | `month`, default `month`), `from`, `to` (`YYYY-MM-DD` or an ISO 8601
datetime with an offset, both optional).

**Response:** `200`
```json
{
  "data": {
    "bucket": "month",
    "timeZone": "America/Chicago",
    "series": [
      { "start": "2026-01-01", "total": 9, "byType": { "Person": 5, "Project": 4 } }
    ],
    "byEntity": {
      "0b6f0c1e-3a57-4d6e-9d8a-2b0f7f1c9a11": [ { "start": "2026-01-01", "count": 3 } ]
    }
  }
}
```

**Errors:** `400` an invalid parameter or **more than 300 ids** · `401` · `403`
without `graph:read` · `404` any id is not one of your readable nodes (the
message never says which; another owner's id, an unreviewed or merged entity
and a sensitive person fact all answer it) · `503` `graph_query_timeout`.

##### GET /graph/entities/{id}/timeline

Everything dated about this entity, newest first, keyset-paginated by
`nextCursor`: the commitments, decisions, claims and person facts that name
it (a **superseded** one stays, flagged `superseded: true`), when each of
its relations started and ended, and the meetings it attended, discussed or
is part of. Each event carries up to five evidence ids and the total.

- `as_of` drops events after that instant.
- `kinds` keeps a subset of `commitment, decision, claim, person_fact,
  relation, meeting`. An unknown one is a **400**.
- `sensitive` person facts appear only with `includeSensitive=true`.

Query: `as_of`, `kinds`, `includeSensitive` (`true`/`false`, default
`false`), `cursor`, `limit` (1–50, default 25).

**Response:** `200`
```json
{
  "data": {
    "items": [
      {
        "id": "9a2e…",
        "eventKind": "item",
        "at": "2026-09-01T00:00:00.000Z",
        "precision": "day",
        "item": {
          "id": "9a2e…", "kind": "commitment", "title": null,
          "statement": "Ship the Q3 pricing memo", "status": "open",
          "dueAt": "2026-09-15T00:00:00.000Z",
          "ownerPerson": { "id": "0b6f…", "label": "Sasha Example-Li", "type": "Person" },
          "counterparty": null, "sensitivity": null,
          "superseded": false, "supersededById": null
        },
        "evidenceIds": ["e1…"],
        "evidenceCount": 1
      }
    ],
    "nextCursor": null,
    "asOf": "2026-09-26T12:00:00.000Z"
  }
}
```

**Errors:** `400` unknown `kinds` key, invalid `as_of`, or a cursor from
another list · `401` · `403` without `graph:read` · `404` no such entity,
not yours, or merged · `503` `graph_query_timeout`.

##### POST /graph/explore/expand

One hop out from each of up to 50 nodes, as one `GraphSlice` (the seeds
come back at `depth: 0`). A **read**, even though it is a `POST` — the node
list does not fit a query string.

`types`/`relationTypes` narrow what the expansion may **add**, never the
seeds themselves. At most `cap` nodes (≤ 300, default 100); `truncated`
says more were reachable.

**Request:**
```json
{ "nodeIds": ["0b6f0c1e-3a57-4d6e-9d8a-2b0f7f1c9a11"], "types": ["Person", "Organization"], "as_of": "2024-01-15", "cap": 100 }
```

**Response:** `200` a `GraphSlice` (same shape as the neighbourhood above).

**Errors:** `400` invalid body or unknown type key · `401` · `403` without
`graph:read` · `404` **all-or-nothing**: if even one `nodeIds` entry is not
one of your readable entities or items, the whole request is a 404 that
does not say which · `503` `graph_query_timeout`.

##### GET /graph/evidence/by-subject

The citations that support one entity, relation or item, **newest source
first** and at most 50, resolved to links exactly as `GET /graph/evidence`
does. It is what the explorer inspector shows under a selected edge or node.

**Query:** `kind` (`entity`, `relation` or `item`, required) and `id` (the
subject's uuid, required).

**Response:** `200` `{ "data": { "items": [ /* EvidenceLink, as below */ ] } }`.

The subject is authorised first, like every graph read: a subject that is not
yours, is not in your reviewed graph, or does not exist answers one identical
`404` per kind. An item holding a `sensitive` person fact answers the item
`404` too: its evidence is never returned, and the explorer never asks for a
person fact's evidence at all.

**Errors:** `400` missing or malformed `kind` or `id` · `401` · `403` without
`graph:read` · `404` no such subject, or not yours.

##### GET /graph/evidence/{id}

One citation, resolved to a link you can open: a transcript segment
(`/transcripts/:id?segment=…&t=…`, playable at the quoted moment) or the
exact note version it was drawn from (`/notes/:id?v=…`). `textChanged`/
`versionChanged` say the source has been edited since the citation was
made. When the source was deleted, or you can no longer view it (a revoked
transcript share), `available` is `false` and there is no link — but the
`quote` is always returned, because it is your own graph data.

**Response:** `200`
```json
{
  "data": {
    "id": "e1a2b3c4-…", "subjectKind": "item", "subjectId": "9a2e…",
    "quote": "I'll get the pricing memo out by the 15th.",
    "createdAt": "2026-09-01T00:05:00.000Z",
    "source": {
      "kind": "segment", "transcriptId": "…", "transcriptTitle": "Q3 Pricing Review",
      "segmentId": "…", "segmentRev": 3, "currentSegmentRev": 3,
      "startMs": 184200, "endMs": 187900,
      "textChanged": false, "available": true,
      "href": "/transcripts/…?segment=…&t=184200"
    }
  }
}
```

A citation you made BY HAND (a manager, employer or role set on an entity
page, #586) has no document: `source` is `{ "kind": "manual", "available":
true, "href": null }` and `quote` says what was set ("Set by hand: Jarek Stubbs
reports to Marta Sample").

A citation of the full text of the document a note was generated from (#789)
has `source.kind: "source_text"`: `noteId`, `noteTitle`, `noteVersion`,
`sourceObjectId` (the stored text; `null` once purged), `charStart`/`charEnd`
(offsets into **that text**, not the note body), `sourceTextLength`,
`available` (the note is readable and the text is still stored) and `href`
(`/notes/:id?source=<start>-<end>`, or `null`). A newer note version never
sets a "changed" flag on it: the text is immutable. The proposal review
endpoints report the same citation as an evidence entry with
`source: "source_text"`, `sourceObjectId` and `sourceTextLength`, and
an `evidence.add` span
`{ "source": "source_text", charStart, charEnd, quote }` names a span of the
proposal note's own source text.

**Errors:** `401` · `403` without `graph:read` · `404` no such evidence, or
not yours.

##### GET /graph/evidence?ids=

Up to 50 evidence ids, comma-separated, resolved to links in **request
order** — for rendering a row of citation chips in one round trip. An id
that is not yours or does not exist is **silently omitted**, never a 404
for the batch.

**Response:** `200` `{ "data": { "items": [ /* EvidenceLink, as above */ ] } }`.

**Errors:** `400` missing, malformed, or more than 50 ids · `401` · `403`
without `graph:read`.

#### Whole-graph overview

Your whole graph at once — clusters and 2D positions for a force-directed
view — read from the latest snapshot the `kg.graph_layout` job computed
(issue #371). Owner-scoped by construction: both routes act only on your own
graph, so neither has an id to 404 on.

##### GET /graph/overview

**This request never recomputes the layout.** It reads your latest stored
snapshot and joins every label **live** against `kg_entities`, so an entity
merged, forgotten or deleted since the snapshot was computed is silently
dropped from `nodes` and a cluster's `memberSample`, and a cluster named
after one falls back to `Cluster <n>` (`Unconnected` for cluster `-1`, which
pools every isolated entity). That live join is the privacy guarantee: the
stored snapshot holds ids and coordinates only, never a label, so it can
never resurrect a forgotten person's name.

- **`status: "none"`** — no snapshot yet. If your graph has readable entities
  and no layout job is already pending or running for you, one is queued now
  (`pending: true`, `reason: "backfill"`) — the only case this request
  queues anything.
- **`stale: true`** — your graph changed after the snapshot was computed.
  Reported, never refreshed by this request. A commit, merge or merge
  reversal queues one coalesced re-layout automatically (120 s delay, one
  active job per user); other changes re-lay only past a 20 % entity-count
  change. You can always call the refresh route below.
- **`nodes`** carries at most 5000 entities, highest degree first;
  `nodesTruncated` says whether more matched. `clusterEdges` is capped at
  500. The response has no per-node edges.
- **Optional filters**, applied to the snapshot with positions unchanged:
  `types` (comma-separated entity types or item kinds; absent or blank =
  all; an unknown key is a `400`), and `from` / `to` (`YYYY-MM-DD` or ISO 8601
  with offset; `to` is exclusive). The window keeps entities with evidence
  dated in it, using the `GET /graph/activity` date rule (a live transcript's
  `recorded_at`, else a live note's `created_at`, else the citation's own
  `created_at`; evidence on a relation counts for both ends, on an item for
  its subject). `memberSample` is filtered the same way; cluster `size`,
  `typeCounts`, `nodeCount` and `edgeCount` stay the snapshot's.
- **`edges=true`** adds `edges: [{ id, source, target, type }]` and
  `edgesTruncated`: one per live relation (readable, valid now) whose both
  ends are in the returned `nodes`, strongest (confidence) then newest first,
  at most 20000. `id` is the relation id. Item-derived layout edges are not
  included. Without the flag both fields are omitted.
- **`typeCounts`** is live readable entities per type, time-filtered by
  `from` / `to` but never by `types` (it feeds filter-chip counts), so it can
  exceed the nodes of a stale snapshot.

**Requires:** `graph:read`. **Always `200`** for your own graph — there is
no state that answers anything else.

**Response:** `200`
```json
{
  "data": {
    "status": "ready",
    "pending": false,
    "computedAt": "2026-09-26T08:00:00.000Z",
    "stale": false,
    "tooLarge": false,
    "nodeCount": 42,
    "edgeCount": 61,
    "clusters": [
      {
        "id": 0,
        "label": "Sasha Example-Li",
        "labelEntityId": "0b6f0c1e-3a57-4d6e-9d8a-2b0f7f1c9a11",
        "size": 9,
        "x": 12.4, "y": -3.1, "radius": 8.2,
        "typeCounts": { "Person": 3, "Project": 2, "Commitment": 4 },
        "memberSample": [
          { "id": "0b6f…", "label": "Sasha Example-Li", "type": "Person", "degree": 6 }
        ]
      }
    ],
    "clusterEdges": [{ "a": 0, "b": 1, "weight": 3 }],
    "nodes": [
      { "id": "0b6f…", "label": "Sasha Example-Li", "type": "Person", "x": 11.9, "y": -2.7, "clusterId": 0, "degree": 6 }
    ],
    "nodesTruncated": false,
    "typeCounts": { "Person": 3, "Project": 2 }
  }
}
```

**Errors:** `400` unknown `types` key, invalid date or `edges` value · `401` · `403` without `graph:read`.

##### POST /graph/overview/refresh

Queues a `kg.graph_layout` job that recomputes your overview snapshot now.
At most one layout job per user is ever queued: asking again while one is
pending or running returns that job with `deduplicated: true` — and pulls an
automatic one still waiting out its coalescing delay forward to run now, so
pressing Refresh never waits behind a delay meant to coalesce a burst of
unattended edits. **Never a `409`.**

**Requires:** `graph:write`.

**Response:** `202`
```json
{ "data": { "jobId": "3f9a1c2e-…", "deduplicated": false } }
```

**Errors:** `401` · `403` without `graph:write`.

#### Graph insights

What deserves a look in your own graph, in plain language — issue #677
(GIC-16), epic #661. Design: [`docs/specs/ontology.md`](specs/ontology.md) §22.3.

##### GET /graph/insights

Query: `window` — `30d` (default), `90d` or `365d`; anything else is `400`.

- **`themes`** (≤ 8) and **`connectors`** (≤ 8) come from the latest
  `kg.graph_layout` snapshot, with labels joined **live**. They carry `status`,
  `pending`, `stale`, `tooLarge` and `computedAt` exactly as
  `GET /graph/overview` does and are **never recomputed here**; this request
  queues nothing. `connectorsReady: false` means the snapshot predates
  connectors (refresh the overview). `connectors[].score` orders the list; show
  `reason`, never the number.
- **`rising`** (≤ 10): entities (not meetings) mentioned in at least 3 notes or
  recordings in the window and at least 2x as many as in the window before.
- **`fadingTies`** (≤ 10): pairs of people or organizations with at least 3
  evidence rows before the window and none in it.
- **`openRisks`** (≤ 10): open Risk items, high severity first.

The window queries run inside the graph's 3 s budget. Sensitive person facts
never contribute, and no quote text is returned.

**Requires:** `graph:read`. Always your own graph, so there is no id to `404`.

**Response:** `200`
```json
{
  "data": {
    "window": { "key": "30d", "days": 30, "from": "2026-09-22T00:00:00.000Z", "previousFrom": "2026-08-23T00:00:00.000Z" },
    "status": "ready", "pending": false, "computedAt": "2026-10-20T08:00:00.000Z",
    "stale": false, "tooLarge": false, "connectorsReady": true,
    "themes": [
      { "clusterId": 0, "label": "Org Kappa", "labelEntityId": "0b6f…", "size": 12,
        "typeCounts": { "Person": 7 }, "memberSample": [{ "id": "0b6f…", "label": "Jonty Placeholder", "type": "Person", "degree": 5 }] }
    ],
    "connectors": [
      { "entity": { "id": "0b6f…", "label": "Jonty Placeholder", "type": "Person" }, "score": 0.42,
        "clusters": [{ "id": 0, "label": "Org Kappa" }, { "id": 1, "label": "Org Sigma" }],
        "reason": "Jonty Placeholder connects the Org Kappa group and the Org Sigma group." }
    ],
    "rising": [
      { "entity": { "id": "1c2d…", "label": "Anders Placeholder", "type": "Person" }, "count": 5, "previous": 1,
        "reason": "Came up in 5 conversations in the last 30 days, up from 1 before." }
    ],
    "fadingTies": [
      { "from": { "id": "0b6f…", "label": "Jonty Placeholder", "type": "Person" }, "to": { "id": "1c2d…", "label": "Anders Placeholder", "type": "Person" },
        "relationTypes": ["KNOWS"], "lastEvidenceAt": "2026-05-01T00:00:00.000Z", "evidenceBefore": 4,
        "reason": "You haven't discussed Jonty Placeholder with Anders Placeholder since May 1, 2026." }
    ],
    "openRisks": [
      { "id": "9a8b…", "title": "Legal review", "statement": "Legal has not signed off", "severity": "high",
        "subject": { "id": "0b6f…", "label": "Project Atlas", "type": "Project" }, "occurredAt": "2026-09-10T00:00:00.000Z" }
    ]
  }
}
```

**Errors:** `400` unknown `window` · `401` · `403` without `graph:read` · `503`
with `details.reason: "graph_query_timeout"` when a window query exceeds 3 s.

### Ask

Saved conversations with the read-only graph agent — issue #376, epic #348.
The storage and its CRUD are #376; posting a question and the `ask.respond`
job that answers it are #378; the answer stream is #379. Full design is
[`docs/specs/ontology.md`](specs/ontology.md) §21.

**Permissions.** Every route is `graph:read` — asking is a read of your own
graph, so there is deliberately **no `ask:*` permission pair**, and
`graph:read` is granted to every org role (`org_admin`, `contributor`, `viewer`). Conversations are **owner-only**: a
conversation id you do not own answers the **same 404, with the same
message,** as one that does not exist — never a 403 — and there is no admin
read path, because a conversation is derived from your private recordings.

**Citation markers.** An assistant message's `content` cites what it read
with markers written `[^ev7]` (evidence), `[^ent2]` (entity), `[^doc1]`
(transcript/note), `[^itm3]` (item) and `[^rel4]` (relation); `citations[]`
resolves each one (`marker` is the handle without brackets). Previews strip
them.

**The message shape** (used unchanged by the posting, streaming and UI
issues):

```json
{
  "id": "…", "conversationId": "…",
  "role": "assistant",
  "content": "Sasha leads Atlas.[^ev1]",
  "status": "complete",
  "toolCalls": [
    { "index": 0, "name": "search", "arguments": { "q": "Atlas" },
      "summary": "Searched for Atlas", "resultCount": 3, "durationMs": 41, "error": null }
  ],
  "citations": [
    { "marker": "ev1", "kind": "evidence", "id": "…", "via": null, "valid": true,
      "label": "Weekly sync", "documentKind": "transcript", "startMs": 754000 }
  ],
  "model": "…", "provider": "openai",
  "promptTokens": 1830, "completionTokens": 212,
  "errorClass": null,
  "finishReason": "stop",
  "createdAt": "2026-09-26T10:00:00.000Z"
}
```

- `status`: `pending | streaming | complete | failed`. An assistant message
  that is `pending`/`streaming` is still being written; its `content` is the
  durable buffer the stream reads, append-only while streaming.
- `errorClass` (on `failed`): `auth | refusal | rate_limit | budget | timeout | other`.
- `finishReason`: `stop | step_cap | token_cap | time_cap` — anything but
  `stop` means the turn hit a cap and ended with its best answer so far
  ("stopped early").
- `citations[].kind` is `evidence | entity | document`; an `itm`/`rel` marker
  is resolved to its first evidence row (`kind: "evidence"`, `via` naming the
  item or relation). `valid: false` (with `id: null`) marks a handle no tool
  issued in that turn. A citation set by hand on an entity page (#586: a
  manager, employer or role, the owner as the source) is a valid `evidence`
  citation with `label: "Set by hand"` and `documentKind: null`; a document
  citation of the same subject sorts before it.

**One running turn per conversation.** The database refuses a second
`pending`/`streaming` assistant message in one conversation
(`ask_messages_one_running_turn_uniq_idx`); posting while a turn runs
answers `409 details.reason: "ask_turn_running"` (#378).

#### GET /ask/conversations

Your conversations, most recently updated first (`updatedAt` desc, then
`id` desc), keyset-paginated.

**Requires:** `graph:read`.

**Query:** `cursor` (the previous page's `nextCursor`) · `limit` 1–50,
default 20 · `scopeEntityId` (uuid) — only conversations scoped to that
entity (the entity page's Ask panel).

**Response:** `200`
```json
{
  "data": {
    "items": [
      {
        "id": "…",
        "title": "Who owns Atlas?",
        "scopeEntity": { "id": "…", "label": "Sasha Example", "type": "Person" },
        "lastMessagePreview": "Sasha leads Atlas.",
        "running": false,
        "createdAt": "2026-09-26T09:59:00.000Z",
        "updatedAt": "2026-09-26T10:00:00.000Z"
      }
    ],
    "nextCursor": null
  }
}
```

- `title` is `null` until the first message (then its first 80 characters).
- `scopeEntity` is read **live**: a renamed entity shows its new label, and
  it is `null` for an unscoped conversation and once the entity was merged
  or forgotten — the conversation itself is kept.
- `lastMessagePreview` is the newest message with text, at most 140
  characters, citation markers stripped; `null` when there is none.
- `running` is `true` while an assistant turn is `pending`/`streaming`.

**Errors:** `400` — invalid parameter, or a cursor minted for another caller
or another `scopeEntityId` filter (never a silent restart) · `401` · `403`
without `graph:read`.

#### GET /ask/conversations/{id}

The conversation and its newest **100** messages, oldest first.

**Requires:** `graph:read`.

**Query:** `before` (uuid, optional) — only messages before that message;
page backwards with `?before=<messages[0].id>`.

**Response:** `200` — the summary shape above without
`lastMessagePreview`, plus `messages` (message shape above) and `hasEarlier`
(older messages exist).

**Errors:** `400` — `before` does not name a message in this conversation ·
`401` · `403` · `404` no such conversation, or not yours.

#### POST /ask/conversations

Start an empty conversation.

**Requires:** `graph:read`.

**Body:**
```json
{ "scopeEntityId": "…", "title": "Atlas questions" }
```
Both optional. `title` is trimmed, 1–120 characters.

**Response:** `201` — the summary shape, with `running: false` and
`lastMessagePreview: null`.

**Errors:** `400` invalid body · `401` · `403` · `404` when `scopeEntityId`
is not one of your readable entities (missing, not yours, not reviewed, or
merged) — the same 404 every graph entity route answers.

#### POST /ask/conversations/{id}/messages

Ask a question (issue #378). Saves it and queues **one `ask.respond` job**
for the answer, which runs on **your own AI key** with the `graph.agent`
task model — or `model`, when this deployment permits it and it can call
tools. The request never waits for the answer.

**Requires:** `graph:read`.

**Body:**
```json
{ "content": "What did we decide about Atlas?", "model": "gpt-4.1" }
```
`content` is trimmed, 1–4000 characters. `model` is optional (≤ 200
characters).

**Optional `scope`** (GIC-17, #678; the explorer's "Ask about this selection"):
```json
{ "content": "How is Jonty involved?", "scope": { "entityIds": ["<uuid>"], "evidenceIds": ["<uuid>"] } }
```
Both lists are optional, at most **50** ids each. They are **starting handles,
never evidence**: the turn names the selected entities, and the entity, item or
relation each evidence id supports, to the agent, which still retrieves quotes
through its own tools (the graph is never a retrieval source on its own,
ontology spec §9.4, §22.4). Every id must be the asker's and readable — an
entity that is not merged away, of a non-personal type; evidence whose subject
is such an entity, a timeline item that is not a `sensitive` PersonFact, or a
readable relation. Any id that is missing, another user's, or not readable
answers **one** `404` (`Selection not found`) for the whole request, before
anything is written. A `sensitive` PersonFact never enters the prompt. The ids
travel in the job payload and are re-checked when the job runs; one that has
vanished since is dropped.

**Response:** `202`
```json
{ "data": { "userMessage": { "role": "user", "status": "complete", "…": "…" },
            "assistantMessage": { "role": "assistant", "status": "pending",
                                  "model": "gpt-4.1", "provider": "openai", "…": "…" } } }
```
Both in the message shape above. An untitled conversation takes its title
from this first question (whitespace collapsed, at most 80 characters) and
its `updatedAt` moves.

**Order of checks:** the conversation (`404`) → the resolver (`409`
`graph_disabled` / `ai_not_configured` / `ai_key_missing` /
`model_lacks_capability`, `400` for a model this deployment does not permit —
the same bodies every connected-knowledge route answers) → the `scope`, when
sent (`404`) → one transaction
that writes both messages and the job, where a second running turn is
refused by `ask_messages_one_running_turn_uniq_idx` → `409 ask_turn_running`
(decided by the index at insert, so two tabs racing get exactly one `202`).

**What the answer turn does.** `ask.respond` (priority −10, `maxAttempts: 1`,
server-only, throttled per user) replays up to the last 10 complete messages
of the conversation (a failed turn skipped whole, citation markers stripped;
oldest dropped first to fit the model's input budget — a question that does
not fit on its own fails `budget`, never truncated), then loops: a model
call that may request tools (at most **4** executed per step, extras answered
with an error), each tool recorded in `toolCalls` as it runs. It stops
requesting tools after **8** steps (`finishReason: "step_cap"`), after 4
minutes (`time_cap`), or when the input budget has no room for another step
(`token_cap`); an answer cut off by the output ceiling (2000 tokens a call)
is `token_cap` too. Each of those still ends `complete` with its best answer.

- `content` is written as the answer streams and **only ever appended to**.
  Text a model emits before calling a tool in the same call ("Let me look
  that up…") is held back and never reaches it.
- `citations` is computed once the answer is done: each distinct marker is
  checked against the handles **this turn's** tools returned. An invented
  or stale one stays in `content` and is listed with `valid: false` — hide it
  and show the count.
- `model`/`provider` are what the turn actually ran on (re-validated against
  today's policy when the job starts); `promptTokens`/`completionTokens` are
  summed over every call.
- `failed` keeps whatever was streamed. `errorClass`: `auth` (no key, or the
  provider refused it), `refusal` (declined, or an empty answer), `budget`,
  `timeout` (one call took over 60 s), `rate_limit` (a 429 **after** answer
  text was written — a 429 before any is invisible: the turn goes back to
  `pending` and is retried later without charging an attempt), `other`.
- Deleting the conversation mid-turn stops it; nothing is written after.

**Errors:** `400` invalid body or unpermitted model · `401` · `403` without
`graph:read` · `404` no such conversation, or not yours · `409` as above.

#### PATCH /ask/conversations/{id}

Rename a conversation.

**Requires:** `graph:read`.

**Body:** `{ "title": "…" }` — trimmed, 1–120 characters.

**Response:** `200` — the summary shape.

**Errors:** `400` · `401` · `403` · `404`.

#### DELETE /ask/conversations/{id}

Delete a conversation and every message in it. **Allowed while a turn is
running:** the turn stops writing (its job finds its row gone and returns)
and its stream ends with `error { errorClass: "gone" }`. Audited as
`ask.conversation_deleted` with `{ messageCount, scopeEntityId }` — counts
and ids only, never content. There is no path back.

**Requires:** `graph:read`.

**Response:** `204`, no body.

**Errors:** `401` · `403` · `404`.

**Deletion elsewhere.** The Danger Zone's `content`/`everything` scopes
delete all of your conversations ([User Data](#user-data)); deleting your
account removes them by cascade.

#### GET /ask/messages/{id}/stream

Watch one **assistant** turn being written — Server-Sent Events, issue
#379. A **view** over the durable `ask_messages` row `ask.respond` writes:
the answer, its tool steps and its citations are committed whether or not
anybody connects, and closing the stream cancels nothing. The stream polls
the row about every 250 ms, so it works whichever API replica runs the job.

**Requires:** `graph:read`, and the message must be in one of your own
conversations.

**Client.** Send the ordinary `Authorization: Bearer …` header — the native
`EventSource` cannot, so use a fetch-based SSE client (`packages/kvox-web/src/core/headless/sse.ts`); a `?token=` query parameter is not accepted.

**Resume.** Every text frame's `id:` is the UTF-16 offset into `content` it
ends at. Reconnect with `Last-Event-ID: <last id seen>`, or `?lastEventId=`
when a header cannot be set; the header wins when it is a usable value
greater than 0. Anything that is not a non-negative integer means 0 — the
whole answer is replayed, never skipped. A turn that has already settled
replays whatever your offset was missing and ends immediately.

**Frames** — the note stream's `delta | done | error` contract verbatim,
plus one additive `step` event a client may ignore without losing text:

| `event:` | `data` | `id:` |
|---|---|---|
| `delta` | `{ "delta": "…", "offset": n }` | `offset` |
| `step` | `{ "index": n, "name": "search", "summary": "Searched for Kappa", "resultCount": 3, "error": null, "offset": n }` | the current offset — **never advances it** |
| `done` | `{ "status": "succeeded", "offset": n, "citations": AskCitation[], "finishReason": "stop" \| "step_cap" \| "token_cap" \| "time_cap", "promptTokens": n \| null, "completionTokens": n \| null }` | `offset` |
| `error` | `{ "status": "failed", "offset": n, "errorClass": "auth" \| "refusal" \| "rate_limit" \| "budget" \| "timeout" \| "other" \| "gone", "reason": string \| null }` | `offset` |

Plus a `: connected` comment on open and `: heartbeat` comments about every
25 seconds.

- **Steps.** On every (re)connect all recorded tool steps are sent once, in
  `index` order, before new text; afterwards each newly recorded step is sent
  once. De-duplicate by `index`.
- **`pending`** sends nothing but comments until the turn starts.
- **`error`.** A failed turn sends its remaining text and then `error` with
  the stored `errorClass` (`reason: null`). `gone` (`reason: "message_gone"`)
  means the message no longer exists — its conversation was deleted.
  `timeout` with `reason: "stream_duration_cap"` means **this connection**
  gave up after about six minutes (the job's five-minute limit plus a
  minute); the turn may still finish — refetch the conversation.

```text
: connected

event: step
id: 0
data: {"index":0,"name":"search","summary":"Searched for Kappa","resultCount":3,"error":null,"offset":0}

event: delta
id: 24
data: {"delta":"Kappa renewed in March.","offset":24}

event: done
id: 24
data: {"status":"succeeded","offset":24,"citations":[],"finishReason":"stop","promptTokens":812,"completionTokens":40}
```

**Errors** (JSON, before any stream bytes): `400` malformed id · `401` ·
`403` without `graph:read` · `404` — missing, not yours, **or a user
message** (only assistant turns stream); the same body in every case.

---

### Search

Ranked full-text search over the **content** of your transcripts and notes —
issue #175 (issue #177 documents it), epic #164. Full design (the ranking
model, the index, the cursor, visibility, snippets, degradation) is
[`docs/specs/search.md`](specs/search.md).

#### GET /search

Searches transcript segments/titles and note titles/bodies, scores matches
with `ts_rank_cd` (cover-density ranking, which rewards query terms
appearing close together rather than simply often), and rolls each document
up to the score of its **best** matching passage — never the sum of all its
passages, so a short recording that is *about* a term outranks a long one
that mentions it thirty times in passing.

**Query parameters:**

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `q` | string | Yes | 1–256 characters. |
| `types` | string (CSV) | No | `transcript`, `note`, or both, comma-separated. Defaults to both. An **empty or unrecognised** value is a 400, never silently widened to "both". |
| `limit` | integer | No | 1–50, default 20. |
| `cursor` | string | No | Opaque, from a previous response's `nextCursor`. Tied to the exact `q`, `types` actually searched, caller and ranking model that produced it — see below. |

**Requires:** `transcripts:read` for transcript results, `notes:read` for
note results. **The route itself declares neither permission** —
`PermissionsGuard` requires *all* declared permissions, and this endpoint's
real requirement is *either* one, which no permission decorator can
express. A caller holding only one of the two permissions and requesting
both types is answered with the type they hold — **not a 403** —and
`searchedTypes` in the response names what was actually searched. A caller
holding **neither** permission gets a 403. Notes have no sharing and no
`notes:read_any`; transcripts have no `transcripts:read_any` either — this
endpoint can only ever surface your own notes and transcripts you own or
hold a share on, the same as reading them directly.

**Response:**
```json
{
  "data": {
    "results": [
      {
        "type": "transcript",
        "id": "uuid",
        "title": "Q3 Pricing Review",
        "score": 0.607927,
        "updatedAt": "2024-01-01T00:00:00.000Z",
        "status": "ready",
        "snippets": [
          {
            "html": "...quarterly <mark>pricing</mark> <mark>review</mark> is scheduled for...",
            "startMs": 184200,
            "field": "segment"
          }
        ]
      },
      {
        "type": "note",
        "id": "uuid",
        "title": "Pricing decisions",
        "score": 0.243819,
        "updatedAt": "2024-01-02T00:00:00.000Z",
        "status": "ready",
        "snippets": [
          { "html": "We agreed the new <mark>pricing</mark> takes effect...", "startMs": null, "field": "body" }
        ]
      }
    ],
    "matchedDocuments": 2,
    "truncated": false,
    "nextCursor": null,
    "degraded": null,
    "searchedTypes": ["transcript", "note"]
  }
}
```

**Response fields:**

- `results[].score` — comparable **within this one response only**; it is a
  raw `ts_rank_cd` value with no absolute scale, so it is meaningless
  compared across two different searches.
- `results[].snippets[].html` — **pre-escaped HTML.** The only markup in it
  is balanced `<mark>...</mark>` around the matched terms; every character
  the source text contributed that would otherwise be markup (`&`, `<`,
  `>`, `"`, `'`) is HTML-entity-escaped first. A client renders this
  directly and must **not** re-escape it or otherwise treat it as plain
  text, and must not attempt anything beyond locating `<mark>` boundaries in
  it — it is not a template.
- `results[].snippets[].startMs` — milliseconds into the recording, for a
  client to seek to. `null` for a note, and for a transcript **title**
  match (a title has no position in the audio).
- `matchedDocuments` / `truncated` — the candidate window holds at most 200
  documents. `matchedDocuments` counts how many are in it (never more than
  200); `truncated: true` means the window filled up, so
  `matchedDocuments` is a floor, not an exact count. **There is
  deliberately no `total`** — with a bounded window, a `total` field would
  report the cap rather than a real count for any corpus larger than it.
- `nextCursor` — `null` when this page reached the end of the candidate
  window; otherwise an opaque cursor for the next page.
- `degraded` — `"stopwords"` when `q` parsed to an empty full-text query
  (e.g. `"the and of"`) and the endpoint fell back to the same
  case-insensitive **title** substring match `GET /transcripts?q=` and
  `GET /notes?q=` already use, ordered newest-first with no `score`.
  `null` on the normal ranked path. A client should say "showing title
  matches" rather than presenting a degraded result as a ranked one.
- `searchedTypes` — the types actually searched, i.e. `types` narrowed to
  what the caller's permissions allow. This is how a partial answer
  announces itself; see the permissions note above.

**Error Cases:**
- 400 Bad Request - Missing/empty/oversized `q`, an unrecognised `types` value, `limit` out of range, or a `cursor` from a **different** search (different query text, different type filter, a different caller, or produced under an earlier ranking model version). Refused rather than silently restarted — see `docs/specs/search.md` §5 for why a relevance cursor cannot forgive the way the transcript/note list cursors do
- 403 Forbidden - The caller holds neither `transcripts:read` nor `notes:read`

---

### User Data

The "Danger Zone" — an authenticated user asking this deployment to forget
some or all of the data it holds for them, in bulk — issue #80, served by the
**platform user-data slice** since issue #480. The registrations (categories,
scopes, model hints), the delegates, the owner-level payload of
`transcript.purge`/`note.purge`, the `files.purge_unmanaged` job and the
differences from before the swap are
[`docs/specs/user-data-deletion.md`](specs/user-data-deletion.md); this section
documents the wire contract only.

Three routes under `/api/user-data`, all gated on **`user_settings:write`**
(held by every role; the resource is the caller's **own data**, scoped by
`userId`, and **there is no admin surface here, for any role**: nobody but the
owner can summarise or delete a user's data through this API). A deployment that
has taken `user_settings:write` from a role has taken this from it.

**Scopes.** The five scope ids, their layers and confirmation phrases are
registered by `apps/api/src/platform/user-data/user-data.manifest.ts` and
returned by `GET /user-data/summary`, which is how a client learns them. Each
narrow scope maps to exactly one category; only the two composites fan out:

| Scope | Layer | Phrase | Transcripts | Notes | Note Templates | Files | Graph | Ask | Notifications | AI history and keys | Credentials | Settings |
|---|---|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `transcripts` | specific | `TRANSCRIPTS` | ✓ | | | | | | | | | |
| `notes` | specific | `NOTES` | | ✓ | | | | | | | | |
| `files` | specific | `FILES` | | | | ✓ | | | | | | |
| `content` | danger | `CONTENT` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | | | |
| `everything` | danger | `EVERYTHING` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

`content` is everything the user **made**; `everything` is the platform's `all`:
`content` plus notifications, AI run and usage history and provider keys,
personal access tokens, device codes and stored credentials, and the whole
`user_settings` row (and the display name and profile image on the user row).
⚠ Before #480 `everything` stopped at AI keys, tokens and the `onboarding`
namespace; it is now wider (a user-visible change recorded in
`CHANGELOG.md`). Personal access tokens are **deleted**, so any
CLI or script authenticating with one stops working at once. ⚠ Note templates,
the knowledge graph and Ask conversations ride with `content`/`everything`
**only**: no narrow scope reaches them. A `files` deletion removes only the
caller's plain uploads, never an object a transcript or note owns.

**No scope deletes the account.** The `users` row, roles, memberships and the
caller's session are untouched by every scope, including `everything`.

#### GET /user-data/summary
What a deletion would delete: per category, the rows the caller owns (in every
organization), plus every scope the caller may request with its exact
confirmation phrase and the categories it resolves to, and the lines of what is
always kept. Read-only, scoped to the caller.

**Requires:** `user_settings:write`

**Response:**
```json
{
  "data": {
    "categories": [
      { "id": "transcripts", "label": "Recordings and transcripts", "description": "…", "content": true, "count": 12, "bytes": null },
      { "id": "files", "label": "Files", "description": "…", "content": true, "count": 3, "bytes": null }
    ],
    "scopes": [
      { "id": "transcripts", "label": "Recordings", "description": "…", "layer": "specific", "confirmation": "TRANSCRIPTS", "categories": ["transcripts"] },
      { "id": "everything", "label": "Everything", "description": "…", "layer": "danger", "confirmation": "EVERYTHING", "categories": ["transcripts", "notes", "files", "noteTemplates", "graph", "ask", "notifications", "ai", "credentials", "settings"] }
    ],
    "kept": ["Your account and sign-in", "…"]
  }
}
```

`files` counts every storage object the caller uploaded, managed ones included
(the platform counts the model as a whole); the `files` scope deletes only the
unmanaged ones. `bytes` is `null` for every category here.

---

#### POST /user-data/deletions
Queues a `user.data.purge` job that deletes, in bulk, the data the caller owns in
the chosen `scope`. Returns **202** as soon as the job exists; nothing is deleted
synchronously.

**Requires:** `user_settings:write`

**Request:** `{ "scope": "everything", "confirmation": "EVERYTHING" }`

`confirmation` must be **the scope's exact phrase**, the scope id uppercased
(`TRANSCRIPTS`, `NOTES`, `FILES`, `CONTENT`, `EVERYTHING`), compared exactly. ⚠
**The phrase is scope-specific on purpose**: a single constant would let a
confirmation typed into the "delete my files" dialog authorise whatever scope a
second click actually sent.

⚠ **A bulk deletion ignores the per-item refusals.** `DELETE /notes/{id}` refuses
(409) while a note is `generating` or while another note is derived from it;
`DELETE /transcripts/{id}` refuses while a note cites the transcript. This clears
the blocking references first (`sourceNoteId`/`sourceTranscriptId`, including on
**other users'** notes derived from a transcript the caller shared) and deletes
anyway. A surviving note keeps its own text and loses only the provenance link.

**Response:** `202`
```json
{ "data": { "jobId": "…", "status": "pending" } }
```

One purge per user at a time: a request while one is `pending` or `running`
returns **that** job (202), not a 409.

**Error Cases:**
- `400` `CONFIRMATION_MISMATCH` - `confirmation` did not exactly match the scope's phrase (`details.reason`)
- `400` `UNKNOWN_SCOPE` - the scope is not registered

---

#### GET /user-data/deletions/{jobId}
The status of the caller's own deletion job: `{ jobId, status, scope, result,
error }`. `result` (once `succeeded`) carries counts per category and model,
`storageObjectsDeleted`, `storageObjectsFailed`, `cancelledJobs` and
`delegatedJobs`; `error` is set when the job failed. The per-module work
(`transcript.purge`, `note.purge`, `kg.purge`, `files.purge_unmanaged` and the
per-item purges) runs as its own jobs after this one succeeds and shows in the
admin job list.

**Requires:** `user_settings:write`

**Error Cases:**
- `404` - not the caller's purge job

The platform also mounts `GET|POST /admin/factory-reset` and
`GET|POST /admin/orgs/{orgId}/offboarding` (Admin only: `system:factory_reset`,
`orgs:offboard`) under the `Factory reset` and `Organization offboarding` tags;
the web app has a page for the factory reset (`/admin/settings/factory-reset`, #562) and none for offboarding yet. Offboarding deletes the organization's transcripts (with their shares and search rows) and storage objects (bytes, then rows) before the platform deletes the organization; user-owned notes, graph and Ask data are not deleted (limits in `docs/specs/user-data-deletion.md`, section 8).

---

### Exports

"Download your data" — a user asking this deployment for a copy of what it stores about them (issue #532, Part B of #479). The routes are the **platform exports slice**'s (`@marinoscar/platform-api/exports`, mounted in `apps/api/src/platform/exports/`); what is in the file is [`docs/specs/data-export.md`](specs/data-export.md). The web page is `/settings/data-export`.

Every route is `@Auth()`; the **permission is the source's**, checked when an export is requested. Both sources every role sees (`user-data`, `kvox-content`) require **`user_settings:read`**. A third source, `org-data` (an organization's rows and member list), appears only for a holder of `org_members:read` and carries no kvox content. An export is a **job** (`export.run`, server-only): the request returns **202**, the file is written to object storage under `exports/users/<userId>/` and deleted by `export.purge` after the retention period (7 days). The requester is notified (`export.ready`, `export.failed`: in-app bell and Web Push, linking to `/settings/data-export`).

**Statuses** (derived from the job): `pending`, `running`, `ready`, `expired`, `failed`. A `failed` export carries a fixed message, never the job's error.

#### GET /exports/sources
The sources and formats the caller may use, with the request fields each draws (none for the two user sources).

**Response:** `200`
```json
{
  "data": {
    "items": [
      { "id": "user-data", "scope": "user", "label": "Your data", "formats": [{ "id": "json", "label": "JSON", "extension": "json", "mimeType": "application/json" }, { "id": "csv" }, { "id": "xlsx" }], "fields": [], "crossOrg": false },
      { "id": "kvox-content", "scope": "user", "label": "Transcript, note and Ask content", "formats": ["json", "csv", "xlsx"], "fields": [], "crossOrg": false }
    ]
  }
}
```
(`formats` entries are abbreviated above; each carries `id`, `label`, `extension` and `mimeType`.)

---

#### POST /exports
Queues an `export.run` job for the caller's own data (`user` scope) and answers **202** with the export, status `pending`. The export id is the job id.

**Request:** `{ "source": "user-data", "format": "json", "request": {} }`. `request` is validated by the source's own schema (`{}` for both user sources; anything else is a 400). `orgId` is for `org` sources only.

At most **3** exports per account may be `pending` or `running`; the next is a 429.

**Response:** `202` — the export object (see `GET /exports/{id}`), `download: null`.

**Error Cases:**
- `400` - unknown source, a format the source does not offer, or a `request` the source refuses
- `403` - the caller lacks the source's permission (`org-data` without `org_members:read`)
- `429` - three exports already in progress for this account

---

#### GET /exports
The caller's 20 most recent exports, newest first, with the derived status and `download: null`.

**Response:** `200` — `{ "data": { "items": [ …export… ] } }`

---

#### GET /exports/{id}
One export. While `ready`, `download` is a short-lived (5 minutes) signed GET with `Content-Disposition: attachment`, minted on each read.

**Response:** `200`
```json
{
  "data": {
    "id": "…", "source": "user-data", "format": "json", "scope": "user", "orgId": "…",
    "status": "ready", "createdAt": "…", "completedAt": "…", "expiresAt": "…",
    "fileName": "kvox-user-data-2026-10-17.json", "mimeType": "application/json", "sizeBytes": 18234,
    "rowCounts": { "account": 1, "transcript": 12, "note": 31 },
    "error": null,
    "download": { "url": "https://…", "expiresAt": "…" }
  }
}
```
`csv` is a zip of one CSV file per dataset; `xlsx` is one workbook with a sheet per dataset. In CSV a text value a spreadsheet would read as a formula (it begins with `=`, `+`, `-` or `@`) is prefixed with `'`; an XLSX string cell is never a formula. A column the default redaction rule names (`secret`, `password`, `hint`, `*Hash`, `*Secret`, `*Ciphertext`, `*Salt`) is never written.

**Error Cases:**
- `404` - not the caller's export

---

### Onboarding

A persistent, resumable, **live-derived** first-run checklist for a fresh
deployment's administrator and a fresh account's ordinary user. The routes
are the platform onboarding slice's (`@marinoscar/platform-api/onboarding`,
issue #481, epic #478); this application registers its steps and facts on the
slice's registries. Full design (why completion is derived on every read
rather than stored, the three statuses, and the step list) is
[`docs/specs/onboarding.md`](specs/onboarding.md).

#### GET /onboarding

The caller's stored first-run **intent** (`settings`), the `user` checklist
and, for a holder of `system_settings:read`, the `admin` checklist. Statuses
are derived from live state on every request and never stored; the only
stored state is the `onboarding` namespace of `/user-settings`
(`welcomeSeenAt`, `checklistDismissedAt`, `adminDismissedAt`, `skipped[]`),
written through `PATCH /user-settings` with `If-Match`.

A step whose permission the caller lacks is **omitted**, never shown blocked.
A `blocked` step carries a `blockedReason` naming who has to act. Read-only:
it never creates a settings row.

**Query:** `refresh=true` bypasses the Doctor's report cache for the
Doctor-backed admin steps.

**Requires:** `user_settings:read` (every role holds it). The `admin` block
is non-null only for `system_settings:read`.

**Response:**
```json
{
  "data": {
    "settings": {
      "welcomeSeenAt": "2026-10-16T12:00:00.000Z",
      "checklistDismissedAt": null,
      "adminDismissedAt": null,
      "skipped": ["admin.smoke_test"]
    },
    "user": {
      "steps": [
        {
          "id": "user.ai_key",
          "audience": "user",
          "tier": "required",
          "status": "todo",
          "title": "Add your AI provider key",
          "description": "Notes are generated with your own API key, billed to your own account. Nobody else on this deployment can see it.",
          "actionLabel": "Add your key",
          "href": "/settings/ai",
          "detail": null,
          "blockedReason": null,
          "skippable": false,
          "skipped": false
        },
        {
          "id": "user.first_transcript",
          "audience": "user",
          "tier": "required",
          "status": "blocked",
          "title": "Transcribe your first recording",
          "description": "Upload or record audio and get back a speaker-separated, timestamped transcript you can correct.",
          "actionLabel": "New transcript",
          "href": "/transcripts/new",
          "detail": null,
          "blockedReason": "Your administrator has not connected a transcription provider yet, so there is nothing to send a recording to.",
          "skippable": false,
          "skipped": false
        }
      ],
      "completed": 0,
      "total": 2,
      "requiredDone": false,
      "allResolved": false
    },
    "admin": null
  }
}
```

The user steps, in order: `user.ai_key` (required; present only while AI and
the OpenAI slot are on), `user.first_transcript` (required, `transcripts:write`),
`user.first_note` (recommended, skippable, `notes:write`), then the platform's
`user.profile` and `user.notifications` (optional, skippable).

The admin steps, in order: `admin.storage`, `admin.transcription`,
`admin.email`, `admin.access` (all required), `admin.ai` (recommended,
skippable, `ai_config:read`; done only when AI is on, a provider is enabled
**and** at least one model is enabled), `admin.smoke_test` (recommended,
skippable, `transcripts:write`; done once the caller owns a `ready`
transcript, blocked while transcription is not connected), `admin.push` and
`admin.backup` (recommended, skippable). `admin.org-invite` never applies in
single-organization mode.

---

#### GET /admin/onboarding/metrics

New-user activation, as aggregates only (no id, email or per-user value ever
leaves the database): the size of the cohort of users created in the last
`days` days, and per user step with an activation query
(`user.first_transcript`, `user.first_note`, `user.profile`,
`user.notifications`) how many of them have it done now. One read-only
statement.

**Query:** `days` (integer, 1 to 365, default 30).

**Requires:** `system_settings:read`.

**Response:**
```json
{
  "data": {
    "windowDays": 30,
    "cohortSize": 12,
    "milestones": [],
    "steps": [
      { "id": "user.first_transcript", "title": "Transcribe your first recording", "completed": 9, "rate": 0.75 }
    ]
  }
}
```

**Error Cases:**
- `400` - `days` is not an integer in 1..365
- `403` - The caller lacks `system_settings:read`

---

### Doctor (Admin-only)

#### GET /admin/doctor
Packaged by the platform (its `doctor` slice), mounted by `apps/api/src/doctor/doctor.config.ts` (`DoctorModule.forRoot`). The platform checks come with the identity slice and `PlatformHostCoreModule`; this app adds two, registered through the Doctor check registry by providers:

| Check id | Category | Result |
|----------|----------|--------|
| `<APP_SLUG>.db.extensions` | `core` | `fail` when `vector` or `pg_trgm` is not installed (remedy: create the extension as a superuser before migrating); `data` holds extension names only. Provider: `apps/api/src/doctor/checks/db-extensions.doctor-check.ts`. |
| `<APP_SLUG>.transcription.configured` | `ai` | `warn` when no transcription provider is selected or the selected provider has no stored key; a credential presence check only. Provider: `apps/api/src/kvox/transcription/transcription-configured.doctor-check.ts` (in the application's `kvox/` folder because base code must not import domain code and the package slice imports no platform class). |

**`db.rls_role` passes when the API connects as the ordinary application role** (`NOSUPERUSER NOBYPASSRLS`, since #471; runbook: [`runbooks/application-role.md`](runbooks/application-role.md)). A deployment that still connects as `postgres` reports `fail`, and the overall `verdict` is `fail` with it. Do not loosen the check.

**Requires:** `system_settings:read` permission

Runs a read-only check of every capability this deployment has (database, authentication, maintenance mode, object storage, email, Web Push, AI, the job queue, worker nodes, database backups, telemetry) and returns one row per check.

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `category` | string | No | Only the checks of that category (`^[a-z0-9][a-z0-9_-]{0,63}$`; anything else is a 400) |
| `refresh` | `true` \| `false` | No | Run the checks again now instead of the report cached for 15 s per `category` |

**Response:** HTTP 200 **always**; a failing check is a row, not an error status.
```json
{
  "data": {
    "verdict": "warn",
    "generatedAt": "2024-01-01T00:00:00.000Z",
    "durationMs": 120,
    "checks": [
      {
        "id": "database",
        "category": "database",
        "label": "Database",
        "settingsPath": null,
        "status": "pass",
        "detail": "One-line result",
        "remedy": null,
        "error": null,
        "data": null,
        "durationMs": 4
      }
    ]
  }
}
```

The values above are illustrative (`generatedAt` is the server clock; the example row is one platform check). `status` and `verdict` are `pass`, `warn`, `fail` or `skip`; `verdict` is the worst status present, ordered `pass` < `skip` < `warn` < `fail`. On `warn` and `fail`, `remedy` says what to do and `settingsPath` names the page that fixes it. The route is read-only (no row, object or audit event is written, no mail or push is sent, no model is called), each check is cut off after 5000 ms unless it declares otherwise, and a check whose dependency failed or was skipped is reported as `skip` without running.

#### GET /admin/doctor/support-bundle
**Requires:** `system_settings:read` permission

Downloads one JSON file for a support ticket: the Doctor report, the deployment versions, a 24-hour telemetry summary and every section the application registers, each validated by a strict schema and then passed through a central redaction pass that removes secrets and personal data. The file is named after `APP_SLUG` (`supportBundle: { appSlug }` in `doctor.config.ts`). The body is a bare JSON document (`bundleVersion`, `generatedAt`, `redaction: { rules, replacements }`, `sections`), not the `data` envelope.

**Error Cases:**
- 401 Unauthorized - Missing or invalid token
- 403 Forbidden - Caller lacks `system_settings:read`

---

### Health

**Public endpoints** - Used for Kubernetes liveness/readiness probes. Served by the platform host core (`@marinoscar/platform-api/host`) since #464; the app's own health module was deleted. The controller is exempt from the maintenance guard, and each indicator's result is bounded and secret-filtered because the routes are public. The only built-in indicator is `database` (a timed `SELECT 1`).

#### GET /health
Full health check - runs every registered indicator, critical or not.

**Response:**
```json
{
  "data": {
    "status": "ok",
    "info": { "database": { "status": "up", "responseTime": "3ms" } },
    "error": {},
    "details": { "database": { "status": "up", "responseTime": "3ms" } },
    "timestamp": "2024-01-01T00:00:00.000Z"
  },
  "meta": { "timestamp": "2024-01-01T00:00:00.000Z" }
}
```

**Error Cases:**
- 503 Service Unavailable - An indicator failed (the body is the Terminus result, not enveloped)

---

#### GET /health/live
Liveness check - always returns 200 if the process is running, **including during a maintenance window** so an orchestrator does not restart the container mid-upgrade.

**Response:**
```json
{
  "data": { "status": "ok", "timestamp": "2024-01-01T00:00:00.000Z" },
  "meta": { "timestamp": "2024-01-01T00:00:00.000Z" }
}
```

---

#### GET /health/ready
Readiness check - runs the critical indicators (database connectivity). The maintenance question is answered first, so a load balancer drains the instance for the true reason.

**Response:** same shape as `GET /health`.

**Error Cases:**
- 503 Service Unavailable - The database check failed, or a maintenance window is open (the error body then carries `details.reason: "MAINTENANCE_MODE"` and no `Retry-After`)

---

## HTTP Status Codes

| Code | Description |
|------|-------------|
| 200 | OK - Request successful |
| 201 | Created - Resource created successfully |
| 204 | No Content - Request successful, no response body |
| 400 | Bad Request - Invalid request format or validation error |
| 401 | Unauthorized - Missing or invalid authentication token |
| 403 | Forbidden - Insufficient permissions or user disabled |
| 404 | Not Found - Resource not found |
| 409 | Conflict - Resource already exists or version mismatch (optimistic concurrency) |
| 413 | Payload Too Large - Request body exceeds a configured size limit |
| 500 | Internal Server Error - Server error occurred |
| 503 | Service Unavailable - Service temporarily unavailable |

---

## Error Codes

| Code | HTTP Status | Description |
|------|-------------|-------------|
| `AUTH_REQUIRED` | 401 | No valid authentication token provided |
| `INVALID_TOKEN` | 401 | JWT token is invalid or expired |
| `FORBIDDEN` | 403 | User does not have required permissions |
| `USER_DISABLED` | 403 | User account is disabled |
| `NOT_FOUND` | 404 | Requested resource not found |
| `VALIDATION_ERROR` | 400 | Request validation failed |
| `CONFLICT` | 409 | Resource already exists or version mismatch |
| `NOT_AUTHORIZED` | 403 | Email not in allowlist |
| `VERSION_MISMATCH` | 409 | Optimistic concurrency conflict (If-Match header) |
| `PAYLOAD_TOO_LARGE` | 413 | Request body exceeds a configured size limit (e.g. profile picture upload over 5MB) |

---

## Rate Limits

> **Note:** Rate limiting is recommended for production deployments but is not currently implemented in the application. Consider adding `@nestjs/throttler` or Nginx rate limiting before production deployment.

**Recommended limits:**

| Endpoint Pattern | Recommended Limit | Window |
|------------------|-------------------|--------|
| `/api/auth/*` | 10 requests | 1 minute |
| `/api/allowlist` (POST) | 30 requests | 1 minute |
| `/api/system-settings` (PUT/PATCH) | 30 requests | 1 minute |
| All other endpoints | 100 requests | 1 minute |

---

## OpenAPI Documentation

Interactive API documentation with request/response examples is available at:

**Development:** http://localhost:3535/api/docs

This serves a [Scalar](https://scalar.com) reference page (not Swagger UI) generated from the
OpenAPI 3.1 document at `/api/openapi.json`. It allows you to:
- Explore all endpoints, grouped into sections via `x-tagGroups`
- View request/response schemas, including the generated **Requires:** RBAC line per operation
- Test API calls directly from the browser
- Authenticate with one click via "Authorize with my session" (exchanges your existing browser
  session for an access token), a personal access token, or a device authorization grant

### How the document is built

The document and the Scalar page are built by the platform host slice (`createOpenApiDocument` and `registerPlatformDocs` from `@marinoscar/platform-api/host`), not by app code (issue #464 deleted the app's own copies). What the app supplies is small:

- **`apps/api/src/openapi/document.ts`** exports `APP_OPENAPI` (`appName`, `repoUrl`, `version`). `main.ts` and `scripts/dump-openapi.ts` both pass it, so the document CI lints (`npm run openapi:dump`, then `npm run openapi:lint`) is the document users get.
- **`apps/api/src/openapi/version.ts`** resolves the version stamped into `info.version` (`APP_VERSION`, then `npm_package_version`, then `apps/api/package.json`, never throwing); the same function feeds the About report.
- **`apps/api/src/openapi/tags.ts`** is the single declaration of every `@ApiTags(...)` name, its description and its sidebar section (emitted as the `x-tagGroups` vendor extension Scalar reads). A tag used by a controller but not declared there, or declared and used by nobody, fails a test.

The platform applies the same enrichment passes the app used to carry: the `{ data, meta }` envelope on every documented 2xx JSON response, the nullable normalisation to OpenAPI 3.1, the generated **Requires:** RBAC line per operation (rendered from the `@Auth()` metadata the guards read), security schemes and operation ids. `/api/docs` and `/api/openapi.json` are mounted on the Fastify instance, outside Nest's router, so they stay readable during a maintenance window.

The Spectral lint (`npm run openapi:lint` against `.spectral.yaml`) fails the build on a missing or duplicated operation id, an undeclared tag, or anything else that would quietly degrade the reference page.

#### One-click session auth

Landing on `/api/docs` while already signed in authorizes it automatically, with no manual token
step. The page's inline script (packaged with `registerPlatformDocs`) runs before Scalar mounts:
it calls `POST /api/auth/refresh` with `credentials: 'include'` — required even same-origin, since
the refresh cookie is scoped to `/api/auth` — reads the access token out of the response envelope
(`body.data.accessToken`), and passes it to Scalar as a pre-authorized `securitySchemes` entry for
the `JWT-auth` scheme, rather than poking it into Scalar's internal store after the fact. A failed
or missing session leaves the reference unauthorized with a status message rather than blocking the
page; reloading after signing in re-runs the exchange, which is also how a 15-minute-old token gets
refreshed — there is no separate "re-authorize" action.

---

## CORS Policy

The API uses a **same-origin architecture**. Both the frontend and API are served from the same host (via Nginx reverse proxy):

- Frontend: `http://localhost:3535/`
- API: `http://localhost:3535/api`

This eliminates CORS complexity and improves security. No cross-origin requests are required.

---

## Security Headers

All API responses include security headers:

```
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
X-XSS-Protection: 1; mode=block
Strict-Transport-Security: max-age=31536000; includeSubDomains
```

---

## Versioning

The API currently does not use versioning (v1, v2, etc.). Breaking changes will be avoided when possible. When breaking changes are necessary, they will be:

1. Announced in advance
2. Documented in migration guides
3. Implemented with a transition period when feasible

For future versions, the API may adopt URL-based versioning: `/api/v2/...`
